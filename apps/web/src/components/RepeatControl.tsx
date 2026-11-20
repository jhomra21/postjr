import { MAX_REPEAT_COUNT, WEEKDAYS } from "@postjr/domain/recurrence"
import { For, Show } from "solid-js"
import { type RepeatDraft, withFrequency } from "../compose/repeat.ts"
import { Input } from "../ui/input.tsx"
import { buttonVariants } from "../ui/button.tsx"

const PRESETS = [
  ["none", "Never"],
  ["daily", "Daily"],
  ["weekly", "Weekly"],
  ["monthly", "Monthly"],
] as const

const ENDS = [
  ["never", "Never"],
  ["until", "On"],
  ["count", "After"],
] as const

const DAY_NAMES = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" } as const
const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const satisfies ReadonlyArray<(typeof WEEKDAYS)[number]>

const chip = buttonVariants({ variant: "outline", size: "sm", class: "h-7 border-control bg-card t-meta font-medium aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:px-3" })

/** The Repeat part of the schedule popover: a preset, its details, when it stops, and the rule in words. */
export const RepeatControl = (props: {
  draft: RepeatDraft
  /** The schedule field, "YYYY-MM-DDTHH:MM": it sets the first weekday or day of month. */
  at: string
  /** The rule in words, or null while it cannot be sent. */
  summary: string | null
  problem: string | undefined
  onChange: (next: RepeatDraft) => void
}) => {
  const set = (patch: Partial<RepeatDraft>) => props.onChange({ ...props.draft, ...patch })

  const toggleDay = (day: (typeof WEEK)[number]) => {
    const on = props.draft.weekdays.includes(day)

    // A weekly repeat with no day would never run, so the last one stays.
    if (on && props.draft.weekdays.length === 1) return
    set({ weekdays: on ? props.draft.weekdays.filter((d) => d !== day) : [...props.draft.weekdays, day] })
  }

  return (
    <div class="mt-1 grid gap-2 border-t border-rule px-2.5 pt-2.5 pb-1" data-testid="repeat-control">
      <div class="t-meta font-medium text-muted-foreground" id="repeat-label">Repeat</div>
      <div class="flex flex-wrap gap-1.5" role="group" aria-labelledby="repeat-label">
        <For each={PRESETS}>
          {([id, label]) => (
            <button class={chip} type="button" aria-pressed={props.draft.frequency === id ? "true" : "false"} data-repeat={id} onClick={() => props.onChange(withFrequency(props.draft, id, props.at))}>
              {label}
            </button>
          )}
        </For>
      </div>
      <Show when={props.draft.frequency === "weekly"}>
        <div class="flex flex-wrap gap-1" role="group" aria-label="Repeat on">
          <For each={WEEK}>
            {(day) => (
              <button class={[chip, "w-8 px-0 [@media(pointer:coarse)]:w-11"]} type="button" aria-pressed={props.draft.weekdays.includes(day) ? "true" : "false"} aria-label={DAY_NAMES[day]} data-day={day} onClick={() => toggleDay(day)}>
                {DAY_NAMES[day].slice(0, 1)}
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.draft.frequency === "monthly"}>
        <label class="flex items-center gap-2 t-meta">
          On day
          <Input class="w-16" type="number" min={1} max={31} inputmode="numeric" aria-label="Day of the month" value={String(props.draft.monthDay)}
            onInput={(e) => set({ monthDay: Math.min(31, Math.max(1, Math.round(Number(e.currentTarget.value)) || 1)) })} />
        </label>
      </Show>
      <Show when={props.draft.frequency !== "none"}>
        <div class="t-meta font-medium text-muted-foreground" id="repeat-end-label">Ends</div>
        <div class="flex flex-wrap gap-1.5" role="group" aria-labelledby="repeat-end-label">
          <For each={ENDS}>
            {([id, label]) => (
              <button class={chip} type="button" aria-pressed={props.draft.end === id ? "true" : "false"} data-end={id} onClick={() => set({ end: id })}>{label}</button>
            )}
          </For>
        </div>
        <Show when={props.draft.end === "until"}>
          <Input type="date" aria-label="Repeat until" min={props.at.slice(0, 10)} value={props.draft.until} onInput={(e) => set({ until: e.currentTarget.value })} />
        </Show>
        <Show when={props.draft.end === "count"}>
          <label class="flex items-center gap-2 t-meta">
            <Input class="w-20" type="number" min={1} max={MAX_REPEAT_COUNT} inputmode="numeric" aria-label="Number of times" value={String(props.draft.count)}
              onInput={(e) => set({ count: Number(e.currentTarget.value) })} />
            times
          </label>
        </Show>
        <p class={`t-meta ${props.problem ? "text-rust-ink" : "text-muted-foreground"}`} data-testid="repeat-summary" role={props.problem ? "alert" : undefined}>
          {props.problem ?? props.summary}
        </p>
      </Show>
    </div>
  )
}
