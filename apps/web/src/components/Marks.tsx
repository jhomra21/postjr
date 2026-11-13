import type { Publication } from "@postjr/domain/api"
import type { Network } from "@postjr/domain/networks"
import { NETWORK_COLORS, NETWORK_LABELS, type ShownState, shownState, STATE_LABELS } from "../format.ts"
import { FACEBOOK_LOGO, NETWORK_LOGOS } from "./network-logos.ts"

/** A ferry seen from the side, on one wave: the product mark. */
export const FerryMark = (props: { size?: number }) => (
  <svg viewBox="0 0 28 28" width={props.size ?? 26} height={props.size ?? 26} aria-hidden="true" class="shrink-0">
    <rect x="15" y="6" width="3.2" height="5" rx=".6" fill="var(--color-destructive)" />
    <rect x="7.5" y="10" width="13" height="5" rx="1" fill="var(--color-primary)" />
    <path d="M4 16h20l-2.6 4.5H6.6z" fill="var(--color-foreground)" />
    <path d="M1.5 24c2.1 0 2.1-2 4.2-2s2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2" fill="none" stroke="var(--color-primary)" stroke-width="1.5" stroke-linecap="round" />
  </svg>
)

/**
 * Smallest logo drawn: below this a network reads as a blob. Its paths fill 3/4 of the box, so 14px gives a ~10px
 * logo, the cap height of the 13px text it sits beside; at 16px the logo ran 2px under the baseline and looked low.
 */
const MIN_GLYPH = 14
const MIN_DISC_GLYPH = 16

/**
 * The network's one-colour logo: identity, not status. Under 24px it is the bare logo (never under 14px);
 * from 24px up it sits in a pale disc of the network colour. `off` is a network with no account connected.
 */
export const AccountMark = (props: { network: Network | "facebook"; size?: number; off?: boolean }) => {
  const size = () => props.size ?? 20
  const disc = () => size() >= 24
  const glyph = () => (disc() ? Math.max(MIN_DISC_GLYPH, Math.round(size() * 0.6)) : Math.max(MIN_GLYPH, size()))
  // Facebook only appears as "Coming soon", so it is always the quiet colour.
  const off = () => props.off || props.network === "facebook"
  const colour = () => (props.network === "facebook" || off() ? "var(--color-muted-foreground)" : NETWORK_COLORS[props.network])
  const label = () => (props.network === "facebook" ? "Facebook" : NETWORK_LABELS[props.network])

  return (
    <span
      role="img"
      aria-label={label()}
      class="inline-flex shrink-0 items-center justify-center rounded-full"
      style={{
        width: `${disc() ? size() : glyph()}px`,
        height: `${disc() ? size() : glyph()}px`,
        color: colour(),
        background: disc() && !off() ? `color-mix(in srgb, ${colour()} 14%, var(--color-card))` : undefined,
      }}
      title={label()}
    >
      <svg viewBox="0 0 24 24" width={glyph()} height={glyph()} fill="currentColor" aria-hidden="true">
        <path d={props.network === "facebook" ? FACEBOOK_LOGO : NETWORK_LOGOS[props.network]} />
      </svg>
    </span>
  )
}

const RING: Partial<Record<ShownState, string>> = {
  published: "ring-2 ring-moss",
  failed: "ring-2 ring-destructive",
  unconfirmed: "ring-2 ring-destructive",
  claimed: "ring-2 ring-primary",
  publishing: "ring-2 ring-primary",
  processing: "ring-2 ring-primary",
}

/** A copy's account mark, ringed in the copy's state colour; a scheduled copy has no ring. */
export const CopyMark = (props: { publication: Publication; size?: number }) => (
  <span class={`inline-flex rounded-full ${RING[shownState(props.publication)] ?? ""}`} title={`${props.publication.handle} · ${STATE_LABELS[shownState(props.publication)]}`}>
    <AccountMark network={props.publication.network} size={props.size ?? 16} />
  </span>
)
