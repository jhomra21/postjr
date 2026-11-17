/** The plans, and what a subscription lets a workspace do. Pure: the Worker, the web app and the tests read the same rules. */

export const PlanIds = ["starter", "pro", "agency"] as const

export type PlanId = (typeof PlanIds)[number]

export const Intervals = ["month", "year"] as const

export type Interval = (typeof Intervals)[number]

export const PLANS = {
  starter: { name: "Starter", monthlyCents: 2900, yearlyCents: 27900, accounts: 6, metricsRefreshMinutes: 60 },
  pro: { name: "Pro", monthlyCents: 4900, yearlyCents: 47000, accounts: 30, metricsRefreshMinutes: 15 },
  agency: { name: "Agency", monthlyCents: 9900, yearlyCents: 95000, accounts: 100, metricsRefreshMinutes: 5 },
} as const satisfies Record<PlanId, {
  readonly name: string
  readonly monthlyCents: number
  readonly yearlyCents: number
  /** Connected accounts per workspace, and the most accounts one post may go to. */
  readonly accounts: number
  /** The least time between two reads of one post's numbers, scheduled or asked for. */
  readonly metricsRefreshMinutes: number
}>

/** "60 minutes on Starter, 15 on Pro and 5 on Agency", for the docs of every surface that limits post-number reads. */
export const METRICS_REFRESH_WORDS = `${PLANS.starter.metricsRefreshMinutes} minutes on Starter, ${PLANS.pro.metricsRefreshMinutes} on Pro and ${PLANS.agency.metricsRefreshMinutes} on Agency`

/** One free trial per workspace, on whichever plan it starts. */
export const TRIAL_DAYS = 7

/** The card check that starts a trial: a hold of this many US cents, cancelled at once, never captured. */
export const CARD_CHECK_CENTS = 100

/** Copies that may go out per UTC day during the trial (docs/abuse-limits.md). */
export const TRIAL_POSTS_PER_DAY = 20

/** Alt texts PostJr writes with AI per 24 hours during the trial. */
export const TRIAL_DESCRIPTIONS_PER_DAY = 20

/** Networks that bill PostJr for each read of numbers: during the trial their post numbers and follower counts are not read. */
export const TRIAL_UNREAD_NETWORKS: ReadonlyArray<string> = ["x"]

export const CARD_CHECK_FAILED_MESSAGE = `Your card did not pass the $${CARD_CHECK_CENTS / 100} check, so the trial did not start. The check is released at once. Try another card.`

export const trialAccountsMessage = (limit: number) => `During the free trial you can connect up to ${limit} different accounts. Start your plan now to connect more.`

export const TRIAL_POSTS_MESSAGE = `During the free trial, up to ${TRIAL_POSTS_PER_DAY} posts go out a day. Pick another day, or start your plan now.`

export const TRIAL_DESCRIPTIONS_MESSAGE = `During the free trial, PostJr writes alt text for up to ${TRIAL_DESCRIPTIONS_PER_DAY} images a day. Write the rest yourself, or start your plan now.`

export const TRIAL_GATE_MESSAGE = "During the free trial, replies that wait for likes on X start when your plan starts."

export const trialReadsMessage = (network: string) => `${network} numbers start when your plan starts.`

/** How long a failed payment keeps scheduling and connecting open. */
export const GRACE_DAYS = 7

export const priceCentsOf = (plan: PlanId, interval: Interval) => (interval === "year" ? PLANS[plan].yearlyCents : PLANS[plan].monthlyCents)

/** The Stripe price ids a deployment sells, by plan and interval; a price that is not set is not offered. */
export type PriceIds = { readonly [P in PlanId]?: { readonly [I in Interval]?: string | undefined } }

export interface PlanChoice {
  readonly plan: PlanId
  readonly interval: Interval
}

/** The plan and interval a subscription is on, from the price id its row records. A missing or unknown price (every subscription made before plans) is Starter monthly. */
export const choiceOf = (priceId: string | null, prices: PriceIds): PlanChoice => {
  for (const plan of PlanIds) {
    for (const interval of Intervals) {
      if (priceId !== null && prices[plan]?.[interval] === priceId) return { plan, interval }
    }
  }

  return { plan: "starter", interval: "month" }
}

/** The plans a deployment offers: those with at least one price set. */
export const offeredPlans = (prices: PriceIds) => PlanIds.filter((plan) => Intervals.some((interval) => prices[plan]?.[interval]))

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
  subscription?.status === "past_due" ? (subscription.pastDueSince ?? now) + GRACE_DAYS * DAY_MS : null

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
      return `Start your ${TRIAL_DAYS}-day free trial to connect accounts and schedule posts.`
    case "past_due":
      return "Your last payment failed, so scheduling and connecting are paused. Update your card in Billing."
    case "canceled":
      return "Your plan has ended, so scheduling and connecting are paused. Restart it in Billing."
  }
}

const upgradable = (plan: PlanId) => plan !== PlanIds[PlanIds.length - 1]

/** Whether moving from one plan to the other is a step up; the same plan on another interval is neither. */
export const isUpgrade = (from: PlanId, to: PlanId) => PlanIds.indexOf(to) > PlanIds.indexOf(from)

export const accountLimitMessage = (plan: PlanId) => `Your ${PLANS[plan].name} plan includes ${PLANS[plan].accounts} accounts. Disconnect one to add another${upgradable(plan) ? ", or upgrade" : ""}.`

/** A downgrade disconnects nothing; one post may go to at most the plan's accounts, whichever of the connected ones. */
export const postLimitMessage = (plan: PlanId) => `Your ${PLANS[plan].name} plan sends a post to up to ${PLANS[plan].accounts} accounts. Choose ${PLANS[plan].accounts} or fewer${upgradable(plan) ? ", or upgrade" : ""}.`
