import type { Channel } from "@postjr/domain/api"
import { COMMENTS, PART_COUNTS, sendsParts, X_COMMUNITY_PROBLEM, xCommunityIdOf } from "@postjr/domain/networks"
import type { JSX } from "@solidjs/web"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { type Draft, isPhotoPost, mediaOf } from "../../compose/draft.ts"
import { choiceOf, REST_CHOICES, type Timing } from "../../compose/timing.ts"
import { channelName, NETWORK_LABELS } from "../../format.ts"
import { Button, buttonVariants } from "../../ui/button.tsx"
import { Input, inputClass } from "../../ui/input.tsx"
import { closeMenu, Popover, PopoverContent, PopoverTrigger } from "../../ui/popover.tsx"
import { Avatar } from "../Account.tsx"
import { Icon } from "../Icons.tsx"
import { tiktokDraft, type TikTokDraft, tiktokIssues, TikTokPanel } from "../TikTokSettings.tsx"
import { youtubeDraft, type YouTubeDraft, youtubeIssues, YouTubePanel } from "../YouTubeSettings.tsx"

/** The chip's width (44px) plus its 6px inset and a 6px gap, in px. */
const CHIP_ROOM = 56

/** `field-sizing: content` measures an empty field's placeholder as one line, so on a phone its wrapped second line was clipped; the floor is the padding plus two lines. */
export const bodyClass = "t-input block min-h-[calc(2lh+1.75rem)] w-full resize-none bg-transparent px-4 pt-4 pb-3 outline-none [field-sizing:content] placeholder:text-faint"

const tabClass = (on: boolean) =>
  `t-meta relative inline-flex h-8 [@media(hover:none)]:h-11 max-w-[220px] shrink-0 snap-start items-center gap-1.5 rounded-field px-2.5 font-medium ${on ? "bg-sea-soft text-primary" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`

/** The one sign of an account's own text: tabs, the heading over the editor and the previews all show it. */
export const CustomMark = () => <i class="size-1.5 shrink-0 rounded-full bg-ochre" aria-hidden="true" />

/**
 * Names the text the editor holds, so a reader never has to guess whether a keystroke reaches every account, and
 * holds the one way to give an account its own text: "Customize per account" lists the chosen accounts.
 */
export const CopyHeading = (props: {
  channel: Channel | undefined
  custom: boolean
  channels: ReadonlyArray<Channel>
  overrides: Draft["overrides"]
  mediaOverrides: Draft["mediaOverrides"]
  onCustomize: (id: string) => void
  /** The post's own actions, at the end of the header. */
  children?: JSX.Element
}) => (
  <div class="flex flex-wrap items-center gap-x-2 pt-1.5 pr-2 pl-4">
    <h3 class="t-meta flex min-w-0 items-center gap-1.5 font-semibold" data-testid="copy-heading">
      <Show when={props.channel && props.custom} fallback="Shared copy">
        <CustomMark />
        {NETWORK_LABELS[props.channel!.network]} · custom copy
      </Show>
    </h3>
    <Popover>
      <PopoverTrigger class={buttonVariants({ variant: "ghost", size: "sm", class: "ml-auto shrink-0 gap-1 max-md:px-1" })} disabled={props.channels.length === 0}>
        Customize per account
        {/* Dropped on a phone, where the chevron would push the post actions onto a line of their own. */}
        <Icon name="chevron" class="size-4 text-muted-foreground max-md:hidden" />
      </PopoverTrigger>
      <PopoverContent align="end" role="menu" aria-label="Customize per account" class="min-w-56">
        <For each={props.channels}>
          {(c) => (
            <button
              role="menuitem"
              type="button"
              class="t-body flex h-8 w-full items-center gap-2 rounded-field px-2.5 text-left hover:bg-accent focus-visible:bg-accent [@media(pointer:coarse)]:h-11"
              onClick={(e) => {
                closeMenu(e.currentTarget)
                props.onCustomize(c.id)
              }}
            >
              <Avatar channel={c} size="sm" decorative />
              <span class="min-w-0 truncate">{channelName(c)}</span>
              <Show when={props.overrides[c.id] !== undefined || props.mediaOverrides[c.id] !== undefined}><CustomMark /><span class="sr-only">Custom copy</span></Show>
            </button>
          )}
        </For>
      </PopoverContent>
    </Popover>
    {props.children}
  </div>
)

/** Where a key sends the selection, from the selected tab's index among `count` tabs. */
const TAB_KEYS = new Map<string, (at: number, count: number) => number>([
  ["ArrowRight", (at, count) => (at + 1) % count],
  ["ArrowLeft", (at, count) => (at - 1 + count) % count],
  ["Home", () => 0],
  ["End", (_, count) => count - 1],
])

/**
 * Shared, then one tab per account that has text of its own (or settings of its own, like TikTok's), and the account
 * being edited. A dot marks an own copy and TikTok or YouTube choices still missing. No tabs while nothing is customized.
 */
export const CopyTabs = (props: {
  channels: ReadonlyArray<Channel>
  /** The tab's account; undefined while Shared shows. */
  copyId: () => string | undefined
  onTab: (id: string) => void
  overrides: Draft["overrides"]
  mediaOverrides: Draft["mediaOverrides"]
  tiktok: Draft["tiktok"]
  youtube: Draft["youtube"]
  xCommunity: Draft["xCommunity"]
  later: Draft["later"]
}) => {
  const current = () => props.copyId() ?? "all"
  const tabs = createMemo(() => props.channels.filter((c) => props.overrides[c.id] !== undefined || props.mediaOverrides[c.id] !== undefined || props.xCommunity[c.id] !== undefined || props.later[c.id] !== undefined || c.network === "tiktok" || c.network === "youtube" || c.id === props.copyId()))

  /** Networks with more than one tabbed account: only those tabs need the handle to tell them apart. */
  const shared = createMemo(() => {
    const seen = new Set<string>()

    return new Set(tabs().flatMap((c) => (seen.has(c.network) ? [c.network] : (seen.add(c.network), []))))
  })

  // Arrows, Home and End select and focus a tab; only the selected one is a tab stop.
  const onKeyDown = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const ids = ["all", ...tabs().map((c) => c.id)]
    const at = ids.indexOf(current())

    const move = TAB_KEYS.get(e.key)

    if (!move) return
    const next = move(at, ids.length)
    e.preventDefault()
    props.onTab(ids[next]!)
    e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus()
  }

  // How many tabs are not wholly in view on the right; read when the row is laid out, when it scrolls and when the accounts change, never on a timer.
  const [hidden, setHidden] = createSignal(0)
  let row: HTMLElement | undefined

  /** On touch the "+N" chip sits over the row's right end, so that much of the row is not room for a tab. */
  const reserve = () => (matchMedia("(pointer:coarse)").matches ? CHIP_ROOM : 0)

  const measure = () => {
    if (!row) return
    const edge = row.getBoundingClientRect().right - reserve()
    setHidden([...row.querySelectorAll<HTMLElement>("[role=tab]")].filter((tab) => tab.getBoundingClientRect().right > edge + 1).length)
  }

  const observer = new ResizeObserver(measure)
  onCleanup(() => observer.disconnect())

  const watch = (el: HTMLElement) => {
    row = el
    observer.observe(el)
  }

  // The row's own size does not change when a font loads or a tab is added; its tabs' sizes do.
  createEffect(() => tabs().map((c) => c.id).join(), () => {
    row?.querySelectorAll("[role=tab]").forEach((tab) => observer.observe(tab))
    measure()
  })

  // A picked version scrolls into view, so a phone never leaves the selected tab behind the edge.
  createEffect(current, () => {
    const tab = row?.querySelector<HTMLElement>("[aria-selected=true]")

    if (!row || !tab) return
    const [bounds, at] = [row.getBoundingClientRect(), tab.getBoundingClientRect()]
    const right = bounds.right - reserve()
    const by = at.left < bounds.left ? at.left - bounds.left - 6 : at.right > right ? at.right - right + 6 : 0

    if (by !== 0) row.scrollBy({ left: by })
  })

  // Tabs pad 10px inside, so 6px here puts their labels on the text's 16px inset. The row scrolls rather than wrapping, its edge fading while more sits behind it. On touch a "+N" chip sits over the row's right end, which is padded (pr-14) so the last tab scrolls clear of it, and the row fades out 16px before the chip so no tab is cut under it.
  return <Show when={tabs().length > 0}><div class="relative">
  <div
    ref={watch}
    role="tablist"
    aria-label="Copy"
    class={`flex min-w-0 snap-x gap-1.5 overflow-x-auto px-1.5 pt-1 pb-1 [scrollbar-width:none] [@media(pointer:coarse)]:pr-14 ${hidden() > 0 ? "[mask-image:linear-gradient(to_right,#000_calc(100%-32px),transparent)] [@media(pointer:coarse)]:[mask-image:linear-gradient(to_right,#000_calc(100%-72px),transparent_calc(100%-56px))]" : ""}`}
    onScroll={measure}
    onKeyDown={onKeyDown}
  >
    <button class={tabClass(props.copyId() === undefined)} type="button" role="tab" tabindex={current() === "all" ? 0 : -1} aria-selected={props.copyId() === undefined ? "true" : "false"} onClick={() => props.onTab("all")}>
      Shared
    </button>
    <For each={tabs()}>
      {(c) => (
        <button class={tabClass(props.copyId() === c.id)} type="button" role="tab" title={c.handle} tabindex={current() === c.id ? 0 : -1} aria-selected={props.copyId() === c.id ? "true" : "false"} onClick={() => props.onTab(c.id)}>
          <Avatar channel={c} size="sm" decorative />
          <span class="shrink-0">{NETWORK_LABELS[c.network]}</span>
          <span class={shared().has(c.network) ? "min-w-0 truncate font-normal opacity-80" : "sr-only"}>{c.handle}</span>
          <Show when={props.overrides[c.id] !== undefined || props.mediaOverrides[c.id] !== undefined}>
            <CustomMark />
            <span class="sr-only">Custom copy</span>
          </Show>
          <Show when={c.network === "tiktok" && tiktokIssues(props.tiktok[c.id], false).length > 0}>
            <i class="size-1.5 rounded-full bg-destructive" aria-hidden="true" />
            <span class="sr-only">needs choices</span>
          </Show>
          <Show when={c.network === "youtube" && youtubeIssues(props.youtube[c.id]).length > 0}>
            <i class="size-1.5 rounded-full bg-destructive" aria-hidden="true" />
            <span class="sr-only">needs choices</span>
          </Show>
        </button>
      )}
    </For>
  </div>
  <Show when={hidden() > 0}>
    <button
      class="t-meta absolute top-1 right-1.5 hidden h-11 min-w-11 items-center justify-center rounded-field border border-control bg-card px-2 font-medium tabular-nums whitespace-nowrap [@media(pointer:coarse)]:inline-flex"
      type="button"
      aria-label={`${hidden()} more ${hidden() === 1 ? "version" : "versions"}`}
      onClick={() => row?.scrollBy({ left: row.clientWidth * 0.75, behavior: "smooth" })}
    >
      +{hidden()}
    </button>
  </Show>
  </div></Show>
}

/** One account's tab: its own text once customized (the shared text until then), and the settings that belong to its network. */
export const ChannelCopy = (props: {
  channel: Channel
  draft: Draft
  onOverride: (text: string | null) => void
  onTikTok: (patch: Partial<TikTokDraft>) => void
  onYouTube: (patch: Partial<YouTubeDraft>) => void
  /** An X account's X Community as typed; empty removes it. */
  onXCommunity: (text: string) => void
  /** When this account's later parts go, in place of each part's own; null goes back to the parts' own. */
  onLater: (timing: Timing | null) => void
  /** True starts the account's own media from the shared media; false returns it to the shared media. */
  onOwnMedia: (own: boolean) => void
  /** Moves the account's own media to the shared media. */
  onShareMedia: () => void
  onKeyDown: (e: KeyboardEvent) => void
}) => {
  const override = () => props.draft.overrides[props.channel.id]
  const ownMedia = () => props.draft.mediaOverrides[props.channel.id]

  const xCommunityBad = () => {
    const text = props.draft.xCommunity[props.channel.id]

    return !!text && xCommunityIdOf(text) === null
  }

  return (
    <div class="flex min-h-0 flex-1 flex-col" data-testid={`variant-${props.channel.id}`}>
      <Show
        when={override() !== undefined}
        fallback={
          <div class="min-h-[160px] flex-1 px-4 pt-4 pb-3">
            <p class="t-body whitespace-pre-wrap">{props.draft.body || <span class="text-faint">Nothing yet</span>}</p>
            <div class="mt-3 flex items-center gap-3">
              <Button variant="secondary" type="button" onClick={() => props.onOverride(props.draft.body)}>
                Customize
              </Button>
              <span class="t-meta text-muted-foreground">Posts the text from All accounts.</span>
            </div>
          </div>
        }
      >
        <textarea
          class={bodyClass}
          aria-label={`Text for ${channelName(props.channel)}`}
          value={override()}
          onInput={(e) => props.onOverride(e.currentTarget.value)}
          onKeyDown={props.onKeyDown}
        />
        <div class="px-4 pb-2">
          <button class="t-meta text-muted-foreground underline [@media(pointer:coarse)]:min-h-11" type="button" onClick={() => props.onOverride(null)}>
            Use shared text
          </button>
        </div>
      </Show>
      <div class="t-meta flex flex-wrap items-center gap-x-3 px-4 pb-3 text-muted-foreground" data-testid={`variant-media-${props.channel.id}`}>
        <Show
          when={ownMedia()}
          fallback={
            <>
              <button class="link [@media(pointer:coarse)]:min-h-11" type="button" onClick={() => props.onOwnMedia(true)}>Use different media</button>
              <span>Posts the shared media.</span>
            </>
          }
        >
          {(own) => (
            <>
              <button class="link [@media(pointer:coarse)]:min-h-11" type="button" onClick={() => props.onOwnMedia(false)}>Use shared media</button>
              <Show when={own().length > 0}><button class="link [@media(pointer:coarse)]:min-h-11" type="button" onClick={props.onShareMedia}>Use for all accounts</button></Show>
              <span>{own().length === 0 ? "No media for this account. Attach media to give it its own." : "Only this account gets the media below."}</span>
            </>
          )}
        </Show>
      </div>
      <Show when={sendsParts(props.channel.network) && props.draft.thread.length > 0}>
        <label class="t-meta flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pb-3 text-muted-foreground" data-testid={`later-${props.channel.id}`}>
          {COMMENTS.has(props.channel.network) ? "Send the comments" : "Send the rest"} on {NETWORK_LABELS[props.channel.network]}
          <select
            class={[inputClass, "w-auto! py-1 t-meta! [@media(pointer:coarse)]:h-11"]}
            value={props.draft.later[props.channel.id] ? (choiceOf(props.draft.later[props.channel.id]!) ?? "own") : "same"}
            onChange={(e) => props.onLater(REST_CHOICES.find((c) => c.key === e.currentTarget.value)?.timing ?? null)}
          >
            <option value="same">As set for the post</option>
            <For each={REST_CHOICES.filter((c) => c.key !== "likes" || PART_COUNTS[props.channel.network]?.includes("likes"))}>{(c) => <option value={c.key}>{c.label}</option>}</For>
            <Show when={props.draft.later[props.channel.id] && choiceOf(props.draft.later[props.channel.id]!) === undefined}><option value="own" disabled>Set by the API</option></Show>
          </select>
        </label>
      </Show>
      <Show when={props.channel.network === "x"}>
        <div class="px-4 pb-3" data-testid={`x-community-${props.channel.id}`}>
          <label class="label" for={`x-community-field-${props.channel.id}`}>X Community</label>
          <Input
            id={`x-community-field-${props.channel.id}`}
            class="mt-1"
            placeholder="Community link or number"
            value={props.draft.xCommunity[props.channel.id] ?? ""}
            aria-invalid={xCommunityBad() ? "true" : undefined}
            aria-describedby={`x-community-help-${props.channel.id}`}
            onInput={(e) => props.onXCommunity(e.currentTarget.value)}
          />
          <p id={`x-community-help-${props.channel.id}`} class={`t-meta mt-1 ${xCommunityBad() ? "text-rust-ink" : "text-muted-foreground"}`}>
            {xCommunityBad() ? X_COMMUNITY_PROBLEM : "Every post from this account goes to this community. Leave empty to post to your followers."}
          </p>
        </div>
      </Show>
      <Show when={props.channel.network === "tiktok"}>
        <div class="px-4 pb-3">
          <TikTokPanel
            channel={props.channel}
            draft={props.draft.tiktok[props.channel.id] ?? tiktokDraft()}
            videoMs={mediaOf(props.draft, props.channel.id).find((m) => m.kind === "video")?.durationMs ?? null}
            photo={isPhotoPost(props.draft, props.channel.id)}
            onChange={props.onTikTok}
          />
        </div>
      </Show>
      <Show when={props.channel.network === "youtube"}>
        <div class="px-4 pb-3">
          <YouTubePanel draft={props.draft.youtube[props.channel.id] ?? youtubeDraft()} onChange={props.onYouTube} />
        </div>
      </Show>
    </div>
  )
}
