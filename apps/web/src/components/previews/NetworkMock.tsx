import type { Channel } from "@postjr/domain/api"
import { type Network, pinterestPin, redditBody, redditTitle, youtubeTitle } from "@postjr/domain/networks"
import type { JSX } from "@solidjs/web"
import { createSignal, For, Match, Show, Switch } from "solid-js"
import type { DraftMedia } from "../../compose/draft.ts"
import { NETWORK_COLORS } from "../../format.ts"
import { Carousel, InstagramFrame, MediaGrid, type MediaPlace, TikTokFrame } from "./PreviewMedia.tsx"

/**
 * One account's post drawn the way its network draws it, in a light theme:
 * the account's own picture, name and handle, the text with its links in the
 * network's blue, the attachments in the network's framing, and the row of
 * actions with no counts (a new post has none). Everything here is a mock to
 * read, never a control: the text is never typed into.
 */
export interface MockProps {
  readonly channel: Channel
  /** As the network writes it: with its @, Mastodon's with the server. */
  readonly handle: string
  readonly name: string
  readonly text: string
  /** The text cut where the network stops taking it; null while it fits. */
  readonly split: { readonly fits: string; readonly over: string } | null
  readonly label: string
  /** The parts after the first, as the network shows replies: their words and their own media. */
  readonly followUps: ReadonlyArray<{ readonly body: string; readonly media: ReadonlyArray<DraftMedia> }>
  readonly media: ReadonlyArray<DraftMedia>
  readonly place: MediaPlace
  /** Reddit only: where the post goes and the flair chosen for it, as the person set them. */
  readonly reddit?: { readonly subreddit: string; readonly flair: string }
  /** YouTube: the title the person set, which the Shorts card shows in place of the text's first line. */
  readonly youtubeTitle?: string | undefined
}

/** The media a part shows: the post's (part 0) or the reply's own. */
const partMedia = (m: MockProps, part: number) => (part === 0 ? m.media : (m.followUps[part - 1]?.media ?? []))

/** Networks with a mock; any other (the test network) keeps the plain card. */
export const MOCKED: ReadonlySet<Network> = new Set(["x", "threads", "instagram", "linkedin", "bluesky", "mastodon", "tiktok", "youtube", "discord", "telegram", "pinterest", "slack", "reddit"])

// Line icons on a 24 grid, drawn after Lucide's (ISC) shapes, which match the networks' own.
const GLYPHS = {
  comment: "M7.9 20A9 9 0 1 0 4 16.1L2 22Z",
  heart: "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z",
  repost: "m2 9 3-3 3 3M13 18H7a2 2 0 0 1-2-2V6m17 9-3 3-3-3M11 6h6a2 2 0 0 1 2 2v10",
  share: "M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13",
  send: "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11zM21.854 2.147 10.914 13.086",
  search: "m21 21-4.3-4.3M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16",
  bookmark: "m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z",
  views: "M5 20V10M12 20V4M19 20v-7",
  globe: "M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  more: "M4 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0M10.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0M17 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0",
  like: "M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z",
  music: "M9 18V5l12-2v13M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
  reply: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 6 6v3",
  plus: "M12 5v14M5 12h14",
  forward: "M14 4l7 7-7 7v-4c-6 0-9 1.5-11 5 .5-6 4-10 11-10z",
  up: "M12 19V5M5 12l7-7 7 7",
  down: "M12 5v14M19 12l-7 7-7-7",
  star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.2 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z",
} as const

type GlyphName = keyof typeof GLYPHS

const LINE = "fill-none stroke-current stroke-2"

/** TikTok draws its rail icons filled. */
const SOLID = "fill-current stroke-current stroke-1"

/** An icon on a 24 grid in the current colour: a line drawing unless `weight` says otherwise. */
const Glyph = (props: { readonly name: GlyphName; readonly class?: string; readonly weight?: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" class={`shrink-0 ${props.weight ?? LINE} [stroke-linecap:round] [stroke-linejoin:round] ${props.class ?? "size-5"}`}>
    <path d={GLYPHS[props.name]} />
  </svg>
)

/** A network's row of actions; decorative, as the mock has no counts to read. */
const Actions = (props: { readonly icons: ReadonlyArray<GlyphName>; readonly class: string; readonly size?: string; readonly weight?: string }) => (
  <div class={`flex items-center ${props.class}`} aria-hidden="true">
    <For each={props.icons}>{(name) => <Glyph name={name} class={props.size ?? "size-5"} weight={props.weight} />}</For>
  </div>
)

/** A name line where the long parts give way in turn: the handle first, then the name; the time never wraps or shrinks. */
const NameLine = (props: { readonly name: string; readonly handle: string; readonly nameClass: string; readonly rest: string; readonly more?: JSX.Element }) => (
  <div class="flex min-w-0 items-baseline gap-1">
    <span class={`min-w-0 shrink-[2] truncate ${props.nameClass}`} dir="auto">{props.name}</span>
    <span class={`min-w-0 shrink-[8] truncate ${props.rest}`}>{props.handle}</span>
    <span class={`shrink-0 whitespace-nowrap ${props.rest}`}>· now</span>
    {props.more}
  </div>
)

/** The account's picture, or its initial on a disc tinted with the network colour when there is none or it fails to load. */
const Face = (props: { readonly m: MockProps; readonly px: number; readonly corners?: string }) => {
  // The address that failed, so a new one gets a fresh try.
  const [failed, setFailed] = createSignal<string | null>(null)
  const picture = () => (props.m.channel.avatarUrl !== failed() ? props.m.channel.avatarUrl : null)

  return (
    <span
      class={`t-meta inline-flex shrink-0 items-center justify-center overflow-hidden font-semibold text-foreground ${props.corners ?? "rounded-full"}`}
      style={{ width: `${props.px}px`, height: `${props.px}px`, background: `color-mix(in srgb, ${NETWORK_COLORS[props.m.channel.network]} 28%, var(--color-card))` }}
      aria-hidden="true"
    >
      <Show when={picture()} fallback={(Array.from(props.m.name)[0] ?? "?").toUpperCase()}>
        {(url) => <img src={url()} alt="" loading="lazy" decoding="async" class="size-full object-cover" onError={() => setFailed(url())} />}
      </Show>
    </span>
  )
}

const LINKS = /(https?:\/\/\S+|(?<![\p{L}\p{N}_])[#@][\p{L}\p{N}_]+(?:\.[\p{L}\p{N}_]+)*)/gu

/** Links, mentions and tags in the network's link colour: a capture group makes every odd piece one. */
const linked = (text: string, color: string): Array<JSX.Element> => text.split(LINKS).map((piece, i) => (i % 2 === 1 ? <span class={color}>{piece}</span> : piece))

interface Clip {
  readonly lines: number
  readonly chars: number
  /** What the network writes at the cut, such as "…see more". */
  readonly more: string
}

/** The start of the text that fits `clip`, or null when all of it does. */
const clipped = (text: string, clip: Clip) => {
  const lines = text.split("\n")
  const byLines = lines.length > clip.lines ? lines.slice(0, clip.lines).join("\n") : text
  const chars = Array.from(byLines)
  const head = chars.length > clip.chars ? chars.slice(0, clip.chars).join("").replace(/\s+\S*$/, "") : byLines

  return head.length < text.length ? head.trimEnd() : null
}

/**
 * The words of one part of the post. The first part is the read-only textbox
 * the preview has always been, with the over-limit text marked; a long text
 * is cut where the network cuts it, until the reader opens it (never while
 * part of it is marked, so the mark is not hidden).
 */
const PostText = (props: { readonly m: MockProps; readonly part: number; readonly link: string; readonly clip?: Clip; readonly lead?: JSX.Element; readonly size?: "t-body" | "t-mock" | "t-mock-15-20" | "t-mock-15-21" | "t-mock-14-18" | "t-mock-17-24" }) => {
  const [open, setOpen] = createSignal(false)
  const first = () => props.part === 0
  const text = () => (first() ? props.m.text : (props.m.followUps[props.part - 1]?.body ?? ""))
  const split = () => (first() ? props.m.split : null)
  const cut = () => (props.clip && !split() && !open() ? clipped(text(), props.clip) : null)

  return (
    <p dir="auto" class={`${props.size ?? "t-body"} wrap-anywhere whitespace-pre-wrap`}>
      {props.lead}
      <span role={first() ? "textbox" : undefined} aria-readonly={first() ? "true" : undefined} aria-multiline={first() ? "true" : undefined} aria-label={first() ? props.m.label : undefined}>
        <Show when={split()} fallback={<Show when={cut()} fallback={linked(text(), props.link)}>{(head) => linked(head(), props.link)}</Show>}>
          {(parts) => (
            <>
              {linked(parts().fits, props.link)}
              <mark class="rounded-[3px] bg-rust-soft text-rust-ink">{linked(parts().over, props.link)}</mark>
            </>
          )}
        </Show>
      </span>
      <Show when={cut()}>
        <button class="pointer-events-auto font-semibold opacity-70 hover:underline" type="button" onClick={() => setOpen(true)}>{props.clip?.more}</button>
      </Show>
      <Show when={first() && text().trim() === "" && !split()}><span class="text-faint" aria-hidden="true">Nothing yet</span></Show>
    </p>
  )
}

/** A post and the replies that follow it: each part has the picture, with a line running down to the next. */
const Chain = (props: { readonly m: MockProps; readonly px: number; readonly corners?: string; readonly line: string; readonly gap?: string; readonly row: (part: number) => JSX.Element }) => {
  const parts = () => Array.from({ length: props.m.followUps.length + 1 }, (_, part) => ({ part }))

  return (
    <ol class="flex flex-col" aria-label={props.m.followUps.length > 0 ? "Thread" : undefined}>
      <For each={parts()}>
        {({ part }) => (
          <li class={`flex ${props.gap ?? "gap-3"}`}>
            <div class="flex flex-col items-center">
              <Face m={props.m} px={props.px} corners={props.corners} />
              <Show when={part < props.m.followUps.length}><span class={`mt-1 w-0.5 grow rounded-full ${props.line}`} /></Show>
            </div>
            <div class="min-w-0 flex-1 pb-3">{props.row(part)}</div>
          </li>
        )}
      </For>
    </ol>
  )
}

const bare = (handle: string) => handle.replace(/^@/, "")

const XMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font border-b border-[#eff3f4] px-4 pt-3 text-[#0f1419]">
    <Chain
      m={props.m}
      px={40}
      gap="gap-2"
      line="bg-[#cfd9de]"
      row={(part) => (
        <>
          <NameLine name={props.m.name} handle={props.m.handle} nameClass="t-mock-15-20 font-bold" rest="t-mock-15-20 text-[#536471]" more={<Glyph name="more" class="ml-auto size-[18px] shrink-0 self-center text-[#536471]" />} />
          <div class="mt-0.5"><PostText m={props.m} part={part} size="t-mock-15-20" link="text-[#1d9bf0]" /></div>
          <Show when={partMedia(props.m, part).length > 0}><div class="mt-3"><MediaGrid media={partMedia(props.m, part)} network="x" place={props.m.place} /></div></Show>
          {/* Reply, repost, like and views are spaced across the row; bookmark and share sit together at its end. */}
          <div class="mt-3 flex items-center text-[#536471]">
            <Actions icons={["comment", "repost", "heart", "views"]} class="flex-1 justify-between pr-6" size="size-[18.75px]" weight="fill-none stroke-current stroke-[1.75]" />
            <Actions icons={["bookmark", "share"]} class="gap-4" size="size-[18.75px]" weight="fill-none stroke-current stroke-[1.75]" />
          </div>
        </>
      )}
    />
  </div>
)

const ThreadsMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font px-4 pt-3 text-black">
    <Chain
      m={props.m}
      px={36}
      line="bg-[#d3d3d3]"
      row={(part) => (
        <>
          <div class="t-mock-15-21 flex items-center gap-2">
            <span class="min-w-0 flex-1 truncate font-semibold" dir="auto">{bare(props.m.handle)}</span>
            <span class="shrink-0 text-[#999]">now</span>
            <Glyph name="more" class="size-5 text-[#6b6b6b]" />
          </div>
          <PostText m={props.m} part={part} size="t-mock-15-21" link="text-[#0064e0]" />
          <Show when={partMedia(props.m, part).length > 0}><div class="mt-3"><Carousel media={partMedia(props.m, part)} place={props.m.place} /></div></Show>
          <Actions icons={["heart", "comment", "repost", "send"]} class="mt-3 gap-2" size="size-5" />
        </>
      )}
    />
  </div>
)

const BlueskyMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font px-4 pt-3 text-black">
    <Chain
      m={props.m}
      px={42}
      line="bg-[#d4dbe2]"
      row={(part) => (
        <>
          <NameLine name={props.m.name} handle={props.m.handle} nameClass="t-mock-15-20 font-semibold" rest="t-mock-15-20 text-[#6f869f]" />
          <PostText m={props.m} part={part} size="t-mock-15-20" link="text-[#006aff]" />
          <Show when={partMedia(props.m, part).length > 0}><div class="mt-2.5"><MediaGrid media={partMedia(props.m, part)} network="bluesky" place={props.m.place} /></div></Show>
          <Actions icons={["comment", "repost", "heart", "more"]} class="mt-3 max-w-[18rem] justify-between text-[#6f869f]" size="size-[18px]" />
        </>
      )}
    />
  </div>
)

const MastodonMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font px-3 pt-3 text-[#21212c]">
    <Chain
      m={props.m}
      px={40}
      line="bg-[#c0cdd9]"
      row={(part) => (
        <>
          {/* Mastodon 4.6: "Name • time" on one line, the address under it. */}
          <div class="min-w-0">
            <div class="t-body flex items-baseline gap-1.5">
              <span class="font-bold wrap-anywhere">{props.m.name}</span>
              <span class="flex shrink-0 items-center gap-1 text-[#21212ccc]">• now<Glyph name="globe" class="size-3.5" /><span class="sr-only">Public</span></span>
            </div>
            {/* The address breaks before its server, never inside a word, until a name alone is too long for the line. */}
            <div class="t-mock-12 text-[#21212ccc] wrap-anywhere">{props.m.handle.slice(0, props.m.handle.lastIndexOf("@"))}<wbr />{props.m.handle.slice(props.m.handle.lastIndexOf("@"))}</div>
          </div>
          <div class="mt-1"><PostText m={props.m} part={part} link="text-[#47309c]" /></div>
          <Show when={partMedia(props.m, part).length > 0}><div class="mt-2.5"><MediaGrid media={partMedia(props.m, part)} network="mastodon" place={props.m.place} /></div></Show>
          {/* Reply, boost and favourite at the left; bookmark and more at the right. */}
          <div class="mt-2.5 flex items-center text-[#21212ccc]" aria-hidden="true">
            <Actions icons={["reply", "repost", "star"]} class="gap-6" size="size-5" />
            <Actions icons={["bookmark", "more"]} class="ml-auto gap-6" size="size-5" />
          </div>
        </>
      )}
    />
  </div>
)

const LINKEDIN_ACTIONS: ReadonlyArray<{ readonly icon: GlyphName; readonly label: string }> = [
  { icon: "like", label: "Like" },
  { icon: "comment", label: "Comment" },
  { icon: "repost", label: "Repost" },
  { icon: "send", label: "Send" },
]

const LinkedInMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font text-[#000000e6]">
    <div class="flex items-start gap-2 px-4 pt-3">
      <Face m={props.m} px={48} />
      <div class="min-w-0 flex-1">
        <div class="t-mock font-semibold truncate" dir="auto">{props.m.name}</div>
        <div class="t-mock-12 flex items-center gap-1 text-[#00000099]">now • <Glyph name="globe" class="size-3" /><span class="sr-only">Public</span></div>
      </div>
      <Glyph name="more" class="size-5 text-[#00000099]" />
    </div>
    <div class="px-4 py-3"><PostText m={props.m} part={0} size="t-mock" link="font-semibold text-[#0a66c2]" clip={{ lines: 3, chars: 150, more: "…more" }} /></div>
    <Show when={props.m.media.length > 0}><MediaGrid media={props.m.media} network="linkedin" place={props.m.place} /></Show>
    <div class="grid grid-cols-4 border-y border-[#e8e8e8] py-2" aria-hidden="true">
      <For each={LINKEDIN_ACTIONS}>
        {(action) => (
          <span class="t-mock-12 flex flex-col items-center gap-0.5 font-semibold text-[#00000099]">
            <Glyph name={action.icon} class="size-6" />
            {action.label}
          </span>
        )}
      </For>
    </div>
  </div>
)

const InstagramMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font text-[#262626]">
    <div class="flex items-center gap-3 p-3">
      <span class="shrink-0 rounded-full p-[2px]" style={{ background: "linear-gradient(45deg, #f9ce34, #ee2a7b, #6228d7)" }}>
        <span class="block rounded-full bg-white p-[2px]"><Face m={props.m} px={32} /></span>
      </span>
      <span class="t-mock-14-18 min-w-0 flex-1 truncate font-semibold" dir="auto">{bare(props.m.handle)}</span>
      <Glyph name="more" class="size-5 shrink-0" />
    </div>
    <InstagramFrame media={props.m.media} place={props.m.place} />
    <div class="flex items-center p-3" aria-hidden="true">
      <Actions icons={["heart", "comment", "send"]} class="gap-4" size="size-6" />
      <Glyph name="bookmark" class="ml-auto size-6" />
    </div>
    <div class="px-3 pb-3">
      <p class="t-mock-14-18 font-semibold">Be the first to like this</p>
      <PostText m={props.m} part={0} size="t-mock-14-18" link="text-[#00376b]" lead={<span class="font-semibold">{bare(props.m.handle)} </span>} clip={{ lines: 2, chars: 125, more: "… more" }} />
      {/* Later parts are the first comments on the post, in order. */}
      <Show when={props.m.followUps.length > 0}>
        <ol class="mt-1 flex flex-col gap-0.5" aria-label="Comments">
          <For each={props.m.followUps}>
            {(comment) => <li class="t-mock-14-18 wrap-anywhere whitespace-pre-wrap"><span class="font-semibold">{bare(props.m.handle)} </span>{linked(comment.body, "text-[#00376b]")}</li>}
          </For>
        </ol>
      </Show>
      <p class="t-mock-12 mt-1 text-[#737373]">now</p>
    </div>
  </div>
)

/** TikTok's screen: the video behind, "Following | For You" and search on top, the account's words at the left bottom, the rail of buttons at the right. A canvas card is narrow, so its chrome is drawn smaller. */
const TikTokMock = (props: { readonly m: MockProps }) => {
  const small = () => props.m.place === "canvas"
  const icon = () => (small() ? "size-6" : "size-[34px]")
  const rail = "drop-shadow-[0_1px_2px_rgba(0,0,0,.45)]"
  const sound = () => `Original sound - ${bare(props.m.handle)}`

  return (
    <div class="mock-font px-3 py-3">
      <TikTokFrame media={props.m.media} place={props.m.place}>
        <div class="pointer-events-none absolute inset-0 flex flex-col justify-between text-white [text-shadow:0_1px_2px_rgba(0,0,0,.45)]">
          <div class="flex items-center justify-between bg-linear-to-b from-black/40 to-transparent px-3 pt-3 pb-6">
            <span class="w-6" />
            <p class="flex items-center gap-4 t-mock-17-24">
              <Show when={!small()}><span class="text-white/70">Following</span></Show>
              <span class="border-b-2 border-white pb-0.5">For You</span>
            </p>
            <Glyph name="search" class={`size-6 ${rail}`} />
          </div>
          <div class="flex items-end gap-3 bg-linear-to-t from-black/70 via-black/30 to-transparent px-3 pt-16 pb-3">
            <div class="min-w-0 flex-1">
              <p class="t-mock-16-24 truncate" dir="auto">{props.m.handle}</p>
              <PostText m={props.m} part={0} size="t-mock-15-20" link="font-bold" clip={{ lines: 2, chars: small() ? 36 : 52, more: "… more" }} />
              <p class="t-mock-14-18 mt-1.5 flex items-center gap-1.5" aria-hidden="true">
                <Glyph name="music" class="size-4" />
                {/* Two copies end to end, so the loop at half its width has no seam. */}
                <span class="min-w-0 flex-1 overflow-hidden whitespace-nowrap" data-marquee="">
                  <span class="mock-marquee flex w-max"><span class="pr-8">{sound()}</span><span class="pr-8">{sound()}</span></span>
                </span>
              </p>
            </div>
            <div class="flex flex-col items-center gap-3" aria-hidden="true">
              {/* The follow badge sits on the avatar's lower edge, as the app draws it. */}
              <span class={`relative mb-2 rounded-full border-2 border-white ${rail}`}>
                <Face m={props.m} px={small() ? 32 : 48} />
                <span class="absolute -bottom-2 left-1/2 flex size-5 -translate-x-1/2 items-center justify-center rounded-full bg-[#fe2c55]"><Glyph name="plus" class="size-3.5 text-white" /></span>
              </span>
              <Glyph name="heart" class={`${icon()} ${rail}`} weight={SOLID} />
              <Glyph name="comment" class={`${icon()} ${rail}`} weight={SOLID} />
              <Glyph name="bookmark" class={`${icon()} ${rail}`} weight={SOLID} />
              <Glyph name="forward" class={`${icon()} ${rail}`} weight={SOLID} />
              {/* The sound's record, with the account's picture as its label. */}
              <span class="mock-spin flex size-10 items-center justify-center rounded-full bg-[#222] ring-4 ring-[#222]/60"><Face m={props.m} px={22} /></span>
            </div>
          </div>
        </div>
      </TikTokFrame>
    </div>
  )
}

/** The Shorts mark, filled, on a 24 grid (Material Symbols' youtube_shorts, Apache 2.0). */
const SHORTS_MARK =
  "M10 14.65v-5.3L15 12l-5 2.65zm7.77-4.33-1.2-.5L18 9.06c1.84-.96 2.53-3.23 1.56-5.06s-3.24-2.53-5.07-1.56L6 7.94c-.9.47-1.58 1.29-1.88 2.26s-.18 2.03.28 2.94c.48.9 1.28 1.57 2.25 1.88l1.2.5L6 14.94c-1.84.96-2.53 3.23-1.56 5.06s3.24 2.53 5.07 1.56L18 16.06c.9-.47 1.58-1.29 1.88-2.26s.18-2.03-.28-2.94c-.48-.9-1.28-1.57-2.25-1.88z"

/** The Shorts player: the video behind, the Shorts mark and a menu on top, the channel and the title at the left bottom, the rail of buttons at the right. It shares TikTok's 9:16 frame. */
const YouTubeMock = (props: { readonly m: MockProps }) => {
  const small = () => props.m.place === "canvas"
  const icon = () => (small() ? "size-6" : "size-[30px]")
  const rail = "drop-shadow-[0_1px_2px_rgba(0,0,0,.45)]"
  /** Shorts shows the title (the person's, or the text's first line cut to 100 characters), never the description. */
  const title = (): MockProps => ({ ...props.m, text: props.m.youtubeTitle ?? youtubeTitle(props.m.text), split: null })

  return (
    <div class="mock-font px-3 py-3">
      <TikTokFrame media={props.m.media} place={props.m.place}>
        <div class="pointer-events-none absolute inset-0 flex flex-col justify-between text-white [text-shadow:0_1px_2px_rgba(0,0,0,.45)]">
          <div class="flex items-center justify-between bg-linear-to-b from-black/40 to-transparent px-3 pt-3 pb-6">
            <p class="t-mock-17-24 flex items-center gap-1 font-semibold" data-testid="shorts-mark">
              <svg viewBox="0 0 24 24" aria-hidden="true" class={`size-6 fill-current ${rail}`}><path d={SHORTS_MARK} /></svg>
              Shorts
            </p>
            <Glyph name="search" class={`size-6 ${rail}`} />
          </div>
          <div class="flex items-end gap-3 bg-linear-to-t from-black/70 via-black/30 to-transparent px-3 pt-16 pb-3">
            <div class="min-w-0 flex-1 space-y-1.5">
              <p class="flex items-center gap-2" aria-hidden="true">
                <Face m={props.m} px={small() ? 24 : 32} />
                <span class="t-mock-14-18 min-w-0 truncate font-semibold" dir="auto" data-testid="shorts-handle">{props.m.handle}</span>
                <span class="t-mock-14-18 shrink-0 rounded-full bg-white px-2.5 py-1 font-semibold text-black [text-shadow:none]">Subscribe</span>
              </p>
              <div class="line-clamp-2" data-testid="shorts-title"><PostText m={title()} part={0} size="t-mock-15-20" link="font-bold" /></div>
            </div>
            <div class="flex flex-col items-center gap-4" aria-hidden="true">
              <Glyph name="like" class={`${icon()} ${rail}`} weight={SOLID} />
              <Glyph name="comment" class={`${icon()} ${rail}`} weight={SOLID} />
              <Glyph name="forward" class={`${icon()} ${rail}`} weight={SOLID} />
              <Glyph name="more" class={`${icon()} ${rail}`} weight={SOLID} />
            </div>
          </div>
        </div>
      </TikTokFrame>
    </div>
  )
}

/** A Discord channel in the light theme: its name over the messages, each from the PostJr app, a later part answering the one before. */
const DiscordMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font text-[#2e3338]">
    <p class="t-mock-14-18 flex items-center gap-1.5 border-b border-[#e3e5e8] px-4 py-2.5" data-testid="discord-channel">
      <span class="font-semibold wrap-anywhere" dir="auto">{props.m.handle}</span>
      <span class="min-w-0 truncate text-[#5c5e66]" dir="auto">· {props.m.name}</span>
    </p>
    <ol class="flex flex-col gap-3 px-4 py-3" aria-label={props.m.followUps.length > 0 ? "Thread" : undefined}>
      <For each={Array.from({ length: props.m.followUps.length + 1 }, (_, part) => part)}>
        {(part) => (
          <li class="flex gap-3">
            <span class="t-mock-15-20 inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-[#5865f2] font-semibold text-white" aria-hidden="true">P</span>
            <div class="min-w-0 flex-1">
              <Show when={part > 0}><p class="t-mock-12 text-[#5c5e66]" aria-hidden="true">Replying to PostJr</p></Show>
              <p class="t-mock-14-18 flex items-center gap-1.5">
                <span class="font-semibold">PostJr</span>
                <span class="t-mock-12 rounded-[3px] bg-[#5865f2] px-1 font-semibold text-white">APP</span>
                <span class="text-[#5c5e66]">now</span>
              </p>
              <PostText m={props.m} part={part} size="t-mock-15-20" link="text-[#006ce7]" />
              <Show when={partMedia(props.m, part).length > 0}><div class="mt-2"><MediaGrid media={partMedia(props.m, part)} network="discord" place={props.m.place} /></div></Show>
            </div>
          </li>
        )}
      </For>
    </ol>
  </div>
)

/** A channel as Telegram draws it: the chat's header, then the message in a bubble on the chat's tinted ground, with the channel's name above its first line and the time and view count at the corner. Only the first part is sent. */
const TelegramMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font text-black">
    <div class="flex items-center gap-3 border-b border-[#e6e6e6] bg-white px-3 py-2">
      <Face m={props.m} px={40} />
      <div class="min-w-0">
        <div class="t-mock font-semibold truncate" dir="auto">{props.m.name}</div>
        <div class="t-mock-12 truncate text-[#707579]">{props.m.handle}</div>
      </div>
    </div>
    <div class="bg-[#dbe5cd] p-3">
      <div class="max-w-[28rem] overflow-hidden rounded-[12px] rounded-bl-[4px] bg-white shadow-[0_1px_1px_#0000001a]">
        <Show when={props.m.media.length > 0}><MediaGrid media={props.m.media} network="telegram" place={props.m.place} /></Show>
        <div class="px-2.5 pt-1.5 pb-1">
          <Show when={props.m.media.length === 0}><div class="t-mock-12 font-semibold text-[#3390ec] truncate" dir="auto">{props.m.name}</div></Show>
          <PostText m={props.m} part={0} size="t-mock" link="text-[#3390ec]" />
          <div class="t-mock-12 flex items-center justify-end gap-1 text-[#a0acb6]" aria-hidden="true">
            <Glyph name="views" class="size-3" />1
            <span>now</span>
          </div>
        </div>
      </div>
    </div>
  </div>
)

/** A Pin's closeup: the image or carousel with rounded corners, Save at the top, then the title, the description, the link's site and the account. The title and description are the text's first line and its rest (`pinterestPin`). */
const PinterestMock = (props: { readonly m: MockProps }) => {
  const pin = () => pinterestPin(props.m.text)
  const title = (): MockProps => ({ ...props.m, text: pin().title, split: null })
  const description = (): MockProps => ({ ...props.m, text: pin().description, split: pin().description === props.m.text ? props.m.split : null })

  const site = () => {
    try {
      return new URL(pin().link ?? "").host.replace(/^www\./, "")
    } catch {
      return null
    }
  }

  return (
    <div class="mock-font px-3 py-3 text-[#111]">
      <div class="mb-2 flex items-center" aria-hidden="true">
        <Actions icons={["heart", "share", "more"]} class="gap-4 text-[#111]" size="size-6" />
        <span class="t-mock-14-18 ml-auto rounded-full bg-[#e60023] px-4 py-2.5 font-semibold text-white">Save</span>
      </div>
      <div class="overflow-hidden rounded-2xl"><InstagramFrame media={props.m.media} place={props.m.place} /></div>
      <div class="mt-3 space-y-1.5">
        <Show when={site()}>{(host) => <p class="t-mock-12 truncate text-[#5f5f5f] underline" data-testid="pin-site">{host()}</p>}</Show>
        <div data-testid="pin-title" class="font-semibold"><PostText m={title()} part={0} size="t-mock-15-20" link="text-[#111] underline" /></div>
        <PostText m={description()} part={0} size="t-mock-14-18" link="text-[#111] underline" clip={{ lines: 4, chars: 160, more: "… more" }} />
        <p class="flex items-center gap-2 pt-1" aria-hidden="true">
          <Face m={props.m} px={32} />
          <span class="t-mock-14-18 min-w-0 truncate font-semibold" dir="auto" data-testid="pin-handle">{props.m.handle}</span>
        </p>
      </div>
    </div>
  )
}

/** Slack: the channel's name on top, the message from the PostJr app (never the account's owner) with its APP tag, and later parts as replies in the thread under it. */
const SlackMock = (props: { readonly m: MockProps }) => {
  const app = (): MockProps => ({ ...props.m, name: "PostJr" })

  return (
    <div class="mock-font text-[#1d1c1d]">
      <p class="t-mock-14-18 border-b border-[#dddddd] px-4 py-2 font-bold" data-testid="slack-channel">{props.m.handle}</p>
      <div class="flex gap-2 px-4 py-3">
        <Face m={app()} px={36} corners="rounded-lg" />
        <div class="min-w-0 flex-1">
          <div class="t-mock-14-18 flex items-baseline gap-1.5">
            <span class="font-black">PostJr</span>
            <span class="t-mock-12 rounded-[3px] bg-[#e8e8e8] px-1 font-bold text-[#616061]">APP</span>
            <span class="t-mock-12 text-[#616061]">now</span>
          </div>
          <PostText m={props.m} part={0} size="t-mock-15-20" link="text-[#1264a3]" />
          <Show when={props.m.media.length > 0}><div class="mt-2 max-w-[22.5rem]"><MediaGrid media={props.m.media} network="slack" place={props.m.place} /></div></Show>
          <Show when={props.m.followUps.length > 0}>
            <p class="t-mock-12 mt-2 font-semibold text-[#1264a3]">{props.m.followUps.length} {props.m.followUps.length === 1 ? "reply" : "replies"}</p>
            <ol class="mt-1 flex flex-col gap-2 border-l-2 border-[#dddddd] pl-3" aria-label="Replies in the thread">
              <For each={props.m.followUps}>
                {(reply, i) => (
                  <li class="t-mock-14-18 wrap-anywhere whitespace-pre-wrap">{linked(reply.body, "text-[#1264a3]")}<Show when={reply.media.length > 0}><span class="t-mock-12 block text-[#616061]">{reply.media.length} {reply.media.length === 1 ? "image" : "images"}</span></Show><span class="sr-only">Reply {i() + 1}</span></li>
                )}
              </For>
            </ol>
          </Show>
        </div>
      </div>
    </div>
  )
}

/** A Reddit post in a feed: the subreddit and who posted it, the title, the flair, the body or the image, and the vote, comment and share row. */
const RedditMock = (props: { readonly m: MockProps }) => {
  const subreddit = () => props.m.reddit?.subreddit ?? ""
  /** The title is the first line and the body the rest, each as Reddit shows it; the over-limit mark is left to the header's counter. */
  const title = (): MockProps => ({ ...props.m, text: redditTitle(props.m.text), split: null })

  return (
    <div class="mock-font px-4 pt-3 pb-3 text-[#1c1c1c]">
      <div class="t-mock-12 flex items-center gap-1.5 text-[#576f76]">
        <Face m={props.m} px={24} />
        <span class="shrink-0 font-semibold text-[#1c1c1c]" data-testid="reddit-subreddit">{subreddit() === "" ? "Choose a subreddit" : `r/${subreddit()}`}</span>
        <span class="shrink-0 whitespace-nowrap">• now</span>
        <span class="min-w-0 truncate" dir="auto" data-testid="reddit-handle">{props.m.handle}</span>
      </div>
      <div class="mt-2" data-testid="reddit-title"><PostText m={title()} part={0} size="t-mock-17-24" link="text-[#0079d3]" /></div>
      <Show when={props.m.reddit?.flair}>{(flair) => <span class="t-mock-12 mt-2 inline-block rounded-full bg-[#edeff1] px-2 py-0.5 font-medium" data-testid="reddit-flair">{flair()}</span>}</Show>
      <Show when={redditBody(props.m.text) !== ""}><p class="t-mock-15-20 mt-2 wrap-anywhere whitespace-pre-wrap text-[#1c1c1c]" dir="auto" data-testid="reddit-body">{linked(redditBody(props.m.text), "text-[#0079d3]")}</p></Show>
      <Show when={props.m.media.length > 0}><div class="mt-3"><MediaGrid media={props.m.media} network="reddit" place={props.m.place} /></div></Show>
      <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[#576f76]" aria-hidden="true">
        <span class="inline-flex items-center gap-1 rounded-full bg-[#edeff1] px-2 py-1"><Glyph name="up" class="size-4" /><span class="t-mock-12 font-semibold">Vote</span><Glyph name="down" class="size-4" /></span>
        <span class="inline-flex items-center gap-1 rounded-full bg-[#edeff1] px-2 py-1"><Glyph name="comment" class="size-4" /><span class="t-mock-12 font-semibold">Comment</span></span>
        <span class="inline-flex items-center gap-1 rounded-full bg-[#edeff1] px-2 py-1"><Glyph name="share" class="size-4" /><span class="t-mock-12 font-semibold">Share</span></span>
      </div>
      <Show when={props.m.followUps.length > 0}>
        <ol class="mt-3 space-y-2 border-t border-[#edeff1] pt-3" aria-label="Comments">
          <For each={props.m.followUps}>
            {(part) => (
              <li class="flex gap-2">
                <Face m={props.m} px={24} />
                <div class="min-w-0 flex-1">
                  <div class="t-mock-12 text-[#576f76]"><span class="font-semibold text-[#1c1c1c]">{props.m.handle}</span> • now</div>
                  <p class="t-mock-15-20 wrap-anywhere whitespace-pre-wrap" dir="auto">{part.body}</p>
                </div>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </div>
  )
}

/** The post as the account's network draws it. Only a network in `MOCKED` has one. */
export const NetworkMock = (props: MockProps) => (
  <Switch>
    <Match when={props.channel.network === "x"}><XMock m={props} /></Match>
    <Match when={props.channel.network === "threads"}><ThreadsMock m={props} /></Match>
    <Match when={props.channel.network === "bluesky"}><BlueskyMock m={props} /></Match>
    <Match when={props.channel.network === "mastodon"}><MastodonMock m={props} /></Match>
    <Match when={props.channel.network === "linkedin"}><LinkedInMock m={props} /></Match>
    <Match when={props.channel.network === "instagram"}><InstagramMock m={props} /></Match>
    <Match when={props.channel.network === "tiktok"}><TikTokMock m={props} /></Match>
    <Match when={props.channel.network === "youtube"}><YouTubeMock m={props} /></Match>
    <Match when={props.channel.network === "discord"}><DiscordMock m={props} /></Match>
    <Match when={props.channel.network === "telegram"}><TelegramMock m={props} /></Match>
    <Match when={props.channel.network === "pinterest"}><PinterestMock m={props} /></Match>
    <Match when={props.channel.network === "slack"}><SlackMock m={props} /></Match>
    <Match when={props.channel.network === "reddit"}><RedditMock m={props} /></Match>
  </Switch>
)
