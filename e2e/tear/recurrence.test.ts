/**
 * nextOccurrence against its own comments, around clock changes. The expected instant comes from walking real minutes and reading
 * each one's wall clock, sharing no arithmetic with recurrence.ts.
 *
 *   bun test ./tear/recurrence.test.ts
 */
import { nextOccurrence, type RepeatRule, WEEKDAYS } from "../../packages/domain/src/recurrence.ts"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/bun"
import { expect } from "bun:test"

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// Northern and southern DST, a half-hour change (Lord Howe), changes at midnight (Santiago, Havana), and offsets with 30 and 45 minutes.
const ZONES = ["America/New_York", "Europe/Madrid", "Australia/Lord_Howe", "Asia/Kolkata", "America/Santiago", "America/Havana", "Pacific/Chatham"] as const

type Zone = (typeof ZONES)[number]

const formats = new Map(
  ZONES.map((timeZone) => [
    timeZone,
    // Swedish dates are ISO-shaped, so wall clocks compare as text.
    new Intl.DateTimeFormat("sv-SE", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }),
  ]),
)

const wall = (zone: Zone, instant: number) => formats.get(zone)!.format(instant)

/** A wall clock read as if it were UTC, to measure the zone's offset. */
const asUtc = (text: string) => Date.parse(`${text.replace(" ", "T")}Z`)

const offset = (zone: Zone, instant: number) => asUtc(wall(zone, instant)) - instant

/** The minute the offset changes between two instants that have different ones. */
const changeBetween = (zone: Zone, low: number, high: number): number => {
  if (high - low <= MINUTE) return high
  const middle = low + Math.floor((high - low) / (2 * MINUTE)) * MINUTE

  return offset(zone, middle) === offset(zone, low) ? changeBetween(zone, middle, high) : changeBetween(zone, low, middle)
}

/** Every change of offset from 2024 to 2030. */
const changes = new Map(
  ZONES.map((zone) => {
    const found: Array<number> = []

    for (let at = Date.UTC(2024, 0, 1), last = offset(zone, at); at < Date.UTC(2031, 0, 1); at += 6 * HOUR) {
      const next = offset(zone, at)

      if (next !== last) found.push(changeBetween(zone, at - 6 * HOUR, at))
      last = next
    }

    return [zone, found]
  }),
)

/**
 * The instant a date and time happen: the first minute whose wall clock has reached them. That is the first pass through a repeated
 * hour, and the first minute after the gap for a time the clock skips.
 */
const instantOf = (zone: Zone, date: string, time: string) => {
  const target = `${date} ${time}`
  const roughly = asUtc(target)
  let at = roughly - Math.max(offset(zone, roughly - 2 * DAY), offset(zone, roughly + 2 * DAY)) - 3 * HOUR

  expect(wall(zone, at) < target).toBe(true)

  while (wall(zone, at) < target) at += MINUTE

  return at
}

const dateAfter = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

const runsOn = (rule: RepeatRule, date: string) => {
  const day = new Date(`${date}T00:00:00Z`)

  if (rule.frequency === "daily") return true

  if (rule.frequency === "weekly") return rule.weekdays!.includes(WEEKDAYS[day.getUTCDay()]!)
  const lastOfMonth = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate()

  return day.getUTCDate() === Math.min(rule.monthDay!, lastOfMonth)
}

/** The first matching date's instant after `after`, trying every date from two days before: none can be skipped. */
const expected = (rule: RepeatRule, zone: Zone, after: number) => {
  let date = dateAfter(wall(zone, after).slice(0, 10), -2)

  // A monthly rule's dates are at most 31 days apart.
  for (let tried = 0; tried < 70; tried++, date = dateAfter(date, 1)) {
    if (!runsOn(rule, date)) continue

    if (rule.until !== undefined && date > rule.until) return null
    const instant = instantOf(zone, date, rule.time)

    if (instant > after) return instant
  }

  throw new Error(`no date matched ${JSON.stringify(rule)}`)
}

const pad = (n: number) => String(n).padStart(2, "0")

const times = gen
  .record({
    // Clocks change between 00:00 and 04:00 in these zones.
    hour: gen.frequency([[3, gen.int({ min: 0, max: 3 })], [1, gen.constant(23)], [1, gen.int({ min: 0, max: 23 })]]),
    minute: gen.frequency([[2, gen.constantFrom(0, 15, 30, 45, 59)], [1, gen.int({ min: 0, max: 59 })]]),
  })
  .map(({ hour, minute }) => `${pad(hour)}:${pad(minute)}`)

const moments = gen.record({
  zone: gen.constantFrom(...ZONES),
  /** Which clock change to start near, and how far from it; zones without changes start in 2026. */
  change: gen.int({ min: 0, max: 20 }),
  // Mostly just before the change, so that the next occurrences cross it.
  fromChange: gen.frequency([[3, gen.int({ min: -3 * 24 * 60, max: 0 })], [2, gen.int({ min: -180, max: 180 })], [1, gen.int({ min: 0, max: 2 * 24 * 60 })]]),
  time: times,
  repeat: gen.oneOf(
    gen.constant({ frequency: "daily" } as const),
    gen.record({ frequency: gen.constant("weekly" as const), weekdays: gen.array(gen.constantFrom(...WEEKDAYS), { minLength: 1, maxLength: 7 }) }),
    gen.record({ frequency: gen.constant("monthly" as const), monthDay: gen.int({ min: 1, max: 31 }) }),
  ),
  /** Days from the start to `until`; negative is already over, null repeats forever. */
  untilDays: gen.option(gen.int({ min: -2, max: 40 })),
})

propTest(
  "nextOccurrence keeps its contract around clock changes",
  property(moments, ({ zone, change, fromChange, time, repeat, untilDays }) => {
    const near = changes.get(zone)!
    const start = (near.length ? near[change % near.length]! : Date.UTC(2026, change % 12, 1)) + fromChange * MINUTE
    const until = untilDays === null ? undefined : dateAfter(wall(zone, start).slice(0, 10), untilDays)
    const rule: RepeatRule = { ...repeat, time, timeZone: zone, ...(until !== undefined && { until }) }
    let after = start

    // Following occurrences on: each is strictly later, on the next matching date, at the rule's time.
    for (let n = 0; n < 4; n++) {
      const next = nextOccurrence(rule, after)
      const want = expected(rule, zone, after)
      expect({ after: wall(zone, after), next: next === null ? null : wall(zone, next), instant: next }).toEqual({
        after: wall(zone, after),
        next: want === null ? null : wall(zone, want),
        instant: want,
      })

      if (next === null) return
      expect(next).toBeGreaterThan(after)
      after = next
    }
  }),
)
