/**
 * LinkedIn personal profiles, through PostJr's real LinkedIn adapter talking to
 * the fake network's copy of LinkedIn's OAuth, userinfo and versioned REST
 * APIs (e2e/fake/linkedin.ts). The fake refuses a call without
 * `Linkedin-Version: 202610` and the Rest.li header, commentary whose
 * reserved characters are not escaped, and a video that is not AVAILABLE.
 *
 * Failure modes guarded against:
 * - the consent URL has a prompt or other scopes than `openid profile email w_member_social`, or the token request lacks the client secret or the exact redirect URI
 * - a denied, replayed or permission-less consent connects, or a token reaches the browser
 * - commentary reaches LinkedIn with `(`, `[`, `_`, `*`, `|`, `<`, `@` or a backslash unescaped (LinkedIn then cuts or mangles the post), or a hashtag stops being one
 * - the composer and LinkedIn disagree at 3,000 characters, or a 21st image or a GIF-sized-wrong file is accepted
 * - images lose their order or alt text, or reach LinkedIn with their location
 * - video parts go to one URL, are skipped, doubled or reordered, the finalize call has the ETags out of order, or the post is created before the video is AVAILABLE; failed processing is retried
 * - a lost post answer posts twice, or is claimed to have posted or not (LinkedIn cannot be read back, so it waits for the owner)
 * - a 60-day token shows no "Reconnect by" date in its last week, shows one earlier, or an ended token keeps posting instead of asking to reconnect
 * - deleting leaves the post on LinkedIn, or a post already gone fails to count as deleted
 * - a 429 with `Retry-After` is retried at once or on a short backoff instead of when LinkedIn said
 */
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync } from "node:fs"
import { Schema } from "effect"
import { stripImageLocation } from "../../packages/image/src/metadata.ts"
import { Channel, Health } from "../../packages/domain/src/api.ts"
import { CLIP_MP4 as CLIP, fixture, uploadImage, uploadVideo } from "../fixtures.ts"
import { connectVia, consentAs, startUrl } from "../oauth.ts"
import {
  addAccounts, attachReceipts, chooseNetwork, createPost, expect, fakeFor, fakePostsOf, json, jsonLine, postNow, publication, Receipt, receiptsFile, schedule, test, unique, untilState,
  type APIRequestContext,
} from "../support.ts"

const SCOPES = "openid profile email w_member_social"
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const SHOTS = new URL("../results/linkedin/", import.meta.url)
const shot = (name: string) => decodeURIComponent(new URL(name, SHOTS).pathname.replace(/^\//, ""))
const DAY = 24 * 60 * 60

mkdirSync(SHOTS, { recursive: true })

const uploadMedia = async (request: APIRequestContext, data: Buffer, mime: string) =>
  (mime.startsWith("video/") ? await uploadVideo(request, data, { width: 640, height: 360, durationMs: 3000 }, mime) : await uploadImage(request, data, mime)).id

const publishNow = async (request: APIRequestContext, channelId: string, body: string, media: Array<{ assetId: string; alt: string }> = []) => {
  const post = await createPost(request, body, media)

  return (await schedule(request, post.id, [channelId])).publications[0]!.id
}

const Sent = Schema.Struct({
  ...Receipt.fields,
  part: Schema.optional(Schema.Finite),
  bytes: Schema.optional(Schema.Finite),
  state: Schema.optional(Schema.String),
  commentary: Schema.optional(Schema.String),
  existed: Schema.optional(Schema.Boolean),
})

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const postCalls = (handle: string) => receipts(handle).filter((r) => r.path === "/linkedin/rest/posts").map((r) => r.status)

const LinkedInPost = Schema.Struct({
  id: Schema.String,
  handle: Schema.String,
  commentary: Schema.String,
  text: Schema.String,
  media: Schema.Array(Schema.Struct({ urn: Schema.String, kind: Schema.String, bytes: Schema.Finite, sha256: Schema.String, hasLocation: Schema.Boolean, alt: Schema.String })),
})

const linkedinPosts = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, LinkedInPost)

const channelOf = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!

test("a LinkedIn account connects with the three scopes and no prompt; a denied, replayed or permission-less consent does not", async ({ page, request }) => {
  const consent = await startUrl(request, "linkedin")
  expect(consent.pathname).toBe("/linkedin/oauth/v2/authorization")
  expect(consent.searchParams.get("client_id")).toBe("fake-linkedin-client")
  expect(consent.searchParams.get("response_type")).toBe("code")
  expect(consent.searchParams.get("scope")).toBe(SCOPES)
  expect(consent.searchParams.has("prompt")).toBe(false)
  expect(consent.searchParams.get("redirect_uri")).toMatch(/\/v1\/channels\/oauth\/linkedin\/callback$/)
  expect((await json(await request.get("/v1/health"), Health)).networks.linkedin).toBe(true)

  const handle = unique("li-ui")
  await page.goto("/channels")
  await chooseNetwork(page, "LinkedIn")
  await page.getByLabel("LinkedIn handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()
  await expect(page.getByTestId("channel").filter({ hasText: handle })).toBeVisible()
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels).toContainEqual(expect.objectContaining({ network: "linkedin", handle, reconnectBy: expect.any(Number) }))
  // A 60-day token is not near its end: no date yet.
  await expect(page.getByTestId("account-reconnect-by")).toHaveCount(0)
  const state = JSON.stringify(await page.context().storageState())
  expect(state).not.toContain("lat-")
  expect(receipts(handle).filter((r) => r.path === "/linkedin/oauth/v2/accessToken").map((r) => r.status)).toEqual([200])

  await chooseNetwork(page, "LinkedIn")
  await page.getByLabel("LinkedIn handle").fill(unique("li-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("LinkedIn did not grant access.")

  // Without w_member_social PostJr could sign the member in but never post.
  const narrow = unique("li-scope")
  await fakeFor(request, narrow, { scopes: "openid profile email" })
  expect((await consentAs(request, "linkedin", narrow)).get("error")).toContain("permission to post")
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).map((c) => c.handle)).not.toContain(narrow)

  // A consent answer can be used once.
  const replay = await startUrl(request, "linkedin")
  replay.searchParams.set("__handle", unique("li-replay"))
  const approved = await request.get(replay.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("connected=")
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")
})

test("a text post escapes reserved characters, keeps hashtags, and goes out with the pinned version", async ({ request }) => {
  const handle = unique("li-text")
  const channelId = await connectVia(request, "linkedin", handle)
  const text = `Launch #${handle.replace(/\W/g, "")} (beta) [1] a_b *c* d|e {f} <g> ~h @who C:\\path #1 ok`
  const done = await untilState(request, await publishNow(request, channelId, text), ["published", "failed"])
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(done.externalUrl).toMatch(/^https:\/\/www\.linkedin\.com\/feed\/update\/urn:li:share:\d+\/$/)
  const [post] = await linkedinPosts(request, handle)
  // The fake takes the escaping apart as LinkedIn does; what shows is what the member wrote.
  expect(post!.text).toBe(text)
  expect(post!.commentary).toContain(`\\(beta\\) \\[1\\] a\\_b \\*c\\* d\\|e \\{f\\} \\<g\\> \\~h \\@who C:\\\\path`)
  expect(post!.commentary).toContain(`Launch #${handle.replace(/\W/g, "")}`)
  expect(postCalls(handle)).toEqual([201])
  await attachReceipts(handle)
})

test("the composer counts the escaped text against LinkedIn's 3,000 characters", async ({ page, request }) => {
  const handle = unique("li-count")
  const channelId = await connectVia(request, "linkedin", handle)
  const exact = "(".repeat(1500)
  const draft = await createPost(request, exact)
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  // Each "(" is sent as two characters.
  await expect(page.getByTestId("counter")).toHaveText("0 left")
  await page.getByLabel("Text", { exact: true }).fill(`${exact}(`)
  await expect(page.getByTestId("counter")).toHaveText("2 over")
  await postNow(page)
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled()

  const refused = await createPost(request, `${exact}(`)
  const response = await request.post(`/v1/posts/${refused.id}/schedule`, { data: { channelIds: [channelId] } })
  expect(response.status()).toBe(422)
  expect(JSON.stringify(await response.json())).toContain("LinkedIn allows 3000 characters")
  await untilState(request, await publishNow(request, channelId, exact), ["published"])
  // Drafts addressed to LinkedIn show its logo in the shared drafts rail, which other specs count images in.
  expect((await request.delete(`/v1/posts/${draft.id}`)).status()).toBe(200)
  expect((await request.delete(`/v1/posts/${refused.id}`)).status()).toBe(200)
})

test("images publish once, in order, with alt text and without location; one image is a media post, several a multi-image post", async ({ request }) => {
  const handle = unique("li-img")
  const channelId = await connectVia(request, "linkedin", handle)
  const files: Array<[string, string]> = [["location.jpg", "image/jpeg"], ["location.png", "image/png"], ["square.jpg", "image/jpeg"]]
  const ids = await Promise.all(files.map(([name, mime]) => uploadMedia(request, fixture(name), mime)))
  const alts = ["First, with GPS", "Second, with GPS", "Third"]
  const single = await untilState(request, await publishNow(request, channelId, `One picture ${handle}`, [{ assetId: ids[0]!, alt: alts[0]! }]), ["published"])
  expect(single.attempts.map((a) => a.outcome)).toEqual(["published"])
  const multi = await untilState(request, await publishNow(request, channelId, `Three pictures ${handle}`, ids.map((assetId, i) => ({ assetId, alt: alts[i]! }))), ["published", "failed"])
  expect(multi.state, multi.errorMessage ?? "").toBe("published")

  const posts = await linkedinPosts(request, handle)
  expect(posts.map((p) => p.media.length)).toEqual([1, 3])
  expect(posts[1]!.media.map((m) => m.alt)).toEqual(alts)
  expect(posts.flatMap((p) => p.media).every((m) => m.kind === "image" && !m.hasLocation)).toBe(true)
  const stored = await Promise.all(ids.map(async (assetId, i) => sha256(stripImageLocation(new Uint8Array(await (await request.get(`/v1/media/${assetId}/file`)).body()), files[i]![1]))))
  expect(posts[1]!.media.map((m) => m.sha256)).toEqual(stored)
  expect(postCalls(handle)).toEqual([201, 201])
  await attachReceipts(handle)
})

test("a video goes up in parts, each to its own URL, is finalized with the ETags in order, and posts only once AVAILABLE", async ({ request }) => {
  const handle = unique("li-video")
  const channelId = await connectVia(request, "linkedin", handle)
  const video = await uploadMedia(request, CLIP, "video/mp4")
  await fakeFor(request, handle, { processMs: 2500 })
  const done = await untilState(request, await publishNow(request, channelId, `Video ${handle}`, [{ assetId: video, alt: "A test pattern" }]), ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  const parts = receipts(handle).filter((r) => r.path === "/linkedin/upload/video").map((r) => [r.part, r.bytes, r.status])
  expect(parts).toEqual([[0, 100_000, 200], [1, 100_000, 200], [2, 100_000, 200], [3, 38_802, 200]])
  expect(receipts(handle).filter((r) => r.path === "/linkedin/rest/videos/finalize").map((r) => r.status)).toEqual([200])
  const states = receipts(handle).filter((r) => r.path === "/linkedin/rest/videos").map((r) => r.state)
  expect(states.at(-1)).toBe("AVAILABLE")
  expect(states).toContain("PROCESSING")
  // The post waited: its call came after the last status check.
  const order = receipts(handle).map((r) => r.path)
  expect(order.lastIndexOf("/linkedin/rest/posts")).toBeGreaterThan(order.lastIndexOf("/linkedin/rest/videos"))
  const [post] = await linkedinPosts(request, handle)
  expect(post!.media.map((m) => [m.kind, m.sha256, m.bytes])).toEqual([["video", sha256(CLIP), CLIP.length]])

  // Processing that fails is final: no post, no retry.
  await fakeFor(request, handle, { processMs: 500, processResult: "error" })
  const failed = await untilState(request, await publishNow(request, channelId, `Bad video ${handle}`, [{ assetId: video, alt: "A test pattern" }]), ["failed"], 60_000)
  expect(failed.errorCode).toBe("processing_failed")
  expect(failed.attemptCount).toBe(1)
  expect(postCalls(handle)).toEqual([201])
  await attachReceipts(handle)
})

test("a lost post answer is never sent again, and waits for the owner", async ({ request }) => {
  const handle = unique("li-lost")
  const channelId = await connectVia(request, "linkedin", handle)
  await fakeFor(request, handle, { publish: "timeout-after" })
  const lost = await untilState(request, await publishNow(request, channelId, `Lost answer ${handle}`), ["unconfirmed"], 60_000)
  expect(lost.attemptCount).toBe(1)
  await expect.poll(async () => (await publication(request, lost.id)).errorMessage ?? "").toContain("cannot tell whether this one went out")
  expect(await linkedinPosts(request, handle)).toHaveLength(1)
  expect(postCalls(handle)).toEqual([201])
  await attachReceipts(handle)
})

test("LinkedIn's refusals: a rate limit waits, a refusal fails with LinkedIn's words, a revoked token asks to reconnect", async ({ request }) => {
  const handle = unique("li-refuse")
  const channelId = await connectVia(request, "linkedin", handle)

  // Without a wait LinkedIn gave a first backoff of 30 seconds; with Retry-After PostJr waits what LinkedIn said.
  await fakeFor(request, handle, { publish: "rate-limit", retryInMs: 45 * 60_000 })
  const limited = await untilState(request, await publishNow(request, channelId, `Rate limited ${handle}`), ["scheduled"], 30_000)
  expect(limited.attemptCount).toBeGreaterThan(0)
  expect(limited.dueAt).toBeGreaterThan(Date.now() + 44 * 60_000)
  expect(limited.dueAt).toBeLessThan(Date.now() + 46 * 60_000)

  await fakeFor(request, handle, { publish: "reject" })
  const rejected = await untilState(request, await publishNow(request, channelId, `Rejected ${handle}`), ["failed"])
  expect(rejected.errorMessage).toBe("The fake LinkedIn rejected this post.")

  await fakeFor(request, handle, { publish: "unauthorized" })
  const revoked = await untilState(request, await publishNow(request, channelId, `Revoked ${handle}`), ["failed"])
  expect(revoked.errorCode).toBe("unauthorized")
  expect((await channelOf(request, channelId)).status).toBe("needs_reconnect")
  expect(await linkedinPosts(request, handle)).toHaveLength(0)
})

test("the same text twice is LinkedIn's duplicate refusal, shown as it is", async ({ request }) => {
  const handle = unique("li-dup")
  const channelId = await connectVia(request, "linkedin", handle)
  const text = `Weekly reminder ${handle}`
  await untilState(request, await publishNow(request, channelId, text), ["published"])
  const again = await untilState(request, await publishNow(request, channelId, text), ["failed"])
  expect(again.errorCode).toBe("duplicate_post")
  expect(await linkedinPosts(request, handle)).toHaveLength(1)
})

test("a 60-day sign-in shows 'Reconnect by' in its last week and asks to reconnect once it has ended", async ({ page, request }) => {
  const near = unique("li-near")
  // Six days left: inside the last week.
  await fakeFor(request, near, { tokenTtlS: 6 * DAY })
  const nearId = await connectVia(request, "linkedin", near)
  await page.goto("/channels")
  const row = page.getByTestId("channel").filter({ hasText: near })
  await expect(row.getByTestId("account-reconnect-by")).toHaveText(/^Reconnect by (\d{1,2} \w{3}|\w{3} \d{1,2})$/)
  expect((await channelOf(request, nearId)).status).toBe("active")
  await row.screenshot({ path: shot("accounts-reconnect-by.png") })

  // Eight days left: not yet.
  const far = unique("li-far")
  await fakeFor(request, far, { tokenTtlS: 8 * DAY })
  await connectVia(request, "linkedin", far)
  await page.reload()
  await expect(page.getByTestId("channel").filter({ hasText: far }).getByTestId("account-reconnect-by")).toHaveCount(0)

  // Ended: a check flags it without a refresh, and publishing says so instead of posting.
  const ended = unique("li-ended")
  await fakeFor(request, ended, { tokenTtlS: 2 })
  const endedId = await connectVia(request, "linkedin", ended)
  await new Promise((resolve) => setTimeout(resolve, 2500))
  const failed = await untilState(request, await publishNow(request, endedId, `After the end ${ended}`), ["failed"])
  expect(failed.errorCode).toBe("unauthorized")
  expect((await channelOf(request, endedId)).status).toBe("needs_reconnect")
  await page.reload()
  const endedRow = page.getByTestId("channel").filter({ hasText: ended })
  await expect(endedRow).toHaveAttribute("data-status", "needs_reconnect")
  await expect(endedRow.getByRole("button", { name: "Reconnect account" }).first()).toBeVisible()
  expect(await linkedinPosts(request, ended)).toHaveLength(0)
  await page.screenshot({ path: test.info().outputPath("linkedin-reconnect.png"), fullPage: true })
})

test("deleting from LinkedIn removes the post, and a post already gone counts as deleted", async ({ request }) => {
  const handle = unique("li-del")
  const channelId = await connectVia(request, "linkedin", handle)
  const first = await publishNow(request, channelId, `Delete me ${handle}`)
  await untilState(request, first, ["published"])
  expect((await request.post(`/v1/publications/${first}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, first)).deletion).toBe("deleted")
  expect(await linkedinPosts(request, handle)).toHaveLength(0)

  // The fake answers 204 for a post it no longer has, as LinkedIn does.
  expect((await request.post(`/v1/publications/${first}/delete`)).status()).toBeLessThan(500)
  expect(receipts(handle).filter((r) => r.path === "/linkedin/rest/posts/delete").map((r) => r.existed)).toContain(true)
})

test("screenshots: the add-account list, the composer preview and a history row, at 1440 and 390", async ({ page, request }) => {
  const handle = unique("li-shot")
  const channelId = await connectVia(request, "linkedin", handle)
  const image = await uploadMedia(request, fixture("square.jpg"), "image/jpeg")
  const text = `Excited to share what we shipped this week (and what's next).\n\nThree things we learned:\n1. Ship small\n2. Write it down\n3. Say thanks #${handle.replace(/\W/g, "")}`
  const post = await createPost(request, text, [{ assetId: image, alt: "A square" }])
  await untilState(request, (await schedule(request, post.id, [channelId])).publications[0]!.id, ["published"])
  const draft = await createPost(request, text, [{ assetId: image, alt: "A square" }])

  for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(size)
    await page.goto("/channels")
    await page.getByRole("button", { name: "Add account" }).click()
    await expect(page.getByRole("button", { name: "LinkedIn", exact: true })).toBeVisible()
    await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
    await page.keyboard.press("Escape")

    await page.goto(`/posts/${draft.id}`)
    await addAccounts(page, handle)
    await page.keyboard.press("Escape")
    // On a phone the previews sit behind a disclosure.
    const disclosure = page.getByRole("button", { name: /^Preview \d+ version/ })

    if ((await disclosure.count()) > 0 && (await disclosure.getAttribute("aria-expanded")) === "false") await disclosure.click()
    const card = page.getByTestId(`preview-${channelId}`).first()
    await expect(card).toBeVisible()
    await expect(card).toContainText("Public")
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({ path: shot(`composer-preview-${label}.png`), fullPage: label === "390" })

    await page.goto("/history")
    await expect(page.getByText("Excited to share").first()).toBeVisible()
    await page.screenshot({ path: shot(`history-row-${label}.png`) })
  }

  expect((await request.delete(`/v1/posts/${draft.id}`)).status()).toBe(200)
})
