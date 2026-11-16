/**
 * Queue messages. Every kind names its channel so a batch can be grouped by
 * channel. Each one can be rebuilt from D1 by the sweep (the workspace alarm,
 * or the cron as a backstop), so losing one
 * only delays work.
 */
export type Message =
  | { readonly kind: "publish"; readonly channelId: string; readonly publicationId: string; readonly claimToken: string }
  /** Ask the provider whether waiting work finished. Fenced on check_count, so duplicates do nothing. A sweep names the time it ran (`at`), which the give-up time is held against when that is later than the clock. */
  | { readonly kind: "check"; readonly channelId: string; readonly publicationId: string; readonly checkCount: number; readonly at?: number }
  /**
   * Look for a post whose answer was lost. Fenced on the attempt it was queued for, and it does nothing before the row's next_check_at.
   * A sweep names the time it judged the look due (`at`), which is what the deadline is held against when that is later than the clock.
   */
  | { readonly kind: "reconcile"; readonly channelId: string; readonly publicationId: string; readonly attemptId: string; readonly at?: number }
  /** Delete a published post from its network. Fenced on deletion = 'pending', and deleting twice is harmless. */
  | { readonly kind: "delete"; readonly channelId: string; readonly publicationId: string }
  /** One attempt to deliver a webhook event. Fenced on attempt_count, so duplicates do nothing. It touches no channel. */
  | { readonly kind: "webhook"; readonly deliveryId: string; readonly attempt: number }
  /** Read the numbers of this channel's published posts that are due at `at` (the sweep's time). The rows in D1 say which, so a duplicate finds nothing due. */
  | { readonly kind: "metrics"; readonly channelId: string; readonly at: number }
  | { readonly kind: "refresh"; readonly channelId: string }
  | { readonly kind: "health"; readonly channelId: string }

/** A Queue sendBatch takes at most this many messages. */
export const QUEUE_BATCH = 100

/** Queues accept a delay of up to 12 hours; PostJr keeps it short and lets the sweep cover longer waits. */
export const MAX_DELAY_SECONDS = 900

export const delaySeconds = (ms: number) => Math.min(MAX_DELAY_SECONDS, Math.max(0, Math.ceil(ms / 1000)))
