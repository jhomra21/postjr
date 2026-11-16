import type { Channel } from "@postjr/domain/api"
import { NETWORK_LABELS } from "../format.ts"
import type { Draft } from "./draft.ts"

/** The per-copy choices that make a copy a draft: TikTok's inbox mode, YouTube's private upload. */
type Settings = Pick<Draft, "tiktok" | "youtube">

/** True when this account gets the post as a draft, from the settings the composer already holds. */
export const goesAsDraft = (channel: Channel, settings: Settings) =>
  channel.network === "tiktok" ? settings.tiktok[channel.id]?.mode === "inbox" : channel.network === "youtube" && settings.youtube[channel.id]?.privacy === "private"

const where = (channel: Channel) => (channel.network === "youtube" ? "on YouTube (private)" : `on ${NETWORK_LABELS[channel.network]}`)

/**
 * What the chosen accounts get as drafts: `all` when every one does (the send control then says so), and the one sentence the
 * send zone shows. Empty `line` when none does.
 */
export const draftSummary = (channels: ReadonlyArray<Channel>, settings: Settings) => {
  const drafts = channels.filter((c) => goesAsDraft(c, settings))
  const all = drafts.length > 0 && drafts.length === channels.length
  const [only] = drafts
  const list = drafts.map((c) => `${c.handle} ${where(c)}`).join(", ")

  const line =
    drafts.length === 0 ? "" :
    all && only && channels.length === 1 ? `${only.handle} gets this as ${only.network === "youtube" ? "a private YouTube draft" : "a TikTok draft"}` :
    all ? `${channels.length === 2 ? "Both" : `All ${channels.length}`} accounts get a draft: ${list}` :
    `${drafts.length} of ${channels.length} accounts get a draft: ${list}`

  return { all, line }
}
