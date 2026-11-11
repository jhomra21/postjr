import type { Publication } from "@j-post/domain/api"
import { HELD_LABEL, REVIEW_BADGES, REVIEW_LABELS, STATE_BADGES, STATE_LABELS, worstState } from "../format.ts"
import { Badge, type BadgeVariant } from "../ui/badge.tsx"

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

/** One 12px glyph per chip tint, drawn in the tint's text colour: what a block too narrow for the chip's word shows instead. */
const GLYPHS: Record<BadgeVariant, { readonly colour: string; readonly path: string }> = {
  default: { colour: "text-primary", path: "M3 8h.01M8 8h.01M13 8h.01" },
  secondary: { colour: "text-muted-foreground", path: "M3 8.5l3 3 7-7" },
  sea: { colour: "text-primary", path: "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3.2l2.2 1.3" },
  ochre: { colour: "text-ochre-ink", path: "M3 8h.01M8 8h.01M13 8h.01" },
  held: { colour: "text-ochre-ink", path: "M6 3.5v9M10 3.5v9" },
  moss: { colour: "text-moss-ink", path: "M3 8.5l3 3 7-7" },
  destructive: { colour: "text-rust-ink", path: "M8 3v6M8 12.5h.01" },
  outline: { colour: "text-muted-foreground", path: "M4 4l8 8M12 4l-8 8" },
}

/** The chip's meaning as a 12px icon with the chip's label as its name. */
export const PostStatusIcon = (props: { copies: Copies }) => {
  const chip = () => chipOf(props.copies)
  const glyph = () => GLYPHS[chip().variant]

  return (
    <svg
      viewBox="0 0 16 16"
      role="img"
      aria-label={chip().label}
      class={`size-3 shrink-0 fill-none stroke-current stroke-[2] [stroke-linecap:round] [stroke-linejoin:round] ${glyph().colour}`}
    >
      <title>{chip().label}</title>
      <path d={glyph().path} />
    </svg>
  )
}

/** The post's state as a chip, on a calendar block or an agenda row. `truncate` shortens the label with an ellipsis where the row is too narrow for it. */
export const PostChip = (props: { copies: Copies; truncate?: boolean }) => {
  const chip = () => chipOf(props.copies)
  const review = () => props.copies[0]?.review ?? "none"

  return (
    <Badge
      variant={chip().variant}
      class={props.truncate ? "block! min-w-0 shrink! truncate leading-5" : undefined}
      title={chip().label}
      data-testid={chip().review ? "review-badge" : "state-chip"}
      data-review={review()}
      data-held={props.copies.some((c) => c.held) ? "true" : "false"}
    >
      {chip().label}
    </Badge>
  )
}
