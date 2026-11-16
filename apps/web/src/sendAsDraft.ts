import type { Publication } from "@postjr/domain/api"
import { api } from "./api.ts"

/** Switching back to a direct TikTok post needs a privacy the person chose, and the copy holds none (the composer saves an inbox copy without one). */
export class NeedsChoice extends Error {}

/** The networks whose copy can go out as a draft instead of a post. */
export const canSendAsDraft = (copy: Pick<Publication, "network">) => copy.network === "tiktok" || copy.network === "youtube"

/**
 * Saves one scheduled copy's settings so that it goes out as a draft (TikTok `mode: "inbox"`, YouTube `privacy: "private"`), or back to a
 * direct post. It is an ordinary save without a schedule: every scheduled copy keeps its time, the other copies stay as they are, and a
 * post edited since it was read is refused (409) like any edit. The rest of the copy's settings are kept, so a TikTok copy switched back
 * posts with the privacy it had before; a YouTube copy goes back as public.
 */
export const setSendAsDraft = async (copy: Publication, draft: boolean) => {
  const post = await api.post(copy.postId)
  const saved = post.variants.find((v) => v.channelId === copy.channelId) ?? { channelId: copy.channelId, body: null }

  if (copy.network === "tiktok" && !draft && !saved.tiktok?.privacy) throw new NeedsChoice()

  const settings = copy.network === "tiktok" ? { tiktok: { ...saved.tiktok, mode: draft ? "inbox" as const : "direct" as const } } : { youtube: { ...saved.youtube, privacy: draft ? "private" as const : "public" as const } }
  const { body, media, thread, canvas, notes, attachedNotes, channelIds, plannedAt, shortenLinks, variants, revision } = post

  return api.updatePost(post.id, {
    body,
    media,
    thread,
    canvas,
    notes,
    attachedNotes,
    channelIds,
    plannedAt,
    shortenLinks,
    variants: [...variants.filter((v) => v.channelId !== copy.channelId), { ...saved, ...settings }],
    expectedRevision: revision,
  })
}
