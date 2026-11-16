/** The one plan, and what a subscription lets a workspace do. Pure: the Worker, the web app and the tests read the same rules. */

export const PLAN = {
  name: "PostJr",
  priceCents: 2900,
  /** Connected accounts per workspace. */
  accounts: 6,
  trialDays: 7,
  /** How long a failed payment keeps scheduling and connecting open. */
  graceDays: 7,
  /** The least time between two reads of one post's numbers, scheduled or asked for. A higher plan may lower it. */
  metricsRefreshMinutes: 60,
} as const

export const DAY_MS = 24 * 60 * 60 * 1000

/** Stripe's subscription states, as far as PostJr tells them apart. */
export const SubscriptionStatuses = ["trialing", "active", "past_due", "canceled", "incomplete"] as const

export type SubscriptionStatus = (typeof SubscriptionStatuses)[number]

/** A workspace with no subscription yet has the status "none". */
export const BillingStatuses = ["none", ...SubscriptionStatuses] as const

/** Why scheduling and connecting are closed: no plan yet, a failed payment past its grace, or a cancelled plan. */
export type Refusal = "no_plan" | "past_due" | "canceled"

/** What the entitlement reads of a subscription row. */
export interface SubscriptionFacts {
  readonly status: SubscriptionStatus
  /** When the failed payment was first seen (UTC ms), while the status is past_due. */
  readonly pastDueSince: number | null
}

/** A status Stripe may be charging for: a second subscription beside one of these is an extra, and starting Checkout again is refused. */
export const isLive = (status: SubscriptionStatus) => status === "trialing" || status === "active" || status === "past_due"

export type Entitlement = { readonly allowed: true } | { readonly allowed: false; readonly reason: Refusal }

/** When scheduling and connecting stop for a failed payment (UTC ms); null while no payment has failed. */
export const graceEndsAt = (subscription: SubscriptionFacts | null, now: number) =>
  subscription?.status === "past_due" ? (subscription.pastDueSince ?? now) + PLAN.graceDays * DAY_MS : null

/** A failed payment whose grace has ended: the state `past_due` becomes after graceDays. The server's gate and the Billing screen both read it from here. */
export const lapsed = (subscription: SubscriptionFacts | null, now: number) => {
  const end = graceEndsAt(subscription, now)

  return end !== null && now >= end
}

/**
 * Whether a workspace may connect accounts and schedule or publish. Trialing and active always may; past_due may
 * for graceDays after the failure; everything else may not. Posts already scheduled are not this function's concern:
 * the publisher keeps sending them, and nothing already published is touched.
 */
export const entitlement = (subscription: SubscriptionFacts | null, now: number): Entitlement => {
  if (!subscription) return { allowed: false, reason: "no_plan" }

  switch (subscription.status) {
    case "trialing":
    case "active":
      return { allowed: true }
    case "past_due":
      return lapsed(subscription, now) ? { allowed: false, reason: "past_due" } : { allowed: true }
    case "canceled":
      return { allowed: false, reason: "canceled" }
    case "incomplete":
      return { allowed: false, reason: "no_plan" }
  }
}

export const refusalMessage = (reason: Refusal) => {
  switch (reason) {
    case "no_plan":
      return `Start your ${PLAN.trialDays}-day free trial to connect accounts and schedule posts.`
    case "past_due":
      return "Your last payment failed, so scheduling and connecting are paused. Update your card in Billing."
    case "canceled":
      return "Your plan has ended, so scheduling and connecting are paused. Restart it in Billing."
  }
}

export const ACCOUNT_LIMIT_MESSAGE = `Your plan includes ${PLAN.accounts} accounts. Disconnect one to add another.`
