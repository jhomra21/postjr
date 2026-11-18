import { PLANS, PlanIds, TRIAL_DAYS, type PlanId } from "@postjr/domain/billing"
import { ORIGIN } from "./page.ts"

export const usd = (cents: number) => `$${cents / 100}`

const decimal = (cents: number) => (cents / 100).toFixed(2)

/** What a plan costs and holds, in one clause: "$29 a month for up to 6 accounts". */
export const monthlyWords = (id: PlanId) => `${usd(PLANS[id].monthlyCents)} a month for up to ${PLANS[id].accounts} accounts`

/** A plan's monthly price: "$29". */
export const PRICE = { starter: usd(PLANS.starter.monthlyCents), pro: usd(PLANS.pro.monthlyCents), agency: usd(PLANS.agency.monthlyCents) } as const

/** The three plans in one clause: "Starter $29 a month for 6 accounts, Pro $49 for 30, Agency $99 for 100". */
export const PLAN_PRICES = `Starter ${PRICE.starter} a month for ${PLANS.starter.accounts} accounts, Pro ${PRICE.pro} for ${PLANS.pro.accounts}, Agency ${PRICE.agency} for ${PLANS.agency.accounts}`

/** The line under every call to action. */
export const PRICE_TEXT = `$0 today. ${TRIAL_DAYS} days free, card required, then from ${PRICE.starter} a month. <a href="/pricing">Three plans</a>, by how many accounts you connect.`

/** The same facts as a sentence for descriptions and the FAQ. */
export const PLANS_SENTENCE = `Starter is ${monthlyWords("starter")}, Pro is ${monthlyWords("pro")} and Agency is ${monthlyWords("agency")}. Each costs less billed yearly.`

export const planCards = (startHref: string, liveNetworks: number) => {
  const cards = PlanIds.map((id) => {
    const p = PLANS[id]
    const saved = p.monthlyCents * 12 - p.yearlyCents

    return `<section class="plan" aria-labelledby="plan-${id}">
          <h2 id="plan-${id}">${p.name}</h2>
          <p class="plan-price"><span class="plan-amount">${usd(p.monthlyCents)}</span> a month</p>
          <p class="plan-year">or ${usd(p.yearlyCents)} a year, ${usd(saved)} less</p>
          <ul>
            <li>Up to ${p.accounts} connected accounts</li>
            <li>One post can go to all ${p.accounts}</li>
            <li>Post numbers refresh every ${p.metricsRefreshMinutes} minutes</li>
            <li>All ${liveNetworks} live networks, and each new one when it opens, plus the calendar, API, command line and MCP server</li>
          </ul>
          <p><a class="button" href="${startHref}" aria-label="Start for $0 on ${p.name}">Start for $0</a></p>
        </section>`
  })

  return `<div class="plans">
        ${cards.join("\n        ")}
      </div>`
}

/** One Offer per plan and interval. Google says AggregateOffer is not for variants of a product, and these are priced tiers of one app. */
export const offers = PlanIds.flatMap((id) =>
  (["month", "year"] as const).map((interval) => {
    const cents = interval === "year" ? PLANS[id].yearlyCents : PLANS[id].monthlyCents

    return {
      "@type": "Offer",
      name: `${PLANS[id].name}, billed ${interval === "year" ? "yearly" : "monthly"}`,
      price: decimal(cents),
      priceCurrency: "USD",
      url: `${ORIGIN}/pricing`,
      priceSpecification: { "@type": "UnitPriceSpecification", price: decimal(cents), priceCurrency: "USD", unitText: interval },
      description: `Up to ${PLANS[id].accounts} connected accounts. ${TRIAL_DAYS}-day free trial, card required.`,
    }
  }),
)
