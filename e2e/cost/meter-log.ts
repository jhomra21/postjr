import { readFileSync } from "node:fs"
import { Schema } from "effect"
import { PRICES } from "./prices.ts"

/** One `[meter]` line (apps/worker/src/meter.ts): the unit, when it was logged, the request it happened in, and fields that depend on the unit. */
const MeterRecord = Schema.StructWithRest(Schema.Struct({ u: Schema.String, t: Schema.Finite, r: Schema.optional(Schema.String) }), [Schema.Record(Schema.String, Schema.Unknown)])

export type MeterRecord = typeof MeterRecord.Type

const parseRecord = Schema.decodeUnknownSync(Schema.fromJsonString(MeterRecord))
export const Sizes = Schema.Array(Schema.Finite)

export const parseMeterLog = (path: string): ReadonlyArray<MeterRecord> =>
  readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line) => {
      const json = /\[meter\] (\{.*\})\s*$/.exec(line)?.[1]

      return json ? [parseRecord(json)] : []
    })

export interface Window {
  readonly from: number
  readonly to: number
}

/** Units by name, for one class of activity (what the Worker was doing when it caused them). */
export type Units = Record<string, number>

export interface Interval {
  readonly op: string
  readonly start: number
  readonly end: number
}

export interface Counted {
  /** Units per class: a request's tag, or "queue", "cron", "background" (no request: the Durable Object's alarms and what they start) or "other". */
  readonly byClass: Readonly<Record<string, Units>>
  /** Wall-clock intervals each Durable Object ran a handler, which is what its duration is billed on. */
  readonly doIntervals: ReadonlyMap<string, ReadonlyArray<Interval>>
}

const add = (units: Units, key: string, amount: number) => {
  units[key] = (units[key] ?? 0) + amount
}

const queueOperations = (size: number) => 3 * Math.ceil((size + PRICES.queues.metadataBytes) / PRICES.queues.chunkBytes)

/**
 * The Durable Object handlers that are billed requests, counted from the meter. A socket's accept and its close are not
 * here: the model prices connects and pings itself. Every handler that runs, these or not, adds to the object's duration.
 */
export const DO_REQUEST_HANDLERS = ["notify", "waitForEvent", "cancelWait", "armBefore", "alarm"] as const

/**
 * Totals the records inside `window`. A unit caused inside a request (`r`) goes to the request's class; a unit with no
 * request is the Durable Object's own work. Requests tagged `verify` are the harness's own checks and are left out.
 */
export const count = (records: ReadonlyArray<MeterRecord>, window: Window): Counted => {
  const classes = new Map<string, string>()

  for (const record of records) {
    if (record.r === undefined) continue

    if (record.u === "worker.fetch") classes.set(record.r, String(record.tag) || "other")
    else if (record.u === "worker.queue") classes.set(record.r, "queue")
    else if (record.u === "worker.scheduled") classes.set(record.r, "cron")
  }

  const byClass: Record<string, Units> = {}
  const doIntervals = new Map<string, Array<Interval>>()

  for (const record of records) {
    if (record.t < window.from || record.t >= window.to) continue
    const cls = record.r === undefined ? "background" : (classes.get(record.r) ?? "unattributed")

    if (cls === "verify") continue
    const units = (byClass[cls] ??= {})

    switch (record.u) {
      case "worker.fetch":
        if (record.upgrade) add(units, "workers.upgrades", 1)
        else {
          add(units, "workers.requests", 1)
          add(units, "workers.requests.fetch", 1)
        }

        add(units, "workers.wallMs", Number(record.ms))
        break
      case "worker.scheduled":
      case "worker.queue":
        add(units, "workers.requests", 1)
        add(units, `workers.requests.${record.u === "worker.queue" ? "queue" : "scheduled"}`, 1)
        add(units, "workers.wallMs", Number(record.ms))

        if (record.u === "worker.queue") {
          add(units, "queues.consumed", Number(record.n))
          // A message delivered again is read again: one read per 64 KB chunk of it.
          add(units, "queues.retryReads", Schema.decodeUnknownSync(Sizes)(record.retried).reduce((sum, size) => sum + queueOperations(size) / 3, 0))
        }

        break
      case "d1":
        add(units, "d1.queries", 1)
        add(units, "d1.rowsRead", Number(record.rr))
        add(units, "d1.rowsWritten", Number(record.rw))
        break
      case "d1.unmetered":
        add(units, "d1.unmeteredQueries", 1)
        break
      case "queue.send": {
        const sizes = Schema.decodeUnknownSync(Sizes)(record.sizes)
        add(units, "queues.sent", sizes.length)
        add(units, "queues.operations", sizes.reduce((sum, size) => sum + queueOperations(size), 0))
        break
      }

      case "r2":
        if (record.cls === "A") add(units, "r2.classA", 1)

        if (record.cls === "B") add(units, "r2.classB", 1)

        if (record.op === "put") add(units, "r2.putBytes", Number(record.bytes ?? 0))
        break
      case "images":
        if (record.op === "transform") add(units, "images.transformations", 1)
        break
      case "ai":
        add(units, "ai.calls", 1)
        add(units, "ai.tokensIn", Number(record.tokensIn ?? 0))
        add(units, "ai.tokensOut", Number(record.tokensOut ?? 0))
        break
      case "do.stub":
        add(units, `do.stubCalls.${String(record.op)}`, 1)
        break
      case "do": {
        const op = String(record.op)
        add(units, `do.handler.${op}`, 1)

        const ws = String(record.ws)
        const list = doIntervals.get(ws) ?? []
        list.push({ op, start: Number(record.t0), end: Number(record.t0) + Number(record.ms) })
        doIntervals.set(ws, list)
        break
      }

      case "do.storage":
        add(units, "do.sqlRowsRead", Number(record.rr))
        add(units, "do.sqlRowsWritten", Number(record.rw))
        break
    }
  }

  return { byClass, doIntervals }
}

/** Wall time of each handler call, by handler. */
export const handlerMs = (intervals: ReadonlyMap<string, ReadonlyArray<Interval>>) => {
  const byOp = new Map<string, Array<number>>()

  for (const list of intervals.values()) {
    for (const { op, start, end } of list) {
      const durations = byOp.get(op) ?? []
      durations.push(end - start)
      byOp.set(op, durations)
    }
  }

  return byOp
}

/**
 * Seconds a Durable Object was running a handler: overlapping calls on one object count once, as the object is billed for
 * the time it is active. This depends on how loaded the machine is, so the model prices a count of handler runs instead
 * (model.ts, DO_MS) and keeps this figure as context.
 */
export const activeSeconds = (intervals: ReadonlyMap<string, ReadonlyArray<Interval>>) => {
  let total = 0

  for (const list of intervals.values()) {
    let end = -Infinity

    for (const { start, end: stop } of [...list].sort((a, b) => a.start - b.start)) {
      total += Math.max(0, stop - Math.max(start, end))
      end = Math.max(end, stop)
    }
  }

  return total / 1000
}
