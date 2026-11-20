import type { Channel } from "@postjr/domain/api"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { goesAsDraft } from "../../compose/as-draft.ts"
import type { Draft } from "../../compose/draft.ts"
import { NETWORK_LABELS } from "../../format.ts"
import { Avatar } from "../Account.tsx"
import { tiktokIssues } from "../TikTokSettings.tsx"
import { pinterestIssues } from "../PinterestSettings.tsx"
import { redditIssues } from "../RedditSettings.tsx"
import { youtubeChoicesMissing } from "../YouTubeSettings.tsx"
import { DraftMark } from "./DraftMark.tsx"
import { Button } from "../../ui/button.tsx"

const tabClass = (on: boolean) =>
  `t-meta relative inline-flex h-8 [@media(hover:none)]:h-11 max-w-[280px] shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-field px-2.5 font-medium ${on ? "bg-sea-soft text-primary" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`

/** The one sign of an account's own text: tabs, the line under them and the previews all show it. */
export const CustomMark = () => <i class="size-1.5 shrink-0 rounded-full bg-ochre" aria-hidden="true" />

/** Where a key sends the selection, from the selected tab's index among `count` tabs. */
const TAB_KEYS = new Map<string, (at: number, count: number) => number>([
  ["ArrowRight", (at, count) => (at + 1) % count],
  ["ArrowLeft", (at, count) => (at - 1 + count) % count],
  ["Home", () => 0],
  ["End", (_, count) => count - 1],
])

/** The link-styled switches of the line under the tabs. */
const action = "t-meta"

/**
 * One tab per version: "Shared", then each chosen account. A dot and a word mark an account with text or media of
 * its own ("custom") and TikTok, YouTube or Pinterest choices still missing ("needs choices"). The row scrolls rather than wrapping.
 */
const VersionTabs = (props: {
  channels: ReadonlyArray<Channel>
  /** The tab's account; undefined while Shared shows. */
  copyId: () => string | undefined
  onTab: (id: string) => void
  overrides: Draft["overrides"]
  mediaOverrides: Draft["mediaOverrides"]
  tiktok: Draft["tiktok"]
  youtube: Draft["youtube"]
  pinterest: Draft["pinterest"]
  reddit: Draft["reddit"]
}) => {
  const current = () => props.copyId() ?? "all"

  /** Networks with more than one account: only those tabs need the handle to tell them apart. */
  const shared = createMemo(() => {
    const seen = new Set<string>()

    return new Set(props.channels.flatMap((c) => (seen.has(c.network) ? [c.network] : (seen.add(c.network), []))))
  })

  // Arrows, Home and End select and focus a tab; only the selected one is a tab stop.
  const onKeyDown = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const ids = ["all", ...props.channels.map((c) => c.id)]
    const move = TAB_KEYS.get(e.key)

    if (!move) return
    const next = move(ids.indexOf(current()), ids.length)
    e.preventDefault()
    props.onTab(ids[next]!)
    e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus()
  }

  // How many tabs are not wholly in view on the right; read when the row is laid out, when it scrolls and when the accounts change, never on a timer.
  const [hidden, setHidden] = createSignal(0)
  let row: HTMLElement | undefined

  const measure = () => {
    if (!row) return
    const edge = row.getBoundingClientRect().right
    setHidden([...row.querySelectorAll<HTMLElement>("[role=tab]")].filter((tab) => tab.getBoundingClientRect().right > edge + 1).length)
  }

  const observer = new ResizeObserver(measure)
  onCleanup(() => observer.disconnect())

  const watch = (el: HTMLElement) => {
    row = el
    observer.observe(el)
  }

  // The row's own size does not change when a font loads or a tab is added; its tabs' sizes do.
  createEffect(() => props.channels.map((c) => c.id).join(), () => {
    row?.querySelectorAll("[role=tab]").forEach((tab) => observer.observe(tab))
    measure()
  })

  // A picked version scrolls into view, so a phone never leaves the selected tab behind the edge.
  createEffect(current, () => {
    const tab = row?.querySelector<HTMLElement>("[aria-selected=true]")

    if (!row || !tab) return
    const [bounds, at] = [row.getBoundingClientRect(), tab.getBoundingClientRect()]
    const by = at.left < bounds.left ? at.left - bounds.left - 6 : at.right > bounds.right ? at.right - bounds.right + 6 : 0

    if (by !== 0) row.scrollBy({ left: by })
  })

  // Tabs pad 10px inside, so 6px here puts their labels on the text's 16px inset. The row scrolls, its edge fading while more sits behind it. On touch a "+N" chip follows the row, beside it and never over a tab.
  // The fade is drawn over the row, not a mask on it: a masked row is drawn as its own picture, and at a display scale such as 125% its words went soft until the mask came off.
  return (
    <div class="flex items-start gap-1.5">
      <div class="relative min-w-0 flex-1">
        <div
          ref={watch}
          role="tablist"
          aria-label="Versions"
          class="flex snap-x gap-1.5 overflow-x-auto px-1.5 pt-1 pb-1 [scrollbar-width:none]"
          onScroll={measure}
          onKeyDown={onKeyDown}
        >
          <Button variant="ghost" size="sm" class={tabClass(props.copyId() === undefined)} type="button" role="tab" tabindex={current() === "all" ? 0 : -1} aria-selected={props.copyId() === undefined ? "true" : "false"} onClick={() => props.onTab("all")}>
            Shared
          </Button>
          <For each={props.channels}>
            {(c) => (
              <Button variant="ghost" size="sm" class={tabClass(props.copyId() === c.id)} type="button" role="tab" title={c.handle} tabindex={current() === c.id ? 0 : -1} aria-selected={props.copyId() === c.id ? "true" : "false"} onClick={() => props.onTab(c.id)}>
                <Avatar channel={c} size="sm" decorative />
                <span class="shrink-0">{NETWORK_LABELS[c.network]}</span>
                <span class={shared().has(c.network) ? "min-w-0 truncate font-normal opacity-80" : "sr-only"}>{c.handle}</span>
                <Show when={props.overrides[c.id] !== undefined || props.mediaOverrides[c.id] !== undefined}>
                  <span class="sr-only"> · </span>
                  <CustomMark />
                  <span class="font-normal">custom</span>
                </Show>
                <Show when={goesAsDraft(c, props)}><DraftMark /></Show>
                <Show when={c.network === "tiktok" && tiktokIssues(props.tiktok[c.id], false).length > 0}>
                  <span class="sr-only"> · </span>
                  <i class="size-1.5 rounded-full bg-destructive" aria-hidden="true" />
                  <span class="font-normal text-rust-ink">needs choices</span>
                </Show>
                <Show when={(c.network === "youtube" && youtubeChoicesMissing(props.youtube[c.id]).length > 0) || (c.network === "pinterest" && pinterestIssues(props.pinterest[c.id]).length > 0)}>
                  <span class="sr-only"> · </span>
                  <i class="size-1.5 rounded-full bg-destructive" aria-hidden="true" />
                  <span class="font-normal text-rust-ink">needs choices</span>
                </Show>
                <Show when={c.network === "reddit" && redditIssues(props.reddit[c.id]).length > 0}>
                  <span class="sr-only"> · </span>
                  <i class="size-1.5 rounded-full bg-destructive" aria-hidden="true" />
                  <span class="font-normal text-rust-ink">needs choices</span>
                </Show>
              </Button>
            )}
          </For>
        </div>
        <Show when={hidden() > 0}>
          <span class="pointer-events-none absolute inset-y-0 right-0 w-8 bg-linear-to-l from-background to-transparent" aria-hidden="true" />
        </Show>
      </div>
      <Show when={hidden() > 0}>
        <Button
          variant="outline"
          class="mt-1 hidden h-11 min-h-11 min-w-11 shrink-0 items-center justify-center px-2 font-medium tabular-nums whitespace-nowrap [@media(pointer:coarse)]:inline-flex"
          type="button"
          aria-label={`${hidden()} more ${hidden() === 1 ? "version" : "versions"}`}
          onClick={() => row?.scrollBy({ left: row.clientWidth * 0.75, behavior: "smooth" })}
        >
          +{hidden()}
        </Button>
      </Show>
    </div>
  )
}

/** What one account posts, and the switches between its own text and media and the shared ones. */
const VersionLine = (props: {
  channel: Channel
  draft: Draft
  onOverride: (text: string | null) => void
  /** True starts the account's own media from the shared media; false returns it to the shared media. */
  onOwnMedia: (own: boolean) => void
  /** Moves the account's own media to the shared media. */
  onShareMedia: () => void
}) => {
  const id = () => props.channel.id
  const text = () => props.draft.overrides[id()]
  const media = () => props.draft.mediaOverrides[id()]
  const bothShared = () => text() === undefined && media() === undefined
  const mediaPhrase = () => (media() === undefined ? "the shared media" : media()!.length === 0 ? "no media" : "its own media")

  return (
    <p class="t-meta flex flex-wrap items-center gap-x-3 px-4 pt-1.5 text-muted-foreground" data-testid={`variant-${id()}`}>
      <span>{bothShared() ? "Posts the shared text and media." : `Posts ${text() === undefined ? "the shared text" : "its own text"} and ${mediaPhrase()}.`}</span>
      <Show when={text() !== undefined} fallback={<Button variant="link" size="inline" class={action} type="button" onClick={() => props.onOverride(props.draft.body)}>Customize text</Button>}>
        <Button variant="link" size="inline" class={action} type="button" onClick={() => props.onOverride(null)}>Use shared text</Button>
      </Show>
      <span class="contents" data-testid={`variant-media-${id()}`}>
        <Show when={media()} fallback={<Button variant="link" size="inline" class={action} type="button" onClick={() => props.onOwnMedia(true)}>Use different media</Button>}>
          {(own) => (
            <>
              <Button variant="link" size="inline" class={action} type="button" onClick={() => props.onOwnMedia(false)}>Use shared media</Button>
              <Show when={own().length > 0}><Button variant="link" size="inline" class={action} type="button" onClick={props.onShareMedia}>Use for all accounts</Button></Show>
            </>
          )}
        </Show>
      </span>
    </p>
  )
}

/** The version tabs, and under them what the selected account posts. */
export const Versions = (props: {
  channels: ReadonlyArray<Channel>
  copyId: () => string | undefined
  onTab: (id: string) => void
  draft: Draft
  onOverride: (channelId: string, text: string | null) => void
  onOwnMedia: (channelId: string, own: boolean) => void
  onShareMedia: (channelId: string) => void
}) => (
  <div>
    <VersionTabs channels={props.channels} copyId={props.copyId} onTab={props.onTab} overrides={props.draft.overrides} mediaOverrides={props.draft.mediaOverrides} tiktok={props.draft.tiktok} youtube={props.draft.youtube} pinterest={props.draft.pinterest} reddit={props.draft.reddit} />
    <Show when={props.channels.find((c) => c.id === props.copyId())} keyed>
      {(channel) => (
        <VersionLine
          channel={channel}
          draft={props.draft}
          onOverride={(text) => props.onOverride(channel.id, text)}
          onOwnMedia={(own) => props.onOwnMedia(channel.id, own)}
          onShareMedia={() => props.onShareMedia(channel.id)}
        />
      )}
    </Show>
  </div>
)
