import type { Channel } from "@j-post/domain/api"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { Draft } from "../../compose/draft.ts"
import { channelName, NETWORK_LABELS } from "../../format.ts"
import { Button } from "../../ui/button.tsx"
import { AccountMark } from "../Marks.tsx"
import { tiktokDraft, type TikTokDraft, tiktokIssues, TikTokPanel } from "../TikTokSettings.tsx"

export const bodyClass = "block w-full min-h-[150px] grow resize-none bg-transparent px-4 pt-4 pb-3 text-base outline-none [field-sizing:content] placeholder:text-faint"

const tabClass = (on: boolean) =>
  `relative inline-flex h-7 [@media(hover:none)]:h-11 max-w-[220px] shrink-0 snap-start items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium ${on ? "bg-sea-soft text-primary" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`

/** The one sign of an account's own text: tabs, the heading over the editor and the previews all show it. */
export const CustomMark = () => <i class="size-1.5 shrink-0 rounded-full bg-ochre" aria-hidden="true" />

/** Names the text the editor holds, so a reader never has to guess whether a keystroke reaches every account. */
export const CopyHeading = (props: { channel: Channel | undefined; custom: boolean }) => (
  <h3 class="flex items-center gap-1.5 px-4 pt-2 text-[13px] font-semibold" data-testid="copy-heading">
    <Show when={props.channel && props.custom} fallback="Shared copy">
      <CustomMark />
      {NETWORK_LABELS[props.channel!.network]} · custom copy
    </Show>
  </h3>
)

/** Where a key sends the selection, from the selected tab's index among `count` tabs. */
const TAB_KEYS = new Map<string, (at: number, count: number) => number>([
  ["ArrowRight", (at, count) => (at + 1) % count],
  ["ArrowLeft", (at, count) => (at - 1 + count) % count],
  ["Home", () => 0],
  ["End", (_, count) => count - 1],
])

/** One tab per chosen account, after All accounts; a dot marks an own copy and TikTok choices still missing. */
export const CopyTabs = (props: {
  channels: ReadonlyArray<Channel>
  /** The tab's account; undefined while All accounts shows. */
  copyId: () => string | undefined
  onTab: (id: string) => void
  overrides: Draft["overrides"]
  tiktok: Draft["tiktok"]
}) => {
  const current = () => props.copyId() ?? "all"

  /** Networks with more than one chosen account: only those tabs need the handle to tell them apart. */
  const shared = createMemo(() => {
    const seen = new Set<string>()

    return new Set(props.channels.flatMap((c) => (seen.has(c.network) ? [c.network] : (seen.add(c.network), []))))
  })

  // Arrows, Home and End select and focus a tab; only the selected one is a tab stop.
  const onKeyDown = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const ids = ["all", ...props.channels.map((c) => c.id)]
    const at = ids.indexOf(current())

    const move = TAB_KEYS.get(e.key)

    if (!move) return
    const next = move(at, ids.length)
    e.preventDefault()
    props.onTab(ids[next]!)
    e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus()
  }

  // Whether the row has more to the right than shows; read when it is laid out, when it scrolls and when the accounts change, never on a timer.
  const [more, setMore] = createSignal(false)
  let row: HTMLElement | undefined

  const measure = () => {
    if (row) setMore(row.scrollLeft + row.clientWidth < row.scrollWidth - 1)
  }

  const watch = (el: HTMLElement) => {
    row = el
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    onCleanup(() => observer.disconnect())
  }

  createEffect(() => props.channels.length, measure)

  // Tabs pad 10px inside, so 6px here puts their labels on the text's 16px inset. The row scrolls rather than wrapping, its edge fading while more sits behind it.
  return <div
    ref={watch}
    role="tablist"
    aria-label="Copy"
    class="flex snap-x gap-1.5 overflow-x-auto px-1.5 pt-3 pb-1 [scrollbar-width:none]"
    style={{ "mask-image": more() ? "linear-gradient(to right, #000 calc(100% - 32px), transparent)" : undefined }}
    onScroll={measure}
    onKeyDown={onKeyDown}
  >
    <button class={tabClass(props.copyId() === undefined)} type="button" role="tab" tabindex={current() === "all" ? 0 : -1} aria-selected={props.copyId() === undefined ? "true" : "false"} onClick={() => props.onTab("all")}>
      All accounts
    </button>
    <For each={props.channels}>
      {(c) => (
        <button class={tabClass(props.copyId() === c.id)} type="button" role="tab" title={c.handle} tabindex={current() === c.id ? 0 : -1} aria-selected={props.copyId() === c.id ? "true" : "false"} onClick={() => props.onTab(c.id)}>
          <AccountMark network={c.network} size={16} />
          <span class="shrink-0">{NETWORK_LABELS[c.network]}</span>
          <span class={shared().has(c.network) ? "min-w-0 truncate font-normal opacity-80" : "sr-only"}>{c.handle}</span>
          <Show when={props.overrides[c.id] !== undefined}>
            <CustomMark />
            <span class="sr-only">Custom copy</span>
          </Show>
          <Show when={c.network === "tiktok" && tiktokIssues(props.tiktok[c.id]).length > 0}>
            <i class="size-1.5 rounded-full bg-destructive" aria-hidden="true" />
            <span class="sr-only">needs choices</span>
          </Show>
        </button>
      )}
    </For>
  </div>
}

/** One account's tab: its own text once customized (the shared text until then), and the settings that belong to its network. */
export const ChannelCopy = (props: {
  channel: Channel
  draft: Draft
  onOverride: (text: string | null) => void
  onTikTok: (patch: Partial<TikTokDraft>) => void
  onKeyDown: (e: KeyboardEvent) => void
}) => {
  const override = () => props.draft.overrides[props.channel.id]

  return (
    <div class="flex min-h-0 flex-1 flex-col" data-testid={`variant-${props.channel.id}`}>
      <Show
        when={override() !== undefined}
        fallback={
          <div class="min-h-[150px] flex-1 px-4 pt-4 pb-3">
            <p class="whitespace-pre-wrap text-base">{props.draft.body || <span class="text-faint">Nothing yet</span>}</p>
            <div class="mt-3 flex items-center gap-3">
              <Button variant="secondary" type="button" onClick={() => props.onOverride(props.draft.body)}>
                Customize
              </Button>
              <span class="text-sm text-muted-foreground">Posts the text from All accounts.</span>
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
          <button class="text-sm text-muted-foreground underline" type="button" onClick={() => props.onOverride(null)}>
            Use shared text
          </button>
        </div>
      </Show>
      <Show when={props.channel.network === "tiktok"}>
        <div class="px-4 pb-3">
          <TikTokPanel
            channel={props.channel}
            draft={props.draft.tiktok[props.channel.id] ?? tiktokDraft()}
            videoMs={props.draft.media.find((m) => m.kind === "video")?.durationMs ?? null}
            onChange={props.onTikTok}
          />
        </div>
      </Show>
    </div>
  )
}
