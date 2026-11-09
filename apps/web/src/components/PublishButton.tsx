import { For, Show } from "solid-js"
import { formatTime, formatWeekday, QUICK_TIMES, quickTime, toLocalInput } from "../format.ts"
import { buttonVariants } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Icon } from "./Icons.tsx"

const option = "flex cursor-pointer items-center gap-2 rounded-field px-2.5 py-1.5 text-sm hover:bg-accent/60"
const chip = "inline-flex h-7 items-center rounded-full border border-control bg-card px-2.5 text-xs font-medium hover:bg-accent"

/** "Tue 09:30", or a prompt while the field holds no valid time. */
const slot = (at: string) => {
  const date = new Date(at)

  return Number.isNaN(date.getTime()) ? "Pick a time" : `${formatWeekday(date)} ${formatTime(date.getTime())}`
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
  onWhen: (when: "now" | "later") => void
  onAt: (at: string) => void
  onPublish: () => void
}) => (
  <div class="inline-flex">
    <button
      class={buttonVariants({ class: "rounded-r-none pr-3" })}
      type="button"
      disabled={props.disabled}
      aria-label={props.when === "now" ? "Publish" : "Schedule"}
      title={props.disabled ? props.reason : props.when === "now" ? undefined : `Schedule for ${slot(props.at)}`}
      onClick={props.onPublish}
    >
      <Show when={props.when === "later"} fallback="Publish">
        <Icon name="clock" />
        {slot(props.at)}
      </Show>
    </button>
    <Popover>
      <PopoverTrigger class={buttonVariants({ class: "rounded-l-none border-l-primary-foreground/30 px-2" })} aria-label="Choose when to post">
        <Icon name="chevron" />
      </PopoverTrigger>
      <PopoverContent align="end" class="w-64" aria-label="When to post">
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
          <Input class="mt-0.5" type="datetime-local" aria-label="Publish at" value={props.at} onInput={(e) => props.onAt(e.currentTarget.value)} />
        </Show>
      </PopoverContent>
    </Popover>
  </div>
)
