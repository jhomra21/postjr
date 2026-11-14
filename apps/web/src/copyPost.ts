import { Array as Arr } from "effect"
import { api } from "./api.ts"

/**
 * A new post with a saved post's body, media, thread, canvas, notes and per-account copies: what Duplicate and Post again both start from.
 * `channelIds` narrows the accounts (the copies of the others are left out). `dueAt` schedules the copy then; `plannedAt` plans a draft.
 */
export const copyPost = async (postId: string, options: { channelIds?: ReadonlyArray<string>; dueAt?: number; plannedAt?: number } = {}) => {
  const { body, media, thread, canvas, notes, attachedNotes, variants, channelIds: saved } = await api.post(postId)
  const channelIds = options.channelIds ?? saved

  const schedule = options.dueAt !== undefined && Arr.isReadonlyArrayNonEmpty(channelIds) ? { channelIds, dueAt: options.dueAt } : undefined

  return api.createPost({
    body,
    media,
    thread,
    canvas,
    notes,
    attachedNotes,
    variants: variants.filter((v) => channelIds.includes(v.channelId)),
    channelIds,
    plannedAt: options.plannedAt,
    schedule,
  })
}
