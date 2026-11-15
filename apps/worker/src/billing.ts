import { type BillingStatus, Conflict, PlanRequired } from "@postjr/domain/api"
import { ACCOUNT_LIMIT_MESSAGE, entitlement, type Entitlement, graceEndsAt, PLAN, refusalMessage, type SubscriptionFacts, type SubscriptionStatus } from "@postjr/domain/billing"
import { Effect } from "effect"
import { all, first } from "./db.ts"
import { env } from "./env.ts"
import { createCheckoutSession, createPortalSession } from "./stripe.ts"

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
  /** The checkout was cancelled at once because its card had already had a trial. */
  readonly trial_refused: number
}

export const billingOn = () => Boolean(env.STRIPE_SECRET_KEY)

const isExempt = (workspaceId: string) => (env.BILLING_EXEMPT_WORKSPACES ?? "").split(",").some((id) => id.trim() === workspaceId)

/** Whether this workspace is held to a plan at all. */
const enforced = (workspaceId: string) => billingOn() && !isExempt(workspaceId)

const subscriptionOf = (workspaceId: string) => first<SubscriptionRow>("SELECT * FROM subscription WHERE workspace_id = ?1", workspaceId)

const factsOf = (row: SubscriptionRow | null): SubscriptionFacts | null => (row ? { status: row.status, pastDueSince: row.past_due_since } : null)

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
    const limit = enforced(workspaceId) ? PLAN.accounts : null

    return {
      enabled: billingOn(),
      exempt: isExempt(workspaceId),
      status: row?.status ?? "none",
      trialEnd: row?.trial_end ?? null,
      currentPeriodEnd: row?.current_period_end ?? null,
      cancelAtPeriodEnd: row?.cancel_at_period_end === 1,
      graceEndsAt: graceEndsAt(factsOf(row), now),
      trialAvailable: !row || row.trial_used === 0,
      trialRefused: row?.status === "canceled" && row.trial_refused === 1,
      accountsUsed: used,
      accountLimit: limit,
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
export const onTrial = (workspaceId: string) =>
  Effect.map(enforced(workspaceId) ? subscriptionOf(workspaceId) : Effect.succeed(null), (row) => row?.status === "trialing")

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
  Effect.as(requireEntitled(workspaceId), enforced(workspaceId) ? PLAN.accounts : Number.MAX_SAFE_INTEGER)

/** Refuses before an account's sign-in begins when it could not be added: no plan, or the limit is reached. */
export const requireRoom = (workspaceId: string) =>
  Effect.gen(function* () {
    const limit = yield* accountLimit(workspaceId)

    if ((yield* accountsUsed(workspaceId)) >= limit) return yield* new PlanRequired({ message: ACCOUNT_LIMIT_MESSAGE, reason: "account_limit" })
  })

/** The Checkout page for the plan. Only a workspace with no live plan may start one, and a trial only the first time. */
export const startCheckout = (workspaceId: string, userId: string) =>
  Effect.gen(function* () {
    if (!billingOn()) return yield* new Conflict({ message: "This PostJr has no billing, so there is no plan to start." })

    if (isExempt(workspaceId)) return yield* new Conflict({ message: "This workspace does not need a plan." })
    const row = yield* subscriptionOf(workspaceId)

    if (row && (row.status === "trialing" || row.status === "active" || row.status === "past_due")) {
      return yield* new Conflict({ message: "This workspace already has a plan. Manage it from billing." })
    }

    const user = (yield* first<{ email: string }>("SELECT email FROM user WHERE id = ?1", userId))!

    return yield* createCheckoutSession({
      workspaceId,
      email: user.email,
      customerId: row?.stripe_customer_id ?? null,
      trialDays: !row || row.trial_used === 0 ? PLAN.trialDays : null,
    })
  })

/** Stripe's customer portal, once a customer exists. */
export const startPortal = (workspaceId: string) =>
  Effect.gen(function* () {
    if (!billingOn()) return yield* new Conflict({ message: "This PostJr has no billing." })
    const row = yield* subscriptionOf(workspaceId)

    if (!row) return yield* new Conflict({ message: "There is no plan to manage yet. Start your free trial first." })

    return yield* createPortalSession(row.stripe_customer_id)
  })
