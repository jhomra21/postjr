import type { Channel } from "@postjr/domain/api"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { Draft } from "../../compose/draft.ts"
import { roomLeft, statusOf } from "../../compose/preview-status.ts"
import { NETWORK_LABELS } from "../../format.ts"
import { readStored, writeStored } from "../../storage.ts"
import { Avatar } from "../Account.tsx"
import type { TikTokDraft } from "../TikTokSettings.tsx"
import type { PinterestDraft } from "../PinterestSettings.tsx"
import type { RedditDraft } from "../RedditSettings.tsx"
import type { YouTubeDraft } from "../YouTubeSettings.tsx"
import { Icon } from "../Icons.tsx"
import { buttonVariants } from "../../ui/button.tsx"
import { Preview } from "./Preview.tsx"

/** The choice is a layout preference only: no tokens or text are stored. */
const COMPARE_KEY = "j-post.previews-compare"

interface Entry {
  readonly channel: Channel
  /** "full" is a whole preview; "row" a one-line status; "open" a row the reader opened in place. */
  readonly mode: "full" | "row" | "open"
  readonly eyebrow?: string
}

const failing = (channel: Channel, draft: Draft) => statusOf(channel, draft)?.level === "error"

const statusClass = (level: "error" | "warning") => (level === "error" ? "font-semibold text-rust-ink" : "text-ochre-ink")

/**
 * The previews of a post: one whole preview (the tab's account, or the
 * tightest one on All accounts), every version that cannot be sent next to it,
 * and the rest as one-line rows that open in place. Numbers live in the
 * editor's footer; here a version only says what is wrong with it.
 */
export const PreviewColumn = (props: {
  readonly channels: ReadonlyArray<Channel>
  readonly draft: Draft
  /** The copy tab's account; undefined while All accounts shows. */
  readonly copyId: () => string | undefined
  readonly onText: (channelId: string, text: string | null) => void
  /** Switches the editor to that account's text. */
  readonly onEdit: (channelId: string) => void
  /** Opens the media picker for that account's own media. */
  readonly onAddMedia: (channelId: string) => void
  /** Moves that account's own media to the shared media. */
  readonly onShareMedia: (channelId: string) => void
  /** Changes that TikTok account's choices (who can see the post). */
  readonly onTikTok: (channelId: string, patch: Partial<TikTokDraft>) => void
  /** Changes that YouTube account's choices (who can see the Short). */
  readonly onYouTube: (channelId: string, patch: Partial<YouTubeDraft>) => void
  /** Changes that Pinterest account's board and section. */
  readonly onPinterest: (channelId: string, patch: Partial<PinterestDraft>) => void
  /** Changes that Reddit account's choices (subreddit, flair, NSFW, spoiler). */
  readonly onReddit: (channelId: string, patch: Partial<RedditDraft>) => void
  /** "phone": in the page's flow under a disclosure. "column": the heading and cards, for the parent to place beside the docked editor. */
  readonly layout: "phone" | "column"
}) => {
  const [compare, setCompare] = createSignal(readStored(COMPARE_KEY) === "1")
  const [opened, setOpened] = createSignal<ReadonlyArray<string>>([])
  const [announcement, setAnnouncement] = createSignal("")

  const toggleCompare = () => {
    const next = !compare()
    setCompare(next)
    writeStored(COMPARE_KEY, next ? "1" : "0")
  }

  const toggleRow = (id: string) => setOpened((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  /** The account with the fewest characters left; the first chosen wins a tie. */
  const tightest = () => props.channels.reduce((best, c) => (roomLeft(c, props.draft) < roomLeft(best, props.draft) ? c : best))

  /** Who the eyebrow names: the network, or the handle where two accounts share one. */
  const named = (channel: Channel) => (props.channels.filter((c) => c.network === channel.network).length > 1 ? channel.handle : NETWORK_LABELS[channel.network])

  const entries = createMemo<ReadonlyArray<Entry>>(() => {
    if (props.channels.length === 0) return []
    const lead = props.channels.find((c) => c.id === props.copyId()) ?? tightest()
    const room = roomLeft(lead, props.draft)
    const eyebrow = props.copyId() === undefined && props.channels.length > 1 && room < 0 ? `${named(lead)} limit · ${-room} over` : undefined

    if (compare()) return props.channels.map((channel) => ({ channel, mode: "full", eyebrow: channel.id === lead.id ? eyebrow : undefined }))
    const rest = props.channels.filter((c) => c.id !== lead.id)

    return [
      { channel: lead, mode: "full", eyebrow },
      ...rest.filter((c) => failing(c, props.draft)).map((channel): Entry => ({ channel, mode: "full" })),
      // A version the media only bends (cropped) starts open with its reason on the row; the reader can still close it.
      ...rest.filter((c) => !failing(c, props.draft)).map((channel): Entry => ({ channel, mode: (statusOf(channel, props.draft) !== null) !== opened().includes(channel.id) ? "open" : "row" })),
    ]
  })

  // Announced when the set of failing versions changes, never as a count moves with each keystroke.
  let announced = ""

  createEffect(
    () => props.channels.filter((c) => failing(c, props.draft)).map((c) => c.id).join(","),
    (ids) => {
      if (ids === announced) return
      announced = ids

      const lines = props.channels.flatMap((c) => {
        const status = statusOf(c, props.draft)

        return status?.level === "error" ? [`${NETWORK_LABELS[c.network]}: ${status.text.charAt(0).toLowerCase()}${status.text.slice(1)}`] : []
      })

      setAnnouncement(ids === "" ? "All versions fit" : lines.join(". "))
    },
  )

  const row = (entry: () => Entry) => {
    const status = () => statusOf(entry().channel, props.draft)

    return (
      <button
        class={buttonVariants({ variant: "outline", size: "sm", class: "min-h-9 w-full justify-start gap-2 border-border bg-card px-3 py-1 text-left t-meta hover:bg-accent/60 [@media(pointer:coarse)]:min-h-11" })}
        type="button"
        aria-expanded={entry().mode === "open" ? "true" : "false"}
        onClick={() => toggleRow(entry().channel.id)}
      >
        <Avatar channel={entry().channel} size="sm" decorative />
        <span class="min-w-0 flex-1 wrap-anywhere" data-essential>{NETWORK_LABELS[entry().channel.network]} · {entry().channel.handle}</span>
        <Show when={status()}>{(s) => <span class={`shrink-0 ${statusClass(s().level)}`}>{s().text}</span>}</Show>
        <Icon name="chevron" class={`size-4 shrink-0 text-muted-foreground transition-transform ${entry().mode === "open" ? "rotate-180" : ""}`} />
      </button>
    )
  }

  const phone = () => props.layout === "phone"

  const body = (
    <>
      <div class={phone() ? "mb-2 flex items-center justify-between gap-2 px-1" : "absolute inset-x-0 bottom-full mb-2 flex items-center justify-between gap-2 px-1"}>
        {/* A phone's disclosure button above already says what this is. */}
        <h3 class={phone() ? "sr-only" : "t-head"}>Previews</h3>
        <Show when={props.channels.length > 1}>
          <button
            class={buttonVariants({ variant: "outline", size: "sm", class: "h-7 border-control bg-card px-2.5 font-medium t-meta hover:bg-accent aria-pressed:bg-sea-soft aria-pressed:text-primary [@media(pointer:coarse)]:h-11" })}
            type="button"
            aria-pressed={compare() ? "true" : "false"}
            onClick={toggleCompare}
          >
            Compare all
          </button>
        </Show>
      </div>
      <p class="sr-only" role="status">{announcement()}</p>
      <Show when={entries().length > 0} fallback={<p class="t-meta px-1 text-muted-foreground">Choose an account to see its preview.</p>}>
        <div class="flex flex-col gap-2 pb-8" data-testid="previews">
          <For each={entries()} keyed={(entry) => entry.channel.id}>
            {(entry) => (
              <div class="flex flex-col gap-1.5">
                <Show when={entry().mode !== "full"}>{row(entry)}</Show>
                <Show when={entry().mode !== "row"}>
                  <Preview
                    fill
                    channel={entry().channel}
                    draft={props.draft}
                    eyebrow={entry().eyebrow}
                    onText={(text) => props.onText(entry().channel.id, text)}
                    onEdit={() => props.onEdit(entry().channel.id)}
                    onAddMedia={() => props.onAddMedia(entry().channel.id)}
                    onShareMedia={() => props.onShareMedia(entry().channel.id)}
                    onTikTok={(patch) => props.onTikTok(entry().channel.id, patch)}
                    onYouTube={(patch) => props.onYouTube(entry().channel.id, patch)}
                    onPinterest={(patch) => props.onPinterest(entry().channel.id, patch)}
                    onReddit={(patch) => props.onReddit(entry().channel.id, patch)}
                  />
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </>
  )

  return <Show when={phone()} fallback={body}><div id="phone-previews" class="mt-2">{body}</div></Show>
}
