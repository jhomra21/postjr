import { For, Show } from "solid-js"
import type { DraftMedia } from "../../compose/draft.ts"

/** One attachment, filling its tile; alt text is on the element, as a network would carry it. */
const Tile = (props: { readonly media: DraftMedia; readonly class?: string }) => (
  <Show when={props.media.kind === "video"} fallback={<img src={props.media.url} alt={props.media.alt} class={`size-full object-cover ${props.class ?? ""}`} />}>
    <video src={props.media.url} preload="metadata" controls muted class={`size-full bg-black object-contain ${props.class ?? ""}`} />
  </Show>
)

/**
 * The grid Mastodon, Bluesky, X and the test network share: one attachment
 * full width, two side by side, three as one tall left and two stacked
 * right, four in a 2×2.
 */
export const MediaGrid = (props: { readonly media: ReadonlyArray<DraftMedia> }) => {
  const shown = () => props.media.slice(0, 4)

  return (
    <Show when={shown().length > 0}>
      <div class={`mx-3 mb-3 grid h-28 gap-0.5 overflow-hidden rounded-lg bg-muted ${shown().length > 1 ? "grid-cols-2" : ""} ${shown().length > 2 ? "grid-rows-2" : ""}`}>
        <For each={shown()}>{(m, i) => <Tile media={m} class={shown().length === 3 && i() === 0 ? "row-span-2" : ""} />}</For>
      </div>
    </Show>
  )
}

/** Threads: a horizontal strip, one attachment after another. */
export const Carousel = (props: { readonly media: ReadonlyArray<DraftMedia> }) => (
  <Show when={props.media.length > 0}>
    <div class="mb-3 flex gap-1.5 overflow-x-auto px-3">
      <For each={props.media}>{(m) => <div class="size-24 shrink-0 overflow-hidden rounded-lg bg-muted"><Tile media={m} /></div>}</For>
    </div>
  </Show>
)

const FRAME_HEIGHT_REM = 12

/**
 * Instagram: the first attachment in a frame clamped to the shapes the
 * network takes (4:5 to 1.91:1), dots under a carousel, a square placeholder
 * when there is nothing yet. A video reads as a Reel.
 */
export const InstagramFrame = (props: { readonly media: ReadonlyArray<DraftMedia> }) => {
  const first = () => props.media[0]

  const aspect = () => {
    const m = first()

    if (!m) return 1

    if (m.kind === "video") return 9 / 16

    return Math.min(1.91, Math.max(0.8, m.width / m.height))
  }

  return (
    <div class="px-3">
      {/* Sized from the height cap, so the frame hugs the media's shape instead of sitting in a wide band. */}
      <div class="mx-auto overflow-hidden rounded-lg bg-muted" style={{ "aspect-ratio": `${aspect()}`, width: `min(100%, ${aspect() * FRAME_HEIGHT_REM}rem)` }}>
        <Show when={first()} fallback={<div class="flex size-full items-center justify-center text-xs text-muted-foreground">No image yet</div>}>{(m) => <Tile media={m()} />}</Show>
      </div>
      <Show when={props.media.length > 1}>
        <div class="flex justify-center gap-1 py-1.5">
          <For each={props.media}>{(_, i) => <i class={`size-1.5 rounded-full ${i() === 0 ? "bg-primary" : "bg-control"}`} />}</For>
        </div>
      </Show>
    </div>
  )
}

/** TikTok: a 9:16 phone frame with the one video. */
export const TikTokFrame = (props: { readonly media: ReadonlyArray<DraftMedia> }) => {
  const video = () => props.media.find((m) => m.kind === "video")

  return (
    <div class="mx-auto my-2 aspect-[9/16] h-40 overflow-hidden rounded-lg bg-[#111]">
      <Show when={video()} fallback={<div class="flex size-full items-center justify-center text-xs text-white/60">No video yet</div>}>{(m) => <Tile media={m()} />}</Show>
    </div>
  )
}
