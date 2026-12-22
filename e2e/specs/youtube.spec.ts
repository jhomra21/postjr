/**
 * YouTube Shorts, through PostJr's real YouTube adapter talking to the fake network's copy of Google's OAuth 2.0 and
 * the YouTube Data API v3 (e2e/fake/youtube.ts). The fake refuses a consent without exactly the `youtube` scope,
 * `access_type=offline` and `prompt=consent`, upload metadata `videos.insert` would refuse (title, description,
 * category, privacy, made-for-kids), a chunk that does not continue the bytes it holds, and `videos.delete` from a token
 * that only has `youtube.upload`.
 *
 * Failure modes guarded against:
 * - the consent URL lacks offline access or the consent prompt (Google then sends no refresh token), or asks for more than the one scope
 * - a consent that withholds the scope, a denied one or a replayed one connects, or a token reaches the browser
 * - the composer picks a privacy or an audience for the owner, or lets a Short go without both
 * - the title is not the first line cut cleanly to 100 characters, or the description is not the whole text
 * - a horizontal or longer-than-3-minute video reaches YouTube, or is refused without saying how to fix it
 * - the video goes up in one piece, out of order, or twice; a chunk that was never acknowledged is not asked about
 * - YouTube's daily upload limit is retried at once, spends the attempts, or does not say when it goes out
 * - a lost final answer uploads the video again, or is claimed to have failed (it is found in the channel's uploads)
 * - deleting leaves the video on the channel, or is done with a token that cannot delete
 * - the look at an unconfirmed copy is armed for no deadline, so only a real wait would show it (the alarm is moved there with fireAlarm), or a look that finds nothing is taken for absence
 * - an access token past its hour is used, a refresh does not keep the refresh token, or a revoked grant keeps posting instead of asking to reconnect
 */
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync } from "node:fs"
import { Schema } from "effect"
import { Channel, Health, Post } from "../../packages/domain/src/api.ts"
import { ANALYTICS_CRON } from "../../packages/domain/src/publication.ts"
import { youtubeQuotaResetAfter } from "../../packages/domain/src/networks.ts"
import type { YouTubeKnobs } from "../fake/youtube.ts"
import { CLIP_MP4 as CLIP, uploadVideo } from "../fixtures.ts"
import { connectVia, consentAs, maintain, startUrl } from "../oauth.ts"
import {
  addAccounts, armedAlarm, designShot, attachReceipts, chooseNetwork, createPost, expect, FAKE, fakeFor, fakePostsOf, fireAlarm, json, jsonLine, localDb, postNowButton, publication, Receipt, receiptsFile, test, tick, unique, untilState, type APIRequestContext, setTimings } from "../support.ts"

const SCOPE = "https://www.googleapis.com/auth/youtube"
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const SHOTS = new URL("../results/youtube/", import.meta.url)
const shot = (name: string) => decodeURIComponent(new URL(name, SHOTS).pathname.replace(/^\//, ""))
const CHUNK = 256 * 1024

mkdirSync(SHOTS, { recursive: true })

const Sent = Schema.Struct({
  ...Receipt.fields,
  grant: Schema.optional(Schema.NullOr(Schema.String)),
  refreshToken: Schema.optional(Schema.NullOr(Schema.String)),
  range: Schema.optional(Schema.String),
  held: Schema.optional(Schema.Finite),
  bytes: Schema.optional(Schema.Finite),
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  privacy: Schema.optional(Schema.String),
  madeForKids: Schema.optional(Schema.Boolean),
  categoryId: Schema.optional(Schema.String),
  videoId: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
  bearer: Schema.optional(Schema.String),
  maxResults: Schema.optional(Schema.Finite),
  items: Schema.optional(Schema.Finite),
})

/** The knobs only YouTube's fake has (e2e/fake/youtube.ts), set for one handle. */
const youtubeKnobs = async (request: APIRequestContext, handle: string, knobs: YouTubeKnobs) =>
  expect((await request.post(`${FAKE()}/__youtube/knobs?handle=${handle}`, { data: knobs })).ok()).toBe(true)

const DAY = 24 * 60 * 60 * 1000

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const calls = (handle: string, path: string) => receipts(handle).filter((r) => r.path === path)

const sql = (statement: string) => localDb().sql<{ id: string; publication_id: string; channel_id: string; published_at: number; metrics_due_at: number | null }>(statement)

const metricsSweep = async (request: APIRequestContext, time: number) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(ANALYTICS_CRON)}&time=${time}`)).ok()).toBe(true)

const YouTubeVideo = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  handle: Schema.String,
  title: Schema.String,
  text: Schema.String,
  privacy: Schema.String,
  madeForKids: Schema.Boolean,
  categoryId: Schema.String,
  mime: Schema.String,
  bytes: Schema.Finite,
  sha256: Schema.String,
})

const videosOf = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, YouTubeVideo)

const channelOf = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!

interface Choices {
  readonly privacy?: "public" | "unlisted" | "private"
  readonly madeForKids?: boolean
  readonly title?: string
}

const CHOSEN: Choices = { privacy: "unlisted", madeForKids: false }

/** A MP4 `free` box of `size` bytes: skipped by players, so it makes a different file of the same video. */
const freeBox = (size: number) => {
  const box = Buffer.alloc(size)
  box.writeUInt32BE(size, 0)
  box.write("free", 4, "latin1")

  return box
}

/**
 * The fixture clip with a unique tail, uploaded as a video with these facts. PostJr keeps one asset per file, so the same bytes
 * would come back with the facts of whoever uploaded them first, in this workspace or another spec's. Under 512 KiB: two chunks.
 */
const clip = async (request: APIRequestContext, facts = { width: 360, height: 640, durationMs: 3000 }) => {
  const bytes = Buffer.concat([CLIP, freeBox(8 + Math.floor(Math.random() * 150_000))])

  return { id: (await uploadVideo(request, bytes, facts)).id, bytes }
}

const vertical = async (request: APIRequestContext, facts?: { width: number; height: number; durationMs: number }) => (await clip(request, facts)).id

const createShort = (request: APIRequestContext, channelId: string, body: string, assetId: string, youtube: Choices | undefined) =>
  request.post("/v1/posts", {
    data: { body, media: [{ assetId, alt: "A test pattern" }], variants: [{ channelId, body: null, youtube }], schedule: { channelIds: [channelId] } },
  })

/** Publishes a Short now; answers the publication id. */
const publishNow = async (request: APIRequestContext, channelId: string, body: string, assetId: string, youtube: Choices = CHOSEN) => {
  const response = await createShort(request, channelId, body, assetId, youtube)
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications[0]!.id
}

test("a YouTube account connects with offline access, one scope and a forced consent; a denied, replayed or permission-less consent does not", async ({ page, request }) => {
  const consent = await startUrl(request, "youtube")
  expect(consent.pathname).toBe("/youtube/o/oauth2/v2/auth")
  expect(consent.searchParams.get("client_id")).toBe("fake-youtube-client")
  expect(consent.searchParams.get("response_type")).toBe("code")
  expect(consent.searchParams.get("scope")).toBe(SCOPE)
  expect(consent.searchParams.get("access_type")).toBe("offline")
  expect(consent.searchParams.get("prompt")).toBe("consent")
  expect(consent.searchParams.get("redirect_uri")).toMatch(/\/v1\/channels\/oauth\/youtube\/callback$/)
  expect((await json(await request.get("/v1/health"), Health)).networks.youtube).toBe(true)

  const handle = unique("yt-ui")
  await page.goto("/channels")
  await chooseNetwork(page, "YouTube Shorts")
  await page.getByLabel("Google handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()
  await expect(page.getByTestId("channel").filter({ hasText: handle })).toBeVisible()
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels).toContainEqual(expect.objectContaining({ network: "youtube", handle: `@${handle}`, displayName: `Fake ${handle}`, status: "active" }))
  // A channel with no picture shows its initial, as other networks do.
  expect(channels.find((c) => c.handle === `@${handle}`)!.avatarUrl).toBeNull()
  const state = JSON.stringify(await page.context().storageState())
  expect(state).not.toContain("yat-")
  expect(state).not.toContain("yrt-")
  expect(calls(handle, "/youtube/token").map((r) => [r.grant, r.status])).toEqual([["authorization_code", 200]])

  await chooseNetwork(page, "YouTube Shorts")
  await page.getByLabel("Google handle").fill(unique("yt-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("YouTube Shorts did not grant access.")

  // A channel list and uploads need the scope; a consent that withholds it never connects.
  const narrow = unique("yt-scope")
  await fakeFor(request, narrow, { scopes: "https://www.googleapis.com/auth/userinfo.email" })
  expect((await consentAs(request, "youtube", narrow)).get("error")).toContain("permission to manage your YouTube videos")
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).map((c) => c.handle)).not.toContain(`@${narrow}`)

  // A consent answer can be used once.
  const replay = await startUrl(request, "youtube")
  replay.searchParams.set("__handle", unique("yt-replay"))
  const approved = await request.get(replay.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("connected=")
  expect((await request.get(callback.pathname + callback.search, { maxRedirects: 0 })).headers().location).toContain("error=")
})

test("the composer asks who can see the Short and whether it is made for kids, with no default, and sends only what was chosen", async ({ page, request }) => {
  const handle = unique("yt-compose")
  const channelId = await connectVia(request, "youtube", handle)
  const draft = await createPost(request, `Composed for ${handle}`, [{ assetId: await vertical(request), alt: "A test pattern" }])
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  // Both choices are in the YouTube preview card, once each; the composer card has no panel or help text of its own.
  const card = page.getByTestId(`preview-${channelId}`).first()
  await expect(page.getByTestId("youtube-settings")).toHaveCount(0)
  await expect(page.getByText("YouTube needs your choices")).toHaveCount(0)
  await expect(page.getByText("The first line of the text is the title")).toHaveCount(0)
  const privacy = card.getByRole("combobox", { name: "Who can see this YouTube Short" })
  await expect(page.getByRole("combobox", { name: "Who can see this YouTube Short" })).toHaveCount(1)
  await expect(privacy).toHaveValue("")
  expect(await privacy.locator("option").allTextContents()).toEqual(["Choose…", "Public", "Unlisted", "Private"])
  const kids = card.getByRole("combobox", { name: "Is this YouTube Short made for kids?" })
  await expect(page.getByRole("combobox", { name: "Is this YouTube Short made for kids?" })).toHaveCount(1)
  await expect(kids).toHaveValue("")
  expect(await kids.locator("option").allTextContents()).toEqual(["Choose…", "Yes", "No"])

  const publish = postNowButton(page)
  await expect(page.getByTestId("issues").getByText("Choose who can see this YouTube Short.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await expect(publish).toHaveAttribute("title", `@${handle}: Choose who can see this YouTube Short.`)
  await page.screenshot({ path: shot("composer-required.png"), fullPage: true })

  // One answer is not enough: both are required.
  await privacy.selectOption({ label: "Unlisted" })
  await expect(page.getByTestId("issues").getByText("Say whether this YouTube Short is made for kids.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await kids.selectOption({ label: "No" })
  await expect(publish).toBeEnabled()

  // The title is the person's to edit, in the preview card beside the two choices, and starts as the first line.
  const title = card.getByRole("textbox", { name: "YouTube title" })
  await expect(title).toHaveValue(`Composed for ${handle}`)
  expect((await title.boundingBox())!.width).toBeGreaterThan(150)
  await title.fill("")
  await expect(page.getByTestId("issues").getByText("Give this YouTube Short a title.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await title.fill("x".repeat(101))
  await expect(title).toHaveAttribute("aria-invalid", "true")
  await expect(page.getByTestId("issues").getByText("A YouTube title takes up to 100 characters; this has 101.")).toBeVisible()
  await expect(publish).toBeDisabled()
  await title.fill("a <b> title")
  await expect(page.getByTestId("issues").getByText("A YouTube title cannot contain < or >.")).toBeVisible()
  await title.fill(`A title of my own ${handle}`)
  await expect(publish).toBeEnabled()

  // Said before Post now or Schedule, in one line, with both documents linked.
  const certification = page.getByTestId("youtube-certification")
  await expect(certification).toHaveText("By posting to YouTube you confirm you have the rights to this video and it follows YouTube's Terms of Service and Community Guidelines.")
  await expect(certification.getByRole("link", { name: "YouTube's Terms of Service" })).toHaveAttribute("href", "https://www.youtube.com/t/terms")
  await expect(certification.getByRole("link", { name: "Community Guidelines" })).toHaveAttribute("href", "https://www.youtube.com/howyoutubeworks/policies/community-guidelines/")
  expect((await certification.boundingBox())!.y).toBeLessThan((await publish.boundingBox())!.y)
  await publish.click()

  await expect.poll(async () => (await videosOf(request, handle)).length, { timeout: 30_000 }).toBe(1)
  const [video] = await videosOf(request, handle)
  expect(video).toMatchObject({ title: `A title of my own ${handle}`, text: `Composed for ${handle}`, privacy: "unlisted", madeForKids: false })
})

test("the YouTube card has a labelled Description that follows the text until the person edits it; the video gets it and other accounts keep the shared text", async ({ page, request }) => {
  const handle = unique("yt-desc")
  const other = unique("x-desc")
  const channelId = await connectVia(request, "youtube", handle)
  await connectVia(request, "x", other)
  const shared = `Shared words ${handle}`
  const draft = await createPost(request, shared, [{ assetId: await vertical(request), alt: "A test pattern" }])
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle, other)
  const card = page.getByTestId(`preview-${channelId}`).first()

  // Title, Description, Who can see it, Made for kids, in that order; privacy lists the three levels and picks none.
  const description = card.getByRole("textbox", { name: "YouTube description" })
  await expect(card.locator("label", { hasText: "Description" })).toBeVisible()
  await expect(description).toHaveValue(shared)
  const privacy = card.getByRole("combobox", { name: "Who can see this YouTube Short" })
  await expect(privacy).toHaveValue("")
  expect(await privacy.locator("option:not([disabled])").allTextContents()).toEqual(["Public", "Unlisted", "Private"])
  const y = async (l: typeof description) => (await l.boundingBox())!.y
  const order = [await y(card.getByRole("textbox", { name: "YouTube title" })), await y(description), await y(privacy), await y(card.getByRole("combobox", { name: "Is this YouTube Short made for kids?" }))]
  expect(order).toEqual(order.toSorted((a, b) => a - b))
  await expect(card.getByTestId("youtube-description-room")).toHaveText(`YouTube limit · ${5000 - shared.length} left`)

  // An edit makes this account's own text; "Use shared text" gives it back.
  await description.fill("Only for YouTube")
  await expect(page.getByRole("button", { name: `Reset @${handle} to the shared text` })).toBeVisible()
  await card.getByRole("button", { name: "Use shared text" }).click()
  await expect(description).toHaveValue(shared)
  await description.fill(`A description of my own ${handle}`)
  await expect(card.getByRole("button", { name: "Use shared text" })).toBeVisible()
  await designShot(page, "youtube-description", "composer.png", true)

  await privacy.selectOption({ label: "Public" })
  await card.getByRole("combobox", { name: "Is this YouTube Short made for kids?" }).selectOption({ label: "No" })
  await postNowButton(page).click()

  await expect.poll(async () => (await videosOf(request, handle)).length, { timeout: 30_000 }).toBe(1)
  expect((await videosOf(request, handle))[0]).toMatchObject({ text: `A description of my own ${handle}`, privacy: "public" })
  expect(calls(handle, "/youtube/upload/init").map((r) => r.description)).toEqual([`A description of my own ${handle}`])
  await expect.poll(async () => (await fakePostsOf(request, other, Schema.Struct({ id: Schema.String, handle: Schema.String, text: Schema.String }))).map((p) => p.text), { timeout: 30_000 }).toEqual([shared])
})

test("the certification line shows only while a YouTube account is chosen", async ({ page, request }) => {
  const handle = unique("yt-cert")
  const other = unique("x-cert")
  await connectVia(request, "youtube", handle)
  await connectVia(request, "x", other)
  const draft = await createPost(request, `Certified ${handle}`, [{ assetId: await vertical(request), alt: "A test pattern" }])
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, other)
  await expect(page.getByTestId("youtube-certification")).toHaveCount(0)
  await addAccounts(page, handle)
  await expect(page.getByTestId("youtube-certification")).toBeVisible()
})

test("a Short goes up in chunks, with the title cut to 100 characters, the whole text as the description and the owner's two choices", async ({ request }) => {
  const handle = unique("yt-up")
  const channelId = await connectVia(request, "youtube", handle)
  const title = `${"A long first line ".repeat(8).trim()} #${handle.replace(/\W/g, "")}`
  expect(title.length).toBeGreaterThan(100)
  const body = `${title}\nSecond line of the description with & more, "quotes" and émoji 🎬.\n\n${"Three paragraphs of detail. ".repeat(20).trimEnd()}`
  const sent = await clip(request)
  const done = await untilState(request, await publishNow(request, channelId, body, sent.id, { privacy: "public", madeForKids: true }), ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")

  const [video] = await videosOf(request, handle)
  expect(done.externalUrl).toBe(video!.url)
  expect(video!.url).toMatch(/^https:\/\/youtube\.com\/shorts\/\w+$/)
  // The title is the first line, cut at a word, at most 100 characters and without angle brackets; the description keeps everything.
  expect(video!.title.length).toBeLessThanOrEqual(100)
  expect(video!.title.length).toBeGreaterThan(80)
  expect(title.startsWith(video!.title)).toBe(true)
  expect(video!.title).not.toMatch(/[<>]/)
  expect(video!.text).toBe(body)
  expect(video).toMatchObject({ privacy: "public", madeForKids: true, categoryId: "22", mime: "video/mp4", bytes: sent.bytes.length, sha256: sha256(sent.bytes) })

  // More than a chunk (256 KiB) and less than two: two requests, in order, the last one creating the video.
  const total = sent.bytes.length
  expect(total).toBeGreaterThan(CHUNK)
  expect(total).toBeLessThanOrEqual(2 * CHUNK)
  expect(calls(handle, "/youtube/upload/init").map((r) => r.status)).toEqual([200])
  expect(calls(handle, "/youtube/upload/chunk").map((r) => [r.range, r.status])).toEqual([
    [`bytes 0-${CHUNK - 1}/${total}`, 308],
    [`bytes ${CHUNK}-${total - 1}/${total}`, 201],
  ])
  // Every PUT to the session carries the bearer token, as Google's protocol sends one on each (the fake answers 401 without it).
  expect(calls(handle, "/youtube/upload/chunk").every((r) => r.bearer !== undefined && r.bearer !== "")).toBe(true)

  await attachReceipts(handle)
})

test("a title the person wrote is sent as written and kept with the copy; the description stays the whole text", async ({ request }) => {
  const handle = unique("yt-title")
  const channelId = await connectVia(request, "youtube", handle)
  const body = `First line is only a suggestion ${handle}\nMore of the text.`
  const response = await createShort(request, channelId, body, await vertical(request), { ...CHOSEN, title: "My own title 🎬" })
  expect(response.ok(), await response.text()).toBe(true)
  const post = await json(response, Post)
  expect(post.variants[0]!.youtube?.title).toBe("My own title 🎬")
  const done = await untilState(request, post.publications[0]!.id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  const [video] = await videosOf(request, handle)
  expect(video).toMatchObject({ title: "My own title 🎬", text: body })
})

test("a YouTube title counts characters as YouTube does, in UTF-16 units: a title is refused, never cut", async ({ request }) => {
  const handle = unique("yt-count")
  const channelId = await connectVia(request, "youtube", handle)

  const outcome = async (title: string) => {
    const response = await createShort(request, channelId, `Count ${handle}`, await vertical(request), { ...CHOSEN, title })

    return { status: response.status(), text: await response.text() }
  }

  // 100 grapheme clusters, but 200 UTF-16 units: YouTube refuses it, so PostJr does before sending.
  const accents = await outcome("e\u0301".repeat(100))
  expect(accents.status).toBe(422)
  expect(accents.text).toContain("A YouTube title takes up to 100 characters; this has 200.")
  // 50 emoji are 100 units (two each) and go; 51 are 102 and do not.
  expect((await outcome("🎬".repeat(51))).text).toContain("this has 102.")
  expect((await outcome("x".repeat(101))).status).toBe(422)
  expect((await outcome("   ")).text).toContain("Give this YouTube Short a title.")
  expect((await outcome("a > b")).text).toContain("A YouTube title cannot contain < or >.")
  const emoji = await createShort(request, channelId, `Emoji ${handle}`, await vertical(request), { ...CHOSEN, title: "🎬".repeat(50) })
  expect(emoji.ok(), await emoji.text()).toBe(true)
  expect((await untilState(request, (await json(emoji, Post)).publications[0]!.id, ["published", "failed"], 60_000)).state).toBe("published")
  expect((await videosOf(request, handle))[0]!.title).toBe("🎬".repeat(50))

  // With no title written, the first line is the suggestion, cut at a word and never through a surrogate pair.
  const cut = await createShort(request, channelId, `${"🎬".repeat(60)} tail`, await vertical(request), CHOSEN)
  expect(cut.ok(), await cut.text()).toBe(true)
  const id = (await json(cut, Post)).publications[0]!.id
  await untilState(request, id, ["published", "failed"], 60_000)
  const sent = (await videosOf(request, handle)).find((v) => v.text.endsWith("tail"))!
  expect(sent.title.length).toBeLessThanOrEqual(100)
  expect(sent.title).toMatch(/^(?:🎬)+$/u)
})

test("a horizontal video, a video over three minutes and a post without the two choices are refused with what to change", async ({ request }) => {
  const handle = unique("yt-refuse")
  const channelId = await connectVia(request, "youtube", handle)

  const refused = async (assetId: string, youtube?: Choices, body = "Refused") => {
    const response = await createShort(request, channelId, body, assetId, youtube)
    expect(response.status(), await response.text()).toBe(422)

    return JSON.stringify(await response.json())
  }

  expect(await refused(await vertical(request, { width: 640, height: 360, durationMs: 3000 }), CHOSEN)).toContain("YouTube Shorts needs a vertical or square video, up to 3 minutes; this one is 640×360.")
  expect(await refused(await vertical(request, { width: 360, height: 640, durationMs: 4 * 60_000 }), CHOSEN)).toContain("YouTube Shorts allows videos up to 3 minutes.")
  expect(await refused(await vertical(request), CHOSEN, "Use <b>this</b> title")).toContain("YouTube does not allow < or > in a title or description.")
  expect(await refused(await vertical(request), undefined)).toContain("Choose who can see this YouTube Short.")
  expect(await refused(await vertical(request), { privacy: "public" })).toContain("Say whether this YouTube Short is made for kids.")

  // A square video of exactly three minutes is the limit and goes.
  const square = await untilState(request, await publishNow(request, channelId, `Square ${handle}`, await vertical(request, { width: 480, height: 480, durationMs: 180_000 })), ["published"], 60_000)
  expect(square.state).toBe("published")
  expect(await videosOf(request, handle)).toHaveLength(1)
})

test("YouTube's daily upload limit waits for midnight Pacific, says so, uploads nothing, and the Short goes out then", async ({ request }) => {
  const handle = unique("yt-quota")
  const channelId = await connectVia(request, "youtube", handle)
  await fakeFor(request, handle, { publish: "rate-limit" })
  const id = await publishNow(request, channelId, `Over the limit ${handle}`, await vertical(request))
  const waiting = await untilState(request, id, ["scheduled"], 30_000)
  const reset = youtubeQuotaResetAfter(Date.now())
  expect(waiting.attemptCount).toBeGreaterThan(0)
  expect(waiting.dueAt).toBeGreaterThanOrEqual(reset - 60_000)
  expect(waiting.dueAt).toBeLessThanOrEqual(reset + 60_000)
  expect(waiting.dueAt).toBeGreaterThan(Date.now())
  expect(waiting.errorMessage).toMatch(/^YouTube's daily limit for PostJr is used up; PostJr tries again after midnight Pacific time on \d{1,2} \w{3}\.$/)
  expect(calls(handle, "/youtube/upload/chunk")).toHaveLength(0)
  expect(await videosOf(request, handle)).toHaveLength(0)

  // The limit resets: the next run after the wait uploads it, once.
  await fakeFor(request, handle, { publish: "ok" })
  await tick(request, waiting.dueAt + 1000)
  const done = await untilState(request, id, ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(await videosOf(request, handle)).toHaveLength(1)
  expect(calls(handle, "/youtube/upload/init").map((r) => r.status)).toEqual([403, 200])
  await attachReceipts(handle)
})

test("a refusal is told apart by its reason: the channel's own limit, a short rate limit with Retry-After, or the project's quota", async ({ request }) => {
  const handle = unique("yt-reasons")
  const channelId = await connectVia(request, "youtube", handle)
  const waiting = async (text: string) => untilState(request, await publishNow(request, channelId, text, await vertical(request)), ["scheduled"], 30_000)

  // uploadLimitExceeded is this channel's limit, not PostJr's: the owner is told so, and it is tried again in hours, not at midnight.
  await youtubeKnobs(request, handle, { refuse: "uploadLimitExceeded" })
  const channel = await waiting(`Channel limit ${handle}`)
  expect(channel.errorMessage).toContain("This YouTube channel has reached its own upload limit")
  expect(channel.errorMessage).not.toContain("midnight")
  expect(channel.dueAt - Date.now()).toBeGreaterThan(60 * 60_000)
  expect(channel.dueAt).toBeLessThan(youtubeQuotaResetAfter(Date.now()) + DAY)

  // A rate limit is a short wait: the seconds Retry-After names, not a day.
  await youtubeKnobs(request, handle, { refuse: "rateLimitExceeded", retryAfterS: 90 })
  const rate = await waiting(`Rate limit ${handle}`)
  expect(rate.errorMessage).toBe("YouTube asked PostJr to slow down; trying again in a moment.")
  expect(rate.dueAt - Date.now()).toBeGreaterThan(60_000)
  expect(rate.dueAt - Date.now()).toBeLessThanOrEqual(120_000)

  await youtubeKnobs(request, handle, { refuse: "userRateLimitExceeded" })
  const user = await waiting(`User rate limit ${handle}`)
  expect(user.errorMessage).toBe("YouTube asked PostJr to slow down; trying again in a moment.")

  // quotaExceeded is the project's daily quota, which resets at midnight Pacific time.
  await youtubeKnobs(request, handle, { refuse: "quotaExceeded" })
  const quota = await waiting(`Quota ${handle}`)
  expect(quota.errorMessage).toContain("YouTube's daily limit for PostJr is used up")
  expect(quota.dueAt).toBeGreaterThanOrEqual(youtubeQuotaResetAfter(Date.now()) - 60_000)
  expect(await videosOf(request, handle)).toHaveLength(0)
})

test("a lost final answer is unconfirmed, then found in the channel's uploads, and the video is never uploaded again", async ({ request }) => {
  const handle = unique("yt-late")

  // Keep an early alarm from finding the video before the test observes the lost answer as unconfirmed.
  await setTimings(request, { providerTimeoutMs: 4000, reconcileMs: 15000 })
  const channelId = await connectVia(request, "youtube", handle)
  await fakeFor(request, handle, { publish: "timeout-after", lateMs: 9000, readback: "down" })
  const sent = await clip(request)
  const id = await publishNow(request, channelId, `Late answer ${handle}`, sent.id)
  await untilState(request, id, ["unconfirmed"], 60_000)
  // Right after the lost answer the session holds every byte but has not said it is done. That is not proof of anything: the copy waits.
  expect((await publication(request, id)).state).toBe("unconfirmed")

  await expect.poll(async () => (await videosOf(request, handle)).length, { timeout: 30_000 }).toBe(1)
  const deadline = await armedAlarm(request)
  expect(deadline).not.toBeNull()
  await fakeFor(request, handle, { publish: "ok", readback: "ok" })
  await fireAlarm(request, deadline! - 1000)
  expect((await publication(request, id)).state).toBe("unconfirmed")
  // The look at the copy's own deadline: the alarm moved to the time it is armed for.
  await fireAlarm(request)
  const done = await untilState(request, id, ["published", "failed"])
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(done.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
  expect(done.externalUrl).toBe((await videosOf(request, handle))[0]!.url)
  expect(await videosOf(request, handle)).toHaveLength(1)
  expect(calls(handle, "/youtube/upload/init")).toHaveLength(1)

  // After the last chunk the saved session was asked what it holds (an empty PUT, `bytes */TOTAL`): all of it, 308 until the commit, then the video itself.
  const probes = calls(handle, "/youtube/upload/chunk").filter((r) => r.range === `bytes */${sent.bytes.length}`)
  expect(probes.length).toBeGreaterThan(0)
  expect(probes[0]!.status).toBe(308)
  expect(probes.at(-1)!.status).toBe(201)
  expect(probes.every((r) => r.bearer !== undefined && r.bearer !== "")).toBe(true)
  await attachReceipts(handle)
})

test("a lost answer to a middle chunk asks the session what it holds, then sends the rest from there", async ({ request }) => {
  const handle = unique("yt-mid")
  const channelId = await connectVia(request, "youtube", handle)
  const sent = await clip(request)
  await youtubeKnobs(request, handle, { loseAnswerOfChunk: 0 })
  const done = await untilState(request, await publishNow(request, channelId, `Lost middle ${handle}`, sent.id), ["published", "failed"], 90_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  const total = sent.bytes.length
  expect(calls(handle, "/youtube/upload/init")).toHaveLength(1)
  expect(await videosOf(request, handle)).toHaveLength(1)
  expect((await videosOf(request, handle))[0]!.sha256).toBe(sha256(sent.bytes))
  expect(calls(handle, "/youtube/upload/chunk").map((r) => [r.range, r.status])).toEqual([
    [`bytes 0-${CHUNK - 1}/${total}`, 308],
    [`bytes */${total}`, 308],
    [`bytes ${CHUNK}-${total - 1}/${total}`, 201],
  ])
  await attachReceipts(handle)
})

test("a 308 that kept only part of a chunk resumes from the Range it names, and a Retry-After on it is waited for", async ({ request }) => {
  const handle = unique("yt-range")
  const channelId = await connectVia(request, "youtube", handle)
  const sent = await clip(request)
  const total = sent.bytes.length
  const kept = 100_000
  await youtubeKnobs(request, handle, { accept: kept, retryAfterS: 2 })
  const startedAt = Date.now()
  const done = await untilState(request, await publishNow(request, channelId, `Partial ${handle}`, sent.id), ["published", "failed"], 90_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(2000)
  expect((await videosOf(request, handle))[0]!.sha256).toBe(sha256(sent.bytes))
  const chunks = calls(handle, "/youtube/upload/chunk")
  expect(chunks[0]).toMatchObject({ range: `bytes 0-${CHUNK - 1}/${total}`, status: 308, held: kept })
  // The next request starts where the session says it stopped, not where PostJr sent to; a non-final chunk is still a multiple of 256 KiB.
  expect(chunks[1]!.range!.startsWith(`bytes ${kept}-`)).toBe(true)
  expect(chunks.at(-1)!.status).toBe(201)
  expect(chunks.every((r) => r.bearer !== undefined && r.bearer !== "")).toBe(true)
  await attachReceipts(handle)
})

test("a session that is gone and a channel with no sign of the video leave the copy unconfirmed: a miss is never proof of absence", async ({ request }) => {
  const handle = unique("yt-gone")

  await setTimings(request, { reconcileMs: 4000 })
  const channelId = await connectVia(request, "youtube", handle)
  // The last chunk's answer is lost and nothing was kept; the session expires before it can be asked what it holds.
  await fakeFor(request, handle, { publish: "timeout-before" })
  await youtubeKnobs(request, handle, { expireAfter: 2 })
  const id = await publishNow(request, channelId, `Session gone ${handle}`, await vertical(request))
  await untilState(request, id, ["unconfirmed"], 60_000)

  // The reconcile ran (it looked in the channel's uploads, 50 at a time) and found nothing, which it does not take for "never uploaded".
  await expect.poll(async () => (await fireAlarm(request), calls(handle, "/youtube/v3/playlistItems").length), { timeout: 15_000, intervals: [250] }).toBeGreaterThan(0)
  expect(calls(handle, "/youtube/v3/playlistItems").every((r) => r.maxResults === 50)).toBe(true)

  // The next look, on the deadline the first one set, finds nothing again and still takes it for no proof.
  const looks = calls(handle, "/youtube/v3/playlistItems").length
  await expect.poll(async () => (await fireAlarm(request), calls(handle, "/youtube/v3/playlistItems").length), { timeout: 15_000, intervals: [250] }).toBeGreaterThan(looks)
  const waiting = await publication(request, id)
  expect(waiting.state).toBe("unconfirmed")
  expect(waiting.attempts.map((a) => a.outcome)).not.toContain("absent")
  expect(calls(handle, "/youtube/upload/init")).toHaveLength(1)
  expect(await videosOf(request, handle)).toHaveLength(0)
})

test("deleting from YouTube removes the video with the scope that can delete, and a video already gone counts as deleted", async ({ request }) => {
  const handle = unique("yt-del")
  const channelId = await connectVia(request, "youtube", handle)
  const id = await publishNow(request, channelId, `Delete me ${handle}`, await vertical(request))
  await untilState(request, id, ["published"], 60_000)
  expect(await videosOf(request, handle)).toHaveLength(1)

  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect(await videosOf(request, handle)).toHaveLength(0)
  // videos.delete is refused for youtube.upload alone; PostJr asks for the broader scope and the fake saw it.
  expect(calls(handle, "/youtube/v3/videos/delete").map((r) => [r.status, r.scope])).toEqual([[204, SCOPE]])

  // Asking again finds nothing to remove, which YouTube answers 404 and PostJr takes as done.
  expect((await request.post(`/v1/publications/${id}/delete`)).status()).toBeLessThan(500)
  expect((await publication(request, id)).deletion).toBe("deleted")
  await attachReceipts(handle)
})

test("an access token that lives an hour is refreshed with the same refresh token, which Google never replaces", async ({ request }) => {
  const handle = unique("yt-tokens")
  // Access tokens that expire within PostJr's refresh margin are refreshed before each use.
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const channelId = await connectVia(request, "youtube", handle)
  const refreshes = () => calls(handle, "/youtube/token").filter((r) => r.grant === "refresh_token")
  const done = await untilState(request, await publishNow(request, channelId, `Fresh token ${handle}`, await vertical(request)), ["published", "failed"], 60_000)
  expect(done.state, done.errorMessage ?? "").toBe("published")
  const before = refreshes().length
  expect(before).toBeGreaterThan(0)
  await maintain(request, Date.now())
  await expect.poll(() => refreshes().length).toBeGreaterThan(before)
  expect(refreshes().every((r) => r.status === 200 && r.refreshToken === `yrt-${handle}`)).toBe(true)
  expect((await channelOf(request, channelId)).status).toBe("active")
  expect(await videosOf(request, handle)).toHaveLength(1)
})

test("a revoked grant fails the Short, marks the account as needing to reconnect and offers Reconnect", async ({ page, request }) => {
  const handle = unique("yt-revoked")
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const channelId = await connectVia(request, "youtube", handle)
  expect((await request.post(`${FAKE()}/__youtube/revoke?handle=${handle}`)).ok()).toBe(true)

  const failed = await untilState(request, await publishNow(request, channelId, `After the revoke ${handle}`, await vertical(request)), ["failed"], 60_000)
  expect(failed.errorCode).toBe("unauthorized")
  expect((await channelOf(request, channelId)).status).toBe("needs_reconnect")
  expect(calls(handle, "/youtube/token").filter((r) => r.grant === "refresh_token").map((r) => r.status)).toContain(400)
  expect(calls(handle, "/youtube/upload/init")).toHaveLength(0)
  expect(await videosOf(request, handle)).toHaveLength(0)

  await page.goto("/channels")
  const row = page.getByTestId("channel").filter({ hasText: handle })
  await expect(row).toHaveAttribute("data-status", "needs_reconnect")
  await expect(row.getByRole("button", { name: "Reconnect account" }).first()).toBeVisible()
  await attachReceipts(handle)
})

test("disconnecting revokes the grant at Google and erases what the API gave PostJr at once, keeping the post", async ({ request }) => {
  const handle = unique("yt-disc")
  const channelId = await connectVia(request, "youtube", handle)
  const id = await publishNow(request, channelId, `Stays ${handle}`, await vertical(request))
  const published = await untilState(request, id, ["published"], 60_000)
  expect(published.handle).toBe(`@${handle}`)
  sql(`INSERT INTO publication_metric (publication_id, read_at, views, likes, replies) VALUES ('${id}', ${Date.now()}, 10, 2, 1)`)
  sql(`INSERT INTO channel_daily (channel_id, day, followers) VALUES ('${channelId}', '${new Date().toISOString().slice(0, 10)}', 120)`)

  expect((await request.delete(`/v1/channels/${channelId}`)).ok()).toBe(true)
  // Google's revoke endpoint got the refresh token, so the grant is gone there too, not only in PostJr.
  expect(calls(handle, "/youtube/revoke").map((r) => [r.status, r.refreshToken])).toEqual([[200, `yrt-${handle}`]])
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).some((c) => c.id === channelId)).toBe(false)
  // The channel's handle, name and picture are gone from the post that stays.
  const after = await publication(request, id)
  expect(after.state).toBe("published")
  expect(after.handle).toBe("Deleted account")
  expect(after.externalUrl).toBe(published.externalUrl)
  expect(sql(`SELECT publication_id FROM publication_metric WHERE publication_id = '${id}'`)).toHaveLength(0)
  expect(sql(`SELECT channel_id FROM channel_daily WHERE channel_id = '${channelId}'`)).toHaveLength(0)
  await attachReceipts(handle)
})

test("a channel Google stopped trusting is erased 30 days after, unless it reconnects; its posts stay", async ({ request }) => {
  const handle = unique("yt-purge")
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const channelId = await connectVia(request, "youtube", handle)
  const live = await untilState(request, await publishNow(request, channelId, `Kept ${handle}`, await vertical(request)), ["published"], 60_000)
  sql(`INSERT INTO publication_metric (publication_id, read_at, views, likes, replies) VALUES ('${live.id}', ${Date.now()}, 10, 2, 1)`)
  sql(`INSERT INTO channel_daily (channel_id, day, followers) VALUES ('${channelId}', '${new Date().toISOString().slice(0, 10)}', 120)`)

  // The owner removes PostJr at Google, so the next use is refused and the channel waits for a reconnect.
  expect((await request.post(`${FAKE()}/__youtube/revoke?handle=${handle}`)).ok()).toBe(true)
  const failed = await untilState(request, await publishNow(request, channelId, `After ${handle}`, await vertical(request)), ["failed"], 60_000)
  expect(failed.errorCode).toBe("unauthorized")
  expect((await channelOf(request, channelId)).status).toBe("needs_reconnect")

  // The daily cleanup leaves it alone while the 30 days are not up, then erases what the API told PostJr about it.
  await maintain(request, Date.now() + 29 * DAY)
  expect((await channelOf(request, channelId)).handle).toBe(`@${handle}`)
  await maintain(request, Date.now() + 31 * DAY)
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).some((c) => c.id === channelId)).toBe(false)
  const kept = await publication(request, live.id)
  expect(kept.state).toBe("published")
  expect(kept.handle).toBe("Deleted account")
  expect(kept.externalUrl).toBe(live.externalUrl)
  expect(sql(`SELECT id FROM publication WHERE id = '${live.id}'`)).toHaveLength(1)
  expect(sql(`SELECT publication_id FROM publication_metric WHERE publication_id = '${live.id}'`)).toHaveLength(0)
  expect(sql(`SELECT channel_id FROM channel_daily WHERE channel_id = '${channelId}'`)).toHaveLength(0)
})

test("YouTube numbers are reread every 7 days after day 30, and erased when a later check cannot find the video", async ({ request }) => {
  const handle = unique("yt-metrics")
  const channelId = await connectVia(request, "youtube", handle)
  const id = await publishNow(request, channelId, `Numbers ${handle}`, await vertical(request))
  await untilState(request, id, ["published"], 60_000)
  const videoId = (await videosOf(request, handle))[0]!.id
  const row = sql(`SELECT published_at FROM publication WHERE id = '${id}'`)[0]!
  const publishedAt = Number(row.published_at)
  const offsets = [60 * 60_000, 6 * 60 * 60_000, DAY, 3 * DAY, 7 * DAY, 30 * DAY]
  const readPath = "/youtube/v3/videos/list"

  for (let index = 0; index < offsets.length; index++) {
    const before = calls(handle, readPath).length
    await metricsSweep(request, publishedAt + offsets[index]! + 60_000)
    await expect.poll(() => calls(handle, readPath).length, { timeout: 20_000 }).toBe(before + 1)
    await expect.poll(() => sql(`SELECT publication_id FROM publication_metric WHERE publication_id = '${id}'`).length, { timeout: 20_000 }).toBe(index + 1)
  }

  const afterDay30 = calls(handle, readPath).length
  await metricsSweep(request, publishedAt + 60 * DAY + 60_000)
  await expect.poll(() => calls(handle, readPath).length, { timeout: 20_000 }).toBe(afterDay30 + 1)
  // The fake network sees the call before the worker saves its answer, so the saved row is waited for.
  const nextDue = () => sql(`SELECT metrics_due_at FROM publication WHERE id = '${id}'`)[0]!.metrics_due_at
  await expect.poll(nextDue, { timeout: 20_000 }).toBe(publishedAt + 65 * DAY)
  expect(sql(`SELECT publication_id FROM publication_metric WHERE publication_id = '${id}'`)).toHaveLength(7)

  await youtubeKnobs(request, handle, { missingVideoIds: [videoId] })
  const beforeMissing = calls(handle, readPath).length
  await metricsSweep(request, publishedAt + 65 * DAY + 60_000)
  await expect.poll(() => calls(handle, readPath).length, { timeout: 20_000 }).toBe(beforeMissing + 1)
  await expect.poll(nextDue, { timeout: 20_000 }).toBeNull()
  expect(sql(`SELECT publication_id FROM publication_metric WHERE publication_id = '${id}'`)).toHaveLength(0)
  await metricsSweep(request, publishedAt + 120 * DAY + 60_000)
  expect(calls(handle, readPath)).toHaveLength(beforeMissing + 1)
})

test("a late YouTube read schedules the next 7-day repeat after the current time", async ({ request }) => {
  const handle = unique("yt-late-metrics")
  const channelId = await connectVia(request, "youtube", handle)
  const id = await publishNow(request, channelId, `Late metrics ${handle}`, await vertical(request))
  await untilState(request, id, ["published"], 60_000)
  const publishedAt = Number(sql(`SELECT published_at FROM publication WHERE id = '${id}'`)[0]!.published_at)

  const before = calls(handle, "/youtube/v3/videos/list").length
  await metricsSweep(request, publishedAt + 65 * DAY)
  await expect.poll(() => calls(handle, "/youtube/v3/videos/list").length, { timeout: 20_000 }).toBe(before + 1)

  const nextAt = publishedAt + 72 * DAY
  await expect.poll(() => sql(`SELECT metrics_due_at FROM publication WHERE id = '${id}'`)[0]!.metrics_due_at, { timeout: 20_000 }).toBe(nextAt)
})

test("YouTube numbers older than 30 days are erased by the daily run; other networks keep theirs", async ({ request }) => {
  const handle = unique("yt-keep30")
  const channelId = await connectVia(request, "youtube", handle)
  const id = await publishNow(request, channelId, `Thirty ${handle}`, await vertical(request))
  await untilState(request, id, ["published"], 60_000)
  const publishedAt = Number(sql(`SELECT published_at FROM publication WHERE id = '${id}'`)[0]!.published_at)

  // A real read through the adapter, then the clock moves past 30 days of it.
  await metricsSweep(request, publishedAt + 60 * 60_000 + 60_000)
  await expect.poll(() => localDb().sql<{ read_at: number }>(`SELECT read_at FROM publication_metric WHERE publication_id = '${id}'`).length, { timeout: 20_000 }).toBe(1)

  const other = unique("x-keep30")
  const otherChannel = await connectVia(request, "x", other)
  const otherId = (await json(await request.post("/v1/posts", { data: { body: `Kept ${other}`, schedule: { channelIds: [otherChannel] } } }), Post)).publications[0]!.id
  await untilState(request, otherId, ["published"], 60_000)

  const now = Date.now()
  const day = (ago: number) => new Date(now - ago * DAY).toISOString().slice(0, 10)

  for (const [publication, channel] of [[id, channelId], [otherId, otherChannel]] as const) {
    sql(`INSERT INTO publication_metric (publication_id, read_at, views, likes, replies) VALUES ('${publication}', ${now - 40 * DAY}, 5, 1, 0), ('${publication}', ${now - 10 * DAY}, 9, 2, 1)`)
    sql(`INSERT INTO channel_daily (channel_id, day, followers) VALUES ('${channel}', '${day(40)}', 90), ('${channel}', '${day(10)}', 100)`)
  }

  const reads = (publication: string) => localDb().sql<{ read_at: number }>(`SELECT read_at FROM publication_metric WHERE publication_id = '${publication}'`).map((r) => Number(r.read_at))
  const days = (channel: string) => localDb().sql<{ day: string }>(`SELECT day FROM channel_daily WHERE channel_id = '${channel}'`).map((r) => r.day)

  // Today: the 40-day-old rows go, the 10-day-old ones and the fresh read stay.
  await maintain(request, now)
  expect(reads(id)).toHaveLength(2)
  expect(reads(id).every((t) => t >= now - 30 * DAY)).toBe(true)
  expect(days(channelId)).not.toContain(day(40))
  expect(days(channelId)).toContain(day(10))
  expect(reads(otherId)).toHaveLength(2)
  expect(days(otherChannel)).toContain(day(40))

  // 31 days later everything YouTube read is older than 30 days, so none is left; the other network keeps all it had.
  await maintain(request, now + 31 * DAY)
  expect(reads(id)).toEqual([])
  // (The health check that run queues may write a fresh count for the real today; nothing older stays.)
  expect(days(channelId).filter((d) => d < day(0))).toEqual([])
  expect(reads(otherId)).toHaveLength(2)
  expect(days(otherChannel)).toEqual(expect.arrayContaining([day(40), day(10)]))
})

test("YouTube's own icon, unrecoloured, marks the account, and a published Short links to its video on YouTube", async ({ page, request }) => {
  const handle = unique("yt-brand")
  const channelId = await connectVia(request, "youtube", handle)
  const done = await untilState(request, await publishNow(request, channelId, `Branded ${handle}`, await vertical(request)), ["published"], 60_000)

  await page.goto("/history")
  const row = page.getByTestId("publication").filter({ hasText: handle })
  await expect(row).toBeVisible()
  // The attribution is the icon with a link to the video on YouTube; it is never joined to PostJr's own name.
  const link = row.getByTestId("youtube-attribution")
  await expect(link).toHaveAttribute("href", done.externalUrl!)
  await expect(link).toHaveText("Watch on YouTube")
  const icon = link.getByTestId("youtube-icon")
  await expect(icon.locator("path").first()).toHaveAttribute("fill", "#FF0000")
  await expect(icon.locator("path").nth(1)).toHaveAttribute("fill", "#FFFFFF")
  await page.screenshot({ path: shot("brand-history.png") })

  // Where an account is listed, the mark is the same icon on a plain ground, not the one-colour glyph tinted.
  await page.goto("/accounts")
  const account = page.getByTestId("channel").filter({ hasText: handle })
  await expect(account.getByTestId("youtube-icon").first()).toBeVisible()
  await page.screenshot({ path: shot("brand-accounts.png") })
})

test("an active channel's stored details are looked at again within 30 days", async ({ request }) => {
  const handle = unique("yt-fresh")
  const channelId = await connectVia(request, "youtube", handle)
  const asked = () => calls(handle, "/youtube/v3/channels").length
  const before = asked()
  // The daily health check reads the channel again (channels.list), so name, handle and picture are never older than a day or two.
  await maintain(request, Date.now() + 2 * DAY)
  await expect.poll(asked).toBeGreaterThan(before)
  expect((await channelOf(request, channelId)).status).toBe("active")
})

