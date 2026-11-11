import { activeSeconds, DO_REQUEST_HANDLERS, type Counted, type Units } from "./meter-log.ts"
import { PING_MS, type Profile, tabShareOfDay } from "./profiles.ts"
import { PRICES } from "./prices.ts"

/** Days a month is priced as. */
export const DAYS = 30

/** User counts every report projects to. */
export const TIERS = [100, 1_000, 10_000, 100_000] as const

/**
 * Describing an image for alt text: about 300 image tokens and 60 prompt tokens in, 40 out. The local run answers
 * descriptions from the fake network, so no token count is measured; this is the one estimated input to the model.
 */
export const DESCRIBE_TOKENS = { input: 360, output: 40 } as const

/**
 * Estimated Worker CPU per request, in ms. Measured on workerd (docs/effect-on-workers.md, "Where the CPU goes"): a warm
 * `GET /v1/posts` took 3.0 ms and a warm queue message 3.5 ms (text) to 3.8 ms (one image); a cold one took 13.1 ms and
 * 16.1 to 16.5 ms. The cron handler was not profiled and is priced like a queue message. Both are the profiler's
 * estimate (0.5 ms resolution, one Windows machine), not Cloudflare's meter. Long lists cost more than the 20-row page
 * that was profiled, so a busy day's average may be higher.
 */
export const CPU_MS = { fetch: { warm: 3.0, cold: 13.1 }, queue: { warm: 3.8, cold: 16.5 }, scheduled: { warm: 3.8, cold: 16.5 } } as const

/**
 * Milliseconds a Durable Object spends in one call of each handler it runs, except `waitForEvent` (priced below). The
 * median of the meter's handler wall times from `bun run cost calibrate` (5 heavy users, day ran 1.0002 of its planned
 * length, p95 publish latency 115 ms), measured on 2026-11-11 on one Windows machine (workerd local). The meter's clock
 * has 1 ms resolution, so most handlers read 0 ms (their means are 0.0 to 0.3 ms). `alarm` is a lower bound: it runs
 * checkDueFeeds, which takes seconds against real feeds and is instant against the local fake network.
 */
export const DO_MS = { fetch: 0, notify: 0, cancelWait: 0, armBefore: 0, alarm: 7, webSocketClose: 0 } as const

/** The handler that holds the object open for an agent's wait; priced per post from the agent's lead and COMPLETION_MS, not from its measured wall time. */
export const WAIT_HANDLER = "waitForEvent"

/** Median milliseconds from a post's due time to every copy being final, from the same calibration run as DO_MS (75 agent waits, mean 102 ms). */
export const COMPLETION_MS = 92

/** Assumed share of requests that start a new isolate and pay the cold figure. This one is a guess; no deployed measurement exists. */
export const COLD_SHARE = 0.02

const cpuMsPerRequest = (kind: keyof typeof CPU_MS) => CPU_MS[kind].warm + COLD_SHARE * (CPU_MS[kind].cold - CPU_MS[kind].warm)

/** The warm figure was profiled on one queue message, so it is paid per message; a cold start happens once per batch invocation (a batch holds up to 4 messages). */
export const queueCpuMs = (messages: number, batches: number) => CPU_MS.queue.warm * messages + COLD_SHARE * (CPU_MS.queue.cold - CPU_MS.queue.warm) * batches

export const neuronsPerDescribe = () =>
  (DESCRIBE_TOKENS.input * PRICES.workersAi.gemma4.neuronsPerMillionInputTokens + DESCRIBE_TOKENS.output * PRICES.workersAi.gemma4.neuronsPerMillionOutputTokens) / 1_000_000

/** Daily maintenance runs once a day in production. The first run also does the weekly media sweep, so a day costs the second run plus a seventh of the difference. */
const dailyOfTwo = (first: Units, second: Units): Units =>
  Object.fromEntries([...new Set([...Object.keys(first), ...Object.keys(second)])].map((key) => [key, (second[key] ?? 0) + Math.max(0, (first[key] ?? 0) - (second[key] ?? 0)) / 7]))

/**
 * Sums the classes of a window. The harness kept one tab open all day, so two classes are scaled to a real day: a
 * refetch caused by a progress event only happens when a tab is open (by `share`), and a socket opens once per
 * session, not once per user (by `sessions`).
 */
const merge = (counted: Pick<Counted, "byClass">, share: number, sessions: number): Units => {
  const total: Units = {}

  const factor = (cls: string) => {
    switch (cls) {
      case "tab-event":
        return share
      case "ws-connect":
        return sessions
      default:
        return 1
    }
  }

  for (const [cls, units] of Object.entries(counted.byClass)) {
    for (const [key, value] of Object.entries(units)) total[key] = (total[key] ?? 0) + value * factor(cls)
  }

  return total
}

/** Estimated Worker CPU of a day for all users, from the merged day and maintenance units. A socket's upgrade is a Worker request too, priced like a fetch. */
const workersCpuMs = (users: number, connects: number, day: Units, maintenance: Units) => {
  const both = (key: string) => (day[key] ?? 0) + (maintenance[key] ?? 0)

  return cpuMsPerRequest("fetch") * (both("workers.requests.fetch") + users * connects)
    + queueCpuMs(both("queues.consumed"), both("workers.requests.queue"))
    + cpuMsPerRequest("scheduled") * both("workers.requests.scheduled")
}

/** Worker CPU per user from a receipt's stored class totals, so a CPU model change can re-price a receipt without a new run. */
export const storedCpuMsPerUser = (profile: Profile, users: number, totals: { readonly day: Counted["byClass"]; readonly cronFirst: Counted["byClass"]; readonly cronSecond: Counted["byClass"] }) =>
  workersCpuMs(users, profile.sessions, merge({ byClass: totals.day }, tabShareOfDay(profile), profile.sessions), dailyOfTwo(merge({ byClass: totals.cronFirst }, 1, 1), merge({ byClass: totals.cronSecond }, 1, 1))) / users

const mergedDay = (profile: Profile, totals: { readonly day: Counted["byClass"]; readonly cronFirst: Counted["byClass"]; readonly cronSecond: Counted["byClass"] }) => ({
  day: merge({ byClass: totals.day }, tabShareOfDay(profile), profile.sessions),
  maintenance: dailyOfTwo(merge({ byClass: totals.cronFirst }, 1, 1), merge({ byClass: totals.cronSecond }, 1, 1)),
})

/**
 * GB-s of Durable Object duration per user-day. An agent holds `waitForEvent` open from `agentLeadMs` before a post is due
 * until it is published, so a post costs the lead plus COMPLETION_MS; every other handler costs DO_MS per run. Local
 * wall time is not used: it grows with the load on the machine, and the compressed day overlaps holds a real day would not.
 */
export const doDurationGbSeconds = (profile: Profile, users: number, day: Units, maintenance: Units) => {
  const runs = (op: string) => ((day[`do.handler.${op}`] ?? 0) + (maintenance[`do.handler.${op}`] ?? 0)) / users
  const holdMs = profile.agent ? profile.posts * (profile.agentLeadMs + COMPLETION_MS) : 0
  const busyMs = Object.entries(DO_MS).reduce((sum, [op, ms]) => sum + runs(op) * ms, holdMs)

  return (busyMs / 1000) * PRICES.durableObjects.billedMemoryGb
}

/** The modelled duration from a receipt's stored class totals, so a change to DO_MS or COMPLETION_MS re-prices a receipt without a new run. */
export const storedDurationGbSecondsPerUser = (profile: Profile, users: number, totals: Parameters<typeof mergedDay>[1]) => {
  const { day, maintenance } = mergedDay(profile, totals)

  return doDurationGbSeconds(profile, users, day, maintenance)
}

export interface Measured {
  readonly profile: Profile
  readonly users: number
  readonly onboarding: Counted
  readonly day: Counted
  readonly cronFirst: Counted
  readonly cronSecond: Counted
  /** Descriptions the fake network answered in the day; each is one Workers AI call. */
  readonly describeCalls: number
  /** D1 size_after before the first sign-up, after onboarding and after the day, in bytes. */
  readonly d1Sizes: { readonly start: number; readonly afterOnboarding: number; readonly afterDay: number }
}

/** Units billed per user per day, and the sizes that grow with each user. */
export interface PerUserDay {
  readonly units: Units
  readonly storage: { readonly d1BytesOnboarding: number; readonly d1BytesPerDay: number; readonly r2BytesPerDay: number; readonly doBytes: number }
  /** What the harness computed instead of measured: the socket's connects and pings, and the share of a day a tab is open. */
  readonly modelled: { readonly websocketConnects: number; readonly websocketPingsIncoming: number; readonly tabShareOfDay: number }
}

/** An empty Durable Object's SQLite file is about 12 KB (Cloudflare's Durable Objects pricing FAQ). */
const DO_BYTES = 12_000

export const perUserDay = (measured: Measured): PerUserDay => {
  const { profile, users } = measured
  const share = tabShareOfDay(profile)
  const day = merge(measured.day, share, profile.sessions)
  const maintenance = dailyOfTwo(merge(measured.cronFirst, 1, 1), merge(measured.cronSecond, 1, 1))
  const get = (units: Units, key: string) => units[key] ?? 0
  const both = (key: string) => get(day, key) + get(maintenance, key)
  const connects = profile.sessions
  const pings = (profile.tabMinutes * 60_000) / PING_MS
  const observedSeconds = activeSeconds(measured.day.doIntervals) + (activeSeconds(measured.cronSecond.doIntervals) + Math.max(0, activeSeconds(measured.cronFirst.doIntervals) - activeSeconds(measured.cronSecond.doIntervals)) / 7)
  const handled = (units: Units) => DO_REQUEST_HANDLERS.reduce((sum, op) => sum + get(units, `do.handler.${op}`), 0)
  const transformations = both("images.transformations")

  const units: Units = {
    "workers.requests": (both("workers.requests") + users * connects) / users,
    "workers.cpuMs": workersCpuMs(users, connects, day, maintenance) / users,
    "workers.cpuMsUpperBound": both("workers.wallMs") / users,
    "do.requests": (handled(day) + handled(maintenance) + users * (connects + pings / PRICES.durableObjects.websocketMessagesPerRequest)) / users,
    "do.websocketRequests": connects + pings / PRICES.durableObjects.websocketMessagesPerRequest,
    "do.durationGbSeconds": doDurationGbSeconds(profile, users, day, maintenance),
    // Context only, not priced: the union of the handlers' wall time in this run, which depends on the machine's load.
    "do.durationGbSecondsObserved": (observedSeconds * PRICES.durableObjects.billedMemoryGb) / users,
    "do.sqlRowsRead": both("do.sqlRowsRead") / users,
    "do.sqlRowsWritten": both("do.sqlRowsWritten") / users,
    "d1.queries": both("d1.queries") / users,
    "d1.rowsRead": both("d1.rowsRead") / users,
    "d1.rowsWritten": both("d1.rowsWritten") / users,
    "queues.messages": both("queues.sent") / users,
    "queues.operations": (both("queues.operations") + both("queues.retryReads")) / users,
    "r2.classA": both("r2.classA") / users,
    "r2.classB": both("r2.classB") / users,
    "images.transformations": transformations / users,
    "ai.neurons": (measured.describeCalls * neuronsPerDescribe()) / users,
  }

  return {
    units,
    storage: {
      d1BytesOnboarding: Math.max(0, measured.d1Sizes.afterOnboarding - measured.d1Sizes.start) / users,
      d1BytesPerDay: Math.max(0, measured.d1Sizes.afterDay - measured.d1Sizes.afterOnboarding) / users,
      r2BytesPerDay: get(day, "r2.putBytes") / users,
      doBytes: DO_BYTES,
    },
    modelled: { websocketConnects: connects, websocketPingsIncoming: pings, tabShareOfDay: share },
  }
}

export interface Line {
  readonly service: "Workers" | "Durable Objects" | "D1" | "Queues" | "R2" | "Images" | "Workers AI"
  readonly metric: string
  readonly unit: string
  /** Units in a month, all users. */
  readonly used: number
  /** The Workers Paid plan's monthly allowance for it. */
  readonly included: number
  readonly billed: number
  readonly usd: number
  /** Share of the Workers Free plan's limit this usage needs (1 = exactly the limit); undefined where the Free plan has no such limit. */
  readonly freeLimitShare: number | undefined
  /** False for the one line that is only an upper bound (Workers CPU), which is priced but kept out of the total. */
  readonly counted: boolean
}

export interface Projection {
  readonly users: number
  readonly baseUsd: number
  readonly lines: ReadonlyArray<Line>
  /** Usage of every counted line. */
  readonly usageUsd: number
  readonly totalUsd: number
  /** What the Workers CPU line would add if every millisecond of handler wall time were billed CPU time. */
  readonly cpuUpperBoundUsd: number
  /** What each average millisecond of CPU per Worker request adds a month, beyond the CPU allowance. */
  readonly usdPerCpuMsPerRequest: number
  readonly fitsFreePlan: boolean
}

/** Durable Objects bill each metered dimension (requests, GB-s, rows) rounded up to the next million after the allowance is subtracted (https://developers.cloudflare.com/durable-objects/platform/pricing/). The other products' pages state no such rule. */
const MILLION = 1_000_000

/** Monthly units over a rate of `perDay`, with the allowance, the billed rest and its price. `roundUpTo` rounds the billed amount up to that unit. */
const line = (
  service: Line["service"], metric: string, unit: string, used: number, included: number, usdPerMillion: number, freePerDay: number | undefined, perDayUsed: number, roundUpTo = 1,
): Line => {
  const billed = Math.ceil(Math.max(0, used - included) / roundUpTo) * roundUpTo

  return { service, metric, unit, used, included, billed, usd: (billed / 1_000_000) * usdPerMillion, freeLimitShare: freePerDay === undefined ? undefined : perDayUsed / freePerDay, counted: true }
}

/** Average stored bytes over the first month: what is there at the start plus half of what the month adds. */
const averageGb = (users: number, base: number, perDay: number) => (users * (base + (perDay * DAYS) / 2)) / 1e9

/** R2 bills the average of each day's peak (https://developers.cloudflare.com/r2/pricing/#storage-usage). Starting empty and adding `perDay` each day, day d peaks at d days of data, so the average over the month is (DAYS + 1) / 2 days' worth. */
const r2AverageGb = (users: number, perDay: number) => (users * perDay * ((DAYS + 1) / 2)) / 1e9

export const project = (day: PerUserDay, users: number): Projection => {
  const month = (key: string) => (day.units[key] ?? 0) * users * DAYS
  const daily = (key: string) => (day.units[key] ?? 0) * users
  const p = PRICES

  const gbLine = (service: Line["service"], metric: string, gb: number, included: number, usdPerGb: number, freeTotal: number | undefined): Line => {
    const billed = Math.max(0, gb - included)

    return { service, metric, unit: "GB-month", used: gb, included, billed, usd: billed * usdPerGb, freeLimitShare: freeTotal === undefined ? undefined : gb / freeTotal, counted: true }
  }

  const lines: ReadonlyArray<Line> = [
    line("Workers", "requests", "requests", month("workers.requests"), p.workers.requests.included, p.workers.requests.usdPerMillion, p.workers.requests.freePerDay, daily("workers.requests")),
    line("Workers", "CPU time (estimated from workerd profiles)", "ms", month("workers.cpuMs"), p.workers.cpuMs.included, p.workers.cpuMs.usdPerMillion, undefined, 0),
    { ...line("Workers", "CPU time if handler wall time were billed (context only)", "ms", month("workers.cpuMsUpperBound"), p.workers.cpuMs.included, p.workers.cpuMs.usdPerMillion, undefined, 0), counted: false },
    line("Durable Objects", "requests", "requests", month("do.requests"), p.durableObjects.requests.included, p.durableObjects.requests.usdPerMillion, p.durableObjects.requests.freePerDay, daily("do.requests"), MILLION),
    line("Durable Objects", "duration", "GB-s", month("do.durationGbSeconds"), p.durableObjects.durationGbSeconds.included, p.durableObjects.durationGbSeconds.usdPerMillion, p.durableObjects.durationGbSeconds.freePerDay, daily("do.durationGbSeconds"), MILLION),
    line("Durable Objects", "SQLite rows read", "rows", month("do.sqlRowsRead"), p.durableObjects.sqlRowsRead.included, p.durableObjects.sqlRowsRead.usdPerMillion, p.durableObjects.sqlRowsRead.freePerDay, daily("do.sqlRowsRead"), MILLION),
    line("Durable Objects", "SQLite rows written", "rows", month("do.sqlRowsWritten"), p.durableObjects.sqlRowsWritten.included, p.durableObjects.sqlRowsWritten.usdPerMillion, p.durableObjects.sqlRowsWritten.freePerDay, daily("do.sqlRowsWritten"), MILLION),
    gbLine("Durable Objects", "SQLite stored", (users * day.storage.doBytes) / 1e9, p.durableObjects.sqlStoredGb.included, p.durableObjects.sqlStoredGb.usdPerGbMonth, p.durableObjects.sqlStoredGb.freeTotal),
    line("D1", "rows read", "rows", month("d1.rowsRead"), p.d1.rowsRead.included, p.d1.rowsRead.usdPerMillion, p.d1.rowsRead.freePerDay, daily("d1.rowsRead")),
    line("D1", "rows written", "rows", month("d1.rowsWritten"), p.d1.rowsWritten.included, p.d1.rowsWritten.usdPerMillion, p.d1.rowsWritten.freePerDay, daily("d1.rowsWritten")),
    gbLine("D1", "stored", averageGb(users, day.storage.d1BytesOnboarding, day.storage.d1BytesPerDay), p.d1.storedGb.included, p.d1.storedGb.usdPerGbMonth, p.d1.storedGb.freeTotal),
    line("Queues", "operations", "operations", month("queues.operations"), p.queues.operations.included, p.queues.operations.usdPerMillion, p.queues.operations.freePerDay, daily("queues.operations")),
    line("R2", "Class A operations", "operations", month("r2.classA"), p.r2.classA.included, p.r2.classA.usdPerMillion, undefined, 0),
    line("R2", "Class B operations", "operations", month("r2.classB"), p.r2.classB.included, p.r2.classB.usdPerMillion, undefined, 0),
    gbLine("R2", "stored", r2AverageGb(users, day.storage.r2BytesPerDay), p.r2.storedGb.included, p.r2.storedGb.usdPerGbMonth, p.r2.storedGb.included),
    {
      service: "Images", metric: "transformations (an upper bound: a repeat is billed once)", unit: "transformations", used: month("images.transformations"), included: p.images.transformations.included,
      billed: Math.max(0, month("images.transformations") - p.images.transformations.included), usd: (Math.max(0, month("images.transformations") - p.images.transformations.included) / 1000) * p.images.transformations.usdPerThousand,
      freeLimitShare: month("images.transformations") / p.images.transformations.freePerMonth, counted: true,
    },
    {
      service: "Workers AI", metric: "neurons (estimated)", unit: "neurons", used: month("ai.neurons"), included: p.workersAi.freeNeuronsPerDay * DAYS,
      billed: Math.max(0, month("ai.neurons") - p.workersAi.freeNeuronsPerDay * DAYS), usd: (Math.max(0, month("ai.neurons") - p.workersAi.freeNeuronsPerDay * DAYS) / 1000) * p.workersAi.usdPerThousandNeurons,
      freeLimitShare: daily("ai.neurons") / p.workersAi.freeNeuronsPerDay, counted: true,
    },
  ]

  const usageUsd = lines.filter((item) => item.counted).reduce((sum, item) => sum + item.usd, 0)
  const cpuUpperBoundUsd = lines.filter((item) => !item.counted).reduce((sum, item) => sum + item.usd, 0)

  return {
    users,
    baseUsd: p.plan.baseUsdPerMonth,
    lines,
    usageUsd,
    totalUsd: p.plan.baseUsdPerMonth + usageUsd,
    cpuUpperBoundUsd,
    usdPerCpuMsPerRequest: (month("workers.requests") / 1_000_000) * p.workers.cpuMs.usdPerMillion,
    fitsFreePlan: lines.every((item) => item.freeLimitShare === undefined || item.freeLimitShare <= 1),
  }
}
