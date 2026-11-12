import type { Publication } from "@j-post/domain/api"
import { HELD_LABEL, REVIEW_BADGES, REVIEW_LABELS, STATE_BADGES, STATE_LABELS, worstState } from "../format.ts"
import { Show } from "solid-js"
import { Badge, type BadgeVariant, StateDot } from "../ui/badge.tsx"

type Copies = ReadonlyArray<Pick<Publication, "held" | "review" | "state">>

const isFailing = (c: Pick<Publication, "state">) => c.state === "failed" || c.state === "unconfirmed"

/**
 * The one chip a post carries: Scheduled, Publishing, Published, Failed ("1 of
 * 3 failed"), Unconfirmed or Needs approval. A failure, work in flight and a
 * published post speak for themselves; a post still to go out says what its
 * review says, a copy held for approval first, except after a reviewer asked
 * for changes, which tells more.
 */
interface Chip {
  readonly label: string
  readonly variant: BadgeVariant
  readonly review: boolean
}

const chipOf = (copies: Copies): Chip => {
  const state = worstState(copies)
  const failing = copies.filter(isFailing)

  if (failing.length > 0) {
    const word = state === "unconfirmed" && failing.every((c) => c.state === "unconfirmed") ? "unconfirmed" : "failed"
    const label = copies.length === 1 ? (word === "failed" ? "Failed" : "Unconfirmed") : `${failing.length} of ${copies.length} ${word}`

    return { label, variant: STATE_BADGES[state], review: false }
  }

  if (state !== "scheduled") return { label: STATE_LABELS[state], variant: STATE_BADGES[state], review: false }
  const review = copies[0]?.review ?? "none"

  if (copies.some((c) => c.held) && review !== "changes_requested") return { label: HELD_LABEL, variant: "held", review: true }

  return review === "none" ? { label: STATE_LABELS.scheduled, variant: STATE_BADGES.scheduled, review: false } : { label: REVIEW_LABELS[review], variant: REVIEW_BADGES[review], review: true }
}

/** The chip's state as its dot alone, named by the chip's label: what a card carries when the state needs no word. */
export const PostStatusDot = (props: { copies: Copies }) => (
  <span class="inline-flex shrink-0" role="img" aria-label={chipOf(props.copies).label} title={chipOf(props.copies).label}>
    <StateDot variant={chipOf(props.copies).variant} />
  </span>
)

/** The post's state as a chip, on a calendar block or an agenda row. `truncate` shortens the label with an ellipsis where the row is too narrow for it; `quiet` draws nothing for a plain Scheduled post, whose dot and edge already say so. */
export const PostChip = (props: { copies: Copies; truncate?: boolean; quiet?: boolean }) => {
  const chip = () => chipOf(props.copies)
  const review = () => props.copies[0]?.review ?? "none"

  return (
    <Show when={!props.quiet || chip().variant !== STATE_BADGES.scheduled || chip().review}>
    <Badge
      variant={chip().variant}
      class={props.truncate ? "min-w-0 shrink!" : undefined}
      title={chip().label}
      data-testid={chip().review ? "review-badge" : "state-chip"}
      data-review={review()}
      data-held={props.copies.some((c) => c.held) ? "true" : "false"}
    >
      {chip().label}
    </Badge>
    </Show>
  )
}
