import { describeRule } from "@postjr/domain/recurrence"
import { For, Show } from "solid-js"
import { timeChosen } from "../compose/draft.ts"
import { type RepeatDraft, ruleOf } from "../compose/repeat.ts"
import { dayLabel, formatDayMonth, formatTime, formatWeekday, QUICK_TIMES, quickTime, startOfDay, toLocalInput, zoneLabel, zoneName } from "../format.ts"
import { Button } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Icon } from "./Icons.tsx"
import { RepeatControl } from "./RepeatControl.tsx"

const option = "t-body flex cursor-pointer items-center gap-2 rounded-field px-2.5 py-1.5 hover:bg-accent/60 [@media(pointer:coarse)]:min-h-11"
const chip = "t-meta inline-flex h-7 items-center rounded-field border border-control bg-card px-2.5 font-medium hover:bg-accent [@media(pointer:coarse)]:h-11"

/** "Tomorrow 09:30" or "Sat 1 Jun 09:30", or a prompt while the field holds no valid time. */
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

type When = "now" | "later"

/** "Fri Mar 14, 09:00"; "Now"; or "Choose a time" while the field holds none. `zone` appends the zone's name where none sits beside the pill. */
const whenLabel = (when: When, at: string, ask = false, zone = false) => {
  const ms = new Date(at).getTime()

  if (when === "now") return "Now"

  if (Number.isNaN(ms)) return ask ? "Choose a time" : "No time set"
  const date = new Date(ms)

  return `${formatWeekday(date)} ${formatDayMonth(date)}, ${formatTime(ms)}${zone ? ` ${zoneName()}` : ""}`
}

/**
 * When the post goes out, in plain view beside the accounts: "Now" or the
 * planned time with its zone. It opens the scheduling control: now or a date
 * and time, with quick times that fill the field and the repeat choice.
 */
export const WhenField = (props: {
  /** Drops the "When" word where the pill's clock already says it. */
  bare?: boolean
  /** Fills its row, and asks for a time by name while none is chosen: the phone's send bar. */
  block?: boolean
  class?: string
  when: When
  at: string
  repeat: RepeatDraft
  onRepeat: (next: RepeatDraft) => void
  onWhen: (when: When) => void
  onAt: (at: string) => void
  /** Hands the parent a function that opens the control from the element that asked (the primary action while no time is chosen), so the panel grows from that element. */
  openRef?: (open: (from: HTMLElement) => void) => void
}) => {
  const repeating = () => props.when === "later" && props.repeat.frequency !== "none"
  const rule = () => ruleOf(props.repeat, props.at)

  return (
  <div class={["flex min-w-0 items-center gap-2", props.class]}>
    <Show when={!props.bare}><span class="t-meta text-muted-foreground">When</span></Show>
    <Popover opener={props.openRef}>
      <PopoverTrigger
        class={`t-meta inline-flex h-9 min-w-0 items-center gap-1.5 rounded-field border border-control bg-card px-3 font-medium whitespace-nowrap tabular-nums hover:bg-accent [@media(pointer:coarse)]:h-11 ${props.block ? "w-full justify-between" : ""}`}
        aria-label="Choose when to post"
        data-testid="send-time"
        data-essential
        title={`Sends: ${whenLabel(props.when, props.at, true)}`}
      >
        <Icon name={repeating() ? "repeat" : "clock"} class="size-3.5 shrink-0 text-muted-foreground" />
        <span class={`min-w-0 truncate ${props.block ? "flex-1 text-left" : ""}`} data-essential>{whenLabel(props.when, props.at, props.block === true, props.block === true)}</span>
        <Icon name="chevron" class="size-3 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" class="w-72" aria-label="When to post">
        <label class={option}>
          <input class="accent-primary" type="radio" name="when" checked={props.when === "now"} onChange={() => props.onWhen("now")} />
          Post now
        </label>
        <label class={option}>
          <input class="accent-primary" type="radio" name="when" checked={props.when === "later"} onChange={() => props.onWhen("later")} />
          Schedule…
        </label>
        <div class="flex flex-wrap gap-1.5 px-2.5 pt-1 pb-1.5" role="group" aria-label="Quick times">
          <For each={QUICK_TIMES}>
            {(kind) => (
              <button
                class={chip}
                type="button"
                onClick={() => {
                  props.onWhen("later")
                  props.onAt(toLocalInput(quickTime(kind, new Date())))
                }}
              >
                {kind}
              </button>
            )}
          </For>
        </div>
        <Show when={props.when === "later"}>
          <Input
            class="mt-0.5"
            type="datetime-local"
            aria-label="Publish at"
            aria-invalid={passed(props.at) ? "true" : undefined}
            aria-describedby="publish-at-note"
            min={toLocalInput(Date.now())}
            value={props.at}
            onInput={(e) => props.onAt(e.currentTarget.value)}
          />
          <p id="publish-at-note" class={`t-meta px-2.5 pt-1 empty:hidden ${passed(props.at) ? "text-rust-ink" : "text-muted-foreground"}`}>
            {passed(props.at) ? "That time has already passed." : shifted(props.at)}
          </p>
          <RepeatControl
            draft={props.repeat}
            at={props.at}
            summary={rule().rule ? describeRule(rule().rule!) : null}
            problem={rule().problem}
            onChange={props.onRepeat}
          />
        </Show>
      </PopoverContent>
    </Popover>
    {/* The pill's time is in this zone; "Now" has none to name. A full-width pill (the phone's bar) carries it inside. */}
    <Show when={props.when === "later" && !props.block}><span class="t-meta shrink-0 text-muted-foreground" data-testid="send-zone" title={zoneLabel()}>{zoneName()}</span></Show>
  </div>
  )
}

/** The composer's primary action; its label follows the choice made in the When field. */
export const PublishButton = (props: {
  when: When
  at: string
  disabled: boolean
  /** The publish call is in flight: a spinner covers the label until it answers. */
  pending: boolean
  /** Why the button is off, shown on hover while it is. */
  reason?: string
  class?: string
  repeat: RepeatDraft
  onPublish: () => void
  /** Opens the When control from this button; the action while no time is chosen. */
  onChooseTime: (from: HTMLElement) => void
}) => {
  const repeating = () => props.when === "later" && props.repeat.frequency !== "none"
  const rule = () => ruleOf(props.repeat, props.at)
  const unset = () => !timeChosen(props.when, props.at)

  const scheduled = () => {
    const ms = new Date(props.at).getTime()

    return `Schedule · ${formatWeekday(new Date(ms))} ${formatTime(ms)}`
  }

  return (
    <Button
      class={["h-9 [@media(hover:none)]:h-11", props.class]}
      type="button"
      pending={props.pending}
      disabled={props.disabled || (props.when === "later" && !unset() && passed(props.at)) || (repeating() && !unset() && rule().problem !== undefined)}
      title={props.disabled ? props.reason : unset() ? "Pick when this goes out" : props.when === "now" ? undefined : `Schedule for ${slot(props.at)}${repeating() && rule().rule ? `, ${describeRule(rule().rule!)}` : ""}`}
      onClick={(event) => (unset() ? props.onChooseTime(event.currentTarget) : props.onPublish())}
    >
      <Show when={!unset()} fallback={<><Icon name="clock" />Choose a time</>}>
        <Show when={props.when === "later"} fallback="Publish now">
          <Icon name={repeating() ? "repeat" : "clock"} />
          {scheduled()}
        </Show>
      </Show>
    </Button>
  )
}
