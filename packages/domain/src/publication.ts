export const PublicationStates = ["scheduled", "claimed", "publishing", "published", "failed", "unconfirmed", "cancelled"] as const
export type PublicationState = (typeof PublicationStates)[number]

/** States that still hold the post/channel slot (see the publication_live index). */
export const LiveStates: ReadonlySet<PublicationState> = new Set(["scheduled", "claimed", "publishing", "unconfirmed"])

/** How long a claim or an in-flight attempt owns its row. Matches the queue consumer's 15-minute wall clock. */
export const LEASE_MS = 15 * 60 * 1000
export const MAX_ATTEMPTS = 5

/** Retry delay after `attempt` failed attempts: 30 s doubling to 30 min, ±20% jitter. `random` is in [0, 1). */
export const backoffMs = (attempt: number, random: number): number => {
  const base = Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 30 * 60_000)
  return Math.round(base * (0.8 + 0.4 * random))
}
