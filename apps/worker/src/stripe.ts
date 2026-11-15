import { BadGateway } from "@postjr/domain/api"
import { Effect, Schema } from "effect"
import { env } from "./env.ts"
import { outboundSignal } from "./outbound.ts"

/**
 * Stripe over its REST API with fetch and form-encoded bodies, and Stripe's webhook signature check by hand with
 * Web Crypto. No SDK: two calls and one check do not need one. In local end-to-end runs the calls go to the fake
 * network's /stripe instead (FAKE_PROVIDER_URL is guarded against deploys by the Alchemy stack).
 */

const apiBase = () => (env.FAKE_PROVIDER_URL ? `${env.FAKE_PROVIDER_URL}/stripe` : "https://api.stripe.com")

const Session = Schema.Struct({ url: Schema.String })

const unavailable = new BadGateway({ message: "Stripe did not answer. Try again in a moment." })

/** POST /v1/<path> with a form body; answers the `url` of the session it creates. */
const createSession = (path: string, form: ReadonlyArray<readonly [string, string]>) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(`${apiBase()}/v1/${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
        body: form.reduce((body, [name, value]) => (body.append(name, value), body), new URLSearchParams()),
        signal: outboundSignal(),
      })

      if (!response.ok) console.error(`Stripe refused ${path}: ${response.status} ${await response.text()}`)

      return response.ok ? await response.json() : undefined
    },
    catch: () => unavailable,
  }).pipe(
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

const TrialCard = Schema.Struct({
  trial_end: Schema.optional(Schema.NullOr(Schema.Finite)),
  default_payment_method: Schema.optional(Schema.NullOr(Schema.Struct({ card: Schema.optional(Schema.NullOr(Schema.Struct({ fingerprint: Schema.optional(Schema.NullOr(Schema.String)) }))) }))),
})

/**
 * https://docs.stripe.com/api/subscriptions/retrieve : whether the subscription began with a trial, and the Stripe
 * fingerprint of its card (the same for one card number across customers). Checkout makes the card the subscription's
 * default payment method. A failed read (other than a missing subscription) fails the call, so the webhook that asked answers an error and Stripe sends it again.
 */
export const trialCardOf = (subscriptionId: string) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(`${apiBase()}/v1/subscriptions/${encodeURIComponent(subscriptionId)}?expand[]=default_payment_method`, {
        headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}` },
        signal: outboundSignal(),
      })

      // A subscription Stripe no longer has leaves nothing to compare.
      if (response.status === 404) return {}

      if (!response.ok) throw new Error(`Stripe refused to read ${subscriptionId}: ${response.status} ${await response.text()}`)

      return await response.json()
    },
    catch: (error) => {
      console.error(error)

      return unavailable
    },
  }).pipe(
    Effect.flatMap((body) => Schema.decodeUnknownEffect(TrialCard)(body)),
    Effect.mapError(() => unavailable),
    Effect.map((sub) => ({ trial: Boolean(sub.trial_end), fingerprint: sub.default_payment_method?.card?.fingerprint ?? null })),
  )

/**
 * https://docs.stripe.com/api/checkout/sessions/create : a subscription to one Price with a card always collected.
 * `trial` adds the free days. The workspace id travels on the session and on the subscription, which is how the
 * webhooks find the workspace again.
 */
export const createCheckoutSession = (o: { readonly workspaceId: string; readonly email: string; readonly customerId: string | null; readonly trialDays: number | null }) =>
  createSession("checkout/sessions", [
    ["mode", "subscription"],
    ["line_items[0][price]", env.STRIPE_PRICE_ID ?? ""],
    ["line_items[0][quantity]", "1"],
    ["payment_method_collection", "always"],
    ["client_reference_id", o.workspaceId],
    ["metadata[workspace_id]", o.workspaceId],
    ["subscription_data[metadata][workspace_id]", o.workspaceId],
    ...(o.trialDays === null ? [] : [["subscription_data[trial_period_days]", String(o.trialDays)] as const]),
    // An existing customer keeps its card and history; a new one is made by Checkout from this email.
    ...(o.customerId ? [["customer", o.customerId] as const] : [["customer_email", o.email] as const]),
    ["success_url", `${env.APP_URL}/settings?section=billing&checkout=success`],
    ["cancel_url", `${env.APP_URL}/settings?section=billing&checkout=cancelled`],
  ])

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
