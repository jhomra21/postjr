import { type CanvasItem, type Channel, type Media, Note } from "@postjr/domain/api"
import { type MediaFacts, rulesFor, validateVariant } from "@postjr/domain/networks"
import { withNotes, withShortLinks } from "@postjr/domain/text"
import { type TikTokDraft, tiktokIssues, tiktokSettings } from "../components/TikTokSettings.tsx"
import type { Content } from "./autosave.ts"
import type { RepeatDraft } from "./repeat.ts"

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
  /** Channel id to its own text. Absent means the account posts the shared text. */
  overrides: Record<string, string>
  /** TikTok channel id to its settings. */
  tiktok: Record<string, TikTokDraft>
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
  channelIds: [...draft.selected],
  shortenLinks: draft.shortenLinks,
  variants: [...new Set([...Object.keys(draft.overrides), ...Object.keys(draft.tiktok)])].map((channelId) => {
    const tiktok = tiktokSettings(draft.tiktok[channelId])

    // The client's JSON codec would send an explicit undefined as null, so a variant without settings has no tiktok key.
    return { channelId, body: draft.overrides[channelId] ?? null, ...(tiktok && { tiktok }) }
  }),
})

export const rulesOf = (channel: Channel) => rulesFor(channel.network, channel.limits)

/**
 * The text one account posts: its own copy once edited, the shared text until
 * then. The copy tabs, the previews and every counter resolve a copy here, so
 * they cannot drift.
 */
export const copyOf = (draft: Draft, channelId: string) => {
  const text = withNotes(draft.overrides[channelId] ?? draft.body, draft.notes, draft.attachedNotes)

  return draft.shortenLinks ? withShortLinks(text, window.location.origin) : text
}

/** What keeps a channel's version from being sent. */
export const issuesOf = (channel: Channel, draft: Draft) => [
  ...validateVariant(rulesOf(channel), copyOf(draft, channel.id), draft.media),
  ...(channel.network === "tiktok" ? tiktokIssues(draft.tiktok[channel.id]) : []),
]
