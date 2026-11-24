/**
 * Post analytics: PostJr reads each published post's numbers on a fixed schedule, stores them, and answers from what it
 * stored. Through PostJr's real Bluesky and X adapters, the hourly sweep (the cron the deployed Worker runs), the queue, D1
 * and the fake network, which counts every read and answers the numbers the test gives a post (POST /__metrics). The test
 * clock (the `time` of the scheduled handler) stands in for the hours and days. Every read the fake network took, per post
 * and with its time, is written to e2e/results/analytics/receipt.json.
 *
 * Failure modes guarded against:
 * - a post is read before its first step, at no step, twice at one step, or again after the last step
 * - posts of one account are read one request each (the network's batch limit is ignored), or one is read twice in a request
 * - X follows the free schedule (1 hour, 6 hours) instead of its own (1, 7 and 30 days), or a read of one network moves another's posts
 * - the first read is not scheduled when the copy publishes, so a post is never read until something else touches it
 * - a failed read changes the copy (state, error, attempts, updatedAt), drops its schedule, stores an empty row or moves it on
 * - a post the network no longer returns is asked for at every sweep for ever, or ends as a failed publication
 * - a disconnected account is still read
 * - a number the network does not report is stored and shown as 0 (views on Bluesky, saves on Bluesky) instead of absent
 * - a reply-trigger read is not stored (the numbers wait for the next sweep), or the store costs a second network call
 * - refresh reads twice inside the hour, reads a post a scheduled read just read, moves the schedule, or is refused after the hour
 * - refresh of a network PostJr does not read answers 200 or a 500 instead of a plain 422
 * - the 429 has no retryAfter, or a retryAfter that is not the time left
 * - analytics sums a post twice (an older read beside the latest), counts a post outside the range, mixes accounts, or
 *   reads the network
 * - a follower count is stored twice for one day, or moves a day when it changes within it
 * - REST, MCP and the CLI answer different numbers for the same request
 */
import { Client as McpClient, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Predicate, Schema } from "effect"
import { execFile } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Analytics, Channel, Post, PostMetrics } from "../../packages/domain/src/api.ts"
import { ANALYTICS_CRON } from "../../packages/domain/src/publication.ts"
import { connectFake, CreatedKey, expect, FAKE, localDb, fakeFor, fakePostsOf, json, MINUTE, pause, publication, receiptsFile, tick, test, unique, untilState, type APIRequestContext } from "../support.ts"
import { connectVia } from "../oauth.ts"

const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const FREE = [HOUR, 6 * HOUR, DAY, 3 * DAY, 7 * DAY, 30 * DAY]
const X = [DAY, 7 * DAY, 30 * DAY]

const Sent = Schema.Struct({ id: Schema.String, handle: Schema.String, text: Schema.String })

const sentBy = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, Sent)

const sql = <S extends Schema.ConstraintDecoder<unknown>>(row: S, statement: string): ReadonlyArray<S["Type"]> =>
  Schema.decodeSync(Schema.Array(row))(localDb().sql<S["Encoded"]>(statement))

const inList = (ids: ReadonlyArray<string>) => ids.map((id) => `'${id}'`).join(",")

const Schedule = Schema.Struct({ id: Schema.String, published_at: Schema.Finite, metrics_due_at: Schema.NullOr(Schema.Finite), metrics_step: Schema.Finite })

/** What D1 holds of each copy's schedule: when it published, when it is read next (null once ended) and at which step. */
const schedules = (ids: ReadonlyArray<string>) => sql(Schedule, `SELECT id, published_at, metrics_due_at, metrics_step FROM publication WHERE id IN (${inList(ids)}) ORDER BY id`)

const Stored = Schema.Struct({
  publication_id: Schema.String, read_at: Schema.Finite,
  views: Schema.NullOr(Schema.Finite), likes: Schema.NullOr(Schema.Finite), replies: Schema.NullOr(Schema.Finite),
  reposts: Schema.NullOr(Schema.Finite), quotes: Schema.NullOr(Schema.Finite), saves: Schema.NullOr(Schema.Finite),
})

const stored = (ids: ReadonlyArray<string>) => sql(Stored, `SELECT * FROM publication_metric WHERE publication_id IN (${inList(ids)}) ORDER BY publication_id, read_at`)

// ---------------------------------------------------------------- the fake network's reads

const Read = Schema.Struct({ path: Schema.String, handle: Schema.String, postIds: Schema.Array(Schema.String), receivedAt: Schema.Finite, status: Schema.Finite })

const BLUESKY_READ = "/xrpc/getPosts"
const X_READ = "/x/tweets/read"

/** Every read request the fake network took for a handle, in order: the ids it asked for, when, and what it answered. */
const reads = (handle: string, path: string) =>
  readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).flatMap((line) => {
    const entry: unknown = JSON.parse(line)

    return Schema.is(Read)(entry) && entry.path === path && entry.handle === handle ? [entry] : []
  })

interface Seen {
  readonly handle: string
  readonly network: "bluesky" | "x"
  readonly clock: number | null
  readonly receivedAt: number
  readonly status: number
  readonly postIds: ReadonlyArray<string>
}

/** The receipt: each read the fake network took, with the test clock of the sweep that made it. */
const seen: Array<Seen> = []
const publications = new Map<string, { readonly publicationId: string; readonly handle: string; readonly network: string }>()

const record = (handle: string, network: Seen["network"], clock: number | null, since: number) =>
  seen.push(...reads(handle, network === "x" ? X_READ : BLUESKY_READ).slice(since).map((r) => ({ handle, network, clock, receivedAt: r.receivedAt, status: r.status, postIds: r.postIds })))

/**
 * Runs the hourly cron as if the clock read `time`, then waits for the reads it queued: `expected` new read requests for the
 * handle. With none expected it waits a moment and checks that none came.
 */
const sweep = async (request: APIRequestContext, handle: string, network: Seen["network"], time: number, expected: number) => {
  const path = network === "x" ? X_READ : BLUESKY_READ
  const before = reads(handle, path).length
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(ANALYTICS_CRON)}&time=${time}`)).ok()).toBe(true)

  if (expected === 0) await pause(1500)
  else await expect.poll(() => reads(handle, path).length, { timeout: 20_000 }).toBe(before + expected)
  await pause(expected === 0 ? 0 : 300)
  expect(reads(handle, path)).toHaveLength(before + expected)
  record(handle, network, time, before)

  return reads(handle, path).slice(before)
}

// One worker runs the file, so the receipt below holds every read the file made.
test.describe.configure({ mode: "serial" })

test.afterAll(() => {
  const dir = fileURLToPath(new URL("../results/analytics/", import.meta.url))
  mkdirSync(dir, { recursive: true })

  const byPost = Object.entries(Object.groupBy(seen.flatMap((s) => s.postIds.map((postId) => ({ ...s, postId }))), (r) => r.postId)).map(([postId, list]) => ({
    postId,
    publicationId: publications.get(postId)?.publicationId ?? null,
    network: list![0]!.network,
    handle: list![0]!.handle,
    reads: list!.map((r) => ({ clock: r.clock, clockIso: r.clock === null ? null : new Date(r.clock).toISOString(), receivedAt: r.receivedAt, status: r.status, requestSize: r.postIds.length })),
  }))

  writeFileSync(`${dir}receipt.json`, JSON.stringify({ cron: ANALYTICS_CRON, posts: byPost }, null, 2))
})

// ---------------------------------------------------------------- setup

const connectBluesky = async (request: APIRequestContext) => {
  const handle = unique("an-bsky")
  const response = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
  expect(response.ok(), await response.text()).toBe(true)

  return { handle, channelId: (await json(response, Channel)).id }
}

const connectX = async (request: APIRequestContext) => {
  const handle = unique("an-x")

  return { handle, channelId: await connectVia(request, "x", handle) }
}

/** Posts `body` now; answers the publication id and the id the network gave the post. */
const publishNow = async (request: APIRequestContext, account: { handle: string; channelId: string }, network: Seen["network"], body: string) => {
  const created = await request.post("/v1/posts", { data: { body } })
  expect(created.ok(), await created.text()).toBe(true)
  const post = await json(created, Post)
  const response = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [account.channelId] } })
  expect(response.ok(), await response.text()).toBe(true)
  const id = (await json(response, Post)).publications.find((p) => p.channelId === account.channelId)!.id
  await untilState(request, id, ["published"])
  const sent = (await sentBy(request, account.handle)).find((p) => p.text.includes(body))!
  publications.set(sent.id, { publicationId: id, handle: account.handle, network })

  return { id, networkId: sent.id }
}

const give = async (request: APIRequestContext, id: string, counts: Record<string, number>) =>
  expect((await request.post(`${FAKE()}/__metrics`, { data: { id, ...counts } })).ok()).toBe(true)

const THREE = { views: 500, likes: 12, replies: 3, reposts: 4, quotes: 1, saves: 2 }

// ---------------------------------------------------------------- the schedule

test("each post is read at every step of the free schedule, an account's posts in one request, and never again after the last", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  const posts = [await publishNow(request, account, "bluesky", `A ${tag}`), await publishNow(request, account, "bluesky", `B ${tag}`), await publishNow(request, account, "bluesky", `C ${tag}`)]
  const ids = posts.map((p) => p.id)
  const wanted = posts.map((p) => p.networkId).sort()

  // The first read is set in the statement that published the copy: an hour on, step 0, and nothing is stored yet.
  const first = schedules(ids)
  expect(first.map((s) => s.metrics_due_at! - s.published_at)).toEqual([HOUR, HOUR, HOUR])
  expect(first.map((s) => s.metrics_step)).toEqual([0, 0, 0])
  expect(stored(ids)).toEqual([])
  expect((await publication(request, ids[0]!)).metrics).toBeNull()
  const base = Math.max(...first.map((s) => s.published_at))

  // Before the first step nothing is read.
  await sweep(request, account.handle, "bluesky", base + HOUR - 2 * MINUTE, 0)
  expect(schedules(ids).map((s) => s.metrics_step)).toEqual([0, 0, 0])

  for (const [step, offset] of FREE.entries()) {
    await Promise.all(posts.map((p) => give(request, p.networkId, { likes: step + 1, replies: 1, reposts: 2 })))
    const time = base + offset + MINUTE
    const [request1] = await sweep(request, account.handle, "bluesky", time, 1)

    // All three posts, once each, in one request.
    expect([...request1!.postIds].sort()).toEqual(wanted)
    // Another sweep at the same time finds nothing due.
    await sweep(request, account.handle, "bluesky", time, 0)

    const now = await publication(request, ids[0]!)
    expect(now.metrics).toMatchObject({ likes: step + 1, replies: 1, reposts: 2, views: null, saves: null })
    expect(now.metrics!.nextReadAt).toBe(FREE[step + 1] === undefined ? null : first[0]!.published_at + FREE[step + 1]!)
    expect(now.state).toBe("published")
  }

  // Six reads each, and the schedule has ended.
  expect(stored(ids)).toHaveLength(18)
  expect(schedules(ids).map((s) => s.metrics_due_at)).toEqual([null, null, null])
  await sweep(request, account.handle, "bluesky", base + 90 * DAY, 0)
  expect(reads(account.handle, BLUESKY_READ)).toHaveLength(6)
})

test("X is read on its own schedule, with every number it reports, and a profile check stores one follower count a day", async ({ request }) => {
  const account = await connectX(request)
  const post = await publishNow(request, account, "x", `X ${unique("t")}`)
  await give(request, post.networkId, THREE)
  const [row] = schedules([post.id])

  // X is not read at the free steps (1 hour, 6 hours), nor at 3 days.
  expect(row!.metrics_due_at! - row!.published_at).toBe(X[0])
  await sweep(request, account.handle, "x", row!.published_at + HOUR + MINUTE, 0)
  await sweep(request, account.handle, "x", row!.published_at + 6 * HOUR + MINUTE, 0)

  for (const [step, offset] of X.entries()) {
    const [only] = await sweep(request, account.handle, "x", row!.published_at + offset + MINUTE, 1)
    expect(only!.postIds).toEqual([post.networkId])
    expect((await publication(request, post.id)).metrics).toMatchObject(THREE)

    // The gap between steps: a sweep in it reads nothing.
    if (step < 2) await sweep(request, account.handle, "x", row!.published_at + offset + 2 * DAY, 0)
  }

  expect(schedules([post.id])[0]!.metrics_due_at).toBeNull()
  expect(stored([post.id])).toHaveLength(3)

  // Followers come with the profile call a channel check already makes: one row per day, the later count wins.
  const followers = (channelId: string) => sql(Schema.Struct({ day: Schema.String, followers: Schema.Finite }), `SELECT day, followers FROM channel_daily WHERE channel_id = '${channelId}'`)
  expect((await request.post(`${FAKE()}/__followers`, { data: { handle: account.handle, followers: 120 } })).ok()).toBe(true)
  expect((await request.post(`/v1/channels/${account.channelId}/check`)).ok()).toBe(true)
  expect(followers(account.channelId)).toEqual([{ day: new Date().toISOString().slice(0, 10), followers: 120 }])
  expect((await request.post(`${FAKE()}/__followers`, { data: { handle: account.handle, followers: 130 } })).ok()).toBe(true)
  expect((await request.post(`/v1/channels/${account.channelId}/check`)).ok()).toBe(true)
  expect(followers(account.channelId)).toHaveLength(1)
  expect(followers(account.channelId)[0]!.followers).toBe(130)
})

test("a failed read leaves the copy as it was and the next sweep reads it again", async ({ request }) => {
  const account = await connectX(request)
  const post = await publishNow(request, account, "x", `Fail ${unique("t")}`)
  await give(request, post.networkId, { likes: 5 })
  const before = await publication(request, post.id)
  const [row] = schedules([post.id])
  const time = row!.published_at + DAY + MINUTE

  await fakeFor(request, account.handle, { readback: "down" })
  const [failed] = await sweep(request, account.handle, "x", time, 1)
  expect(failed!.status).toBe(503)

  const after = await publication(request, post.id)
  expect([after.state, after.errorMessage, after.attempts.length, after.updatedAt, after.metrics]).toEqual([before.state, before.errorMessage, before.attempts.length, before.updatedAt, null])
  expect(schedules([post.id])).toEqual([row])
  expect(stored([post.id])).toEqual([])

  await fakeFor(request, account.handle, { readback: "ok" })
  const [again] = await sweep(request, account.handle, "x", time, 1)
  expect(again!.status).toBe(200)
  expect((await publication(request, post.id)).metrics).toMatchObject({ likes: 5 })
  expect(schedules([post.id])[0]).toMatchObject({ metrics_step: 1, metrics_due_at: row!.published_at + 7 * DAY })
})

test("a failed read older than seven days ends instead of reaching the network again", async ({ request }) => {
  const account = await connectX(request)
  const post = await publishNow(request, account, "x", `Give up ${unique("t")}`)
  const [row] = schedules([post.id])
  const time = row!.published_at + 9 * DAY

  await fakeFor(request, account.handle, { readback: "down" })
  const [failed] = await sweep(request, account.handle, "x", time, 1)
  expect(failed!.status).toBe(503)
  expect(schedules([post.id])[0]!.metrics_due_at).toBeNull()
  await sweep(request, account.handle, "x", time + HOUR, 0)
})

test("a post the network no longer returns ends its reads and stays published", async ({ request }) => {
  const account = await connectX(request)
  const post = await publishNow(request, account, "x", `Gone ${unique("t")}`)
  const [row] = schedules([post.id])
  expect((await request.post(`${FAKE()}/__vanish`, { data: { id: post.networkId } })).ok()).toBe(true)

  await sweep(request, account.handle, "x", row!.published_at + DAY + MINUTE, 1)
  expect(schedules([post.id])[0]!.metrics_due_at).toBeNull()
  expect(stored([post.id])).toEqual([])
  expect((await publication(request, post.id)).state).toBe("published")

  await sweep(request, account.handle, "x", row!.published_at + 8 * DAY, 0)
})

test("a disconnected account's posts are not read, and their reads end", async ({ request }) => {
  const account = await connectBluesky(request)
  const post = await publishNow(request, account, "bluesky", `Off ${unique("t")}`)
  const [row] = schedules([post.id])

  expect((await request.delete(`/v1/channels/${account.channelId}`)).ok()).toBe(true)
  await sweep(request, account.handle, "bluesky", row!.published_at + HOUR + MINUTE, 0)
  await expect.poll(() => schedules([post.id])[0]?.metrics_due_at, { timeout: 20_000 }).toBeNull()
})

// ---------------------------------------------------------------- the reply trigger

test("a read for a reply trigger is stored as the post's numbers, with no second call to the network", async ({ request }) => {
  const account = await connectBluesky(request)
  const tag = unique("t")
  const created = await request.post("/v1/posts", { data: { body: `Main ${tag}`, thread: [{ body: `Rest ${tag}`, minLikes: 5 }] } })
  const post = await json(created, Post)
  const response = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [account.channelId] } })
  const id = (await json(response, Post)).publications.find((p) => p.channelId === account.channelId)!.id
  await expect.poll(async () => (await publication(request, id)).betweenParts, { timeout: 30_000 }).toBe(true)
  const [main] = await sentBy(request, account.handle)
  await give(request, main!.id, { likes: 2, replies: 1, reposts: 3 })
  expect(reads(account.handle, BLUESKY_READ)).toHaveLength(0)
  expect((await publication(request, id)).metrics).toBeNull()

  await tick(request, Date.now() + 10 * MINUTE)
  await expect.poll(async () => (await publication(request, id)).gateChecks).toBe(1)
  record(account.handle, "bluesky", null, 0)

  // One read for the trigger, and its numbers are the post's latest.
  expect(reads(account.handle, BLUESKY_READ)).toHaveLength(1)
  expect((await publication(request, id)).metrics).toMatchObject({ likes: 2, replies: 1, reposts: 3 })
  expect(stored([id])).toHaveLength(1)
})

// ---------------------------------------------------------------- refresh

test("refresh reads a post now once an hour, counts a scheduled read, and leaves the schedule alone", async ({ request }) => {
  const account = await connectBluesky(request)
  const post = await publishNow(request, account, "bluesky", `Refresh ${unique("t")}`)
  await give(request, post.networkId, { likes: 4, replies: 1 })
  const before = schedules([post.id])

  const first = await request.post(`/v1/publications/${post.id}/metrics/refresh`)
  expect(first.ok(), await first.text()).toBe(true)
  expect(await json(first, PostMetrics)).toMatchObject({ likes: 4, replies: 1, views: null })
  expect(schedules([post.id])).toEqual(before)

  // Inside the hour: refused, with the time left, and the network is not asked.
  const second = await request.post(`/v1/publications/${post.id}/metrics/refresh`)
  expect(second.status()).toBe(429)
  const refused = Schema.decodeUnknownSync(Schema.Struct({ message: Schema.String, retryAfter: Schema.Finite }))(await second.json())
  expect(refused.retryAfter).toBeGreaterThan(3500)
  expect(refused.retryAfter).toBeLessThanOrEqual(3600)
  expect(reads(account.handle, BLUESKY_READ)).toHaveLength(1)

  // An hour later it works again, and the stored history keeps both reads.
  sql(Schema.Unknown, `UPDATE publication_metric SET read_at = read_at - ${HOUR + MINUTE} WHERE publication_id = '${post.id}'`)
  await give(request, post.networkId, { likes: 9 })
  const third = await request.post(`/v1/publications/${post.id}/metrics/refresh`)
  expect(third.ok(), await third.text()).toBe(true)
  expect(await json(third, PostMetrics)).toMatchObject({ likes: 9 })
  expect(stored([post.id])).toHaveLength(2)
  expect(schedules([post.id])).toEqual(before)
  record(account.handle, "bluesky", null, 0)

  // A scheduled read counts as a read of the hour.
  const scheduled = await publishNow(request, account, "bluesky", `Scheduled ${unique("t")}`)
  const [row] = schedules([scheduled.id])
  await sweep(request, account.handle, "bluesky", row!.published_at + HOUR + MINUTE, 1)
  expect((await request.post(`/v1/publications/${scheduled.id}/metrics/refresh`)).status()).toBe(429)
})

test("a manual refresh deletes stored numbers when the network no longer returns the post", async ({ request }) => {
  const account = await connectX(request)
  const post = await publishNow(request, account, "x", `Manual gone ${unique("t")}`)
  await give(request, post.networkId, { likes: 13 })
  expect((await request.post(`/v1/publications/${post.id}/metrics/refresh`)).ok()).toBe(true)
  expect((await publication(request, post.id)).metrics).toMatchObject({ likes: 13 })

  sql(Schema.Unknown, `UPDATE publication_metric SET read_at = read_at - ${HOUR + MINUTE} WHERE publication_id = '${post.id}'`)
  expect((await request.post(`${FAKE()}/__vanish`, { data: { id: post.networkId } })).ok()).toBe(true)
  const refused = await request.post(`/v1/publications/${post.id}/metrics/refresh`)
  expect(refused.status()).toBe(422)
  expect((await publication(request, post.id)).metrics).toBeNull()
  expect(stored([post.id])).toEqual([])

  const analytics = await json(await request.get(`/v1/analytics?from=${Date.now() - DAY}&to=${Date.now() + DAY}&channelIds=${account.channelId}`), Analytics)
  expect(analytics.accounts[0]).toMatchObject({ posts: 1, read: 0, likes: null })
})

test("refresh of a network PostJr does not read answers a plain 422", async ({ request }) => {
  const channel = await connectFake(request, unique("an-fake"))
  const created = await request.post("/v1/posts", { data: { body: `Fake ${unique("t")}` } })
  const post = await json(created, Post)
  const response = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id] } })
  const id = (await json(response, Post)).publications[0]!.id
  await untilState(request, id, ["published"])

  const refused = await request.post(`/v1/publications/${id}/metrics/refresh`)
  expect(refused.status()).toBe(422)
  expect(Schema.decodeUnknownSync(Schema.Struct({ message: Schema.String }))(await refused.json()).message).toContain("does not read")
  expect((await request.post(`/v1/publications/${unique("none")}/metrics/refresh`)).status()).toBe(404)
})

// ---------------------------------------------------------------- analytics, and the same numbers on every surface

const runCli = (args: ReadonlyArray<string>, env: Record<string, string>) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile("bun", [fileURLToPath(new URL("../../apps/cli/src/main.ts", import.meta.url)), ...args], { env: { ...process.env, ...env } }, (error, stdout, stderr) =>
      resolve({ code: error ? (Predicate.isNumber(error.code) ? error.code : 1) : 0, stdout, stderr }),
    )
  })

test("analytics totals, top posts and followers match the stored rows, and REST, MCP and the CLI answer the same numbers", async ({ request, baseURL }) => {
  const bluesky = await connectBluesky(request)
  const x = await connectX(request)
  const tag = unique("t")
  const likes = [5, 9, 7]
  const posts = [await publishNow(request, bluesky, "bluesky", `P1 ${tag}`), await publishNow(request, bluesky, "bluesky", `P2 ${tag}`), await publishNow(request, bluesky, "bluesky", `P3 ${tag}`)]
  const onX = await publishNow(request, x, "x", `PX ${tag}`)
  await Promise.all(posts.map((p, i) => give(request, p.networkId, { likes: likes[i]!, replies: 2, reposts: 1 })))
  await give(request, onX.networkId, { views: 100, likes: 4, saves: 2 })
  expect((await request.post(`${FAKE()}/__followers`, { data: { handle: x.handle, followers: 120 } })).ok()).toBe(true)
  expect((await request.post(`/v1/channels/${x.channelId}/check`)).ok()).toBe(true)

  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("analytics") } }), CreatedKey)
  const env = { JPOST_URL: baseURL!, JPOST_API_KEY: key.key, JPOST_CONFIG: `${test.info().outputDir}/absent-analytics.json` }
  const mcp = new McpClient({ name: "analytics", version: "1" })
  await mcp.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))
  const Tool = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })

  const viaMcp = async (name: string, args: Schema.JsonObject) => {
    const answer = Schema.decodeUnknownSync(Tool)(await mcp.callTool({ name, arguments: args }))
    expect(answer.isError, answer.content[0]?.text).toBeFalsy()

    return JSON.parse(answer.content[0]!.text)
  }

  const viaCli = async (...args: Array<string>) => {
    const { code, stdout, stderr } = await runCli(args, env)
    expect(code, stderr).toBe(0)

    return JSON.parse(stdout)
  }

  // The same refresh on each surface, one post each: the numbers are the same, only the time read differs.
  const withoutTime = (m: typeof PostMetrics.Type) => ({ ...m, readAt: undefined })

  // One after the other: a second refresh of an account being read answers 429 and asks to try again in a few seconds.
  const refreshed = [
    await request.post(`/v1/publications/${posts[0]!.id}/metrics/refresh`).then((r) => json(r, PostMetrics)),
    await viaMcp("refresh_publication_metrics", { id: posts[1]!.id }),
    await viaCli("publications", "refresh-metrics", posts[2]!.id),
  ]

  for (const [i, answer] of refreshed.entries()) expect(withoutTime(answer), `surface ${i}`).toEqual({ readAt: undefined, nextReadAt: schedules([posts[i]!.id])[0]!.metrics_due_at, likes: likes[i], replies: 2, reposts: 1, quotes: 0, views: null, saves: null })

  // The X post is read by the sweep a day on.
  const [row] = schedules([onX.id])
  await sweep(request, x.handle, "x", row!.published_at + DAY + MINUTE, 1)

  const query = { from: Date.now() - DAY, to: Date.now() + DAY, channelIds: `${bluesky.channelId},${x.channelId}` }
  const url = `/v1/analytics?from=${query.from}&to=${query.to}&channelIds=${query.channelIds}`
  const rest = await json(await request.get(url), Analytics)
  const fromMcp = await viaMcp("get_analytics", query)
  const fromCli = await viaCli("analytics", "--from", String(query.from), "--to", String(query.to), "--channel", bluesky.channelId, "--channel", x.channelId)
  expect(JSON.parse(JSON.stringify(rest))).toEqual(fromMcp)
  expect(JSON.parse(JSON.stringify(rest))).toEqual(fromCli)

  // Totals, per account and from what is stored (the latest read of each post only).
  const latest = (ids: ReadonlyArray<string>) => Array.from(Map.groupBy(stored(ids), (r) => r.publication_id).values(), (rows) => rows.at(-1)!)
  const sum = (rows: ReadonlyArray<typeof Stored.Type>, field: "views" | "likes" | "replies" | "reposts" | "quotes" | "saves") => (rows.every((r) => r[field] === null) ? null : rows.reduce((n, r) => n + (r[field] ?? 0), 0))
  const blueskyRows = latest(posts.map((p) => p.id))
  const xRows = latest([onX.id])
  const account = (id: string) => rest.accounts.find((a) => a.channelId === id)!

  expect(rest.accounts).toHaveLength(2)
  expect(account(bluesky.channelId)).toMatchObject({ posts: 3, read: 3, views: null, saves: null, likes: sum(blueskyRows, "likes"), replies: sum(blueskyRows, "replies"), reposts: sum(blueskyRows, "reposts"), quotes: 0 })
  expect(account(bluesky.channelId).likes).toBe(21)
  expect(account(x.channelId)).toMatchObject({ posts: 1, read: 1, views: sum(xRows, "views"), likes: sum(xRows, "likes"), saves: sum(xRows, "saves") })
  expect(account(x.channelId)).toMatchObject({ views: 100, likes: 4, saves: 2 })

  // Top posts by the latest numbers, ten at most, each carrying its read time.
  expect(rest.topByLikes.map((p) => p.publicationId)).toEqual([posts[1]!.id, posts[2]!.id, posts[0]!.id, onX.id])
  expect(rest.topByLikes.map((p) => p.likes)).toEqual([9, 7, 5, 4])
  expect(rest.topByViews.map((p) => [p.publicationId, p.views])).toEqual([[onX.id, 100]])
  expect(rest.topByLikes.every((p) => p.readAt > 0)).toBe(true)

  // Followers: one point per day from the stored rows, none for an account that reports none.
  const days = sql(Schema.Struct({ channel_id: Schema.String, day: Schema.String, followers: Schema.Finite }), `SELECT channel_id, day, followers FROM channel_daily WHERE channel_id IN (${inList([bluesky.channelId, x.channelId])}) ORDER BY day`)
  expect(rest.followers.find((f) => f.channelId === x.channelId)!.points).toEqual(days.filter((d) => d.channel_id === x.channelId).map((d) => ({ day: d.day, followers: d.followers })))
  expect(rest.followers.find((f) => f.channelId === x.channelId)!.points.map((p) => p.followers)).toEqual([120])

  // A range that holds none of the posts, and a channel that is not the workspace's.
  const empty = await json(await request.get(`/v1/analytics?from=${Date.now() - 10 * DAY}&to=${Date.now() - 5 * DAY}&channelIds=${bluesky.channelId}`), Analytics)
  expect(empty.accounts[0]).toMatchObject({ posts: 0, read: 0, likes: null })
  expect(empty.topByLikes).toEqual([])
  expect((await request.get(`/v1/analytics?channelIds=${unique("nope")}`)).status()).toBe(422)

  await mcp.close()
  await request.delete(`/v1/api-keys/${key.id}`)
})
