import type { Publication } from "@j-post/domain/api"
import { Show } from "solid-js"
import { HELD_LABEL, REVIEW_BADGES, REVIEW_LABELS } from "../format.ts"
import { Badge } from "../ui/badge.tsx"

type Copies = ReadonlyArray<Pick<Publication, "held" | "review">>

/**
 * What a post's copies say about its review. A held copy reads "Waiting for
 * approval", except after a reviewer asked for changes, which tells more.
 */
const readout = (copies: Copies) => {
  const state = copies[0]?.review ?? "none"
  const held = copies.some((c) => c.held)
  const label = held && state !== "changes_requested" ? HELD_LABEL : REVIEW_LABELS[state]

  return { state, held, label, variant: held && state !== "changes_requested" ? ("ochre" as const) : REVIEW_BADGES[state] }
}

const DOTS = { ochre: "bg-ochre", moss: "bg-moss", destructive: "bg-destructive", outline: "bg-control", default: "bg-primary", secondary: "bg-control", sea: "bg-primary" }

/** The review state as a badge on an agenda row; nothing for a post that was never shared. */
export const ReviewBadge = (props: { copies: Copies; /** Shortens the label with an ellipsis where the row is too narrow for it. */ truncate?: boolean }) => {
  const r = () => readout(props.copies)

  return (
    <Show when={r().label}>
      <Badge variant={r().variant} class={props.truncate ? "block! min-w-0 shrink! truncate leading-5" : undefined} title={r().label} data-testid="review-badge" data-review={r().state} data-held={r().held ? "true" : "false"}>{r().label}</Badge>
    </Show>
  )
}

/** The same, as a dot where a badge would not fit: a calendar block. The words are in its title and for screen readers. */
export const ReviewDot = (props: { copies: Copies }) => {
  const r = () => readout(props.copies)

  return (
    <Show when={r().label}>
      <span class={`size-2 shrink-0 rounded-full ${DOTS[r().variant]}`} title={r().label} data-testid="review-badge" data-review={r().state} data-held={r().held ? "true" : "false"}>
        <span class="sr-only">{r().label}</span>
      </span>
    </Show>
  )
}
