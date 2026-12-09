import type { Channel } from "@postjr/domain/api"
import type { JSX } from "@solidjs/web"
import { createSignal, For, Show } from "solid-js"
import { channelName, NETWORK_COLORS } from "../format.ts"
import { YouTubeIcon } from "./Marks.tsx"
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
 * with the network colour) and the network's logo as a badge at the bottom right (YouTube's icon is no badge: it is drawn whole, 20px tall, after the picture). Say which network an account is on
 * with this; `AccountMark` is for a network that has no account in the picture. `decorative` hides it from assistive
 * tech when the account's name is written beside it.
 */
export const Avatar = (props: { readonly channel: AccountChannel; readonly size?: AccountSize; readonly decorative?: boolean }) => {
  const size = () => SIZES[props.size ?? "md"]
  // The address that failed, so a new one gets a fresh try.
  const [failed, setFailed] = createSignal<string | null>(null)
  const colour = () => NETWORK_COLORS[props.channel.network]
  // YouTube's icon keeps its own colours on a plain ground (youtube.com/yt/brand), so it never takes the network tint.
  const youtube = () => props.channel.network === "youtube"
  const picture = () => (props.channel.avatarUrl !== failed() ? props.channel.avatarUrl : null)

  // `xs` has no photo and no badge: the logo is the whole mark, on a disc tinted with the network colour.
  const logoOnly = () => size().badge === 0

  const mark = () => (
    <span
      class="relative inline-flex shrink-0"
      style={{ width: youtube() && logoOnly() ? undefined : `${size().avatar}px`, height: youtube() && logoOnly() ? undefined : `${size().avatar}px` }}
      role={props.decorative ? undefined : "img"}
      aria-label={props.decorative ? undefined : channelName(props.channel)}
      aria-hidden={props.decorative ? "true" : undefined}
    >
      <Show
        when={!logoOnly()}
        fallback={
          <span
            class={`flex size-full items-center justify-center ${youtube() ? "" : "rounded-full ring-1 ring-foreground/10 ring-inset"}`}
            style={{ background: youtube() ? undefined : `color-mix(in srgb, ${colour()} 14%, var(--color-card))`, color: colour() }}
            aria-hidden="true"
          >
            <Show when={!youtube()} fallback={<YouTubeIcon />}>
              <svg viewBox="0 0 24 24" width={size().glyph} height={size().glyph} fill="currentColor">
                <path d={NETWORK_LOGOS[props.channel.network]} />
              </svg>
            </Show>
          </span>
        }
      >
        <Show
          when={picture()}
          fallback={
            <span
              class={`flex size-full items-center justify-center rounded-full font-semibold text-foreground ring-1 ring-foreground/10 ring-inset ${size().text}`}
              // The badge takes the lower right; the initial is centred in what is left (YouTube has no badge).
              style={{ background: `color-mix(in srgb, ${colour()} 28%, var(--color-card))`, ...(!youtube() && { "padding-right": `${size().badge / 2}px`, "padding-bottom": `${size().badge / 2}px` }) }}
              aria-hidden="true"
            >
              {initialOf(props.channel)}
            </span>
          }
        >
          {(url) => <img src={url()} alt="" loading="lazy" decoding="async" width={size().avatar} height={size().avatar} class="size-full rounded-full object-cover" onError={() => setFailed(url())} />}
        </Show>
        <Show when={!youtube()}>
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
      </Show>
    </span>
  )

  // YouTube's icon goes beside the picture, never on it, so the pair is one flex item.
  return (
    <Show when={youtube() && !logoOnly()} fallback={mark()}>
      <span class="inline-flex shrink-0 items-center gap-1.5">
        {mark()}
        <YouTubeIcon />
      </span>
    </Show>
  )
}

/**
 * An account in a row: the avatar, then its words. `label` writes the handle; `children` write anything else (a name over a handle).
 * The text column takes the room that is left and wraps: a handle is never cut, so a long one takes more lines. Only the sidebar, whose
 * rows cannot grow, passes `truncate`: it ends in an ellipsis and the full handle is in a `title`.
 */
export const Account = (props: { readonly channel: AccountChannel; readonly size?: AccountSize; readonly label?: boolean; readonly children?: JSX.Element; readonly class?: string; readonly truncate?: boolean }) => (
  <span class={`inline-flex min-w-0 items-center gap-2.5 ${props.class ?? ""}`}>
    <Avatar channel={props.channel} size={props.size} decorative={props.label === true || props.children !== undefined} />
    <Show when={props.children ?? props.label}>
      <span class={`min-w-0 flex-1 ${props.truncate ? "truncate" : "wrap-anywhere"}`} title={props.truncate && props.children === undefined ? props.channel.handle : undefined} data-essential>
        {props.children ?? props.channel.handle}
      </span>
    </Show>
  </span>
)

/**
 * A row's recipients as one set: a 20px network logo per account (up to 3, 4px apart, never overlapping), then the first handle and "+N"
 * for the rest, so one count names one set, at every width. Inside a container under 130px of content (a week card under 140px wide) it is the
 * logos alone, at most 2, then "+N"; `logosOnly` makes that so at any width (a month cell). `stacked` puts the handle on its own line under
 * the logos (a week card). Photos belong where an account is the subject (`Avatar`, `Account`).
 */
export const AccountSet = (props: { readonly channels: ReadonlyArray<AccountChannel>; readonly logosOnly?: boolean; readonly stacked?: boolean }) => {
  const shown = () => props.channels.slice(0, 3)
  const count = () => props.channels.length

  return (
    <Show when={count() > 0}>
      <span class="t-meta inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground" role="group" aria-label={props.channels.map(channelName).join(", ")}>
        <span class="inline-flex shrink-0 items-center gap-1">
          <For each={shown()}>{(c, i) => <span class={i() < 2 ? "flex" : props.logosOnly ? "hidden" : "flex @max-[130px]:hidden"}><Avatar channel={c} size="xs" decorative /></span>}</For>
          <Show when={count() > 2}><span class={`tabular-nums ${props.logosOnly ? "" : "hidden @max-[130px]:inline"}`} aria-hidden="true">+{count() - 2}</span></Show>
        </span>
        <span class={`min-w-0 wrap-anywhere ${props.stacked ? "basis-full" : ""} ${props.logosOnly ? "hidden" : "@max-[130px]:hidden"}`} data-essential>
          {/* A stacked handle that is too long for its line breaks after the "@", never inside the name or the domain. */}
          <Show when={props.stacked ? /^([^@]+@)(.+)$/.exec(props.channels[0]!.handle) : null} fallback={props.channels[0]!.handle}>{(m) => <>{m()[1]}<wbr />{m()[2]}</>}</Show>
          <Show when={count() > 1}>{" "}<span class="whitespace-nowrap tabular-nums" aria-hidden="true">+{count() - 1}</span></Show>
        </span>
      </span>
    </Show>
  )
}
