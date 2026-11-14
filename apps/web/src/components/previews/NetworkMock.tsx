import type { Channel } from "@postjr/domain/api"
import type { Network } from "@postjr/domain/networks"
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
  /** Texts of the parts after the first, as the network shows replies. */
  readonly followUps: ReadonlyArray<string>
  readonly media: ReadonlyArray<DraftMedia>
  readonly place: MediaPlace
}

/** Networks with a mock; any other (the test network) keeps the plain card. */
export const MOCKED: ReadonlySet<Network> = new Set(["x", "threads", "instagram", "linkedin", "bluesky", "mastodon", "tiktok"])

const GLYPHS = {
  comment: "M4 5h16v11H10l-6 4z",
  heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.4A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  repost: "M4 11V9a3 3 0 0 1 3-3h11m0 0-3-3m3 3-3 3M20 13v2a3 3 0 0 1-3 3H6m0 0 3 3m-3-3 3-3",
  share: "M12 15V4m0 0L8 8m4-4 4 4M5 13v6h14v-6",
  send: "M21 3 3 10l7 3 3 7zM10 13 21 3",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  views: "M5 20V10M12 20V4M19 20v-7",
  globe: "M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  more: "M4 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0M10.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0M17 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0",
  like: "M7 11v9H4v-9zM7 11l4-8c2 0 2.5 1.5 2 3l-.5 3H19a2 2 0 0 1 2 2.3l-1 6a2 2 0 0 1-2 1.7H7",
  music: "M9 18V5l11-2v13M3 18a3 3 0 1 0 6 0 3 3 0 0 0-6 0M14 16a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  reply: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 6 6v3",
  plus: "M12 5v14M5 12h14",
  forward: "M14 4l7 7-7 7v-4c-6 0-9 1.5-11 5 .5-6 4-10 11-10z",
  star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.2 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z",
} as const

type GlyphName = keyof typeof GLYPHS

/** A line icon on a 24 grid in the current colour. */
const Glyph = (props: { readonly name: GlyphName; readonly class?: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" class={`shrink-0 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${props.class ?? "size-5"}`}>
    <path d={GLYPHS[props.name]} />
  </svg>
)

/** A network's row of actions; decorative, as the mock has no counts to read. */
const Actions = (props: { readonly icons: ReadonlyArray<GlyphName>; readonly class: string; readonly size?: string }) => (
  <div class={`flex items-center ${props.class}`} aria-hidden="true">
    <For each={props.icons}>{(name) => <Glyph name={name} class={props.size ?? "size-5"} />}</For>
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
const PostText = (props: { readonly m: MockProps; readonly part: number; readonly link: string; readonly clip?: Clip; readonly lead?: JSX.Element; readonly size?: "t-body" | "t-mock" | "t-mock-15-20" | "t-mock-15-21" | "t-mock-14-21" | "t-mock-14-18" }) => {
  const [open, setOpen] = createSignal(false)
  const first = () => props.part === 0
  const text = () => (first() ? props.m.text : (props.m.followUps[props.part - 1] ?? ""))
  const split = () => (first() ? props.m.split : null)
  const cut = () => (props.clip && !split() && !open() ? clipped(text(), props.clip) : null)

  return (
    <p class={`${props.size ?? "t-body"} wrap-anywhere whitespace-pre-wrap`}>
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
const Chain = (props: { readonly m: MockProps; readonly px: number; readonly corners?: string; readonly line: string; readonly row: (part: number) => JSX.Element }) => {
  const parts = () => Array.from({ length: props.m.followUps.length + 1 }, (_, part) => ({ part }))

  return (
    <ol class="flex flex-col" aria-label={props.m.followUps.length > 0 ? "Thread" : undefined}>
      <For each={parts()}>
        {({ part }) => (
          <li class="flex gap-3">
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
  <div class="mock-font px-3 pt-3 text-[#0f1419]">
    <Chain
      m={props.m}
      px={40}
      line="bg-[#cfd9de]"
      row={(part) => (
        <>
          <div class="t-mock-15-20 flex flex-wrap items-baseline gap-x-1">
            <span class="font-bold wrap-anywhere">{props.m.name}</span>
            <span class="text-[#536471] wrap-anywhere">{props.m.handle}</span>
            <span class="text-[#536471]">· now</span>
            <Glyph name="more" class="ml-auto size-[18px] self-center text-[#536471]" />
          </div>
          <PostText m={props.m} part={part} size="t-mock-15-20" link="text-[#006fd6]" />
          <Show when={part === 0 && props.m.media.length > 0}><div class="mt-3"><MediaGrid media={props.m.media} network="x" place={props.m.place} /></div></Show>
          {/* Reply, repost, like and views are spaced across the row; bookmark and share sit together at its end. */}
          <div class="mt-2 flex max-w-[22rem] items-center justify-between text-[#536471]">
            <Actions icons={["comment", "repost", "heart", "views"]} class="flex-1 justify-between pr-3" size="size-[18px]" />
            <Actions icons={["bookmark", "share"]} class="gap-3" size="size-[18px]" />
          </div>
        </>
      )}
    />
  </div>
)

const ThreadsMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font px-3 pt-3 text-black">
    <Chain
      m={props.m}
      px={36}
      line="bg-[#d3d3d3]"
      row={(part) => (
        <>
          <div class="t-mock-15-21 flex items-start gap-1.5">
            <span class="min-w-0 flex-1 font-semibold wrap-anywhere">{bare(props.m.handle)} <span class="font-normal text-[#999]">now</span></span>
            <Glyph name="more" class="size-5 text-[#6b6b6b]" />
          </div>
          <PostText m={props.m} part={part} size="t-mock-15-21" link="text-[#0064e0]" />
          <Show when={part === 0 && props.m.media.length > 0}><div class="mt-2.5"><Carousel media={props.m.media} place={props.m.place} /></div></Show>
          <Actions icons={["heart", "comment", "repost", "send"]} class="mt-2.5 gap-4" />
        </>
      )}
    />
  </div>
)

const BlueskyMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font px-3 pt-3 text-black">
    <Chain
      m={props.m}
      px={42}
      line="bg-[#d4dbe2]"
      row={(part) => (
        <>
          <div class="t-mock-15-20 flex flex-wrap items-baseline gap-x-1">
            <span class="font-semibold wrap-anywhere">{props.m.name}</span>
            <span class="text-[#405168] wrap-anywhere">{props.m.handle}</span>
            <span class="text-[#405168]">· now</span>
          </div>
          <PostText m={props.m} part={part} size="t-mock-15-20" link="text-[#006aff]" />
          <Show when={part === 0 && props.m.media.length > 0}><div class="mt-2.5"><MediaGrid media={props.m.media} network="bluesky" place={props.m.place} /></div></Show>
          <Actions icons={["comment", "repost", "heart", "bookmark", "share", "more"]} class="mt-2.5 max-w-[20rem] justify-between pr-2 text-[#667b99]" size="size-[18px]" />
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
          <Show when={part === 0 && props.m.media.length > 0}><div class="mt-2.5"><MediaGrid media={props.m.media} network="mastodon" place={props.m.place} /></div></Show>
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
    <div class="flex items-start gap-2 px-3 pt-3">
      <Face m={props.m} px={48} />
      <div class="min-w-0 flex-1">
        <div class="t-mock-14-21 font-semibold wrap-anywhere">{props.m.name}</div>
        <div class="t-mock-12 flex items-center gap-1 text-[#00000099]">now • <Glyph name="globe" class="size-3.5" /><span class="sr-only">Public</span></div>
      </div>
      <Glyph name="more" class="size-5 text-[#00000099]" />
    </div>
    <div class="px-3 pt-2 pb-3"><PostText m={props.m} part={0} size="t-mock-14-21" link="font-semibold text-[#0a66c2]" clip={{ lines: 3, chars: 210, more: "…see more" }} /></div>
    <Show when={props.m.media.length > 0}><MediaGrid media={props.m.media} network="linkedin" place={props.m.place} /></Show>
    <div class="mt-1 flex justify-around border-t border-rule px-1 py-1.5" aria-hidden="true">
      <For each={LINKEDIN_ACTIONS}>
        {(action) => (
          <span class="t-mock-14-21 flex flex-col items-center gap-0.5 font-semibold text-[#00000099]">
            <Glyph name={action.icon} />
            {action.label}
          </span>
        )}
      </For>
    </div>
  </div>
)

const InstagramMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font text-[#262626]">
    <div class="flex items-center gap-2.5 px-3 py-2.5">
      <span class="rounded-full p-[2px]" style={{ background: "linear-gradient(45deg, #f9ce34, #ee2a7b, #6228d7)" }}>
        <span class="block rounded-full bg-white p-[2px]"><Face m={props.m} px={32} /></span>
      </span>
      <span class="t-mock-14-18 min-w-0 flex-1 wrap-anywhere"><span class="font-semibold">{bare(props.m.handle)}</span> <span class="text-[#737373]">• now</span></span>
      <Glyph name="more" />
    </div>
    <InstagramFrame media={props.m.media} place={props.m.place} />
    <div class="flex items-center px-3 pt-2.5" aria-hidden="true">
      <Actions icons={["heart", "comment", "send"]} class="gap-4" size="size-6" />
      <Glyph name="bookmark" class="ml-auto size-6" />
    </div>
    <div class="px-3 pt-1.5 pb-3">
      <p class="t-mock-14-18 font-semibold">Be the first to like this</p>
      <PostText m={props.m} part={0} size="t-mock-14-18" link="text-[#00376b]" lead={<span class="font-semibold">{bare(props.m.handle)} </span>} clip={{ lines: 2, chars: 125, more: "… more" }} />
      {/* Later parts are the first comments on the post, in order. */}
      <Show when={props.m.followUps.length > 0}>
        <ol class="mt-1 flex flex-col gap-0.5" aria-label="Comments">
          <For each={props.m.followUps}>
            {(comment) => <li class="t-mock-14-18 wrap-anywhere whitespace-pre-wrap"><span class="font-semibold">{bare(props.m.handle)} </span>{linked(comment, "text-[#00376b]")}</li>}
          </For>
        </ol>
      </Show>
      <p class="t-mock-14-18 mt-1 text-[#737373]">Add a comment…</p>
    </div>
  </div>
)

const TikTokMock = (props: { readonly m: MockProps }) => (
  <div class="mock-font px-3 py-3">
    <TikTokFrame media={props.m.media} place={props.m.place}>
      <div class="pointer-events-none absolute inset-x-0 bottom-0 flex items-end gap-2 bg-linear-to-t from-black/75 via-black/35 to-transparent px-3 pt-20 pb-11 text-white">
        <div class="min-w-0 flex-1">
          <p class="t-mock font-bold wrap-anywhere">{props.m.handle}</p>
          <PostText m={props.m} part={0} size="t-mock" link="font-bold" clip={{ lines: 3, chars: 100, more: "… more" }} />
          <p class="t-meta mt-1 flex items-center gap-1.5"><Glyph name="music" class="size-4" /><span class="min-w-0 wrap-anywhere">Original sound - {bare(props.m.handle)}</span></p>
        </div>
        <div class="flex flex-col items-center gap-4" aria-hidden="true">
          {/* The follow badge sits on the avatar's lower edge, as the app draws it. */}
          <span class="relative mb-2.5 rounded-full border-2 border-white">
            <Face m={props.m} px={36} />
            <span class="absolute -bottom-2 left-1/2 flex size-4 -translate-x-1/2 items-center justify-center rounded-full bg-[#fe2c55]"><Glyph name="plus" class="size-3 text-white" /></span>
          </span>
          <Glyph name="heart" class="size-7" />
          <Glyph name="comment" class="size-7" />
          <Glyph name="bookmark" class="size-7" />
          <Glyph name="forward" class="size-7" />
          {/* The sound's record, with the account's picture as its label. */}
          <span class="flex size-8 items-center justify-center rounded-full bg-[#222] ring-4 ring-[#222]/60"><Face m={props.m} px={18} /></span>
        </div>
      </div>
    </TikTokFrame>
  </div>
)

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
  </Switch>
)
