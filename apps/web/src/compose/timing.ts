import type { PartTiming } from "@postjr/domain/api"
import { PART_COUNTS, type Network } from "@postjr/domain/networks"

/** When a later part goes, as the composer holds it: a number of 0 means that wait is not used. */
export interface Timing {
  delayMinutes: number
  minLikes: number
  minReplies: number
}

export const RIGHT_AWAY: Timing = { delayMinutes: 0, minLikes: 0, minReplies: 0 }

/** The likes a part waits for when "When it reaches" is chosen. */
export const DEFAULT_LIKES = 50

export const DEFAULT_REPLIES = 3

/** The same choices the "Send the rest" menu and each network's own menu offer. */
export const REST_CHOICES = [
  { key: "now", label: "Right away", timing: RIGHT_AWAY },
  { key: "delay", label: "After 30 minutes", timing: { ...RIGHT_AWAY, delayMinutes: 30 } },
  { key: "likes", label: `When it reaches ${DEFAULT_LIKES} likes`, timing: { ...RIGHT_AWAY, minLikes: DEFAULT_LIKES } },
] as const

export const sameTiming = (a: Timing, b: Timing) => a.delayMinutes === b.delayMinutes && a.minLikes === b.minLikes && a.minReplies === b.minReplies

/** The menu choice that is exactly this timing, if there is one. */
export const choiceOf = (timing: Timing) => REST_CHOICES.find((c) => sameTiming(c.timing, timing))?.key

export const timingOf = (t: { readonly delayMinutes?: number | undefined; readonly minLikes?: number | undefined; readonly minReplies?: number | undefined }): Timing => ({
  delayMinutes: t.delayMinutes ?? 0,
  minLikes: t.minLikes ?? 0,
  minReplies: t.minReplies ?? 0,
})

/** What a save carries: only the waits in use, since the client's codec would send an explicit undefined as null. */
export const wireTiming = (t: Timing): typeof PartTiming.Type => ({
  ...(t.delayMinutes > 0 && { delayMinutes: t.delayMinutes }),
  ...(t.minLikes > 0 && { minLikes: t.minLikes }),
  ...(t.minReplies > 0 && { minReplies: t.minReplies }),
})

/** Which counts the accounts chosen can be waited on; with none chosen yet, all that any network reads. */
export const readable = (networks: ReadonlyArray<Network>) => {
  const reads = (what: "likes" | "replies") => (networks.length === 0 ? Object.values(PART_COUNTS) : networks.map((n) => PART_COUNTS[n])).some((counts) => counts?.includes(what))

  return { likes: reads("likes"), replies: reads("replies") }
}
