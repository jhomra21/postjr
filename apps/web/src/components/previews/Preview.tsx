import type { Channel } from "@j-post/domain/api"
import { createSignal, For, Show } from "solid-js"
import { copyOf, type Draft, issuesOf, rulesOf } from "../../compose/draft.ts"
import { channelName, NETWORK_LABELS } from "../../format.ts"
import { CustomMark } from "../compose/CopyTabs.tsx"
import { Icon } from "../Icons.tsx"
import { AccountMark } from "../Marks.tsx"
import { Carousel, InstagramFrame, MediaGrid, TikTokFrame } from "./PreviewMedia.tsx"

/** Networks whose posts carry a display name over the handle. */
const NAMED = new Set(["bluesky", "mastodon", "x", "fake"])

/** The account's picture, or its network mark when there is none or it does not load. */
const Avatar = (props: { readonly channel: Channel }) => {
  const [broken, setBroken] = createSignal(false)

  return (
    <Show when={!broken() && props.channel.avatarUrl} fallback={<AccountMark network={props.channel.network} size={32} />}>
      {(url) => <img src={url()} alt="" class="size-8 shrink-0 rounded-full object-cover" onError={() => setBroken(true)} />}
    </Show>
  )
}

/**
 * One account's post the way its network shows it: name and handle, the text
 * with its line breaks, the attachments in the network's framing, and the
 * network's counter and problems from the same rules the composer uses. The
 * text is never edited here: "Edit this version" switches the editor to this
 * account's text, and "Reset to shared" returns an own copy to the shared
 * text. Plain text only, no link cards. On a phone it folds to the handle,
 * the network and the counter, and opens to the whole post on a tap.
 */
export const Preview = (props: {
  readonly channel: Channel
  readonly draft: Draft
  readonly collapsible?: boolean
  /** Whether the text is this account's own copy, where the draft's overrides do not say (a reviewer's page holds every version as one). */
  readonly custom?: boolean
  /** Takes the width of its column instead of the 256px card of the canvas row. */
  readonly fill?: boolean
  /** Whether a collapsible card shows the whole post; the parent opens one at a time. */
  readonly open?: boolean
  readonly onToggle?: () => void
  /** Posts the shared text again instead of an own copy. Absent: the card is read-only, as a reviewer sees it. */
  readonly onText?: (text: string | null) => void
  /** Switches the editor to this account's text. */
  readonly onEdit?: () => void
}) => {
  const rules = () => rulesOf(props.channel)
  const text = () => copyOf(props.draft, props.channel.id)
  /** The text without the attached notes, which show as their own sections under it. */
  const shown = () => props.draft.overrides[props.channel.id] ?? props.draft.body
  const edited = () => props.custom ?? props.draft.overrides[props.channel.id] !== undefined
  const left = () => rules().maxChars - rules().length(text())
  const issues = () => (props.onText ? issuesOf(props.channel, props.draft) : [])
  /** What the network takes: a video-only network shows no images. */
  const media = () => props.draft.media.filter((m) => m.kind === "video" || rules().maxImages > 0)

  /** Some networks store the handle with its @ already; Mastodon adds the server. */
  const handle = () => {
    const at = props.channel.handle.startsWith("@") ? props.channel.handle : `@${props.channel.handle}`

    return props.channel.network === "mastodon" && props.channel.instanceDomain ? `${at}@${props.channel.instanceDomain}` : at
  }

  const network = () => props.channel.network
  const open = () => props.open === true
  const folded = () => props.collapsible === true && !open()
  const named = () => NAMED.has(network()) && !props.collapsible

  /** A reviewer reads the post as it will look; what is left to type is the author's business. */
  const counter = (
    <Show when={props.onText}>
      <span class={`tabular-nums ${left() < 0 ? "font-semibold text-rust-ink" : ""}`} data-testid="preview-counter" data-network={network()}>
        {left() < 0 ? `${-left()} over` : `${left()} left`}
      </span>
    </Show>
  )

  const identity = (
    <>
      <Avatar channel={props.channel} />
      <div class="min-w-0 flex-1 leading-tight">
        <Show when={named()}>
          <div class="truncate text-[13px] font-semibold">{props.channel.displayName ?? props.channel.handle}</div>
        </Show>
        <div class={`truncate ${named() ? "text-xs text-muted-foreground" : "text-[13px] font-semibold"}`}>{handle()}</div>
        <Show when={props.collapsible}>
          <div class="flex items-center gap-1.5 text-xs text-muted-foreground">
            {NETWORK_LABELS[network()]}
            <Show when={edited()}><CustomMark /><span class="text-ochre-ink">Custom copy</span></Show>
          </div>
        </Show>
      </div>
    </>
  )

  const body = (
    <textarea
      class="block w-full shrink-0 resize-none bg-transparent px-3 py-2 text-sm leading-snug outline-none [field-sizing:content] placeholder:text-faint"
      aria-label={`Text for ${channelName(props.channel)}`}
      placeholder="Nothing yet"
      value={shown()}
      readonly
    />
  )

  return (
    <article
      class={`flex shrink-0 flex-col rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(31,42,55,.05),0_8px_24px_rgba(31,42,55,.06)] has-[textarea:focus-visible]:border-ring ${props.collapsible || props.fill || !props.onText ? "w-full" : "w-64 max-h-full overflow-y-auto"}`}
      aria-label={`Preview for ${channelName(props.channel)}`}
      data-testid={`preview-${props.channel.id}`}
      data-edited={edited() ? "true" : "false"}
    >
      <header class={`flex shrink-0 items-center gap-2.5 px-3 ${folded() ? "py-2.5 [@media(pointer:coarse)]:py-0" : "pt-3"}`}>
        <Show when={props.collapsible} fallback={identity}>
          <button class="flex min-w-0 flex-1 items-center gap-2.5 text-left [@media(pointer:coarse)]:min-h-11" type="button" aria-expanded={open() ? "true" : "false"} aria-label={`Preview for ${channelName(props.channel)}`} onClick={props.onToggle}>
            {identity}
            <Icon name="chevron" class={open() ? "rotate-180" : ""} />
          </button>
          <Show when={folded() && issues().length > 0}>
            <span class="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
            <span class="sr-only">has problems</span>
          </Show>
        </Show>
        <Show when={props.onText}><span class="shrink-0 text-xs text-muted-foreground">{counter}</span></Show>
      </header>
      <Show when={!folded()}>
        <Show when={network() === "instagram"}>
          <div class="mt-2 shrink-0"><InstagramFrame media={media()} /></div>
          <div class="px-3 pt-2 text-[13px] font-semibold">{props.channel.handle}</div>
        </Show>
        <Show when={network() === "tiktok"}><div class="shrink-0"><TikTokFrame media={media()} /></div></Show>
        {body}
        <For each={props.draft.attachedNotes.map((id) => props.draft.notes.find((note) => note.id === id)).filter((note) => note !== undefined)}>
          {(note) => <section class="mx-3 mb-2 shrink-0 rounded-md border border-rule bg-background px-2 py-1.5 text-xs" aria-label={`From ${note.name}`}><div class="mb-1 font-medium text-muted-foreground">From {note.name}</div><p class="whitespace-pre-wrap text-sm">{note.text}</p></section>}
        </For>
        <Show when={network() === "threads"}><div class="shrink-0"><Carousel media={media()} /></div></Show>
        <Show when={!["instagram", "tiktok", "threads"].includes(network())}><div class="shrink-0"><MediaGrid media={media()} /></div></Show>
        <Show when={issues().length > 0}>
          <div class="space-y-0.5 px-3 pb-2 text-xs text-rust-ink">
            <For each={issues()}>{(issue) => <p>{issue}</p>}</For>
          </div>
        </Show>
        <footer class="mt-auto flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-rule px-3 py-1.5 text-xs text-muted-foreground">
          <AccountMark network={network()} size={14} />
          {NETWORK_LABELS[network()]}
          <Show when={edited() && !props.collapsible}>
            <span class="ml-1 inline-flex items-center gap-1.5 text-ochre-ink"><CustomMark />Custom copy</span>
          </Show>
          <Show when={props.onEdit}>
            <button class="ml-auto rounded-full px-1.5 py-0.5 font-medium text-foreground hover:bg-accent [@media(pointer:coarse)]:min-h-11" type="button" onClick={props.onEdit}>
              Edit this version
            </button>
            <Show when={edited()}>
              <button class="rounded-full bg-ochre-soft px-2 py-0.5 font-medium text-ochre-ink hover:bg-ochre/20 [@media(pointer:coarse)]:min-h-11" type="button" aria-label={`Reset ${props.channel.handle} to the shared text`} onClick={() => props.onText?.(null)}>
                Reset to shared
              </button>
            </Show>
          </Show>
        </footer>
      </Show>
    </article>
  )
}
