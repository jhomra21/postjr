/**
 * TikTok, through PostJr's real TikTok adapter talking to the fake network's
 * copy of TikTok's Login Kit and Content Posting API (e2e/fake/tiktok.ts).
 * The fake scales TikTok's MB to 6,250 bytes, so fixtures/clip.mp4 (338,802
 * bytes) goes as one chunk, and the clip with a 300,000-byte `free` box
 * appended (still a valid MP4) goes as two.
 *
 * Failure modes guarded against:
 * - a consent without video.publish, a denied one or a replayed one connects, the consent URL asks for PKCE or more scopes, or a token reaches the browser
 * - a rotated refresh token is not saved, a used one is not taken as a reason to reconnect, or the 180-day sign-in runs out unannounced
 * - an access token that expires within the 2 hours is used anyway
 * - the composer picks a privacy for the owner, turns an interaction on, offers one the account turned off, or lets a post go without a privacy, with branded content kept private, or with the disclosure on and nothing chosen
 * - the required choices are not one marked card, the tab does not say it needs choices, or Publish is off without saying why
 * - a privacy the account no longer offers, or a video longer than the account may post, reaches init
 * - an unaudited app posting from a public account, or the daily cap, is taken for anything but what it is
 * - a lost init answer posts nothing and is never retried, or is retried twice
 * - a lost chunk answer sends a chunk twice or out of order; a lost final answer posts twice
 * - an expired upload link stops the post for good, or a status outage fails a post TikTok is publishing
 * - a refresh failure while TikTok processes a finished upload causes a second init or the copy leaves review
 * - FAILED is retried when it should not be (format, duration), or not when TikTok says it may be (internal)
 * - bytes reach TikTok other than as stored, or a chunk plan breaks TikTok's rules
 * - a 19-digit post id is rounded, or a private post waits for an id it never gets
 * - PostJr claims to delete a TikTok post, deletes its PostJr post while the copy is live, or offers "Delete from TikTok"
 * - posts TikTok refuses (text only, a photo title over 90, a video with a photo, no settings, branded and private, over 2200 characters, under 360 px) are accepted
 * - reconnecting the same handle with a new per-app open_id refuses or creates a second channel instead of adopting the id in place
 * - adoption changes the channel id so a scheduled publication loses its channel reference, or leaves the old credentials in use
 * - an account at the plan limit cannot adopt its new open_id as the existing channel
 * - reconnecting with a different handle is adopted, or a new id already held by another channel causes a constraint error or merge instead of a clear refusal
 * (photo posts and the inbox are in tiktok-photo-inbox.spec.ts)
 */
import { addAccounts, attachReceipts, expect, test, type APIRequestContext, FAKE, receiptsFile, setTimings } from "../support.ts"
import { Schema } from "effect"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { Channel, DeleteFromNetworksResult, DeletePostsResult, Health, Invalid, Media, Post } from "../../packages/domain/src/api.ts"
import type { TikTokSettings } from "../../packages/domain/src/networks.ts"
import { armedAlarm, chooseNetwork, connectFake, createPost, fakeFor, fakePostsOf, fireAlarm, json, jsonLine, publication, Receipt, schedule, tick, unique, untilState } from "../support.ts"
import { CLIP_MP4 as CLIP, SQUARE_JPG, uploadVideo as uploadVideoMedia } from "../fixtures.ts"
import { approveAs, connectVia, consentAs, maintain, startUrl } from "../oauth.ts"

const MESSAGE = "TikTok doesn't let apps delete posts. Delete it in TikTok, then mark it deleted here."

/** A top-level `free` box makes the clip larger and leaves it a valid MP4. */
const freeBox = (size: number) => {
  const box = Buffer.alloc(size)
  box.writeUInt32BE(size, 0)
  box.write("free", 4, "latin1")

  return box
}

const LONG_CLIP = Buffer.concat([CLIP, freeBox(300_000)])
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

const PRIVATE: TikTokSettings = { privacy: "SELF_ONLY" }

const uploadVideo = async (request: APIRequestContext, data: Buffer = CLIP, size = { width: 640, height: 360 }, durationMs = 3000) =>
  (await uploadVideoMedia(request, data, { ...size, durationMs })).id

/** Creates a post for one TikTok channel and publishes it now; answers the publication id. */
const publishNow = async (request: APIRequestContext, channelId: string, body: string, assetId: string, tiktok: TikTokSettings = PRIVATE) => {
  const response = await request.post("/v1/posts", {
    data: { body, media: [{ assetId, alt: "A test pattern" }], variants: [{ channelId, body: null, tiktok }], schedule: { channelIds: [channelId] } },
  })

  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications[0]!.id
}

/** What the fake TikTok adds to a receipt (e2e/fake/tiktok.ts). */
const Sent = Schema.Struct({
  ...Receipt.fields,
  range: Schema.optional(Schema.String),
  grant: Schema.optional(Schema.String),
  refreshToken: Schema.optional(Schema.String),
  // The file holds every earlier spec of this worker, some with a code that is not a string (Instagram's -1).
  code: Schema.optional(Schema.Unknown),
})

/** The fake network's receipts for one handle. */
const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const TikTokPost = Schema.Struct({
  id: Schema.String,
  handle: Schema.String,
  text: Schema.String,
  postInfo: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Boolean])),
  video: Schema.NullOr(Schema.Struct({ bytes: Schema.Finite, sha256: Schema.String, chunks: Schema.Finite })),
  postId: Schema.NullOr(Schema.String),
})

const tiktokPosts = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, TikTokPost)

/** Waits until the first attempt is over and the publication waits for another. A new one is "scheduled" too. */
const untilRetried = async (request: APIRequestContext, id: string) => {
  await expect.poll(async () => {
    const p = await publication(request, id)

    return p.state === "scheduled" && p.attemptCount > 0
  }, { timeout: 60_000 }).toBe(true)

  return publication(request, id)
}

const channelOf = async (request: APIRequestContext, id: string) =>
  (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!

test("an unaudited app refuses direct posts to public accounts when scheduling", async ({ page, request }) => {
  const handle = unique("tt-unaudited-schedule")
  await fakeFor(request, handle, { account: "public" })
  const channelId = await connectVia(request, "tiktok", handle)
  const options = await (await request.get(`/v1/channels/${channelId}/tiktok`)).json()
  expect(options.canPostDirect).toBe(false)
  const clip = await uploadVideo(request)

  const schedulePost = (mode: "direct" | "inbox") => request.post("/v1/posts", {
    data: {
      body: `Unaudited ${mode} ${handle}`,
      media: [{ assetId: clip, alt: "A test pattern" }],
      variants: [{ channelId, body: null, tiktok: { mode, privacy: "SELF_ONLY" } }],
      schedule: { channelIds: [channelId] },
    },
  })

  const refused = await schedulePost("direct")
  expect(refused.status()).toBe(422)
  expect((await json(refused, Invalid)).problems?.[channelId]).toContain(
    "Until TikTok audits PostJr, it can post directly only to a private TikTok account. Make the account private in TikTok, or send the post to your TikTok inbox as a draft.",
  )
  expect(receipts(handle).filter((receipt) => receipt.path === "/tiktok/init")).toHaveLength(0)

  const inbox = await json(await schedulePost("inbox"), Post)
  expect(inbox.publications).toHaveLength(1)

  const privateHandle = unique("tt-private-schedule")
  const privateId = await connectVia(request, "tiktok", privateHandle)
  expect((await (await request.get(`/v1/channels/${privateId}/tiktok`)).json()).canPostDirect).toBe(true)

  const direct = await json(await request.post("/v1/posts", {
    data: {
      body: `Private direct ${privateHandle}`,
      media: [{ assetId: clip, alt: "A test pattern" }],
      variants: [{ channelId: privateId, body: null, tiktok: PRIVATE }],
      schedule: { channelIds: [privateId] },
    },
  }), Post)

  expect(direct.publications).toHaveLength(1)

  const draft = await createPost(request, `Public composer ${handle}`, [{ assetId: clip, alt: "A test pattern" }])
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  const notice = page.getByTestId("tiktok-direct-unavailable")
  await expect(notice).toContainText("Until TikTok audits PostJr")
  await expect(page.getByTestId("tiktok-settings").getByRole("radio", { name: "Post to your profile" })).toBeEnabled()
})

const reconnectUrl = async (request: APIRequestContext, channelId: string) => {
  const start = await request.post(`/v1/channels/${channelId}/reconnect`)
  expect(start.ok(), await start.text()).toBe(true)

  return new URL((await json(start, Schema.Struct({ url: Schema.String }))).url)
}

test("TikTok reconnect adopts a new app-scoped id without losing the channel", async ({ request }) => {
  const handle = unique("tt-reid")
  const channelId = await connectVia(request, "tiktok", handle)
  const clip = await uploadVideo(request)

  const draftResponse = await request.post("/v1/posts", {
    data: { body: `Still scheduled ${handle}`, media: [{ assetId: clip, alt: "A test pattern" }], variants: [{ channelId, body: null, tiktok: PRIVATE }] },
  })

  const draft = await json(draftResponse, Post)
  const due = Date.now() + 60 * 60_000
  const publicationId = (await schedule(request, draft.id, [channelId], due)).publications[0]!.id

  await request.post(`${FAKE()}/__tiktok/open-id`, { data: { handle, externalId: `new-${handle}` } })
  const previousToken = (await json(await request.get(`${FAKE()}/__tiktok/refresh-token?handle=${handle}`), Schema.Struct({ refreshToken: Schema.String }))).refreshToken
  const accepted = await approveAs(request, await reconnectUrl(request, channelId), handle)
  expect(accepted.get("error")).toBeNull()
  expect(accepted.get("reconnected")).toBe(channelId)
  expect(await channelOf(request, channelId)).toMatchObject({ id: channelId, handle: `@${handle}`, status: "active" })
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.handle === `@${handle}`)).toHaveLength(1)
  const newToken = (await json(await request.get(`${FAKE()}/__tiktok/refresh-token?handle=${handle}`), Schema.Struct({ refreshToken: Schema.String }))).refreshToken
  expect(newToken).not.toBe(previousToken)
  expect((await publication(request, publicationId)).channelId).toBe(channelId)

  await tick(request, due)
  expect((await untilState(request, publicationId, ["published"], 30_000)).channelId).toBe(channelId)
  expect((await tiktokPosts(request, handle)).map((post) => post.text)).toContain(`Still scheduled ${handle}`)

  const different = unique("tt-different")
  const refused = await approveAs(request, await reconnectUrl(request, channelId), different)
  expect(refused.get("error")).toContain(`You signed in to TikTok as @${different}, not @${handle}. Nothing changed.`)
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.handle === `@${handle}`)).toHaveLength(1)

  const duplicateHandle = unique("tt-duplicate")
  await connectVia(request, "tiktok", duplicateHandle)
  await request.post(`${FAKE()}/__tiktok/open-id`, { data: { handle, externalId: `open-${duplicateHandle}` } })
  const duplicate = await approveAs(request, await reconnectUrl(request, channelId), handle)
  expect(duplicate.get("error")).toContain(`@${handle} is already connected as a separate TikTok channel. Remove the duplicate channel first`)
  expect(duplicate.get("reconnected")).toBeNull()
  expect(await channelOf(request, channelId)).toMatchObject({ id: channelId, status: "active" })
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).filter((c) => c.handle === `@${handle}`)).toHaveLength(1)
  await attachReceipts(handle)
})

test("a TikTok account connects through its consent page; a denied, replayed or permission-less consent does not", async ({ page, request }) => {
  const consent = await startUrl(request, "tiktok")
  expect(consent.pathname).toBe("/tiktok/v2/auth/authorize/")
  expect(consent.searchParams.get("client_key")).toBe("fake-tiktok-key")
  expect(consent.searchParams.get("scope")).toBe("user.info.basic,video.publish,video.upload")
  expect(consent.searchParams.get("response_type")).toBe("code")
  expect(consent.searchParams.get("redirect_uri")).toMatch(/\/v1\/channels\/oauth\/tiktok\/callback$/)
  expect(consent.searchParams.has("code_challenge")).toBe(false)
  expect((await json(await request.get("/v1/health"), Health)).networks.tiktok).toBe(true)

  const handle = unique("tt-ui")
  await page.goto("/channels")
  await chooseNetwork(page, "TikTok")
  await page.getByLabel("TikTok handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()
  // The display name only repeats the handle, so the account shows the handle alone.
  await expect(page.getByTestId("channel").filter({ hasText: `@${handle}` })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("tiktok-connected.png"), fullPage: true })
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels).toContainEqual(expect.objectContaining({ network: "tiktok", handle: `@${handle}`, displayName: `Fake ${handle}`, avatarUrl: null }))
  const state = JSON.stringify(await page.context().storageState())
  expect(state).not.toContain("act.")
  expect(state).not.toContain("rft.")

  await chooseNetwork(page, "TikTok")
  await page.getByLabel("TikTok handle").fill(unique("tt-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("TikTok did not grant access.")

  const scopeless = unique("tt-scope")
  await fakeFor(request, scopeless, { scopes: "user.info.basic" })
  expect((await consentAs(request, "tiktok", scopeless)).get("error")).toContain("needs permission to post to TikTok")
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).map((c) => c.handle)).not.toContain(`@${scopeless}`)

  // A consent answer can be used once.
  const again = await startUrl(request, "tiktok")
  again.searchParams.set("__handle", unique("tt-replay"))
  const callback = new URL((await request.get(again.toString(), { maxRedirects: 0 })).headers().location!)
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("connected=")
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")
})

test("the composer shows TikTok's settings with nothing chosen and publishes only what the owner picked", async ({ page, request }) => {
  const handle = unique("tt-compose")
  await connectVia(request, "tiktok", handle)
  const video = await uploadVideo(request)
  const draft = await createPost(request, `Composed for ${handle}`, [{ assetId: video, alt: "A test pattern" }])
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  const panel = page.getByTestId("tiktok-settings")
  await expect(panel.getByText(`Posting to Fake ${handle} on TikTok.`)).toBeVisible()
  const privacy = panel.getByRole("combobox", { name: "Who can see this video" })
  await expect(privacy).toHaveValue("")
  expect(await privacy.locator("option").allTextContents()).toEqual(["Choose…", "Followers", "Friends", "Only me"])
  await expect(panel.getByRole("checkbox", { name: "Allow comments" })).not.toBeChecked()
  // A private account has Duet and Stitch off in TikTok.
  await expect(panel.getByRole("checkbox", { name: "Allow Duet" })).toBeDisabled()
  await expect(panel.getByRole("checkbox", { name: "Allow Stitch" })).toBeDisabled()
  await expect(panel.getByRole("checkbox", { name: "Disclose video content" })).not.toBeChecked()
  await expect(panel.getByRole("link", { name: "Music Usage Confirmation" })).toBeVisible()
  await expect(panel.getByText("every post sent straight to your profile is Only me")).toBeVisible()
  await expect(panel.getByText("may take a few minutes")).toBeVisible()
  const publish = page.getByRole("button", { name: "Post now", exact: true })
  await expect(page.getByTestId("issues").getByText("Choose who can see this TikTok post.")).toBeVisible()
  await expect(publish).toBeDisabled()
  // The choices TikTok requires are one marked card, named on the tab and on the button, until privacy is picked.
  const required = panel.getByRole("group", { name: "TikTok choices" })
  await expect(required).toHaveAttribute("data-state", "needed")
  await expect(required.getByText("TikTok needs your choices before this can go out")).toBeVisible()
  await expect(required.getByRole("checkbox", { name: "Allow comments" })).toBeVisible()
  await expect(required.getByRole("checkbox", { name: "Disclose video content" })).toBeVisible()
  await expect(page.getByRole("tab", { name: new RegExp(handle) })).toContainText("needs choices")
  await expect(publish).toHaveAttribute("title", `@${handle}: Choose who can see this TikTok post.`)
  await page.screenshot({ path: test.info().outputPath("tiktok-required.png"), fullPage: true })

  await privacy.selectOption({ label: "Only me" })
  await expect(publish).toBeEnabled()
  await expect(required).toHaveAttribute("data-state", "chosen")
  await expect(page.getByRole("tab", { name: new RegExp(handle) })).not.toContainText("needs choices")
  await panel.getByRole("checkbox", { name: "Disclose video content" }).check()
  await expect(page.getByTestId("issues").getByText("You need to indicate if your content promotes yourself, a third party, or both.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await panel.getByRole("checkbox", { name: /^Branded content/ }).check()
  await expect(panel.getByText('Your video will be labeled "Paid partnership".')).toBeVisible()
  await expect(panel.getByRole("link", { name: "Branded Content Policy" })).toBeVisible()
  await expect(privacy.locator("option", { hasText: "Only me" })).toHaveAttribute("disabled")
  await expect(page.getByTestId("issues").getByText("Branded content visibility cannot be set to private.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await panel.getByRole("checkbox", { name: /^Branded content/ }).uncheck()
  await panel.getByRole("checkbox", { name: /^Your brand/ }).check()
  await expect(panel.getByText('Your video will be labeled "Promotional content".')).toBeVisible()
  await panel.getByRole("checkbox", { name: "Allow comments" }).check()
  await page.screenshot({ path: test.info().outputPath("tiktok-composer.png"), fullPage: true })
  await publish.click()

  await expect.poll(async () => (await tiktokPosts(request, handle)).length, { timeout: 30_000 }).toBe(1)
  const [post] = await tiktokPosts(request, handle)
  expect(post!.text).toBe(`Composed for ${handle}`)
  expect(post!.postInfo).toEqual({
    title: `Composed for ${handle}`, privacy_level: "SELF_ONLY", disable_comment: false, disable_duet: true, disable_stitch: true,
    brand_organic_toggle: true, brand_content_toggle: false, is_aigc: false,
  })
})

test("one-chunk and two-chunk videos publish once each, intact, and a public post links to its 19-digit id", async ({ request }) => {
  const handle = unique("tt-pub")
  const channelId = await connectVia(request, "tiktok", handle)
  const single = await untilState(request, await publishNow(request, channelId, "One chunk", await uploadVideo(request)), ["published"], 30_000)
  const double = await untilState(request, await publishNow(request, channelId, "Two chunks", await uploadVideo(request, LONG_CLIP)), ["published"], 30_000)
  // A private post never gets a post id: the publish id names it, and the link goes to the profile.
  expect(single.externalUrl).toBe(`https://www.tiktok.com/@${handle}`)
  expect((await (await request.get(`/v1/publications/${single.id}`)).json()).externalId).toMatch(/^v_pub_file~/)
  expect(double.attempts.map((a) => a.outcome)).toEqual(["published"])

  const posts = await tiktokPosts(request, handle)
  expect(posts.map((p) => [p.text, p.video?.chunks, p.video?.bytes, p.video?.sha256])).toEqual([
    ["One chunk", 1, CLIP.length, sha256(CLIP)],
    ["Two chunks", 2, LONG_CLIP.length, sha256(LONG_CLIP)],
  ])
  const half = Math.floor(LONG_CLIP.length / 2)
  expect(receipts(handle).filter((r) => r.path === "/tiktok/upload").map((r) => [r.range, r.status])).toEqual([
    [`bytes 0-${CLIP.length - 1}/${CLIP.length}`, 201],
    [`bytes 0-${half - 1}/${LONG_CLIP.length}`, 206],
    [`bytes ${half}-${LONG_CLIP.length - 1}/${LONG_CLIP.length}`, 201],
  ])
})

test("lost answers settle without posting twice: init, a chunk, the final chunk, an expired link and a status outage", async ({ request }) => {
  // A short fake timeout keeps each lost answer in order (the answer is lost, then the look) without a 6-second wait per case.
  await setTimings(request, { providerTimeoutMs: 1000 })
  const handle = unique("tt-lost")
  const channelId = await connectVia(request, "tiktok", handle)
  const clip = await uploadVideo(request)
  const long = await uploadVideo(request, LONG_CLIP)
  const inits = () => receipts(handle).filter((r) => r.path === "/tiktok/init" && r.status === 200).length
  const puts = () => receipts(handle).filter((r) => r.path === "/tiktok/upload").map((r) => r.status)

  // Init's answer is lost: no upload link means nothing can post, so one fresh attempt follows.
  await fakeFor(request, handle, { publish: "timeout-after" })
  const lostInit = await untilRetried(request, await publishNow(request, channelId, "Lost init", clip))
  expect(inits()).toBe(1)
  await fakeFor(request, handle, {})
  await tick(request, lostInit.dueAt + 1000)
  await untilState(request, lostInit.id, ["published"], 30_000)
  expect(inits()).toBe(2)
  expect((await tiktokPosts(request, handle)).map((p) => p.text)).toEqual(["Lost init"])

  // The first chunk's answer is lost: TikTok's byte count says it arrived, so the second follows and the first is not sent again.
  await fakeFor(request, handle, { upload: "lose-chunk-answer" })
  await untilState(request, await publishNow(request, channelId, "Lost chunk answer", long), ["published"], 45_000)
  expect(puts()).toEqual([201, 206, 201])

  // The final chunk's answer is lost: TikTok's status finds the post.
  await fakeFor(request, handle, { upload: "lose-final-answer" })
  await untilState(request, await publishNow(request, channelId, "Lost final answer", clip), ["published"], 45_000)
  expect(puts()).toEqual([201, 206, 201, 201])

  // The upload link expired before the first byte: reconciling finds nothing posted, and a fresh attempt goes through.
  await fakeFor(request, handle, { upload: "expired" })
  const expired = await untilRetried(request, await publishNow(request, channelId, "Expired link", clip))
  await fakeFor(request, handle, {})
  await tick(request, expired.dueAt + 1000)
  await untilState(request, expired.id, ["published"], 30_000)
  expect(puts()).toEqual([201, 206, 201, 201, 403, 201])

  // While TikTok's status is down, the post waits instead of failing.
  await fakeFor(request, handle, { readback: "down", processMs: 2000 })
  const outage = await publishNow(request, channelId, "Status outage", clip)
  await expect.poll(() => receipts(handle).filter((r) => r.path === "/tiktok/status" && r.status === 500).length, { timeout: 30_000 }).toBeGreaterThan(0)
  expect((await publication(request, outage)).state).toMatch(/^(processing|publishing)$/)
  // Let TikTok's own processing finish, then move the workspace's next status check instead of waiting for its alarm.
  await expect.poll(async () => (await tiktokPosts(request, handle)).length).toBe(5)
  await fakeFor(request, handle, {})
  const deadline = await armedAlarm(request)
  expect(deadline).not.toBeNull()
  await fireAlarm(request, deadline! - 1000)
  expect((await publication(request, outage)).state).toMatch(/^(processing|publishing)$/)
  await fireAlarm(request, deadline!)
  await untilState(request, outage, ["published"], 30_000)

  expect((await tiktokPosts(request, handle)).map((p) => p.text)).toEqual(["Lost init", "Lost chunk answer", "Lost final answer", "Expired link", "Status outage"])
})

test("TikTok's refusals: a privacy no longer offered, a video too long, a public account while unaudited, the daily caps and FAILED", async ({ request }) => {
  const handle = unique("tt-refuse")
  const channelId = await connectVia(request, "tiktok", handle)
  const clip = await uploadVideo(request)

  // Checked against creator_info before init.
  const notOffered = await untilState(request, await publishNow(request, channelId, "Everyone", clip, { privacy: "PUBLIC_TO_EVERYONE" }), ["failed"])
  expect(notOffered.errorCode).toBe("privacy_not_offered")
  expect(notOffered.errorMessage).toContain('"Everyone"')
  await fakeFor(request, handle, { maxDurationSec: 2 })
  const tooLong = await untilState(request, await publishNow(request, channelId, "Too long", clip), ["failed"])
  expect(tooLong.errorCode).toBe("video_too_long")
  expect(receipts(handle).filter((r) => r.path === "/tiktok/init")).toHaveLength(0)

  // Scheduling refuses a public account, so the account goes public after the post is scheduled.
  const due = Date.now() + 60 * 60_000

  const scheduled = await request.post("/v1/posts", {
    data: { body: "Public account", media: [{ assetId: clip, alt: "A test pattern" }], variants: [{ channelId, body: null, tiktok: PRIVATE }], schedule: { channelIds: [channelId], dueAt: due } },
  })

  expect(scheduled.ok(), await scheduled.text()).toBe(true)
  await fakeFor(request, handle, { account: "public" })
  await tick(request, due + 1000)
  const unaudited = await untilState(request, (await json(scheduled, Post)).publications[0]!.id, ["failed"])
  expect(unaudited.errorCode).toBe("unaudited_client_can_only_post_to_private_accounts")
  expect(unaudited.errorMessage).toContain("TikTok inbox as a draft")
  expect(unaudited.attemptCount).toBe(1)

  // The daily caps wait a day, whether init or creator_info (with HTTP 200) reports them.
  await fakeFor(request, handle, { dailyCap: 0 })
  expect((await untilRetried(request, await publishNow(request, channelId, "Capped at init", clip))).dueAt).toBeGreaterThan(Date.now() + 23 * 60 * 60_000)
  await fakeFor(request, handle, { creatorError: "reached_active_user_cap" })
  expect((await untilRetried(request, await publishNow(request, channelId, "Capped at creator_info", clip))).dueAt).toBeGreaterThan(Date.now() + 23 * 60 * 60_000)

  // FAILED for the video's length is final; FAILED "internal" proves nothing posted, so it is tried again.
  await fakeFor(request, handle, { processResult: "error", failReason: "duration_check_failed" })
  const length = await untilState(request, await publishNow(request, channelId, "Duration check", clip), ["failed"], 30_000)
  expect(length.errorCode).toBe("duration_check_failed")
  expect(length.errorMessage).toBe("TikTok refused the video's length for this account.")
  await fakeFor(request, handle, { processResult: "error", failReason: "internal" })
  const internal = await untilRetried(request, await publishNow(request, channelId, "Internal", clip))
  await fakeFor(request, handle, {})
  await tick(request, internal.dueAt + 1000)
  await untilState(request, internal.id, ["published"], 30_000)
  expect((await tiktokPosts(request, handle)).map((p) => p.text)).toEqual(["Internal"])
})

test("refresh tokens rotate and are saved, a used one asks to reconnect, and so does the 180-day sign-in limit", async ({ request }) => {
  const handle = unique("tt-tokens")
  // Access tokens that expire within PostJr's refresh margin are refreshed before each use.
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const channelId = await connectVia(request, "tiktok", handle)
  const refreshes = () => receipts(handle).filter((r) => r.grant === "refresh_token")
  await untilState(request, await publishNow(request, channelId, "Fresh token", await uploadVideo(request)), ["published"], 30_000)
  const before = refreshes().length
  expect(before).toBeGreaterThan(0)
  await maintain(request, Date.now())
  await expect.poll(() => refreshes().length).toBeGreaterThan(before)
  // Each refresh sent the token the one before it got back.
  const used = refreshes().map((r) => [r.refreshToken, r.status])
  expect(used.every(([, status]) => status === 200)).toBe(true)
  expect(new Set(used.map(([token]) => token)).size).toBe(used.length)

  // Someone else uses the current refresh token, as a refresh whose answer was lost would: TikTok refuses PostJr's copy.
  const { refreshToken } = await json(await request.get(`${FAKE()}/__tiktok/refresh-token?handle=${handle}`), Schema.Struct({ refreshToken: Schema.String }))

  const stolen = await request.post(`${FAKE()}/tiktok/v2/oauth/token/`, {
    form: { client_key: "fake-tiktok-key", client_secret: "fake-tiktok-secret", grant_type: "refresh_token", refresh_token: refreshToken },
  })

  expect((await json(stolen, Schema.Struct({ access_token: Schema.optional(Schema.String) }))).access_token).toBeTruthy()
  expect((await json(await request.post(`/v1/channels/${channelId}/check`), Channel)).status).toBe("needs_reconnect")
  expect(refreshes().at(-1)).toMatchObject({ refreshToken, status: 400 })

  const aging = unique("tt-aging")
  await fakeFor(request, aging, { refreshTtlS: 3 * 24 * 60 * 60 })
  const agingId = await connectVia(request, "tiktok", aging)
  expect((await json(await request.post(`/v1/channels/${agingId}/check`), Channel)).status).toBe("needs_reconnect")
  expect((await channelOf(request, agingId)).lastError).toContain("every 180 days")
})

test("a refresh that fails while TikTok processes a finished upload waits for review instead of posting again", async ({ request }) => {
  const handle = unique("tt-midway")
  // Every check refreshes the 60-second token; TikTok takes 20 s to process the upload.
  await fakeFor(request, handle, { tokenTtlS: 60, processMs: 20_000 })
  const channelId = await connectVia(request, "tiktok", handle)
  const id = await publishNow(request, channelId, "Refresh fails mid-processing", await uploadVideo(request))
  await expect.poll(() => receipts(handle).some((r) => r.path === "/tiktok/upload" && r.status === 201), { timeout: 30_000 }).toBe(true)
  // The upload is complete, so TikTok will post it. Using the refresh token elsewhere makes PostJr's next refresh fail.
  const { refreshToken } = await json(await request.get(`${FAKE()}/__tiktok/refresh-token?handle=${handle}`), Schema.Struct({ refreshToken: Schema.String }))
  await request.post(`${FAKE()}/tiktok/v2/oauth/token/`, {
    form: { client_key: "fake-tiktok-key", client_secret: "fake-tiktok-secret", grant_type: "refresh_token", refresh_token: refreshToken },
  })
  const settled = await untilState(request, id, ["unconfirmed", "failed", "scheduled"], 60_000)
  expect(settled.state).toBe("unconfirmed")
  // TikTok's fake processing delay is real; only move the workspace alarm once the upload is finished.
  await expect.poll(async () => (await tiktokPosts(request, handle)).length).toBe(1)
  const deadline = await armedAlarm(request)
  expect(deadline).not.toBeNull()
  await fireAlarm(request, deadline! - 1000)
  expect((await publication(request, id)).state).toBe("unconfirmed")
  await fireAlarm(request, deadline!)
  expect((await publication(request, id)).state).toBe("unconfirmed")
  expect(receipts(handle).filter((r) => r.path === "/tiktok/init")).toHaveLength(1)
})

test("a TikTok copy is deleted in TikTok and marked deleted here; until then its post stays", async ({ page, request }) => {
  const handle = unique("tt-del")
  const channelId = await connectVia(request, "tiktok", handle)
  const id = await publishNow(request, channelId, `Delete me by hand ${handle}`, await uploadVideo(request))
  const { postId } = await untilState(request, id, ["published"], 30_000)

  const fromNetwork = await request.post(`/v1/publications/${id}/delete`)
  expect(fromNetwork.status()).toBe(409)
  expect((await fromNetwork.json()).message).toBe(MESSAGE)
  const post = await request.delete(`/v1/posts/${postId}`)
  expect(post.status()).toBe(409)
  expect((await post.json()).message).toBe(MESSAGE)

  // Without fromNetworks the copy keeps its post; with it, the copy never blocks (see delete-anywhere.spec.ts).
  const many = await request.post("/v1/posts/delete", { data: { postIds: [postId], fromNetworks: false } })
  expect((await json(many, DeletePostsResult)).results).toEqual([{ postId, status: "refused", message: MESSAGE }])

  const skipped = await request.post("/v1/publications/delete", { data: { publicationIds: [id], postIds: [postId] } })
  expect((await json(skipped, DeleteFromNetworksResult)).results).toEqual([{ publicationId: id, status: "skipped", message: MESSAGE }])
  expect((await publication(request, id)).deletion).toBeNull()

  await page.goto("/history")
  const item = page.getByTestId("post-block").filter({ hasText: `Delete me by hand ${handle}` })
  await expect(item.getByText(MESSAGE)).toBeVisible()
  await item.getByRole("button", { name: /^Actions for/ }).click()
  await expect(item.getByRole("menuitem", { name: "Open" })).toBeVisible()
  await expect(item.getByRole("menuitem", { name: "Delete from TikTok" })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(item.getByRole("checkbox")).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("tiktok-mark-deleted.png"), fullPage: true })
  await item.getByRole("button", { name: "Mark as deleted" }).click()
  await expect(item.getByText("Deleted in PostJr only")).toBeVisible()
  await expect(item.getByTestId("post-summary")).toHaveText("Deleted")
  expect((await publication(request, id)).deletion).toBe("deleted")

  expect((await request.post(`/v1/publications/${id}/mark-deleted`)).status()).toBe(409)
  // Only copies on networks that cannot delete may be marked.
  const fake = await connectFake(request, unique("tt-del-fake"))
  const other = await createPost(request, "On a network that deletes")
  const { publications } = await schedule(request, other.id, [fake.id])
  await untilState(request, publications[0]!.id, ["published"])
  expect((await request.post(`/v1/publications/${publications[0]!.id}/mark-deleted`)).status()).toBe(409)

  expect((await request.delete(`/v1/posts/${postId}`)).status()).toBe(200)
  expect((await request.get(`/v1/posts/${postId}`)).status()).toBe(404)
})

test("the rules refuse what TikTok would, and the settings are kept with the post", async ({ request }) => {
  const handle = unique("tt-rules")
  const channelId = await connectVia(request, "tiktok", handle)
  const clip = await uploadVideo(request)

  /** `tiktok` null leaves the settings out. */
  const refused = async (body: string, media: Array<string>, tiktok: TikTokSettings | null = PRIVATE) => {
    const response = await request.post("/v1/posts", {
      data: { body, media: media.map((assetId) => ({ assetId, alt: "Alt" })), variants: [{ channelId, body: null, tiktok: tiktok ?? undefined }], schedule: { channelIds: [channelId] } },
    })

    expect(response.status()).toBe(422)

    return JSON.stringify(await response.json())
  }

  const square = await request.post("/v1/media", { data: SQUARE_JPG, headers: { "content-type": "image/jpeg" } })
  expect(await refused("Only words", [])).toContain("TikTok needs an image or a video.")
  expect(await refused("A photo with a long title", [(await json(square, Media)).id], { privacy: "SELF_ONLY", title: "t".repeat(91) })).toContain("title allows 90 characters")
  expect(await refused("A video and a photo", [clip, (await json(square, Media)).id])).toContain("one video on its own")
  expect(await refused("No settings", [clip], null)).toContain("Choose who can see this TikTok post.")
  expect(await refused("Branded and private", [clip], { privacy: "SELF_ONLY", brandedContent: true })).toContain("Branded content visibility cannot be set to private.")
  expect(await refused("x".repeat(2201), [clip])).toContain("TikTok allows 2200 characters")
  expect(await refused("Small", [await uploadVideo(request, CLIP, { width: 320, height: 240 })])).toContain("at least 360 pixels on each side")

  const draft = await request.post("/v1/posts", { data: { body: "Kept", media: [{ assetId: clip, alt: "Alt" }], variants: [{ channelId, body: null, tiktok: { privacy: "FOLLOWER_OF_CREATOR", aiGenerated: true } }] } })
  const saved = await json(draft, Post)
  expect(saved.variants).toEqual([{ channelId, body: null, tiktok: { privacy: "FOLLOWER_OF_CREATOR", aiGenerated: true } }])
  expect((await json(await request.get(`/v1/posts/${saved.id}`), Post)).variants).toEqual(saved.variants)
})
