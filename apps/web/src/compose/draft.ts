import { type CanvasItem, type Channel, type Media, Note } from "@postjr/domain/api"
import { charLimit, COMMENTS, EMPTY_POST, type MediaFacts, redditMediaProblems, rulesFor, sendsParts, validateVariant, X_COMMUNITY_PROBLEM, xCommunityIdOf } from "@postjr/domain/networks"
import { withNotes, withShortLinks } from "@postjr/domain/text"
import { type RedditDraft, redditIssues, redditSettings } from "../components/RedditSettings.tsx"
import { type TikTokDraft, tiktokIssues, tiktokSettings } from "../components/TikTokSettings.tsx"
import { type PinterestDraft, pinterestIssues, pinterestSettings } from "../components/PinterestSettings.tsx"
import { type YouTubeDraft, youtubeIssues, youtubeSettings } from "../components/YouTubeSettings.tsx"
import type { Content } from "./autosave.ts"
import type { Edits } from "./media-jobs.ts"
import type { RepeatDraft } from "./repeat.ts"
import { type Timing, wireTiming } from "./timing.ts"

/**
 * Work the browser is doing on an attachment: a new file is processed and uploaded, an edit re-processes the file it
 * came from. A `fresh` item has no stored asset yet, so it stays out of saves, previews and checks until it has one.
 */
export interface MediaWork {
  readonly state: "processing" | "uploading" | "failed"
  /** Share of processing done, 0 to 1; upload has no measure. */
  readonly progress: number
  readonly fresh: boolean
  /** Why it failed. */
  readonly error?: string | undefined
  /** What it is doing beyond the progress, such as resuming after the page was in the background. */
  readonly note?: string | undefined
}

/** What can be edited of an attachment made in this session: its source file is held, and `applied` is what the stored asset was made with. */
export interface MediaEdit {
  readonly durationMs: number
  readonly canDecode: boolean
  readonly applied: Edits
}

export type DraftMedia = MediaFacts & { assetId: string; alt: string; url: string; describing?: boolean; describeFailed?: boolean; work?: MediaWork; edit?: MediaEdit }

/** The attachments that are stored assets: a file still on its way up is not part of the post. */
export const settled = (media: ReadonlyArray<DraftMedia>) => media.filter((m) => !m.work?.fresh)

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
  /** The parts after the first, in order, each with the media it carries. */
  thread: Array<{ body: string; media: Array<DraftMedia> } & Timing>
  /** Channel id to when its later parts go, in place of each part's own. Absent means the parts' own. */
  later: Record<string, Timing>
  /** Channel id to its own text. Absent means the account posts the shared text. */
  overrides: Record<string, string>
  /** Channel id to its own media; an empty list posts no media. Absent means the account posts the shared media. */
  mediaOverrides: Record<string, Array<DraftMedia>>
  /** TikTok channel id to its settings. */
  tiktok: Record<string, TikTokDraft>
  /** YouTube channel id to its settings. */
  youtube: Record<string, YouTubeDraft>
  /** Pinterest channel id to the board its Pin goes to. */
  pinterest: Record<string, PinterestDraft>
  /** Reddit channel id to its settings. */
  reddit: Record<string, RedditDraft>
  /** X channel id to its X Community, as typed: the link or the number. Absent means no community. */
  xCommunity: Record<string, string>
  selected: Array<string>
  /** Links in the text are sent as short links; the counters and previews read the shortened text. */
  shortenLinks: boolean
  at: string
  repeat: RepeatDraft
}

/** A post has a time or has none: it starts with none, and nothing is scheduled until a valid one is chosen. */
export const timeChosen = (at: string) => !Number.isNaN(Date.parse(at))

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
  plannedAt: timeChosen(draft.at) ? Date.parse(draft.at) : null,
  body: draft.body,
  media: settled(draft.media).map(({ assetId, alt }) => ({ assetId, alt })),
  canvas: draft.canvas.map((item) => ({ ...item })),
  notes: draft.notes.map((note) => ({ ...note })),
  attachedNotes: [...draft.attachedNotes],
  thread: draft.thread.map((part) => ({ body: part.body, media: settled(part.media).map(({ assetId, alt }) => ({ assetId, alt })), delayMinutes: part.delayMinutes, ...wireTiming(part) })),
  channelIds: [...draft.selected],
  shortenLinks: draft.shortenLinks,
  variants: [...new Set([...Object.keys(draft.overrides), ...Object.keys(draft.mediaOverrides), ...Object.keys(draft.tiktok), ...Object.keys(draft.youtube), ...Object.keys(draft.pinterest), ...Object.keys(draft.reddit), ...Object.keys(draft.xCommunity), ...Object.keys(draft.later)])].map((channelId) => {
    const tiktok = tiktokSettings(draft.tiktok[channelId], isPhotoPost(draft, channelId))
    const youtube = youtubeSettings(draft.youtube[channelId])
    const pinterest = pinterestSettings(draft.pinterest[channelId])
    const reddit = redditSettings(draft.reddit[channelId])
    const own = draft.mediaOverrides[channelId]
    const community = draft.xCommunity[channelId]
    const rest = draft.later[channelId]

    // The client's JSON codec would send an explicit undefined as null, so a variant without settings or media of its own has no such key.
    return { channelId, body: draft.overrides[channelId] ?? null, ...(own && { media: settled(own).map(({ assetId, alt }) => ({ assetId, alt })) }), ...(tiktok && { tiktok }), ...(youtube && { youtube }), ...(pinterest && { pinterest }), ...(reddit && { reddit }), ...(community && { xCommunityId: community }), ...(rest && { later: wireTiming(rest) }) }
  }),
})

/** Every attachment of one account's list, stored or not: its own once chosen, the shared media until then. */
const listFor = (draft: Draft, channelId: string) => draft.mediaOverrides[channelId] ?? draft.media

/** The media one account posts: its stored attachments. */
export const mediaOf = (draft: Draft, channelId: string) => settled(listFor(draft, channelId))

/** Whether the account posts images, which TikTok sends as a photo carousel instead of a video. */
export const isPhotoPost = (draft: Draft, channelId: string) => mediaOf(draft, channelId).some((m) => m.kind === "image")

/** Whether any attachment of the draft, the post's, an account's own or a reply's, is still being processed or uploaded. */
export const uploadingAny = (draft: Draft) => [draft.media, ...Object.values(draft.mediaOverrides), ...draft.thread.map((part) => part.media)].some((list) => list.some((m) => m.work && m.work.state !== "failed"))

export const rulesOf = (channel: Channel) => rulesFor(channel.network, channel.limits)

/** Whether the network insists on media (an image or a video) and the account has none. */
export const needsMedia = (channel: Channel, draft: Draft) => rulesOf(channel).requiresMedia && listFor(draft, channel.id).length === 0

/**
 * The text one account posts: its own copy once edited, the shared text until
 * then. The copy tabs, the previews and every counter resolve a copy here, so
 * they cannot drift.
 */
export const copyOf = (draft: Draft, channelId: string) => received(draft, withNotes(draft.overrides[channelId] ?? draft.body, draft.notes, draft.attachedNotes))

/** True while the account's version has neither words nor media: nothing to check yet, so nothing is a fault. */
export const blankOf = (draft: Draft, channel: Channel) => copyOf(draft, channel.id).trim() === "" && listFor(draft, channel.id).length === 0

/** The text as the network receives it, so every part of a thread is counted with its links shortened. */
const received = (draft: Draft, text: string) => (draft.shortenLinks ? withShortLinks(text, window.location.origin) : text)

/** The follow-up parts an account sends: a network without threads posts part 1 alone. */
export const followUpsOf = (draft: Draft, channel: Channel) => (sendsParts(channel.network) ? draft.thread : [])

/** The texts an account posts, one per part. */
export const partsOf = (draft: Draft, channel: Channel) => [copyOf(draft, channel.id), ...followUpsOf(draft, channel).map((part) => received(draft, part.body))]

/** Characters the account's fullest part has left, or one part's when `part` is given (0 is the post, 1 its first reply); negative when over. */
export const roomOf = (draft: Draft, channel: Channel, part?: number) => {
  const rules = rulesOf(channel)

  const limit = charLimit(rules, isPhotoPost(draft, channel.id))
  const texts = partsOf(draft, channel)

  return Math.min(...(part === undefined ? texts : texts.slice(part, part + 1)).map((text) => limit - rules.length(text)))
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
  const own = listFor(draft, channel.id)
  // A file still going up is not yet media to check, but it is not a missing one either.
  const first = validateVariant(rules, copyOf(draft, channel.id), mediaOf(draft, channel.id)).filter((issue) => own.length === 0 || issue !== EMPTY_POST)
  const failed = own.some((m) => m.work?.fresh && m.work.state === "failed") ? ["A file did not upload. Retry it or remove it."] : []
  const named = (index: number, issues: ReadonlyArray<string>) => (follow.length > 0 ? issues.map((issue) => `${index === 0 ? "Post" : `Reply ${index}`}: ${issue}`) : issues)

  return [
    ...named(0, [...first, ...failed]),
    // Media on a follow-up is checked by the server, which has the files' sizes.
    ...follow.flatMap((part, i) => named(i + 1, COMMENTS.has(channel.network) ? commentIssues(rules, received(draft, part.body), part.media.length) : part.media.length > 0 && part.body.trim() === "" ? [] : validateVariant(rules, received(draft, part.body), []))),
    ...(channel.network === "tiktok" ? tiktokIssues(draft.tiktok[channel.id], isPhotoPost(draft, channel.id)) : []),
    ...(channel.network === "youtube" ? youtubeIssues(draft.youtube[channel.id], copyOf(draft, channel.id)) : []),
    ...(channel.network === "pinterest" ? pinterestIssues(draft.pinterest[channel.id]) : []),
    ...(channel.network === "reddit" ? [...redditIssues(draft.reddit[channel.id]), ...redditMediaProblems(copyOf(draft, channel.id), isPhotoPost(draft, channel.id))] : []),
    ...(channel.network === "x" && draft.xCommunity[channel.id] && xCommunityIdOf(draft.xCommunity[channel.id]!) === null ? [X_COMMUNITY_PROBLEM] : []),
  ]
}
