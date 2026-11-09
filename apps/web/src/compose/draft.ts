import type { CanvasItem, Channel, Media } from "@j-post/domain/api"
import { type MediaFacts, rulesFor, validateVariant } from "@j-post/domain/networks"
import { type TikTokDraft, tiktokIssues } from "../components/TikTokSettings.tsx"

export type DraftMedia = MediaFacts & { assetId: string; alt: string; url: string; describing?: boolean }

export type DraftItem = { -readonly [K in keyof CanvasItem]: CanvasItem[K] }

/** What the composer edits: the saved content plus the choices around sending it. */
export interface Draft {
  body: string
  media: Array<DraftMedia>
  /** Media kept with the draft on the canvas; items also in `media` show a tick. */
  canvas: Array<DraftItem>
  /** Channel id to its own text. Absent means the account posts the shared text. */
  overrides: Record<string, string>
  /** TikTok channel id to its settings. */
  tiktok: Record<string, TikTokDraft>
  selected: Array<string>
  when: "now" | "later"
  at: string
}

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

export const rulesOf = (channel: Channel) => rulesFor(channel.network, channel.limits)

/**
 * The text one account posts: its own copy once edited, the shared text until
 * then. The copy tabs, the previews and every counter resolve a copy here, so
 * they cannot drift.
 */
export const copyOf = (draft: Draft, channelId: string) => draft.overrides[channelId] ?? draft.body

/** What keeps a channel's version from being sent. */
export const issuesOf = (channel: Channel, draft: Draft) => [
  ...validateVariant(rulesOf(channel), copyOf(draft, channel.id), draft.media),
  ...(channel.network === "tiktok" ? tiktokIssues(draft.tiktok[channel.id]) : []),
]
