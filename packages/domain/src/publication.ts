export const PublicationStates = ["scheduled", "claimed", "publishing", "processing", "published", "failed", "unconfirmed", "cancelled"] as const

export type PublicationState = (typeof PublicationStates)[number]

/** Removal of a published post from its network. Null until someone asks for it. */
export const DeletionStates = ["pending", "deleted", "failed"] as const

export type DeletionState = (typeof DeletionStates)[number]

/** States that still hold the post/channel slot (see the publication_live index). */
export const LiveStates: ReadonlySet<PublicationState> = new Set(["scheduled", "claimed", "publishing", "processing", "unconfirmed"])

/** Live and not merely waiting: a post with one of these cannot be edited or deleted. */
export const InFlightStates: ReadonlySet<PublicationState> = new Set(["claimed", "publishing", "processing", "unconfirmed"])

/** A thread part's delay in milliseconds, from its minutes (none means right after). */
export const partDelayMs = (minutes: number | undefined) => (minutes ?? 0) * 60_000

/**
 * How long a claim or an in-flight attempt owns its row. A queue message gives
 * up after MESSAGE_BUDGET_MS, so a live consumer never outlasts its lease; a
 * row whose lease ran out was abandoned and the sweep takes it back.
 */
export const LEASE_MS = 5 * 60 * 1000

/**
 * Upper bound on one queue message's work, provider calls included. A message
 * that runs out (two slow publish calls after a token refresh, say) is cut
 * off; its row stays in `publishing` until LEASE_MS passes, and the sweep
 * then reconciles it. Slower, never wrong.
 */
export const MESSAGE_BUDGET_MS = 90_000

/** How long a channel lease lasts. Longer than MESSAGE_BUDGET_MS. */
export const CHANNEL_LEASE_MS = 120_000
export const MAX_ATTEMPTS = 5

/**
 * Rate-limit waits do not count as attempts (a daily quota resets within 24 hours), but all of a part's waits together may
 * not pass this. It sums the waits the network asked for instead of reading a clock, so the e2e test clock can step through it.
 */
export const RATE_LIMIT_PATIENCE_MS = 48 * 60 * 60_000

/** Retry delay after `attempt` failed attempts: 30 s doubling to 30 min, ±20% jitter. `random` is in [0, 1). */
export const backoffMs = (attempt: number, random: number): number => {
  const base = Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 30 * 60_000)

  return Math.round(base * (0.8 + 0.4 * random))
}

/**
 * The one Cron Trigger: daily maintenance (token refresh, channel health,
 * reconciling posts that need review, expired OAuth states, and, when a week
 * has passed since the last, the removal of media nothing has named for a
 * week), plus re-arming the
 * alarm of every workspace with a due post or feed as a last resort.
 * Publishing and feed checks run on the workspace alarms, never on this.
 */
export const MAINTENANCE_CRON = "17 4 * * *"
