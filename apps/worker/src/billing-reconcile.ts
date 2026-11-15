import type { SubscriptionStatus } from "@postjr/domain/billing"
import { Effect } from "effect"
import { all, batch, stmt } from "./db.ts"
import { billingOn } from "./billing.ts"
import { planChanged, statusOf, subscriptionWrite } from "./billing-webhook.ts"
import { readSubscription } from "./stripe.ts"

/**
 * The daily comparison of subscriptions with Stripe (docs/state-machines/accounts-billing.md, P-M1-4). Webhooks are the
 * normal way a row moves; if they stop (a rotated secret, an outage Stripe gave up on) every row freezes, and a
 * cancelled customer stays entitled. So each live row whose last event or last comparison is a day old is read from
 * Stripe and written through the same upsert a webhook uses, at the time of the read.
 */

/** A little under a day, so a row compared by yesterday's run is compared again today. */
const STALE_MS = 23 * 60 * 60 * 1000

/** Rows per run: each is one Stripe read. The oldest go first, and a compared row moves to the back, so none starves. */
const PER_RUN = 50

interface Stale {
  readonly workspace_id: string
  readonly stripe_subscription_id: string
  readonly status: SubscriptionStatus
}

const reconcileOne = (row: Stale) =>
  Effect.gen(function* () {
    // The wall clock, not the run's scheduled time: this is Stripe's state as of this read. Cut to the whole second, the
    // resolution of a webhook's `created`, so an event made in the second of the read is not older than the row and still applies.
    const at = Math.floor(Date.now() / 1000) * 1000
    const sub = yield* readSubscription(row.stripe_subscription_id)
    const status = sub ? statusOf(sub.status) : "canceled"

    yield* batch([
      sub
        ? subscriptionWrite(row.workspace_id, sub, status, at, at)
        : stmt(
            `UPDATE subscription SET status = 'canceled', past_due_since = NULL, event_created = ?3, updated_at = ?3
             WHERE workspace_id = ?1 AND stripe_subscription_id = ?2 AND ?3 >= event_created`,
            row.workspace_id, row.stripe_subscription_id, at,
          ),
      stmt("UPDATE subscription SET reconciled_at = ?2 WHERE workspace_id = ?1", row.workspace_id, at),
    ])

    if (status !== row.status) yield* planChanged(row.workspace_id, at)
  })

export const reconcileBilling = (now: number) =>
  Effect.gen(function* () {
    if (!billingOn()) return
    const age = "max(event_created, coalesce(reconciled_at, 0))"

    const stale = yield* all<Stale>(
      `SELECT workspace_id, stripe_subscription_id, status FROM subscription
       WHERE status IN ('trialing', 'active', 'past_due', 'incomplete') AND stripe_subscription_id IS NOT NULL AND ${age} < ?1
       ORDER BY ${age} LIMIT ${PER_RUN}`,
      now - STALE_MS,
    )

    // One failed read must not cost the other rows their comparison.
    yield* Effect.forEach(stale, (row) => reconcileOne(row).pipe(Effect.catchCause((cause) => Effect.sync(() => console.error("Billing reconcile failed for", row.workspace_id, cause)))), { discard: true })
  })
