/**
 * Meta's deauthorize and data-deletion callbacks for the Threads and Instagram apps, through PostJr's real routes
 * with requests signed the way Meta signs them (HMAC-SHA256 of the base64url payload under the app secret, the e2e
 * secrets of e2e/start-worker.ts).
 *
 * Failure modes guarded against:
 * - a request with a wrong, tampered, missing or unsigned `signed_request` is acted on, or answers anything but 400
 * - one app's secret is accepted on the other app's routes
 * - a deauthorize leaves the channel active or keeps its tokens, or a deletion leaves the channel, its name or its ids behind
 * - Instagram's callbacks look for the Instagram account's id instead of the login's user, so they never find the channel
 * - a repeated callback fails, or a person PostJr never knew gets an error instead of a code (Meta retries and expects success)
 * - the status URL Meta was given does not open a page saying the deletion is complete, or says so for a code PostJr never issued
 * - a reconnect after a deauthorize does not bring the channel back
 */
import { createHmac } from "node:crypto"
import { Schema } from "effect"
import { Channel } from "../../packages/domain/src/api.ts"
import { connectVia } from "../oauth.ts"
import { expect, json, test, unique, type APIRequestContext } from "../support.ts"

const SECRETS = { threads: "fake-threads-secret", instagram: "fake-instagram-secret" } as const

/** `<signature>.<payload>`, as Meta sends it. */
const sign = (secret: string, userId: string) => {
  const payload = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", issued_at: 1_790_000_000, user_id: userId })).toString("base64url")

  return `${createHmac("sha256", secret).update(payload).digest("base64url")}.${payload}`
}

const call = (request: APIRequestContext, network: keyof typeof SECRETS, action: "deauthorize" | "delete", signedRequest: string | undefined) =>
  request.post(`/v1/meta/${network}/${action}`, { form: signedRequest === undefined ? {} : { signed_request: signedRequest } })

const Deletion = Schema.Struct({ url: Schema.String, confirmation_code: Schema.String })

const channelOf = async (request: APIRequestContext, id: string) =>
  (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)

test("a bad signature is refused on every callback and changes nothing", async ({ request }) => {
  const handle = unique("meta-bad")
  const id = await connectVia(request, "threads", handle)
  const good = sign(SECRETS.threads, `th-${handle}`)
  // SAFETY: `sign` always returns exactly one dot.
  const [signature, payload] = good.split(".") as [string, string]
  const forged = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: `th-${handle}`, issued_at: 1 })).toString("base64url")

  for (const action of ["deauthorize", "delete"] as const) {
    expect((await call(request, "threads", action, sign("not-the-secret", `th-${handle}`))).status()).toBe(400)
    // The instagram app's secret does not open the threads routes.
    expect((await call(request, "threads", action, sign(SECRETS.instagram, `th-${handle}`))).status()).toBe(400)
    expect((await call(request, "threads", action, `${signature}.${forged}`)).status()).toBe(400)
    expect((await call(request, "threads", action, payload)).status()).toBe(400)
    expect((await call(request, "threads", action, `${good}.extra`)).status()).toBe(400)
    expect((await call(request, "threads", action, undefined)).status()).toBe(400)
    expect((await call(request, "instagram", action, good)).status()).toBe(400)
  }

  expect(await channelOf(request, id)).toMatchObject({ status: "active", handle: `@${handle}` })
})

test("a Threads deauthorize asks for a reconnect and drops the tokens, and connecting again brings the channel back", async ({ request }) => {
  const handle = unique("meta-deauth")
  const id = await connectVia(request, "threads", handle)
  const signed = sign(SECRETS.threads, `th-${handle}`)

  const first = await call(request, "threads", "deauthorize", signed)
  expect(first.status()).toBe(200)
  expect(await channelOf(request, id)).toMatchObject({ status: "needs_reconnect", handle: `@${handle}` })

  // The tokens are gone, so a check cannot revive the channel.
  const checked = await json(await request.post(`/v1/channels/${id}/check`), Channel)
  expect(checked.status).toBe("needs_reconnect")

  // Meta may repeat itself.
  expect((await call(request, "threads", "deauthorize", signed)).status()).toBe(200)
  expect((await channelOf(request, id))?.status).toBe("needs_reconnect")

  expect(await connectVia(request, "threads", handle)).toBe(id)
  expect((await channelOf(request, id))?.status).toBe("active")
})

test("a Threads data deletion erases the channel, answers a code, and the status page says it is complete", async ({ page, request, baseURL }) => {
  const handle = unique("meta-del")
  const id = await connectVia(request, "threads", handle)
  const signed = sign(SECRETS.threads, `th-${handle}`)

  const response = await call(request, "threads", "delete", signed)
  expect(response.status()).toBe(200)
  const body = await json(response, Deletion)
  expect(body.confirmation_code).toMatch(/^[0-9A-Za-z]+$/)
  expect(body.url).toBe(`${baseURL}/data-deletion?code=${body.confirmation_code}`)
  expect(await channelOf(request, id)).toBeUndefined()

  await page.goto(body.url)
  await expect(page.getByRole("heading", { name: "Deletion request" })).toBeVisible()
  await expect(page.getByRole("status")).toContainText(`Your deletion request ${body.confirmation_code} is complete`)
  await expect(page.getByRole("link", { name: "Deleting your data" })).toHaveAttribute("href", "https://site.postjr.test/data-deletion")
  await page.screenshot({ path: test.info().outputPath("deletion-complete.png"), fullPage: true })

  expect(await (await request.get(`/v1/meta/deletions/${body.confirmation_code}`)).json()).toMatchObject({ network: "threads", channels: 1 })

  // The same person again, and one PostJr never knew: both succeed with a code that opens its own page.
  const repeat = await json(await call(request, "threads", "delete", signed), Deletion)
  const stranger = await json(await call(request, "threads", "delete", sign(SECRETS.threads, "th-nobody-knows")), Deletion)

  for (const answer of [repeat, stranger]) {
    expect(answer.confirmation_code).not.toBe(body.confirmation_code)
    expect((await request.get(`/v1/meta/deletions/${answer.confirmation_code}`)).status()).toBe(200)
  }

  expect(await (await request.get(`/v1/meta/deletions/${repeat.confirmation_code}`)).json()).toMatchObject({ channels: 0 })

  await page.goto("/data-deletion?code=never-issued")
  await expect(page.getByRole("alert")).toContainText("There is no deletion request with the code never-issued")
  expect((await request.get("/v1/meta/deletions/never-issued")).status()).toBe(404)
})

test("Instagram's callbacks find the channel by the login's user, not the Instagram account", async ({ request }) => {
  const handle = unique("meta-ig")
  const id = await connectVia(request, "instagram", handle)

  // The Instagram account's own id is a different one from the one Meta signs: nothing matches it.
  expect((await call(request, "instagram", "deauthorize", sign(SECRETS.instagram, `ig-${handle}`))).status()).toBe(200)
  expect((await channelOf(request, id))?.status).toBe("active")

  const instagramUser = sign(SECRETS.instagram, `su-${handle}`)
  expect((await call(request, "instagram", "deauthorize", instagramUser)).status()).toBe(200)
  expect(await channelOf(request, id)).toMatchObject({ status: "needs_reconnect", handle: `@${handle}` })
  expect(await connectVia(request, "instagram", handle)).toBe(id)
  expect((await channelOf(request, id))?.status).toBe("active")

  const deleted = await json(await call(request, "instagram", "delete", instagramUser), Deletion)
  expect(await channelOf(request, id)).toBeUndefined()
  expect(await (await request.get(`/v1/meta/deletions/${deleted.confirmation_code}`)).json()).toMatchObject({ network: "instagram", channels: 1 })

  const repeat = await call(request, "instagram", "delete", instagramUser)
  expect(repeat.status()).toBe(200)
  expect(await (await request.get(`/v1/meta/deletions/${(await json(repeat, Deletion)).confirmation_code}`)).json()).toMatchObject({ channels: 0 })
})
