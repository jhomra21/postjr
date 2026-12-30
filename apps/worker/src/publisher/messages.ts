/**
 * Queue messages. A kind that works on a channel names it, so a batch can be grouped by
 * channel; the daily run's own kinds name workspaces. Each one can be rebuilt from D1 by the sweep (the workspace alarm,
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
  /** Arm these workspaces' alarms, each at its time. An alarm already set sooner stays, so a duplicate does nothing. */
  | { readonly kind: "rearm"; readonly alarms: ReadonlyArray<readonly [workspaceId: string, at: number]> }
  /** Compare with Stripe the subscriptions of these workspaces that are stale as of `at`. A duplicate finds them compared and reads nothing. */
  | { readonly kind: "reconcile_billing"; readonly workspaceIds: ReadonlyArray<string>; readonly at: number }
  /** Remove these workspaces' orphan media, as of `at`. A duplicate finds only what is still an orphan. */
  | { readonly kind: "sweep_media"; readonly workspaceIds: ReadonlyArray<string>; readonly at: number }

/** A Queue sendBatch takes at most this many messages. */
export const QUEUE_BATCH = 100

/** The longest delay PostJr asks for; Queues accept up to 24 hours. */
export const MAX_QUEUE_DELAY_SECONDS = 12 * 60 * 60

/** Publishing keeps its delays short and lets the sweep cover longer waits. */
export const MAX_DELAY_SECONDS = 900

export const delaySeconds = (ms: number) => Math.min(MAX_DELAY_SECONDS, Math.max(0, Math.ceil(ms / 1000)))
