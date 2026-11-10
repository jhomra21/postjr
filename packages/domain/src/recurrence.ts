import { Schema } from "effect"

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000

/** Most occurrences one series may have, so "after N" stays a bounded promise. */
export const MAX_REPEAT_COUNT = 1000

const isTimeZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone })

    return true
  } catch {
    return false
  }
}

const isRealDate = (date: string) => {
  const [y, m, d] = date.split("-").map(Number)
  const parsed = new Date(Date.UTC(y!, m! - 1, d!))

  return parsed.getUTCMonth() === m! - 1 && parsed.getUTCDate() === d
}

const RepeatFields = Schema.Struct({
  frequency: Schema.Literals(["daily", "weekly", "monthly"]),
  /** Weekly only: the days it runs on. */
  weekdays: Schema.optional(Schema.Array(Schema.Literals(WEEKDAYS)).check(Schema.isMaxLength(7))),
  /** Monthly only: the day of the month. A month without that day runs on its last day. */
  monthDay: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 31 }))),
  /** Local wall-clock time, 24-hour HH:MM, in `timeZone`. */
  time: Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/)),
  /** IANA zone name such as Europe/Madrid. Required: the zone decides what "09:00" means across clock changes. */
  timeZone: Schema.String.check(Schema.makeFilter((zone: string) => isTimeZone(zone) || "Unknown time zone. Send an IANA name such as Europe/Madrid.")),
  /** Last local date (YYYY-MM-DD, inclusive) an occurrence may fall on. */
  until: Schema.optional(Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/), Schema.makeFilter((date: string) => isRealDate(date) || "until is not a real date."))),
  /** Total occurrences, the first included. With neither `until` nor `count` the series repeats forever. */
  count: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_REPEAT_COUNT }))),
})

/** The rule's own consistency, as one message or undefined. */
export const repeatProblem = (rule: typeof RepeatFields.Type): string | undefined => {
  const days = rule.weekdays ?? []

  if (rule.frequency === "weekly" && (days.length === 0 || new Set(days).size !== days.length)) return "A weekly repeat needs each chosen weekday once."

  if (rule.frequency !== "weekly" && rule.weekdays !== undefined) return "weekdays only applies to a weekly repeat."

  if (rule.frequency === "monthly" && rule.monthDay === undefined) return "A monthly repeat needs monthDay."

  if (rule.frequency !== "monthly" && rule.monthDay !== undefined) return "monthDay only applies to a monthly repeat."

  if (rule.until !== undefined && rule.count !== undefined) return "Send until or count, not both."

  return undefined
}

export const RepeatRule = RepeatFields.check(Schema.makeFilter((rule: typeof RepeatFields.Type) => repeatProblem(rule) ?? true))

export type RepeatRule = typeof RepeatRule.Type

const formatters = new Map<string, Intl.DateTimeFormat>()

/** The zone's offset from UTC at an instant, in milliseconds. */
const offsetAt = (timeZone: string, instant: number) => {
  let format = formatters.get(timeZone)

  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
    formatters.set(timeZone, format)
  }

  const part = Object.fromEntries(format.formatToParts(instant).map((p) => [p.type, Number(p.value)]))

  return Date.UTC(part.year!, part.month! - 1, part.day!, part.hour!, part.minute!, part.second!) - Math.floor(instant / 1000) * 1000
}

/**
 * The instant a wall time happens in a zone. A repeated hour takes its first
 * pass; a time inside a skipped hour takes the first minute after the gap.
 */
const localToInstant = (timeZone: string, wall: number) => {
  const before = offsetAt(timeZone, wall - DAY_MS)
  const after = offsetAt(timeZone, wall + DAY_MS)
  const fits = [...new Set([before, after])].flatMap((offset) => (wall - offsetAt(timeZone, wall - offset) === wall - offset ? [wall - offset] : []))

  if (fits.length > 0) return Math.min(...fits)
  // The wall time does not exist: find the minute the clock jumped.
  let low = wall - after
  let high = wall - before

  while (high - low > MINUTE_MS) {
    const mid = low + Math.ceil((high - low) / (2 * MINUTE_MS)) * MINUTE_MS

    if (offsetAt(timeZone, mid) === after) high = mid
    else low = mid
  }

  return high
}

const pad = (n: number) => String(n).padStart(2, "0")

/** The rule's date `days` after the zone's local date at `instant`, as UTC midnight of that date. */
const localDay = (timeZone: string, instant: number, days: number) => {
  const local = new Date(instant + offsetAt(timeZone, instant))

  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days)
}

const matches = (rule: RepeatRule, day: Date) =>
  rule.frequency === "daily"
    || (rule.frequency === "weekly" && (rule.weekdays ?? []).includes(WEEKDAYS[day.getUTCDay()]!))
    || (rule.frequency === "monthly" && day.getUTCDate() === Math.min(rule.monthDay!, new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate()))

/** Longest gap between two matching dates is about two months; the scan stops well past it. */
const SCAN_DAYS = 800

/** The first occurrence strictly after `after` (UTC milliseconds), or null once `until` has passed. Does not know `count`. */
export const nextOccurrence = (rule: RepeatRule, after: number): number | null => {
  const [hour, minute] = rule.time.split(":").map(Number)

  for (let i = -1; i < SCAN_DAYS; i++) {
    const day = new Date(localDay(rule.timeZone, after, i))

    if (!matches(rule, day)) continue

    if (rule.until !== undefined && `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}` > rule.until) return null
    const instant = localToInstant(rule.timeZone, Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour!, minute!))

    if (instant > after) return instant
  }

  return null
}

const LIST = new Intl.ListFormat("en", { style: "long", type: "conjunction" })

const titled = (day: string) => day.charAt(0).toUpperCase() + day.slice(1)

const cadence = (rule: RepeatRule) => {
  switch (rule.frequency) {
    case "daily":
      return "Every day"
    case "weekly":
      return `Every ${LIST.format(rule.weekdays!.toSorted((a, b) => (WEEKDAYS.indexOf(a) + 6) % 7 - (WEEKDAYS.indexOf(b) + 6) % 7).map(titled))}`
    case "monthly":
      return `Monthly on day ${rule.monthDay}`
  }
}

/** "Every Mon and Thu at 09:00, until Dec 31": the rule in words. `now` decides whether the end date shows its year. */
export const describeRule = (rule: RepeatRule, now: number = Date.now()) => {
  const every = cadence(rule)

  const end = rule.until !== undefined
    ? (() => {
        const [y, m, d] = rule.until.split("-").map(Number)
        const label = new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC", ...(y !== new Date(now).getUTCFullYear() && { year: "numeric" }) })

        return `, until ${label}`
      })()
    : rule.count !== undefined ? `, ${rule.count} ${rule.count === 1 ? "time" : "times"}` : ""

  return `${every} at ${rule.time}${end}`
}
