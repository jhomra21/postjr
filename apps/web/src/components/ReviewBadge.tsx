import type { Publication } from "@postjr/domain/api"
import { HELD_LABEL, REVIEW_BADGES, REVIEW_LABELS, STATE_BADGES, worstLabel, worstState } from "../format.ts"
import { Badge, type BadgeVariant } from "../ui/badge.tsx"

type Copies = ReadonlyArray<Pick<Publication, "held" | "review" | "state" | "deletion" | "betweenParts" | "inbox" | "network" | "sendsAsDraft" | "replacedBy">>

const isFailing = (c: Pick<Publication, "state">) => c.state === "failed" || c.state === "unconfirmed"

/**
 * The one chip a post carries: Scheduled, Publishing, Published, Failed ("1 of
 * 3 failed"), Unconfirmed or Awaiting approval. A failure, work in flight and a
 * published post speak for themselves; a post still to go out says what its
 * review says, a copy held for approval first, except after a reviewer asked
 * for changes, which tells more.
 */
interface Chip {
  readonly label: string
  /** The word a week card's 150px header has room for beside the time when the full label is longer; `label` stays in the tooltip. Review states have none: they are never shortened. */
  readonly short?: string
  readonly variant: BadgeVariant
  readonly review: boolean
}

const chipOf = (copies: Copies): Chip => {
  const state = worstState(copies)
  const failing = copies.filter(isFailing)

  if (failing.length > 0) {
    const word = state === "unconfirmed" && failing.every((c) => c.state === "unconfirmed") ? "unconfirmed" : "failed"
    const label = copies.length === 1 ? (word === "failed" ? "Failed" : "Unconfirmed") : `${failing.length} of ${copies.length} ${word}`

    return { label, short: word === "failed" ? "Failed" : undefined, variant: STATE_BADGES[state], review: false }
  }

  if (state !== "scheduled") return { label: worstLabel(copies), variant: STATE_BADGES[state], review: false }
  const review = copies[0]?.review ?? "none"

  if (copies.some((c) => c.held) && review !== "changes_requested") return { label: HELD_LABEL, variant: "review", review: true }

  return review === "none"
    ? { label: worstLabel(copies), variant: STATE_BADGES.scheduled, review: false }
    : { label: REVIEW_LABELS[review], variant: REVIEW_BADGES[review], review: true }
}

/** Whether the post is waiting on a reviewer (held, awaiting review or changes requested). */
export const inReview = (copies: Copies) => chipOf(copies).review

/** The post's state as a chip, on a calendar block or an agenda row. `truncate` shortens the label with an ellipsis where the row is too narrow for it; `small` is the card's size. */
export const PostChip = (props: { copies: Copies; truncate?: boolean; small?: boolean }) => {
  const chip = () => chipOf(props.copies)
  const review = () => props.copies[0]?.review ?? "none"

  return (
    <Badge
      variant={chip().variant}
      small={props.small}
      class={props.truncate && !(props.small && chip().short) && "min-w-0 shrink!"}
      title={chip().label}
      data-testid={chip().review ? "review-badge" : "state-chip"}
      data-review={review()}
      data-held={props.copies.some((c) => c.held) ? "true" : "false"}
    >
      {(props.small && chip().short) || chip().label}
    </Badge>
  )
}
