/**
 * The background machines' waits, fences and exits (docs/state-machines/background.md, batch C), end to end: the API, the
 * cron and the workspace alarm, D1 and the fake network together.
 *
 * Failure modes guarded against:
 * - a webhook delivery whose last attempt never finished stays pending for a week, with no deadline that would end it
 * - events sent while an endpoint is disabled vanish: the owner is never told how many were not sent
 * - a held occurrence of a repeating post stops the series: later occurrences never come
 * - one failing cleanup in the daily run skips every cleanup after it
 * - a workspace alarm that keeps failing retries every minute for ever (the alarm is moved from retry to retry with fireAlarm; the
 *   count it stops at is the object's own, so a move that skipped an armed retry would show as a seventh failure or none armed)
 * - two uploads of the same file at once: one fails with a server error and leaves its file in storage
 * - uploading again a file nothing names, which the sweep had left for a week, does not keep it
 */
import { Media, Post, Series, WebhookEndpoint } from "../../packages/domain/src/api.ts"
import { Schema } from "effect"
import { execFileSync, type ChildProcess } from "node:child_process"
import { readFileSync } from "node:fs"
import { LANDSCAPE_PNG, uploadImage, uploadRaw } from "../fixtures.ts"
import { maintenance } from "../feed-fixtures.ts"
import { instance } from "../instance.ts"
import { armedAlarm, connectFake, createPost, expect, FAKE, fireAlarm, freshUser, json, later, MINUTE, OWNER, parallelIndex, passwordAccount, pause, publication, schedule, SIGNED_OUT, stateDir, test, tick, unique, untilState } from "../support.ts"
import type { APIRequestContext, Playwright } from "../support.ts"

const DAY = 24 * MINUTE * 60

/** The columns these specs read back: text, or a count. */
interface SqlRow {
  readonly state?: string
  readonly reason?: string
  readonly id?: string
  readonly n?: number
}

/** One statement on the local D1 of the stack a test runs against; answers the rows. */
const sql = (statement: string, state = stateDir()): ReadonlyArray<SqlRow> =>
  JSON.parse(execFileSync("bun", ["--no-env-file", "local-state.ts", "sql", statement], { cwd: `${import.meta.dirname}/..`, encoding: "utf8", env: { ...process.env, E2E_STATE_DIR: state } }))

const receiverUrl = (name: string) => `${FAKE()}/__webhook/${name}`

const register = async (request: APIRequestContext, name: string) => {
  const response = await request.post("/v1/webhooks", { data: { url: receiverUrl(name) } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, WebhookEndpoint)
}

const endpointOf = async (request: APIRequestContext, id: string) => (await json(await request.get("/v1/webhooks"), Schema.Array(WebhookEndpoint))).find((w) => w.id === id)!

test("a delivery whose last attempt never finished ends as failed, and the endpoint is not blamed for it", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const endpoint = await register(request, unique("unfinished"))
  const channel = await connectFake(request, unique("wh"))
  await schedule(request, (await createPost(request, `Webhook ${unique("w")}`)).id, [channel.id], later(30))
  await expect.poll(() => sql(`SELECT state FROM webhook_delivery WHERE endpoint_id = '${endpoint.id}'`).map((r) => r.state)).toEqual(["delivered"])

  // A worker that died during the seventh and last attempt: claimed (the count is 7) and never answered.
  sql(`INSERT INTO webhook_delivery (id, endpoint_id, workspace_id, type, dedupe_key, body, state, attempt_count, next_attempt_at, created_at)
       SELECT 'lost-' || id, endpoint_id, workspace_id, type, 'lost', body, 'pending', 7, 1, created_at FROM webhook_delivery WHERE endpoint_id = '${endpoint.id}' LIMIT 1`)
  await tick(request, Date.now() + MINUTE)
  await expect.poll(() => sql(`SELECT state, fail_reason AS reason FROM webhook_delivery WHERE dedupe_key = 'lost'`)).toEqual([{ state: "failed", reason: "unfinished" }])
  expect(await endpointOf(request, endpoint.id)).toMatchObject({ status: "active" })
  await context.close()
})

test("events that arrive while an endpoint is disabled are counted as not sent", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const name = unique("off")
  const endpoint = await register(request, name)
  sql(`UPDATE webhook_endpoint SET status = 'disabled', disabled_reason = 'Disabled by the test.' WHERE id = '${endpoint.id}'`)
  expect((await endpointOf(request, endpoint.id)).notSent).toBe(0)

  const channel = await connectFake(request, unique("wh"))
  await schedule(request, (await createPost(request, `Off ${unique("o")}`)).id, [channel.id], later(30))
  await expect.poll(async () => (await endpointOf(request, endpoint.id)).notSent).toBe(1)
  expect(sql(`SELECT state, fail_reason AS reason FROM webhook_delivery WHERE endpoint_id = '${endpoint.id}'`)).toEqual([{ state: "failed", reason: "endpoint_disabled" }])
  await context.close()
})

test("a held occurrence does not stop the series: the next one is made when its time passes", async ({ request }) => {
  const handle = unique("held-series")
  const channel = await connectFake(request, handle)

  const response = await request.post("/v1/posts", {
    data: { body: `Held ${handle}`, needsApproval: true, schedule: { channelIds: [channel.id], at: "2030-08-01T09:00:00Z", repeat: { frequency: "daily", time: "09:00", timeZone: "UTC" } } },
  })

  expect(response.ok(), await response.text()).toBe(true)
  const { seriesId } = await json(response, Post)
  const seriesOf = async () => (await json(await request.get("/v1/series"), Schema.Array(Series))).find((s) => s.id === seriesId)!

  try {
    // Nobody approved it, so the first occurrence is never sent; its time passes and the series goes on.
    await expect.poll(async () => (await tick(request, Date.parse("2030-08-02T12:00:00Z")), (await seriesOf()).createdCount), { timeout: 20_000, intervals: [200] }).toBe(2)
    expect((await seriesOf()).nextAt).toBe(Date.parse("2030-08-03T09:00:00Z"))
    await expect.poll(async () => (await tick(request, Date.parse("2030-08-03T12:00:00Z")), (await seriesOf()).createdCount), { timeout: 20_000, intervals: [200] }).toBe(3)
    expect((await seriesOf()).state).toBe("active")
  } finally {
    await request.post(`/v1/series/${seriesId}/cancel`)
  }
})

test("a daily cleanup that fails does not skip the cleanups after it", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const endpoint = await register(request, unique("cleanup"))
  const channel = await connectFake(request, unique("wh"))
  await schedule(request, (await createPost(request, `Cleanup ${unique("c")}`)).id, [channel.id], later(30))
  await expect.poll(() => sql(`SELECT id FROM webhook_delivery WHERE endpoint_id = '${endpoint.id}'`).length).toBe(1)
  sql(`UPDATE webhook_delivery SET created_at = 1 WHERE endpoint_id = '${endpoint.id}'`)
  sql("INSERT OR REPLACE INTO review_hit (bucket, slot, hits) VALUES ('e2e-old', 1, 1)")
  sql("CREATE TRIGGER IF NOT EXISTS e2e_fail_hit_delete BEFORE DELETE ON review_hit BEGIN SELECT RAISE(ABORT, 'e2e: storage failure'); END")

  try {
    // The run answers, the rate-limit cleanup is logged as failed, and the old delivery is still removed.
    await maintenance(request, Date.now())
    await expect.poll(() => sql(`SELECT id FROM webhook_delivery WHERE endpoint_id = '${endpoint.id}'`).length).toBe(0)
    expect(readFileSync(`${import.meta.dirname}/../${stateDir()}/dev.log`, "utf8")).toContain("Scheduled step failed: delete old review rate-limit slots")
  } finally {
    sql("DROP TRIGGER IF EXISTS e2e_fail_hit_delete")
    sql("DELETE FROM review_hit WHERE bucket = 'e2e-old'")
    await context.close()
  }
})

test("two uploads of one file at once make one asset and both answer it", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const uploads = await Promise.all(Array.from({ length: 6 }, () => uploadRaw(request, LANDSCAPE_PNG, { "content-type": "image/png" })))
  expect(uploads.map((u) => u.status())).toEqual(Array.from({ length: 6 }, () => 200))
  const ids = await Promise.all(uploads.map(async (u) => (await json(u, Media)).id))
  expect(new Set(ids).size).toBe(1)
  expect(sql(`SELECT COUNT(*) AS n FROM media_asset WHERE id = '${ids[0]}'`)).toEqual([{ n: 1 }])
  await context.close()
})

test("uploading an old orphan again keeps it through the next sweep", async ({ browser, baseURL }) => {
  const { context, request } = await freshUser(browser, baseURL!)
  const first = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  sql(`UPDATE media_asset SET created_at = ${Date.now() - 8 * DAY} WHERE id = '${first.id}'`)
  const again = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  expect(again.id).toBe(first.id)

  execFileSync("bun", ["--no-env-file", "local-state.ts", "sweep-record", "none"], { cwd: `${import.meta.dirname}/..`, env: { ...process.env, E2E_STATE_DIR: stateDir() } })
  await maintenance(request, Date.now())
  await pause(1000)
  expect((await request.get(`/v1/media/${first.id}`)).status()).toBe(200)
  await context.close()
})

/** Runs `body` against a worker of its own, with the alarm's retry wait cut to a third of a second. */
const withWorker = async (playwright: Playwright, state: (state: string) => void, body: (api: APIRequestContext) => Promise<void>) => {
  const inst = instance("background", 0)
  let worker: ChildProcess | undefined
  const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })

  try {
    worker = await inst.start({ stage: `e2e-background-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), FAKE_ALARM_RETRY_MS: "300" } })
    expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount(OWNER, inst.base), headers: { origin: inst.base } })).ok()).toBe(true)
    state(inst.state)
    await body(api)
  } finally {
    if (worker) await inst.stop(worker)
    await api.dispose()
  }
}

test("an alarm that keeps failing gives up after six tries, and the cron still publishes the copy", async ({ playwright }) => {
  let stateName = ""

  await withWorker(playwright, (name) => { stateName = name }, async (api) => {
    const channel = await connectFake(api, unique("alarm"))
    const post = await createPost(api, `Alarm ${unique("a")}`)
    const due = Date.now() + 4000
    const { publications } = await schedule(api, post.id, [channel.id], due)
    // Every claim fails, as a D1 outage would make it.
    sql("CREATE TRIGGER e2e_fail_claim BEFORE UPDATE ON publication BEGIN SELECT RAISE(ABORT, 'e2e: storage failure'); END", stateName)
    const log = () => readFileSync(`${import.meta.dirname}/../${stateName}/dev.log`, "utf8")

    // The alarm moved to its time fails; each failure arms the retry, and each next run is at the time it armed.
    await fireAlarm(api, due)

    for (let failures = 2; failures <= 6; failures++) {
      expect(await armedAlarm(api), `retry ${failures - 1} is armed`).not.toBeNull()
      await fireAlarm(api)
    }

    expect(log()).toContain("workspace alarm failed 6 times in a row; it waits for the daily run")
    expect(log()).not.toContain("workspace alarm failed 7 times")
    sql("DROP TRIGGER e2e_fail_claim", stateName)

    // Nothing arms the workspace again, so the copy is waiting; the cron's catch-up is the safety net.
    expect(await armedAlarm(api)).toBeNull()
    expect((await publication(api, publications[0]!.id)).state).toBe("scheduled")
    await tick(api, due + 1000)
    await untilState(api, publications[0]!.id, ["published"])
  })
})
