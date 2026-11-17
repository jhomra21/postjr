/**
 * The fake network's Stripe, under /stripe (what PostJr calls) and /__stripe (what a spec drives). No real Stripe.
 *
 * - POST /stripe/v1/checkout/sessions checks the form PostJr sends (subscription mode, the Price, a card always
 *   collected, the workspace on the session, a 7-day trial only when asked) and answers a session whose url is the
 *   fake Checkout page. Each call is a receipt, with the form, whose `handle` is the workspace id.
 * - GET /stripe/pay/:session is that page; its form completes the checkout: the subscription is made (trialing with a
 *   trial, active without), signed webhooks go to the Worker in the order Stripe may send them (subscription first),
 *   and the browser returns to success_url once they were delivered.
 * - POST /stripe/v1/billing_portal/sessions answers a portal page for a known customer only.
 * - DELETE /stripe/v1/subscriptions/:id cancels the subscription at once (404 for an unknown id, 500 while `refuseCancel` is on). Each call is a receipt whose `handle` is the subscription id.
 * - POST /stripe/v1/subscriptions/:id is the update that changes the item's Price (the form is checked; 402 while `declineChange` is on). It sends `customer.subscription.updated`. Each call is a receipt (path `/v1/subscriptions/update`) with the form, whose `handle` is the subscription id.
 * - Six Prices are known (`PRICES`); a Checkout or update for any other is refused. A session and a subscription carry theirs, and subscription objects list it under `items`.
 * - GET /stripe/v1/subscriptions/:id answers `trial_end` and the default payment method's card fingerprint (404 for an unknown id). Each call is a receipt (path `/v1/subscriptions/read`) whose `handle` is the subscription id.
 * - GET /stripe/v1/checkout/sessions/:id answers `status` ("open", or "complete" once paid) and the pay `url` (404 for an unknown id). Each call is a receipt (path `/v1/checkout/sessions/read`) whose `handle` is the session id.
 * - GET /stripe/v1/subscriptions/:id answers the whole subscription (status, dates, metadata) as well as the card, so PostJr can reconcile a row against it.
 * - POST /__stripe/config { hold? } holds a paid Checkout's webhooks back (Stripe delivers late) until POST /__stripe/release { reverse? } sends them, the Checkout's event first when `reverse` (Stripe keeps no order). Held events carry the time they were made.
 * - POST /stripe/v1/payment_intents is the trial's $1 card check (the form is checked: 100 usd, manual capture, confirmed, off session, a customer and a card, an Idempotency-Key; the same key answers the same intent). `failHold` declines it (402). POST /stripe/v1/payment_intents/:id/cancel releases it (500 while `refuseRelease` is on, 400 once released), GET /stripe/v1/payment_intents/:id reads it, and POST .../capture charges the card: PostJr must never call it, and its receipt (`/v1/payment_intents/capture`) is how a spec proves that. POST /stripe/v1/payment_methods/:id/detach takes a card off its customer (receipt `/v1/payment_methods/detach`).
 * - POST /stripe/v1/subscriptions/:id with `trial_end=now` ends a trial: the subscription turns active, a charge that fails fails the call (402 while `declineChange` is on).
 * - POST /stripe/v1/checkout/sessions honours an Idempotency-Key header: the same key answers the session the first call made (each call is still a receipt).
 * - POST /__stripe/config { gateReads: true } makes every subscription read wait, after its receipt, until a config call sets it false: a webhook handler stops mid-way while a spec acts.
 * - POST /__stripe/config { webhookUrl, secret, clockBehindMs?, refuseCancel?, declineChange?, card? } registers an endpoint: where its webhooks go, how they are signed, and how far behind real time Stripe's clock runs for it (events' `created` and trial dates). Without a webhookUrl it changes the last endpoint named.
 *   `refuseCancel`, `declineChange` and `card` are shared by every endpoint. `card` is the fingerprint of the card the next checkouts are paid with; without it every subscription has a card of its own.
 * - An endpoint is the origin of a Checkout's success_url plus `/v1/billing/webhook` (PostJr's APP_URL). The Checkout's webhooks, and every event about its subscription, go there, so instances sharing this fake each get their own.
 * - A workspace may hold several subscriptions (a second Checkout pays a second one); the calls below that name a workspace mean its newest, or the subscription `id` when one is given.
 * - POST /__stripe/subscribe { workspaceId, status? } makes a second subscription for the workspace (active unless told) and sends its created event; answers its `id`.
 * - POST /__stripe/subscription { workspaceId, id?, status?, cancelAtPeriodEnd?, cancelAt?, createdAgoMs?, events } changes the
 *   subscription and sends those events: "subscription.updated", "subscription.deleted", "invoice.payment_failed".
 *   `cancelAt: true` cancels as the portal does on flexible billing: `cancel_at` set to the period end, `cancel_at_period_end` left false; `false` undoes it.
 *   `createdAgoMs` backdates the events' `created`, which is how a failure 8 days ago is made without waiting.
 * - POST /__stripe/send { type, object, id?, sign, webhookUrl? } sends one event as given; sign is "valid", "bad", "stale" or "none". It goes to `webhookUrl`, else to the endpoint of the workspace its object's metadata names, else to the last endpoint named.
 * - POST /__stripe/replay { eventId } sends an event it already sent again (a duplicate delivery), freshly signed, to the endpoint it went to.
 * - GET /__stripe/state answers the sessions, customers and subscriptions, and the events sent, each with the workspace it is about (`workspaceId`, null when its object names none).
 */
import { createHmac } from "node:crypto"
import { Schema } from "effect"
import type { ReceiptEntry } from "./meta.ts"

type Status = "trialing" | "active" | "past_due" | "canceled" | "incomplete"

interface Sub {
  readonly id: string
  readonly customer: string
  readonly workspaceId: string
  /** The endpoint its events go to: the one whose Checkout made it. */
  readonly webhookUrl: string
  status: Status
  trialEnd: number | null
  periodEnd: number
  cancelAtPeriodEnd: boolean
  /** A cancel date (seconds), set instead of the flag on flexible billing. */
  cancelAt: number | null
  /** The Price the subscription is on, and the id of its one item (what an update names). */
  priceId: string
  readonly itemId: string
  /** The card's Stripe fingerprint: the same for one card number across customers. */
  readonly fingerprint: string
}

interface Session {
  readonly id: string
  readonly customer: string
  readonly workspaceId: string
  readonly trialDays: number | null
  readonly priceId: string
  readonly successUrl: string
  readonly webhookUrl: string
  completed: boolean
}

/** A hold: a PaymentIntent with manual capture. `requires_capture` while the hold stands, `canceled` once released; capturing it would charge the card. */
interface Intent {
  readonly id: string
  readonly amount: number
  readonly currency: string
  readonly customer: string
  readonly paymentMethod: string
  status: "requires_capture" | "canceled" | "succeeded"
}

interface Sent {
  readonly id: string
  readonly type: string
  readonly body: string
  readonly url: string
  readonly workspaceId: string | null
}

type Sign = "valid" | "bad" | "stale" | "none"

/** What a spec posts under /__stripe/ (the fields are listed at the top of this file). */
const Control = Schema.Struct({
  webhookUrl: Schema.optional(Schema.String),
  secret: Schema.optional(Schema.String),
  clockBehindMs: Schema.optional(Schema.Finite),
  refuseCancel: Schema.optional(Schema.Boolean),
  declineChange: Schema.optional(Schema.Boolean),
  failHold: Schema.optional(Schema.Boolean),
  outageHold: Schema.optional(Schema.Boolean),
  refuseRelease: Schema.optional(Schema.Boolean),
  hold: Schema.optional(Schema.Boolean),
  gateReads: Schema.optional(Schema.Boolean),
  reverse: Schema.optional(Schema.Boolean),
  card: Schema.optional(Schema.String),
  workspaceId: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Literals(["trialing", "active", "past_due", "canceled", "incomplete"])),
  cancelAtPeriodEnd: Schema.optional(Schema.Boolean),
  cancelAt: Schema.optional(Schema.Boolean),
  createdAgoMs: Schema.optional(Schema.Finite),
  events: Schema.optional(Schema.Array(Schema.String)),
  type: Schema.optional(Schema.String),
  object: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  id: Schema.optional(Schema.String),
  eventId: Schema.optional(Schema.String),
  sign: Schema.optional(Schema.Literals(["valid", "bad", "stale", "none"])),
})

interface Deps {
  readonly receipt: (entry: ReceiptEntry) => void
  readonly port: number
}

const DAY_S = 86_400
const SECRET_KEY_PREFIX = "sk_test_"

/** The Prices a spec may start an instance with (E2E_STRIPE_PRICE_*); price_fake_29 is Starter monthly, as STRIPE_PRICE_ID is. */
export const PRICES = {
  starter: { month: "price_fake_29", year: "price_fake_starter_year" },
  pro: { month: "price_fake_pro_month", year: "price_fake_pro_year" },
  agency: { month: "price_fake_agency_month", year: "price_fake_agency_year" },
} as const

const KNOWN_PRICES = new Set<string>(Object.values(PRICES).flatMap((p) => Object.values(p)))

const PRORATIONS = new Set(["always_invoice", "create_prorations"])

const failure = (status: number, message: string) => Response.json({ error: { message } }, { status })

const html = (body: string) => new Response(`<!doctype html><meta charset="utf-8"><title>Fake Stripe</title><body style="font:16px sans-serif;max-width:32rem;margin:3rem auto">${body}`, { headers: { "content-type": "text/html" } })

/** The workspace an event is about: its object's metadata names it, as PostJr's subscription objects do. */
const Owned = Schema.Struct({ metadata: Schema.Struct({ workspace_id: Schema.String }) })

/** A Checkout session names it as client_reference_id. */
const OwnedSession = Schema.Struct({ client_reference_id: Schema.String })

const workspaceOf = (object: ReceiptEntry) => (Schema.is(Owned)(object) ? object.metadata.workspace_id : Schema.is(OwnedSession)(object) ? object.client_reference_id : null)

export const stripeFake = (deps: Deps) => {
  const base = `http://127.0.0.1:${deps.port}`
  const sessions = new Map<string, Session>()
  const customers = new Set<string>()
  /** By subscription id: a workspace may hold several (a second Checkout pays a second subscription). */
  const subs = new Map<string, Sub>()
  /** The workspace's newest subscription. */
  const latest = (workspaceId: string) => [...subs.values()].findLast((s) => s.workspaceId === workspaceId)
  const sent: Array<Sent> = []
  let counter = 0
  /** Each endpoint's signing secret and clock, by the URL its webhooks go to. */
  const endpoints = new Map<string, { secret: string; clockBehindMs: number }>()
  /** The endpoint the last config call named: where an event that names no endpoint and has no subscription goes. */
  let fallback: string | undefined
  let refuseCancel = false
  let declineChange = false
  /** While on, the $1 hold is declined (402), as a card that fails the check is. */
  let failHold = false
  /** While on, the $1 hold answers 500 and holds nothing, as Stripe does when it has an error of its own. */
  let outageHold = false
  /** While on, cancelling a PaymentIntent answers 500 and releases nothing. */
  let refuseRelease = false
  /** Each hold PostJr placed (by id), and the Idempotency-Key that made it: the same key answers the same intent. */
  const intents = new Map<string, Intent>()
  const intentAnswers = new Map<string, unknown>()
  /** Payment methods taken off their customer. */
  const detached = new Set<string>()
  let card: string | undefined
  /** While on, a paid Checkout's webhooks wait here (Stripe delivers late) until POST /__stripe/release. */
  let hold = false
  const held: Array<() => Promise<{ readonly status: number }>> = []
  /** While gated, subscription reads wait on this promise; `openGate` lets them through. */
  let gate: Promise<void> | undefined
  let openGate = () => {}

  /** The body each Idempotency-Key first answered. */
  const idempotent = new Map<string, unknown>()

  const setGate = (closed: boolean) => {
    if (closed && !gate) gate = new Promise<void>((resolve) => { openGate = resolve })

    if (!closed) {
      openGate()
      gate = undefined
    }
  }

  /** Stripe's clock for one endpoint: how a subscription that is days old is made without waiting. Events' `created` and trial dates read it; signatures and the Worker's own clock do not. */
  const clockOf = (url: string) => Date.now() - (endpoints.get(url)?.clockBehindMs ?? 0)

  /** The endpoint an event about this workspace goes to, when the event does not name one. */
  const endpointOf = (workspaceId: string | null) => latest(workspaceId ?? "")?.webhookUrl ?? fallback ?? ""

  const next = (prefix: string) => `${prefix}_${++counter}`

  const signature = (body: string, sign: Sign, secret: string) => {
    if (sign === "none") return undefined
    const t = Math.floor(Date.now() / 1000) - (sign === "stale" ? 3600 : 0)
    const v1 = createHmac("sha256", sign === "bad" ? "whsec_not_the_secret" : secret).update(`${t}.${body}`).digest("hex")

    return `t=${t},v1=${v1}`
  }

  const deliver = async (url: string, body: string, sign: Sign = "valid") => {
    const endpoint = endpoints.get(url)

    if (!endpoint) throw new Error(`POST /__stripe/config first: no secret for ${url}`)
    const header = signature(body, sign, endpoint.secret)
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(header && { "stripe-signature": header }) }, body })

    return { status: response.status, text: await response.text() }
  }

  /** The newest API version puts the period on the subscription's item, older ones on the subscription; created events use the first, updates the second, so PostJr reads both. */
  const subscriptionObject = (sub: Sub, periodOn: "items" | "top") => ({
    id: sub.id,
    object: "subscription",
    customer: sub.customer,
    status: sub.status,
    trial_end: sub.trialEnd,
    cancel_at_period_end: sub.cancelAtPeriodEnd,
    cancel_at: sub.cancelAt,
    metadata: { workspace_id: sub.workspaceId },
    items: { data: [{ id: sub.itemId, price: { id: sub.priceId }, ...(periodOn === "items" && { current_period_end: sub.periodEnd }) }] },
    ...(periodOn === "top" && { current_period_end: sub.periodEnd }),
  })

  const send = async (url: string, type: string, object: ReceiptEntry, createdAgoMs = 0, sign: Sign = "valid", id = next("evt")) => {
    const body = JSON.stringify({ id, object: "event", type, created: Math.floor((clockOf(url) - createdAgoMs) / 1000), data: { object } })
    sent.push({ id, type, body, url, workspaceId: workspaceOf(object) })
    const answer = await deliver(url, body, sign)
    deps.receipt({ method: "POST", path: "webhook", handle: null, eventId: id, type, sign, status: answer.status, answer: answer.text })

    return { id, type, ...answer }
  }

  const form = async (req: Request) => Object.fromEntries(new URLSearchParams(await req.text()))

  const createCheckout = async (req: Request) => {
    const body = await form(req)
    const workspaceId = body.client_reference_id ?? ""
    const problems: Array<string> = []

    if (!req.headers.get("authorization")?.startsWith(`Bearer ${SECRET_KEY_PREFIX}`)) return failure(401, "Invalid API Key provided.")

    if (body.mode !== "subscription") problems.push("mode must be subscription")

    if (!KNOWN_PRICES.has(body["line_items[0][price]"] ?? "") || body["line_items[0][quantity]"] !== "1") problems.push("one unit of a known price")

    if (body["metadata[price_id]"] !== body["line_items[0][price]"]) problems.push("the price must be on the session's metadata")

    if (body.payment_method_collection !== "always") problems.push("a card must always be collected")

    if (!workspaceId || body["metadata[workspace_id]"] !== workspaceId || body["subscription_data[metadata][workspace_id]"] !== workspaceId) problems.push("the workspace must be on the session and the subscription")

    if (body["subscription_data[trial_period_days]"] !== undefined && body["subscription_data[trial_period_days]"] !== "7") problems.push("trial must be 7 days")

    if (!body.success_url || !body.cancel_url) problems.push("success_url and cancel_url are required")

    deps.receipt({ method: "POST", path: "/v1/checkout/sessions", handle: workspaceId, form: body, problems, status: problems.length ? 400 : 200 })

    if (problems.length) return failure(400, problems.join("; "))
    const key = req.headers.get("idempotency-key")

    if (key && idempotent.has(key)) return Response.json(idempotent.get(key))
    // The endpoint is the origin the Worker builds its success_url from (APP_URL), so each instance's webhooks come back to it.
    const webhookUrl = `${new URL(body.success_url!).origin}/v1/billing/webhook`
    const customer = body.customer ?? next("cus")
    customers.add(customer)
    const session: Session = { id: next("cs_test"), customer, workspaceId, trialDays: body["subscription_data[trial_period_days]"] ? 7 : null, priceId: body["line_items[0][price]"]!, successUrl: body.success_url!, webhookUrl, completed: false }
    sessions.set(session.id, session)

    const created = { id: session.id, object: "checkout.session", url: `${base}/stripe/pay/${session.id}` }

    if (key) idempotent.set(key, created)

    return Response.json(created)
  }

  /** Cancels at once, as Stripe's DELETE does; the receipt's handle is the subscription id. Unknown ids are 404, and `refuseCancel` makes every call a 500. */
  const cancelSubscription = (req: Request, id: string) => {
    const sub = subs.get(id)
    const status = !req.headers.get("authorization")?.startsWith(`Bearer ${SECRET_KEY_PREFIX}`) ? 401 : refuseCancel ? 500 : sub ? 200 : 404

    deps.receipt({ method: "DELETE", path: "/v1/subscriptions", handle: id, status })

    if (status !== 200) return failure(status, status === 404 ? `No such subscription: '${id}'` : "Cancel refused")
    sub!.status = "canceled"

    return Response.json({ id, object: "subscription", status: "canceled" })
  }

  const authorized = (req: Request) => Boolean(req.headers.get("authorization")?.startsWith(`Bearer ${SECRET_KEY_PREFIX}`))

  /**
   * The trial's card check: a hold of 100 US cents on the customer's card (manual capture, confirmed, off session) with
   * an Idempotency-Key, which answers the intent the first call made. `failHold` declines it (402); `outageHold` answers 500. The receipt's handle is the key.
   */
  const createIntent = async (req: Request) => {
    const body = await form(req)
    const key = req.headers.get("idempotency-key")
    const problems: Array<string> = []

    if (!authorized(req)) return failure(401, "Invalid API Key provided.")

    if (body.amount !== "100" || body.currency !== "usd") problems.push("a hold of 100 US cents")

    if (body.capture_method !== "manual") problems.push("capture_method must be manual")

    if (body.confirm !== "true" || body.off_session !== "true") problems.push("the hold must be confirmed off session")

    if (!body.customer || !body.payment_method) problems.push("a customer and a payment method")

    if (!key) problems.push("an Idempotency-Key")
    const replay = key ? intentAnswers.get(key) : undefined
    const status = problems.length ? 400 : outageHold ? 500 : replay || !failHold ? 200 : 402

    deps.receipt({ method: "POST", path: "/v1/payment_intents", handle: key, form: body, problems, status })

    if (problems.length) return failure(400, problems.join("; "))

    if (outageHold) return failure(500, "An error occurred with our connection to Stripe.")

    if (replay) return Response.json(replay)

    if (failHold) return failure(402, "Your card was declined.")
    const intent: Intent = { id: next("pi"), amount: 100, currency: "usd", customer: body.customer!, paymentMethod: body.payment_method!, status: "requires_capture" }
    const answer = { id: intent.id, object: "payment_intent", status: intent.status }
    intents.set(intent.id, intent)
    intentAnswers.set(key!, answer)

    return Response.json(answer)
  }

  /** Releases a hold. A hold that is not standing (already cancelled) is refused with 400, as Stripe does; `refuseRelease` answers 500 and releases nothing. The receipt's handle is the intent id. */
  const cancelIntent = (req: Request, id: string) => {
    const intent = intents.get(id)
    const status = !authorized(req) ? 401 : refuseRelease ? 500 : !intent ? 404 : intent.status === "requires_capture" ? 200 : 400

    deps.receipt({ method: "POST", path: "/v1/payment_intents/cancel", handle: id, status })

    if (status !== 200) return failure(status, status === 404 ? `No such payment_intent: '${id}'` : "Cancel refused")
    intent!.status = "canceled"

    return Response.json({ id, object: "payment_intent", status: "canceled" })
  }

  /** Capturing would charge the card. PostJr must never call it; the receipt (path `/v1/payment_intents/capture`) is how a spec proves it did not. */
  const captureIntent = (req: Request, id: string) => {
    const intent = intents.get(id)

    deps.receipt({ method: "POST", path: "/v1/payment_intents/capture", handle: id, status: intent ? 200 : 404 })

    if (!authorized(req) || !intent) return failure(404, `No such payment_intent: '${id}'`)
    intent.status = "succeeded"

    return Response.json({ id, object: "payment_intent", status: "succeeded" })
  }

  const readIntent = (req: Request, id: string) => {
    const intent = intents.get(id)

    deps.receipt({ method: "GET", path: "/v1/payment_intents/read", handle: id, status: authorized(req) && intent ? 200 : 404 })

    if (!authorized(req) || !intent) return failure(404, `No such payment_intent: '${id}'`)

    return Response.json({ id, object: "payment_intent", status: intent.status })
  }

  /** Takes a card off its customer. The receipt's handle is the payment method id. */
  const detachMethod = (req: Request, id: string) => {
    deps.receipt({ method: "POST", path: "/v1/payment_methods/detach", handle: id, status: authorized(req) ? 200 : 401 })

    if (!authorized(req)) return failure(401, "Invalid API Key provided.")
    detached.add(id)

    return Response.json({ id, object: "payment_method", customer: null })
  }

  /** What PostJr reads to compare cards: whether the subscription began with a trial, and its default payment method's fingerprint. */
  const readSubscription = async (req: Request, id: string) => {
    const sub = subs.get(id)
    const status = !req.headers.get("authorization")?.startsWith(`Bearer ${SECRET_KEY_PREFIX}`) ? 401 : sub ? 200 : 404

    deps.receipt({ method: "GET", path: "/v1/subscriptions/read", handle: id, status })
    await gate

    if (status !== 200) return failure(status, status === 404 ? `No such subscription: '${id}'` : "Invalid API Key provided.")

    return Response.json({ ...subscriptionObject(sub!, "top"), default_payment_method: { id: `pm_${sub!.fingerprint}`, object: "payment_method", card: { fingerprint: sub!.fingerprint } } })
  }

  /** What PostJr reads to tell whether a Checkout it started is still open (the person may pay it) or paid; the receipt's handle is the session id. */
  const readSession = (req: Request, id: string) => {
    const session = sessions.get(id)
    const status = !req.headers.get("authorization")?.startsWith(`Bearer ${SECRET_KEY_PREFIX}`) ? 401 : session ? 200 : 404

    deps.receipt({ method: "GET", path: "/v1/checkout/sessions/read", handle: id, status })

    if (status !== 200) return failure(status, status === 404 ? `No such checkout.session: '${id}'` : "Invalid API Key provided.")

    return Response.json({ id, object: "checkout.session", status: session!.completed ? "complete" : "open", url: `${base}/stripe/pay/${id}`, metadata: { workspace_id: session!.workspaceId, price_id: session!.priceId } })
  }

  /**
   * Stripe's subscription update: the item's Price changes at once. It checks the form PostJr sends (the item, a known
   * Price, a proration behaviour, a charge that fails the call instead of leaving a pending update), then sends
   * `customer.subscription.updated`. `declineChange` answers 402 and changes nothing. The receipt's handle is the subscription id.
   */
  const updateSubscription = async (req: Request, id: string) => {
    const sub = subs.get(id)
    const body = await form(req)
    const problems: Array<string> = []

    if (!req.headers.get("authorization")?.startsWith(`Bearer ${SECRET_KEY_PREFIX}`)) return failure(401, "Invalid API Key provided.")

    if (!sub) return failure(404, `No such subscription: '${id}'`)

    // Ending the trial now: the first period is charged at once, and a charge that fails fails the call.
    if (body.trial_end !== undefined) {
      if (body.trial_end !== "now") problems.push("trial_end must be now")

      if (body.payment_behavior !== "error_if_incomplete") problems.push("a failed charge must fail the call")
      const ended = problems.length ? 400 : declineChange ? 402 : sub.status !== "trialing" ? 400 : 200

      deps.receipt({ method: "POST", path: "/v1/subscriptions/update", handle: id, form: body, problems, status: ended })

      if (ended !== 200) return failure(ended, problems.join("; ") || (declineChange ? "Your card was declined." : "Not trialing"))
      const now = Math.floor(clockOf(sub.webhookUrl) / 1000)
      sub.status = "active"
      sub.trialEnd = now
      sub.periodEnd = now + 30 * DAY_S
      const object = subscriptionObject(sub, "top")
      await send(sub.webhookUrl, "customer.subscription.updated", object)

      return Response.json(object)
    }

    if (body["items[0][id]"] !== sub.itemId) problems.push("the subscription's item must be named")

    if (!KNOWN_PRICES.has(body["items[0][price]"] ?? "")) problems.push("a known price")

    if (!PRORATIONS.has(body.proration_behavior ?? "")) problems.push("proration_behavior must be always_invoice or create_prorations")

    if (body.payment_behavior !== "error_if_incomplete") problems.push("a failed charge must fail the call")
    const status = problems.length ? 400 : declineChange ? 402 : 200

    deps.receipt({ method: "POST", path: "/v1/subscriptions/update", handle: id, form: body, problems, status })

    if (problems.length) return failure(400, problems.join("; "))

    if (declineChange) return failure(402, "Your card was declined.")
    sub.priceId = body["items[0][price]"]!
    const object = subscriptionObject(sub, "top")
    await send(sub.webhookUrl, "customer.subscription.updated", object)

    return Response.json(object)
  }

  const createPortal = async (req: Request) => {
    const body = await form(req)

    deps.receipt({ method: "POST", path: "/v1/billing_portal/sessions", handle: body.customer, form: body, status: customers.has(body.customer ?? "") ? 200 : 400 })

    if (!customers.has(body.customer ?? "")) return failure(400, `No such customer: '${body.customer}'`)

    return Response.json({ id: next("bps"), object: "billing_portal.session", url: `${base}/stripe/portal/${body.customer}?return=${encodeURIComponent(body.return_url ?? "")}` })
  }

  /** The person pays on the fake page: the subscription starts, Stripe's webhooks arrive, and the browser goes back. */
  const complete = async (session: Session) => {
    if (!session.completed) {
      session.completed = true
      const now = Math.floor(clockOf(session.webhookUrl) / 1000)
      const trialEnd = session.trialDays ? now + session.trialDays * DAY_S : null
      const sub: Sub = { id: next("sub"), customer: session.customer, workspaceId: session.workspaceId, webhookUrl: session.webhookUrl, status: trialEnd ? "trialing" : "active", trialEnd, periodEnd: trialEnd ?? now + 30 * DAY_S, cancelAtPeriodEnd: false, cancelAt: null, priceId: session.priceId, itemId: next("si"), fingerprint: card || next("fp") }
      subs.set(sub.id, sub)

      // Held events keep the time they were made, and the subscription exists 2s before its Checkout completes, so a late delivery in either order carries true times.
      const holding = hold
      const made = Date.now()
      const age = () => (holding ? Date.now() - made : 0)

      // An event is a snapshot: a late one still says what the subscription was when it was made.
      const created = subscriptionObject(sub, "items")

      const events = [
        () => send(sub.webhookUrl, "customer.subscription.created", created, age() + (holding ? 2000 : 0)),
        () => send(sub.webhookUrl, "checkout.session.completed", { id: session.id, object: "checkout.session", mode: "subscription", client_reference_id: session.workspaceId, customer: session.customer, subscription: sub.id, payment_status: trialEnd ? "no_payment_required" : "paid" }, age()),
      ]

      if (holding) held.push(...events)
      else for (const event of events) await event()
    }

    return new Response(null, { status: 303, headers: { location: session.successUrl } })
  }

  const drive = async (req: Request, path: string) => {
    const body = Schema.decodeUnknownSync(Control)(await req.json())

    if (path === "/__stripe/config") {
      const url = body.webhookUrl ?? fallback ?? ""
      const known = endpoints.get(url)
      endpoints.set(url, { secret: body.secret ?? known?.secret ?? "", clockBehindMs: body.clockBehindMs ?? known?.clockBehindMs ?? 0 })
      fallback = url
      refuseCancel = body.refuseCancel ?? refuseCancel
      declineChange = body.declineChange ?? declineChange
      failHold = body.failHold ?? failHold
      outageHold = body.outageHold ?? outageHold
      refuseRelease = body.refuseRelease ?? refuseRelease
      card = body.card ?? card
      hold = body.hold ?? hold

      if (body.gateReads !== undefined) setGate(body.gateReads)

      return Response.json({ ok: true })
    }

    if (path === "/__stripe/release") {
      const events = held.splice(0)

      if (body.reverse) events.reverse()

      for (const event of events) await event()

      return Response.json({ released: events.length })
    }

    // SAFETY: the suite sends a JSON object here, and every JSON value is a receipt value.
    const object = (body.object ?? {}) as ReceiptEntry

    if (path === "/__stripe/send") return Response.json(await send(body.webhookUrl ?? endpointOf(workspaceOf(object)), body.type ?? "", object, body.createdAgoMs, body.sign, body.id))

    if (path === "/__stripe/replay") {
      const again = sent.find((e) => e.id === body.eventId)

      if (!again) return failure(404, "No such event")
      const answer = await deliver(again.url, again.body, body.sign)

      return Response.json({ id: again.id, type: again.type, ...answer })
    }

    const sub = body.id ? subs.get(body.id) : latest(body.workspaceId ?? "")

    if (!sub) return failure(404, "No subscription for that workspace")

    // A second subscription for a workspace that has one, as two Checkouts paid in two tabs make.
    if (path === "/__stripe/subscribe") {
      const second: Sub = { ...sub, id: next("sub"), status: body.status ?? "active", fingerprint: next("fp") }
      subs.set(second.id, second)

      const answer = await send(second.webhookUrl, "customer.subscription.created", subscriptionObject(second, "items"))

      return Response.json({ id: second.id, status: answer.status })
    }

    if (body.status) sub.status = body.status

    if (body.cancelAtPeriodEnd !== undefined) sub.cancelAtPeriodEnd = body.cancelAtPeriodEnd

    if (body.cancelAt !== undefined) sub.cancelAt = body.cancelAt ? sub.periodEnd : null

    if (body.status === "active" && sub.trialEnd) sub.periodEnd = Math.floor(clockOf(sub.webhookUrl) / 1000) + 30 * DAY_S
    const delivered = []

    for (const event of body.events ?? []) {
      delivered.push(
        event === "invoice.payment_failed"
          ? await send(sub.webhookUrl, event, { id: next("in"), object: "invoice", parent: { subscription_details: { subscription: sub.id } } }, body.createdAgoMs)
          : await send(sub.webhookUrl, `customer.${event}`, subscriptionObject(sub, "top"), body.createdAgoMs),
      )
    }

    return Response.json({ delivered })
  }

  return {
    reset: () => {
      sessions.clear()
      customers.clear()
      subs.clear()
      sent.length = 0
      held.length = 0
      hold = false
      declineChange = false
      failHold = false
      outageHold = false
      refuseRelease = false
      intents.clear()
      intentAnswers.clear()
      detached.clear()
      setGate(false)
      idempotent.clear()
    },

    async handle(req: Request, url: URL): Promise<Response> {
      const route = `${req.method} ${url.pathname}`

      if (route === "POST /stripe/v1/checkout/sessions") return createCheckout(req)

      if (route === "POST /stripe/v1/billing_portal/sessions") return createPortal(req)

      if (route === "POST /stripe/v1/payment_intents") return createIntent(req)

      const intentAction = req.method === "POST" ? /^\/stripe\/v1\/payment_intents\/([^/]+)\/(cancel|capture)$/.exec(url.pathname) : null

      if (intentAction) return intentAction[2] === "cancel" ? cancelIntent(req, intentAction[1]!) : captureIntent(req, intentAction[1]!)

      const readIntentRoute = req.method === "GET" ? /^\/stripe\/v1\/payment_intents\/([^/]+)$/.exec(url.pathname) : null

      if (readIntentRoute) return readIntent(req, readIntentRoute[1]!)

      const detach = req.method === "POST" ? /^\/stripe\/v1\/payment_methods\/([^/]+)\/detach$/.exec(url.pathname) : null

      if (detach) return detachMethod(req, detach[1]!)

      const readCheckout = req.method === "GET" ? /^\/stripe\/v1\/checkout\/sessions\/([^/]+)$/.exec(url.pathname) : null

      if (readCheckout) return readSession(req, readCheckout[1]!)

      const read = req.method === "GET" ? /^\/stripe\/v1\/subscriptions\/([^/]+)$/.exec(url.pathname) : null

      if (read) return readSubscription(req, read[1]!)

      const update = req.method === "POST" ? /^\/stripe\/v1\/subscriptions\/([^/]+)$/.exec(url.pathname) : null

      if (update) return updateSubscription(req, update[1]!)

      const cancel = req.method === "DELETE" ? /^\/stripe\/v1\/subscriptions\/([^/]+)$/.exec(url.pathname) : null

      if (cancel) return cancelSubscription(req, cancel[1]!)

      if (req.method === "POST" && url.pathname.startsWith("/__stripe/")) return drive(req, url.pathname)

      if (route === "GET /__stripe/state") return Response.json({ sessions: [...sessions.values()], customers: [...customers], subscriptions: [...subs.values()], paymentIntents: [...intents.values()], detached: [...detached], events: sent.map(({ id, type, workspaceId }) => ({ id, type, workspaceId })) })

      const pay = /^\/stripe\/pay\/([^/]+)(\/complete)?$/.exec(url.pathname)
      const session = pay && sessions.get(pay[1]!)

      if (pay && session) {
        if (req.method === "POST" && pay[2]) return complete(session)

        return html(`<h1>Fake Checkout</h1><p>$29.00 per month for PostJr.</p><p>${session.trialDays ? `${session.trialDays}-day free trial, then $29.00 per month.` : "Charged today."}</p><form method="post" action="/stripe/pay/${session.id}/complete"><button type="submit">Start trial</button></form>`)
      }

      const portal = /^\/stripe\/portal\/([^/]+)$/.exec(url.pathname)

      if (portal && customers.has(portal[1]!)) return html(`<h1>Fake billing portal</h1><p>Customer ${portal[1]}</p><a href="${url.searchParams.get("return") ?? "/"}">Return to PostJr</a>`)

      return new Response("not found", { status: 404 })
    },
  }
}
