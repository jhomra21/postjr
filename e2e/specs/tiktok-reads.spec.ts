/**
 * Reading TikTok's numbers (views, likes, comments, shares) and the account's followers, through PostJr's real TikTok adapter, the
 * hourly sweep (the cron the deployed Worker runs), the queue, D1 and the fake network's video/query and user/info
 * (e2e/fake/tiktok.ts). Reading is behind TIKTOK_READS: a second instance runs with it on (E2E_TIKTOK_READS=true), the main
 * stack has it off, like a deployment whose TikTok app does not have video.list and user.info.stats yet. Every query the fake took
 * is a receipt (path /tiktok/video/query, the ids asked for). Screenshots go to e2e/results/tiktok-reads/.
 *
 * Failure modes guarded against:
 * - the switch is off and the consent still asks for video.list or user.info.stats (TikTok then refuses every connect), TikTok is
 *   asked for numbers, "Refresh numbers" says anything but "PostJr does not read TikTok numbers yet", or the Analytics note stops naming TikTok
 * - the switch is on and the consent does not ask for both scopes, or the note still says TikTok gives no numbers
 * - a copy is read by its publish_id instead of its public video id, so TikTok answers nothing and the copy loses its schedule
 * - a draft in the inbox, a private post, or a copy with no public video is asked about, or one such copy spoils the request of the others
 * - more than 20 ids go in one request (TikTok refuses it), a copy is read twice in a sweep, or copies beyond 20 are never read
 * - numbers are stored wrong: a count TikTok did not say is stored as 0, comments and shares land under the wrong metric
 * - an account connected before the switch (no read scopes) is asked for numbers or followers, is not told to reconnect, or stays
 *   unread after it reconnects
 * - scope_not_authorized changes the publication (state, error, attempts), marks the whole account as needing reconnecting so it can
 *   no longer post, or leaves PostJr asking at every sweep
 * - the follower count is not stored, is stored for an account with no permission, or never shows on Accounts and Analytics
 * - the reconnect sentence is drawn when the switch is off, for a healthy reading account, or in the wrong words
 */
import { Schema } from "effect"
import type { ChildProcess } from "node:child_process"
import { mkdirSync, readFileSync } from "node:fs"
import { Analytics, Channel, Health, Post } from "../../packages/domain/src/api.ts"
import { ANALYTICS_CRON } from "../../packages/domain/src/publication.ts"
import type { TikTokSettings } from "../../packages/domain/src/networks.ts"
import { CLIP_MP4, uploadVideo } from "../fixtures.ts"
import { type Instance, instance } from "../instance.ts"
import { connectVia, startUrl } from "../oauth.ts"
import { expect, FAKE, fakeFor, fakePostsOf, freshUser, json, jsonLine, MINUTE, parallelIndex, pause, publication, readArrived, Receipt, receiptsFile, releaseRead, test, tick, unique, untilState, type APIRequestContext } from "../support.ts"

const HOUR = 60 * MINUTE
const SHOTS = "results/tiktok-reads"

const BASE_SCOPES = "user.info.basic,video.publish,video.upload"
const READ_SCOPES = `${BASE_SCOPES},video.list,user.info.stats`

/** A public account whose app is audited, so a post can be public and gets a video id; the daily cap is out of the way for the 25-copy test. */
const PUBLIC = { account: "public", audited: true, dailyCap: 100 } as const

// The file holds every earlier spec of this worker, whose receipts name other things with these words.
const Seen = Schema.Struct({ ...Receipt.fields, postIds: Schema.optional(Schema.Unknown), fields: Schema.optional(Schema.Unknown) })

const Strings = Schema.Array(Schema.String)

const receipts = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Seen)).filter((r) => r.handle === handle)

/** The video/query requests TikTok took for a handle, in order, with the ids each asked for. */
const queries = (handle: string) => receipts(handle).filter((r) => r.path === "/tiktok/video/query").map((r) => ({ status: r.status, postIds: Schema.decodeUnknownSync(Strings)(r.postIds) }))

/** The user/info requests that asked for a follower count. */
const followerReads = (handle: string) => receipts(handle).filter((r) => r.path === "/tiktok/user/info" && Schema.decodeUnknownSync(Strings)(r.fields).includes("follower_count"))

const TikTokPost = Schema.Struct({ id: Schema.String, handle: Schema.String, text: Schema.String, mode: Schema.Literals(["direct", "inbox"]), postId: Schema.NullOr(Schema.String) })

/** Runs the hourly cron as if the clock read `time`, then waits for the video/query requests it queued; none expected waits a moment and checks that none came. */
const sweep = async (request: APIRequestContext, handle: string, time: number, expected: number) => {
  const before = queries(handle).length
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(ANALYTICS_CRON)}&time=${time}`)).ok()).toBe(true)

  if (expected === 0) await pause(2500)
  else await expect.poll(() => queries(handle).length, { timeout: 30_000 }).toBe(before + expected)
  await pause(expected === 0 ? 0 : 500)
  expect(queries(handle)).toHaveLength(before + expected)

  return queries(handle).slice(before)
}

const give = async (request: APIRequestContext, id: string, counts: Record<string, number>) =>
  expect((await request.post(`${FAKE()}/__metrics`, { data: { id, ...counts } })).ok()).toBe(true)

/** The first read is an hour after the post went out. */
const readTime = () => Date.now() + HOUR + MINUTE

/** The copy's public video id, which the fake network gave it when it went public. */
const videoIdOf = async (request: APIRequestContext, handle: string, text: string) => (await fakePostsOf(request, handle, TikTokPost)).find((p) => p.text === text)?.postId ?? null

const channelOf = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.id === id)!

const PUBLIC_VIDEO: TikTokSettings = { privacy: "PUBLIC_TO_EVERYONE" }

test.describe.serial("with TIKTOK_READS on", () => {
  test.setTimeout(300_000)
  let inst: Instance
  let worker: ChildProcess | undefined
  let api: APIRequestContext
  let page: Awaited<ReturnType<typeof freshUser>>["page"]
  let close: () => Promise<void>
  let asset: string

  /** Connects a TikTok account on this instance with the scopes its consent grants. */
  const connect = async (label: string, scopes: string) => {
    const handle = unique(label)
    await fakeFor(api, handle, { scopes, ...PUBLIC })

    return { handle, channelId: await connectVia(api, "tiktok", handle) }
  }

  /** Posts the clip now and answers the publication id once it is published. */
  const publish = async (channelId: string, text: string, tiktok: TikTokSettings = PUBLIC_VIDEO) => {
    const response = await api.post("/v1/posts", { data: { body: text, media: [{ assetId: asset, alt: "A test pattern" }], variants: [{ channelId, body: null, tiktok }], schedule: { channelIds: [channelId] } } })
    expect(response.ok(), await response.text()).toBe(true)

    return (await json(response, Post)).publications[0]!.id
  }

  test.beforeAll(async ({ browser }) => {
    inst = instance("ttreads", 8)
    worker = await inst.start({ stage: `e2e-ttreads-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), E2E_TIKTOK_READS: "true", E2E_TIKTOK_AUDITED: "true" } })
    const user = await freshUser(browser, inst.base)
    api = user.request
    page = user.page
    close = () => user.context.close()
    asset = (await uploadVideo(api, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })).id
    mkdirSync(SHOTS, { recursive: true })
  })

  test.afterAll(async () => {
    await close?.()

    if (worker) await inst.stop(worker)
  })

  test("the consent asks for both read scopes, and a public video's numbers and the account's followers are read, stored and shown", async () => {
    expect((await json(await api.get("/v1/health"), Health)).tiktokReads).toBe(true)
    expect((await startUrl(api, "tiktok")).searchParams.get("scope")).toBe(READ_SCOPES)

    const { handle, channelId } = await connect("tt-read", READ_SCOPES)
    expect((await channelOf(api, channelId)).readsNumbers).toBe(true)
    const text = `Numbers ${handle}`
    const id = await publish(channelId, text)
    await untilState(api, id, ["published"], 30_000)
    const videoId = (await videoIdOf(api, handle, text))!
    expect(videoId).toMatch(/^\d{19}$/)

    // The copy's link carries the public video id, and nothing has been read yet.
    expect((await publication(api, id)).externalUrl).toBe(`https://www.tiktok.com/@${handle}/video/${videoId}`)
    expect((await publication(api, id)).metrics).toBeNull()
    await sweep(api, handle, Date.now() + 30 * MINUTE, 0)

    // The read asks by the public video id, never by the publish id, and stores every number TikTok reports; quotes and saves are not TikTok's.
    await give(api, videoId, { views: 1200, likes: 48, replies: 6, reposts: 3 })
    const [read] = await sweep(api, handle, readTime(), 1)
    expect(read!.postIds).toEqual([videoId])
    expect(read!.status).toBe(200)
    expect((await publication(api, id)).metrics).toMatchObject({ views: 1200, likes: 48, replies: 6, reposts: 3, quotes: null, saves: null })
    expect((await publication(api, id)).state).toBe("published")

    // Followers come with the account's check: one row a day.
    expect(followerReads(handle)).toHaveLength(0)
    expect((await api.post(`${FAKE()}/__followers`, { data: { handle, followers: 120 } })).ok()).toBe(true)
    expect((await api.post(`/v1/channels/${channelId}/check`)).ok()).toBe(true)
    expect(followerReads(handle)).toHaveLength(1)
    const analytics = await json(await api.get("/v1/analytics"), Analytics)
    expect(analytics.followers.find((f) => f.channelId === channelId)!.points.map((p) => p.followers)).toEqual([120])
    expect(analytics.accounts.find((a) => a.channelId === channelId)).toMatchObject({ posts: 1, read: 1, views: 1200, likes: 48, replies: 6, reposts: 3 })

    // Shown: Analytics names TikTok among the networks it reads, and gives the account's numbers and followers; Accounts gives the followers.
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto("/analytics")
    await expect(page.getByTestId("analytics-note")).not.toContainText("TikTok")
    const account = page.getByTestId("analytics-account").filter({ hasText: handle })
    await expect(account.getByTestId("numbers")).toContainText("1.2K views")
    await expect(account.getByTestId("numbers")).toContainText("48 likes")
    await expect(account.getByTestId("numbers")).toContainText("6 replies")
    await expect(account.getByTestId("numbers")).toContainText("3 reposts")
    await expect(account.getByTestId("analytics-followers")).toContainText("120 followers")
    await expect(account.getByTestId("analytics-reconnect")).toHaveCount(0)
    await expect(page.getByTestId("top-post").first().getByTestId("numbers")).toContainText("48 likes")
    await page.screenshot({ path: `${SHOTS}/analytics-1440.png`, fullPage: true })

    await page.goto("/accounts")
    const row = page.getByTestId("channel").filter({ hasText: handle })
    await expect(row.getByTestId("account-followers")).toContainText("120 followers")
    await expect(row.getByTestId("account-reads")).toHaveCount(0)
    await row.screenshot({ path: `${SHOTS}/accounts-row.png` })
    await page.screenshot({ path: `${SHOTS}/accounts-1440.png`, fullPage: true })
  })

  test("more than 20 copies are read 20 to a request, each once, and each gets its own numbers", async () => {
    const { handle, channelId } = await connect("tt-many", READ_SCOPES)
    const texts = Array.from({ length: 25 }, (_, n) => `Many ${n + 1} ${handle}`)
    const ids = await Promise.all(texts.map((text) => publish(channelId, text)))
    await Promise.all(ids.map((id) => untilState(api, id, ["published"], 120_000)))
    const videoIds = await Promise.all(texts.map(async (text) => (await videoIdOf(api, handle, text))!))
    expect(new Set(videoIds).size).toBe(25)
    await Promise.all(videoIds.map((videoId, n) => give(api, videoId, { views: 100 + n, likes: n + 1, replies: 1, reposts: 2 })))

    const requests = await sweep(api, handle, readTime(), 2)

    // 20 and 5, every copy exactly once.
    expect(requests.map((r) => r.postIds.length).sort((a, b) => a - b)).toEqual([5, 20])
    expect(requests.flatMap((r) => r.postIds).sort()).toEqual([...videoIds].sort())

    for (const [n, id] of ids.entries()) expect((await publication(api, id)).metrics).toMatchObject({ views: 100 + n, likes: n + 1, replies: 1, reposts: 2 })

    // Nothing is due again until the next step (6 hours).
    await sweep(api, handle, readTime() + HOUR, 0)
  })

  test("a draft in the inbox and a private post have no public video and are never asked about, and do not spoil the others", async () => {
    const { handle, channelId } = await connect("tt-nopublic", READ_SCOPES)
    const open = `Public ${handle}`
    const publicId = await publish(channelId, open)
    const draftId = await publish(channelId, `Draft ${handle}`, { mode: "inbox" })
    const privateId = await publish(channelId, `Private ${handle}`, { privacy: "SELF_ONLY" })
    await Promise.all([publicId, draftId, privateId].map((id) => untilState(api, id, ["published"], 30_000)))
    const videoId = (await videoIdOf(api, handle, open))!
    expect(await videoIdOf(api, handle, `Private ${handle}`)).toBeNull()

    // Their links are the profile's, with no video id; only the public copy is named in the request.
    expect((await publication(api, draftId)).externalUrl).toBe(`https://www.tiktok.com/@${handle}`)
    expect((await publication(api, privateId)).externalUrl).toBe(`https://www.tiktok.com/@${handle}`)
    await give(api, videoId, { views: 10, likes: 2 })
    const [read] = await sweep(api, handle, readTime(), 1)
    expect(read!.postIds).toEqual([videoId])
    expect((await publication(api, publicId)).metrics).toMatchObject({ views: 10, likes: 2 })
    expect((await publication(api, draftId)).metrics).toBeNull()
    expect((await publication(api, privateId)).metrics).toBeNull()

    // Their reads ended: a refresh asks nothing of TikTok.
    const refused = await api.post(`/v1/publications/${draftId}/metrics/refresh`)
    expect(refused.status()).toBe(422)
    expect((await refused.json()).message).toContain("no public video")
    expect(queries(handle)).toHaveLength(1)
  })

  test("an account connected before the scopes was asked for is not read, says to reconnect, and is read once it reconnects", async () => {
    // A consent that grants posting and uploading only: what every TikTok account connected before the switch holds.
    const { handle, channelId } = await connect("tt-old", BASE_SCOPES)
    expect((await channelOf(api, channelId)).readsNumbers).toBe(false)
    const text = `Old ${handle}`
    const id = await publish(channelId, text)
    await untilState(api, id, ["published"], 30_000)
    const videoId = (await videoIdOf(api, handle, text))!
    await give(api, videoId, { views: 77, likes: 7 })

    // Neither a sweep, nor a check, nor a refresh asks TikTok for anything it would refuse.
    await sweep(api, handle, readTime(), 0)
    expect((await api.post(`/v1/channels/${channelId}/check`)).ok()).toBe(true)
    expect(followerReads(handle)).toHaveLength(0)
    const refused = await api.post(`/v1/publications/${id}/metrics/refresh`)
    expect(refused.status()).toBe(422)
    expect((await refused.json()).message).toBe("Reconnect TikTok to let PostJr read its numbers.")
    expect(queries(handle)).toHaveLength(0)
    expect((await channelOf(api, channelId)).status).toBe("active")

    // Accounts and Analytics say so, in the same words.
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto("/accounts")
    const row = page.getByTestId("channel").filter({ hasText: handle })
    await expect(row.getByTestId("account-reads")).toHaveText("Reconnect TikTok to let PostJr read its numbers.")
    await row.screenshot({ path: `${SHOTS}/accounts-row-reconnect.png` })
    await page.goto("/analytics")
    const account = page.getByTestId("analytics-account").filter({ hasText: handle })
    await expect(account.getByTestId("analytics-reconnect")).toHaveText("Reconnect TikTok to let PostJr read its numbers.")
    await page.screenshot({ path: `${SHOTS}/analytics-reconnect-1440.png`, fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto("/accounts")
    await expect(page.getByTestId("channel").filter({ hasText: handle }).getByTestId("account-reads")).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/accounts-390.png`, fullPage: true })

    // Reconnecting with the scopes gives the same account its reads back; the post that waited is read.
    await fakeFor(api, handle, { scopes: READ_SCOPES, ...PUBLIC })
    expect(await connectVia(api, "tiktok", handle)).toBe(channelId)
    expect((await channelOf(api, channelId)).readsNumbers).toBe(true)
    const [read] = await sweep(api, handle, readTime(), 1)
    expect(read!.postIds).toEqual([videoId])
    expect((await publication(api, id)).metrics).toMatchObject({ views: 77, likes: 7 })
    await page.goto("/accounts")
    await expect(page.getByTestId("channel").filter({ hasText: handle }).getByTestId("account-reads")).toHaveCount(0)
  })

  test("scope_not_authorized marks the account unreadable, leaves the publication and the account's posting alone, and stops the asking", async () => {
    const { handle, channelId } = await connect("tt-refused", READ_SCOPES)
    const id = await publish(channelId, `Refused ${handle}`)
    const before = await untilState(api, id, ["published"], 30_000)
    // A behavior replaces the handle's whole one, so it names its scopes and account again.
    await fakeFor(api, handle, { scopes: READ_SCOPES, ...PUBLIC, readsRefused: true })

    const [refused] = await sweep(api, handle, readTime(), 1)
    expect(refused!.status).toBe(401)
    await expect.poll(async () => (await channelOf(api, channelId)).readsNumbers, { timeout: 10_000 }).toBe(false)

    // The copy is as it was, and the account is still active: it can still post.
    const after = await publication(api, id)
    expect([after.state, after.errorMessage, after.attempts.length, after.updatedAt, after.metrics]).toEqual([before.state, before.errorMessage, before.attempts.length, before.updatedAt, null])
    expect((await channelOf(api, channelId)).status).toBe("active")
    await untilState(api, await publish(channelId, `Still posts ${handle}`), ["published"], 30_000)

    // No later sweep asks again, even once TikTok would answer; the account says what to do.
    await fakeFor(api, handle, { scopes: READ_SCOPES, ...PUBLIC })
    await sweep(api, handle, readTime() + HOUR, 0)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto("/accounts")
    await expect(page.getByTestId("channel").filter({ hasText: handle }).getByTestId("account-reads")).toHaveText("Reconnect TikTok to let PostJr read its numbers.")
  })

  test("a stale scope refusal cannot undo a reconnect", async () => {
    const { handle, channelId } = await connect("tt-stale", READ_SCOPES)
    const id = await publish(channelId, `Stale ${handle}`)
    await untilState(api, id, ["published"], 30_000)
    const videoId = await videoIdOf(api, handle, `Stale ${handle}`)
    const hold = unique("tt-read")
    await fakeFor(api, handle, { scopes: READ_SCOPES, ...PUBLIC, readsRefused: true, readsHold: hold })

    const firstSweep = api.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(ANALYTICS_CRON)}&time=${readTime()}`)

    try {
      await readArrived(api, hold)
      await fakeFor(api, handle, { scopes: READ_SCOPES, ...PUBLIC })
      expect(await connectVia(api, "tiktok", handle)).toBe(channelId)
      await releaseRead(api, hold)
      expect((await firstSweep).ok()).toBe(true)
      expect((await channelOf(api, channelId)).readsNumbers).toBe(true)
      expect(await sweep(api, handle, readTime() + HOUR, 1)).toHaveLength(1)
      expect((await publication(api, id)).metrics).not.toBeNull()
    } finally {
      await releaseRead(api, hold)
      await fakeFor(api, handle, { scopes: READ_SCOPES, ...PUBLIC })
    }

    expect(videoId).not.toBeNull()
  })
})

test("with TIKTOK_READS off (the main stack) nothing about TikTok changes: no read scopes asked, no reads, and TikTok stays among the networks with no numbers", async ({ request, page }) => {
  expect((await json(await request.get("/v1/health"), Health)).tiktokReads).toBe(false)
  expect((await startUrl(request, "tiktok")).searchParams.get("scope")).toBe(BASE_SCOPES)

  const handle = unique("tt-off")
  await fakeFor(request, handle, { scopes: READ_SCOPES })
  const channelId = await connectVia(request, "tiktok", handle)
  const asset = (await uploadVideo(request, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })).id
  const text = `Off ${handle}`
  const due = Date.now() + HOUR

  // This stack's app is unaudited, so it refuses to schedule a post to a public account; TikTok audits it before the post is due.
  const created = await request.post("/v1/posts", { data: { body: text, media: [{ assetId: asset, alt: "A test pattern" }], variants: [{ channelId, body: null, tiktok: PUBLIC_VIDEO }], schedule: { channelIds: [channelId], dueAt: due } } })

  expect(created.ok(), await created.text()).toBe(true)
  await fakeFor(request, handle, { scopes: READ_SCOPES, ...PUBLIC })
  await tick(request, due + 1000)
  const id = (await json(created, Post)).publications[0]!.id
  await untilState(request, id, ["published"], 30_000)
  await give(request, (await videoIdOf(request, handle, text))!, { views: 5, likes: 1 })

  // The sweep ends its reads without asking TikTok; the check reads no followers; a refresh says what it says today.
  await sweep(request, handle, readTime(), 0)
  expect((await request.post(`/v1/channels/${channelId}/check`)).ok()).toBe(true)
  expect(followerReads(handle)).toHaveLength(0)
  const refused = await request.post(`/v1/publications/${id}/metrics/refresh`)
  expect(refused.status()).toBe(422)
  expect((await refused.json()).message).toBe("PostJr does not read TikTok numbers yet.")
  expect((await publication(request, id)).metrics).toBeNull()
  expect(queries(handle)).toHaveLength(0)

  await page.goto("/analytics")
  await expect(page.getByTestId("analytics-note")).toContainText("TikTok")
  await page.goto("/accounts")
  await expect(page.getByTestId("channel").filter({ hasText: handle }).getByTestId("account-reads")).toHaveCount(0)
})
