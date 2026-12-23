/**
 * TikTok photo posts (a carousel TikTok pulls from PostJr's public media links) and drafts sent to the creator's
 * TikTok inbox, through PostJr's real TikTok adapter against the fake network's TikTok (e2e/fake/tiktok.ts).
 * Screenshots of the composer's TikTok settings in each mode go to e2e/results/tiktok-modes/.
 *
 * Failure modes guarded against:
 * - a photo post sends bytes or a link that is not PostJr's expiring public media link (/v1/public-media/), sends GPS, or sends the photos out of order
 * - a photo's title, description, privacy or comment choice does not reach TikTok, or Duet and Stitch are sent for a photo
 * - the composer picks a privacy for a photo post, shows Duet or Stitch for it, drops the disclosure, or lets it go with no privacy
 * - a TikTok that has not verified PostJr's media host (url_ownership_unverified) is retried forever, or the owner is not told what to verify
 * - TikTok failing to pull a photo (photo_pull_failed) ends the post for good, or a retry posts it twice
 * - a lost photo init answer is retried (TikTok may already be posting it)
 * - a video from an unverified media host is retried, direct or to the inbox, or the message speaks of photos only
 * - Add music is offered for a video or an inbox draft, is on by default, or does not reach TikTok as post_info.auto_add_music on a direct photo post
 * - a photo over 1080p (fixtures/large-wide.jpg 2400x1600 and large-tall.jpg 1600x2400, solid #2d7991, made with
 *   `ffmpeg -f lavfi -i color=c=0x2d7991:s=2400x1600 -frames:v 1 -q:v 2 large-wide.jpg`) is refused, or reaches TikTok larger than 1920x1080,
 *   enlarged, not as a JPEG, or with its aspect changed
 * - a draft for the inbox is called Published anywhere (calendar chip, history row, command palette), or its words are not "Sent as draft"
 * - a draft sends a privacy, a title or a disclosure TikTok does not take, or the composer asks for them
 * - a channel without video.upload (connected before PostJr asked for it) can choose the inbox, or the copy fails without saying what to do
 * - a missing video.upload stops the same channel's direct posts
 * - the 5-drafts-a-day limit fails the post for good instead of waiting
 * - the publication.published webhook of a draft does not say inbox
 */
import { Schema } from "effect"
import { mkdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Channel, Post, TikTokCreator } from "../../packages/domain/src/api.ts"
import type { TikTokSettings } from "../../packages/domain/src/networks.ts"
import { CLIP_MP4, fixture, LOCATION_GIF, LOCATION_JPG, SQUARE_JPG, TALL_JPG, uploadImage, uploadVideo } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { addAccounts, createPost, expect, fakeFor, fakePostsOf, json, jsonLine, publication, Receipt, receiptsFile, test, tick, unique, untilState, type APIRequestContext } from "../support.ts"

const SHOTS = fileURLToPath(new URL("../results/tiktok-modes/", import.meta.url))

/** What the fake TikTok adds to a receipt (e2e/fake/tiktok.ts). */
const Sent = Schema.Struct({
  ...Receipt.fields,
  publishId: Schema.optional(Schema.String),
  postMode: Schema.optional(Schema.String),
  photoUrls: Schema.optional(Schema.Array(Schema.String)),
  // The file holds every earlier spec of this worker, some with a code that is not a string.
  code: Schema.optional(Schema.Unknown),
})

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle)
const inits = (handle: string) => receipts(handle).filter((r) => r.path === "/tiktok/init" && r.status === 200)

const Fetched = Schema.Struct({ status: Schema.Finite, bytes: Schema.Finite, mime: Schema.String, sha256: Schema.String, hasLocation: Schema.Boolean, width: Schema.Finite, height: Schema.Finite })

const TikTokPost = Schema.Struct({
  id: Schema.String,
  handle: Schema.String,
  text: Schema.String,
  mode: Schema.Literals(["direct", "inbox"]),
  postInfo: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Boolean])),
  photos: Schema.Array(Fetched),
  video: Schema.NullOr(Schema.Struct({ bytes: Schema.Finite })),
})

const tiktokPosts = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, TikTokPost)

const PRIVATE: TikTokSettings = { privacy: "SELF_ONLY" }
const INBOX: TikTokSettings = { mode: "inbox" }
const PUBLIC_MEDIA = /^http:\/\/localhost:\d+\/v1\/public-media\/[^/]+$/

const image = async (request: APIRequestContext, data: Buffer = SQUARE_JPG) => (await uploadImage(request, data, "image/jpeg")).id
const clip = async (request: APIRequestContext) => (await uploadVideo(request, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })).id

/** Creates a post for one TikTok channel and publishes it now; answers the publication id. */
const publishNow = async (request: APIRequestContext, channelId: string, body: string, assetIds: ReadonlyArray<string>, tiktok: TikTokSettings) => {
  const response = await request.post("/v1/posts", {
    data: { body, media: assetIds.map((assetId) => ({ assetId, alt: "A test pattern" })), variants: [{ channelId, body: null, tiktok }], schedule: { channelIds: [channelId] } },
  })

  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications[0]!.id
}

const onlyPublication = async (request: APIRequestContext, postId: string) => (await json(await request.get(`/v1/posts/${postId}`), Post)).publications[0]!

const untilRetried = async (request: APIRequestContext, id: string) => {
  await expect.poll(async () => {
    const p = await publication(request, id)

    return p.state === "scheduled" && p.attemptCount > 0
  }, { timeout: 60_000 }).toBe(true)

  return publication(request, id)
}

test("a photo carousel is chosen as photos, publishes with TikTok pulling PostJr's public links, and keeps the guidelines", async ({ page, request }) => {
  const handle = unique("tt-photo")
  await connectVia(request, "tiktok", handle)
  mkdirSync(SHOTS, { recursive: true })
  const first = await image(request, LOCATION_JPG)
  const second = await image(request, TALL_JPG)
  const description = `Harbour walk ${"x".repeat(2300)}`
  const draft = await createPost(request, description, [{ assetId: first, alt: "The harbour" }, { assetId: second, alt: "The mast" }])
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  const panel = page.getByTestId("tiktok-settings")
  await expect(panel.getByText(`Posting to Fake ${handle} on TikTok.`)).toBeVisible()

  // Photo mode: only comments, no Duet or Stitch, nothing chosen for the person, photo wording.
  const privacy = panel.getByRole("combobox", { name: "Who can see this photo post" })
  await expect(privacy).toHaveValue("")
  await expect(panel.getByRole("checkbox", { name: "Allow comments" })).not.toBeChecked()
  await expect(panel.getByRole("checkbox", { name: "Allow Duet" })).toHaveCount(0)
  await expect(panel.getByRole("checkbox", { name: "Allow Stitch" })).toHaveCount(0)
  await expect(panel.getByRole("checkbox", { name: "Disclose photo content" })).not.toBeChecked()
  await expect(panel.getByRole("link", { name: "Music Usage Confirmation" })).toBeVisible()
  await expect(panel.getByText("up to 35 photos, JPEG, WebP or PNG, 20 MB each. PostJr scales them to 1080p and sends PNGs as JPEG.")).toBeVisible()
  await expect(panel.getByText("every post sent straight to your profile is Only me")).toBeVisible()
  await expect(panel.getByRole("radio", { name: "Post to your profile" })).toBeChecked()
  await expect(panel.getByRole("radio", { name: "Send to your TikTok inbox as a draft" })).toBeEnabled()

  // Music is offered for a direct photo post only: in the inbox the creator picks it in TikTok.
  await panel.getByRole("radio", { name: "Send to your TikTok inbox as a draft" }).check()
  await expect(panel.getByRole("checkbox", { name: "Add music" })).toHaveCount(0)
  await panel.getByRole("radio", { name: "Post to your profile" }).check()
  await expect(panel.getByRole("checkbox", { name: "Add music" })).not.toBeChecked()
  await expect(panel.getByText("TikTok picks a track for the photos.")).toBeVisible()
  await expect(panel.getByText("This account can post videos up to")).toHaveCount(0)
  const publish = page.getByRole("button", { name: "Post now", exact: true })
  await expect(page.getByTestId("issues").getByText("Choose who can see this TikTok post.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await expect(panel.getByRole("group", { name: "TikTok choices" })).toHaveAttribute("data-state", "needed")
  await expect(page.getByTestId("tiktok-photo-count")).toHaveText("1/2")

  await privacy.selectOption({ label: "Only me" })
  await expect(publish).toBeEnabled()
  await panel.getByLabel("Title").fill("Harbour walk")
  await panel.getByRole("checkbox", { name: "Disclose photo content" }).check()
  await expect(page.getByTestId("issues").getByText("You need to indicate if your content promotes yourself, a third party, or both.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await panel.getByRole("checkbox", { name: /^Your brand/ }).check()
  await expect(panel.getByText('Your photo will be labeled "Promotional content".')).toBeVisible()
  await panel.getByRole("checkbox", { name: "Allow comments" }).check()
  await panel.getByRole("checkbox", { name: "Add music" }).check()
  await panel.screenshot({ path: `${SHOTS}photo.png` })
  await page.screenshot({ path: test.info().outputPath("tiktok-photo-composer.png"), fullPage: true })

  // A title over 90 characters is refused before it is sent.
  await panel.getByLabel("Title").fill("t".repeat(91))
  await expect(page.getByTestId("issues").getByText("A TikTok photo title allows 90 characters; this has 91.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await panel.getByLabel("Title").fill("Harbour walk")
  await publish.click()

  await expect.poll(async () => (await tiktokPosts(request, handle)).length, { timeout: 30_000 }).toBe(1)
  const [post] = await tiktokPosts(request, handle)
  expect(post!.mode).toBe("direct")
  expect(post!.video).toBeNull()
  // The photos TikTok pulled: two, in the order sent, as JPEG, with the location PostJr strips from a public link gone.
  expect(post!.photos.map((p) => [p.status, p.mime, p.hasLocation])).toEqual([[200, "image/jpeg", false], [200, "image/jpeg", false]])
  expect(post!.photos[0]!.sha256).not.toBe(post!.photos[1]!.sha256)
  // Title and description are TikTok's two fields; Duet and Stitch do not exist for a photo.
  expect(post!.postInfo).toEqual({ title: "Harbour walk", description, privacy_level: "SELF_ONLY", disable_comment: false, brand_organic_toggle: true, brand_content_toggle: false, auto_add_music: true })
  expect(description.length).toBeGreaterThan(2200)

  const [init] = inits(handle)
  expect(init!.postMode).toBe("DIRECT_POST")
  expect(init!.photoUrls).toHaveLength(2)

  for (const url of init!.photoUrls!) expect(url).toMatch(PUBLIC_MEDIA)
  expect(new Set(init!.photoUrls).size).toBe(2)
  expect(readFileSync(receiptsFile(), "utf8")).not.toContain("/tiktok/put")

  const done = await untilState(request, (await onlyPublication(request, draft.id)).id, ["published"], 30_000)
  expect(done.inbox).toBe(false)
  expect(done.externalUrl).toBe(`https://www.tiktok.com/@${handle}`)
  expect(done.externalId).toMatch(/^v_pub_url~/)
})

test("a six-photo slideshow with music posts photos scaled to fit 1080p, and an inbox draft sends no music", async ({ request }) => {
  const handle = unique("tt-slides")
  const channelId = await connectVia(request, "tiktok", handle)
  const wide = await image(request, fixture("large-wide.jpg"))
  const tall = await image(request, fixture("large-tall.jpg"))
  const square = await image(request, SQUARE_JPG)

  // 2400×1600 and 1600×2400 are over 1080p either way round; the 96×96 square already fits and is served as stored.
  const done = await untilState(request, await publishNow(request, channelId, "Slideshow", [wide, tall, square, wide, tall, square], { ...PRIVATE, autoAddMusic: true }), ["published"], 30_000)
  expect(done.errorCode).toBeNull()

  const [post] = await tiktokPosts(request, handle)
  expect(post!.postInfo).toEqual({ description: "Slideshow", privacy_level: "SELF_ONLY", disable_comment: true, brand_organic_toggle: false, brand_content_toggle: false, auto_add_music: true })
  expect(post!.photos.map((p) => [p.status, p.mime, p.width, p.height, p.hasLocation])).toEqual([
    [200, "image/jpeg", 1620, 1080, false],
    [200, "image/jpeg", 1080, 1620, false],
    [200, "image/jpeg", 96, 96, false],
    [200, "image/jpeg", 1620, 1080, false],
    [200, "image/jpeg", 1080, 1620, false],
    [200, "image/jpeg", 96, 96, false],
  ])

  // The photos TikTok pulled all fit 1920×1080 either way round, and the init body carries the music field.
  for (const p of post!.photos) expect(Math.max(p.width, p.height) <= 1920 && Math.min(p.width, p.height) <= 1080).toBe(true)
  expect(inits(handle)[0]!.photoUrls).toHaveLength(6)

  // Without autoAddMusic nothing is sent for it, and an inbox draft never sends it: the creator picks the music in TikTok.
  await untilState(request, await publishNow(request, channelId, "Quiet", [square], PRIVATE), ["published"], 30_000)
  await untilState(request, await publishNow(request, channelId, "Draft", [square], { mode: "inbox", autoAddMusic: true }), ["published"], 30_000)
  const posts = await tiktokPosts(request, handle)
  expect(posts.find((p) => p.text === "Quiet")!.postInfo).not.toHaveProperty("auto_add_music")
  expect(posts.find((p) => p.text === "Draft")!.postInfo).not.toHaveProperty("auto_add_music")
})

test("a draft sent to the TikTok inbox ends sent to the inbox, never published, and the composer asks for no choices", async ({ page, request }) => {
  const handle = unique("tt-inbox")
  await connectVia(request, "tiktok", handle)
  mkdirSync(SHOTS, { recursive: true })
  const body = `Inbox draft ${handle}`
  const draft = await createPost(request, body, [{ assetId: await clip(request), alt: "A test pattern" }])
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  const panel = page.getByTestId("tiktok-settings")
  await expect(panel.getByText(`Posting to Fake ${handle} on TikTok.`)).toBeVisible()
  // Music is for photo posts: a video has none to add.
  await expect(panel.getByRole("checkbox", { name: "Add music" })).toHaveCount(0)
  await panel.screenshot({ path: `${SHOTS}video.png` })

  await panel.getByRole("radio", { name: "Send to your TikTok inbox as a draft" }).check()
  const note = panel.getByTestId("tiktok-inbox-note")
  await expect(note.getByText("Finish this post in TikTok")).toBeVisible()
  await expect(note.getByText(/open it in the TikTok app and finish the post there/)).toBeVisible()
  await expect(note.getByText('PostJr shows it as "Sent as draft", not as published')).toBeVisible()
  await expect(note.getByText("TikTok takes no text with a video draft")).toBeVisible()
  // A draft takes none of the choices: the creator makes them in TikTok.
  await expect(panel.getByRole("group", { name: "TikTok choices" })).toHaveCount(0)
  await expect(panel.getByRole("combobox")).toHaveCount(0)
  await expect(page.getByRole("combobox", { name: "Who can see this TikTok post" })).toHaveCount(0)
  // Every chosen account gets a draft, so the button says so.
  const publish = page.getByRole("button", { name: "Send draft now", exact: true })
  await expect(publish).toBeEnabled()
  await expect(page.getByTestId("issues")).toHaveCount(0)
  await panel.screenshot({ path: `${SHOTS}inbox.png` })
  await page.screenshot({ path: test.info().outputPath("tiktok-inbox-composer.png"), fullPage: true })
  await publish.click()

  await expect.poll(async () => (await tiktokPosts(request, handle)).length, { timeout: 30_000 }).toBe(1)
  const [post] = await tiktokPosts(request, handle)
  expect(post!.mode).toBe("inbox")
  // The inbox endpoint takes no post_info: no title, privacy or disclosure went with the video.
  expect(post!.postInfo).toEqual({})
  expect(post!.video).toMatchObject({ bytes: CLIP_MP4.length })
  expect(receipts(handle).filter((r) => r.path === "/tiktok/init" && r.status === 200)).toHaveLength(1)

  const done = await untilState(request, (await onlyPublication(request, draft.id)).id, ["published"], 30_000)
  expect(done.inbox).toBe(true)
  expect(done.externalId).toMatch(/^v_inbox_url~/)

  // Every place that names the copy says it went to the inbox, and none says Published.
  await page.goto("/history")
  const item = page.getByTestId("post-block").filter({ hasText: body })
  await expect(item.getByTestId("post-summary")).toHaveText("Sent as draft")
  await expect(item.getByText("Published")).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}inbox-history.png`, fullPage: true })
  // The calendar names it the same way.
  await page.goto("/")
  await expect(page.getByText("Sent as draft").first()).toBeVisible()
})

test("a photo draft for the inbox sends photos with MEDIA_UPLOAD, and five drafts a day is a wait, not a failure", async ({ request }) => {
  const handle = unique("tt-inbox-photo")
  const channelId = await connectVia(request, "tiktok", handle)
  const photo = await image(request)
  const sent = await untilState(request, await publishNow(request, channelId, "Draft with a title", [photo, await image(request, TALL_JPG)], { mode: "inbox", title: "Draft title" }), ["published"], 30_000)
  expect(sent.inbox).toBe(true)
  const [post] = await tiktokPosts(request, handle)
  expect(post!.mode).toBe("inbox")
  expect(post!.photos).toHaveLength(2)
  // An inbox photo draft keeps its title and description and sends no privacy.
  expect(post!.postInfo).toEqual({ title: "Draft title", description: "Draft with a title" })
  expect(inits(handle)[0]!.postMode).toBe("MEDIA_UPLOAD")
  expect(sent.externalId).toMatch(/^v_inbox_url~/)

  // TikTok keeps at most 5 drafts from an app waiting: the sixth waits a day, as the daily caps do.
  for (const n of [2, 3, 4, 5]) await untilState(request, await publishNow(request, channelId, `Draft ${n}`, [photo], INBOX), ["published"], 30_000)
  const sixth = await untilRetried(request, await publishNow(request, channelId, "Draft 6", [photo], INBOX))
  expect(sixth.dueAt).toBeGreaterThan(Date.now() + 23 * 60 * 60_000)
  // PostJr tries again by itself, so the owner is not told to send it again, or that it is "today" or "tomorrow".
  expect(sixth.errorMessage).toContain("PostJr tries again in a day")
  expect(sixth.errorMessage).not.toMatch(/today|tomorrow/i)
  expect(receipts(handle).filter((r) => r.code === "spam_risk_too_many_pending_share")).toHaveLength(1)
})

test("a channel without video.upload cannot choose the inbox and says what to do, and its direct posts still go", async ({ page, request }) => {
  const handle = unique("tt-noupload")
  // A consent that grants posting but not uploading, as a channel connected before PostJr asked for video.upload.
  await fakeFor(request, handle, { scopes: "user.info.basic,video.publish" })
  const channelId = await connectVia(request, "tiktok", handle)
  mkdirSync(SHOTS, { recursive: true })
  expect((await json(await request.get(`/v1/channels/${channelId}/tiktok`), TikTokCreator)).canInbox).toBe(false)
  expect((await json(await request.get(`/v1/channels`), Schema.Array(Channel))).find((c) => c.id === channelId)!.status).toBe("active")

  const draft = await createPost(request, `No upload ${handle}`, [{ assetId: await clip(request), alt: "A test pattern" }])
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  const panel = page.getByTestId("tiktok-settings")
  await expect(panel.getByRole("radio", { name: "Send to your TikTok inbox as a draft" })).toBeDisabled()
  await expect(panel.getByTestId("tiktok-inbox-unavailable")).toContainText("needs a permission this account has not given PostJr (video.upload). Reconnect TikTok and allow it.")
  await expect(panel.getByRole("radio", { name: "Post to your profile" })).toBeChecked()
  await panel.screenshot({ path: `${SHOTS}no-upload-scope.png` })

  // Sent anyway (the API, or a draft saved before the scope was lost), the copy fails with the same words and TikTok is never asked.
  const refused = await untilState(request, await publishNow(request, channelId, "Inbox without the scope", [await clip(request)], INBOX), ["failed"], 30_000)
  expect(refused.errorCode).toBe("inbox_scope_missing")
  expect(refused.errorMessage).toContain("video.upload")
  expect(refused.errorMessage).toContain("Reconnect TikTok")
  expect(inits(handle)).toHaveLength(0)

  // Direct posts need only video.publish.
  await untilState(request, await publishNow(request, channelId, "Direct still works", [await clip(request)], PRIVATE), ["published"], 30_000)
  expect((await tiktokPosts(request, handle)).map((p) => [p.text, p.mode])).toEqual([["Direct still works", "direct"]])
})

test("TikTok's own scope refusal for the inbox asks to reconnect, and an unverified media host says what to verify", async ({ request }) => {
  const handle = unique("tt-unverified")
  const channelId = await connectVia(request, "tiktok", handle)
  const photo = await image(request)

  // The portal does not list PostJr's media host: TikTok refuses the photos before pulling any, and retrying cannot help.
  await fakeFor(request, handle, { urlOwnership: "unverified" })
  const unverified = await untilState(request, await publishNow(request, channelId, "Unverified host", [photo], PRIVATE), ["failed"], 30_000)
  expect(unverified.errorCode).toBe("url_ownership_unverified")
  expect(unverified.errorMessage).toContain("URL properties")
  expect(unverified.errorMessage).toContain("TikTok developer portal")
  expect(unverified.attemptCount).toBe(1)
  expect(await tiktokPosts(request, handle)).toHaveLength(0)

  // The same with the inbox: its photo init checks the same list.
  const inbox = await untilState(request, await publishNow(request, channelId, "Unverified inbox", [photo], INBOX), ["failed"], 30_000)
  expect(inbox.errorCode).toBe("url_ownership_unverified")

  // Videos are pulled too, so both video inits are refused the same way, after one attempt.
  const video = await clip(request)

  for (const [text, settings] of [["Unverified video", PRIVATE], ["Unverified video draft", INBOX]] as const) {
    const refused = await untilState(request, await publishNow(request, channelId, text, [video], settings), ["failed"], 30_000)
    expect(refused.errorCode).toBe("url_ownership_unverified")
    expect(refused.errorMessage).toContain("videos")
    expect(refused.attemptCount).toBe(1)
  }

  await fakeFor(request, handle, {})
  expect(await tiktokPosts(request, handle)).toHaveLength(0)
})

test("TikTok failing to pull a photo is tried again, and a lost init answer is never retried blindly", async ({ request }) => {
  const handle = unique("tt-pull")
  const channelId = await connectVia(request, "tiktok", handle)
  const photo = await image(request)

  // photo_pull_failed proves nothing was posted, so a fresh attempt follows.
  await fakeFor(request, handle, { processResult: "error", failReason: "photo_pull_failed" })
  const failed = await untilRetried(request, await publishNow(request, channelId, "Pull fails once", [photo], PRIVATE))
  await fakeFor(request, handle, {})
  await tick(request, failed.dueAt + 1000)
  await untilState(request, failed.id, ["published"], 30_000)
  expect((await tiktokPosts(request, handle)).map((p) => p.text)).toEqual(["Pull fails once"])
  expect(inits(handle)).toHaveLength(2)

  // The init answer is lost: TikTok may already be posting the photos and no publish id says so, so a person decides.
  await fakeFor(request, handle, { publish: "timeout-after" })
  const lost = await untilState(request, await publishNow(request, channelId, "Init answer lost", [photo], PRIVATE), ["unconfirmed"], 60_000)
  // The first look waits for the network to settle; it learns nothing and says so.
  await tick(request, Date.now() + 10 * 60_000)
  await expect.poll(async () => (await publication(request, lost.id)).errorMessage ?? "").toContain("may have posted it")
  expect(inits(handle)).toHaveLength(3)
})

test("the API holds a photo post to TikTok's rules", async ({ request }) => {
  const handle = unique("tt-photo-rules")
  const channelId = await connectVia(request, "tiktok", handle)
  const jpg = await image(request)
  const gif = (await uploadImage(request, LOCATION_GIF, "image/gif")).id

  const refused = async (body: string, media: ReadonlyArray<string>, tiktok: TikTokSettings | null) => {
    const response = await request.post("/v1/posts", {
      data: { body, media: media.map((assetId) => ({ assetId, alt: "Alt" })), variants: [{ channelId, body: null, tiktok: tiktok ?? undefined }], schedule: { channelIds: [channelId] } },
    })

    expect(response.status()).toBe(422)

    return JSON.stringify(await response.json())
  }

  expect(await refused("A GIF", [gif], PRIVATE)).toContain("TikTok takes JPEG or WEBP or PNG images.")
  expect(await refused("No privacy", [jpg], null)).toContain("Choose who can see this TikTok post.")
  expect(await refused("No privacy", [jpg], { allowComment: true })).toContain("Choose who can see this TikTok post.")
  expect(await refused("Branded and private", [jpg], { privacy: "SELF_ONLY", brandedContent: true })).toContain("Branded content visibility cannot be set to private.")
  expect(await refused("y".repeat(4001), [jpg], PRIVATE)).toContain("TikTok allows 4000 characters")
  expect(await refused("A video and a photo", [jpg, await clip(request)], PRIVATE)).toContain("one video on its own")
  expect(receipts(handle)).toHaveLength(0)
})
