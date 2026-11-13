import type { Channel } from "@j-post/domain/api"
import type { JSX } from "@solidjs/web"
import { createSignal, For, Show } from "solid-js"
import { channelName, NETWORK_COLORS } from "../format.ts"
import { NETWORK_LOGOS } from "./network-logos.ts"

/** What is shown of an account; a `Channel` fits. */
export type AccountChannel = Pick<Channel, "network" | "avatarUrl" | "handle" | "displayName">

/** Avatar and network badge, in px. `xs` is a calendar card's mark: under 24px a face is unreadable, so it is the network's logo alone. `sm` sits in dense rows and stacks, `md` leads a row. */
const SIZES = {
  xs: { avatar: 20, badge: 0, glyph: 12, text: "t-micro" },
  sm: { avatar: 24, badge: 14, glyph: 9, text: "t-micro" },
  md: { avatar: 32, badge: 16, glyph: 10, text: "t-meta" },
} as const

export type AccountSize = keyof typeof SIZES

const initialOf = (c: AccountChannel) => (Array.from(c.displayName?.trim() || c.handle.replace(/^@/, ""))[0] ?? "?").toUpperCase()

/**
 * An account as a person sees it: its picture (or, with none or one that fails to load, its initial on a disc tinted
 * with the network colour) and the network's logo as a badge at the bottom right. Say which network an account is on
 * with this; `AccountMark` is for a network that has no account in the picture. `decorative` hides it from assistive
 * tech when the account's name is written beside it.
 */
export const Avatar = (props: { readonly channel: AccountChannel; readonly size?: AccountSize; readonly decorative?: boolean }) => {
  const size = () => SIZES[props.size ?? "md"]
  // The address that failed, so a new one gets a fresh try.
  const [failed, setFailed] = createSignal<string | null>(null)
  const colour = () => NETWORK_COLORS[props.channel.network]
  const picture = () => (props.channel.avatarUrl !== failed() ? props.channel.avatarUrl : null)

  // `xs` has no photo and no badge: the logo is the whole mark, on a disc tinted with the network colour.
  const logoOnly = () => size().badge === 0

  return (
    <span
      class="relative inline-flex shrink-0"
      style={{ width: `${size().avatar}px`, height: `${size().avatar}px` }}
      role={props.decorative ? undefined : "img"}
      aria-label={props.decorative ? undefined : channelName(props.channel)}
      aria-hidden={props.decorative ? "true" : undefined}
    >
      <Show
        when={!logoOnly()}
        fallback={
          <span
            class="flex size-full items-center justify-center rounded-full ring-1 ring-foreground/10 ring-inset"
            style={{ background: `color-mix(in srgb, ${colour()} 14%, var(--color-card))`, color: colour() }}
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" width={size().glyph} height={size().glyph} fill="currentColor">
              <path d={NETWORK_LOGOS[props.channel.network]} />
            </svg>
          </span>
        }
      >
        <Show
          when={picture()}
          fallback={
            <span
              class={`flex size-full items-center justify-center rounded-full font-semibold text-foreground ring-1 ring-foreground/10 ring-inset ${size().text}`}
              // The badge takes the lower right; the initial is centred in what is left.
              style={{ background: `color-mix(in srgb, ${colour()} 18%, var(--color-card))`, "padding-right": `${size().badge / 2}px`, "padding-bottom": `${size().badge / 2}px` }}
              aria-hidden="true"
            >
              {initialOf(props.channel)}
            </span>
          }
        >
          {(url) => <img src={url()} alt="" loading="lazy" decoding="async" width={size().avatar} height={size().avatar} class="size-full rounded-full object-cover" onError={() => setFailed(url())} />}
        </Show>
        <span
          class="absolute right-0 bottom-0 flex items-center justify-center rounded-full text-white ring-2 ring-card"
          style={{ width: `${size().badge}px`, height: `${size().badge}px`, background: colour() }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" width={size().glyph} height={size().glyph} fill="currentColor">
            <path d={NETWORK_LOGOS[props.channel.network]} />
          </svg>
        </span>
      </Show>
    </span>
  )
}

/**
 * An account in a row: the avatar, then its words. `label` writes the handle; `children` write anything else (a name over a handle).
 * The text column takes the room that is left and truncates, so put the full text in a `title`.
 */
export const Account = (props: { readonly channel: AccountChannel; readonly size?: AccountSize; readonly label?: boolean; readonly children?: JSX.Element; readonly class?: string }) => (
  <span class={`inline-flex min-w-0 items-center gap-2.5 ${props.class ?? ""}`}>
    <Avatar channel={props.channel} size={props.size} decorative={props.label === true || props.children !== undefined} />
    <Show when={props.children ?? props.label}>
      <span class="min-w-0 flex-1 truncate" title={props.children === undefined ? props.channel.handle : undefined} data-essential>
        {props.children ?? props.channel.handle}
      </span>
    </Show>
  </span>
)

/**
 * A row's recipients as one set: a 20px network logo per account (up to 3, 4px apart, never overlapping), then the first handle and "+N"
 * for the rest, so one count names one set. A phone's footer has no room for the handle, so it shows the logos and any logos left out.
 * Photos belong where an account is the subject (`Avatar`, `Account`).
 */
export const AccountSet = (props: { readonly channels: ReadonlyArray<AccountChannel> }) => {
  const shown = () => props.channels.slice(0, 3)
  const several = () => props.channels.length > 1

  return (
    <Show when={props.channels.length > 0}>
      <span class="t-meta inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground" role="group" aria-label={props.channels.map(channelName).join(", ")}>
        <span class="inline-flex shrink-0 items-center gap-1">
          <For each={shown()}>{(c) => <Avatar channel={c} size="xs" decorative />}</For>
          <Show when={props.channels.length > 3}><span class="tabular-nums md:hidden" aria-hidden="true">+{props.channels.length - 3}</span></Show>
        </span>
        <span class={`min-w-0 break-words ${several() ? "max-md:hidden" : ""}`} data-essential>
          {props.channels[0]!.handle}
          <Show when={several()}>{" "}<span class="whitespace-nowrap tabular-nums" aria-hidden="true">+{props.channels.length - 1}</span></Show>
        </span>
      </span>
    </Show>
  )
}

/** Up to `max` avatars overlapping by 6px, then "+N" in text for the rest; one label names every handle. */
export const AccountStack = (props: { readonly channels: ReadonlyArray<AccountChannel>; readonly size?: AccountSize; readonly max?: number }) => {
  const max = () => props.max ?? 3
  const shown = () => props.channels.slice(0, max())
  const more = () => props.channels.length - shown().length

  return (
    <Show when={props.channels.length > 0}>
      <span class="inline-flex shrink-0 items-center" role="group" aria-label={props.channels.map(channelName).join(", ")}>
        <For each={shown()}>{(c, i) => <span class={i() > 0 ? "flex -ml-1.5" : "flex"}><Avatar channel={c} size={props.size} decorative /></span>}</For>
        <Show when={more() > 0}>
          {/* Text, not a pill: a pill says "state". */}
          <span class="t-meta ml-1 tabular-nums text-muted-foreground" aria-hidden="true">+{more()}</span>
        </Show>
      </span>
    </Show>
  )
}
