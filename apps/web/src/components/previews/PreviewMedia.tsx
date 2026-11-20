import type { JSX } from "@solidjs/web"
import { createSignal, For, Show } from "solid-js"
import type { DraftMedia } from "../../compose/draft.ts"
import { buttonVariants } from "../../ui/button.tsx"
import { useNarrow } from "../../viewport.ts"

const PlayGlyph = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" class="size-6 translate-x-px fill-current"><path d="M8 5.5v13a1 1 0 0 0 1.5.9l11-6.5a1 1 0 0 0 0-1.8l-11-6.5A1 1 0 0 0 8 5.5z" /></svg>
)

/**
 * A video the way the network plays it. `tap` (X, Bluesky, Threads, LinkedIn, Mastodon): the first frame as the poster with a
 * play button; a tap plays it and the player's own controls take over. `loop` (TikTok and Instagram, which draw a video
 * full-bleed): it plays muted on a loop by itself and a tap pauses or resumes it; no controls, as the network has its own
 * buttons over it. Neither ever autoplays with sound, and under reduced motion nothing starts until it is tapped.
 * Starting one by tap pauses every other preview video, so only one is ever playing on purpose.
 */
const VideoTile = (props: { readonly media: DraftMedia; readonly mode: "tap" | "loop" }) => {
  const [playing, setPlaying] = createSignal(false)
  const [started, setStarted] = createSignal(false)
  const loop = () => props.mode === "loop"
  // Read once: the preference does not change while a preview is on screen in any way that matters here.
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches

  const toggle = () => {
    const video = node

    if (!video) return

    if (!video.paused) return video.pause()

    for (const other of document.querySelectorAll<HTMLVideoElement>("video[data-preview-video]")) if (other !== video) other.pause()
    setStarted(true)
    void video.play().catch(() => setPlaying(false))
  }

  let node: HTMLVideoElement | undefined

  return (
    <>
      {/* The fragment pins the first frame as the poster: the browser shows the frame at 0.001s while paused. */}
      <video
        ref={(el) => { node = el }}
        data-preview-video=""
        src={`${props.media.url}#t=0.001`}
        preload="metadata"
        playsinline
        muted={loop()}
        loop={loop()}
        autoplay={loop() && !still}
        controls={!loop() && started()}
        class={`size-full bg-black ${loop() ? "object-cover" : "object-contain"}`}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <Show when={loop() || !started()}>
        <button
          type="button"
          class={buttonVariants({ variant: "ghost", class: "absolute inset-0 bg-transparent text-white hover:bg-transparent" })}
          aria-label={playing() ? "Pause video" : "Play video"}
          onClick={toggle}
        >
          <span class={`flex size-12 items-center justify-center rounded-full bg-black/55 transition-opacity duration-150 ease-out active:scale-[0.97] ${playing() ? "opacity-0" : "opacity-100"}`}>
            <PlayGlyph />
          </span>
        </button>
      </Show>
    </>
  )
}

/** One attachment, filling its tile; alt text is on the element, as a network would carry it. `badge` adds the "ALT" pill the networks that show one draw on a described image. `loop`: a video the network plays by itself (see `VideoTile`). */
export const Tile = (props: { readonly media: DraftMedia; readonly class?: string; readonly whole?: boolean; readonly badge?: boolean; readonly loop?: boolean }) => (
  <div class={`relative size-full ${props.class ?? ""}`}>
    <Show when={props.media.kind === "video"} fallback={<img src={props.media.url} alt={props.media.alt} class={`size-full ${props.whole ? "object-contain" : "object-cover"}`} />}>
      <VideoTile media={props.media} mode={props.loop ? "loop" : "tap"} />
    </Show>
    <Show when={props.badge && props.media.kind === "image" && props.media.alt !== ""}>
      <span class="t-micro pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-black/70 px-1 font-bold text-white" data-testid="alt-badge">ALT</span>
    </Show>
  </div>
)

/** Tallest a single image is drawn, in rem, by where the card sits: the canvas stacks 256px cards over the stage and cannot spare much; the composer's column has room; the review page inspects (352px, 320px on a phone, scaling the whole image down to fit, so the media does not push the decision or the other versions off the screen). */
const MAX_REM = { canvas: 9, column: 24, inspect: 22 } as const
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

type GridNetwork = "x" | "bluesky" | "mastodon" | "linkedin" | "telegram" | "slack" | "reddit"

/** The corners each network gives its media: X rounds 16px and Bluesky 8px, both with a 1px hairline; Mastodon 8px; LinkedIn runs the picture to the post's edges. */
const RADIUS: Record<GridNetwork, string> = { x: "rounded-2xl border border-[#cfd9de]", bluesky: "rounded-lg border border-[#d4dbe2]", mastodon: "rounded-lg", linkedin: "", telegram: "", slack: "rounded-lg border border-[#dddddd]", reddit: "rounded-2xl" }

/** Networks that mark a described image with "ALT". */
const ALT_BADGE: Record<GridNetwork, boolean> = { x: true, bluesky: true, mastodon: true, linkedin: false, telegram: false, slack: false, reddit: false }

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
  // LinkedIn draws the image whole between 4:5 and 1.91:1.
  linkedin: (a) => Math.min(1.91, Math.max(0.8, a)),
  // Telegram draws a photo whole in the bubble, within the ratios of its own limit.
  telegram: (a) => Math.min(2, Math.max(0.6, a)),
  // Slack draws an image block whole, at its own shape, inside a box of at most 360 by 360.
  slack: (a) => a,
  reddit: (a) => a,
}

/** The box of a group of images, width over height: Mastodon's gallery is 3:2, X's is 16:9, Bluesky's is square for two and three, 3:2 cells in a 2×2 for four. */
const GROUP_ASPECT: Record<GridNetwork, (count: number) => number> = {
  x: () => 16 / 9,
  bluesky: (count) => (count === 4 ? 3 / 2 : 1),
  mastodon: () => 3 / 2,
  linkedin: () => 1,
  telegram: () => 1,
  slack: () => 1,
  reddit: () => 1,
}

/**
 * The grid Mastodon, Bluesky, X and the test network share: one attachment in
 * its network's shape, two side by side, three as one tall left and two
 * stacked right, four in a 2×2. The height follows the width. `place` "inspect"
 * is the review page's view: taller, with a link to the whole image.
 */
export const MediaGrid = (props: { readonly media: ReadonlyArray<DraftMedia>; readonly network: string; readonly place: MediaPlace }) => {
  const shown = () => props.media.slice(0, 4)
  const rules = (): GridNetwork => (props.network === "x" || props.network === "bluesky" || props.network === "linkedin" || props.network === "telegram" || props.network === "slack" || props.network === "reddit" ? props.network : "mastodon")
  const narrow = useNarrow()
  const cap = () => capRem(props.place, narrow())
  const badge = () => ALT_BADGE[rules()]

  return (
    <Show when={shown().length > 0}>
      <div>
        <Show
          when={shown().length === 1}
          fallback={
            <div
              class={`grid gap-0.5 overflow-hidden bg-muted grid-cols-2 ${RADIUS[rules()]} ${shown().length > 2 ? "grid-rows-2" : ""}`}
              style={{ "aspect-ratio": `${GROUP_ASPECT[rules()](shown().length)}` }}
            >
              <For each={shown()}>{(m, i) => <Tile media={m} badge={badge()} class={shown().length === 3 && i() === 0 ? "row-span-2" : ""} />}</For>
            </div>
          }
        >
          {/* Sized from the height cap, so a tall image narrows instead of growing the card. */}
          <div class={`overflow-hidden bg-muted ${RADIUS[rules()]}`} style={frameStyle(props.place, SINGLE_ASPECT[rules()](naturalAspect(shown()[0]!)), cap())}>
            <Tile media={shown()[0]!} badge={badge()} whole={props.place === "inspect"} />
          </div>
          <Show when={props.place === "inspect" && shown()[0]!.kind === "image"}>
            <a class="link t-meta mt-1.5 inline-flex items-center [@media(hover:none)]:min-h-11" href={shown()[0]!.url} target="_blank" rel="noreferrer">View full image</a>
          </Show>
        </Show>
      </div>
    </Show>
  )
}

/** Tallest a Threads attachment is drawn, in rem, by place. */
const CAROUSEL_REM = { canvas: 9, column: 14, inspect: 20 } as const

/** Threads: a horizontal strip of attachments at their own shape (0.6 to 1.5), one after another, with 12px corners. */
export const Carousel = (props: { readonly media: ReadonlyArray<DraftMedia>; readonly place: MediaPlace }) => (
  <Show when={props.media.length > 0}>
    <div class="flex gap-1.5 overflow-x-auto">
      <For each={props.media}>
        {(m) => (
          <div class="max-w-full shrink-0 overflow-hidden rounded-lg border border-black/15 bg-muted" style={{ height: `${CAROUSEL_REM[props.place]}rem`, "aspect-ratio": `${Math.min(1.5, Math.max(0.6, naturalAspect(m)))}` }}>
            <Tile media={m} badge />
          </div>
        )}
      </For>
    </div>
  </Show>
)

/**
 * Instagram: the first attachment in a frame clamped to the shapes the
 * network takes (4:5 to 1.91:1) and as wide as the post, as the feed draws it
 * (the review page narrows it to its height cap), dots under a carousel, a
 * square placeholder when there is nothing yet. A video takes the feed's 4:5.
 */
export const InstagramFrame = (props: { readonly media: ReadonlyArray<DraftMedia>; readonly place: MediaPlace }) => {
  const first = () => props.media[0]
  const narrow = useNarrow()

  const aspect = () => {
    const m = first()

    if (!m) return 1

    if (m.kind === "video") return 4 / 5

    return Math.min(1.91, Math.max(0.8, naturalAspect(m)))
  }

  return (
    <div>
      <div class="relative mx-auto overflow-hidden bg-muted" style={props.place === "inspect" ? frameStyle(props.place, aspect(), capRem(props.place, narrow())) : { "aspect-ratio": `${aspect()}` }}>
        <Show when={first()} fallback={<div class="t-meta flex size-full items-center justify-center text-muted-foreground">No image yet</div>}>{(m) => <Tile media={m()} whole={props.place === "inspect"} loop />}</Show>
        <Show when={props.media.length > 1}>
          <span class="t-micro pointer-events-none absolute top-2.5 right-2.5 rounded-full bg-black/70 px-2 py-0.5 font-semibold text-white">1/{props.media.length}</span>
        </Show>
      </div>
      <Show when={props.place === "inspect" && first()?.kind === "image"}>
        <a class="link t-meta mt-1.5 inline-flex items-center [@media(hover:none)]:min-h-11" href={first()!.url} target="_blank" rel="noreferrer">View full image</a>
      </Show>
      <Show when={props.media.length > 1}>
        <div class="flex justify-center gap-1 pt-2.5" aria-hidden="true">
          <For each={props.media}>{(_, i) => <i class={`size-1.5 rounded-full ${i() === 0 ? "bg-[#0095f6]" : "bg-[#c7c7c7]"}`} />}</For>
        </div>
      </Show>
    </div>
  )
}

/** Tallest a TikTok video is drawn, in rem, by place. */
const TIKTOK_REM = { canvas: 20, column: 32, inspect: 32 } as const

/** TikTok: the one video, or the cover of a photo carousel with its count, as a 9:16 phone screen; the caption, sound line and buttons go over it as `children`. YouTube Shorts draws its one video in the same frame. */
export const TikTokFrame = (props: { readonly media: ReadonlyArray<DraftMedia>; readonly place: MediaPlace; readonly children: JSX.Element }) => {
  const video = () => props.media.find((m) => m.kind === "video")
  const photos = () => props.media.filter((m) => m.kind === "image")

  return (
    <div class="relative mx-auto aspect-[9/16] overflow-hidden rounded-xl bg-black" style={{ width: `min(100%, ${(9 / 16) * TIKTOK_REM[props.place]}rem)` }}>
      <Show
        when={video() ?? photos()[0]}
        fallback={<div class="t-meta flex size-full items-center justify-center text-white/70">No video or photos yet</div>}
      >
        {(m) => <Tile media={m()} loop />}
      </Show>
      <Show when={!video() && photos().length > 1}>
        <span class="t-micro pointer-events-none absolute top-14 right-2 rounded-full bg-black/60 px-2 py-0.5 font-bold text-white" data-testid="tiktok-photo-count">1/{photos().length}</span>
      </Show>
      {props.children}
    </div>
  )
}
