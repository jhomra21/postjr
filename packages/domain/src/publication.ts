export const PublicationStates = ["scheduled", "claimed", "publishing", "processing", "published", "failed", "unconfirmed", "cancelled"] as const

export type PublicationState = (typeof PublicationStates)[number]

/** Removal of a published post from its network. Null until someone asks for it. */
export const DeletionStates = ["pending", "deleted", "failed"] as const

export type DeletionState = (typeof DeletionStates)[number]

/** States that still hold the post/channel slot (see the publication_live index). */
export const LiveStates: ReadonlySet<PublicationState> = new Set(["scheduled", "claimed", "publishing", "processing", "unconfirmed"])

/** Live and not merely waiting: a post with one of these cannot be edited or deleted. */
export const InFlightStates: ReadonlySet<PublicationState> = new Set(["claimed", "publishing", "processing", "unconfirmed"])

/**
 * Every move a publication makes, and the states it may be made from. The publisher builds each write from this table
 * (apps/worker/src/publisher/transitions.ts), so a state change that is not listed here cannot be written, and a write
 * never lands on a row that has moved on. docs/state-machines/publishing.md draws it.
 *
 * Owner decisions that resolve an unconfirmed copy use the same table, with the row id and workspace as their fence.
 */
export const PublicationEvents = {
  /** Due, and taken by a claimer under a claim token. */
  claim: { from: ["scheduled"], to: "claimed" },
  /** The claim went unused: its lease ran out, the channel stayed busy, or a part is waiting for a count. */
  release: { from: ["claimed"], to: "scheduled" },
  /** The message that holds the claim begins an attempt. */
  start: { from: ["claimed"], to: "publishing" },
  /** The network accepted the work and will finish later. */
  park: { from: ["publishing"], to: "processing" },
  /** A check of parked work takes the row back to ask the network to finish it. */
  resume: { from: ["processing"], to: "publishing" },
  /** The last part is on the network. */
  land: { from: ["publishing", "unconfirmed"], to: "published" },
  /** A thread ends early and the copy stays published with the parts already out. */
  endThread: { from: ["claimed", "publishing"], to: "published" },
  /** A part is on the network and the next goes at once, under a new claim. */
  advance: { from: ["publishing", "unconfirmed"], to: "claimed" },
  /** A try that did not land, or a next part that waits for its time: back to scheduled. */
  reschedule: { from: ["publishing", "unconfirmed"], to: "scheduled" },
  /** The post will not go out on its own. */
  fail: { from: ["claimed", "publishing", "processing", "unconfirmed"], to: "failed" },
  /** The network may have the post and nobody has confirmed it. Never retried without proof. */
  unconfirm: { from: ["publishing", "processing"], to: "unconfirmed" },
  /** An unconfirmed copy nobody could confirm in UNCONFIRMED_PATIENCE_MS. */
  expire: { from: ["unconfirmed"], to: "failed" },
  ownerPublish: { from: ["unconfirmed"], to: "published" },
  ownerRetry: { from: ["unconfirmed"], to: "scheduled" },
  ownerCancel: { from: ["unconfirmed"], to: "cancelled" },
} as const satisfies Record<string, { readonly from: ReadonlyArray<PublicationState>; readonly to: PublicationState }>

export type PublicationEvent = keyof typeof PublicationEvents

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

// A message ends before its channel lease, and that before the row's lease, or two messages could work on one row.
if (!(MESSAGE_BUDGET_MS < CHANNEL_LEASE_MS && CHANNEL_LEASE_MS < LEASE_MS)) throw new Error("MESSAGE_BUDGET_MS < CHANNEL_LEASE_MS < LEASE_MS must hold")

export const MAX_ATTEMPTS = 5

/**
 * After a provider call whose answer was lost, the network may still be committing it: a write can land minutes after the
 * client gave up. The first look waits this long, so "nothing there yet" is not taken for "never posted". Only a look made
 * after it may start a new attempt.
 */
export const RECONCILE_SETTLE_MS = 5 * 60_000

/** An unconfirmed copy that nobody could read back is looked at again this often. */
export const RECONCILE_EVERY_MS = 6 * 60 * 60_000

/**
 * How long an unconfirmed copy is looked at before it ends as failed (code `unconfirmed_expired`), saying the post may be
 * live. It is never posted again on its own. Like RATE_LIMIT_PATIENCE_MS it is compared with the sweep's clock, so the test clock can step through it.
 */
export const UNCONFIRMED_PATIENCE_MS = 48 * 60 * 60_000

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
 * The daily Cron Trigger: maintenance (token refresh, channel health,
 * expired OAuth states, and, when a week
 * has passed since the last, the removal of media nothing has named for a
 * week), plus re-arming the
 * alarm of every workspace with a due post or feed as a last resort.
 * Publishing and feed checks run on the workspace alarms, never on this.
 */
export const MAINTENANCE_CRON = "17 4 * * *"

/**
 * The hourly Cron Trigger: one indexed query for the published posts whose numbers are due, and a queue message for each
 * channel that has any (docs/analytics.md). It reads no network itself and never touches a publication's state.
 */
export const ANALYTICS_CRON = "7 * * * *"
