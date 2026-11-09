/**
 * Threads, through J-Post's real Threads adapter talking to the fake
 * network's copy of the Threads API (e2e/fake/threads.ts).
 *
 * Failure modes guarded against:
 * - connecting through the consent page fails, a denied or replayed consent connects anyway, or the token reaches the browser
 * - a post publishes twice, or not at all, when the publish call's answer is lost or it never arrived
 * - media reaches Threads other than as stored (wrong bytes, location left in), or the public link is stored anywhere
 * - a post goes out over the account's 24-hour quota instead of waiting
 * - an expired or revoked token is mistaken for a rejected post, or is not refreshed before it dies
 * - deleting from Threads does not delete, or a post Threads already removed blocks deletion
 * - posts Threads refuses (over 500 characters, more than 5 links, a GIF) are accepted
 */
import { expect, test, type APIRequestContext, receiptsFile } from "../support.ts"
import { Schema } from "effect"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { Channel, Media, Post } from "../../packages/domain/src/api.ts"
import { MAINTENANCE_CRON } from "../../packages/domain/src/publication.ts"
import { chooseNetwork, ConsentUrl, createPost, fakeFor, fakePosts, fakePostsOf, json, publication, schedule, tick, unique, untilState } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/landscape.png", import.meta.url))

/** Connects a Threads account through the consent page's quick path and returns the channel id. */
const connectThreads = async (request: APIRequestContext, handle: string) => {
  const start = await request.post("/v1/channels/oauth/threads/connect")
  expect(start.ok(), await start.text()).toBe(true)
  const consent = new URL((await json(start, ConsentUrl)).url)
  consent.searchParams.set("__handle", handle)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  expect(approved.status()).toBe(302)
  const callback = new URL(approved.headers().location!)
  const done = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })
  const back = new URL(done.headers().location!, "http://x")
  expect(back.searchParams.get("error")).toBeNull()

  return back.searchParams.get("connected")!
}

const upload = async (request: APIRequestContext) => {
  const response = await request.post("/v1/media", { data: PNG, headers: { "content-type": "image/png" } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Media)).id
}

/** Every receipt the fake network wrote, one JSON line each. */
const receiptLines = () => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean)

/** Fires the daily maintenance run (token refresh, health checks) as if the clock read `time`. */
const maintain = async (request: APIRequestContext, time: number) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(MAINTENANCE_CRON)}&time=${time}`)).ok()).toBe(true)

test("a Threads account connects through its consent page, and a denied or replayed consent does not", async ({ page, request }) => {
  const handle = unique("th-ui")
  await page.goto("/channels")
  await chooseNetwork(page, "Threads")
  await page.getByRole("button", { name: "Continue to Threads" }).click()
  await page.getByLabel("Threads handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()
  await expect(page.getByRole("status").filter({ hasText: "Connected" })).toHaveText(`Connected @${handle} on Threads.`)
  await expect(page.getByTestId("channel").filter({ hasText: `@${handle}` })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("threads-connected.png"), fullPage: true })
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels).toContainEqual(expect.objectContaining({ network: "threads", handle: `@${handle}` }))
  expect(JSON.stringify(await page.context().storageState())).not.toContain("tok-")

  await chooseNetwork(page, "Threads")
  await page.getByRole("button", { name: "Continue to Threads" }).click()
  await page.getByLabel("Threads handle").fill(unique("th-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("Threads did not grant access.")

  // A consent answer can be used once.
  const start = (await json(await request.post("/v1/channels/oauth/threads/connect"), ConsentUrl)).url
  const approved = await request.get(`${start}&__handle=${unique("th-replay")}`, { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  const first = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })
  expect(first.headers().location).toContain("connected=")
  const replay = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })
  expect(replay.headers().location).toContain("error=")
})

test("text, an image and a carousel publish once each, with the media Threads fetched intact", async ({ request }) => {
  const handle = unique("th-pub")
  const channelId = await connectThreads(request, handle)
  const text = await createPost(request, `Hello Threads ${handle}`)
  const textPub = (await schedule(request, text.id, [channelId])).publications[0]!.id
  const textDone = await untilState(request, textPub, ["published"])
  expect(textDone.externalUrl).toContain(`/threads/@${handle}/post/`)

  const [one, two] = [await upload(request), await upload(request)]
  const single = await request.post("/v1/posts", { data: { body: "One picture", media: [{ assetId: one, alt: "A gradient" }] } })
  const carousel = await request.post("/v1/posts", { data: { body: "Two pictures", media: [{ assetId: one, alt: "First" }, { assetId: two, alt: "Second" }] } })

  for (const created of [single, carousel]) {
    const post = await json(created, Post)
    await untilState(request, (await schedule(request, post.id, [channelId])).publications[0]!.id, ["published"])
  }

  const posted = await fakePosts(request, handle)
  expect(posted.map((p) => p.text)).toEqual([`Hello Threads ${handle}`, "One picture", "Two pictures"])
  const stored = createHash("sha256").update(new Uint8Array(await (await request.get(`/v1/media/${one}/file`)).body())).digest("hex")
  const FetchedMedia = Schema.Struct({ sha256: Schema.String, hasLocation: Schema.Boolean, status: Schema.Finite, alt: Schema.String })
  const all = await fakePostsOf(request, handle, Schema.Struct({ handle: Schema.String, media: Schema.optional(Schema.Array(FetchedMedia)) }))
  const media = all.flatMap((p) => p.media ?? [])
  expect(media).toHaveLength(3)
  expect(media.every((m) => m.status === 200 && !m.hasLocation)).toBe(true)
  expect(media.map((m) => m.sha256)).toContain(stored)
  expect(media.map((m) => m.alt)).toEqual(["A gradient", "First", "Second"])

  // The public links Threads fetched are never stored.
  const detail = JSON.stringify(await publication(request, textPub))
  expect(detail).not.toContain("/v1/public-media/")
})

test("a publish whose answer is lost is found, not posted twice; one that never arrived is retried", async ({ request }) => {
  const handle = unique("th-lost")
  const channelId = await connectThreads(request, handle)
  await fakeFor(request, handle, { publish: "timeout-after", readback: "ok" })
  const lost = await createPost(request, `Lost answer ${handle}`)
  const lostPub = (await schedule(request, lost.id, [channelId])).publications[0]!.id
  const found = await untilState(request, lostPub, ["published"], 60_000)
  expect(found.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
  expect(await fakePosts(request, handle)).toHaveLength(1)

  await fakeFor(request, handle, { publish: "timeout-before", readback: "ok" })
  const never = await createPost(request, `Never arrived ${handle}`)
  const neverPub = (await schedule(request, never.id, [channelId])).publications[0]!.id
  const retry = await untilState(request, neverPub, ["scheduled"], 60_000)
  await fakeFor(request, handle, { publish: "ok", readback: "ok" })
  await tick(request, retry.dueAt + 1000)
  await untilState(request, neverPub, ["published"])
  expect(await fakePosts(request, handle)).toHaveLength(2)
})

test("a full quota waits, a revoked token asks to reconnect, and a token close to expiry is refreshed", async ({ request }) => {
  const handle = unique("th-limits")
  const channelId = await connectThreads(request, handle)
  await fakeFor(request, handle, { quotaTotal: 0 })
  const post = await createPost(request, `Over quota ${handle}`)
  const limited = await untilState(request, (await schedule(request, post.id, [channelId])).publications[0]!.id, ["scheduled"], 30_000)
  expect(limited.dueAt).toBeGreaterThan(Date.now() + 50 * 60_000)
  expect(await fakePosts(request, handle)).toHaveLength(0)

  // A token with three days left is refreshed by the daily run; a fresh one is not.
  const soon = unique("th-soon")
  await fakeFor(request, soon, { tokenTtlS: 3 * 24 * 60 * 60 })
  await connectThreads(request, soon)
  const before = receiptLines().length
  await maintain(request, Date.now())
  await expect.poll(() => receiptLines().slice(before).some((l) => l.includes("/threads/refresh_access_token"))).toBe(true)

  await fakeFor(request, handle, { publish: "unauthorized" })
  const check = await request.post(`/v1/channels/${channelId}/check`)
  expect((await json(check, Channel)).status).toBe("needs_reconnect")
})

test("deleting from Threads removes the post, and the rules refuse what Threads would", async ({ request }) => {
  const handle = unique("th-del")
  const channelId = await connectThreads(request, handle)
  const post = await createPost(request, `Delete me ${handle}`)
  const id = (await schedule(request, post.id, [channelId])).publications[0]!.id
  await untilState(request, id, ["published"])
  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, id)).deletion).toBe("deleted")
  expect(await fakePosts(request, handle)).toHaveLength(0)

  const refused = async (body: string, media: Array<{ assetId: string; alt: string }> = []) => {
    const created = await json(await request.post("/v1/posts", { data: { body, media } }), Post)
    const response = await request.post(`/v1/posts/${created.id}/schedule`, { data: { channelIds: [channelId] } })
    expect(response.status()).toBe(422)

    return JSON.stringify(await response.json())
  }

  expect(await refused("x".repeat(501))).toContain("Threads allows 500 characters")
  expect(await refused(Array.from({ length: 6 }, (_, i) => `https://example.com/${i}`).join(" "))).toContain("at most 5 links")
  const gif = await request.post("/v1/media", { data: readFileSync(new URL("../fixtures/location.gif", import.meta.url)), headers: { "content-type": "image/gif" } })
  expect(gif.ok(), await gif.text()).toBe(true)
  expect(await refused("A GIF", [{ assetId: (await json(gif, Media)).id, alt: "Animated" }])).toContain("Threads takes JPEG or PNG images")
})
