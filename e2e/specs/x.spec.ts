/**
 * X, through PostJr's real X adapter talking to the fake network's copy of
 * the X API v2 (e2e/fake/x.ts). The fake judges post text with the
 * twitter-text package, so it checks PostJr's own counter, and scales X's MB
 * so fixtures/clip.mp4 (338,802 bytes) goes in four segments.
 *
 * Failure modes guarded against:
 * - the consent URL lacks S256 PKCE or the exact scopes; the token request lacks Basic auth or the right verifier
 * - a denied, replayed or permission-less consent connects, or a token reaches the browser
 * - a 2-hour token is used after it expires, a rotated refresh token is not saved, or a used one loops instead of asking to reconnect
 * - the composer and X disagree at 280 weighted characters (emoji, CJK, URLs, bare domains), a 281-character post or two cashtags can be scheduled, or the cost label is wrong
 * - images lose their order or alt text, reach X with their location, or a fifth image or a GIF is accepted
 * - video bytes differ from storage; a segment is skipped, doubled or reordered after a lost append answer; a lost finalize answer stalls the post; failed processing is retried; video with images is accepted
 * - a lost post answer posts twice, a post that never arrived is not retried exactly once, a timeline outage retries instead of asking for review, a duplicate refusal after a post that landed posts again, or timeline lag is taken for absence
 * - a rate limit is retried before X's reset, spent credits are retried or unexplained, a revoked token does not ask to reconnect
 * - deleting leaves the post on X, or a post already gone fails to count as deleted
 * - a timeline outage's unconfirmed copy is retried instead of remaining in review
 */
import { addAccounts, expect, test, type APIRequestContext, type Playwright, FAKE, OWNER, parallelIndex, passwordAccount, receiptsFile, SIGNED_OUT } from "../support.ts"
import type { ChildProcess } from "node:child_process"
import { instance } from "../instance.ts"
import { Schema } from "effect"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
// twitter-text is CommonJS, so Node offers it only as a default export.
import twitterText from "twitter-text"
import { stripImageLocation } from "../../packages/image/src/metadata.ts"
import { Channel, Health } from "../../packages/domain/src/api.ts"
import { armedAlarm, attachReceipts, chooseNetwork, createPost, fakeFor, fakePostsOf, fireAlarm, json, jsonLine, publication, Receipt, schedule, tick, unique, untilState } from "../support.ts"
import { CLIP_MP4 as CLIP, fixture, uploadImage, uploadVideo } from "../fixtures.ts"
import { connectVia, consentAs, maintain, startUrl } from "../oauth.ts"

const SCOPES = "tweet.read tweet.write users.read offline.access media.write"
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

/** Approves on the consent page's quick path and answers the callback PostJr's browser would follow. */
const approvedCallback = async (request: APIRequestContext, handle: string) => {
  const consent = await startUrl(request, "x")
  consent.searchParams.set("__handle", handle)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  expect(approved.status()).toBe(302)
  const callback = new URL(approved.headers().location!)

  return callback.pathname + callback.search
}

const uploadMedia = async (request: APIRequestContext, data: Buffer, mime: string) => {
  const media = mime.startsWith("video/") ? await uploadVideo(request, data, { width: 640, height: 360, durationMs: 3000 }, mime) : await uploadImage(request, data, mime)

  return media.id
}

const publishNow = async (request: APIRequestContext, channelId: string, body: string, media: Array<{ assetId: string; alt: string }> = []) => {
  const post = await createPost(request, body, media)

  return (await schedule(request, post.id, [channelId])).publications[0]!.id
}

/** What the fake X adds to a receipt (e2e/fake/x.ts). */
const Sent = Schema.Struct({
  ...Receipt.fields,
  grant: Schema.optional(Schema.String),
  refreshToken: Schema.optional(Schema.String),
  segment: Schema.optional(Schema.Finite),
  bytes: Schema.optional(Schema.Finite),
  detail: Schema.optional(Schema.String),
  createdAt: Schema.optional(Schema.Finite),
  startTime: Schema.optional(Schema.Finite),
})

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle)

const postCalls = (handle: string) => receipts(handle).filter((r) => r.path === "/x/tweets").map((r) => r.status)

const XPost = Schema.Struct({
  id: Schema.String,
  handle: Schema.String,
  text: Schema.String,
  xText: Schema.String,
  media: Schema.Array(Schema.Struct({ kind: Schema.String, mime: Schema.String, bytes: Schema.Finite, sha256: Schema.String, hasLocation: Schema.Boolean, alt: Schema.String })),
})

const xPosts = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, XPost)

/** Waits until the first attempt is over and the publication waits for another. A new one is "scheduled" too. */
const untilRetried = async (request: APIRequestContext, id: string) => {
  await expect.poll(async () => {
    const p = await publication(request, id)

    return p.state === "scheduled" && p.attemptCount > 0
  }, { timeout: 60_000 }).toBe(true)

  return publication(request, id)
}

const channelStatus = async (request: APIRequestContext, id: string) =>
  (await json(await request.post(`/v1/channels/${id}/check`), Channel)).status

/** Gets a working token pair from the fake with the channel's newest refresh token, which uses that token up, as a refresh whose answer was lost would. */
const stealTokens = async (request: APIRequestContext, handle: string) => {
  const { refreshToken } = await json(await request.get(`${FAKE()}/__x/refresh-token?handle=${handle}`), Schema.Struct({ refreshToken: Schema.String }))

  const answer = await request.post(`${FAKE()}/x/2/oauth2/token`, {
    headers: { authorization: `Basic ${btoa("fake-x-client:fake-x-secret")}` },
    form: { grant_type: "refresh_token", refresh_token: refreshToken },
  })

  expect(answer.ok()).toBe(true)

  return { refreshToken, ...(await json(answer, Schema.Struct({ access_token: Schema.String }))) }
}

/** A text of exactly 280 weighted characters by X's own count, with emoji, CJK, flags, keycaps, a URL and a bare domain. */
const at280 = (tag: string) => {
  const base = `${tag} ä¸–ç•Œ ðŸ‘‹ðŸ½ ðŸ‡¯ðŸ‡µ 1ï¸âƒ£ cafÃ© Â© https://example.com/a?b=1 and example.app, then `

  return base + "x".repeat(280 - twitterText.parseTweet(base).weightedLength)
}

test("an X account connects with PKCE; a denied, replayed or permission-less consent does not", async ({ page, request }) => {
  const consent = await startUrl(request, "x")
  expect(consent.pathname).toBe("/x/i/oauth2/authorize")
  expect(consent.searchParams.get("client_id")).toBe("fake-x-client")
  expect(consent.searchParams.get("response_type")).toBe("code")
  expect(consent.searchParams.get("scope")).toBe(SCOPES)
  expect(consent.searchParams.get("code_challenge_method")).toBe("S256")
  expect(consent.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(consent.searchParams.get("redirect_uri")).toMatch(/\/v1\/channels\/oauth\/x\/callback$/)
  expect((await json(await request.get("/v1/health"), Health)).networks.x).toBe(true)

  const handle = unique("x-ui")
  await page.goto("/channels")
  await chooseNetwork(page, "X")
  await page.getByLabel("X handle").fill(handle)
  await page.getByRole("button", { name: "Approve" }).click()
  // The display name only repeats the handle, so the account shows the handle alone.
  await expect(page.getByTestId("channel").filter({ hasText: `@${handle}` })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("x-connected.png"), fullPage: true })
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels).toContainEqual(expect.objectContaining({ network: "x", handle: `@${handle}`, displayName: `Fake ${handle}`, avatarUrl: expect.stringContaining(handle) }))
  const state = JSON.stringify(await page.context().storageState())
  expect(state).not.toContain("xat-")
  expect(state).not.toContain("xrt-")
  // PostJr's code exchange carried Basic auth, the exact redirect URI and the verifier of its challenge, or the fake would have refused it.
  expect(receipts(handle).filter((r) => r.grant === "authorization_code").map((r) => r.status)).toEqual([200])

  await chooseNetwork(page, "X")
  await page.getByLabel("X handle").fill(unique("x-denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await expect(page.getByRole("alert")).toHaveText("X did not grant access.")

  // Without media.write and offline.access, PostJr could neither upload nor stay connected.
  const narrow = unique("x-scope")
  await fakeFor(request, narrow, { scopes: "tweet.read tweet.write users.read" })
  expect((await consentAs(request, "x", narrow)).get("error")).toContain("needs permission to post, upload media and stay connected")
  expect((await json(await request.get("/v1/channels"), Schema.Array(Channel))).map((c) => c.handle)).not.toContain(`@${narrow}`)

  // A consent answer can be used once.
  const callback = await approvedCallback(request, unique("x-replay"))
  expect((await request.get(callback, { maxRedirects: 0 })).headers().location).toContain("connected=")
  expect((await request.get(callback, { maxRedirects: 0 })).headers().location).toContain("error=")

  // The fake refuses a code without the matching verifier or the client's Basic auth, so the exchange above proves both.
  const code = new URL(await approvedCallback(request, unique("x-verifier")), "http://x").searchParams.get("code")!

  const wrong = await request.post(`${FAKE()}/x/2/oauth2/token`, {
    headers: { authorization: `Basic ${btoa("fake-x-client:fake-x-secret")}` },
    form: { grant_type: "authorization_code", code, redirect_uri: consent.searchParams.get("redirect_uri")!, code_verifier: "not-the-verifier" },
  })

  expect(wrong.status()).toBe(400)
  expect((await request.post(`${FAKE()}/x/2/oauth2/token`, { form: { grant_type: "authorization_code", code } })).status()).toBe(401)
})

test("the composer counts as X does and never shows a cost; the rules refuse what X would", async ({ page, request }) => {
  const handle = unique("x-count")
  const channelId = await connectVia(request, "x", handle)
  const exact = at280(handle)
  const draft = await createPost(request, exact)
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  await expect(page.getByTestId("counter")).toHaveText("0 left")
  await expect(page.getByText(/Â¢|cost/i)).toHaveCount(0)
  const body = page.getByLabel("Text", { exact: true })
  await body.fill(`${exact}x`)
  await expect(page.getByTestId("counter")).toHaveText("1 over")
  await expect(page.getByTestId("issues").getByText("X allows 280 characters; this has 281.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Post now", exact: true })).toBeDisabled()
  await page.screenshot({ path: test.info().outputPath("x-counter-over.png"), fullPage: true })
  const plain = "Kana ã‹ãª and an emoji ðŸŽ‰, no link"
  await body.fill(plain)
  await expect(page.getByTestId("counter")).toHaveText(`${280 - twitterText.parseTweet(plain).weightedLength} left`)
  await body.fill("$AAPL beats $GOOG")
  await expect(page.getByTestId("issues").getByText("X allows one $cashtag in a post made through its API.")).toBeVisible()

  // X's own count (twitter-text in the fake) accepts the 280-character text PostJr let through.
  await untilState(request, await publishNow(request, channelId, exact), ["published"])
  expect((await xPosts(request, handle)).map((p) => p.text)).toEqual([exact])

  const refused = async (text: string, media: Array<{ assetId: string; alt: string }> = []) => {
    const created = await createPost(request, text, media)
    const response = await request.post(`/v1/posts/${created.id}/schedule`, { data: { channelIds: [channelId] } })
    expect(response.status()).toBe(422)

    return JSON.stringify(await response.json())
  }

  expect(await refused(`${exact}x`)).toContain("X allows 280 characters; this has 281.")
  expect(await refused("$AAPL beats $GOOG")).toContain("one $cashtag")
  const five = await Promise.all(Array.from({ length: 5 }, () => uploadMedia(request, fixture("square.jpg"), "image/jpeg")))
  expect(await refused("Five", five.map((assetId) => ({ assetId, alt: "A square" })))).toContain("X allows 4 images.")
  expect(await refused("A GIF", [{ assetId: await uploadMedia(request, fixture("location.gif"), "image/gif"), alt: "Animated" }])).toContain("X takes JPEG or PNG or WEBP images.")
  const video = await uploadMedia(request, CLIP, "video/mp4")
  expect(await refused("Mixed", [{ assetId: video, alt: "A test pattern" }, { assetId: five[0]!, alt: "A square" }])).toContain("X takes one video on its own, without other media.")
})

test("four images publish once, in order, with their alt text and without location", async ({ request }) => {
  const handle = unique("x-img")
  const channelId = await connectVia(request, "x", handle)
  const files: Array<[string, string]> = [["location.jpg", "image/jpeg"], ["location.png", "image/png"], ["location.webp", "image/webp"], ["square.jpg", "image/jpeg"]]
  const ids = await Promise.all(files.map(([name, mime]) => uploadMedia(request, fixture(name), mime)))
  const alts = ["First, with GPS", "Second, with GPS", "Third, with GPS", "Fourth"]
  const id = await publishNow(request, channelId, `Four pictures ${handle}`, ids.map((assetId, i) => ({ assetId, alt: alts[i]! })))
  const done = await untilState(request, id, ["published", "failed"])
  expect(done.state, done.errorMessage ?? "").toBe("published")
  expect(done.externalUrl).toMatch(new RegExp(`^https://x\\.com/${handle}/status/\\d{19}$`))
  expect(done.attempts.map((a) => a.outcome)).toEqual(["published"])

  const [post] = await xPosts(request, handle)
  expect(post!.media.map((m) => m.alt)).toEqual(alts)
  expect(post!.media.every((m) => m.kind === "image" && !m.hasLocation)).toBe(true)
  const stored = await Promise.all(ids.map(async (assetId, i) => sha256(stripImageLocation(new Uint8Array(await (await request.get(`/v1/media/${assetId}/file`)).body()), files[i]![1]))))
  expect(post!.media.map((m) => m.sha256)).toEqual(stored)
  expect(post!.xText).toMatch(new RegExp(`^Four pictures ${handle} https://t\\.co/\\w+$`))
  expect(postCalls(handle)).toEqual([201])
  await attachReceipts(handle)
})

test("a video goes up in segments, intact, and posts once processed; lost append and finalize answers do not break it", async ({ request }) => {
  const handle = unique("x-video")
  const channelId = await connectVia(request, "x", handle)
  const video = await uploadMedia(request, CLIP, "video/mp4")
  const segments = () => receipts(handle).filter((r) => r.path === "/x/media/append").map((r) => [r.segment, r.bytes])
  const finalizes = () => receipts(handle).filter((r) => r.path === "/x/media/finalize").length

  await fakeFor(request, handle, { processMs: 2000 })
  await untilState(request, await publishNow(request, channelId, `Video ${handle}`, [{ assetId: video, alt: "A test pattern" }]), ["published"], 60_000)
  expect(segments()).toEqual([[0, 100_000], [1, 100_000], [2, 100_000], [3, 38_802]])
  expect(receipts(handle).some((r) => r.path === "/x/media/status")).toBe(true)

  // The second segment's answer is lost after X stored it: PostJr sends that segment again, and X's copy replaces it.
  await fakeFor(request, handle, { xUpload: "lose-append-answer" })
  const before = segments().length
  await untilState(request, await publishNow(request, channelId, `Lost append ${handle}`, [{ assetId: video, alt: "A test pattern" }]), ["published"], 60_000)
  expect(segments().slice(before)).toEqual([[0, 100_000], [1, 100_000], [1, 100_000], [2, 100_000], [3, 38_802]])

  // The finalize answer is lost after X finalized: STATUS says it is ready, and finalize is not sent again.
  await fakeFor(request, handle, { xUpload: "lose-finalize-answer" })
  const finalized = finalizes()
  await untilState(request, await publishNow(request, channelId, `Lost finalize ${handle}`, [{ assetId: video, alt: "A test pattern" }]), ["published"], 60_000)
  expect(finalizes()).toBe(finalized + 1)

  const posts = await xPosts(request, handle)
  expect(posts.map((p) => [p.text, p.media.length, p.media[0]!.kind, p.media[0]!.sha256])).toEqual([
    [`Video ${handle}`, 1, "video", sha256(CLIP)],
    [`Lost append ${handle}`, 1, "video", sha256(CLIP)],
    [`Lost finalize ${handle}`, 1, "video", sha256(CLIP)],
  ])
  expect(posts[0]!.media[0]!.alt).toBe("A test pattern")
  expect(postCalls(handle)).toEqual([201, 201, 201])

  // Processing that fails is final: nothing is posted and nothing retried.
  await fakeFor(request, handle, { processMs: 1000, processResult: "error" })
  const failed = await untilState(request, await publishNow(request, channelId, `Bad video ${handle}`, [{ assetId: video, alt: "A test pattern" }]), ["failed"], 60_000)
  expect(failed.errorCode).toBe("processing_failed")
  expect(failed.attemptCount).toBe(1)
  expect(postCalls(handle)).toEqual([201, 201, 201])
})

/** Runs `body` against a worker of its own on the fake network, with `env` on top, so a test can set the waits it is about. */
const withWorker = async (playwright: Playwright, env: Record<string, string>, body: (api: APIRequestContext) => Promise<void>) => {
  const inst = instance("x-lost", 0)
  let worker: ChildProcess | undefined
  const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })

  try {
    worker = await inst.start({ stage: `e2e-x-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), ...env } })
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    await body(api)
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
  }
}

test("lost post answers settle without posting twice", async ({ playwright, request }) => {
  test.setTimeout(180_000)
  // A short fake timeout keeps the lost-answer orderings (a lag past the timeout, a look after the wait) without 6-second waits.
  await withWorker(playwright, { FAKE_PROVIDER_TIMEOUT_MS: "1000" }, async (api) => {
    const handle = unique("x-lost")
    const channelId = await connectVia(api, "x", handle)

    // The answer is lost after X posted: the account's recent posts show it.
    await fakeFor(request, handle, { publish: "timeout-after" })
    const lost = await untilState(api, await publishNow(api, channelId, `Lost answer ${handle}`), ["published"], 60_000)
    expect(lost.attempts.map((a) => a.outcome)).toEqual(["reconciled"])
    expect(lost.externalUrl).toMatch(/\/status\/\d{19}$/)

    // The post shows in the timeline only after PostJr's request gave up (1 s): the wait before looking finds it anyway.
    await fakeFor(request, handle, { publish: "timeout-after", lagMs: 1500 })
    const lagged = await untilState(api, await publishNow(api, channelId, `Lagging timeline ${handle}`), ["published"], 60_000)
    expect(lagged.attemptCount).toBe(1)

    // The request never arrived: nothing is posted, and one fresh attempt follows.
    await fakeFor(request, handle, { publish: "timeout-before" })
    const never = await untilRetried(api, await publishNow(api, channelId, `Never arrived ${handle}`))
    await fakeFor(request, handle, {})
    await tick(api, never.dueAt + 1000)
    await untilState(api, never.id, ["published"])

    // X posted, but its timeline had not caught up when PostJr looked, so PostJr tried again. X refuses the
    // repeat as duplicate content, and the earlier post is found by its text instead of being posted twice.
    await fakeFor(request, handle, { publish: "timeout-after", lagMs: 120_000 })
    const hidden = await untilRetried(api, await publishNow(api, channelId, `Duplicate & <check> ${handle} https://example.com/dup`))
    await fakeFor(request, handle, {})
    await tick(api, hidden.dueAt + 1000)
    const duplicate = await untilState(api, hidden.id, ["published"])
    expect(duplicate.attempts.map((a) => a.outcome)).toEqual(["ambiguous", "reconciled"])

    // While the timeline is down, a lost answer waits for review and is never retried.
    await fakeFor(request, handle, { publish: "timeout-after", readback: "down" })
    const outage = await untilState(api, await publishNow(api, channelId, `Timeline down ${handle}`), ["unconfirmed"], 60_000)
    const deadline = await armedAlarm(api)
    expect(deadline).not.toBeNull()
    await fireAlarm(api, deadline! - 1000)
    expect((await publication(api, outage.id)).state).toBe("unconfirmed")
    await fireAlarm(api, deadline!)
    await expect.poll(async () => (await publication(api, outage.id)).errorMessage ?? "").toContain("Needs review")
    expect((await publication(api, outage.id)).attemptCount).toBe(1)

    expect((await xPosts(request, handle)).map((p) => p.text)).toEqual([
      `Lost answer ${handle}`, `Lagging timeline ${handle}`, `Never arrived ${handle}`, `Duplicate & <check> ${handle} https://example.com/dup`, `Timeline down ${handle}`,
    ])
    expect(postCalls(handle)).toEqual([201, 201, 0, 201, 201, 403, 201])
    await attachReceipts(handle)
  })
})

test("X's refusals: a rate limit waits for its reset, spent credits fail with the reason, a revoked token asks to reconnect", async ({ request }) => {
  const handle = unique("x-refuse")
  const channelId = await connectVia(request, "x", handle)

  await fakeFor(request, handle, { publish: "rate-limit", retryInMs: 10 * 60_000 })
  const limited = await untilRetried(request, await publishNow(request, channelId, `Rate limited ${handle}`))
  expect(limited.dueAt).toBeGreaterThan(Date.now() + 9 * 60_000)

  await fakeFor(request, handle, { credits: "depleted" })
  const broke = await untilState(request, await publishNow(request, channelId, `No credits ${handle}`), ["failed"])
  expect(broke.errorCode).toBe("credits_depleted")
  expect(broke.errorMessage).toBe("X API credits ran out. Add credits at console.x.com, then retry.")
  expect(broke.attemptCount).toBe(1)

  await fakeFor(request, handle, { publish: "reject" })
  const rejected = await untilState(request, await publishNow(request, channelId, `Rejected ${handle}`), ["failed"])
  expect(rejected.errorMessage).toBe("The fake X rejected this post.")

  // X answers 401: PostJr refreshes once, tries again, and then asks to reconnect.
  await fakeFor(request, handle, { publish: "unauthorized" })
  const refreshes = () => receipts(handle).filter((r) => r.grant === "refresh_token").length
  const before = refreshes()
  const revoked = await untilState(request, await publishNow(request, channelId, `Revoked ${handle}`), ["failed"])
  expect(revoked.errorCode).toBe("unauthorized")
  expect(refreshes()).toBe(before + 1)
  expect(await channelStatus(request, channelId)).toBe("needs_reconnect")
  expect(await xPosts(request, handle)).toHaveLength(0)
})

test("a 2-hour token is refreshed before use and each rotated refresh token is saved; a used one asks to reconnect", async ({ request }) => {
  const handle = unique("x-tokens")
  // Tokens that expire within PostJr's refresh margin are refreshed before each use.
  await fakeFor(request, handle, { tokenTtlS: 60 })
  const channelId = await connectVia(request, "x", handle)
  const refreshes = () => receipts(handle).filter((r) => r.grant === "refresh_token")
  await untilState(request, await publishNow(request, channelId, `Fresh token ${handle}`), ["published"])
  const before = refreshes().length
  expect(before).toBeGreaterThan(0)
  await maintain(request, Date.now())
  await expect.poll(() => refreshes().length).toBeGreaterThan(before)
  // Each refresh sent the refresh token the one before it got back.
  const used = refreshes().map((r) => [r.refreshToken, r.status])
  expect(used.every(([, status]) => status === 200)).toBe(true)
  expect(new Set(used.map(([token]) => token)).size).toBe(used.length)

  const { refreshToken } = await stealTokens(request, handle)
  expect(await channelStatus(request, channelId)).toBe("needs_reconnect")
  expect(refreshes().at(-1)).toMatchObject({ refreshToken, status: 400 })
})

test("deleting from X removes the post, and a post already gone counts as deleted", async ({ request }) => {
  const handle = unique("x-del")
  const channelId = await connectVia(request, "x", handle)
  const first = await publishNow(request, channelId, `Delete me ${handle}`)
  await untilState(request, first, ["published"])
  expect((await request.post(`/v1/publications/${first}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, first)).deletion).toBe("deleted")
  expect(await xPosts(request, handle)).toHaveLength(0)

  // Someone deletes the second post on X first; PostJr's delete then gets X's 404.
  const second = await publishNow(request, channelId, `Gone already ${handle}`)
  await untilState(request, second, ["published"])
  const [post] = await xPosts(request, handle)
  const { access_token } = await stealTokens(request, handle)
  expect((await request.delete(`${FAKE()}/x/2/tweets/${post!.id}`, { headers: { authorization: `Bearer ${access_token}` } })).ok()).toBe(true)
  expect((await request.post(`/v1/publications/${second}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, second)).deletion).toBe("deleted")
  expect(receipts(handle).filter((r) => r.path === "/x/tweets/delete").map((r) => r.status)).toEqual([200, 200, 404])
})

test("a lost photo-only post is never mistaken for an earlier photo-only post", async ({ request }) => {
  const handle = unique("x-photos")
  const channelId = await connectVia(request, "x", handle)
  const photo = async () => [{ assetId: await uploadMedia(request, fixture("landscape.png"), "image/png"), alt: "A gradient" }]
  const first = await untilState(request, await publishNow(request, channelId, "", await photo()), ["published"])
  // The second never reaches X. Its text is empty like the first one's, so matching by text would claim the first post.
  await fakeFor(request, handle, { publish: "timeout-before" })
  const second = await untilRetried(request, await publishNow(request, channelId, "", await photo()))
  expect(second.externalUrl).toBeNull()
  await fakeFor(request, handle, {})
  await tick(request, second.dueAt + 1000)
  const posted = await untilState(request, second.id, ["published"])
  expect(posted.externalUrl).not.toBe(first.externalUrl)
  expect(await xPosts(request, handle)).toHaveLength(2)
})

test("text X refuses as a duplicate of an older post waits for review with X's reason, without retries", async ({ request }) => {
  const handle = unique("x-repeat")
  const channelId = await connectVia(request, "x", handle)
  const text = `Weekly reminder ${handle}`
  // Stamped more than a minute old, so it is not one of the repeat's own attempts.
  await fakeFor(request, handle, { backdateMs: 61_000 })
  await untilState(request, await publishNow(request, channelId, text), ["published"])
  await fakeFor(request, handle, {})
  const repeat = await untilState(request, await publishNow(request, channelId, text), ["unconfirmed"], 60_000)
  await expect.poll(async () => (await publication(request, repeat.id)).errorMessage ?? "").toContain("duplicate")
  expect((await publication(request, repeat.id)).attemptCount).toBe(1)
  expect(await xPosts(request, handle)).toHaveLength(1)

  // The repeat's reconciliation must have looked past the first post, or the refusal above proves nothing.
  const first = receipts(handle).find((r) => r.path === "/x/tweets" && r.status === 201)
  const windows = receipts(handle).filter((r) => r.path === "/x/timeline").map((r) => r.startTime)
  expect(windows.length).toBeGreaterThan(0)

  for (const start of windows) expect(start).toBeGreaterThan(first!.createdAt!)
})
