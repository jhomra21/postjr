import { type BillingStatus, BadGateway, Conflict, PlanRequired } from "@postjr/domain/api"
import {
  accountLimitMessage, choiceOf, DAY_MS, entitlement, type Entitlement, graceEndsAt, isLive, isUpgrade, lapsed, offeredPlans, type PlanChoice, PLANS, postLimitMessage, type PriceIds, refusalMessage, TRIAL_DAYS,
  trialAccountsMessage, type SubscriptionFacts, type SubscriptionStatus,
} from "@postjr/domain/billing"
import { Effect } from "effect"
import { all, first, run } from "./db.ts"
import { env } from "./env.ts"
import { changeSubscriptionPrice, createCheckoutSession, createPortalSession, endSubscriptionTrial, readCheckout, readSubscription } from "./stripe.ts"

/**
 * Plans and limits (docs/billing.md). Billing is on only where STRIPE_SECRET_KEY is set; without it, and for the
 * workspaces BILLING_EXEMPT_WORKSPACES names, everything is allowed and nothing is counted. The rules themselves are
 * pure and live in @postjr/domain/billing; this reads the subscription row the webhooks keep and applies them.
 */

export interface SubscriptionRow {
  readonly workspace_id: string
  readonly stripe_customer_id: string
  readonly stripe_subscription_id: string | null
  readonly status: SubscriptionStatus
  readonly trial_end: number | null
  readonly current_period_end: number | null
  readonly cancel_at_period_end: number
  readonly past_due_since: number | null
  readonly trial_used: number
  /** SHA-256 of the card's Stripe fingerprint, kept only for a checkout that began with a trial: one trial per card. */
  readonly card_hash: string | null
  /** Why the checkout was cancelled at once: a TRIAL_REFUSED value, or 0 for a subscription that was not. */
  readonly trial_refused: number
  /** The Stripe Price the subscription is on; null for one made before plans. */
  readonly price_id: string | null
}

/** What `subscription.trial_refused` records: the card had a trial on another workspace, or it did not pass the $1 check (that trial is not used up). */
export const TRIAL_REFUSED = { card_reused: 1, card_check_failed: 2 } as const

/** The first checkout starts a free trial, and so does one after a card that failed the check. */
const trialAvailable = (row: SubscriptionRow | null) => !row || row.trial_used === 0 || row.trial_refused === TRIAL_REFUSED.card_check_failed

export const billingOn = () => Boolean(env.STRIPE_SECRET_KEY)

const isExempt = (workspaceId: string) => (env.BILLING_EXEMPT_WORKSPACES ?? "").split(",").some((id) => id.trim() === workspaceId)

/** Whether this workspace is held to a plan at all. */
const enforced = (workspaceId: string) => billingOn() && !isExempt(workspaceId)

const subscriptionOf = (workspaceId: string) => first<SubscriptionRow>("SELECT * FROM subscription WHERE workspace_id = ?1", workspaceId)

const factsOf = (row: SubscriptionRow | null): SubscriptionFacts | null => (row ? { status: row.status, pastDueSince: row.past_due_since } : null)

/** The Prices this deployment sells. STRIPE_PRICE_ID is Starter monthly, so subscriptions made before plans keep their plan. */
const prices = (): PriceIds => ({
  starter: { month: env.STRIPE_PRICE_ID || undefined, year: env.STRIPE_PRICE_STARTER_YEARLY || undefined },
  pro: { month: env.STRIPE_PRICE_PRO_MONTHLY || undefined, year: env.STRIPE_PRICE_PRO_YEARLY || undefined },
  agency: { month: env.STRIPE_PRICE_AGENCY_MONTHLY || undefined, year: env.STRIPE_PRICE_AGENCY_YEARLY || undefined },
})

const choiceOfRow = (row: SubscriptionRow | null) => choiceOf(row?.price_id ?? null, prices())

/** The plan and interval a workspace is on: Starter monthly until it has a subscription. */
export const planOf = (workspaceId: string) => Effect.map(subscriptionOf(workspaceId), choiceOfRow)

/** The most accounts one post may go to, and the most the workspace may connect: its plan's, or no limit where the workspace is not held to a plan. */
const limitOf = (workspaceId: string, row: SubscriptionRow | null) => (enforced(workspaceId) ? PLANS[choiceOfRow(row).plan].accounts : Number.MAX_SAFE_INTEGER)

/** The same limit for a pass over many workspaces (recurring series), one read for all of them. */
export const postCaps = (ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const held = ids.filter(enforced)
    const rows = held.length === 0 ? [] : yield* all<SubscriptionRow>("SELECT * FROM subscription WHERE workspace_id IN (SELECT value FROM json_each(?1))", JSON.stringify(held))
    const byWorkspace = new Map(rows.map((row) => [row.workspace_id, row]))

    return new Map(ids.map((id) => [id, limitOf(id, byWorkspace.get(id) ?? null)]))
  })

/** Accounts that count toward the limit: every channel not disconnected, one that needs reconnecting included. */
export const COUNTED_ACCOUNTS_SQL = "SELECT COUNT(*) FROM channel WHERE workspace_id = ?2 AND status != 'disconnected'"

const accountsUsed = (workspaceId: string) =>
  Effect.map(first<{ n: number }>("SELECT COUNT(*) AS n FROM channel WHERE workspace_id = ?1 AND status != 'disconnected'", workspaceId), (row) => row!.n)

const verdictOf = (workspaceId: string, row: SubscriptionRow | null, now: number): Entitlement =>
  enforced(workspaceId) ? entitlement(factsOf(row), now) : { allowed: true }

/** The plan as every client sees it: GET /v1/billing, the web app, the CLI and MCP. */
export const billingStatus = (workspaceId: string) =>
  Effect.gen(function* () {
    const now = Date.now()
    const row = yield* subscriptionOf(workspaceId)
    const used = yield* accountsUsed(workspaceId)
    const verdict = verdictOf(workspaceId, row, now)
    const limit = enforced(workspaceId) ? limitOf(workspaceId, row) : null
    const { plan, interval } = choiceOfRow(row)
    const sold = prices()

    return {
      enabled: billingOn(),
      exempt: isExempt(workspaceId),
      status: row?.status ?? "none",
      trialEnd: row?.trial_end ?? null,
      currentPeriodEnd: row?.current_period_end ?? null,
      cancelAtPeriodEnd: row?.cancel_at_period_end === 1,
      graceEndsAt: graceEndsAt(factsOf(row), now),
      lapsed: enforced(workspaceId) && lapsed(factsOf(row), now),
      trialAvailable: trialAvailable(row),
      trialRefused: row?.status === "canceled" && row.trial_refused === TRIAL_REFUSED.card_reused,
      cardCheckFailed: row?.status === "canceled" && row.trial_refused === TRIAL_REFUSED.card_check_failed,
      accountsUsed: used,
      accountLimit: limit,
      plan,
      interval,
      metricsRefreshMinutes: PLANS[plan].metricsRefreshMinutes,
      offered: offeredPlans(sold).map((offered) => ({ plan: offered, intervals: (["month", "year"] as const).filter((i) => sold[offered]?.[i]) })),
      canSchedule: verdict.allowed,
      canConnect: verdict.allowed && (limit === null || used < limit),
    } satisfies BillingStatus
  })

/** Refuses with a typed error and a plain message when the workspace may not schedule or publish. Posts already scheduled are untouched. */
export const requireEntitled = (workspaceId: string) =>
  Effect.gen(function* () {
    if (!enforced(workspaceId)) return
    const verdict = verdictOf(workspaceId, yield* subscriptionOf(workspaceId), Date.now())

    if (!verdict.allowed) return yield* new PlanRequired({ message: refusalMessage(verdict.reason), reason: verdict.reason })
  })

/** Whether the workspace may schedule now, by the same verdict as requireEntitled. Webhook events follow it. */
export const isEntitled = (workspaceId: string) =>
  Effect.gen(function* () {
    if (!enforced(workspaceId)) return true

    return verdictOf(workspaceId, yield* subscriptionOf(workspaceId), Date.now()).allowed
  })

/** Whether the workspace is on its free trial now (never where billing is off or the workspace is exempt). */
export const onTrial = (workspaceId: string) => Effect.map(trialOf(workspaceId), (trial) => trial !== null)

/** The workspaces among `ids` whose plan does not allow new scheduling, by the same verdict as requireEntitled. */
export const lapsedWorkspaces = (ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const held = ids.filter(enforced)

    if (held.length === 0) return []
    const rows = yield* all<SubscriptionRow>("SELECT * FROM subscription WHERE workspace_id IN (SELECT value FROM json_each(?1))", JSON.stringify(held))
    const byWorkspace = new Map(rows.map((row) => [row.workspace_id, row]))
    const now = Date.now()

    return held.filter((id) => !verdictOf(id, byWorkspace.get(id) ?? null, now).allowed)
  })

/** How many accounts the workspace may have; refuses when it may not connect any. A workspace that is not held to a plan has no limit. */
export const accountLimit = (workspaceId: string) =>
  Effect.flatMap(requireEntitled(workspaceId), () => Effect.map(subscriptionOf(workspaceId), (row) => limitOf(workspaceId, row)))

/** The refusal for an account the plan has no room for. */
export const accountLimitRefusal = (workspaceId: string) =>
  Effect.map(planOf(workspaceId), ({ plan }) => new PlanRequired({ message: accountLimitMessage(plan), reason: "account_limit" }))

/**
 * Refuses a new account when the workspace, in its free trial, has already connected as many different accounts as its
 * plan holds. Channels are not deleted when disconnected, so the rows made since the trial began are the accounts
 * connected during it: disconnecting one frees a place on the plan, not in the trial. `known`: the account is already
 * one of the workspace's (connected, needing a reconnect, or disconnected), so signing it in again adds none.
 * It is a read before the write, so sign-ins at once can pass the number by that many.
 */
export const requireTrialRoom = (workspaceId: string, known = false) =>
  Effect.gen(function* () {
    if (known || !enforced(workspaceId)) return
    const row = yield* subscriptionOf(workspaceId)

    if (row?.status !== "trialing" || row.trial_end === null) return
    const limit = PLANS[choiceOfRow(row).plan].accounts

    const counts = yield* first<{ trial: number; live: number }>(
      "SELECT COUNT(*) FILTER (WHERE created_at >= ?2) AS trial, COUNT(*) FILTER (WHERE status != 'disconnected') AS live FROM channel WHERE workspace_id = ?1",
      workspaceId, row.trial_end - TRIAL_DAYS * DAY_MS,
    )

    // A full plan is refused in its own words (the account limit), which starting the plan would not change.
    if (counts!.trial >= limit && counts!.live < limit) return yield* new PlanRequired({ message: trialAccountsMessage(limit), reason: "trial_limit" })
  })

/** Refuses before an account's sign-in begins when it could not be added: no plan, or the limit is reached. A downgrade disconnects nothing, so a workspace above its new limit stays above it. */
export const requireRoom = (workspaceId: string) =>
  Effect.gen(function* () {
    const limit = yield* accountLimit(workspaceId)

    if ((yield* accountsUsed(workspaceId)) >= limit) return yield* yield* accountLimitRefusal(workspaceId)
    yield* requireTrialRoom(workspaceId)
  })

/** The free trial the workspace is in, or null: where billing is off, for an exempt workspace, and once the plan has started. */
export const trialOf = (workspaceId: string) =>
  Effect.map(enforced(workspaceId) ? subscriptionOf(workspaceId) : Effect.succeed(null), (row) => (row?.status === "trialing" && row.trial_end !== null ? { end: row.trial_end } : null))

/**
 * Refuses a post that would go to more accounts than the plan sends to. Every way of scheduling or publishing runs it
 * on the accounts it names (web, API, CLI and MCP all end in posts.ts); a recurring series is held to it in series.ts.
 * It does not look at copies already scheduled: they keep publishing, and saving a post's text does not name accounts.
 */
export const requirePostAccounts = (workspaceId: string, channelIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (!enforced(workspaceId)) return
    const { plan } = yield* planOf(workspaceId)

    if (new Set(channelIds).size > PLANS[plan].accounts) return yield* new PlanRequired({ message: postLimitMessage(plan), reason: "post_limit" })
  })

const NOT_SOLD = "This PostJr does not sell that plan."

const CHECKOUT_PAID = "Your payment went through and your plan is being set up. It appears in Billing within a minute."

/**
 * The Checkout page for the plan. Only a workspace with no live plan may start one, and a trial only the first time.
 * The Checkout a workspace opened is kept: asking again returns it while it can still be paid, and is refused once it
 * was paid and its plan is on the way, so one click never opens a second subscription.
 */
export const startCheckout = (workspaceId: string, userId: string, choice: PlanChoice) =>
  Effect.gen(function* () {
    if (!billingOn()) return yield* new Conflict({ message: "This PostJr has no billing, so there is no plan to start." })

    if (isExempt(workspaceId)) return yield* new Conflict({ message: "This workspace does not need a plan." })
    const priceId = prices()[choice.plan]?.[choice.interval]

    if (!priceId) return yield* new Conflict({ message: NOT_SOLD })
    const row = yield* subscriptionOf(workspaceId)

    if (row && isLive(row.status)) return yield* new Conflict({ message: "This workspace already has a plan. Manage it from billing." })

    // Stripe has the subscription and its confirmation is on the way.
    if (row?.status === "incomplete" && row.stripe_subscription_id) return yield* new Conflict({ message: CHECKOUT_PAID })
    const workspace = yield* first<{ deleting_since: number | null; checkout_session_id: string | null }>("SELECT deleting_since, checkout_session_id FROM workspace WHERE id = ?1", workspaceId)

    if (workspace?.deleting_since) return yield* new Conflict({ message: "This account is being deleted, so there is no plan to start." })
    const opened = workspace?.checkout_session_id ? yield* readCheckout(workspace.checkout_session_id) : null

    // An open Checkout for another plan is not reused: the person chose again, so a new one opens (the old one expires on its own).
    if (opened?.state === "open" && opened.priceId === priceId) return { url: opened.url }

    // A paid Checkout with no plan row yet is a payment in flight. With a cancelled row it is an old one, and a new Checkout restarts the plan.
    if (opened?.state === "complete" && !row) return yield* new Conflict({ message: CHECKOUT_PAID })
    const user = (yield* first<{ email: string }>("SELECT email FROM user WHERE id = ?1", userId))!

    const previous = workspace?.checkout_session_id ?? null

    // The attempt is the Checkout it replaces: clicks made at once share a key, so Stripe answers them with one session.
    const session = yield* createCheckoutSession({
      workspaceId,
      priceId,
      email: user.email,
      customerId: row?.stripe_customer_id ?? null,
      trialDays: trialAvailable(row) ? TRIAL_DAYS : null,
      idempotencyKey: `checkout-${workspaceId}-${previous ?? "first"}-${priceId}`,
    })

    // Kept only if no other attempt kept its own first; that one is the Checkout to return.
    const kept = yield* run("UPDATE workspace SET checkout_session_id = ?2 WHERE id = ?1 AND checkout_session_id IS ?3 AND deleting_since IS NULL", workspaceId, session.id, previous)

    if (kept === 1) return { url: session.url }
    const current = yield* first<{ checkout_session_id: string | null }>("SELECT checkout_session_id FROM workspace WHERE id = ?1", workspaceId)
    const winner = current?.checkout_session_id ? yield* readCheckout(current.checkout_session_id) : null

    if (winner?.state === "open") return { url: winner.url }

    return yield* new Conflict({ message: "Checkout is already being set up. Try again in a moment." })
  })

/**
 * Moves a running plan to another plan or interval through Stripe's subscription update, which prorates. An upgrade is
 * invoiced at once; a downgrade or a change of interval takes Stripe's default (credit for the unused time on the next
 * invoice). The price is recorded here right away so the new limits apply now; the subscription webhook then confirms it.
 */
export const changePlan = (workspaceId: string, choice: PlanChoice) =>
  Effect.gen(function* () {
    if (!billingOn()) return yield* new Conflict({ message: "This PostJr has no billing, so there is no plan to change." })

    if (isExempt(workspaceId)) return yield* new Conflict({ message: "This workspace does not need a plan." })
    const row = yield* subscriptionOf(workspaceId)

    if (row?.status === "past_due") return yield* new Conflict({ message: "Your last payment failed. Update your card in Billing before changing plan." })

    if (!row?.stripe_subscription_id || (row.status !== "trialing" && row.status !== "active")) return yield* new Conflict({ message: "There is no running plan to change. Start one first." })
    const priceId = prices()[choice.plan]?.[choice.interval]

    if (!priceId) return yield* new Conflict({ message: NOT_SOLD })
    const subscription = yield* readSubscription(row.stripe_subscription_id)
    const item = subscription?.items?.data[0]

    if (!item?.id) return yield* new BadGateway({ message: "Stripe did not answer. Try again in a moment." })
    const current = choiceOf(item.price?.id ?? row.price_id, prices())

    if (item.price?.id === priceId || (current.plan === choice.plan && current.interval === choice.interval)) return yield* new Conflict({ message: "The workspace is already on that plan." })

    const result = yield* changeSubscriptionPrice({ subscriptionId: row.stripe_subscription_id, itemId: item.id, priceId, invoiceNow: isUpgrade(current.plan, choice.plan) })

    if (result === "declined") return yield* new Conflict({ message: "Your card was declined, so the plan did not change. Update your card in Billing and try again." })
    yield* run("UPDATE subscription SET price_id = ?2 WHERE workspace_id = ?1 AND stripe_subscription_id = ?3", workspaceId, priceId, row.stripe_subscription_id)

    return yield* billingStatus(workspaceId)
  })

/**
 * Ends the free trial now: Stripe charges the first period and the trial's limits stop. A declined card leaves the trial
 * running. The row is moved to active at once, as changePlan moves its price; the subscription webhook then confirms it.
 */
export const endTrial = (workspaceId: string) =>
  Effect.gen(function* () {
    if (!billingOn()) return yield* new Conflict({ message: "This PostJr has no billing, so there is no plan to start." })

    if (isExempt(workspaceId)) return yield* new Conflict({ message: "This workspace does not need a plan." })
    const row = yield* subscriptionOf(workspaceId)

    if (row?.status !== "trialing" || !row.stripe_subscription_id) return yield* new Conflict({ message: "There is no free trial to end." })

    if ((yield* endSubscriptionTrial(row.stripe_subscription_id)) === "declined") return yield* new Conflict({ message: "Your card was declined, so the plan did not start. Update your card in Billing and try again." })
    yield* run("UPDATE subscription SET status = 'active', trial_end = NULL WHERE workspace_id = ?1 AND stripe_subscription_id = ?2 AND status = 'trialing'", workspaceId, row.stripe_subscription_id)

    return yield* billingStatus(workspaceId)
  })

/** Stripe's customer portal, once a customer exists. */
export const startPortal = (workspaceId: string) =>
  Effect.gen(function* () {
    if (!billingOn()) return yield* new Conflict({ message: "This PostJr has no billing." })
    const row = yield* subscriptionOf(workspaceId)

    if (!row) return yield* new Conflict({ message: "There is no plan to manage yet. Start your free trial first." })

    return yield* createPortalSession(row.stripe_customer_id)
  })
