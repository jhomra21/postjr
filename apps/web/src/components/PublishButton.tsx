import { Show } from "solid-js"
import { formatTime, formatWeekday } from "../format.ts"
import { buttonVariants } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Icon } from "./Icons.tsx"

const option = "flex cursor-pointer items-center gap-2 rounded-field px-2.5 py-1.5 text-sm hover:bg-accent/60"

/** "Tue 09:30", or a prompt while the field holds no valid time. */
const slot = (at: string) => {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? "Pick a time" : `${formatWeekday(date)} ${formatTime(date.getTime())}`
}

/**
 * The composer's primary action as a split pill: the main part publishes (or
 * schedules, showing the time), the chevron picks between posting now and a
 * date and time.
 */
export const PublishButton = (props: {
  when: "now" | "later"
  at: string
  disabled: boolean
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
      title={props.when === "now" ? undefined : `Schedule for ${slot(props.at)}`}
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
        <Show when={props.when === "later"}>
          <Input class="mt-1.5" type="datetime-local" aria-label="Publish at" value={props.at} onInput={(e) => props.onAt(e.currentTarget.value)} />
        </Show>
      </PopoverContent>
    </Popover>
  </div>
)
