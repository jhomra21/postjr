/** Webhook delivery policy (docs/webhooks.md): when a failed attempt is tried again. */

const HOUR = 60 * 60_000

/** Waits before the 2nd to the 7th attempt: seven attempts over about 22.5 hours. */
export const WEBHOOK_BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * HOUR, 6 * HOUR, 14 * HOUR] as const

export const WEBHOOK_MAX_ATTEMPTS = WEBHOOK_BACKOFF_MS.length + 1

/** Why a delivery ended as failed: every attempt used, an answer a retry cannot change, an endpoint that is off, or a last attempt that never wrote its result. */
export type WebhookFailReason = "exhausted" | "rejected" | "endpoint_disabled" | "unfinished"

/** A claimed attempt is not offered again by the sweep for this long, so a lost result is retried, never run twice at once. */
export const WEBHOOK_ATTEMPT_LEASE_MS = 5 * 60_000
