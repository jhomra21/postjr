import { describeRule } from "@postjr/domain/recurrence"
import { For, Show } from "solid-js"
import { timeChosen } from "../../compose/draft.ts"
import { type RepeatDraft, ruleOf } from "../../compose/repeat.ts"
import { dayLabel, formatTime, formatWeekday, QUICK_TIMES, type QuickTime, quickTime, startOfDay, toLocalInput, zoneLabel, zoneName } from "../../format.ts"
import { Button, buttonVariants } from "../../ui/button.tsx"
import { Input } from "../../ui/input.tsx"
import { closeMenu, Popover, PopoverContent, PopoverTrigger } from "../../ui/popover.tsx"
import { Icon } from "../Icons.tsx"
import { RepeatControl } from "../RepeatControl.tsx"

/** "Tomorrow 9:00" or "Sat 1 Jun 9:00": the day as a person says it, then the time. */
const slot = (at: string) => {
  const ms = new Date(at).getTime()

  return `${dayLabel(startOfDay(ms), new Date())} ${formatTime(ms)}`
}

const passed = (at: string) => new Date(at).getTime() < Date.now()

/** A clock change skips an hour; the browser moves a time inside it later, so the field and the post would disagree. */
const shifted = (at: string) => {
  const ms = new Date(at).getTime()

  return Number.isNaN(ms) || toLocalInput(ms) === at ? null : `There is no ${at.slice(11)} that day; this posts at ${formatTime(ms)}.`
}

/** What a narrow send zone calls "Next Monday 9:00": the weekday it lands on. */
const shortQuick = (kind: QuickTime) => `${formatWeekday(new Date(quickTime(kind, new Date())))} 9:00`

/**
 * The composer's one send control. With no time chosen: the quick times and "Pick a time…" at the left, "Post now" at
 * the right. With a time chosen: one split button, "Schedule · Tomorrow 9:00 UTC−06:00", whose chevron changes the time.
 * It reads its own width, so a phone's bar and a 420px dock wrap the same way.
 */
export const SendControl = (props: {
  /** Every chosen account gets a draft: the labels say "draft" instead of posting. */
  asDraft: boolean
  at: string
  repeat: RepeatDraft
  /** Publishing is in flight: a spinner covers the label until it answers. */
  pending: boolean
  /** The post cannot be sent now (no account, a version with a problem, or another save running). */
  disabled: boolean
  /** Why it cannot, shown on hover while it is. */
  reason?: string | undefined
  onAt: (at: string) => void
  onRepeat: (next: RepeatDraft) => void
  onPost: () => void
  onSchedule: () => void
  /** Hands the page a function that opens the time panel, for the keyboard shortcut that has no time to schedule. */
  registerOpen: (open: () => void) => void
}) => {
  let root: HTMLDivElement | undefined
  let openFrom: ((from: HTMLElement) => void) | undefined

  const chosen = () => timeChosen(props.at)
  const rule = () => ruleOf(props.repeat, props.at)
  const repeating = () => chosen() && props.repeat.frequency !== "none"
  const trigger = () => root?.querySelector<HTMLElement>('[data-testid="time-trigger"]')

  props.registerOpen(() => {
    const from = trigger()

    if (from) openFrom?.(from)
  })

  const setQuick = (kind: QuickTime) => props.onAt(toLocalInput(quickTime(kind, new Date())))

  const quickTimes = () => (
    <For each={QUICK_TIMES}>
      {(kind) => (
        <Button variant="outline" class="px-2.5!" type="button" aria-label={kind} onClick={() => setQuick(kind)}>
          {kind === "Next Monday 9:00" ? <><span class="@max-[26rem]:hidden">{kind}</span><span class="hidden @max-[26rem]:inline">{shortQuick(kind)}</span></> : kind}
        </Button>
      )}
    </For>
  )

  const sendOff = () => props.disabled || (chosen() && (passed(props.at) || (repeating() && rule().problem !== undefined)))

  const scheduleTitle = () => {
    if (props.disabled) return props.reason

    if (passed(props.at)) return "That time has already passed"

    return `Ctrl or Cmd + Enter schedules for ${slot(props.at)}${repeating() && rule().rule ? `, ${describeRule(rule().rule!)}` : ""}`
  }

  return (
    <div ref={(el) => (root = el)} class="@container">
      <Popover
        opener={(from) => (openFrom = from)}
      >
        <div class="flex flex-wrap items-center gap-2">
          <Show
            when={chosen()}
            fallback={
              <>
                <div class="flex min-w-0 flex-wrap items-center gap-1" role="group" aria-label="Quick times">
                  {quickTimes()}
                  <PopoverTrigger class={buttonVariants({ variant: "outline", class: "px-2.5!" })} data-testid="time-trigger" aria-label="Pick a time" title="Pick a time">
                    <Icon name="calendar" />
                    <span class="@max-[26rem]:sr-only">Pick a time…</span>
                  </PopoverTrigger>
                </div>
                <Button class="ml-auto @max-[34rem]:w-full" type="button" pending={props.pending} disabled={props.disabled} title={props.disabled ? props.reason : props.asDraft ? "Sends the draft right now" : "Posts right now"} onClick={props.onPost}>
                  {props.asDraft ? "Send draft now" : "Post now"}
                </Button>
              </>
            }
          >
            <div class="ml-auto flex min-w-0 overflow-hidden rounded-field shadow-xs ring-1 ring-primary-hover @max-[34rem]:w-full">
              <Button
                class="min-w-0 flex-1 rounded-r-none ring-0! shadow-none!"
                type="button"
                icon={<Icon name={repeating() ? "repeat" : "clock"} />}
                pending={props.pending}
                disabled={sendOff()}
                title={scheduleTitle()}
                onClick={props.onSchedule}
              >
                <span class="min-w-0 truncate">
                  {props.asDraft ? "Schedule draft" : "Schedule"} · <span data-testid="send-time">{slot(props.at)}<span class="font-normal @max-[22rem]:hidden">{` ${zoneName()}`}</span></span>
                </span>
              </Button>
              <PopoverTrigger
                class={buttonVariants({ class: "relative rounded-l-none ring-0! shadow-none! before:absolute before:inset-y-2 before:left-0 before:w-px before:bg-primary-foreground/30 before:content-[''] px-2.5" })}
                data-testid="time-trigger"
                aria-label="Change time"
                title="Change time"
                disabled={props.pending}
              >
                <Icon name="chevron" />
              </PopoverTrigger>
            </div>
          </Show>
        </div>
        <PopoverContent align="end" class="w-80" aria-label="When to post">
          <div class="flex flex-wrap gap-1.5 px-2.5 pt-1 pb-1.5" role="group" aria-label="Quick times">
            {quickTimes()}
          </div>
          <Input
            class="mt-0.5"
            type="datetime-local"
            aria-label="Publish at"
            aria-invalid={chosen() && passed(props.at) ? "true" : undefined}
            aria-describedby="publish-at-note"
            min={toLocalInput(Date.now())}
            value={props.at}
            onInput={(e) => props.onAt(e.currentTarget.value)}
          />
          <p id="publish-at-note" class={`t-meta px-2.5 pt-1 empty:hidden ${chosen() && passed(props.at) ? "text-rust-ink" : "text-muted-foreground"}`}>
            {chosen() ? (passed(props.at) ? "That time has already passed." : shifted(props.at)) : ""}
          </p>
          <p class="t-meta px-2.5 pt-1 text-muted-foreground">Times are in {zoneLabel()}</p>
          <Show when={chosen()}>
            <RepeatControl
              draft={props.repeat}
              at={props.at}
              summary={rule().rule ? describeRule(rule().rule!) : null}
              problem={rule().problem}
              onChange={props.onRepeat}
            />
            <div class="mt-1 flex items-center justify-between gap-2 border-t border-rule px-1 pt-1.5">
              <button
                class="t-meta rounded-field px-2.5 py-1 font-medium text-primary hover:bg-accent/60 disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                type="button"
                disabled={props.disabled}
                onClick={(e) => {
                  closeMenu(e.currentTarget)
                  props.onPost()
                }}
              >
                {props.asDraft ? "Send draft now instead" : "Post now instead"}
              </button>
              <button
                class="t-meta rounded-field px-2.5 py-1 font-medium text-muted-foreground hover:bg-accent/60 [@media(pointer:coarse)]:min-h-11"
                type="button"
                onClick={(e) => {
                  closeMenu(e.currentTarget)
                  props.onAt("")
                }}
              >
                Clear time
              </button>
            </div>
          </Show>
        </PopoverContent>
      </Popover>
    </div>
  )
}
