# Billing and plan limits

One plan: $29 a month, up to 6 connected accounts per workspace, a 7-day free trial with the card taken at the start and charged on day 7. A workspace gets the trial once. Payment runs through Stripe Checkout and the Stripe customer portal. PostJr calls Stripe's REST API with `fetch` (form-encoded) and keeps no card data.

## Switching it on

Billing is off while `STRIPE_SECRET_KEY` is unset: every workspace may do everything, `GET /v1/billing` says `enabled: false`, and the webhook route answers 404. Set these to turn it on (`apps/worker/src/env.ts`, `infra/alchemy/alchemy.run.ts`, `.env.example`):

| Variable | Kind | Meaning |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | secret | Stripe API key. Its presence is the switch. |
| `STRIPE_WEBHOOK_SECRET` | secret | Signing secret of the endpoint `POST <APP_URL>/v1/billing/webhook`. |
| `STRIPE_PRICE_ID` | plain | The recurring $29 price Checkout subscribes to. |
| `BILLING_EXEMPT_WORKSPACES` | plain | Comma-separated workspace ids that are always entitled (the owner's own workspaces). |

Create the webhook endpoint in the Stripe dashboard for: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`. Turn on the customer portal (cancel, update card) in the dashboard's portal settings.

## Entitlement

One pure function, `entitlement(subscription, now)` in `packages/domain/src/billing.ts`, decides whether a workspace may connect accounts and schedule or publish now. `apps/worker/src/billing.ts` reads the row and applies it everywhere.

| Subscription | Connect and schedule |
| --- | --- |
| none, or `incomplete` | refused (`no_plan`) |
| `trialing`, `active` | allowed |
| `past_due` | allowed for 7 days from the first failed payment, then refused (`past_due`) |
| `canceled` | refused (`canceled`) |
| exempt workspace | always allowed |
| billing off | always allowed |

Refusals are `402 PlanRequired` with a plain `message` and a `reason` (`no_plan`, `past_due`, `canceled`, `account_limit`); nothing is changed. The 7th account is refused with "Your plan includes 6 accounts. Disconnect one to add another." (`account_limit`). Reconnecting an account already counted is never refused for the limit, and a disconnected account does not count.

Not gated, on purpose: drafts, reading anything, copies already scheduled (the publisher keeps sending them, also after the grace), feed drafts, and everything already published, which is never touched.

Recurring series stop with the plan: while the workspace is refused (`past_due` after the grace, `canceled`, no plan), a series creates no new occurrence (`advanceSeries` leaves it out, using the same verdict as `requireEntitled`). A copy already scheduled still publishes. When the plan returns (`trialing`, `active`), the webhook runs the series pass at once and each series gets its next occurrence from the first match of its rule after now, so nothing missed in between is sent in a burst. A billing-off or exempt workspace is never held.

## One trial per card

When `checkout.session.completed` arrives for a subscription that began with a trial, PostJr reads the subscription's default card from Stripe (`GET /v1/subscriptions/:id?expand[]=default_payment_method`, `stripe.ts` `trialCardOf`) and keeps the SHA-256 of its fingerprint in `subscription.card_hash` (migration `0041_trial_card.sql`). If another workspace's row holds the same hash, PostJr cancels the new subscription at Stripe, marks the row `canceled` with `trial_refused = 1`, and `GET /v1/billing` says `trialRefused: true`. The Billing section then says "This card has already had a free trial. Start the plan to continue; you will be charged $29 today." The next Checkout has no trial and charges at once; paying clears `trialRefused`. A subscription with no trial is never compared. The card is only known after Stripe has it, so the person has been through Checkout once before this shows.

## Where state comes from

Only verified webhooks write the `subscription` row (`apps/worker/src/billing-webhook.ts`, migration `0027_billing.sql`). The signature is checked by hand (`apps/worker/src/stripe.ts`): `Stripe-Signature` `t=` and `v1=`, HMAC-SHA256 over `t.rawBody` with Web Crypto, 300 seconds of tolerance. Each event id is recorded in `stripe_event` in the same batch as its write, so a repeated delivery changes nothing; a row only moves forward in event time, so an old event cannot undo a newer state. The grace period starts at the event time of the first failed payment.

## API

- `GET /v1/billing`: plan state and what it allows (web, CLI `postjr billing`, MCP `get_billing`; read-only there).
- `POST /v1/billing/checkout`: `{ url }` of a Checkout session (subscription mode, `trial_period_days=7` only when the workspace has not had a trial, card always collected). 409 when billing is off, the workspace is exempt, or its plan is running.
- `POST /v1/billing/portal`: `{ url }` of the customer portal.
- `POST /v1/billing/webhook`: Stripe only, no session.

Stripe references: [create a Checkout Session](https://docs.stripe.com/api/checkout/sessions/create), [verify webhook signatures manually](https://docs.stripe.com/webhooks#verify-manually), [create a portal session](https://docs.stripe.com/api/customer_portal/sessions/create).

## Checks

`e2e/specs/billing.spec.ts` runs a second instance with Stripe on against the fake network's Stripe (`e2e/fake/stripe.ts`), which signs and sends real webhooks to it. The main stack has no key, so the rest of the suite runs with billing off.
