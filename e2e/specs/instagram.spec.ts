/**
 * Instagram, through J-Post's real Instagram adapter talking to the fake
 * network's copy of the Instagram API with Facebook Login
 * (e2e/fake/instagram.ts).
 *
 * fixtures/square.jpg (96x96) and fixtures/tall.jpg (64x128) are solid
 * #2d7991, made with ffmpeg 6.1.1:
 *   ffmpeg -f lavfi -i color=c=0x2d7991:s=96x96 -frames:v 1 -q:v 2 square.jpg
 *   ffmpeg -f lavfi -i color=c=0x2d7991:s=64x128 -frames:v 1 -q:v 2 tall.jpg
 *
 * Failure modes guarded against:
 * - the consent URL lacks config_id or carries scope, a denied or replayed consent connects, or the token reaches the browser
 * - a sign-in that shares no Instagram account, or several, connects one anyway
 * - media_publish is called before the container is FINISHED
 * - a post publishes twice, or not at all, when the publish call's answer is lost or it never arrived
 * - media reaches Instagram other than as stored, with location, or the public link is stored anywhere
 * - carousel items carry a caption, a Reel is sent as VIDEO or with alt text, or images lose their alt text
 * - a full quota or the daily limit (code 9) is taken for a rejection, spam (2207051) is retried, or code -1 is taken for a rejection
 * - processing errors keep Meta's links in the stored message
 * - a token close to expiry is not refreshed, or a revoked one is mistaken for a rejected post
 * - deleting does not delete, or a missing delete permission looks like anything but a reason to reconnect
 * - posts Instagram refuses (text only, over 2200 characters, 31 hashtags, 21 mentions, PNG, outside 4:5 to 1.91:1, 5 images, a video under 3 s) are accepted
 */
import { addAccounts, expect, test, type APIRequestContext, receiptsFile } from "../support.ts"
import { Schema } from "effect"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { Channel, Health, Media } from "../../packages/domain/src/api.ts"
import { MAINTENANCE_CRON } from "../../packages/domain/src/publication.ts"
import { chooseNetwork, createPost, fakeFor, fakePosts, fakePostsOf, json, jsonLine, publication, Receipt, schedule, tick, unique, untilState } from "../support.ts"

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url))
const CLIP = fixture("clip.mp4")

const startUrl = async (request: APIRequestContext) => {
  const start = await request.post("/v1/channels/oauth/instagram/connect")
  expect(start.ok(), await start.text()).toBe(true)

  return new URL((await json(start, Schema.Struct({ url: Schema.String }))).url)
}

/** Goes through the consent page's quick path and answers where J-Post sent the browser back to. */
const consentAs = async (request: APIRequestContext, handle: string) => {
  const consent = await startUrl(request)
  consent.searchParams.set("__handle", handle)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  expect(approved.status()).toBe(302)
  const callback = new URL(approved.headers().location!)
  const done = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })

  return new URL(done.headers().location!, "http://x").searchParams
}

const connectInstagram = async (request: APIRequestContext, handle: string) => {
  const back = await consentAs(request, handle)
  expect(back.get("error")).toBeNull()

  return back.get("connected")!
}

const upload = async (request: APIRequestContext, name: string, mime: string) => {
  const response = await request.post("/v1/media", { data: fixture(name), headers: { "content-type": mime } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Media)).id
}

const uploadClip = async (request: APIRequestContext, durationMs: number) => {
  const response = await request.post("/v1/media", {
    data: CLIP, headers: { "content-type": "video/mp4", "x-media-width": "640", "x-media-height": "360", "x-media-duration-ms": String(durationMs) },
  })

  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Media)).id
}

/** What the fake Instagram adds to a receipt (e2e/fake/instagram.ts). */
const Sent = Schema.Struct({
  ...Receipt.fields,
  mediaType: Schema.optional(Schema.NullOr(Schema.String)),
  carouselItem: Schema.optional(Schema.Boolean),
  caption: Schema.optional(Schema.Boolean),
  altText: Schema.optional(Schema.NullOr(Schema.String)),
  shareToFeed: Schema.optional(Schema.NullOr(Schema.String)),
  from: Schema.optional(Schema.String),
})

/** The fake network's receipts for one handle. */
const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const FetchedMedia = Schema.Struct({ kind: Schema.String, sha256: Schema.String, hasLocation: Schema.Boolean, status: Schema.Finite, alt: Schema.String })

const fakeMedia = async (request: APIRequestContext, handle: string) =>
  (await fakePostsOf(request, handle, Schema.Struct({ handle: Schema.String, media: Schema.Array(FetchedMedia) }))).flatMap((p) => p.media)

/** Fires the daily maintenance run (token refresh, health checks) as if the clock read `time`. */
const maintain = async (request: APIRequestContext, time: number) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(MAINTENANCE_CRON)}&time=${time}`)).ok()).toBe(true)

const publishNow = async (request: APIRequestContext, channelId: string, body: string, media: Array<{ assetId: string; alt: string }>) => {
  const post = await createPost(request, body, media)

  return (await schedule(request, post.id, [channelId])).publications[0]!.id
}

/** Waits until the first attempt is over and the publication waits for another. A new one is "scheduled" too. */
const untilRetried = async (request: APIRequestContext, id: string) => {
  await expect.poll(async () => {
    const p = await publication(request, id)

    return p.state === "scheduled" && p.attemptCount > 0
  }, { timeout: 60_000 }).toBe(true)

  return publication(request, id)
}

test("an Instagram account connects through Facebook's dialog, and only one shared account connects", async ({ page, request }) => {
  const consent = await startUrl(request)
  expect(consent.pathname).toBe("/instagram/v27.0/dialog/oauth")
  expect(consent.searchParams.get("config_id")).toBe("fake-instagram-config")
  expect(consent.searchParams.get("response_type")).toBe("code")
  expect(consent.searchParams.has("scope")).toBe(false)
  expect((await json(await request.get("/v1/health"), Health)).networks.instagram).toBe(true)

  const handle = unique("ig-ui")
  await page.goto("/channels")
  await chooseNetwork(page, "Instagram")
  await page.getByRole("button", { name: "Continue to Instagram" }).click()
  await page.getByLabel("Instagram handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()
  await expect(page.getByRole("status").filter({ hasText: "Connected" })).toHaveText(`Connected @${handle} on Instagram.`)
  await expect(page.getByTestId("channel").filter({ hasText: `@${handle}` })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("instagram-connected.png"), fullPage: true })
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels).toContainEqual(expect.objectContaining({ network: "instagram", handle: `@${handle}` }))
  expect(JSON.stringify(await page.context().storageState())).not.toContain("tok-")

  await chooseNetwork(page, "Instagram")
  await page.getByRole("button", { name: "Continue to Instagram" }).click()
  await page.getByLabel("Instagram handle").fill(unique("ig-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("Instagram did not grant access.")

  // A consent answer can be used once.
  const again = await startUrl(request)
  again.searchParams.set("__handle", unique("ig-replay"))
  const callback = new URL((await request.get(again.toString(), { maxRedirects: 0 })).headers().location!)
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("connected=")
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")

  const none = unique("ig-none")
  await fakeFor(request, none, { igAccounts: 0 })
  expect((await consentAs(request, none)).get("error")).toContain("No Instagram professional account is linked")
  const several = unique("ig-several")
  await fakeFor(request, several, { igAccounts: 2 })
  expect((await consentAs(request, several)).get("error")).toContain("You shared 2 Instagram accounts")
  const after = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(after.map((c) => c.handle)).not.toContain(`@${several}`)
})

test("an image, a carousel and a Reel publish once each, with the media Instagram fetched intact", async ({ request }) => {
  const handle = unique("ig-pub")
  const channelId = await connectInstagram(request, handle)
  const square = await upload(request, "square.jpg", "image/jpeg")
  const single = await publishNow(request, channelId, "One square", [{ assetId: square, alt: "A square" }])
  const singleDone = await untilState(request, single, ["published"])
  expect(singleDone.externalUrl).toContain("/instagram/p/")
  const carousel = await publishNow(request, channelId, "Three squares", ["First", "Second", "Third"].map((alt) => ({ assetId: square, alt })))
  await untilState(request, carousel, ["published"])

  // A Reel processes for a while before it can be published.
  await fakeFor(request, handle, { processMs: 3000 })
  const reel = await publishNow(request, channelId, "A reel", [{ assetId: await uploadClip(request, 3000), alt: "A test pattern" }])
  await untilState(request, reel, ["processing"])
  await untilState(request, reel, ["published"], 30_000)

  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual(["One square", "Three squares", "A reel"])
  const stored = createHash("sha256").update(new Uint8Array(await (await request.get(`/v1/media/${square}/file`)).body())).digest("hex")
  const media = await fakeMedia(request, handle)
  expect(media.map((m) => m.kind)).toEqual(["image", "image", "image", "image", "video"])
  expect(media.every((m) => m.status === 200 && !m.hasLocation)).toBe(true)
  expect(media.filter((m) => m.kind === "image").every((m) => m.sha256 === stored)).toBe(true)
  expect(media.find((m) => m.kind === "video")!.sha256).toBe(createHash("sha256").update(CLIP).digest("hex"))
  expect(media.map((m) => m.alt)).toEqual(["A square", "First", "Second", "Third", ""])

  const sent = receipts(handle)
  const containers = sent.filter((r) => r.path.endsWith("/media"))
  expect(containers.map((r) => [r.mediaType, r.carouselItem, r.caption, r.altText])).toEqual([
    [null, false, true, "A square"],
    [null, true, false, "First"],
    [null, true, false, "Second"],
    [null, true, false, "Third"],
    ["CAROUSEL", false, true, null],
    ["REELS", false, true, null],
  ])
  expect(containers.at(-1)!.shareToFeed).toBe("true")
  // Every publish call found its container finished.
  const publishes = sent.filter((r) => r.path.endsWith("/media_publish"))
  expect(publishes).toHaveLength(3)
  expect(publishes.every((r) => r.status === 200)).toBe(true)

  // The public links Instagram fetched are never stored.
  expect(JSON.stringify(await publication(request, single))).not.toContain("/v1/public-media/")
})

test("a lost answer is found, one that never arrived is retried, code -1 is retried and a processing error is refused", async ({ request }) => {
  const handle = unique("ig-lost")
  const channelId = await connectInstagram(request, handle)
  const image = [{ assetId: await upload(request, "square.jpg", "image/jpeg"), alt: "A square" }]

  await fakeFor(request, handle, { publish: "timeout-after" })
  const found = await untilState(request, await publishNow(request, channelId, `Lost answer ${handle}`, image), ["published"], 60_000)
  expect(found.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
  expect(await fakePosts(request, handle)).toHaveLength(1)

  await fakeFor(request, handle, { publish: "timeout-before" })
  const never = await publishNow(request, channelId, `Never arrived ${handle}`, image)
  const retry = await untilRetried(request, never)
  await fakeFor(request, handle, { publish: "ok" })
  await tick(request, retry.dueAt + 1000)
  await untilState(request, never, ["published"])
  expect(await fakePosts(request, handle)).toHaveLength(2)

  await fakeFor(request, handle, { publish: "error" })
  const troubled = await untilRetried(request, await publishNow(request, channelId, `Server trouble ${handle}`, image))
  expect(troubled.errorCode).toBeNull()
  expect(await fakePosts(request, handle)).toHaveLength(2)

  await fakeFor(request, handle, { processResult: "error" })
  const failed = await untilState(request, await publishNow(request, channelId, `Bad media ${handle}`, image), ["failed"])
  expect(failed.errorCode).toBe("processing_failed")
  expect(failed.errorMessage).toContain("2207026")
  expect(failed.errorMessage).not.toContain("http")
})

test("a full quota and the daily limit wait, spam is refused once, a token close to expiry is refreshed and a revoked one asks to reconnect", async ({ request }) => {
  const handle = unique("ig-limits")
  const channelId = await connectInstagram(request, handle)
  const image = [{ assetId: await upload(request, "square.jpg", "image/jpeg"), alt: "A square" }]

  await fakeFor(request, handle, { quotaTotal: 0 })
  const full = await untilRetried(request, await publishNow(request, channelId, `Over quota ${handle}`, image))
  expect(full.dueAt).toBeGreaterThan(Date.now() + 50 * 60_000)

  await fakeFor(request, handle, { publish: "rate-limit" })
  const limited = await untilRetried(request, await publishNow(request, channelId, `Daily limit ${handle}`, image))
  expect(limited.dueAt).toBeGreaterThan(Date.now() + 50 * 60_000)

  await fakeFor(request, handle, { publish: "reject" })
  const spam = await untilState(request, await publishNow(request, channelId, `Spam ${handle}`, image), ["failed"])
  expect(spam.errorCode).toBe("2207051")
  expect(spam.attemptCount).toBe(1)
  expect(await fakePosts(request, handle)).toHaveLength(0)

  // A token with three days left is refreshed by the daily run.
  const soon = unique("ig-soon")
  await fakeFor(request, soon, { tokenTtlS: 3 * 24 * 60 * 60 })
  await connectInstagram(request, soon)
  await maintain(request, Date.now())
  await expect.poll(() => receipts(soon).some((r) => r.from === "long-lived" && r.status === 200)).toBe(true)

  await fakeFor(request, handle, { publish: "unauthorized" })
  const check = await request.post(`/v1/channels/${channelId}/check`)
  expect((await json(check, Channel)).status).toBe("needs_reconnect")
})

test("the rules refuse what Instagram would, and deleting removes posts or asks to reconnect for permission", async ({ request }) => {
  const handle = unique("ig-del")
  const channelId = await connectInstagram(request, handle)
  const square = { assetId: await upload(request, "square.jpg", "image/jpeg"), alt: "A square" }

  const refused = async (body: string, media: Array<{ assetId: string; alt: string }>) => {
    const created = await createPost(request, body, media)
    const response = await request.post(`/v1/posts/${created.id}/schedule`, { data: { channelIds: [channelId] } })
    expect(response.status()).toBe(422)

    return JSON.stringify(await response.json())
  }

  expect(await refused("Only words", [])).toContain("Instagram needs an image or a video.")
  expect(await refused("x".repeat(2201), [square])).toContain("Instagram allows 2200 characters")
  expect(await refused(Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(" "), [square])).toContain("at most 30 hashtags")
  expect(await refused(Array.from({ length: 21 }, (_, i) => `@user${i}`).join(" "), [square])).toContain("at most 20 @mentions")
  expect(await refused("A PNG", [{ assetId: await upload(request, "location.png", "image/png"), alt: "Blue" }])).toContain("Instagram takes JPEG images.")
  expect(await refused("Too tall", [{ assetId: await upload(request, "tall.jpg", "image/jpeg"), alt: "Tall" }])).toContain("from 4:5 to 1.91:1; one is 64×128")
  expect(await refused("Five", Array.from({ length: 5 }, () => square))).toContain("Instagram allows 4 images.")
  expect(await refused("Short", [{ assetId: await uploadClip(request, 2000), alt: "Short" }])).toContain("at least 3 seconds")
  // An address is not a mention.
  const emails = await createPost(request, Array.from({ length: 21 }, (_, i) => `me${i}@example.com`).join(" "), [square])
  expect((await request.post(`/v1/posts/${emails.id}/schedule`, { data: { channelIds: [channelId] } })).ok()).toBe(true)
  await expect.poll(async () => (await fakePosts(request, handle)).length).toBe(1)

  const single = await publishNow(request, channelId, "Delete me", [square])
  const carousel = await publishNow(request, channelId, "Delete the album", [square, square])
  await untilState(request, single, ["published"])
  await untilState(request, carousel, ["published"])

  for (const id of [single, carousel]) {
    expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
    await expect.poll(async () => (await publication(request, id)).deletion).toBe("deleted")
  }

  expect((await request.post(`/v1/publications/${single}/delete`)).status()).toBe(409)
  expect((await fakePosts(request, handle)).map((p) => p.text)).not.toContain("Delete me")

  // Without the delete permission the post stays, and reconnecting with it lets the deletion through.
  const kept = await publishNow(request, channelId, "Keep me for now", [square])
  await untilState(request, kept, ["published"])
  await fakeFor(request, handle, { canDelete: false })
  expect((await request.post(`/v1/publications/${kept}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, kept)).deletion).toBe("failed")
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels.find((c) => c.id === channelId)!.status).toBe("needs_reconnect")
  expect((await fakePosts(request, handle)).map((p) => p.text)).toContain("Keep me for now")
  await fakeFor(request, handle, { canDelete: true })
  expect(await connectInstagram(request, handle)).toBe(channelId)
  expect((await request.post(`/v1/publications/${kept}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, kept)).deletion).toBe("deleted")
  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual([expect.stringContaining("me0@example.com")])
})

test("a photo cropped to Portrait (4:5) in the composer stays within Instagram's aspect range and publishes", async ({ page, request }) => {
  const handle = unique("ig-portrait")
  await connectInstagram(request, handle)
  await page.goto("/compose")
  await addAccounts(page, handle)

  // A phone-sized photo: rounding its 4:5 crop and its scaling to 2048 px used to land at 1638×2048, just under 4:5.
  const photo = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(4032, 3024)
    const context = canvas.getContext("2d")!
    context.fillStyle = "#468"
    context.fillRect(0, 0, 4032, 3024)

    return Array.from(new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 })).arrayBuffer()))
  })

  await page.locator('input[type="file"]').setInputFiles({ name: "phone.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photo) })
  await page.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Portrait (4:5)" })
  await page.getByRole("button", { name: "Use image" }).click()
  const image = page.locator("li img")
  await expect(image).toHaveCount(1)
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => [element.naturalWidth, element.naturalHeight])).toEqual([1639, 2048])
  await page.getByRole("button", { name: "Publish" }).click()
  await expect.poll(async () => (await fakePosts(request, handle)).length, { timeout: 30_000 }).toBe(1)
})
