import type { Publication } from "@j-post/domain/api"
import { describeRule } from "@j-post/domain/recurrence"
import { Show } from "solid-js"
import { Icon } from "./Icons.tsx"

/** Marks a copy that belongs to a repeating post. `words` writes the rule out; without it the rule is the tooltip and the label. */
export const RepeatMark = (props: { series: Publication["series"] | undefined; words?: boolean; class?: string }) => (
  <Show when={props.series}>
    {(series) => {
      const words = () => `${describeRule(series().rule)}${series().state === "active" ? "" : " (series ended)"}`

      return (
        <span class={["inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground", props.class]} data-testid="repeat-mark" title={words()} aria-label={props.words ? undefined : `Repeats: ${words()}`}>
          <Icon name="repeat" class="size-3" />
          <Show when={props.words}><span class="truncate">{words()}</span></Show>
        </span>
      )
    }}
  </Show>
)
