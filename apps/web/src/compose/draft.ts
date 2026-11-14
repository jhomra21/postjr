import { type CanvasItem, type Channel, type Media, type MediaRef, Note } from "@postjr/domain/api"
import { COMMENTS, type MediaFacts, rulesFor, sendsParts, validateVariant, X_COMMUNITY_PROBLEM, xCommunityIdOf } from "@postjr/domain/networks"
import { withNotes, withShortLinks } from "@postjr/domain/text"
import { type TikTokDraft, tiktokIssues, tiktokSettings } from "../components/TikTokSettings.tsx"
import type { Content } from "./autosave.ts"
import type { RepeatDraft } from "./repeat.ts"
import { type Timing, wireTiming } from "./timing.ts"

export type DraftMedia = MediaFacts & { assetId: string; alt: string; url: string; describing?: boolean; describeFailed?: boolean }

/** Index in the shortened list after removing `from`, for a pointer position within a target slot. */
export const reorderIndex = (from: number, targetIndex: number, pointerAfterMid: boolean) => {
  const target = targetIndex + Number(pointerAfterMid)

  return Math.max(0, target - Number(from < target))
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

export type DraftItem = CanvasItem extends infer Item ? Item extends object ? Mutable<Item> : never : never

/** What the composer edits: the saved content plus the choices around sending it. */
export interface Draft {
  body: string
  media: Array<DraftMedia>
  /** Media kept with the draft on the canvas; items also in `media` show a tick. */
  canvas: Array<DraftItem>
  notes: Array<typeof Note.Type>
  attachedNotes: Array<string>
  /** The parts after the first, in order. Their media is kept as the post has it; the composer writes their text. */
  thread: Array<{ body: string; media: Array<MediaRef> } & Timing>
  /** Channel id to when its later parts go, in place of each part's own. Absent means the parts' own. */
  later: Record<string, Timing>
  /** Channel id to its own text. Absent means the account posts the shared text. */
  overrides: Record<string, string>
  /** Channel id to its own media; an empty list posts no media. Absent means the account posts the shared media. */
  mediaOverrides: Record<string, Array<DraftMedia>>
  /** TikTok channel id to its settings. */
  tiktok: Record<string, TikTokDraft>
  /** X channel id to its X Community, as typed: the link or the number. Absent means no community. */
  xCommunity: Record<string, string>
  selected: Array<string>
  /** Links in the text are sent as short links; the counters and previews read the shortened text. */
  shortenLinks: boolean
  when: "now" | "later"
  at: string
  repeat: RepeatDraft
}

/** A new post starts on "later" with an empty time: nothing is sent until "Now" or a valid time is chosen. */
export const timeChosen = (when: Draft["when"], at: string) => when === "now" || !Number.isNaN(Date.parse(at))

export const toDraft = (media: Media, alt: string): DraftMedia => ({
  assetId: media.id,
  alt,
  url: media.url,
  kind: media.kind,
  mime: media.mime,
  bytes: media.bytes,
  width: media.width,
  height: media.height,
  durationMs: media.durationMs,
})

/** The asset behind an attachment, as the stage and the canvas draw it. */
export const toMedia = (m: DraftMedia): Media => ({ id: m.assetId, kind: m.kind, mime: m.mime, bytes: m.bytes, width: m.width, height: m.height, durationMs: m.durationMs, url: m.url })

/** What a save carries: the draft's content and the time chosen for it, without the rest of the choices around sending it. */
export const toContent = (draft: Draft): Content => ({
  plannedAt: draft.when === "later" && Number.isFinite(Date.parse(draft.at)) ? Date.parse(draft.at) : null,
  body: draft.body,
  media: draft.media.map(({ assetId, alt }) => ({ assetId, alt })),
  canvas: draft.canvas.map((item) => ({ ...item })),
  notes: draft.notes.map((note) => ({ ...note })),
  attachedNotes: [...draft.attachedNotes],
  thread: draft.thread.map((part) => ({ body: part.body, media: part.media.map((ref) => ({ ...ref })), delayMinutes: part.delayMinutes, ...wireTiming(part) })),
  channelIds: [...draft.selected],
  shortenLinks: draft.shortenLinks,
  variants: [...new Set([...Object.keys(draft.overrides), ...Object.keys(draft.mediaOverrides), ...Object.keys(draft.tiktok), ...Object.keys(draft.xCommunity), ...Object.keys(draft.later)])].map((channelId) => {
    const tiktok = tiktokSettings(draft.tiktok[channelId])
    const own = draft.mediaOverrides[channelId]
    const community = draft.xCommunity[channelId]
    const rest = draft.later[channelId]

    // The client's JSON codec would send an explicit undefined as null, so a variant without settings or media of its own has no such key.
    return { channelId, body: draft.overrides[channelId] ?? null, ...(own && { media: own.map(({ assetId, alt }) => ({ assetId, alt })) }), ...(tiktok && { tiktok }), ...(community && { xCommunityId: community }), ...(rest && { later: wireTiming(rest) }) }
  }),
})

/** The media one account posts: its own once chosen, the shared media until then. */
export const mediaOf = (draft: Draft, channelId: string) => draft.mediaOverrides[channelId] ?? draft.media

export const rulesOf = (channel: Channel) => rulesFor(channel.network, channel.limits)

/** What a network that insists on media is missing: "video" where it takes no images, "media" where an image or a video would do; null when it has what it needs. */
export const mediaNeedOf = (channel: Channel, draft: Draft): "video" | "media" | null => {
  const rules = rulesOf(channel)
  const media = mediaOf(draft, channel.id)

  if (!rules.requiresMedia || media.some((m) => m.kind === "video")) return null

  return rules.maxImages === 0 ? "video" : media.length === 0 ? "media" : null
}

/**
 * The text one account posts: its own copy once edited, the shared text until
 * then. The copy tabs, the previews and every counter resolve a copy here, so
 * they cannot drift.
 */
export const copyOf = (draft: Draft, channelId: string) => received(draft, withNotes(draft.overrides[channelId] ?? draft.body, draft.notes, draft.attachedNotes))

/** True while the account's version has neither words nor media: nothing to check yet, so nothing is a fault. */
export const blankOf = (draft: Draft, channel: Channel) => copyOf(draft, channel.id).trim() === "" && mediaOf(draft, channel.id).length === 0

/** The text as the network receives it, so every part of a thread is counted with its links shortened. */
const received = (draft: Draft, text: string) => (draft.shortenLinks ? withShortLinks(text, window.location.origin) : text)

/** The follow-up parts an account sends: a network without threads posts part 1 alone. */
export const followUpsOf = (draft: Draft, channel: Channel) => (sendsParts(channel.network) ? draft.thread : [])

/** The texts an account posts, one per part. */
export const partsOf = (draft: Draft, channel: Channel) => [copyOf(draft, channel.id), ...followUpsOf(draft, channel).map((part) => received(draft, part.body))]

/** Characters the account's fullest part has left; negative when a part is over. */
export const roomOf = (draft: Draft, channel: Channel) => {
  const rules = rulesOf(channel)

  return Math.min(...partsOf(draft, channel).map((text) => rules.maxChars - rules.length(text)))
}

/** A comment is words only: it needs no media, and the network's text limit still applies. */
const commentIssues = (rules: ReturnType<typeof rulesOf>, text: string, media: number) => [
  ...(text.trim() === "" ? ["Write the comment."] : []),
  ...(media > 0 ? [`${rules.label} comments are text only.`] : []),
  ...(rules.length(text) > rules.maxChars ? [`${rules.label} allows ${rules.maxChars} characters; this has ${rules.length(text)}.`] : []),
]

/** What keeps a channel's version from being sent; a thread names the part. */
export const issuesOf = (channel: Channel, draft: Draft) => {
  const rules = rulesOf(channel)
  const follow = followUpsOf(draft, channel)
  const first = validateVariant(rules, copyOf(draft, channel.id), mediaOf(draft, channel.id))
  const named = (index: number, issues: ReadonlyArray<string>) => (follow.length > 0 ? issues.map((issue) => `Part ${index + 1}: ${issue}`) : issues)

  return [
    ...named(0, first),
    // Media on a follow-up is checked by the server, which has the files' sizes.
    ...follow.flatMap((part, i) => named(i + 1, COMMENTS.has(channel.network) ? commentIssues(rules, received(draft, part.body), part.media.length) : part.media.length > 0 && part.body.trim() === "" ? [] : validateVariant(rules, received(draft, part.body), []))),
    ...(channel.network === "tiktok" ? tiktokIssues(draft.tiktok[channel.id]) : []),
    ...(channel.network === "x" && draft.xCommunity[channel.id] && xCommunityIdOf(draft.xCommunity[channel.id]!) === null ? [X_COMMUNITY_PROBLEM] : []),
  ]
}
