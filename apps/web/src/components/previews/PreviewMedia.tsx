import { For, Show } from "solid-js"
import type { DraftMedia } from "../../compose/draft.ts"
import { useNarrow } from "../../viewport.ts"

/** One attachment, filling its tile; alt text is on the element, as a network would carry it. */
const Tile = (props: { readonly media: DraftMedia; readonly class?: string; readonly whole?: boolean }) => (
  <Show when={props.media.kind === "video"} fallback={<img src={props.media.url} alt={props.media.alt} class={`size-full ${props.whole ? "object-contain" : "object-cover"} ${props.class ?? ""}`} />}>
    <video src={props.media.url} preload="metadata" controls muted class={`size-full bg-black object-contain ${props.class ?? ""}`} />
  </Show>
)

/** Tallest a single image is drawn, in rem, by where the card sits: the canvas stacks 256px cards over the stage and cannot spare much; the composer's column has room; the review page inspects (352px, 320px on a phone, scaling the whole image down to fit, so the media does not push the decision or the other versions off the screen). */
const MAX_REM = { canvas: 7, column: 10, inspect: 22 } as const
const PHONE_INSPECT_REM = 20

export type MediaPlace = keyof typeof MAX_REM

const capRem = (place: MediaPlace, narrow: boolean) => (place === "inspect" && narrow ? PHONE_INSPECT_REM : MAX_REM[place])

/** A frame of one attachment: a tall image narrows to stay inside the height cap, so the layout never crops it; the review page centres the narrowed frame. */
const frameStyle = (place: MediaPlace, aspect: number, capRem: number) => ({
  "aspect-ratio": `${aspect}`,
  width: `min(100%, ${aspect * capRem}rem)`,
  "margin-inline": place === "inspect" ? "auto" : undefined,
})

/** The shape of the attachment, width over height; 16:9 while a file's size is unknown. */
const naturalAspect = (m: DraftMedia) => (m.width > 0 && m.height > 0 ? m.width / m.height : 16 / 9)

type GridNetwork = "x" | "bluesky" | "mastodon"

/**
 * What each network draws for one image, from its own source or help page:
 * - X shows it whole when it is between 2:1 and 3:4, and crops beyond that
 *   (help.x.com, "How to post photos or GIFs on X").
 * - Bluesky draws the image's own shape, at most as tall as the post is wide and
 *   cut at 1:2 (social-app, AutoSizedImage's "constrained" crop on the web).
 * - Mastodon draws the image's own shape (media_gallery.jsx sets the gallery's
 *   aspect-ratio to the attachment's).
 */
const SINGLE_ASPECT: Record<GridNetwork, (natural: number) => number> = {
  x: (a) => Math.min(2, Math.max(0.75, a)),
  bluesky: (a) => Math.max(0.5, a),
  mastodon: (a) => a,
}

/** The box of a group of images, width over height: Mastodon's gallery is 3:2, X's is 16:9, Bluesky's is square for two and three, 3:2 cells in a 2×2 for four. */
const GROUP_ASPECT: Record<GridNetwork, (count: number) => number> = {
  x: () => 16 / 9,
  bluesky: (count) => (count === 4 ? 3 / 2 : 1),
  mastodon: () => 3 / 2,
}

/**
 * The grid Mastodon, Bluesky, X and the test network share: one attachment in
 * its network's shape, two side by side, three as one tall left and two
 * stacked right, four in a 2×2. The height follows the width. `place` "inspect"
 * is the review page's view: taller, with a link to the whole image.
 */
export const MediaGrid = (props: { readonly media: ReadonlyArray<DraftMedia>; readonly network: string; readonly place: MediaPlace }) => {
  const shown = () => props.media.slice(0, 4)
  const rules = (): GridNetwork => (props.network === "x" || props.network === "bluesky" ? props.network : "mastodon")
  const narrow = useNarrow()
  const cap = () => capRem(props.place, narrow())

  return (
    <Show when={shown().length > 0}>
      <div class="mx-3 mb-3">
        <Show
          when={shown().length === 1}
          fallback={
            <div
              class={`grid gap-0.5 overflow-hidden rounded-lg bg-muted grid-cols-2 ${shown().length > 2 ? "grid-rows-2" : ""}`}
              style={{ "aspect-ratio": `${GROUP_ASPECT[rules()](shown().length)}` }}
            >
              <For each={shown()}>{(m, i) => <Tile media={m} class={shown().length === 3 && i() === 0 ? "row-span-2" : ""} />}</For>
            </div>
          }
        >
          {/* Sized from the height cap, so a tall image narrows instead of growing the card. */}
          <div class="overflow-hidden rounded-lg bg-muted" style={frameStyle(props.place, SINGLE_ASPECT[rules()](naturalAspect(shown()[0]!)), cap())}>
            <Tile media={shown()[0]!} whole={props.place === "inspect"} />
          </div>
          <Show when={props.place === "inspect" && shown()[0]!.kind === "image"}>
            <a class="link t-meta mt-1.5 inline-flex items-center [@media(hover:none)]:min-h-11" href={shown()[0]!.url} target="_blank" rel="noreferrer">View full image</a>
          </Show>
        </Show>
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

/** The review page's frame stands as tall as a single image does. */
const frameHeightRem = (place: MediaPlace, narrow: boolean) => (place === "inspect" ? capRem(place, narrow) : FRAME_HEIGHT_REM)

/**
 * Instagram: the first attachment in a frame clamped to the shapes the
 * network takes (4:5 to 1.91:1), dots under a carousel, a square placeholder
 * when there is nothing yet. A video reads as a Reel.
 */
export const InstagramFrame = (props: { readonly media: ReadonlyArray<DraftMedia>; readonly place: MediaPlace }) => {
  const first = () => props.media[0]
  const narrow = useNarrow()

  const aspect = () => {
    const m = first()

    if (!m) return 1

    if (m.kind === "video") return 9 / 16

    return Math.min(1.91, Math.max(0.8, m.width / m.height))
  }

  return (
    <div class="px-3">
      {/* Sized from the height cap, so the frame hugs the media's shape instead of sitting in a wide band. */}
      <div class="mx-auto overflow-hidden rounded-lg bg-muted" style={frameStyle(props.place, aspect(), frameHeightRem(props.place, narrow()))}>
        <Show when={first()} fallback={<div class="t-meta flex size-full items-center justify-center text-muted-foreground">No image yet</div>}>{(m) => <Tile media={m()} whole={props.place === "inspect"} />}</Show>
      </div>
      <Show when={props.place === "inspect" && first()?.kind === "image"}>
        <a class="link t-meta mt-1.5 inline-flex items-center [@media(hover:none)]:min-h-11" href={first()!.url} target="_blank" rel="noreferrer">View full image</a>
      </Show>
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
      <Show when={video()} fallback={<div class="t-meta flex size-full items-center justify-center text-white/60">No video yet</div>}>{(m) => <Tile media={m()} />}</Show>
    </div>
  )
}
