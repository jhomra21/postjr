/**
 * Recurring posts (docs/design/round-3/recurring-posts.md): a series keeps its
 * next occurrence scheduled as an ordinary post and creates the one after it
 * when that occurrence is claimed. Time moves with `tick`, which runs the
 * scheduled handler as if the clock read that instant; the fake network
 * records what is published.
 *
 * Failure modes, listed before the checks were written:
 * - a clock change moves "09:00" (the rule is stored or computed as a UTC offset), so it reads 08:00 or 10:00 after the spring change
 * - a time inside the spring gap is skipped, published twice, or lands on the wrong day instead of the first valid minute
 * - the repeated hour in autumn publishes twice
 * - a monthly day that a month lacks skips that month or spills into the next
 * - a weekly series publishes on a day that was not chosen, or misses one
 * - a series goes on past its end date or count, stops one early, or leaves its last occurrence scheduled after "ended"
 * - an occurrence departs and the next is never created, so the series dies, with no tick and no UI open (the alarm alone must do it)
 * - two runs at once (a cron and an alarm, or a retried request) create the next occurrence twice
 * - after downtime every missed slot is published in a burst, or the series gives up
 * - the series is lost when the Worker restarts
 * - "this occurrence" cancels the whole series, or "the whole series" leaves a copy scheduled or fails when repeated
 * - an edit rewrites an occurrence that already published, or does not reach the next one
 * - an edit that lands while the next occurrence is being made: it shows the new text and publishes the old
 * - an account disconnected while the next occurrence is being made gets a copy of it, which goes out once it is connected again
 * - that account was the series' only one: the series counts an occurrence nobody gets, and goes on from a post without copies
 * - deleting the post that carries the next occurrence leaves a series that creates occurrences from nothing
 * - a bad rule is accepted (unknown zone, weekly with no days, a count over the limit, until with count, a rule with no occurrence), or a retry with the same id creates a second series
 * - the alarm is not armed at an occurrence's time, so only a real wait would publish it (the alarm is moved there with fireAlarm)
 * - another workspace sees or cancels the series
 * - REST, MCP and the CLI disagree about what a series is, or one of them cannot create or cancel one
 * - the Repeat control sends a different zone than the browser's, writes a summary the rule does not match, or Agenda, Calendar and History do not mark a repeating occurrence, or the cancel dialog offers one scope only
 */
import { makeClient } from "@postjr/client"
import { Post, Series } from "@postjr/domain/api"
import type { RepeatRule } from "@postjr/domain/recurrence"
import { Client as McpClient, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Effect, Schema } from "effect"
import { addAccounts, armedAlarm, attachReceipts, clientId, connectFake, CreatedKey, designShot, expect, FAKE, fakePosts, fireAlarm, freshUser, json, localDb, MINUTE, parallelIndex, pause, scheduleAt, SIGNED_OUT, test, tick, unique, untilState, signUp, runCli } from "../support.ts"
import type { APIRequestContext, Page } from "../support.ts"
import { instance } from "../instance.ts"
import type { ChildProcess } from "node:child_process"

const MADRID = "Europe/Madrid"
const SeriesList = Schema.Array(Series)

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())

interface Repeat {
  readonly frequency: "daily" | "weekly" | "monthly"
  readonly time: string
  readonly timeZone: string
  readonly weekdays?: ReadonlyArray<string>
  readonly monthDay?: number
  readonly until?: string
  readonly count?: number
}

const daily = (time: string, timeZone: string, rest: Partial<Repeat> = {}): Repeat => ({ frequency: "daily", time, timeZone, ...rest })

const seriesOf = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/series"), SeriesList)).find((s) => s.id === id)!

/** Creates a post that repeats from `at` on a fresh fake account; returns what the API answered and the account. */
const startSeries = async (request: APIRequestContext, repeat: Repeat, at: string, options: { id?: string; body?: string } = {}) => {
  const handle = unique("rec")
  const channel = await connectFake(request, handle)
  const body = options.body ?? `Repeats ${handle}`
  const response = await request.post("/v1/posts", { data: { id: options.id, body, schedule: { channelIds: [channel.id], at, repeat } } })
  expect(response.status(), await response.text()).toBe(200)
  const post = await json(response, Post)

  return { handle, channel, body, post, seriesId: post.seriesId! }
}

/** Runs the workspace clock at `at` once and asserts `done`: the run claims the due copy and creates the next occurrence. */
const tickUntil = async (request: APIRequestContext, at: number, done: () => Promise<boolean>) => {
  await tick(request, at)
  expect(await done()).toBe(true)
}

/** Lets the clock reach the next occurrence: it is claimed, and the next one is created by the same run. Returns the instant departed. */
const depart = async (request: APIRequestContext, seriesId: string) => {
  const before = await seriesOf(request, seriesId)
  await tickUntil(request, before.nextAt! + 1000, async () => {
    const now = await seriesOf(request, seriesId)

    return now.createdCount > before.createdCount || now.state !== "active"
  })

  return before.nextAt!
}

/** The next departure before each of `departures` occurrences leaves, and after the last. */
const walk = async (request: APIRequestContext, seriesId: string, departures: number) => {
  const seen = [(await seriesOf(request, seriesId)).nextAt]

  for (let i = 0; i < departures; i++) {
    await depart(request, seriesId)
    seen.push((await seriesOf(request, seriesId)).nextAt)
  }

  return seen.map(iso)
}

const published = (request: APIRequestContext, handle: string) => expect.poll(async () => (await fakePosts(request, handle)).length, { timeout: 20_000 })

const cancelSeries = (request: APIRequestContext, seriesId: string) => request.post(`/v1/series/${seriesId}/cancel`)

const channelPublications = async (request: APIRequestContext, channelId: string, state: string) =>
  (await json(await request.get(`/v1/publications?channelId=${channelId}&state=${state}`), Schema.Array(Schema.Struct({ id: Schema.String, state: Schema.String })))).length

test("09:00 in Madrid stays 09:00 across the spring change; a time in the gap takes the first valid minute; the repeated autumn hour publishes once", async ({ request }) => {
  // One series at a time: a tick moves the clock for every series of the instance.
  const spring = await startSeries(request, daily("09:00", MADRID), "2030-03-29T09:00:00+01:00")
  // 08:00Z before the change, 07:00Z after: the same wall clock.
  expect(await walk(request, spring.seriesId, 3)).toEqual(["2030-03-29T08:00:00.000Z", "2030-03-30T08:00:00.000Z", "2030-03-31T07:00:00.000Z", "2030-04-01T07:00:00.000Z"])
  await published(request, spring.handle).toBe(3)
  await cancelSeries(request, spring.seriesId)

  const gap = await startSeries(request, daily("02:30", MADRID), "2030-03-30T02:30:00+01:00")
  // 02:30 does not exist on 31 March: 03:00 local (01:00Z) is the first minute after the gap.
  expect(await walk(request, gap.seriesId, 2)).toEqual(["2030-03-30T01:30:00.000Z", "2030-03-31T01:00:00.000Z", "2030-04-01T00:30:00.000Z"])
  await cancelSeries(request, gap.seriesId)

  const fall = await startSeries(request, daily("02:30", MADRID), "2030-10-26T02:30:00+02:00")
  // 02:30 happens twice on 27 October (00:30Z and 01:30Z): only the first publishes.
  expect(await walk(request, fall.seriesId, 2)).toEqual(["2030-10-26T00:30:00.000Z", "2030-10-27T00:30:00.000Z", "2030-10-28T01:30:00.000Z"])
  await tick(request, Date.parse("2030-10-27T01:31:00Z"))
  await published(request, fall.handle).toBe(2)
  await pause(500)
  expect(await fakePosts(request, fall.handle)).toHaveLength(2)
  expect((await seriesOf(request, fall.seriesId)).createdCount).toBe(3)
  await attachReceipts(fall.handle)
  await cancelSeries(request, fall.seriesId)
})

test("a weekly series publishes on the chosen weekdays only and ends after its count, leaving nothing scheduled", async ({ request }) => {
  const { handle, channel, seriesId } = await startSeries(request, { frequency: "weekly", weekdays: ["mon", "thu"], time: "09:00", timeZone: MADRID, count: 3 }, "2030-06-03T09:00:00+02:00")
  expect(await walk(request, seriesId, 3)).toEqual(["2030-06-03T07:00:00.000Z", "2030-06-06T07:00:00.000Z", "2030-06-10T07:00:00.000Z", null])
  const ended = await seriesOf(request, seriesId)
  expect(ended).toMatchObject({ state: "ended", createdCount: 3, nextAt: null })
  await published(request, handle).toBe(3)
  expect(await channelPublications(request, channel.id, "scheduled")).toBe(0)
  await attachReceipts(handle)
})

test("a series with an end date stops on it, inclusive", async ({ request }) => {
  const { seriesId, channel } = await startSeries(request, daily("08:00", "UTC", { until: "2030-06-03" }), "2030-06-01T08:00:00Z")
  expect(await walk(request, seriesId, 3)).toEqual(["2030-06-01T08:00:00.000Z", "2030-06-02T08:00:00.000Z", "2030-06-03T08:00:00.000Z", null])
  expect((await seriesOf(request, seriesId)).state).toBe("ended")
  expect(await channelPublications(request, channel.id, "scheduled")).toBe(0)
})

test("a monthly series on day 31 runs on the last day of shorter months", async ({ request }) => {
  const { seriesId } = await startSeries(request, { frequency: "monthly", monthDay: 31, time: "10:00", timeZone: "UTC" }, "2030-01-31T10:00:00Z")

  try {
    expect(await walk(request, seriesId, 3)).toEqual(["2030-01-31T10:00:00.000Z", "2030-02-28T10:00:00.000Z", "2030-03-31T10:00:00.000Z", "2030-04-30T10:00:00.000Z"])
  } finally {
    await cancelSeries(request, seriesId)
  }
})

test("after downtime one occurrence publishes and the next waits for the first slot still ahead", async ({ request }) => {
  const { handle, seriesId } = await startSeries(request, daily("09:00", "UTC"), "2030-07-01T09:00:00Z")

  try {
    await tickUntil(request, Date.parse("2030-07-11T12:00:00Z"), async () => (await seriesOf(request, seriesId)).nextAt === Date.parse("2030-07-12T09:00:00Z"))
    await published(request, handle).toBe(1)
    expect((await seriesOf(request, seriesId)).createdCount).toBe(2)
  } finally {
    await cancelSeries(request, seriesId)
  }
})

test("runs at the same moment create the next occurrence once", async ({ request }) => {
  const { handle, channel, seriesId } = await startSeries(request, daily("09:00", "UTC"), "2030-08-01T09:00:00Z")

  try {
    const at = Date.parse("2030-08-01T09:00:01Z")
    await Promise.all(Array.from({ length: 8 }, () => tick(request, at)))
    await tickUntil(request, at, async () => (await seriesOf(request, seriesId)).createdCount === 2)
    await published(request, handle).toBe(1)
    expect(await channelPublications(request, channel.id, "scheduled")).toBe(1)
    // A later run finds the next one in place and adds nothing.
    await tick(request, at + MINUTE)
    expect((await seriesOf(request, seriesId)).createdCount).toBe(2)
    expect(await fakePosts(request, handle)).toHaveLength(1)
    await attachReceipts(handle)
  } finally {
    await cancelSeries(request, seriesId)
  }
})

test("an edit reaches the next occurrence only: published ones keep their text", async ({ request }) => {
  const { handle, channel, post, seriesId, body } = await startSeries(request, daily("09:00", "UTC"), "2030-09-01T09:00:00Z")

  try {
    await depart(request, seriesId)
    await published(request, handle).toBe(1)
    const next = await seriesOf(request, seriesId)
    const edited = `Edited ${handle}`
    const patch = await request.patch(`/v1/posts/${next.postId}`, { data: { body: edited, channelIds: [channel.id] } })
    expect(patch.ok(), await patch.text()).toBe(true)
    await depart(request, seriesId)
    await published(request, handle).toBe(2)
    expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual([body, edited])
    expect((await json(await request.get(`/v1/posts/${post.id}`), Post)).body).toBe(body)
    // The occurrence after the edit is made from the edited post.
    expect((await json(await request.get(`/v1/posts/${(await seriesOf(request, seriesId)).postId}`), Post)).body).toBe(edited)
  } finally {
    await cancelSeries(request, seriesId)
  }
})

/**
 * Series that wait for approval, each on its own account: an occurrence is still waiting, and can be edited, when its time comes and the
 * next one is made from it. One run makes the next of every series in turn, so what happens during the run lands in between the steps of some.
 */
const heldSeries = (request: APIRequestContext, at: number) =>
  Promise.all(Array.from({ length: 24 }, async (_, i) => {
    const channel = await connectFake(request, unique("made"))
    const response = await request.post("/v1/posts", { data: { body: `Before ${i}`, needsApproval: true, schedule: { channelIds: [channel.id], dueAt: at, repeat: daily("09:00", "UTC") } } })
    expect(response.ok(), await response.text()).toBe(true)

    return { id: (await json(response, Post)).seriesId!, channelId: channel.id }
  }))

test("an occurrence made while its source is being edited publishes the text it shows", async ({ request }) => {
  const at = Date.parse("2030-09-02T09:00:00Z")
  const ids = (await heldSeries(request, at)).map((s) => s.id)

  for (let day = 0; day < 6; day++) {
    const sources = (await json(await request.get("/v1/series"), SeriesList)).filter((s) => ids.includes(s.id))
    let running = true
    const run = tick(request, at + day * 24 * 60 * MINUTE + 1000).finally(() => { running = false })

    await Promise.all(Array.from({ length: 8 }, async (_, editor) => {
      for (let n = editor; running; n++) await request.patch(`/v1/posts/${sources[n % sources.length]!.postId}`, { data: { body: `Day ${day}, edit ${n} by ${editor}` } })
    }))
    await run
  }

  const made = localDb().sql<{ body: string; sends: string }>(`SELECT o.body, json_extract(p.snapshot_json, '$.text') AS sends FROM post o JOIN publication p ON p.post_id = o.id
    WHERE o.series_id IN (${ids.map((id) => `'${id}'`).join()}) AND p.state = 'scheduled'`)

  expect(made).toHaveLength(24 * 7)
  expect(made.filter((copy) => copy.sends !== copy.body)).toEqual([])
})

test("an account disconnected while its next occurrence is being made gets no copy of it", async ({ request }) => {
  const at = Date.parse("2030-09-03T09:00:00Z")
  const series = await heldSeries(request, at)
  const channelIds = series.map((s) => s.channelId)
  const run = tick(request, at + 1000)

  // One after another, so they are spread over the run.
  for (const id of channelIds) expect((await request.delete(`/v1/channels/${id}`)).ok()).toBe(true)
  await run
  expect(localDb().sql(`SELECT id, due_at FROM publication WHERE state = 'scheduled' AND channel_id IN (${channelIds.map((id) => `'${id}'`).join()})`)).toEqual([])
  expect(localDb().sql(`SELECT id FROM post WHERE series_id IN (${series.map((s) => `'${s.id}'`).join()}) AND id NOT IN (SELECT post_id FROM publication)`)).toEqual([])
})

test("cancelling this occurrence moves the series on; cancelling the series ends it, and does so again safely", async ({ request }) => {
  const { handle, channel, post, seriesId } = await startSeries(request, daily("09:00", "UTC"), "2030-10-01T09:00:00Z")
  const skipped = await request.post(`/v1/posts/${post.id}/cancel`)
  expect(skipped.ok(), await skipped.text()).toBe(true)
  const after = await seriesOf(request, seriesId)
  expect(after).toMatchObject({ state: "active", createdCount: 2 })
  expect(after.postId).not.toBe(post.id)
  expect(iso(after.nextAt)).toBe("2030-10-02T09:00:00.000Z")
  expect((await json(await request.get(`/v1/posts/${post.id}`), Post)).publications.map((p) => p.state)).toEqual(["cancelled"])

  const ended = await cancelSeries(request, seriesId)
  expect(ended.ok(), await ended.text()).toBe(true)
  expect(await json(ended, Series)).toMatchObject({ state: "cancelled", nextAt: null })
  expect((await cancelSeries(request, seriesId)).ok()).toBe(true)
  expect(await channelPublications(request, channel.id, "scheduled")).toBe(0)
  await tick(request, Date.parse("2030-10-05T00:00:00Z"))
  expect((await seriesOf(request, seriesId)).state).toBe("cancelled")
  expect(await fakePosts(request, handle)).toHaveLength(0)
})

test("deleting the post that carries the next occurrence stops the series", async ({ request }) => {
  const { handle, seriesId } = await startSeries(request, daily("09:00", "UTC"), "2030-11-01T09:00:00Z")
  const { postId } = await seriesOf(request, seriesId)
  const deleted = await request.post("/v1/posts/delete", { data: { postIds: [postId] } })
  expect(deleted.ok(), await deleted.text()).toBe(true)
  expect(await seriesOf(request, seriesId)).toMatchObject({ state: "stopped", nextAt: null })
  await tick(request, Date.parse("2030-11-05T00:00:00Z"))
  expect(await fakePosts(request, handle)).toHaveLength(0)
  expect((await seriesOf(request, seriesId)).createdCount).toBe(1)
})

test("a bad rule is refused, a retry with the same id is one series, and another workspace cannot see or cancel it", async ({ request, browser, baseURL }) => {
  const channel = await connectFake(request, unique("rec-bad"))
  const at = "2030-06-03T09:00:00+02:00"
  const base = daily("09:00", MADRID)

  const bad: Array<[string, Repeat, number]> = [
    ["an unknown zone", { ...base, timeZone: "Mars/Olympus" }, 400],
    ["a time that is not HH:MM", { ...base, time: "25:00" }, 400],
    ["weekly without days", { ...base, frequency: "weekly" }, 400],
    ["weekly twice on a day", { ...base, frequency: "weekly", weekdays: ["mon", "mon"] }, 400],
    ["monthly without a day", { ...base, frequency: "monthly" }, 400],
    ["a day of the month over 31", { ...base, frequency: "monthly", monthDay: 32 }, 400],
    ["a count over the limit", { ...base, count: 1001 }, 400],
    ["until and count together", { ...base, until: "2031-01-01", count: 2 }, 400],
    ["an end date that is not a date", { ...base, until: "2031-02-30" }, 400],
    ["an end date before the first occurrence", { ...base, until: "2030-06-01" }, 422],
  ]

  for (const [what, repeat, status] of bad) {
    const response = await request.post("/v1/posts", { data: { body: `Bad ${what}`, schedule: { channelIds: [channel.id], at, repeat } } })
    expect(response.status(), what).toBe(status)
  }

  const id = clientId()
  const input = { id, body: `Retried ${id}`, schedule: { channelIds: [channel.id], at, repeat: base } }
  const first = await json(await request.post("/v1/posts", { data: input }), Post)
  const retry = await request.post("/v1/posts", { data: input })
  expect(retry.status()).toBe(200)
  expect((await json(retry, Post)).seriesId).toBe(first.seriesId)
  expect((await json(await request.get("/v1/series"), SeriesList)).filter((s) => s.id === first.seriesId)).toHaveLength(1)
  expect((await seriesOf(request, first.seriesId!)).createdCount).toBe(1)

  const other = await freshUser(browser, baseURL!)

  try {
    expect(await json(await other.request.get("/v1/series"), SeriesList)).toEqual([])
    expect((await other.request.post(`/v1/series/${first.seriesId}/cancel`)).status()).toBe(404)
    expect((await seriesOf(request, first.seriesId!)).state).toBe("active")
  } finally {
    await other.context.close()
    await cancelSeries(request, first.seriesId!)
  }
})

test("the alarm alone publishes an occurrence and schedules the next, with no tick and no UI", async ({ request }) => {
  const slot = Math.ceil((Date.now() + 20_000) / MINUTE) * MINUTE
  const { handle, post, seriesId } = await startSeries(request, daily(new Date(slot).toISOString().slice(11, 16), "UTC"), new Date(Date.now() + 5000).toISOString())
  const [first] = post.publications
  expect(first?.dueAt).toBe(slot)
  // Armed for the occurrence's time at the latest; the alarm moved there (no tick) publishes it and creates the next.
  expect(await armedAlarm(request)).toBeLessThanOrEqual(slot)
  await fireAlarm(request, slot)
  await untilState(request, first!.id, ["published"])
  await expect.poll(async () => (await seriesOf(request, seriesId)).nextAt, { timeout: 20_000 }).toBe(slot + 24 * 60 * MINUTE)
  expect(await fakePosts(request, handle)).toHaveLength(1)
  await attachReceipts(handle)
  await cancelSeries(request, seriesId)
})

test("a series survives a Worker restart and publishes its next occurrence", async ({ playwright, request }) => {
  const inst = instance("series", 2)
  const options = { stage: `e2e-series-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE() } }
  const api: APIRequestContext = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })
  let worker: ChildProcess | undefined

  try {
    worker = await inst.start(options)
    await signUp(api, inst.base)
    const { handle, seriesId } = await startSeries(api, daily("09:00", "UTC"), "2030-12-01T09:00:00Z")
    await depart(api, seriesId)
    await inst.stop(worker)
    worker = await inst.start({ ...options, keep: true })
    expect(iso((await seriesOf(api, seriesId)).nextAt)).toBe("2030-12-02T09:00:00.000Z")
    await depart(api, seriesId)
    expect(iso((await seriesOf(api, seriesId)).nextAt)).toBe("2030-12-03T09:00:00.000Z")
    await published(request, handle).toBe(2)
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
  }
})

/** The typed REST client, an MCP session and the CLI, each signed in with one new API key. */
const surfaces = async (request: APIRequestContext, baseURL: string | undefined) => {
  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("recurring parity") } }), CreatedKey)
  const rest = await Effect.runPromise(makeClient({ baseUrl: baseURL!, apiKey: key.key }))
  const mcp = new McpClient({ name: "recurring-parity", version: "1" })
  await mcp.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))
  const env = { JPOST_URL: baseURL!, JPOST_API_KEY: key.key, JPOST_CONFIG: `${test.info().outputDir}/absent-recurring.json` }

  const mcpCall = async (name: string, args: Schema.JsonObject) => {
    const result = Schema.decodeUnknownSync(Schema.Struct({ content: Schema.Array(Schema.Struct({ text: Schema.String })) }))(await mcp.callTool({ name, arguments: args }))

    return JSON.parse(result.content[0]!.text)
  }

  const cliCall = async (...args: Array<string>) => {
    const { code, stdout, stderr } = await runCli(args, env)
    expect(code, stderr).toBe(0)

    return JSON.parse(stdout)
  }

  return { rest, mcp, env, mcpCall, cliCall }
}

test("REST, MCP and the CLI each end a series in the same write as a schedule, and a schedule that does not land leaves it running", async ({ request, baseURL, browser }) => {
  const { rest, mcp, mcpCall, cliCall } = await surfaces(request, baseURL)
  const { channel, seriesId: viaRest } = await startSeries(request, daily("09:00", "UTC"), "2031-02-03T09:00:00Z")
  const viaMcp = (await startSeries(request, daily("09:00", "UTC"), "2031-02-03T09:00:00Z")).seriesId
  const viaCli = (await startSeries(request, daily("09:00", "UTC"), "2031-02-03T09:00:00Z")).seriesId
  const draft = async () => (await json(await request.post("/v1/posts", { data: { body: `Ends a series ${unique("end")}` } }), Post)).id
  const at = "2031-03-03T09:00:00Z"
  const other = await freshUser(browser, baseURL!)

  try {
    // A time in the past is refused before anything is written: every series stays active.
    const refused = await request.post(`/v1/posts/${await draft()}/schedule`, { data: { channelIds: [channel.id], at: "2020-01-01T00:00:00Z", endSeries: viaRest } })
    expect(refused.status()).toBe(422)

    // Another workspace's schedule lands, and the series it names is not its own: untouched.
    const foreign = await connectFake(other.request, unique("rec-foreign"))
    const foreignPost = await json(await other.request.post("/v1/posts", { data: { body: "Foreign" } }), Post)
    const foreignSchedule = await other.request.post(`/v1/posts/${foreignPost.id}/schedule`, { data: { channelIds: [foreign.id], at, endSeries: viaRest } })
    expect(foreignSchedule.status(), await foreignSchedule.text()).toBe(200)

    for (const id of [viaRest, viaMcp, viaCli]) expect((await seriesOf(request, id)).state).toBe("active")
    expect(await channelPublications(request, channel.id, "scheduled")).toBe(1)

    await Effect.runPromise(rest.posts.schedule({ params: { id: await draft() }, payload: { channelIds: [channel.id], at, endSeries: viaRest } }))
    await mcpCall("schedule_post", { postId: await draft(), channelIds: [channel.id], at, endSeries: viaMcp })
    await cliCall("posts", "schedule", await draft(), "--channel", channel.id, "--at", at, "--end-series", viaCli)

    for (const id of [viaRest, viaMcp, viaCli]) expect((await seriesOf(request, id)).state).toBe("cancelled")
    // The first series' next departure is cancelled and the three new schedules remain.
    expect(await channelPublications(request, channel.id, "scheduled")).toBe(3)
  } finally {
    await mcp.close()
    await other.context.close()

    for (const id of [viaRest, viaMcp, viaCli]) await cancelSeries(request, id)
  }
})

test("REST, MCP and the CLI each create, list and cancel a series, and agree on what it is", async ({ request, baseURL }) => {
  const { rest, mcp, env, mcpCall, cliCall } = await surfaces(request, baseURL)

  const channel = await connectFake(request, unique("rec-parity"))
  const at = "2031-01-06T09:00:00+01:00"
  const repeat: RepeatRule = { frequency: "weekly", weekdays: ["mon", "thu"], time: "09:00", timeZone: MADRID, count: 5 }

  const asPost = Schema.decodeUnknownSync(Post)
  const asList = Schema.decodeUnknownSync(SeriesList)
  const mine = (rows: ReadonlyArray<Series>) => rows.filter((s) => s.channelIds.includes(channel.id)).sort((a, b) => a.id.localeCompare(b.id))

  try {
    const viaRest = asPost(await Effect.runPromise(rest.posts.create({ payload: { body: "REST series", schedule: { channelIds: [channel.id], at, repeat } } })))
    const viaMcp = asPost(await mcpCall("create_post", { body: "MCP series", schedule: { channelIds: [channel.id], at, repeat } }))
    const scheduled = await mcpCall("create_post", { body: "MCP schedule" })
    const viaMcpSchedule = asPost(await mcpCall("schedule_post", { postId: scheduled.id, channelIds: [channel.id], at, repeat }))
    const viaCli = asPost(await cliCall("posts", "create", "CLI series", "--channel", channel.id, "--at", at, "--repeat", "weekly", "--repeat-days", "mon,thu", "--repeat-time", "09:00", "--repeat-zone", MADRID, "--repeat-count", "5"))
    const ids = [viaRest, viaMcp, viaMcpSchedule, viaCli].map((p) => p.seriesId!)

    const fromRest = mine(await Effect.runPromise(rest.series.list()))
    expect(fromRest.map((s) => s.id).sort()).toEqual([...ids].sort())
    expect(mine(asList(await mcpCall("list_series", {})))).toEqual(fromRest)
    expect(mine(asList(await cliCall("series", "list")))).toEqual(fromRest)

    for (const s of fromRest) {
      expect(s.rule).toEqual(repeat)
      // Monday 6 January: the first match of the rule.
      expect(iso(s.nextAt)).toBe("2031-01-06T08:00:00.000Z")
    }

    const refused = await runCli(["posts", "create", "x", "--channel", channel.id, "--at", at, "--repeat", "weekly", "--repeat-time", "09:00", "--repeat-zone", MADRID], env)
    expect(refused.code).toBe(1)
    expect(JSON.parse(refused.stderr)).toMatchObject({ kind: "usage" })

    const cancelled = [
      (await Effect.runPromise(rest.series.cancel({ params: { id: ids[0]! } }))).state,
      asList([await mcpCall("cancel_series", { id: ids[1]! })])[0]!.state,
      asList([await cliCall("series", "cancel", ids[3]!)])[0]!.state,
    ]

    expect(cancelled).toEqual(["cancelled", "cancelled", "cancelled"])
    // The fourth series is still running.
    expect(await channelPublications(request, channel.id, "scheduled")).toBe(1)
  } finally {
    await mcp.close()

    for (const s of mine(await json(await request.get("/v1/series"), SeriesList))) await cancelSeries(request, s.id)
  }
})

test.describe("in the web app", () => {
  test.use({ timezoneId: MADRID })

  /** "YYYY-MM-DDTHH:MM" on the Madrid wall clock, `hours` from now. */
  const madrid = (hours: number) => new Date(Date.now() + hours * 60 * MINUTE).toLocaleString("sv-SE", { timeZone: MADRID }).replace(" ", "T").slice(0, 16)

  const row = (page: Page, handle: string) => page.locator(`[data-testid=publication][data-handle="${handle}"]`)
  const agendaRow = (page: Page, postId: string) => page.locator(`[data-testid=agenda-row][data-post="${postId}"]`)

  test("the Repeat control builds a weekly rule in the browser's zone, with its summary, and saves it as a series", async ({ page, request }) => {
    const handle = unique("rec-ui")
    const channel = await connectFake(request, handle)
    await page.goto("/compose")
    await page.getByLabel("Text", { exact: true }).fill(`Every Monday and Thursday ${handle}`)
    await addAccounts(page, handle)
    await scheduleAt(page, "2030-06-03T09:00")
    await page.getByTestId("time-trigger").click()
    const popover = page.getByRole("dialog", { name: "When to post" })
    await popover.getByRole("button", { name: "Weekly" }).click()
    await expect(popover.getByRole("button", { name: "Monday", exact: true })).toHaveAttribute("aria-pressed", "true")
    await popover.getByRole("button", { name: "Thursday" }).click()
    await popover.getByRole("button", { name: "On", exact: true }).click()
    await popover.getByLabel("Repeat until").fill("2030-12-31")
    await expect(popover.getByTestId("repeat-summary")).toHaveText("Every Mon and Thu at 09:00, until Dec 31, 2030")
    await designShot(page, "recurring", "repeat-popover-1440.png")
    // The phone puts the send control in a bar, which closes a popover open on the window's footer; the rule stays in the draft.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByTestId("time-trigger").click()
    await expect(popover.getByTestId("repeat-summary")).toBeVisible()
    await designShot(page, "recurring", "repeat-popover-390.png")
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: /^Schedule · / }).click()
    await expect(page.locator("[data-slot=toast]")).toBeVisible()

    const series = (await json(await request.get("/v1/series"), SeriesList)).find((s) => s.channelIds.includes(channel.id))!
    expect(series.rule).toEqual({ frequency: "weekly", weekdays: ["mon", "thu"], time: "09:00", timeZone: MADRID, until: "2030-12-31" })
    expect(iso(series.nextAt)).toBe("2030-06-03T07:00:00.000Z")
    await cancelSeries(request, series.id)
  })

  test("choosing Never on a repeating post ends the series only when the schedule lands", async ({ page, request }) => {
    const { handle, post, seriesId } = await startSeries(request, daily("09:00", "UTC"), "2031-04-01T09:00:00Z")
    const edits: Array<string> = []
    let offline = true

    await page.route(`**/v1/posts/${post.id}`, (route) => {
      if (route.request().method() !== "PATCH") return route.fallback()
      edits.push(route.request().postData() ?? "")

      return offline ? route.abort("failed") : route.fallback()
    })

    await page.goto(`/posts/${post.id}`)
    await expect(page.getByLabel("Text", { exact: true })).toHaveValue(new RegExp(handle))
    await scheduleAt(page, "2031-05-05T09:00")
    await page.getByTestId("time-trigger").click()
    await page.getByRole("dialog", { name: "When to post" }).getByRole("button", { name: "Never", exact: true }).first().click()
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: /^Schedule · / }).click()
    await expect(page.getByText("Failed to fetch")).toBeVisible()

    // Every send was one request that carried the series' end, and the series is still running.
    expect(edits.length).toBeGreaterThan(0)
    expect(edits.every((body) => body.includes(`"endSeries":"${seriesId}"`))).toBe(true)
    expect((await seriesOf(request, seriesId)).state).toBe("active")
    expect(await channelPublications(request, post.publications[0]!.channelId, "scheduled")).toBe(1)

    offline = false
    await page.getByRole("button", { name: /^Schedule · / }).click()
    await expect.poll(async () => (await seriesOf(request, seriesId)).state).toBe("cancelled")
    expect(await channelPublications(request, post.publications[0]!.channelId, "scheduled")).toBe(1)
  })

  test("Agenda, Calendar and History mark repeating occurrences, and Cancel offers this occurrence or the whole series", async ({ page, request }) => {
    const time = madrid(4).slice(11)
    const { handle, post, seriesId } = await startSeries(request, daily(time, MADRID), new Date(Date.now() + 3 * 60 * MINUTE).toISOString())
    const words = `Every day at ${time}`

    await page.goto("/agenda")
    await expect(agendaRow(page, post.id).getByTestId("repeat-mark")).toHaveText(words)
    await designShot(page, "recurring", "agenda-mark-1440.png")
    // The week view of the occurrence's own week: on a Sunday evening it falls in the next one. A post other specs scheduled
    // just before this one folds it into that card's "+N more" list, which carries the same mark.
    const firstAt = (await seriesOf(request, seriesId)).nextAt ?? Date.now()
    const day = await page.evaluate((at) => new Date(at).toLocaleDateString("en-CA"), firstAt)
    await page.goto(`/calendar/week?at=${day}`)
    const block = page.locator(`[data-testid=calendar-post][data-post="${post.id}"]`)
    const folded = page.locator(`[data-testid=calendar-lane-more][data-posts~="${post.id}"]`)
    await expect(block.or(folded).first()).toBeVisible()

    if ((await block.count()) === 0) await folded.click()

    const shown = (await block.count()) > 0 ? block : page.getByTestId("calendar-lane-list").locator(`[data-post="${post.id}"]`)
    await expect(shown.getByTestId("repeat-mark")).toHaveAttribute("aria-label", `Repeats: ${words}`)
    await designShot(page, "recurring", "calendar-mark-1440.png")
    await page.keyboard.press("Escape")

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto("/agenda")
    await expect(agendaRow(page, post.id).getByTestId("repeat-mark")).toBeVisible()
    await designShot(page, "recurring", "agenda-mark-390.png")
    await page.goto("/calendar")
    await expect(block.getByTestId("repeat-mark")).toBeVisible()
    await designShot(page, "recurring", "calendar-mark-390.png")
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto("/agenda")
    await agendaRow(page, post.id).getByRole("button", { name: /^Actions for/ }).click()
    await page.getByRole("menuitem", { name: "Cancel" }).click()
    const dialog = page.getByRole("alertdialog", { name: "Cancel this repeating post?" })
    await expect(dialog.getByRole("button")).toHaveText(["Keep", "This occurrence", "The whole series"])
    await designShot(page, "recurring", "cancel-dialog-1440.png")
    await page.setViewportSize({ width: 390, height: 844 })
    await designShot(page, "recurring", "cancel-dialog-390.png")
    await page.setViewportSize({ width: 1440, height: 900 })
    await dialog.getByRole("button", { name: "This occurrence" }).click()
    await expect.poll(async () => (await seriesOf(request, seriesId)).createdCount).toBe(2)
    expect((await seriesOf(request, seriesId)).nextAt).toBe(post.publications[0]!.dueAt + 24 * 60 * MINUTE)

    // The next occurrence departs and shows in History with its mark.
    await depart(request, seriesId)
    await page.goto("/history")
    // The mark sits on the post's block; the copy lines under it carry the state.
    const done = row(page, handle).and(page.locator("[data-state=published]"))
    await expect(done).toBeVisible()
    await expect(page.getByTestId("post-block").filter({ has: done }).getByTestId("repeat-mark")).toHaveText(words)
    await designShot(page, "recurring", "history-mark-1440.png")
    await page.setViewportSize({ width: 390, height: 844 })
    await designShot(page, "recurring", "history-mark-390.png")
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto("/agenda")
    await agendaRow(page, (await seriesOf(request, seriesId)).postId).getByRole("button", { name: /^Actions for/ }).click()
    await page.getByRole("menuitem", { name: "Cancel" }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "The whole series" }).click()
    await expect.poll(async () => (await seriesOf(request, seriesId)).state).toBe("cancelled")
    await expect(page.getByRole("alertdialog")).toHaveCount(0)
    expect(await channelPublications(request, post.publications[0]!.channelId, "scheduled")).toBe(0)
  })
})
