/**
 * Local cost harness: `bun e2e/cost/run.ts <light|medium|heavy|all> [users=100]`, or `bun e2e/cost/run.ts report`.
 *
 * Starts the fake network and a local instance with FAKE_METER=1 on their own ports, signs users up through the API,
 * plays each one's compressed day (user.ts), runs the daily maintenance cron twice, then reads the `[meter]` lines the
 * Worker logged (apps/worker/src/meter.ts) and writes e2e/cost/results/<date>-<profile>.json and report.html.
 * docs/research/cost-model.md explains the method.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { MAINTENANCE_CRON } from "../../packages/domain/src/publication.ts"
import { stopProcessTree } from "../process-tree.ts"
import { Schema } from "effect"
import { Created, PostView, postId, PublicationRows, signUp, type Harness, type Session } from "./client.ts"
import { count, exclusiveHandlerMs, handlerMs, holdSeconds, parseMeterLog, Sizes, WAIT_HANDLER, type Counted, type Units, type Window } from "./meter-log.ts"
import { agentHoldMs, DO_MS, doDurationGbSeconds, perUserDay, PRICING_MODEL_VERSION, project, queueCpuMs, storedCpuMsPerUser, storedDurationGbSecondsPerUser, TIERS, type DurationConstants, type Measured } from "./model.ts"
import { PROFILES, type Profile } from "./profiles.ts"
import { writeReport } from "./report.ts"
import { onboard, playDay } from "./user.ts"

const e2eDir = join(import.meta.dirname, "..")
const resultsDir = join(import.meta.dirname, "results")
const DAY_MS = 24 * 3_600_000

/** Users that sign up at once; the sign-up derives a 600,000-round password key in this process. */
const SIGN_UP_CONCURRENCY = 8

const ports = (shift: number) => ({ worker: 7400 + shift, fake: 7401 + shift })

/** Timer justified: the only signal that the stack is ready or has drained its queue is a file the child writes, so it is read on an interval until a deadline. */
export const until = async (what: string, ready: () => boolean | Promise<boolean>, timeoutMs: number, every = 500) => {
  const deadline = Date.now() + timeoutMs

  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, every))
  }
}

export const mapLimit = async <A, B>(items: ReadonlyArray<A>, limit: number, fn: (item: A, index: number) => Promise<B>): Promise<Array<B>> => {
  const out: Array<B> = Array.from({ length: items.length })
  let next = 0

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      out[index] = await fn(items[index]!, index)
    }
  }))

  return out
}

export const commit = () => {
  const run = (...args: Array<string>) => execFileSync("git", args, { cwd: e2eDir, encoding: "utf8" }).trim()

  return `${run("rev-parse", "--short", "HEAD")}${run("status", "--porcelain", "--", "../apps", "../packages", "../infra", ".").length > 0 ? "+dirty" : ""}`
}

export interface Stack {
  readonly base: string
  readonly log: string
  readonly receipts: string
  readonly stop: () => Promise<void>
}

/** `env` is added to the Worker's environment only. */
export const startStack = async (name: string, shift: number, meter = true, env: Record<string, string> = {}): Promise<Stack> => {
  const { worker, fake } = ports(shift)
  const state = `.state-cost-${name}`
  const fakeDir = join(e2eDir, `.state-cost-${name}-fake`)
  const receipts = join(fakeDir, "receipts.jsonl")
  mkdirSync(fakeDir, { recursive: true })
  writeFileSync(receipts, "")

  const children: Array<ChildProcess> = [
    spawn("bun", ["fake-provider.ts"], { cwd: e2eDir, env: { ...process.env, FAKE_PROVIDER_PORT: String(fake), RECEIPTS_FILE: receipts }, windowsHide: true, stdio: "ignore" }),
    spawn("bun", ["start-worker.ts", state, String(worker)], {
      cwd: e2eDir,
      env: { ...process.env, STAGE: "e2e-cost", FAKE_PROVIDER_URL: `http://127.0.0.1:${fake}`, FAKE_METER: meter ? "1" : "", ...env },
      windowsHide: true,
      stdio: "ignore",
    }),
  ]

  const base = `http://localhost:${worker}`
  const log = join(e2eDir, state, "dev.log")

  const stop = async () => {
    for (const child of children) if (child.pid) await stopProcessTree(child.pid)
  }

  try {
    await until("the Worker", async () => {
      try {
        return (await fetch(`${base}/v1/health`)).ok && existsSync(log) && (readFileSync(log, "utf8").match(/Done:/g) ?? []).length >= 1
      } catch {
        return false
      }
    }, 180_000)
  } catch (error) {
    await stop()
    throw error
  }

  return { base, log, receipts, stop }
}

/** Runs a cron (the maintenance one by default) as if `time` were now, and waits until every queue message it sent has been consumed. */
export const cron = async (stack: Stack, time: number, { expression = MAINTENANCE_CRON, timeoutMs = 120_000 } = {}): Promise<Window> => {
  const from = Date.now()
  const response = await fetch(`${stack.base}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(expression)}&time=${time}`)

  if (!response.ok) throw new Error(`cron failed: ${response.status}`)

  await until("the queue to drain", () => {
    const records = parseMeterLog(stack.log)
    const sent = records.filter((r) => r.u === "queue.send").reduce((sum, r) => sum + Schema.decodeUnknownSync(Sizes)(r.sizes).length, 0)
    const consumed = records.filter((r) => r.u === "worker.queue").reduce((sum, r) => sum + Number(r.n), 0)
    const last = records.reduce((latest, r) => Math.max(latest, r.t), 0)

    return consumed >= sent && Date.now() - last > 2_000
  }, timeoutMs, 1_000)

  return { from, to: Date.now() }
}

/**
 * Heuristic for a run whose machine kept up: the day ended within this much of its last due time, p95 publish latency
 * stayed under the limit, and no agent session ran longer than its lead plus MAX_SESSION_EXTRA_MS. Past any of them the
 * observed duration figure mostly measures the load. It is a rule of thumb, not a proof of a quiet machine.
 */
const MAX_OVERRUN = 1.02
const MAX_P95_LATENCY_MS = 2_000
const MAX_SESSION_EXTRA_MS = 2_000

const sorted = (values: ReadonlyArray<number>) => [...values].sort((a, b) => a - b)
const percentile = (values: ReadonlyArray<number>, share: number) => sorted(values)[Math.min(values.length - 1, Math.floor(share * values.length))] ?? 0
const mean = (values: ReadonlyArray<number>) => (values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length)

const runProfile = async (profile: Profile, users: number, shift: number, save = true) => {
  const started = Date.now()
  const runId = `${started.toString(36)}`
  const harness: Harness = { failures: [], calls: new Map() }
  const stack = await startStack(profile.name, shift)
  console.log(`[${profile.name}] stack up at ${stack.base}; ${users} users, day compressed to ${profile.windowMs / 1000}s`)

  try {
    const onboardWindow = { from: Date.now(), to: 0 }

    const people = await mapLimit(Array.from({ length: users }, (_, index) => index), SIGN_UP_CONCURRENCY, async (index) => {
      const session = await signUp(stack.base, index, runId, harness)

      return session ? { session, channels: await onboard(session, profile, index) } : undefined
    })

    onboardWindow.to = Date.now()
    const live = people.flatMap((person) => (person ? [person] : []))
    console.log(`[${profile.name}] onboarded ${live.length}/${users} in ${((onboardWindow.to - onboardWindow.from) / 1000).toFixed(1)}s`)

    // Let work started by the sign-ups finish, so it is not counted in the day.
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    const dayStart = Date.now()
    const results = await Promise.all(live.map(({ session, channels }, index) => playDay(stack.base, session, profile, index, channels, dayStart)))
    const dayEnd = Date.now()
    console.log(`[${profile.name}] day done in ${((dayEnd - dayStart) / 1000).toFixed(1)}s`)

    // Maintenance must not start while a publication is unfinished: it would be charged at a seventh of its weight and missing from the latency samples.
    const latencies = results.flatMap((r) => r.publishLatenciesMs).sort((a, b) => a - b)
    const expected = results.reduce((sum, r) => sum + r.expected, 0)

    if (latencies.length !== expected) harness.failures.push({ user: "day", what: `${latencies.length} latency samples for ${expected} planned publications` })

    const cronFirst = await cron(stack, Date.now() + DAY_MS)
    const cronSecond = await cron(stack, Date.now() + 2 * DAY_MS)

    const published = await verify(live.map((person) => person.session), results.map((r) => r.expected), harness)
    const fakePublishCalls = readFileSync(stack.receipts, "utf8").split("\n").filter((line) => line.includes('"path":"/posts"') && line.includes('"status":200')).length
    // The local run answers descriptions from the fake network, so the Workers AI calls are the ones the fake received.
    const describeCalls = readFileSync(stack.receipts, "utf8").split("\n").filter((line) => line.includes('"path":"/describe"') && line.includes('"status":200')).length
    const at = (share: number) => latencies[Math.min(latencies.length - 1, Math.floor(share * latencies.length))] ?? 0
    const records = parseMeterLog(stack.log)
    const window = (w: Window): Counted => count(records, w)
    const d1 = records.filter((r) => r.u === "d1")
    const sizeAt = (t: number) => Number(d1.filter((r) => r.t <= t).at(-1)?.size ?? 0)

    const measured: Measured = {
      profile,
      users: live.length,
      onboarding: window(onboardWindow),
      day: window({ from: dayStart, to: dayEnd }),
      cronFirst: window(cronFirst),
      cronSecond: window(cronSecond),
      describeCalls,
      d1Sizes: { start: Number(d1[0]?.size ?? 0), afterOnboarding: sizeAt(onboardWindow.to), afterDay: sizeAt(dayEnd) },
    }

    const day = perUserDay(measured)
    const waits = results.flatMap((r) => r.waits)
    const dayMs = dayEnd - dayStart
    // The day is planned to end at its last due time; a machine that cannot keep up ends it later.
    const overrun = dayMs / (Math.max(...results.map((r) => r.lastDueAt)) - dayStart)
    const p95 = at(0.95)
    // A session is held from its start to the end of its last round, a round that ran to its timer included.
    const sessionMs = waits.map((w) => w.endedAt - w.startedAt)
    const maxSessionExtraMs = Math.max(0, ...sessionMs) - profile.agentLeadMs
    const observedDurationLooksQuiet = overrun <= MAX_OVERRUN && p95 <= MAX_P95_LATENCY_MS && maxSessionExtraMs <= MAX_SESSION_EXTRA_MS
    const onboarding = Object.fromEntries(Object.entries(measured.onboarding.byClass).map(([cls, units]) => [cls, Object.fromEntries(Object.entries(units).map(([key, value]) => [key, value / live.length]))]))

    const receipt = {
      profile: profile.name,
      users: live.length,
      date: new Date().toISOString().slice(0, 10),
      commit: commit(),
      pricingModelVersion: PRICING_MODEL_VERSION,
      run: {
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        windowMs: profile.windowMs,
        dayMs,
        overrun,
        observedDurationLooksQuiet,
        agentWaits: {
          sessions: waits.length,
          observedHoldSeconds: sessionMs.reduce((sum, v) => sum + v, 0) / 1000,
          maxHoldSeconds: Math.max(0, ...sessionMs) / 1000,
          p99HoldSeconds: percentile(sessionMs, 0.99) / 1000,
          rounds: waits.reduce((sum, w) => sum + w.rounds, 0),
        },
        phases: { onboarding: onboardWindow, day: { from: dayStart, to: dayEnd }, cronFirst, cronSecond },
        expectedPublications: expected,
        publishedPublications: published,
        fakePublishCalls,
        describeCalls,
        publishLatencyMs: { count: latencies.length, p50: at(0.5), p95: at(0.95), max: latencies.at(-1) ?? 0 },
        websocketMessagesReceived: results.reduce((sum, r) => sum + r.wsMessages, 0),
        harnessRequests: Object.fromEntries(harness.calls),
        meterLines: records.length,
        failures: harness.failures.slice(0, 50),
        failureCount: harness.failures.length,
        valid: harness.failures.length === 0 && published === expected && live.length === users,
      },
      profileDefinition: profile,
      perUserDay: day.units,
      storagePerUser: day.storage,
      modelled: day.modelled,
      onboardingPerUserByClass: onboarding,
      dayByClassTotals: measured.day.byClass,
      cronFirstByClassTotals: measured.cronFirst.byClass,
      cronSecondByClassTotals: measured.cronSecond.byClass,
      projections: TIERS.map((tier) => project(day, tier)),
    }

    if (save) {
      mkdirSync(resultsDir, { recursive: true })
      const file = join(resultsDir, `${receipt.date}-${profile.name}.json`)
      writeFileSync(file, `${JSON.stringify(receipt, null, 2)}\n`)
      console.log(`[${profile.name}] ${receipt.run.valid ? "valid" : "INVALID"}: ${published}/${expected} published, ${harness.failures.length} failures -> ${file}`)
    }

    console.log(`[${profile.name}] day ${(dayMs / 1000).toFixed(1)}s, overrun ${overrun.toFixed(4)}, p95 latency ${p95} ms, observed duration looks quiet: ${observedDurationLooksQuiet}; DO duration modelled ${day.units["do.durationGbSeconds"]?.toFixed(3)} vs observed ${day.units["do.durationGbSecondsObserved"]?.toFixed(3)} GB-s per user-day`)

    if (!receipt.run.valid) throw new Error(`${profile.name} run is invalid${save ? "; the receipt was saved for inspection" : ""}`)

    return { receipt, waits, measured, overrun, p95 }
  } finally {
    await stack.stop()
  }
}

/**
 * Measures the inputs of the modelled Durable Object duration (model.ts: DO_MS, OUTSIDE_HOLD_SHARE, COMPLETION_MS) from
 * 5 heavy users, so the machine stays quiet. The coefficients are means (total over count), because the model multiplies
 * them by counts. Medians and percentiles are printed as diagnostics only. The run fails calibration unless: the day
 * ended within 1% of its last due time; p95 publish latency was under 2 s; the agent sessions had no tail (p99 within
 * 1 s of the lead, max within 2 s); and the model, built from this run's constants, matches the meter's own hold time and
 * total duration within 10%. Paste the printed values into model.ts.
 */
const MAX_MODEL_GAP = 0.1

const calibrate = async (shift: number) => {
  const { waits, measured, overrun, p95, receipt } = await runProfile(PROFILES.heavy, 5, shift, false)
  const profile = PROFILES.heavy
  const users = measured.users
  const fmt = (n: number, digits = 1) => n.toFixed(digits)
  const diag = handlerMs(measured.day.doIntervals)
  const full = exclusiveHandlerMs(measured.day.doIntervals, false)
  const outside = exclusiveHandlerMs(measured.day.doIntervals, true)

  for (const [op, list] of [...diag].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`${op.padEnd(15)} runs ${String(list.length).padStart(5)}  median ${fmt(percentile(list, 0.5)).padStart(6)} ms  p99 ${fmt(percentile(list, 0.99)).padStart(7)} ms  mean ${fmt(mean(list), 3).padStart(8)} ms  ${op === WAIT_HANDLER ? "(priced per post, not per run)" : `exclusive mean ${fmt((full.get(op)?.ms ?? 0) / (full.get(op)?.runs || 1), 3)} ms, outside holds ${fmt((outside.get(op)?.ms ?? 0) / (full.get(op)?.runs || 1), 3)} ms`}`)
  }

  const doMs = Object.fromEntries(Object.keys(DO_MS).map((op) => [op, (full.get(op)?.ms ?? 0) / (full.get(op)?.runs || 1)]))
  const outsideHoldShare = Object.fromEntries(Object.keys(DO_MS).map((op) => [op, (full.get(op)?.ms ?? 0) > 0 ? (outside.get(op)?.ms ?? 0) / (full.get(op)?.ms ?? 1) : 1]))
  const completion = waits.map((w) => w.endedAt - w.due)
  const completionMs = mean(completion)
  const sessionExtra = waits.map((w) => w.endedAt - w.startedAt - profile.agentLeadMs)
  const rounded = (values: Record<string, number>) => JSON.stringify(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Math.round(v * 1000) / 1000])))
  console.log(`DO_MS = ${rounded(doMs)}`)
  console.log(`OUTSIDE_HOLD_SHARE = ${rounded(outsideHoldShare)}`)
  console.log(`COMPLETION_MS = ${fmt(completionMs, 3)} (mean of ${completion.length} agent sessions, median ${percentile(completion, 0.5)} ms, p99 ${percentile(completion, 0.99)} ms, max ${Math.max(...completion)} ms, rounds ${waits.reduce((s, w) => s + w.rounds, 0)}, timer-bound sessions ${waits.filter((w) => w.endedAt - w.startedAt >= 25_000).length})`)

  const constants: DurationConstants = { doMs, outsideHoldShare, completionMs }
  const totals = { day: measured.day.byClass, cronFirst: measured.cronFirst.byClass, cronSecond: measured.cronSecond.byClass }
  const modelled = storedDurationGbSecondsPerUser(profile, users, totals, constants)
  const observed = receipt.perUserDay["do.durationGbSecondsObserved"] ?? 0
  const modelledHold = (agentHoldMs(profile, completionMs) * users) / 1000
  const observedHold = holdSeconds(measured.day.doIntervals)
  const gap = (a: number, b: number) => (b === 0 ? Infinity : Math.abs(a / b - 1))
  console.log(`aggregate hold: modelled ${fmt(modelledHold)} s vs meter ${fmt(observedHold)} s (${fmt(gap(modelledHold, observedHold) * 100)}% apart)`)
  console.log(`aggregate duration: modelled ${fmt(modelled, 3)} vs observed ${fmt(observed, 3)} GB-s per user-day (${fmt(gap(modelled, observed) * 100)}% apart)`)

  const failures = [
    overrun > 1.01 && `overrun ${overrun.toFixed(4)} (limit 1.01)`,
    p95 > MAX_P95_LATENCY_MS && `p95 ${p95} ms (limit ${MAX_P95_LATENCY_MS})`,
    percentile(sessionExtra, 0.99) > 1_000 && `p99 session hold ${percentile(sessionExtra, 0.99)} ms over the lead (limit 1000)`,
    Math.max(...sessionExtra) > MAX_SESSION_EXTRA_MS && `max session hold ${Math.max(...sessionExtra)} ms over the lead (limit ${MAX_SESSION_EXTRA_MS})`,
    gap(modelledHold, observedHold) > MAX_MODEL_GAP && "modelled hold differs from the meter's hold by more than 10%",
    gap(modelled, observed) > MAX_MODEL_GAP && "modelled duration differs from the observed duration by more than 10%",
  ].filter((failure): failure is string => failure !== false)

  if (failures.length > 0) throw new Error(`calibration failed: ${failures.join("; ")}`)
}

/** Counts each user's published copies by reading their list, and records any user short of what was scheduled. */
const verify = async (sessions: ReadonlyArray<Session>, expected: ReadonlyArray<number>, harness: Harness) => {
  const counts = await mapLimit(sessions, 8, async (session, index) => {
    const rows = await session.json(PublicationRows, "GET", "/v1/publications?state=published&limit=500", "verify")
    const got = rows?.length ?? 0

    if (got !== expected[index]) harness.failures.push({ user: session.email, what: `published ${got} of ${expected[index]}` })

    return got
  })

  return counts.reduce((sum, n) => sum + n, 0)
}

const maybeText = Schema.decodeUnknownSync(Schema.UndefinedOr(Schema.String))

const FIXED_CONSTANTS: DurationConstants = { doMs: { notify: 2, alarm: 10 }, outsideHoldShare: { notify: 1, alarm: 0.5 }, completionMs: 100 }

const OVERLAP = new Map([["ws", [{ op: WAIT_HANDLER, start: 0, end: 100 }, { op: "alarm", start: 90, end: 130 }, { op: "notify", start: 95, end: 105 }]]])

/**
 * The meter's honesty check: one user, one post, one channel. Every step is its own tag, and the units the meter saw for
 * each are printed with the SQL, so they can be compared line by line with what the code path should do.
 */
const check = async (shift: number) => {
  const harness: Harness = { failures: [], calls: new Map() }
  const stack = await startStack("check", shift)

  try {
    const session = await signUp(stack.base, 0, Date.now().toString(36), harness)

    if (!session) throw new Error("sign-up failed")
    const channel = await session.json(Created, "POST", "/v1/channels/fake", "step-connect-channel", { handle: "check" })
    const id = postId()
    const channelIds = channel ? [channel.id] : []
    const draft = await session.json(PostView, "POST", "/v1/posts", "step-create-post", { id, body: "check", channelIds })

    const scheduled = await session.json(PostView, "PATCH", `/v1/posts/${id}`, "step-schedule", {
      body: "check",
      channelIds,
      expectedRevision: draft?.revision,
      schedule: { channelIds, dueAt: Date.now() + 3_000 },
    })

    await session.json(Schema.Unknown, "POST", "/v1/publications/wait", "step-wait", { ids: scheduled?.publications.map((p) => p.id) ?? [], timeoutMs: 20_000, view: "brief" })
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    const records = parseMeterLog(stack.log)
    const tags = new Map<string, string>()

    for (const record of records) if (record.u === "worker.fetch" && record.r !== undefined) tags.set(record.r, String(record.tag) || "(none)")

    for (const record of records) {
      const tag = (tags.get(record.r ?? "") ?? "(no request)").padEnd(22)

      if (record.u === "worker.fetch") console.log(`${tag} worker.fetch ${String(record.method)} ${String(record.route)} -> ${String(record.status)}`)
      else if (record.u === "d1") console.log(`${tag} d1 read=${String(record.rr)} written=${String(record.rw)} ${String(record.sql).slice(0, 90)}`)
      else if (record.u !== "do.storage") console.log(`${tag} ${record.u} ${maybeText(record.op) ?? ""} ${maybeText(record.queue) ?? ""}`)
    }

    // The expected counts are the hand-count table in docs/research/cost-model.md.
    const { byClass } = count(records, { from: 0, to: Infinity })
    const sumOf = (units: Units | undefined, prefix: string) => Object.entries(units ?? {}).filter(([key]) => key.startsWith(prefix)).reduce((n, [, value]) => n + value, 0)
    const sum = (prefix: string) => Object.values(byClass).reduce((total, units) => total + sumOf(units, prefix), 0)

    const expectations: ReadonlyArray<readonly [string, number | undefined, number]> = [
      ["sign-up D1 queries", byClass.onboarding?.["d1.queries"], 8],
      ["sign-up D1 rows written", byClass.onboarding?.["d1.rowsWritten"], 17],
      ["connect channel D1 queries", byClass["step-connect-channel"]?.["d1.queries"], 6],
      ["create draft DO stub calls", sumOf(byClass["step-create-post"], "do.stubCalls."), 0],
      ["schedule DO stub calls", sumOf(byClass["step-schedule"], "do.stubCalls."), 2],
      // Every handler run but the alarm has a Worker-side caller; the runtime calls the alarm itself, and one post sets one.
      ["DO handler runs other than the alarm equal Worker-side stub calls", sum("do.handler.") - sum("do.handler.alarm"), sum("do.stubCalls.")],
      ["DO alarm runs", sum("do.handler.alarm"), 1],
      // Four messages in one batch pay four warm figures and one cold increment; the single message of this check is one of each.
      ["queue CPU for 4 messages in 1 batch (ms)", Math.round(queueCpuMs(4, 1) * 1_000) / 1_000, 15.454],
      ["queue messages consumed are at least the batches", Number(sum("queues.consumed") >= sum("workers.requests.queue") && sum("workers.requests.queue") > 0), 1],
      // 10 heavy users, constants fixed here: 15 posts x (5,000 + 100) ms = 76,500 ms of hold; notify 10 runs x 2 ms x share 1 = 20 ms; alarm 2 runs x 10 ms x share 0.5 = 10 ms.
      // 76,530 ms x 0.128 GB. The wait handler's 999 runs must not be counted again.
      ["modelled heavy DO duration for a fixed count set (GB-s per user-day)", Math.round(doDurationGbSeconds(PROFILES.heavy, 10, { "do.handler.waitForEvent": 999, "do.handler.notify": 100 }, { "do.handler.alarm": 20 }, FIXED_CONSTANTS) * 1e6) / 1e6, 9.79584],
      // Without an agent nothing is held, so the alarm's whole 10 ms counts: 2 runs x 10 ms x 0.128 GB.
      ["modelled light DO duration for a fixed count set (GB-s per user-day)", Math.round(doDurationGbSeconds(PROFILES.light, 10, {}, { "do.handler.alarm": 20 }, FIXED_CONSTANTS) * 1e6) / 1e6, 0.00256],
      // A wait on [0, 100] ms, an alarm on [90, 130] and a notify inside the alarm on [95, 105]: the alarm owns 40 ms, 30 of them past the hold, and the nested notify owns nothing.
      ["handler time owned by the alarm, nested notify excluded (ms)", exclusiveHandlerMs(OVERLAP, false).get("alarm")?.ms, 40],
      ["handler time owned by the nested notify (ms)", exclusiveHandlerMs(OVERLAP, false).get("notify")?.ms, 0],
      ["handler time outside the hold, alarm (ms)", exclusiveHandlerMs(OVERLAP, true).get("alarm")?.ms, 30],
    ]

    const wrong = expectations.filter(([, got, want]) => got !== want)

    for (const [what, got, want] of expectations) console.log(`${got === want ? "ok  " : "FAIL"} ${what}: meter ${String(got)}, expected ${want}`)

    if (wrong.length > 0 || harness.failures.length > 0) throw new Error(`honesty check failed: ${wrong.length} count(s) differ, ${harness.failures.length} request(s) failed`)
  } finally {
    await stack.stop()
  }
}

/** With FAKE_METER unset the same traffic must leave no `[meter]` line. */
const off = async (shift: number) => {
  const harness: Harness = { failures: [], calls: new Map() }
  const stack = await startStack("off", shift, false)

  try {
    const session = await signUp(stack.base, 0, Date.now().toString(36), harness)
    const channel = await session?.json(Created, "POST", "/v1/channels/fake", "onboarding", { handle: "off" })
    await session?.json(Schema.Unknown, "GET", "/v1/publications?state=scheduled&limit=5", "tab-load")
    const text = readFileSync(stack.log, "utf8")
    const lines = (text.match(/\[meter\]/g) ?? []).length
    console.log(`requests made: sign-up ${session ? "ok" : "FAILED"}, channel ${channel ? "ok" : "FAILED"}, failures ${harness.failures.length}`)
    console.log(`[meter] lines in dev.log: ${lines} (log is ${text.split("\n").length} lines)`)

    if (!session || !channel || harness.failures.length > 0 || lines > 0) throw new Error("meter-off check failed")
  } finally {
    await stack.stop()
  }
}

const ByClass = Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Finite))

const Stored = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({
      users: Schema.Finite,
      profile: Schema.Literals(["light", "medium", "heavy"]),
      dayByClassTotals: ByClass,
      cronFirstByClassTotals: ByClass,
      cronSecondByClassTotals: ByClass,
      // What the receipt was measured with, not today's PROFILES. `agentLeadMs` is missing from receipts made before the lead became a profile field.
      profileDefinition: Schema.Struct({
        name: Schema.Literals(["light", "medium", "heavy"]),
        posts: Schema.Finite,
        channels: Schema.Finite,
        tabMinutes: Schema.Finite,
        sessions: Schema.Finite,
        imageEvery: Schema.Finite,
        describeEvery: Schema.Finite,
        agent: Schema.Boolean,
        agentLeadMs: Schema.optional(Schema.Finite),
        windowMs: Schema.Finite,
      }),
      run: Schema.StructWithRest(
        Schema.Struct({
          overrun: Schema.optional(Schema.Finite),
          publishLatencyMs: Schema.optional(Schema.StructWithRest(Schema.Struct({ p95: Schema.Finite }), [Schema.Record(Schema.String, Schema.Unknown)])),
          agentWaits: Schema.optional(Schema.StructWithRest(Schema.Struct({ maxHoldSeconds: Schema.optional(Schema.Finite) }), [Schema.Record(Schema.String, Schema.Unknown)])),
        }),
        [Schema.Record(Schema.String, Schema.Unknown)],
      ),
      perUserDay: Schema.Record(Schema.String, Schema.Finite),
      storagePerUser: Schema.Struct({ d1BytesOnboarding: Schema.Finite, d1BytesPerDay: Schema.Finite, r2BytesPerDay: Schema.Finite, doBytes: Schema.Finite }),
      modelled: Schema.Struct({ websocketConnects: Schema.Finite, websocketPingsIncoming: Schema.Finite, tabShareOfDay: Schema.Finite }),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
)

/** Receipts made before the agent's lead was a profile field used a 5 s lead for every agent. */
const LEGACY_AGENT_LEAD_MS = 5_000

/**
 * Prices the stored receipts again, so a price or model change needs no new run: Worker CPU and the modelled duration are
 * rebuilt from the stored class totals and the receipt's own profile definition, everything else from the stored per-user
 * units. The measurements in a receipt are untouched.
 */
const reproject = () => {
  for (const dir of [resultsDir, join(resultsDir, "before")]) {
    for (const name of readdirSync(dir).filter((file) => /^\d{4}-\d{2}-\d{2}-(light|medium|heavy)\.json$/.test(file))) {
      const stored = Schema.decodeSync(Stored)(readFileSync(join(dir, name), "utf8"))
      const profile: Profile = { ...stored.profileDefinition, agentLeadMs: stored.profileDefinition.agentLeadMs ?? (stored.profileDefinition.agent ? LEGACY_AGENT_LEAD_MS : 0) }
      const totals = { day: stored.dayByClassTotals, cronFirst: stored.cronFirstByClassTotals, cronSecond: stored.cronSecondByClassTotals }
      const cpuMs = storedCpuMsPerUser(profile, stored.users, totals)
      // Before the duration model (no pricingModelVersion, no observed key) the stored duration was the load-dependent measurement: keep it as the observed one.
      const observed = stored.perUserDay["do.durationGbSecondsObserved"] ?? stored.perUserDay["do.durationGbSeconds"] ?? 0
      const units = { ...stored.perUserDay, "workers.cpuMs": cpuMs, "do.durationGbSeconds": storedDurationGbSecondsPerUser(profile, stored.users, totals), "do.durationGbSecondsObserved": observed }
      const day = { units, storage: stored.storagePerUser, modelled: stored.modelled }
      // Missing evidence is unknown (null), never quiet: old receipts have no overrun, and ones from before the session-tail gate have no longest hold.
      const p95 = stored.run.publishLatencyMs?.p95
      const maxHoldSeconds = stored.run.agentWaits?.maxHoldSeconds
      const overrun = stored.run.overrun
      const unknown = overrun === undefined || p95 === undefined || (profile.agent && maxHoldSeconds === undefined)
      const observedDurationLooksQuiet = unknown ? null : overrun <= MAX_OVERRUN && p95 <= MAX_P95_LATENCY_MS && (maxHoldSeconds ?? 0) * 1000 - profile.agentLeadMs <= MAX_SESSION_EXTRA_MS
      const run = { ...Object.fromEntries(Object.entries(stored.run).filter(([key]) => key !== "observedDurationUsable")), observedDurationLooksQuiet }
      writeFileSync(join(dir, name), `${JSON.stringify({ ...stored, profileDefinition: profile, pricingModelVersion: PRICING_MODEL_VERSION, run, perUserDay: units, projections: TIERS.map((tier) => project(day, tier)) }, null, 2)}\n`)
      console.log(`re-priced ${dir === resultsDir ? "" : "before/"}${name}`)
    }
  }

  writeReport(resultsDir, join(import.meta.dirname, "report.html"))
}

const main = async () => {
  const [which = "all", usersArg = "100"] = Bun.argv.slice(2)

  if (which === "reproject") return reproject()

  if (which === "off") return off(Number(process.env.COST_PORT_SHIFT ?? 0))

  if (which === "report") return writeReport(resultsDir, join(import.meta.dirname, "report.html"))

  if (which === "calibrate") return calibrate(Number(process.env.COST_PORT_SHIFT ?? 0))

  if (which === "check") return check(Number(process.env.COST_PORT_SHIFT ?? 0))

  const names = which === "all" ? ["light", "medium", "heavy"] : [which]
  const shift = Number(process.env.COST_PORT_SHIFT ?? 0)

  for (const name of names) {
    if (!Schema.is(Schema.Literals(["light", "medium", "heavy"]))(name)) throw new Error("Usage: bun e2e/cost/run.ts <light|medium|heavy|all|check|off|calibrate|reproject|report> [users=100]")
    await runProfile(PROFILES[name], Number(usersArg), shift)
  }

  writeReport(resultsDir, join(import.meta.dirname, "report.html"))
}

if (import.meta.main) await main()
