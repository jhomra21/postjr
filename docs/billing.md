# Billing and plan limits

Three plans, each monthly or yearly, and a 7-day free trial on whichever plan is chosen, with the card checked at the start by a $1 hold that is released at once, and charged on day 7. A workspace gets the trial once, with the limits under "Trial protections". Payment runs through Stripe Checkout and the Stripe customer portal. PostJr calls Stripe's REST API with `fetch` (form-encoded) and keeps no card data.

## Plans

The only copy of these numbers is `PLANS` in `packages/domain/src/billing.ts` (owner decision, 2026-11-16); the worker, web, CLI and MCP all read it.

| Plan | Monthly | Yearly | Connected accounts | One post goes to at most | Post numbers refresh at most every |
| --- | --- | --- | --- | --- | --- |
| Starter | $29 | $279 | 6 | 6 accounts | 60 min |
| Pro | $49 | $470 | 30 | 30 accounts | 15 min |
| Agency | $99 | $950 | 100 | 100 accounts | 5 min |

The plan limits connected accounts. Unlimited connections were rejected: every connected account costs API reads (see "What an account costs" below). Existing subscribers have no price on their row and stay Starter monthly; `choiceOf` treats a missing or unknown price as Starter monthly.

### Changing plan

Settings > Billing shows the three plans with a Monthly/Yearly switch. `POST /v1/billing/plan` (`{ plan, interval }`) updates the running Stripe subscription's one item to the new price (`POST /v1/subscriptions/:id`, `stripe.ts` `changeSubscriptionPrice`), with `payment_behavior=error_if_incomplete` so a declined card leaves the plan as it was (409, in words).

- **Upgrade** (a higher plan): `proration_behavior=always_invoice`. The unused part of the old price is credited and the new one charged at once, so the new limits start with the payment.
- **Downgrade or interval-only change**: Stripe's default, `create_prorations`. The credit lands on the next invoice and nothing is charged now. There was no reason in these docs to refund at once or to wait for the period's end, so the Stripe default stands.
- **During the trial** nothing is charged: the plan changes at once and the trial end stays.
- Refused with 409: billing off, exempt workspace, no running plan (`trialing` or `active`; start one with Checkout), `past_due` (fix the card first), a plan this PostJr does not sell, or the plan it is already on.
- The row's `price_id` is written at once and confirmed by the `customer.subscription.updated` webhook (`price_id`, migration `0056_subscription_price.sql`).

### What a downgrade does

Nothing is disconnected and nothing already scheduled is cancelled.

- Connecting a new account stays refused while connected accounts are at or above the new limit (`account_limit`).
- One post may go to at most the plan's number of accounts, any subset of the connected ones. `requirePostAccounts` (`billing.ts`) refuses a post with more with `402 PlanRequired`, reason `post_limit`: "Your Starter plan sends a post to up to 6 accounts. Choose 6 or fewer, or upgrade." It runs wherever a post gets recipients: create, schedule, update with a schedule, and bulk create (per item), so web, REST, CLI and MCP are covered by the one API. Feeds only make drafts, so they reach it when a draft is scheduled. The composer shows the same words beside the send control before it is pressed (`planHold`).
- A post already scheduled to more accounts than the new plan allows is left alone: it publishes to every recipient and its text can still be edited (the check runs only when an edit names recipients and a time). Cancelling work the person had set up, or sending to a subset nobody chose, would both surprise them.
- A recurring series whose next occurrence would go to more accounts than the plan allows is **stopped** with a visible reason ("Your plan sends a post to up to 6 accounts and this one goes to 8. Repeat it again with fewer accounts, or upgrade."), not sent to some of them and not continued silently. The occurrence already scheduled still publishes.

## Switching it on

Billing is off while `STRIPE_SECRET_KEY` is unset: every workspace may do everything, `GET /v1/billing` says `enabled: false`, and the webhook route answers 404. Set these to turn it on (`apps/worker/src/env.ts`, `infra/alchemy/alchemy.run.ts`, `.env.example`):

| Variable | Kind | Meaning |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | secret | Stripe API key. Its presence is the switch. |
| `STRIPE_WEBHOOK_SECRET` | secret | Signing secret of the endpoint `POST <APP_URL>/v1/billing/webhook`. |
| `STRIPE_PRICE_ID` | plain | Starter monthly ($29): the price subscribers already have. |
| `STRIPE_PRICE_STARTER_YEARLY` | plain, optional | Starter yearly ($279). |
| `STRIPE_PRICE_PRO_MONTHLY` | plain, optional | Pro monthly ($49). |
| `STRIPE_PRICE_PRO_YEARLY` | plain, optional | Pro yearly ($470). |
| `STRIPE_PRICE_AGENCY_MONTHLY` | plain, optional | Agency monthly ($99). |
| `STRIPE_PRICE_AGENCY_YEARLY` | plain, optional | Agency yearly ($950). |
| `BILLING_EXEMPT_WORKSPACES` | plain | Comma-separated workspace ids that are always entitled (the owner's own workspaces). |

A plan whose price id is unset is not offered (`offered` in `GET /v1/billing`, and the web app hides it); a Checkout or change for it is refused with 409. Prices are one recurring item each, in the same currency.

Create the webhook endpoint in the Stripe dashboard for: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`. Turn on the customer portal (cancel, update card) in the dashboard's portal settings.

### From test mode to live mode

Stripe keeps test and live data apart: no product, price, customer, subscription, webhook endpoint or portal setting made in test mode exists in live mode. Production switched to live mode on 2026-11-17 with a restricted live key (`rk_live_…`, created in the dashboard for the Worker); the steps below are how it was done. To take real payments:

1. In the Stripe dashboard, finish the account's business and bank details so live mode is allowed.
2. In live mode, create the three products and six prices with the amounts in the table above (lookup keys `postjr_starter_monthly` and so on, as in test mode).
3. In live mode, create the webhook endpoint `https://app.postjr.com/v1/billing/webhook` with the five events above, and turn on the customer portal.
4. In `.env.prod`, replace `STRIPE_SECRET_KEY` with the live key, `STRIPE_WEBHOOK_SECRET` with the live endpoint's signing secret, and all six `STRIPE_PRICE_*` with the live price ids.
5. Remove the test-mode rows from production's `subscription` table: their customer and subscription ids do not exist in live mode, so the portal and plan changes would fail for those workspaces. `SELECT workspace_id, status, stripe_customer_id FROM subscription` lists them.
6. Deploy, then buy the cheapest plan with a real card, check Settings > Billing shows it, and refund and cancel it in the dashboard.

### What an account costs

Reads are what a connected account costs PostJr, and X is the dearest network (prices from `docs/research/analytics-networks.md`, 2026-11-15: $0.010 per user read, $0.005 per post read). Every connected X account has one daily health check that reads one user: 30 × $0.010 = **$0.30 a month while it does nothing** (none of it during the free trial, which reads no X numbers). Each published post adds three post reads (`ANALYTICS.x`: 1, 7 and 30 days) = $0.015, so an account posting daily adds $0.45. Publishing itself is about $0.015 a post (`docs/self-hosting.md`), $0.45 at a post a day. Worst case below means every connected account is an X account; the other networks' reads are free or far cheaper.

| Plan (at its account limit, all X) | Idle ($0.30 each) | Share of monthly price | Share of yearly price per month | A post a day on every account: reads only ($0.75 each) | Reads and publishing ($1.20 each) |
| --- | --- | --- | --- | --- | --- |
| Starter, 6 | $1.80 | 6% of $29 | 8% of $23.25 | $4.50 (16%) | $7.20 (25%) |
| Pro, 30 | $9.00 | 18% of $49 | 23% of $39.17 | $22.50 (46%) | $36.00 (73%) |
| Agency, 100 | $30.00 | 30% of $99 | 38% of $79.17 | $75.00 (76%) | $120.00 (121%) |

Price per account is $4.83, $1.63 and $0.99 a month, while the idle cost per X account stays $0.30. The limits stand (owner decision) and idle accounts are profitable on every plan. The exposure is Agency with most accounts on X and posting daily: it passes the price. If that shows up in real use, cut the cost before the limit: read an idle X account's health every 3 days instead of daily ($0.30 becomes $0.10, Agency idle $10), or cap X accounts per plan. Post numbers are bounded already: X bills a post once per UTC day however often it is refreshed.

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

Refusals are `402 PlanRequired` with a plain `message` and a `reason` (`no_plan`, `past_due`, `canceled`, `account_limit`, `post_limit`); nothing is changed. On Starter the 7th account is refused with "Your Starter plan includes 6 accounts. Disconnect one to add another, or upgrade." (`account_limit`). Reconnecting an account already counted is never refused for the limit, and a disconnected account does not count.

Not gated, on purpose: drafts, reading anything, copies already scheduled (the publisher keeps sending them, also after the grace), feed drafts, and everything already published, which is never touched.

Recurring series stop with the plan: while the workspace is refused (`past_due` after the grace, `canceled`, no plan), a series creates no new occurrence (`advanceSeries` leaves it out, using the same verdict as `requireEntitled`). A copy already scheduled still publishes. When the plan returns (`trialing`, `active`), the webhook runs the series pass at once and each series gets its next occurrence from the first match of its rule after now, so nothing missed in between is sent in a burst. A billing-off or exempt workspace is never held.

## One trial per card

When `checkout.session.completed` arrives for a subscription that began with a trial, PostJr reads the subscription's default card from Stripe (`GET /v1/subscriptions/:id?expand[]=default_payment_method`, `stripe.ts` `trialCardOf`) and keeps the SHA-256 of its fingerprint in `subscription.card_hash` (migration `0041_trial_card.sql`). If another workspace's row holds the same hash, PostJr cancels the new subscription at Stripe, marks the row `canceled` with `trial_refused = 1`, and `GET /v1/billing` says `trialRefused: true`. The Billing section then says "This card has already had a free trial. Choose a plan to continue; you are charged today." The next Checkout has no trial and charges at once; paying clears `trialRefused`. A subscription with no trial is never compared. The card is only known after Stripe has it, so the person has been through Checkout once before this shows. `trial_refused` holds the reason: 1 for this refusal, 2 for a failed card check.

## The $1 card check

After the one-trial-per-card refusal (which comes first and places no hold), `checkout.session.completed` for a subscription that began with a trial runs a card check (`stripe.ts` `checkCard`): a PaymentIntent of 100 US cents on the customer's default card, `capture_method=manual`, `confirm=true`, `off_session=true`, with the idempotency key `card-check-<subscription id>`.

- `requires_capture`: the card is good. PostJr cancels the PaymentIntent at once, never captures it (not on a retry either), and the trial goes on. A cancel Stripe refuses is retried by the webhook's own retry, which finds the same intent through the idempotency key and cancels it.
- Any other status (declined, needs authentication) or any Stripe error on the create: PostJr cancels the subscription and detaches the card, each its own step, and logs each failure with the subscription id. A cancel that fails fails the event, so Stripe sends it again. The row is written `canceled` with `trial_refused = 2` (1 is the reused card). The trial is not used up (`trialAvailable` stays true), `GET /v1/billing` says `cardCheckFailed: true`, and the Billing section says "Your card did not pass the $1 check, so the trial did not start. The check is released at once. Try another card." The next Checkout, with another card, has the trial again.

A repeated delivery of the same event finds its id in `stripe_event` and places no second hold.

## Trial protections

A workspace in `trialing` (`trialOf` in `billing.ts`) has these limits. They end when the status turns `active`, whether Stripe charges at day 7 or the person starts the plan early.

- **Accounts.** A trial connects at most as many different accounts as its plan allows (6, 30 or 100), counted over the whole trial. The count is the channel rows created since the trial began (`trial_end` minus `TRIAL_DAYS`); a disconnect keeps the row, so disconnecting and connecting another does not free a place. Signing in again with an account the workspace already has (same network and account, connected or needing a reconnect) is always allowed. Refused with 402 `trial_limit` and "During the free trial you can connect up to N different accounts. Start your plan now to connect more." A plan that is full still answers `account_limit` first. Known edge: a YouTube account removed with "forget" gets a new external id, so reconnecting it counts as a new account.
- **Copies a day.** At most 20 copies (`TRIAL_POSTS_PER_DAY`, beside `TRIAL_DAYS` in `packages/domain/src/billing.ts`) are due on one UTC day. A schedule counts the other posts' scheduled and published copies due that day, plus its own, and is refused with 422 "During the free trial, up to 20 posts go out a day. Pick another day, or start your plan now." Only days before the trial ends are counted, and a copy due after the trial ends is not counted. API, CLI and MCP share the handler. Recurring series occurrences insert their copies without this check (open gap).
- **X numbers.** PostJr reads no X numbers while the trial runs: the hourly sweep skips X posts (they stay due), the daily account check skips X (no follower count), and a manual refresh answers 422 "X numbers start when your plan starts." Bluesky, Mastodon and the other free reads go on. When the plan is active, the next sweep reads the due X posts, the 1, 7 and 30 day steps that passed during the trial included, with nothing for the person to do. Analytics and the Accounts row say the same sentence.
- **AI alt text.** 20 descriptions in 24 hours (`TRIAL_DESCRIPTIONS_PER_DAY`), counted from `media_asset.described_at` (migration `0058_ai_descriptions.sql`). Over that, the schedule or `POST /media/:id/describe` answers 422 "During the free trial, PostJr writes alt text for up to 20 images a day. Write the rest yourself, or start your plan now." Alt text the person types is never limited.
- **Start the plan now.** `POST /v1/billing/trial/end` (CLI `postjr billing end-trial`, the Billing section's "Start plan now") sets `trial_end=now` on the Stripe subscription with `payment_behavior=error_if_incomplete`. Stripe charges the first period at once; a declined card leaves the trial as it was (409, in words). Not an MCP tool, for the same reason as plan changes.

## Where state comes from

Only verified webhooks write the `subscription` row (`apps/worker/src/billing-webhook.ts`, migration `0027_billing.sql`). The signature is checked by hand (`apps/worker/src/stripe.ts`): `Stripe-Signature` `t=` and `v1=`, HMAC-SHA256 over `t.rawBody` with Web Crypto, 300 seconds of tolerance. Each event id is recorded in `stripe_event` in the same batch as its write, so a repeated delivery changes nothing; a row only moves forward in event time, so an old event cannot undo a newer state. The grace period starts at the event time of the first failed payment.

## API

- `GET /v1/billing`: plan state and what it allows: `plan`, `interval`, `accountLimit`, `accountsUsed`, `metricsRefreshMinutes`, and `offered` (the plans and intervals this PostJr sells). Web, CLI `postjr billing status`, MCP `get_billing` (read-only there).
- `POST /v1/billing/checkout`: `{ plan, interval }`, returns `{ url }` of a Checkout session for that price (subscription mode, `trial_period_days=7` only when the workspace has not had a trial, card always collected). An open Checkout is reused only for the same price; another choice opens a new one. 409 when billing is off, the workspace is exempt, its plan is running, or the plan is not sold. CLI: `postjr billing start <plan> --interval month|year`.
- `POST /v1/billing/plan`: `{ plan, interval }`, changes the running subscription as described under "Changing plan" and returns the new status. CLI: `postjr billing change <plan> --interval month|year`. Not an MCP tool: the app directories' rules keep money movement out of tools (`docs/directories/claude.md`).
- `POST /v1/billing/trial/end`: ends the free trial now and charges the first period; 409 when the workspace is not trialing or the card is declined. CLI: `postjr billing end-trial`.
- `POST /v1/billing/portal`: `{ url }` of the customer portal.
- `POST /v1/billing/webhook`: Stripe only, no session.

Stripe references: [create a Checkout Session](https://docs.stripe.com/api/checkout/sessions/create), [verify webhook signatures manually](https://docs.stripe.com/webhooks#verify-manually), [create a portal session](https://docs.stripe.com/api/customer_portal/sessions/create).

## Checks

`e2e/specs/billing.spec.ts` runs a second instance with Stripe on against the fake network's Stripe (`e2e/fake/stripe.ts`), which signs and sends real webhooks to it. The main stack has no key, so the rest of the suite runs with billing off.
