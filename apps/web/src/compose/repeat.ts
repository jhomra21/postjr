import { MAX_REPEAT_COUNT, type RepeatRule, repeatProblem, WEEKDAYS } from "@postjr/domain/recurrence"

type Weekday = (typeof WEEKDAYS)[number]

/** What the Repeat control edits; `ruleOf` turns it into the API's rule. */
export interface RepeatDraft {
  frequency: "none" | "daily" | "weekly" | "monthly"
  weekdays: Array<Weekday>
  monthDay: number
  end: "never" | "until" | "count"
  /** YYYY-MM-DD */
  until: string
  count: number
}

export const noRepeat = (): RepeatDraft => ({ frequency: "none", weekdays: [], monthDay: 1, end: "never", until: "", count: 10 })

/** The browser's zone: the series keeps "09:00" meaning 09:00 here across clock changes. */
export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** The draft's day-of-week and day-of-month come from the schedule field, "YYYY-MM-DDTHH:MM". */
const startDay = (at: string) => {
  const date = new Date(`${at.slice(0, 10)}T00:00:00`)

  return Number.isNaN(date.getTime()) ? null : date
}

/** Picks a preset: weekly starts on the schedule's weekday and monthly on its day, so the first departure is the time already chosen. */
export const withFrequency = (draft: RepeatDraft, frequency: RepeatDraft["frequency"], at: string): RepeatDraft => {
  const day = startDay(at)

  return {
    ...draft,
    frequency,
    weekdays: frequency === "weekly" && draft.weekdays.length === 0 && day ? [WEEKDAYS[day.getDay()]!] : draft.weekdays,
    monthDay: frequency === "monthly" && day ? day.getDate() : draft.monthDay,
  }
}

export const fromRule = (rule: RepeatRule): RepeatDraft => ({
  frequency: rule.frequency,
  weekdays: [...(rule.weekdays ?? [])],
  monthDay: rule.monthDay ?? 1,
  end: rule.until !== undefined ? "until" : rule.count !== undefined ? "count" : "never",
  until: rule.until ?? "",
  count: rule.count ?? 10,
})

/** What a draft comes to: its rule (null when it does not repeat or cannot be sent) and the problem in words, if any. */
export interface RepeatOutcome {
  readonly rule: RepeatRule | null
  readonly problem: string | undefined
}

/** The rule the draft describes for a schedule at `at`, or why it cannot be sent; null when the post does not repeat. */
export const ruleOf = (draft: RepeatDraft, at: string): RepeatOutcome => {
  if (draft.frequency === "none") return { rule: null, problem: undefined }
  const frequency = draft.frequency

  const rule: RepeatRule = {
    frequency,
    time: at.slice(11, 16),
    timeZone: browserZone(),
    ...(frequency === "weekly" && { weekdays: WEEKDAYS.filter((d) => draft.weekdays.includes(d)) }),
    ...(frequency === "monthly" && { monthDay: draft.monthDay }),
    ...(draft.end === "until" && draft.until !== "" && { until: draft.until }),
    ...(draft.end === "count" && { count: Math.min(MAX_REPEAT_COUNT, Math.max(1, Math.round(draft.count) || 1)) }),
  }

  if (draft.end === "until" && (draft.until === "" || draft.until < at.slice(0, 10))) return { rule: null, problem: "Pick an end date on or after the first departure." }

  return { rule, problem: repeatProblem(rule) }
}
