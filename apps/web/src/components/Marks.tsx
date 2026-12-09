import type { Publication } from "@postjr/domain/api"
import type { Network } from "@postjr/domain/networks"
import { Show } from "solid-js"
import { NETWORK_COLORS, NETWORK_LABELS, type ShownState, shownState, stateLabel } from "../format.ts"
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

const GITHUB_MARK =
  "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"

/** The sign-in providers' marks, decorative beside the provider's name. GitHub's is one-colour (simple-icons, CC0); Google's "G" keeps its four brand colours. */
export const ProviderMark = (props: { provider: "github" | "google" }) => (
  <svg data-provider={props.provider} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" class="shrink-0">
    {props.provider === "github" ? (
      <path fill="currentColor" d={GITHUB_MARK} />
    ) : (
      <>
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" />
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
      </>
    )}
  </svg>
)

/** YouTube's branding rule (III.F.2a): the icon is never drawn under 20px tall, so no caller can shrink it. */
const MIN_YOUTUBE_ICON_HEIGHT = 20

/**
 * The YouTube icon, as YouTube's brand site supplies it (youtube.com/yt/brand): the red (#FF0000) play button with its white
 * triangle, never recoloured, always on a solid ground. YouTube's branding guidelines allow only the logos they publish, and
 * ask that any logo in an app links to YouTube content; callers that show a video wrap it in a link to that video.
 */
export const YouTubeIcon = (props: { readonly height?: number }) => (
  <svg viewBox="0 0 28.57 20" width={(Math.max(MIN_YOUTUBE_ICON_HEIGHT, props.height ?? 0) * 28.57) / 20} height={Math.max(MIN_YOUTUBE_ICON_HEIGHT, props.height ?? 0)} aria-hidden="true" class="shrink-0" data-testid="youtube-icon">
    <path
      fill="#FF0000"
      d="M27.9727 3.12324C27.6435 1.89323 26.6768 0.926623 25.4468 0.597366C23.2197 2.24288e-07 14.285 0 14.285 0C14.285 0 5.35042 2.24288e-07 3.12323 0.597366C1.89323 0.926623 0.926623 1.89323 0.597366 3.12324C2.24288e-07 5.35042 0 10 0 10C0 10 2.24288e-07 14.6496 0.597366 16.8768C0.926623 18.1068 1.89323 19.0734 3.12323 19.4026C5.35042 20 14.285 20 14.285 20C14.285 20 23.2197 20 25.4468 19.4026C26.6768 19.0734 27.6435 18.1068 27.9727 16.8768C28.5701 14.6496 28.5701 10 28.5701 10C28.5701 10 28.5677 5.35042 27.9727 3.12324Z"
    />
    <path fill="#FFFFFF" d="M11.4253 14.2854L18.8477 10.0004L11.4253 5.71533V14.2854Z" />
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
  const youtube = () => props.network === "youtube"
  // YouTube's icon is never a disc or a glyph: it is drawn whole, 20px tall, whatever the size asked for.
  const disc = () => size() >= 24 && !youtube()
  const glyph = () => (disc() ? Math.max(MIN_DISC_GLYPH, Math.round(size() * 0.6)) : Math.max(MIN_GLYPH, size()))
  // Facebook only appears as an awaiting-approval row, so it is always the quiet colour.
  const off = () => props.off || props.network === "facebook"
  const colour = () => (props.network === "facebook" || off() ? "var(--color-muted-foreground)" : NETWORK_COLORS[props.network])
  const label = () => (props.network === "facebook" ? "Facebook" : NETWORK_LABELS[props.network])

  return (
    <span
      role="img"
      aria-label={label()}
      class={`inline-flex shrink-0 items-center justify-center ${youtube() ? "" : "rounded-full"}`}
      style={{
        // YouTube's icon sets its own size; it keeps its own colours on a plain ground, so it gets no tint and is not greyed when its network is not connected.
        width: youtube() ? undefined : `${disc() ? size() : glyph()}px`,
        height: youtube() ? undefined : `${disc() ? size() : glyph()}px`,
        color: colour(),
        background: youtube() ? "var(--color-card)" : disc() && !off() ? `color-mix(in srgb, ${colour()} 14%, var(--color-card))` : undefined,
      }}
      title={label()}
    >
      <Show
        when={!youtube()}
        fallback={<YouTubeIcon />}
      >
        <svg viewBox="0 0 24 24" width={glyph()} height={glyph()} fill="currentColor" aria-hidden="true">
          <path d={props.network === "facebook" ? FACEBOOK_LOGO : NETWORK_LOGOS[props.network]} />
        </svg>
      </Show>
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
  <span class={`inline-flex rounded-full ${RING[shownState(props.publication)] ?? ""}`} title={`${props.publication.handle} · ${stateLabel(props.publication)}`}>
    <AccountMark network={props.publication.network} size={props.size ?? 16} />
  </span>
)
