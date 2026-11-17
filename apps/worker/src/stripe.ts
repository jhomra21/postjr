import { BadGateway } from "@postjr/domain/api"
import { CARD_CHECK_CENTS } from "@postjr/domain/billing"
import { Effect, Schema } from "effect"
import { env } from "./env.ts"
import { outboundSignal } from "./outbound.ts"

/**
 * Stripe over its REST API with fetch and form-encoded bodies, and Stripe's webhook signature check by hand with
 * Web Crypto. No SDK: two calls and one check do not need one. In local end-to-end runs the calls go to the fake
 * network's /stripe instead (FAKE_PROVIDER_URL is guarded against deploys by the Alchemy stack).
 */

const apiBase = () => (env.FAKE_PROVIDER_URL ? `${env.FAKE_PROVIDER_URL}/stripe` : "https://api.stripe.com")

const Session = Schema.Struct({ id: Schema.String, url: Schema.String })

const unavailable = new BadGateway({ message: "Stripe did not answer. Try again in a moment." })

/** POST /v1/<path> with a form body: the JSON Stripe answers, or undefined when it refused the request (a 4xx, logged). A call that could not be made, was rate limited or met a Stripe error (5xx) fails, so its caller can retry. */
const post = (path: string, form: ReadonlyArray<readonly [string, string]>, idempotencyKey?: string) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(`${apiBase()}/v1/${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded", ...(idempotencyKey && { "idempotency-key": idempotencyKey }) },
        body: form.reduce((body, [name, value]) => (body.append(name, value), body), new URLSearchParams()),
        signal: outboundSignal(),
      })

      if (!response.ok) console.error(`Stripe refused ${path}: ${response.status} ${await response.text()}`)

      if (response.status === 429 || response.status >= 500) throw new Error(`Stripe answered ${response.status}`)

      return response.ok ? await response.json() : undefined
    },
    catch: () => unavailable,
  })

/** POST /v1/<path> with a form body; answers the `id` and `url` of the session it creates. */
const createSession = (path: string, form: ReadonlyArray<readonly [string, string]>, idempotencyKey?: string) =>
  post(path, form, idempotencyKey).pipe(
    Effect.flatMap((body) => Schema.decodeUnknownEffect(Session)(body)),
    Effect.mapError(() => unavailable),
  )

/**
 * https://docs.stripe.com/api/subscriptions/cancel : ends the subscription now, with no further charge. A 404 means
 * Stripe has no such subscription any more, which is the state this wants.
 */
export const cancelSubscription = (subscriptionId: string) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(`${apiBase()}/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}` },
        signal: outboundSignal(),
      })

      if (!response.ok && response.status !== 404) throw new Error(`Stripe refused to cancel ${subscriptionId}: ${response.status} ${await response.text()}`)
    },
    catch: (error) => {
      console.error(error)

      return new BadGateway({ message: "Stripe did not cancel your subscription, so the account was not deleted. Try again in a moment." })
    },
  })

/** GET /v1/<path>: the JSON Stripe answers, or undefined when it has no such object (404). Any other failure fails the call, so a webhook or run that asked can be tried again. */
const read = (path: string) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(`${apiBase()}/v1/${path}`, { headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}` }, signal: outboundSignal() })

      if (response.status === 404) return undefined

      if (!response.ok) throw new Error(`Stripe refused to read ${path}: ${response.status} ${await response.text()}`)

      return await response.json()
    },
    catch: (error) => {
      console.error(error)

      return unavailable
    },
  })

const TrialCard = Schema.Struct({
  trial_end: Schema.optional(Schema.NullOr(Schema.Finite)),
  default_payment_method: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.optional(Schema.String), card: Schema.optional(Schema.NullOr(Schema.Struct({ fingerprint: Schema.optional(Schema.NullOr(Schema.String)) }))) }))),
})

/**
 * https://docs.stripe.com/api/subscriptions/retrieve : whether the subscription began with a trial, and its card: the
 * Stripe fingerprint (the same for one card number across customers) and the payment method's id. Checkout makes the
 * card the subscription's default payment method. A subscription Stripe no longer has leaves nothing to compare.
 */
export const trialCardOf = (subscriptionId: string) =>
  read(`subscriptions/${encodeURIComponent(subscriptionId)}?expand[]=default_payment_method`).pipe(
    Effect.flatMap((body) => (body === undefined ? Effect.succeed(null) : Schema.decodeUnknownEffect(TrialCard)(body))),
    Effect.mapError(() => unavailable),
    Effect.map((sub) => ({ trial: Boolean(sub?.trial_end), fingerprint: sub?.default_payment_method?.card?.fingerprint ?? null, paymentMethodId: sub?.default_payment_method?.id ?? null })),
  )

const PaymentIntent = Schema.Struct({ id: Schema.String, status: Schema.String })

/**
 * https://docs.stripe.com/api/payment_intents/cancel : ends a hold, which returns the money to the card. A refusal is
 * checked against the intent: one already cancelled (a retry after the first cancel landed) is what this wants.
 */
const releaseHold = (intentId: string) =>
  post(`payment_intents/${encodeURIComponent(intentId)}/cancel`, []).pipe(
    Effect.flatMap((body) =>
      body !== undefined
        ? Effect.void
        : read(`payment_intents/${encodeURIComponent(intentId)}`).pipe(
          Effect.flatMap((intent) => Schema.decodeUnknownEffect(PaymentIntent)(intent)),
          Effect.filterOrFail((intent) => intent.status === "canceled", () => unavailable),
          Effect.asVoid,
        ),
    ),
    Effect.mapError(() => unavailable),
  )

/**
 * https://docs.stripe.com/api/payment_intents/create : the trial's card check, a hold of CARD_CHECK_CENTS that is
 * cancelled at once and never captured. The key comes from the subscription, so a replayed webhook finds the intent it
 * made instead of holding again. Answers whether the card passed (the hold was placed). A hold that was placed is
 * always released, including on a retry, and a release that fails fails the call so the webhook is retried. A refusal
 * (a decline, a card that needs authentication) is a card that did not pass; Stripe not answering fails the call
 * instead, so an outage retries the webhook rather than cancelling a good card's trial.
 */
export const checkCard = (o: { readonly subscriptionId: string; readonly customerId: string; readonly paymentMethodId: string }) =>
  post("payment_intents", [
    ["amount", String(CARD_CHECK_CENTS)],
    ["currency", "usd"],
    ["customer", o.customerId],
    ["payment_method", o.paymentMethodId],
    ["capture_method", "manual"],
    ["confirm", "true"],
    ["off_session", "true"],
  ], `card-check-${o.subscriptionId}`).pipe(
    Effect.flatMap((body) =>
      body === undefined
        ? Effect.succeed(false)
        : Schema.decodeUnknownEffect(PaymentIntent)(body).pipe(
          Effect.mapError(() => unavailable),
          // An intent that is not a placed hold (it wants authentication) is released too, so nothing is left open on the card.
          Effect.flatMap((intent) => Effect.as(releaseHold(intent.id), intent.status === "requires_capture")),
        )),
  )

/** https://docs.stripe.com/api/payment_methods/detach : takes a card off its customer. */
export const detachCard = (paymentMethodId: string) =>
  post(`payment_methods/${encodeURIComponent(paymentMethodId)}/detach`, []).pipe(
    Effect.filterOrFail((body) => body !== undefined, () => unavailable),
    Effect.asVoid,
  )

const Seconds = Schema.optional(Schema.NullOr(Schema.Finite))

/** A Stripe subscription as far as PostJr reads it: the same object a webhook carries and a retrieve answers. */
export const Subscription = Schema.Struct({
  id: Schema.String,
  customer: Schema.String,
  status: Schema.String,
  trial_end: Seconds,
  // Older API versions put the period on the subscription, newer ones on its items.
  current_period_end: Seconds,
  items: Schema.optional(Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.optional(Schema.String), current_period_end: Seconds, price: Schema.optional(Schema.Struct({ id: Schema.String })) })) })),
  cancel_at_period_end: Schema.optional(Schema.NullOr(Schema.Boolean)),
  // On flexible billing (the mode Stripe now gives new subscriptions) the portal's cancel sets this date and leaves cancel_at_period_end false.
  cancel_at: Seconds,
  metadata: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
})

export type Subscription = typeof Subscription.Type

/** https://docs.stripe.com/api/subscriptions/retrieve : the subscription as Stripe has it now, or null when Stripe has none. */
export const readSubscription = (subscriptionId: string) =>
  read(`subscriptions/${encodeURIComponent(subscriptionId)}`).pipe(
    Effect.flatMap((body) => (body === undefined ? Effect.succeed(null) : Schema.decodeUnknownEffect(Subscription)(body))),
    Effect.mapError(() => unavailable),
  )

/**
 * https://docs.stripe.com/api/subscriptions/update : puts the subscription's one item on another Price now.
 * `always_invoice` bills the prorated difference at once (an upgrade); the default `create_prorations` credits the
 * unused time to the next invoice (a downgrade or a change of interval). A different interval restarts the billing
 * period. `error_if_incomplete` makes a charge that fails fail the call instead of leaving a pending update. A
 * subscription in its free trial keeps the trial and is charged nothing yet.
 * https://docs.stripe.com/billing/subscriptions/upgrade-downgrade
 */
const updateSubscription = (subscriptionId: string, form: ReadonlyArray<readonly [string, string]>) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(`${apiBase()}/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form.map(([name, value]) => [name, value])),
        signal: outboundSignal(),
      })

      if (!response.ok) console.error(`Stripe refused to change ${subscriptionId}: ${response.status} ${await response.text()}`)

      return response.status === 402 ? "declined" as const : response.ok ? "changed" as const : undefined
    },
    catch: () => unavailable,
  }).pipe(Effect.filterOrFail((answer) => answer !== undefined, () => unavailable))

export const changeSubscriptionPrice = (o: { readonly subscriptionId: string; readonly itemId: string; readonly priceId: string; readonly invoiceNow: boolean }) =>
  updateSubscription(o.subscriptionId, [
    ["items[0][id]", o.itemId],
    ["items[0][price]", o.priceId],
    ["proration_behavior", o.invoiceNow ? "always_invoice" : "create_prorations"],
    ["payment_behavior", "error_if_incomplete"],
  ])

/**
 * https://docs.stripe.com/billing/subscriptions/trials#end-a-trial-immediately : `trial_end=now` ends the trial and
 * invoices the first period at once. A card that is declined fails the call and leaves the trial running.
 */
export const endSubscriptionTrial = (subscriptionId: string) =>
  updateSubscription(subscriptionId, [["trial_end", "now"], ["payment_behavior", "error_if_incomplete"]])

const CheckoutStatus = Schema.Struct({ status: Schema.String, url: Schema.optional(Schema.NullOr(Schema.String)), metadata: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.String))) })

/** `priceId` is the Price the session was opened for, as its metadata carries it. */
export type Checkout = { readonly state: "open"; readonly url: string; readonly priceId: string | null } | { readonly state: "complete" } | { readonly state: "expired" }

/**
 * https://docs.stripe.com/api/checkout/sessions/retrieve : where a Checkout PostJr opened stands. `open` can still be
 * paid (its `url` goes back to the person), `complete` was paid and its webhooks are on the way, and `expired` is over
 * (Stripe also has none).
 */
export const readCheckout = (sessionId: string): Effect.Effect<Checkout, BadGateway> =>
  read(`checkout/sessions/${encodeURIComponent(sessionId)}`).pipe(
    Effect.flatMap((body) => (body === undefined ? Effect.succeed(null) : Schema.decodeUnknownEffect(CheckoutStatus)(body))),
    Effect.mapError(() => unavailable),
    Effect.map((session): Checkout => (session?.status === "complete" ? { state: "complete" } : session?.status === "open" && session.url ? { state: "open", url: session.url, priceId: session.metadata?.price_id ?? null } : { state: "expired" })),
  )

/**
 * https://docs.stripe.com/api/checkout/sessions/create : a subscription to one Price with a card always collected.
 * `trial` adds the free days. The workspace id travels on the session and on the subscription, which is how the
 * webhooks find the workspace again. Calls with one `idempotencyKey` (https://docs.stripe.com/api/idempotent_requests)
 * get the same session, so two clicks at once open one.
 */
export const createCheckoutSession = (o: { readonly workspaceId: string; readonly priceId: string; readonly email: string; readonly customerId: string | null; readonly trialDays: number | null; readonly idempotencyKey: string }) =>
  createSession("checkout/sessions", [
    ["mode", "subscription"],
    ["line_items[0][price]", o.priceId],
    ["line_items[0][quantity]", "1"],
    ["payment_method_collection", "always"],
    ["client_reference_id", o.workspaceId],
    ["metadata[workspace_id]", o.workspaceId],
    ["metadata[price_id]", o.priceId],
    ["subscription_data[metadata][workspace_id]", o.workspaceId],
    ...(o.trialDays === null ? [] : [["subscription_data[trial_period_days]", String(o.trialDays)] as const]),
    // An existing customer keeps its card and history; a new one is made by Checkout from this email.
    ...(o.customerId ? [["customer", o.customerId] as const] : [["customer_email", o.email] as const]),
    ["success_url", `${env.APP_URL}/settings?section=billing&checkout=success`],
    ["cancel_url", `${env.APP_URL}/settings?section=billing&checkout=cancelled`],
  ], o.idempotencyKey)

/** https://docs.stripe.com/api/customer_portal/sessions/create */
export const createPortalSession = (customerId: string) =>
  createSession("billing_portal/sessions", [
    ["customer", customerId],
    ["return_url", `${env.APP_URL}/settings?section=billing`],
  ])

/** Stripe's own default: an event older (or newer) than this is a replay. */
const TOLERANCE_S = 300

const bytesOfHex = (hex: string) => (/^(?:[0-9a-f]{2})+$/i.test(hex) ? new Uint8Array(hex.match(/../g)!.map((pair) => Number.parseInt(pair, 16))) : null)

/**
 * https://docs.stripe.com/webhooks#verify-manually : the Stripe-Signature header is `t=<seconds>,v1=<hex>[,v1=<hex>]`
 * (one v1 per secret still valid while a secret rolls). Each v1 is HMAC-SHA256 of `<t>.<raw body>` under the endpoint
 * secret. `subtle.verify` compares in constant time. The timestamp is signed, so a replayed body goes stale.
 */
export const verifySignature = async (rawBody: string, header: string | null, secret: string, nowMs: number) => {
  const parts = (header ?? "").split(",").map((part) => {
    const [key = "", value] = part.trim().split("=")

    return [key, value] as const
  })

  const timestamp = parts.find(([key]) => key === "t")?.[1]
  const signatures = parts.flatMap(([key, value]) => (key === "v1" && value ? [value] : []))

  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) return false

  if (Math.abs(nowMs / 1000 - Number(timestamp)) > TOLERANCE_S) return false
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"])
  const signed = encoder.encode(`${timestamp}.${rawBody}`)

  for (const hex of signatures) {
    const bytes = bytesOfHex(hex)

    if (bytes && (await crypto.subtle.verify("HMAC", key, bytes, signed))) return true
  }

  return false
}
