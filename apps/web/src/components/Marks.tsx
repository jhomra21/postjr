import type { Publication } from "@j-post/domain/api"
import type { Network } from "@j-post/domain/networks"
import { NETWORK_COLORS, NETWORK_GLYPHS, NETWORK_LABELS, STATE_LABELS } from "../format.ts"

/** A ferry seen from the side, on one wave: the product mark. */
export const FerryMark = (props: { size?: number }) => (
  <svg viewBox="0 0 28 28" width={props.size ?? 26} height={props.size ?? 26} aria-hidden="true" class="shrink-0">
    <rect x="15" y="6" width="3.2" height="5" rx=".6" fill="var(--color-destructive)" />
    <rect x="7.5" y="10" width="13" height="5" rx="1" fill="var(--color-primary)" />
    <path d="M4 16h20l-2.6 4.5H6.6z" fill="var(--color-foreground)" />
    <path d="M1.5 24c2.1 0 2.1-2 4.2-2s2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2 2.1-2 4.2-2 2.1 2 4.2 2" fill="none" stroke="var(--color-primary)" stroke-width="1.5" stroke-linecap="round" />
  </svg>
)

/** A network letter in a pale tint of the network's own colour: identity, not status. `off` is a network with no account connected. */
export const AccountMark = (props: { network: Network; size?: number; off?: boolean }) => {
  const size = () => props.size ?? 20
  const colour = () => NETWORK_COLORS[props.network]
  /** An "off" mark (an account not connected) keeps the dashed outline alone, without the network's colour. */
  const tint = () => (props.off ? undefined : { background: `color-mix(in srgb, ${colour()} 16%, var(--color-card))`, color: `color-mix(in srgb, ${colour()} 70%, var(--color-foreground))` })

  return (
    <span
      class={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${props.off ? "border border-dashed border-control text-muted-foreground" : ""}`}
      style={{
        width: `${size()}px`,
        height: `${size()}px`,
        "font-size": `${size() * 0.5}px`,
        ...tint(),
      }}
      title={NETWORK_LABELS[props.network]}
    >
      {NETWORK_GLYPHS[props.network]}
    </span>
  )
}

/** A small dot in the network's colour, for a calendar cell. */
export const NetworkDot = (props: { network: Network }) => (
  <i class="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: NETWORK_COLORS[props.network] }} />
)

const RING: Partial<Record<Publication["state"], string>> = {
  published: "ring-2 ring-moss",
  failed: "ring-2 ring-destructive",
  unconfirmed: "ring-2 ring-destructive",
  claimed: "ring-2 ring-ochre",
  publishing: "ring-2 ring-ochre",
  processing: "ring-2 ring-ochre",
}

/** A copy's account mark, ringed in the copy's state colour; a scheduled copy has no ring. */
export const CopyMark = (props: { publication: Publication; size?: number }) => (
  <span class={`inline-flex rounded-full ${RING[props.publication.state] ?? ""}`} title={`${props.publication.handle} · ${STATE_LABELS[props.publication.state]}`}>
    <AccountMark network={props.publication.network} size={props.size ?? 16} />
  </span>
)
