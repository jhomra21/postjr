import type { Channel } from "@j-post/domain/api"
import type { JSX } from "@solidjs/web"
import { For, Show } from "solid-js"
import { type Draft, issuesOf, rulesOf } from "../../compose/draft.ts"
import { fittingLength, overBy, statusOf } from "../../compose/preview-status.ts"
import { channelName, NETWORK_LABELS } from "../../format.ts"
import { CustomMark } from "../compose/CopyTabs.tsx"
import { Icon } from "../Icons.tsx"
import { Avatar } from "../Account.tsx"
import { AccountMark } from "../Marks.tsx"
import { Carousel, InstagramFrame, MediaGrid, TikTokFrame } from "./PreviewMedia.tsx"

/** The media's slot: on cards that line up it is one height for every network. */
const Room = (props: { readonly even?: boolean; readonly children: JSX.Element }) => (
  <Show when={props.even} fallback={props.children}>
    <div class="flex h-56 shrink-0 flex-col justify-center overflow-hidden">{props.children}</div>
  </Show>
)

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
  /** A line over the header, such as "Tightest limit · Bluesky". */
  readonly eyebrow?: string
  /** Posts the shared text again instead of an own copy. Absent: the card is read-only, as a reviewer sees it. */
  readonly onText?: (text: string | null) => void
  /** Switches the editor to this account's text. */
  readonly onEdit?: () => void
  /** Gives every attachment the same room whatever the network's framing, so cards side by side end together. */
  readonly evenMedia?: boolean
}) => {
  const rules = () => rulesOf(props.channel)
  /** The text without the attached notes, which show as their own sections under it. */
  const shown = () => props.draft.overrides[props.channel.id] ?? props.draft.body
  const edited = () => props.custom ?? props.draft.overrides[props.channel.id] !== undefined
  const issues = () => (props.onText ? issuesOf(props.channel, props.draft) : [])
  /** What is wrong, said once in the header; numbers live in the editor's footer. A reviewer's card has none. */
  const status = () => (props.onText ? statusOf(props.channel, props.draft) : null)
  const failing = () => status()?.level === "error"

  /** The text split where the network stops taking it, or null while it fits. */
  const split = () => {
    if (!props.onText || overBy(props.channel, props.draft) === 0) return null
    const points = Array.from(shown())
    const lead = points.length - Array.from(shown().trimStart()).length
    const at = lead + fittingLength(props.channel, shown())

    return at >= points.length ? null : { fits: points.slice(0, at).join(""), over: points.slice(at).join("") }
  }

  /** What the network takes: a video-only network shows no images. */
  const media = () => props.draft.media.filter((m) => m.kind === "video" || rules().maxImages > 0)

  /** Some networks store the handle with its @ already; Mastodon adds the server. */
  const handle = () => {
    const at = props.channel.handle.startsWith("@") ? props.channel.handle : `@${props.channel.handle}`

    return props.channel.network === "mastodon" && props.channel.instanceDomain ? `${at}@${props.channel.instanceDomain}` : at
  }

  const network = () => props.channel.network
  const even = () => props.evenMedia === true && props.draft.media.length > 0
  const open = () => props.open === true
  const folded = () => props.collapsible === true && !open()
  /** Every network shows the same header, avatar then name over handle, so cards side by side start alike. A folded phone row is the handle alone. */
  const named = () => !props.collapsible

  const identity = (
    <>
      <Avatar channel={props.channel} decorative />
      <div class="min-w-0 flex-1">
        <Show when={named()}>
          <div class="t-meta truncate font-semibold">{props.channel.displayName ?? props.channel.handle.replace(/^@/, "")}</div>
        </Show>
        <div class={`t-meta truncate ${named() ? "text-muted-foreground" : "font-semibold"}`}>{handle()}</div>
        <Show when={props.collapsible}>
          <div class="t-meta flex items-center gap-1.5 text-muted-foreground">
            {NETWORK_LABELS[network()]}
            <Show when={edited()} fallback={<span>· Shared copy</span>}><CustomMark /><span class="text-ochre-ink">Custom copy</span></Show>
          </div>
        </Show>
      </div>
    </>
  )

  const body = (
    <Show
      when={split()}
      fallback={
        <textarea
          class="t-body block w-full shrink-0 resize-none bg-transparent px-3 py-2 outline-none [field-sizing:content] placeholder:text-faint"
          aria-label={`Text for ${channelName(props.channel)}`}
          placeholder="Nothing yet"
          value={shown()}
          readonly
        />
      }
    >
      {(parts) => (
        <div class="t-body px-3 py-2 wrap-anywhere whitespace-pre-wrap" role="textbox" aria-readonly="true" aria-multiline="true" aria-label={`Text for ${channelName(props.channel)}`}>
          {parts().fits}<mark class="rounded-[3px] bg-rust-soft text-rust-ink">{parts().over}</mark>
        </div>
      )}
    </Show>
  )

  return (
    <article
      class={`flex shrink-0 flex-col rounded-card border bg-card shadow-[0_1px_2px_rgba(31,42,55,.05),0_8px_24px_rgba(31,42,55,.06)] has-[textarea:focus-visible]:border-ring ${failing() ? "border-rust-line" : "border-border"} ${props.collapsible || props.fill || !props.onText ? "w-full" : "w-64 max-h-full overflow-y-auto"}`}
      aria-label={`Preview for ${channelName(props.channel)}`}
      data-testid={`preview-${props.channel.id}`}
      data-edited={edited() ? "true" : "false"}
      data-status={status()?.level ?? "ok"}
    >
      <Show when={props.eyebrow}><div class={`t-meta px-3 pt-2.5 font-medium text-muted-foreground ${failing() ? "rounded-t-card bg-rust-bg" : ""}`}>{props.eyebrow}</div></Show>
      <header class={`flex shrink-0 items-center gap-2.5 px-3 ${folded() ? "py-2.5 [@media(pointer:coarse)]:py-0" : props.eyebrow ? "pt-1.5" : "pt-3"} ${failing() ? `bg-rust-bg pb-2.5 ${props.eyebrow ? "" : "rounded-t-card"}` : ""}`}>
        <Show
          when={props.collapsible}
          fallback={
            <>
              {identity}
              <span class="t-meta inline-flex shrink-0 items-center gap-1.5 font-medium" data-testid="preview-network">
                <AccountMark network={network()} size={16} />
                {NETWORK_LABELS[network()]}
              </span>
            </>
          }
        >
          <button class="flex min-w-0 flex-1 items-center gap-2.5 text-left [@media(pointer:coarse)]:min-h-11" type="button" aria-expanded={open() ? "true" : "false"} aria-label={`Preview for ${channelName(props.channel)}`} onClick={props.onToggle}>
            {identity}
            <Icon name="chevron" class={open() ? "rotate-180" : ""} />
          </button>
          <Show when={folded() && issues().length > 0}>
            <span class="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
            <span class="sr-only">has problems</span>
          </Show>
        </Show>
        <Show when={status()}>
          {(s) => <span class={`t-meta shrink-0 ${s().level === "error" ? "font-semibold text-rust-ink" : "text-ochre-ink"}`} data-testid="preview-status">{s().text}</span>}
        </Show>
      </header>
      <Show when={!folded()}>
        <Show when={network() === "instagram"}>
          <Room even={even()}><div class="mt-2 shrink-0"><InstagramFrame media={media()} /></div></Room>
        </Show>
        <Show when={network() === "tiktok"}><Room even={even()}><div class="shrink-0"><TikTokFrame media={media()} /></div></Room></Show>
        {body}
        <For each={props.draft.attachedNotes.map((id) => props.draft.notes.find((note) => note.id === id)).filter((note) => note !== undefined)}>
          {(note) => <section class="t-meta mx-3 mb-2 shrink-0 rounded-md border border-rule bg-background px-2 py-1.5" aria-label={`From ${note.name}`}><div class="mb-1 font-medium text-muted-foreground">From {note.name}</div><p class="whitespace-pre-wrap">{note.text}</p></section>}
        </For>
        <Show when={network() === "threads"}><Room even={even()}><div class="shrink-0"><Carousel media={media()} /></div></Room></Show>
        <Show when={!["instagram", "tiktok", "threads"].includes(network())}><Room even={even()}><div class="shrink-0"><MediaGrid media={media()} /></div></Room></Show>
        <Show when={issues().length > 0}>
          <div class="t-meta space-y-0.5 px-3 pb-2 text-rust-ink">
            <For each={issues()}>{(issue) => <p>{issue}</p>}</For>
          </div>
        </Show>
        {/* The header names the network beside the author; the footer holds only what an open card can do or say about its copy. */}
        <footer class="t-meta mt-auto flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-rule px-3 py-1.5 text-muted-foreground" hidden={!props.onEdit && (props.collapsible || !edited())}>
          <Show when={!props.collapsible && edited()}>
            <span class="inline-flex items-center gap-1.5 text-ochre-ink"><CustomMark />Custom copy</span>
          </Show>
          <Show when={props.onEdit}>
            <button class="ml-auto rounded-field px-1.5 py-0.5 font-medium text-foreground hover:bg-accent [@media(pointer:coarse)]:min-h-11" type="button" onClick={props.onEdit}>
              Edit this version
            </button>
            <Show when={edited()}>
              <button class="rounded-field bg-ochre-soft px-2 py-0.5 font-medium text-ochre-ink hover:bg-ochre/20 [@media(pointer:coarse)]:min-h-11" type="button" aria-label={`Reset ${props.channel.handle} to the shared text`} onClick={() => props.onText?.(null)}>
                Reset to shared
              </button>
            </Show>
          </Show>
        </footer>
      </Show>
    </article>
  )
}
