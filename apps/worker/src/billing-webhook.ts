import { isLive, type SubscriptionStatus } from "@postjr/domain/billing"
import { Effect, Option, Schema } from "effect"
import { sha256Hex } from "./crypto.ts"
import { batch, first, stmt } from "./db.ts"
import { env } from "./env.ts"
import { announce, announceBilling } from "./events.ts"
import { advanceSeries } from "./series.ts"
import { cancelSubscription, Subscription, trialCardOf, verifySignature } from "./stripe.ts"

/**
 * POST /v1/billing/webhook: Stripe's signed events, and the daily reconcile (billing-reconcile.ts), are the only things
 * that write a subscription. Each event is checked against the endpoint secret, handled once (its id is kept), and
 * reduced to the one row the workspace's plan is read from. Stripe does not promise order, so a row only moves forward
 * in event time. A subscription no row can hold (its workspace is gone or being deleted, or the workspace already has a
 * live one) is cancelled at Stripe instead of being dropped, so nothing keeps charging unseen.
 * https://docs.stripe.com/billing/subscriptions/webhooks
 */

const Id = Schema.NullOr(Schema.String)

/** The part of every event that says what it is. The object it carries (a checkout session, subscription or invoice) is read from the same text through its own schema. */
const Envelope = Schema.Struct({ id: Schema.String, type: Schema.String, created: Schema.Finite })

const CheckoutSession = Schema.Struct({ mode: Schema.String, client_reference_id: Schema.optional(Id), customer: Schema.optional(Id), subscription: Schema.optional(Id) })

const Invoice = Schema.Struct({
  subscription: Schema.optional(Id),
  parent: Schema.optional(Schema.NullOr(Schema.Struct({ subscription_details: Schema.optional(Schema.NullOr(Schema.Struct({ subscription: Schema.optional(Id) }))) }))),
})

const CheckoutEvent = Schema.Struct({ data: Schema.Struct({ object: CheckoutSession }) })
const SubscriptionEvent = Schema.Struct({ data: Schema.Struct({ object: Subscription }) })
const InvoiceEvent = Schema.Struct({ data: Schema.Struct({ object: Invoice }) })

const decode = <S extends Schema.ConstraintDecoder<unknown>>(schema: S, text: string) => Option.getOrUndefined(Schema.decodeOption(Schema.fromJsonString(schema))(text))

export const statusOf = (stripe: string): SubscriptionStatus => {
  switch (stripe) {
    case "trialing":
    case "active":
    case "past_due":
    case "canceled":
      return stripe
    // Retries are exhausted but the subscription stays: it ages out of its grace like past_due.
    case "unpaid":
      return "past_due"
    case "incomplete_expired":
    case "paused":
      return "canceled"
    default:
      return "incomplete"
  }
}

const SUBSCRIPTION_EVENTS = new Set(["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"])

const toMillis = (seconds: number | null | undefined) => (seconds === null || seconds === undefined ? null : seconds * 1000)

const workspaceByColumn = (column: "stripe_subscription_id" | "stripe_customer_id", value: string) =>
  Effect.map(first<{ workspace_id: string }>(`SELECT workspace_id FROM subscription WHERE ${column} = ?1`, value), (row) => row?.workspace_id ?? null)

/** Whether a workspace can hold a plan: it exists and is not being deleted. */
const usable = (workspaceId: string) =>
  Effect.map(first<{ deleting_since: number | null }>("SELECT deleting_since FROM workspace WHERE id = ?1", workspaceId), (row) => row !== null && row.deleting_since === null)

/** Whether the workspace's row already holds a live subscription other than this one. */
const liveElsewhere = (workspaceId: string, subscriptionId: string) =>
  Effect.map(
    first<{ stripe_subscription_id: string | null; status: SubscriptionStatus }>("SELECT stripe_subscription_id, status FROM subscription WHERE workspace_id = ?1", workspaceId),
    (row) => row !== null && row.stripe_subscription_id !== null && row.stripe_subscription_id !== subscriptionId && isLive(row.status),
  )

/** Ends a subscription no row can hold, and records nothing: its events find no live row to move. */
const ended = (subscriptionId: string) => Effect.as(cancelSubscription(subscriptionId), { workspaceId: null, statements: [] })

/**
 * The write for a subscription's state, as Stripe reports it at `at` (UTC ms). It lands only when it is not older than
 * the row, the workspace can hold a plan, and the row is empty, on this subscription, or on one that is over, so a late
 * event never moves a row off a live subscription. Webhooks and the daily reconcile both write through it.
 */
export const subscriptionWrite = (workspaceId: string, sub: Subscription, status: SubscriptionStatus, at: number, now: number) =>
  stmt(
    `INSERT INTO subscription (workspace_id, stripe_customer_id, stripe_subscription_id, status, trial_end, current_period_end, cancel_at_period_end, past_due_since, trial_used, event_created, updated_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, CASE WHEN ?4 = 'past_due' THEN ?10 END, ?8, ?10, ?9 WHERE EXISTS (SELECT 1 FROM workspace WHERE id = ?1 AND deleting_since IS NULL)
     ON CONFLICT (workspace_id) DO UPDATE SET
       stripe_customer_id = excluded.stripe_customer_id, stripe_subscription_id = excluded.stripe_subscription_id, status = excluded.status,
       trial_end = excluded.trial_end, current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
       past_due_since = CASE WHEN excluded.status = 'past_due' THEN coalesce(CASE WHEN subscription.status = 'past_due' THEN subscription.past_due_since END, excluded.past_due_since) END,
       trial_refused = CASE WHEN excluded.status = 'canceled' AND subscription.stripe_subscription_id = excluded.stripe_subscription_id THEN subscription.trial_refused ELSE 0 END,
       trial_used = max(subscription.trial_used, excluded.trial_used), event_created = excluded.event_created, updated_at = excluded.updated_at
     WHERE excluded.event_created >= subscription.event_created
       AND (subscription.stripe_subscription_id IS NULL OR subscription.stripe_subscription_id = excluded.stripe_subscription_id OR subscription.status IN ('canceled', 'incomplete'))`,
    workspaceId, sub.customer, sub.id, status, toMillis(sub.trial_end), toMillis(sub.current_period_end ?? sub.items?.data[0]?.current_period_end),
    sub.cancel_at_period_end ? 1 : 0, sub.trial_end ? 1 : 0, now, at,
  )

/** The workspace an event is about and the statements that record it (a null workspace needs no announcement); null for an event that is not about a workspace's plan. */
const plan = (type: string, raw: string, at: number, now: number) =>
  Effect.gen(function* () {
    if (type === "checkout.session.completed") {
      const session = decode(CheckoutEvent, raw)?.data.object

      if (!session || session.mode !== "subscription" || !session.client_reference_id || !session.customer) return null

      const workspaceId = session.client_reference_id

      // A workspace that is gone or being deleted, or that already has a live subscription, cannot hold this one.
      if (session.subscription && !((yield* usable(workspaceId)) && !(yield* liveElsewhere(workspaceId, session.subscription)))) return yield* ended(session.subscription)
      // One trial per card: a card seen on another workspace's trial gets this subscription cancelled at once, so the plan starts without one.
      const trial = session.subscription ? yield* trialCardOf(session.subscription) : null
      const fingerprint = trial?.trial ? trial.fingerprint : null
      const cardHash = fingerprint ? yield* Effect.promise(() => sha256Hex(fingerprint)) : null
      const repeated = cardHash !== null && Boolean(yield* first("SELECT 1 FROM subscription WHERE card_hash = ?1 AND workspace_id <> ?2", cardHash, workspaceId))

      if (repeated && session.subscription) {
        yield* cancelSubscription(session.subscription)

        // Written at the event's time like a subscription event, so an older event for the cancelled subscription cannot bring it back.
        return {
          workspaceId,
          statements: [stmt(
            `INSERT INTO subscription (workspace_id, stripe_customer_id, stripe_subscription_id, status, trial_used, trial_refused, event_created, updated_at)
             SELECT ?1, ?2, ?3, 'canceled', 1, 1, ?5, ?4 WHERE EXISTS (SELECT 1 FROM workspace WHERE id = ?1 AND deleting_since IS NULL)
             ON CONFLICT (workspace_id) DO UPDATE SET stripe_customer_id = ?2, stripe_subscription_id = ?3, status = 'canceled', trial_end = NULL, past_due_since = NULL, trial_used = 1, trial_refused = 1, event_created = ?5, updated_at = ?4
             WHERE ?5 >= subscription.event_created
               AND (subscription.stripe_subscription_id IS NULL OR subscription.stripe_subscription_id = ?3 OR subscription.status IN ('canceled', 'incomplete'))`,
            workspaceId, session.customer, session.subscription, now, at,
          )],
        }
      }

      // The session ties the customer and subscription to the workspace; the subscription events fill in the status.
      // A trial is used up by checking out: a workspace never gets a second one.
      return {
        workspaceId,
        statements: [stmt(
          `INSERT INTO subscription (workspace_id, stripe_customer_id, stripe_subscription_id, status, trial_used, card_hash, event_created, updated_at)
           SELECT ?1, ?2, ?3, 'incomplete', 1, ?5, 0, ?4 WHERE EXISTS (SELECT 1 FROM workspace WHERE id = ?1 AND deleting_since IS NULL)
           ON CONFLICT (workspace_id) DO UPDATE SET stripe_customer_id = ?2, stripe_subscription_id = ?3, trial_used = 1, card_hash = coalesce(?5, subscription.card_hash), updated_at = ?4
           WHERE subscription.stripe_subscription_id IS NULL OR subscription.stripe_subscription_id = ?3 OR subscription.status IN ('canceled', 'incomplete')`,
          workspaceId, session.customer, session.subscription ?? null, now, cardHash,
        )],
      }
    }

    if (SUBSCRIPTION_EVENTS.has(type)) {
      const sub = decode(SubscriptionEvent, raw)?.data.object

      if (!sub) return null
      const workspaceId = sub.metadata?.workspace_id ?? (yield* workspaceByColumn("stripe_subscription_id", sub.id)) ?? (yield* workspaceByColumn("stripe_customer_id", sub.customer))

      if (!workspaceId) return null
      const status = type === "customer.subscription.deleted" ? "canceled" : statusOf(sub.status)

      // A subscription that is still running but has no row to hold it: cancel it, or nothing would.
      if (status !== "canceled" && !((yield* usable(workspaceId)) && !(yield* liveElsewhere(workspaceId, sub.id)))) return yield* ended(sub.id)

      return { workspaceId, statements: [subscriptionWrite(workspaceId, sub, status, at, now)] }
    }

    if (type === "invoice.payment_failed") {
      const invoice = decode(InvoiceEvent, raw)?.data.object
      const subscriptionId = invoice?.subscription ?? invoice?.parent?.subscription_details?.subscription

      if (!subscriptionId) return null
      const workspaceId = yield* workspaceByColumn("stripe_subscription_id", subscriptionId)

      if (!workspaceId) return null

      // The failure starts the grace period once; Stripe's retries of the same invoice keep it.
      return {
        workspaceId,
        statements: [stmt(
          `UPDATE subscription SET status = 'past_due', past_due_since = coalesce(CASE WHEN status = 'past_due' THEN past_due_since END, ?2), event_created = ?2, updated_at = ?3
           WHERE stripe_subscription_id = ?1 AND status IN ('trialing', 'active', 'past_due') AND ?2 >= event_created`,
          subscriptionId, at, now,
        )],
      }
    }

    return null
  })

/** Tells open tabs the plan changed, and resumes the workspace's series now if it came back, not at the next daily run. */
export const planChanged = (workspaceId: string, now: number) =>
  Effect.gen(function* () {
    yield* announceBilling(workspaceId)
    yield* announce((yield* advanceSeries(now, workspaceId)).map((r) => r.id))
  })

const reply = (status: number, body: string) => new Response(body, { status, headers: { "content-type": "text/plain" } })

export const handleWebhook = (request: Request) =>
  Effect.gen(function* () {
    const secret = env.STRIPE_WEBHOOK_SECRET

    if (!secret) return reply(404, "Billing is off.")
    // The raw text: the signature covers the exact bytes Stripe sent.
    const raw = yield* Effect.promise(() => request.text())
    const now = Date.now()

    if (!(yield* Effect.promise(() => verifySignature(raw, request.headers.get("stripe-signature"), secret, now)))) return reply(400, "Bad signature.")
    const event = decode(Envelope, raw)

    if (!event) return reply(400, "Not a Stripe event.")

    if (yield* first("SELECT 1 FROM stripe_event WHERE id = ?1", event.id)) return reply(200, "Already handled.")
    const handled = yield* plan(event.type, raw, event.created * 1000, now)

    // The event is recorded in the same batch as its write, so a failed write is retried and a handled one never repeats.
    yield* batch([
      stmt("INSERT INTO stripe_event (id, type, received_at) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO NOTHING", event.id, event.type, now),
      ...(handled?.statements ?? []),
    ])

    if (handled?.workspaceId) yield* planChanged(handled.workspaceId, now)

    return reply(200, "Handled.")
  })
