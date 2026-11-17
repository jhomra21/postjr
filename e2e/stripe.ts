/**
 * What the billing specs share of the fake network's Stripe (e2e/fake/stripe.ts): pointing its webhooks at an
 * instance, changing a subscription, and paying Checkout.
 */
import { Schema } from "effect"
import { BillingUrl } from "../packages/domain/src/api.ts"
import { PRICES } from "./fake/stripe.ts"
import { type APIRequestContext, expect, FAKE, json } from "./support.ts"

const Delivered = Schema.Struct({ delivered: Schema.Array(Schema.Struct({ id: Schema.String, type: Schema.String, status: Schema.Finite, text: Schema.String })) })

/** What the fake Stripe is told: an endpoint (where its webhooks go, with its signing secret and clock; without a webhookUrl the call changes the last endpoint), and `refuseCancel` and `card`, which every endpoint shares. */
export interface StripeSetup {
  readonly webhookUrl?: string
  readonly secret?: string
  readonly clockBehindMs?: number
  readonly refuseCancel?: boolean
  /** Makes a plan change answer 402, as a declined card does. */
  readonly declineChange?: boolean
  /** Declines the trial's $1 hold, as a card that fails the check is. */
  readonly failHold?: boolean
  /** Makes the $1 hold answer 500, as Stripe does when it has an error of its own. */
  readonly outageHold?: boolean
  /** Makes cancelling a hold answer 500, so the hold stays until a retry releases it. */
  readonly refuseRelease?: boolean
  /** Holds a paid Checkout's webhooks back until `releaseWebhooks`. */
  readonly hold?: boolean
  /** Makes the fake's subscription reads wait (a webhook handler stops mid-way) until set false. */
  readonly gateReads?: boolean
  /** The card fingerprint the next Checkouts pay with; "" returns to a new card each time. */
  readonly card?: string
}

export const setupStripe = async (request: APIRequestContext, setup: StripeSetup) => expect((await request.post(`${FAKE()}/__stripe/config`, { data: setup })).ok()).toBe(true)

/** A change to a subscription in the fake Stripe, and the events it sends for it. */
export interface Change {
  readonly status?: "trialing" | "active" | "canceled"
  readonly cancelAtPeriodEnd?: boolean
  /** Cancel as the portal does on flexible billing: a cancel date at the period end, the flag left false. */
  readonly cancelAt?: boolean
  readonly createdAgoMs?: number
}

/** Changes the subscription in the fake Stripe and sends these events to the Worker; each must be answered 200. */
export const change = async (request: APIRequestContext, workspaceId: string, data: Change, ...events: Array<string>) => {
  const response = await request.post(`${FAKE()}/__stripe/subscription`, { data: { workspaceId, events, ...data } })
  expect(response.ok(), await response.text()).toBe(true)
  const { delivered } = await json(response, Delivered)
  expect(delivered.map((d) => d.status)).toEqual(events.map(() => 200))
}

/** Sends the webhooks a held Checkout kept back (see `StripeSetup.hold`), the Checkout's own event first when `reverse`. */
export const releaseWebhooks = async (request: APIRequestContext, reverse = false) => expect((await request.post(`${FAKE()}/__stripe/release`, { data: { reverse } })).ok()).toBe(true)

/** A second subscription for a workspace that already has one; returns its id. Its created event goes to the Worker and must be answered 200. */
export const subscribesAgain = async (request: APIRequestContext, workspaceId: string) => {
  const response = await request.post(`${FAKE()}/__stripe/subscribe`, { data: { workspaceId } })
  const { id, status } = await json(response, Schema.Struct({ id: Schema.String, status: Schema.Finite }))
  expect(status).toBe(200)

  return id
}

/** What a plan choice sends: the plan and how often it bills. */
export interface Choice {
  readonly plan: "starter" | "pro" | "agency"
  readonly interval: "month" | "year"
}

/** The $29 plan, which STRIPE_PRICE_ID has always sold. */
export const STARTER: Choice = { plan: "starter", interval: "month" }

/** The six Prices an instance sells, as the env an instance starts with (the fake Stripe knows exactly these). */
export const PRICE_ENV = {
  E2E_STRIPE_PRICE_ID: PRICES.starter.month,
  E2E_STRIPE_PRICE_STARTER_YEARLY: PRICES.starter.year,
  E2E_STRIPE_PRICE_PRO_MONTHLY: PRICES.pro.month,
  E2E_STRIPE_PRICE_PRO_YEARLY: PRICES.pro.year,
  E2E_STRIPE_PRICE_AGENCY_MONTHLY: PRICES.agency.month,
  E2E_STRIPE_PRICE_AGENCY_YEARLY: PRICES.agency.year,
}

/** Creates a Checkout and pays it, as the person does on Stripe's page: the fake sends its webhooks before it sends the browser back. */
export const startsTrial = async (api: APIRequestContext, request: APIRequestContext, choice: Choice = STARTER) => {
  const { url } = await json(await api.post("/v1/billing/checkout", { data: choice }), BillingUrl)
  expect((await request.post(`${url}/complete`, { maxRedirects: 0 })).status()).toBe(303)
}
