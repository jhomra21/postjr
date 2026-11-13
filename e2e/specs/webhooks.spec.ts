/**
 * Outbound webhooks (docs/webhooks.md): endpoints, signed deliveries from the queue, retries, disabling, and the Settings block.
 *
 * Failure modes guarded against:
 * 1. The signature does not verify against "t.body" with the secret from creation, or the body is not {id, type, created, data}.
 * 2. A scheduled post's events arrive out of order, twice, or carry post text or credentials.
 * 3. A 500 is not retried, or a retry goes out before its backoff, or a success after it is not recorded.
 * 4. An http:// or private-address URL is registered, or a redirect is followed.
 * 5. Repeated failures never disable the endpoint, the UI does not say so, or a disabled endpoint keeps getting events.
 * 6. The secret is returned after creation (list, test, delete), or a sixth endpoint, a duplicate or another workspace's endpoint is accepted or touched.
 * 7. The Settings block overflows a phone, or Delete acts without asking.
 */
import { createHmac } from "node:crypto"
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Schema } from "effect"
import { Invalid, MAX_WEBHOOKS, Publication, WebhookEndpoint, WebhookTestResult } from "../../packages/domain/src/api.ts"
import type { APIRequestContext } from "../support.ts"
import { connectFake, createPost, expect, FAKE, fake, freshUser, json, later, MINUTE, pause, schedule, test, tick, unique, untilState } from "../support.ts"

const Created = Schema.Struct({ ...WebhookEndpoint.fields, secret: Schema.String })
const Event = Schema.Struct({ id: Schema.String, type: Schema.String, created: Schema.Finite, data: Schema.Unknown })
const Hits = Schema.Struct({ hits: Schema.Array(Schema.Struct({ at: Schema.Finite, signature: Schema.NullOr(Schema.String), contentType: Schema.NullOr(Schema.String), userAgent: Schema.NullOr(Schema.String), body: Schema.String, status: Schema.Finite })) })
const SHOTS = fileURLToPath(new URL("../results/webhooks/", import.meta.url))

const receiverUrl = (name: string) => `${FAKE()}/__webhook/${name}`

const receive = async (request: APIRequestContext, name: string, setting: { script?: Array<number>; status?: number; redirect?: string }) =>
  expect((await request.post(`${FAKE()}/__webhook-config/${name}`, { data: setting })).ok()).toBe(true)

const hitsOf = async (request: APIRequestContext, name: string) => (await json(await request.get(`${FAKE()}/__webhook-hits/${name}`), Hits)).hits
const eventsOf = async (request: APIRequestContext, name: string) => (await hitsOf(request, name)).map((h) => Schema.decodeSync(Schema.fromJsonString(Event))(h.body))

const register = async (request: APIRequestContext, url: string) => {
  const response = await request.post("/v1/webhooks", { data: { url } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Created)
}

const list = async (request: APIRequestContext) => json(await request.get("/v1/webhooks"), Schema.Array(WebhookEndpoint))

test("a scheduled post sends post.scheduled then publication.published, signed with the secret shown at creation", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const name = unique("order")
  const endpoint = await register(request, receiverUrl(name))
  expect(endpoint.secret).toMatch(/^whsec_/)
  expect(endpoint.secretHint).toBe(endpoint.secret.slice(0, 10))

  await fake(request, "ok")
  const handle = unique("wh")
  const channel = await connectFake(request, handle)
  const body = `Secret launch text ${unique("t")}`
  const post = await createPost(request, body)
  const due = later(30)
  await schedule(request, post.id, [channel.id], due)
  await expect.poll(async () => (await eventsOf(request, name)).length).toBe(1)
  const queued = (await json(await request.get("/v1/publications?state=scheduled"), Schema.Array(Publication))).find((p) => p.handle === handle)!
  await tick(request, due)
  await untilState(request, queued.id, ["published"])
  await expect.poll(async () => (await eventsOf(request, name)).map((e) => e.type)).toEqual(["post.scheduled", "publication.published"])

  const hits = await hitsOf(request, name)

  for (const hit of hits) {
    expect(hit.contentType).toContain("application/json")
    const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(hit.signature ?? "")
    expect(match, hit.signature ?? "no signature").not.toBeNull()
    expect(Math.abs(Date.now() / 1000 - Number(match![1]))).toBeLessThan(120)
    expect(match![2]).toBe(createHmac("sha256", endpoint.secret).update(`${match![1]}.${hit.body}`).digest("hex"))
    // A wrong secret does not verify.
    expect(createHmac("sha256", `${endpoint.secret}x`).update(`${match![1]}.${hit.body}`).digest("hex")).not.toBe(match![2])
    expect(hit.body).not.toContain(body)
    expect(hit.body).not.toMatch(/token|secret|password/i)
  }

  const events = await eventsOf(request, name)
  const scheduled = events[0]!
  const published = events[1]!
  expect(scheduled.id).not.toBe(published.id)
  expect(published.data).toMatchObject({ postId: post.id, channelId: channel.id, state: "published" })
  expect(scheduled.data).toMatchObject({ postId: post.id })

  // Nothing carries the secret again: list, test and the endpoint's own fields.
  const listed = await request.get("/v1/webhooks")
  expect(await listed.text()).not.toContain(endpoint.secret)
  const tested = await request.post(`/v1/webhooks/${endpoint.id}/test`)
  expect(await tested.text()).not.toContain(endpoint.secret)
  expect((await json(tested, WebhookTestResult)).ok).toBe(true)
  expect((await eventsOf(request, name)).at(-1)?.type).toBe("webhook.test")
  expect(Object.keys((await list(request))[0]!)).not.toContain("secret")
  await context.close()
})

test("a 500 is retried after its backoff and then succeeds", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const name = unique("retry")
  await receive(request, name, { script: [500], status: 200 })
  const endpoint = await register(request, receiverUrl(name))
  const post = await createPost(request, `Retry ${unique("r")}`)
  await schedule(request, post.id, [(await connectFake(request, unique("wh"))).id], later(30))

  await expect.poll(async () => (await hitsOf(request, name)).length).toBe(1)
  expect((await hitsOf(request, name))[0]!.status).toBe(500)
  await expect.poll(async () => (await list(request))[0]!.lastStatus).toBe(500)

  // Before the backoff (one minute) nothing is sent.
  await tick(request, Date.now() + 10_000)
  await pause(1500)
  expect(await hitsOf(request, name)).toHaveLength(1)

  await tick(request, Date.now() + 2 * MINUTE)
  await expect.poll(async () => (await hitsOf(request, name)).length).toBe(2)
  const hits = await hitsOf(request, name)
  expect(hits.map((h) => h.status)).toEqual([500, 200])
  expect(JSON.parse(hits[0]!.body).id).toBe(JSON.parse(hits[1]!.body).id)
  await expect.poll(async () => (await list(request))[0]!).toMatchObject({ id: endpoint.id, status: "active", failures: 0, lastStatus: 200, lastError: null })
  await context.close()
})

test("http, private and metadata addresses are refused, and a redirect is not followed", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)

  for (const url of ["http://example.com/hook", "https://127.0.0.1/hook", "https://localhost/hook", "https://10.0.0.5/hook", "https://192.168.1.2/hook", "https://169.254.169.254/latest/meta-data", "https://[::1]/hook", "ftp://example.com/hook", "https://user:pw@example.com/hook"]) {
    const response = await request.post("/v1/webhooks", { data: { url } })
    expect(response.status(), url).toBe(422)
    expect((await json(response, Invalid)).message).not.toBe("")
  }

  expect(await list(request)).toEqual([])

  const name = unique("redirect")
  const target = unique("target")
  await receive(request, name, { redirect: receiverUrl(target) })
  const endpoint = await register(request, receiverUrl(name))
  const tested = await json(await request.post(`/v1/webhooks/${endpoint.id}/test`), WebhookTestResult)
  expect(tested.ok).toBe(false)
  expect(tested.status).toBe(302)
  expect(tested.error).toMatch(/redirect/i)
  expect(await hitsOf(request, target)).toEqual([])
  await context.close()
})

test("an endpoint that fails three deliveries in a row is disabled, says why, and gets nothing more; a test that works turns it back on", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const name = unique("disable")
  await receive(request, name, { status: 400 })
  const endpoint = await register(request, receiverUrl(name))
  const channel = await connectFake(request, unique("wh"))

  for (let i = 0; i < 3; i++) {
    const post = await createPost(request, `Fail ${i} ${unique("f")}`)
    await schedule(request, post.id, [channel.id], later(30))
    await expect.poll(async () => (await hitsOf(request, name)).length).toBe(i + 1)

    if (i < 2) await expect.poll(async () => (await list(request))[0]!.failures).toBe(i + 1)
  }

  await expect.poll(async () => (await list(request))[0]!.status).toBe("disabled")
  const disabled = (await list(request))[0]!
  expect(disabled.disabledReason).toMatch(/Disabled after 3 deliveries failed in a row/)
  expect(disabled.lastStatus).toBe(400)

  const post = await createPost(request, `After ${unique("a")}`)
  await schedule(request, post.id, [channel.id], later(30))
  await pause(2000)
  expect(await hitsOf(request, name)).toHaveLength(3)

  await receive(request, name, { status: 200 })
  const tested = await json(await request.post(`/v1/webhooks/${endpoint.id}/test`), WebhookTestResult)
  expect(tested.ok).toBe(true)
  expect((await list(request))[0]).toMatchObject({ status: "active", failures: 0, disabledReason: null })
  await context.close()
})

test("a workspace has five endpoints at most, one per URL, and cannot touch another's", async ({ browser, baseURL }) => {
  const mine = await freshUser(browser, baseURL!)
  const theirs = await freshUser(browser, baseURL!)
  const first = await register(mine.request, receiverUrl(unique("cap")))

  expect((await mine.request.post("/v1/webhooks", { data: { url: first.url } })).status()).toBe(409)

  for (let i = 1; i < MAX_WEBHOOKS; i++) await register(mine.request, receiverUrl(unique("cap")))

  const sixth = await mine.request.post("/v1/webhooks", { data: { url: receiverUrl(unique("cap")) } })
  expect(sixth.status()).toBe(422)
  expect((await json(sixth, Invalid)).message).toMatch(/up to 5/)
  expect(await list(mine.request)).toHaveLength(MAX_WEBHOOKS)
  expect(await list(theirs.request)).toEqual([])
  expect((await theirs.request.post(`/v1/webhooks/${first.id}/test`)).status()).toBe(404)
  expect((await theirs.request.delete(`/v1/webhooks/${first.id}`)).status()).toBe(404)

  expect((await mine.request.delete(`/v1/webhooks/${first.id}`)).ok()).toBe(true)
  expect((await mine.request.delete(`/v1/webhooks/${first.id}`)).status()).toBe(404)
  await register(mine.request, receiverUrl(unique("cap")))
  await Promise.all([mine.context.close(), theirs.context.close()])
})

for (const [label, viewport] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
  test(`Settings > Developer access shows webhooks at ${label}: add, secret once, failure notice, test, confirmed delete`, async ({ browser, baseURL }) => {
    mkdirSync(SHOTS, { recursive: true })
    const { context, page, request } = await freshUser(browser, baseURL!, viewport)
    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    const good = unique("ui-good")
    const bad = unique("ui-bad")
    await receive(request, bad, { status: 400 })
    await page.goto("/settings?section=developer")
    const card = page.getByRole("region", { name: "Webhooks" })
    await expect(card).toBeVisible()

    await page.getByLabel("Endpoint URL", { exact: true }).fill("http://example.com/hook")
    await page.getByRole("button", { name: "Add endpoint" }).click()
    await expect(page.getByRole("alert").filter({ hasText: /https|public/i })).toBeVisible()

    await page.getByLabel("Endpoint URL", { exact: true }).fill(receiverUrl(good))
    await page.getByRole("button", { name: "Add endpoint" }).click()
    const dialog = page.getByRole("dialog", { name: "Signing secret" })
    const secret = page.getByTestId("new-webhook-secret")
    await expect(secret).toHaveText(/^whsec_/)
    const shown = (await secret.textContent())!.trim()
    await dialog.getByRole("button", { name: "Copy" }).click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown)
    await dialog.getByRole("button", { name: "Done" }).click()
    await expect(secret).toHaveText("")
    expect(await page.content()).not.toContain(shown)
    await expect(page.getByTestId("webhook-url")).toHaveText(receiverUrl(good))

    await page.getByRole("button", { name: `Send test event to ${receiverUrl(good)}` }).click()
    await expect(page.getByTestId("webhook-test-result")).toContainText("Test event accepted (HTTP 200)")
    expect((await eventsOf(request, good)).map((e) => e.type)).toEqual(["webhook.test"])

    // An endpoint that fails three deliveries is shown disabled, with the reason.
    const failing = await register(request, receiverUrl(bad))
    const channel = await connectFake(request, unique("wh"))

    for (let i = 0; i < 3; i++) await schedule(request, (await createPost(request, `UI fail ${i} ${unique("u")}`)).id, [channel.id], later(30))

    await expect.poll(async () => (await list(request)).find((w) => w.id === failing.id)?.status).toBe("disabled")
    await page.reload()
    const row = page.locator('[data-testid="webhook"][data-status="disabled"]')
    await expect(row.getByTestId("webhook-problem")).toContainText("Disabled after 3 deliveries failed in a row")
    await expect(row.getByText("Disabled", { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    await page.getByTestId("webhook-url").first().scrollIntoViewIfNeeded()
    await card.screenshot({ path: `${SHOTS}/settings-webhooks-${label}.png` })
    await page.screenshot({ path: `${SHOTS}/settings-developer-${label}.png`, fullPage: true })

    const trigger = page.getByRole("button", { name: `Delete webhook ${receiverUrl(bad)}` })
    await trigger.click()
    const confirm = page.getByRole("alertdialog", { name: `Delete ${receiverUrl(bad)}?` })
    await confirm.getByRole("button", { name: "Keep" }).click()
    expect(await list(request)).toHaveLength(2)
    await trigger.click()
    await confirm.getByRole("button", { name: "Delete", exact: true }).click()
    await expect.poll(async () => (await list(request)).length).toBe(1)
    await context.close()
  })
}
