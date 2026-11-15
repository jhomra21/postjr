/**
 * Instagram, through PostJr's real Instagram adapter talking to the fake
 * network's copy of the Instagram API with Unified Login
 * (e2e/fake/instagram.ts).
 *
 * fixtures/square.jpg (96x96) and fixtures/tall.jpg (64x128) are solid
 * #2d7991, made with ffmpeg 6.1.1:
 *   ffmpeg -f lavfi -i color=c=0x2d7991:s=96x96 -frames:v 1 -q:v 2 square.jpg
 *   ffmpeg -f lavfi -i color=c=0x2d7991:s=64x128 -frames:v 1 -q:v 2 tall.jpg
 *
 * Failure modes guarded against:
 * - the consent URL lacks the login configuration or carries a scope list, a denied or replayed consent connects, or the token reaches the browser
 * - a login that shares no Instagram account, or several, connects, or the system user is taken for the account (Graph calls must name the account)
 * - media_publish is called before the container is FINISHED
 * - a post publishes twice, or not at all, when the publish call's answer is lost or it never arrived
 * - media reaches Instagram other than as stored, with location, or the public link is stored anywhere
 * - carousel items carry a caption, a Reel is sent as VIDEO or with alt text, or images lose their alt text
 * - a full quota or the daily limit (code 9) is taken for a rejection, spam (2207051) is retried, or code -1 is taken for a rejection
 * - processing errors keep Meta's links in the stored message
 * - a revoked token is mistaken for a rejected post
 * - PostJr calls a delete Meta does not document for Unified Login, or a copy cannot be marked deleted
 * - posts Instagram refuses (text only, over 2200 characters, 31 hashtags, 21 mentions, PNG, outside 4:5 to 1.91:1, 21 images, a video under 3 s) are accepted
 * - a carousel of six images loses an item or its order, or sends a caption on an item
 * - a carousel that mixes images and videos is sent as a Reel, sends a video item as REELS or with alt text, creates the carousel before
 *   its videos finished processing, or publishes more than once; one video alone stops being a Reel
 * - 21 images and videos together are accepted
 */
import { postNow, addAccounts, expect, test, type APIRequestContext, receiptsFile } from "../support.ts"
import { Schema } from "effect"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { Channel, Health } from "../../packages/domain/src/api.ts"
import { chooseNetwork, createPost, fakeFor, fakePosts, fakePostsOf, json, jsonLine, publication, Receipt, schedule, tick, unique, untilState } from "../support.ts"
import { CLIP_MP4 as CLIP, fixture, uploadImage, uploadVideo } from "../fixtures.ts"
import { connectVia, startUrl } from "../oauth.ts"

const upload = async (request: APIRequestContext, name: string, mime: string) => (await uploadImage(request, fixture(name), mime)).id

const uploadClip = async (request: APIRequestContext, durationMs: number) => (await uploadVideo(request, CLIP, { width: 640, height: 360, durationMs })).id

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

test("an Instagram account connects through Unified Login", async ({ page, request }) => {
  const consent = await startUrl(request, "instagram")
  expect(consent.pathname).toBe("/instagram/dialog/oauth")
  expect(consent.searchParams.get("client_id")).toBe("fake-instagram-app")
  expect(consent.searchParams.get("response_type")).toBe("code")
  expect(consent.searchParams.get("config_id")).toBe("fake-instagram-config")
  expect(consent.searchParams.has("scope")).toBe(false)
  expect((await json(await request.get("/v1/health"), Health)).networks.instagram).toBe(true)

  // A login that shares no Instagram account, or several, connects nothing.
  for (const igAccounts of [0, 2]) {
    const shared = unique(`ig-shared${igAccounts}`)
    await fakeFor(request, shared, { igAccounts })
    const refused = await startUrl(request, "instagram")
    refused.searchParams.set("__handle", shared)
    const callback = new URL((await request.get(refused.toString(), { maxRedirects: 0 })).headers().location!)
    expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")
  }

  const handle = unique("ig-ui")
  await page.goto("/channels")
  await chooseNetwork(page, "Instagram")
  await page.getByLabel("Instagram handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()
  await expect(page.getByRole("status").filter({ hasText: "Connected" })).toHaveText(`Connected @${handle} on Instagram.`)
  await expect(page.getByTestId("channel").filter({ hasText: `@${handle}` })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("instagram-connected.png"), fullPage: true })
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels).toContainEqual(expect.objectContaining({ network: "instagram", handle: `@${handle}` }))
  expect(JSON.stringify(await page.context().storageState())).not.toContain("tok-")

  await chooseNetwork(page, "Instagram")
  await page.getByLabel("Instagram handle").fill(unique("ig-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("Instagram did not grant access.")

  // A consent answer can be used once.
  const again = await startUrl(request, "instagram")
  again.searchParams.set("__handle", unique("ig-replay"))
  const callback = new URL((await request.get(again.toString(), { maxRedirects: 0 })).headers().location!)
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("connected=")
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")
})

test("an image, a carousel and a Reel publish once each, with the media Instagram fetched intact", async ({ request }) => {
  const handle = unique("ig-pub")
  const channelId = await connectVia(request, "instagram", handle)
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

test("a carousel of six images publishes once, in order, with alt text and no item captions", async ({ request }) => {
  const handle = unique("ig-six")
  const channelId = await connectVia(request, "instagram", handle)
  const square = await upload(request, "square.jpg", "image/jpeg")
  const alts = Array.from({ length: 6 }, (_, i) => `Slide ${i + 1}`)
  const id = await publishNow(request, channelId, "Six slides", alts.map((alt) => ({ assetId: square, alt })))
  await untilState(request, id, ["published"])

  expect((await fakeMedia(request, handle)).map((m) => m.alt)).toEqual(alts)
  const containers = receipts(handle).filter((r) => r.path.endsWith("/media"))
  expect(containers.map((r) => [r.mediaType, r.carouselItem, r.caption])).toEqual([...alts.map(() => [null, true, false]), ["CAROUSEL", false, true]])
  expect(receipts(handle).filter((r) => r.path.endsWith("/media_publish"))).toHaveLength(1)
})

test("images and a video make one carousel, created only after the video finished; one video alone is still a Reel", async ({ request }) => {
  const handle = unique("ig-mixed")
  const channelId = await connectVia(request, "instagram", handle)
  const square = await upload(request, "square.jpg", "image/jpeg")
  const clip = await uploadClip(request, 3000)

  // The video takes a while to process, as Meta's do; the carousel cannot be made before it is done.
  await fakeFor(request, handle, { processMs: 3000 })

  const id = await publishNow(request, channelId, "Mixed carousel", [
    { assetId: square, alt: "First image" },
    { assetId: clip, alt: "A test pattern" },
    { assetId: square, alt: "Last image" },
  ])

  await untilState(request, id, ["processing"])
  const done = await untilState(request, id, ["published"], 60_000)
  expect(done.errorCode).toBeNull()

  const media = await fakeMedia(request, handle)
  expect(media.map((m) => m.kind)).toEqual(["image", "video", "image"])
  expect(media.every((m) => m.status === 200 && !m.hasLocation)).toBe(true)
  expect(media.map((m) => m.alt)).toEqual(["First image", "", "Last image"])
  expect(media[1]!.sha256).toBe(createHash("sha256").update(CLIP).digest("hex"))

  const containers = receipts(handle).filter((r) => r.path.endsWith("/media"))
  expect(containers.map((r) => [r.mediaType, r.carouselItem, r.caption, r.altText])).toEqual([
    [null, true, false, "First image"],
    ["VIDEO", true, false, null],
    [null, true, false, "Last image"],
    ["CAROUSEL", false, true, null],
  ])

  const publishes = receipts(handle).filter((r) => r.path.endsWith("/media_publish"))
  expect(publishes).toHaveLength(1)
  expect(publishes[0]!.status).toBe(200)

  // One video alone is still a Reel.
  await fakeFor(request, handle, { processMs: 0 })
  await untilState(request, await publishNow(request, channelId, "Alone", [{ assetId: clip, alt: "A test pattern" }]), ["published"], 30_000)
  expect(receipts(handle).filter((r) => r.path.endsWith("/media")).at(-1)!.mediaType).toBe("REELS")

  // A mixed carousel holds up to 20 items.
  const over = await createPost(request, "Twenty-one items", [{ assetId: clip, alt: "A test pattern" }, ...Array.from({ length: 20 }, () => ({ assetId: square, alt: "A square" }))])
  const refused = await request.post(`/v1/posts/${over.id}/schedule`, { data: { channelIds: [channelId] } })
  expect(refused.status()).toBe(422)
  expect(JSON.stringify(await refused.json())).toContain("Instagram allows 20 images and videos in one post.")
})

test("a lost answer is found, one that never arrived is retried, code -1 is retried and a processing error is refused", async ({ request }) => {
  const handle = unique("ig-lost")
  const channelId = await connectVia(request, "instagram", handle)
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

test("a full quota and the daily limit wait, spam is refused once, a revoked token asks to reconnect", async ({ request }) => {
  const handle = unique("ig-limits")
  const channelId = await connectVia(request, "instagram", handle)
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

  await fakeFor(request, handle, { publish: "unauthorized" })
  const check = await request.post(`/v1/channels/${channelId}/check`)
  expect((await json(check, Channel)).status).toBe("needs_reconnect")
})

test("the rules refuse what Instagram would, and a published copy is marked deleted, not deleted through the API", async ({ request }) => {
  const handle = unique("ig-del")
  const channelId = await connectVia(request, "instagram", handle)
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
  expect(await refused("Twenty-one", Array.from({ length: 21 }, () => square))).toContain("Instagram allows 20 images.")
  expect(await refused("Short", [{ assetId: await uploadClip(request, 2000), alt: "Short" }])).toContain("at least 3 seconds")
  // An address is not a mention.
  const emails = await createPost(request, Array.from({ length: 21 }, (_, i) => `me${i}@example.com`).join(" "), [square])
  expect((await request.post(`/v1/posts/${emails.id}/schedule`, { data: { channelIds: [channelId] } })).ok()).toBe(true)
  await expect.poll(async () => (await fakePosts(request, handle)).length).toBe(1)

  // Meta documents its delete call for Facebook Login only: PostJr refuses to try, and the owner marks the copy deleted after deleting it in Instagram.
  const published = await publishNow(request, channelId, "Delete me in Instagram", [square])
  await untilState(request, published, ["published"])
  const refusal = await request.post(`/v1/publications/${published}/delete`)
  expect(refusal.status()).toBe(409)
  expect(JSON.stringify(await refusal.json())).toContain("Instagram doesn't let apps delete posts")
  expect((await publication(request, published)).deletion).toBeNull()
  expect((await fakePosts(request, handle)).map((p) => p.text)).toContain("Delete me in Instagram")

  expect((await request.post(`/v1/publications/${published}/mark-deleted`)).ok()).toBe(true)
  expect((await publication(request, published)).deletion).toBe("deleted")
})

test("a photo cropped to Portrait (4:5) in the composer stays within Instagram's aspect range and publishes", async ({ page, request }) => {
  const handle = unique("ig-portrait")
  await connectVia(request, "instagram", handle)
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
  const image = page.locator("li img")
  await expect(image).toHaveCount(1)
  await page.getByRole("button", { name: "Edit image 1" }).click()
  await page.getByRole("combobox", { name: "Crop" }).selectOption({ label: "Portrait (4:5)" })
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => [element.naturalWidth, element.naturalHeight])).toEqual([1639, 2048])
  await postNow(page)
  await page.getByRole("button", { name: "Publish" }).click()
  await expect.poll(async () => (await fakePosts(request, handle)).length, { timeout: 30_000 }).toBe(1)
})
