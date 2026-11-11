import { describeRule } from "@j-post/domain/recurrence"
import { For, Show } from "solid-js"
import { type RepeatDraft, ruleOf } from "../compose/repeat.ts"
import { dayLabel, formatDateTime, formatTime, QUICK_TIMES, quickTime, startOfDay, toLocalInput } from "../format.ts"
import { buttonVariants } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Icon } from "./Icons.tsx"
import { RepeatControl } from "./RepeatControl.tsx"

const option = "flex cursor-pointer items-center gap-2 rounded-field px-2.5 py-1.5 text-sm hover:bg-accent/60"
const chip = "inline-flex h-7 items-center rounded-full border border-control bg-card px-2.5 text-xs font-medium hover:bg-accent"

/** "Tomorrow 09:30" or "Sat 1 Jun 09:30", or a prompt while the field holds no valid time. */
const slot = (at: string) => {
  const ms = new Date(at).getTime()

  return Number.isNaN(ms) ? "Pick a time" : `${dayLabel(startOfDay(ms), new Date())} ${formatTime(ms)}`
}

const passed = (at: string) => new Date(at).getTime() < Date.now()

/** A clock change skips an hour; the browser moves a time inside it later, so the field and the post would disagree. */
const shifted = (at: string) => {
  const ms = new Date(at).getTime()

  return Number.isNaN(ms) || toLocalInput(ms) === at ? null : `There is no ${at.slice(11)} that day; this posts at ${formatTime(ms)}.`
}

/**
 * The composer's primary action as a split pill: the main part publishes (or
 * schedules, showing the time), the chevron picks between posting now and a
 * date and time, with quick times that fill the field.
 */
export const PublishButton = (props: {
  when: "now" | "later"
  at: string
  disabled: boolean
  /** Why the button is off, shown on hover while it is. */
  reason?: string
  repeat: RepeatDraft
  onRepeat: (next: RepeatDraft) => void
  onWhen: (when: "now" | "later") => void
  onAt: (at: string) => void
  onPublish: () => void
}) => {
  const repeating = () => props.when === "later" && props.repeat.frequency !== "none"
  const rule = () => ruleOf(props.repeat, props.at)

  /** "Mar 13, 1:00 PM", or what the field holds while it is no valid time. */
  const sendTime = () => {
    const ms = new Date(props.at).getTime()

    return props.when === "now" ? "Post now" : Number.isNaN(ms) ? "Pick a time" : formatDateTime(ms)
  }

  return (
  <div class="inline-flex items-center gap-2 max-sm:w-full max-sm:justify-end">
    <Popover>
      <PopoverTrigger
        class="inline-flex h-[34px] items-center gap-1.5 rounded-full border border-control bg-card px-3 text-[13px] font-medium whitespace-nowrap tabular-nums hover:bg-accent [@media(pointer:coarse)]:h-11"
        aria-label="Choose when to post"
        data-testid="send-time"
        title={`Sends: ${sendTime()}`}
      >
        <Icon name={repeating() ? "repeat" : "clock"} class="size-3.5 text-muted-foreground" />
        {sendTime()}
        <Icon name="chevron" class="size-3 text-muted-foreground" />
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
          <p id="publish-at-note" class={`px-2.5 pt-1 text-xs empty:hidden ${passed(props.at) ? "text-rust-ink" : "text-muted-foreground"}`}>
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
    <button
      class={buttonVariants({ class: "[@media(hover:none)]:h-11" })}
      type="button"
      disabled={props.disabled || (props.when === "later" && passed(props.at)) || (repeating() && rule().problem !== undefined)}
      aria-label={props.when === "now" ? "Publish" : "Schedule"}
      title={props.disabled ? props.reason : props.when === "now" ? undefined : `Schedule for ${slot(props.at)}${repeating() && rule().rule ? `, ${describeRule(rule().rule!)}` : ""}`}
      onClick={props.onPublish}
    >
      <Show when={props.when === "later"} fallback="Publish">
        <Icon name={repeating() ? "repeat" : "clock"} />
        Schedule · {slot(props.at)}
      </Show>
    </button>
  </div>
  )
}
