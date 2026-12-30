# State machines: identity, accounts and money

Mapping only. No code was changed. Every claim cites `file:line` as read in this worktree. A claim marked **suspected** was not confirmed by reading every path (or needs a running instance).

Paths are relative to `apps/worker/src/` unless they start with `apps/`, `packages/` or `e2e/`.

## Summary

| # | Machine | States | Where it lives | High / Med / Low |
|---|---|---|---|---|
| M1 | Subscription (plan) and entitlement | none, incomplete, trialing, active, past_due (in grace), past_due (grace over, **not a state today**), canceled; `trial_refused` overlay | D1 `subscription` (0027, 0041); verdict derived in `packages/domain/src/billing.ts` | 2 / 3 / 5 |
| M2 | Stripe webhook event handling | received, rejected, duplicate, recorded+applied, recorded+dropped | D1 `stripe_event`, `subscription` | 0 / 1 / 1 (more shared with M1) |
| M3 | Checkout / portal hand-off (server start + web return) | idle, starting, at Stripe, returned-waiting-for-webhook (**not modelled**) | `billing.ts:123`, `apps/web/.../Billing.tsx` | 0 / 0 / 0 (its gap is P-M1-2, counted under M1) |
| M4 | Channel connection (`channel.status`) | active, needs_reconnect, disconnected | D1 `channel` (0002, 0011, 0032, 0018) | 1 / 4 / 3 |
| M5 | Channel credentials refresh and lease | fresh, due, refreshing, refreshed, lost | `channel.credentials_ct/access_expires_at/credential_version/lock_*` | 0 / 1 / 2 |
| M6 | Connect attempt (OAuth state, reconnect) | saved, taken, expired, finished(connected / reconnected / error) | D1 `oauth_state` (0002, 0012) | 0 / 1 / 3 |
| M7 | Meta deauthorize / data deletion | received, verified, applied, answered | `meta-callbacks.ts`, D1 `data_deletion_request` | 0 / 2 / 2 |
| M8 | Identity (user, email verification, linking, reset, passkeys, sessions) | see section | Better Auth tables (0001, 0004), `workspace`, `workspace_member` | 1 / 2 / 3 |
| M9 | Account deletion | requested, blocked, stripe-cancelled, rows-deleted, files-deleted | `accounts.ts`, `auth.ts:252` | 1 / 1 / 3 (High counted under M1) |
| M10 | API key | active, revoked | D1 `api_key` (0002) | 0 / 1 / 2 |
| M11 | MCP OAuth client, consent and tokens | registered, expired-unused, consented, token live, revoked | Better Auth `oauth*` tables (0020) | 0 / 2 / 2 |
| M12 | Abuse limits (rolling counts) | derived, no stored state | `limits.ts`, `post-limits.ts`, `media-upload.ts`, `http.ts:74`, Better Auth `rateLimit` | 0 / 1 / 3 |
| M13 | Support request | stored, emailed | D1 `support_request` (0039) | 0 / 0 / 2 |
| M14 | Web: sign-in form, verify-email, agent consent, billing gate, accounts page | see section | `apps/web/src/...` signals and URL | 0 / 1 / 2 (billing gate and accounts page gaps are counted under M1 and M4) |

Counts are for the problems listed under that machine. The totals are in "Top problems" at the end.

---

## M1. Subscription (plan) and entitlement

### 1. Purpose and where state lives

Decides whether a workspace may connect accounts, schedule, upload and send webhooks. One plan, one row per workspace.

State is in D1 `subscription` (`migrations/0027_billing.sql:4-16`, `0041_trial_card.sql:4-5`):

| Column | Meaning |
|---|---|
| `status` | `CHECK IN (trialing, active, past_due, canceled, incomplete)`. No row means "none" (`packages/domain/src/billing.ts:20-21`). |
| `stripe_customer_id` (NOT NULL UNIQUE), `stripe_subscription_id` (nullable UNIQUE) | Link to Stripe. |
| `trial_end`, `current_period_end`, `cancel_at_period_end` | Display only: `entitlement` never reads them. While `status = 'trialing'`, the trial protections read `trial_end` (`trialOf` in `billing.ts`): it ends the daily-copies count and dates the accounts counted for the trial (`trial_end - 7 days`). |
| `past_due_since` | Start of the grace clock. Meaningful only while `status = 'past_due'`. |
| `trial_used` | Sticky "this workspace had its trial". |
| `card_hash`, `trial_refused` | One trial per card (0041). `trial_refused` is meaningful only while `status = 'canceled'` (`billing.ts:68`), and holds the reason: 1 the card already had a trial (`TRIAL_REFUSED.card_reused`). The $1 card check and its value 2 were removed 2026-11-17 (Stripe Managed Payments); migration 0059 reset old rows. |
| `event_created` | Newest Stripe event time that moved the row. Used as a fence. |
| `price_id` | The current Stripe Price id, used to derive the plan and interval. `changePlan` writes it after Stripe accepts a plan change; subscription webhooks also write the price id. |

Billing is off when `STRIPE_SECRET_KEY` is unset, and for ids in `BILLING_EXEMPT_WORKSPACES` (`billing.ts:30-35`). Then everything is allowed (`billing.ts:47-48`). So there is a second, env-driven axis: `enforced = on && !exempt`.

**Writers** (every one):

| Writer | File:line | Kind |
|---|---|---|
| `checkout.session.completed`, normal | `billing-webhook.ts:107-112` | upsert, no `event_created` guard, does not touch `status` on an existing row |
| `checkout.session.completed`, repeated card | `billing-webhook.ts:94-99` | upsert, **no guard at all**, sets `status='canceled'` |
| `customer.subscription.created/updated/deleted` | `billing-webhook.ts:127-139` | upsert with CAS-like `WHERE excluded.event_created >= subscription.event_created AND (...)` (`:136-137`) |
| `invoice.payment_failed` | `billing-webhook.ts:156-159` | UPDATE with `status IN (trialing, active, past_due) AND ?2 >= event_created` |
| `deleteAccount` | `accounts.ts:62` | `DELETE FROM subscription` |

No other code writes `subscription`. Readers: `billing.ts:37,103`.

### 2. States and representation

Entitlement is computed on read (`packages/domain/src/billing.ts:44-58`), so the real machine has these states:

| State | Representation | Entitled? |
|---|---|---|
| none | no row | no (`no_plan`) |
| incomplete | `status='incomplete'` | no (`no_plan`) |
| trialing | `status='trialing'` | yes |
| active | `status='active'` | yes |
| past_due, in grace | `status='past_due' AND now < past_due_since + 7d` | yes |
| past_due, grace over | `status='past_due' AND now >= past_due_since + 7d` | no (`past_due`) |
| canceled | `status='canceled'` | no (`canceled`) |
| canceled, trial refused | `status='canceled' AND trial_refused=1` | no |

Within `trialing`, the trial protections apply (see "Trial protections" below); the status itself does not change.

Representation gaps, all reachable:

- "past_due, grace over" is not a stored state. It is a clock comparison inside `entitlement`. `billingStatus` still reports `status: "past_due"` (`billing.ts:62`) and `graceEndsAt` in the past (`:66`). The web cannot tell the two apart without redoing the comparison (see P-M1-3).
- `past_due` with `past_due_since IS NULL` is allowed by the schema. `graceEndsAt` then uses `now` (`domain/billing.ts:37`), so the grace never ends. The writers always set it (`billing-webhook.ts:133,157`), so this is only reachable by a bad write or an old row.
- `trialing` and `active` do not look at `trial_end` or `current_period_end` (`domain/billing.ts:48-50`). If webhooks stop, a `trialing` row stays entitled forever.
- `trial_refused=1` with `status` other than `canceled` is allowed and stays set (see P-M1-6).
- `stripe_subscription_id IS NULL` with `status != 'incomplete'` is allowed. `checkout.session.completed` may carry no subscription (`billing-webhook.ts:111`).
- `status` is a closed set in SQL but `statusOf` maps any unknown Stripe string to `incomplete` (`billing-webhook.ts:62-64`). A new Stripe status silently refuses the workspace and re-opens Checkout (see P-M1-10).

### 3. Transitions

Stripe status mapping: `billing-webhook.ts:49-65` (`unpaid` becomes `past_due`; `incomplete_expired` and `paused` become `canceled`; anything unknown becomes `incomplete`). A `customer.subscription.deleted` forces `canceled` (`:123`).

`changePlan` changes the Stripe subscription price, then updates `subscription.price_id`; subscription webhooks also write it. A downgrade changes the account cap immediately, but does not remove connected accounts or cancel existing posts. The lower cap blocks new accounts and posts that exceed it.

| From | Event | To | Guard | Writer | Side effects |
|---|---|---|---|---|---|
| none | `checkout.session.completed` (mode=subscription, has client_reference_id and customer) | incomplete (`trial_used=1`, `card_hash` if a trial) | workspace exists (`WHERE EXISTS`, `:109`) | `:107-112` | calls Stripe `GET subscriptions/:id` (`stripe.ts:71`), `announceBilling`, `advanceSeries` (`:192-196`) |
| none / any | same, but another workspace already holds this `card_hash` | canceled, `trial_refused=1`, `trial_used=1` | `repeated` (`:87`) | `:94-99` | Stripe `DELETE subscriptions/:id` (`stripe.ts:43`), before the write |
| trialing | `POST /v1/billing/trial/end` (`endTrial`) | active | status is `trialing`, Stripe accepts `trial_end=now` (a declined card leaves it trialing, 409) | `billing.ts` `endTrial`, then the `subscription.updated` webhook | Stripe charges the first period at once; the trial protections stop |
| incomplete / none | `subscription.created/updated` | trialing / active / past_due / canceled / incomplete per `statusOf` | `event_created` not older, and (row has no subscription id, or same id, or row is canceled/incomplete) (`:136-137`) | `:127-139` | announce, advance series |
| any | `subscription.updated` with `cancel_at_period_end` | unchanged status, flag set | same | same | none |
| trialing/active/past_due | `invoice.payment_failed` | past_due, `past_due_since` kept if already past_due | `status IN (...)` and event not older (`:158`) | `:156-159` | announce |
| past_due | `subscription.updated` status active | active, `past_due_since=NULL` (`:133`) | same | same | announce, series resume |
| any | `subscription.deleted` | canceled | same | same | announce |
| past_due (in grace) | clock passes `past_due_since+7d` | past_due (grace over) | none: no event, no write | read-time only, `domain/billing.ts:52` | none. Nothing is announced, so a web tab that stays open does not refetch |
| active/trialing | clock passes `current_period_end` / `trial_end` with no event | unchanged | none | none | none |
| canceled | user starts Checkout again | row keeps `canceled` until `subscription.created` | `startCheckout` accepts when status is not trialing/active/past_due (`billing.ts:130-132`) | `billing.ts:123` | Stripe Checkout session (`stripe.ts:102`); trial only if `trial_used = 0` (`billing.ts:140`) |
| any | account deleted | row removed | none | `accounts.ts:62` | Stripe cancel (see M9) |

Invoice events other than `payment_failed` are ignored (`billing-webhook.ts:164`). Recovery depends on a later `customer.subscription.updated`.

### 4. Concurrency

| Transition | Race | CAS or blind? |
|---|---|---|
| `subscription.*` upsert | Out-of-order delivery | CAS on `event_created` and subscription id (`:136-137`). Good. |
| `invoice.payment_failed` | Same | CAS (`:158`). Good. |
| `checkout.session.completed`, normal | Replay or late delivery after a newer `subscription.*` | Blind. It only sets `trial_used`, `card_hash`, customer and subscription id (`:110`) and never touches `event_created`. A late replay can **move `stripe_subscription_id` back** to an older checkout's subscription while `status` stays. |
| `checkout.session.completed`, repeated card | Same | **Blind**: no `event_created` check, no check that the row is not already `active` on another subscription (`:97`). It also leaves `current_period_end`, `cancel_at_period_end` and `past_due_since` as they were. |
| Two deliveries of one event | Both pass the `stripe_event` lookup (`:183`) before either inserts (`:188`) | The lookup and the insert are not atomic. Both run `trialCardOf` and may both call Stripe cancel. The writes are idempotent, so the result is the same. |
| Two Checkouts | Two tabs, or the user clicks again while the webhook is pending | **Not guarded.** `startCheckout` reads the row, then calls Stripe (`billing.ts:128-141`). Nothing stops two subscriptions (see P-M1-2). |
| Card-per-trial check | Two workspaces use one card at the same moment | Read-then-write (`:87` vs `:94`/`:107`). Both can get a trial. |

### 5. Problems

**P-M1-1 (high) A live Stripe subscription can exist that no row points at, and nothing cancels it.**
- **Fixed: Make the subscription machine explicit: cancel orphan and extra subscriptions, reconcile daily, show lapsed.** `workspace.deleting_since` is set before the cancels; a checkout or subscription event for a missing or deleting workspace cancels the subscription instead of being dropped. E2E: `billing-machine.spec.ts` P-M1-1 (no DELETE reached Stripe before the fix).
- Evidence: both checkout writes are `INSERT ... SELECT ... WHERE EXISTS (SELECT 1 FROM workspace WHERE id = ?1)` (`billing-webhook.ts:96,109`). If the workspace is gone, the statement does nothing, but the event is still recorded as handled (`:187-190`) and the answer is 200. `deleteAccount` cancels only subscriptions found in the `subscription` table (`accounts.ts:41-44`). The new-subscription event path also returns null when the workspace cannot be found (`:120-122`).
- Scenario: user opens Checkout (a Stripe session exists, no row yet), deletes the account in another tab (no row, so nothing to cancel), then pays. Stripe creates a subscription and starts charging. The webhooks are accepted and ignored. Nobody can cancel it from PostJr.
- Same hole for "paid, webhook delayed by seconds, deleted before it lands" and for a second subscription (P-M1-2).
- E2E: with the fake Stripe at `/stripe` (`stripe.ts:12`), create a checkout session, delete the account, post a signed `checkout.session.completed` and `customer.subscription.created`. Assert the fake saw `DELETE /v1/subscriptions/<id>`. Today it does not.

**P-M1-2 (high) A second live subscription for the same workspace is accepted by Stripe, ignored by PostJr, and never cancelled.**
- **Fixed: Make the subscription machine explicit: cancel orphan and extra subscriptions, reconcile daily, show lapsed.** The workspace keeps its Checkout session (`checkout_session_id`): an open one is returned again, a paid one with no row refuses a second (409), and an `incomplete` row with a subscription refuses too. A live subscription that cannot take the row is cancelled at Stripe. The web shows "Finishing setup" on return. E2E: `billing-machine.spec.ts` P-M1-2 (two tests).
- Evidence: `startCheckout` refuses only when the row says trialing, active or past_due (`billing.ts:130-132`). The row is `none` before the first webhook, and `incomplete` between `checkout.session.completed` and `subscription.created`. The web shows the start button in both states: the gate shows the full-page trial step when `status === "none"` (`apps/web/src/components/Billing.tsx:114`) and `managed()` is false for `incomplete` (`:136`), so `StartButton` shows (`:153`). The web never reads the `checkout=success` parameter that `stripe.ts:114` puts on the return URL (no match in `apps/web/src`). The upsert guard then drops the second subscription's events (`billing-webhook.ts:136-137`: row is trialing on subscription A, so B is ignored) while recording them as handled.
- Scenario: pay at Stripe, land back on `/settings?section=billing&checkout=success` before the webhook arrives. The page says "Start your 7-day free trial". The user clicks it. Two subscriptions bill.
- E2E: complete Checkout in the fake, load the return URL before delivering the webhook, assert the page does not offer Checkout; then call `POST /v1/billing/checkout` twice concurrently and assert one session.

**P-M1-3 (medium) "Past due, grace over" is a state the code has but the data and the UI do not show.**
- **Fixed: Make the subscription machine explicit: cancel orphan and extra subscriptions, reconcile daily, show lapsed.** `lapsed()` in `packages/domain/src/billing.ts` is used by `entitlement` and by the new `BillingStatus.lapsed`; Billing.tsx words follow it. E2E: `billing-machine.spec.ts` P-M1-3.
- Evidence: `entitlement` returns `past_due` refusal after the grace (`domain/billing.ts:52`). `billingStatus` keeps `status: "past_due"` (`billing.ts:62`). The web status line prints "Payment failed · update your card by <date>" using `graceEndsAt` even when that date is in the past (`Billing.tsx:38`). The gate banner prints "You can schedule posts until <date>" (`:118-122`) after scheduling has already stopped. `canSchedule` is correct (`billing.ts:71`), but the text beside it says the opposite.
- Scenario: card fails, 8 days pass. The banner says the user can schedule until yesterday. Scheduling is refused with the "past_due" message.
- E2E: use the time-travel `scheduledTime` run (`index.ts:127`) or set `past_due_since` eight days back; assert banner copy and `canSchedule`.

**P-M1-4 (medium) No reconciliation with Stripe, and entitlement ignores dates.**
- **Fixed: Make the subscription machine explicit: cancel orphan and extra subscriptions, reconcile daily, show lapsed.** `billing-reconcile.ts` runs in the daily maintenance: every row with a live status whose last event or comparison is over 23 hours old is queued (`reconcile_billing`, 5 to a message, 10 rows a second), read from Stripe and written through the webhook's upsert (404 means canceled; any other failed read changes nothing, and the message is retried). Entitlement still ignores dates; the reconcile is the decision. E2E: `billing-machine.spec.ts` P-M1-4.
- Evidence: `entitlement` never reads `trial_end` or `current_period_end` (`domain/billing.ts:48-50`). `publisher/cron.ts:89-126` has no billing step. A webhook outage (wrong secret returns 400 at `billing-webhook.ts:178`, then Stripe disables the endpoint) leaves every row frozen.
- Scenario: the webhook secret is rotated wrongly. A cancelled customer stays `active` forever, or a paying one is never moved out of `incomplete`.
- E2E: stop delivering webhooks, advance the clock past `current_period_end`, assert what the API says. Expect a decision, not silence.
- Status: the missing code is verified; the production effect is **suspected**.

**P-M1-5 (medium) The repeated-card branch is a blind overwrite and can be undone by a late event.**
- **Fixed: Make the subscription machine explicit: cancel orphan and extra subscriptions, reconcile daily, show lapsed.** The branch writes `event_created` and is guarded like every other write. E2E: `billing-machine.spec.ts` P-M1-5 (failed on the old code once the held events kept their true times).
- Evidence: `billing-webhook.ts:97` has no `event_created` guard and does not set it. For a new row `event_created = 0` (`:96`), so a later older `subscription.created` for the cancelled subscription passes `>= event_created` (`:136`) and flips the row back to `trialing` until the `deleted` event arrives.
- Scenario: Stripe delivers `checkout.session.completed` first, then the older `customer.subscription.created`. The workspace is entitled during the gap.
- E2E: deliver those two events in that order after seeding a row with the same `card_hash` on another workspace.

**P-M1-6 (low) `trial_refused` is never cleared on a restart.**
- Evidence: the normal checkout upsert sets `stripe_subscription_id` to the new subscription (`:110`) and leaves `trial_refused`. The next `subscription.*` upsert keeps it because the ids now match (`:134`). The web then says "No free trial for this card" for an ordinary later cancellation (`Billing.tsx:40`, `billing.ts:68`).
- E2E: refuse a trial, restart without a trial, cancel; assert the status text is "Cancelled".

**P-M1-7 (low) An event whose workspace cannot be resolved is recorded as handled and lost.**
- Evidence: `plan` returns null (`:120-122`, `:149-151`) and the `stripe_event` row is inserted anyway (`:188`). `invoice.payment_failed` arriving before the row exists (`workspaceByColumn` has nothing, `:149`) never starts the grace.
- E2E: deliver `invoice.payment_failed` before `checkout.session.completed`.

**P-M1-8 (low) Announcements after commit are not retried.**
- Evidence: the batch commits the event (`:187`) and then `announceBilling` and `advanceSeries` run (`:192-196`). If they throw, Stripe retries and gets "Already handled" (`:183`), so the web and the series never hear of it until the next daily run.

**P-M1-9 (low) No cross-column checks.** `past_due_since` null with `past_due`, `trial_refused` outside `canceled`, a null subscription id outside `incomplete`, and `cancel_at_period_end` not 0/1 are all storable (`0027:4-16`).

**P-M1-10 (low) Unknown Stripe status becomes `incomplete` (`billing-webhook.ts:63`), which `startCheckout` treats as "may start again" (`billing.ts:130`).** This feeds P-M1-2.

### 6. Proposal

Put the machine in one module, `packages/domain/src/billing.ts`, next to `entitlement`:

```ts
type Plan =
  | { _tag: "None" }
  | { _tag: "Incomplete"; subscriptionId: string | null }
  | { _tag: "Trialing"; trialEnd: number; cancelAtPeriodEnd: boolean }
  | { _tag: "Active"; periodEnd: number; cancelAtPeriodEnd: boolean }
  | { _tag: "PastDue"; since: number }          // grace is derived: Grace | Lapsed
  | { _tag: "Canceled"; trialRefused: boolean }

const step = (plan: Plan, event: StripeFact): Plan | "ignore"   // exhaustive Match, one table
```

- Add a `grace: "open" | "over"` field to `BillingStatus` (or a `lapsed` boolean), computed once by `entitlement`, so the web does not recompute (fixes P-M1-3).
- Make every write a CAS: add `AND event_created <= ?` to the two checkout upserts, and set `event_created` in them. Take the "repeated card" case through the same upsert with `status='canceled'`.
- D1 `CHECK`: `(status = 'past_due') = (past_due_since IS NOT NULL)` and `trial_refused = 0 OR status = 'canceled'`. Clear `trial_refused` in the same statement that sets a new subscription id.
- Close the double-subscription hole in the webhook: when a subscription event arrives for a different id than a live row, call `cancelSubscription` for the extra one instead of dropping it (same pattern the repeated-card branch already uses).
- Cancel orphans: when `checkout.session.completed` finds no workspace, cancel the subscription.
- Add a daily reconcile step in `publisher/cron.ts` maintenance: for rows with `status IN (trialing, active, past_due, incomplete)` and a date in the past, read the subscription from Stripe and apply the same `step`.

---

## M2. Stripe webhook event handling

Endpoint: `POST /v1/billing/webhook` (`index.ts:105`) into `billing-webhook.ts:169`.

**State:** `stripe_event(id PK, type, received_at)` (`0027:19-23`). Nothing prunes it (the maintenance run never deletes from it, `publisher/cron.ts:89-126`), so it grows forever (low).

**Writers:** only `billing-webhook.ts:188`.

**Flow:**

| Step | Guard | Result |
|---|---|---|
| secret unset | `:173` | 404 "Billing is off." |
| signature | HMAC, 300 s tolerance (`stripe.ts:135-159`) | 400 "Bad signature." |
| envelope decode | `:179` | 400 |
| `id` in `stripe_event` | `:183` | 200 "Already handled." |
| `plan(...)` | may call Stripe (`trialCardOf`, `cancelSubscription`) | a failed Stripe read raises `BadGateway` and the request fails, so Stripe retries (`stripe.ts:69`) |
| batch `[stripe_event insert, statements]` | `ON CONFLICT (id) DO NOTHING` (`:188`) | atomic |
| announce and advance series | after commit | see P-M1-8 |

**Problems:** the unresolved-workspace loss (P-M1-7), the non-atomic dedupe (M1 section 4), and the retry-after-commit gap (P-M1-8). One more:

**P-M2-1 (medium) The external side effect runs before the commit and cannot be rolled back.** `cancelSubscription` is called inside `plan` (`billing-webhook.ts:90`), before the batch (`:187`). If the batch then fails, Stripe retries: the cancel runs again (a 404 is accepted, `stripe.ts:52`), which is fine. But if the retry sees a different `repeated` answer (the other workspace deleted its account in between), the first call already cancelled a subscription that would now have been allowed a trial. **Suspected** as rare; it is a consequence of doing the cancel inside the planner.

**Proposal:** split `plan` into a pure `decide(event, facts) -> { writes, effects }` and a runner that commits first and runs the effects (cancel, announce) after, recording them as outbox rows (or running them idempotently from the committed row).

---

## M3. Checkout and portal hand-off (server start plus web return)

**State:** nothing is stored for "a Checkout is open". The server holds no session id. The web holds a busy flag in `useAction` (`apps/web/src/form.ts:41-70`) and the return URL's `checkout=success|cancelled` parameter, which nothing reads.

| From | Event | To | Writer |
|---|---|---|---|
| idle | click Start | starting (`pending`) | `Billing.tsx:45-49` |
| starting | server returns URL | at Stripe (`window.location.href`), button stays busy (`form.ts:65`) | same |
| starting | server error | idle plus error text | `form.ts:59-63` |
| at Stripe | browser Back (bfcache) | idle (`onPageRestored`, `form.ts:46`) | `form.ts` |
| at Stripe | pays, returns | **returned, webhook pending** | not modelled |

The bfcache case is handled. The "returned, webhook pending" state is missing and is the cause of P-M1-2. Proposal: on return with `checkout=success`, show "Finishing setup" and poll (or wait for the `billing` live event) instead of the trial step, and have `startCheckout` refuse while a session created in the last N minutes is unconfirmed (store `checkout_started_at` on the row, or find an open session through Stripe).

---

## M4. Channel connection (`channel.status`)

### 1. Purpose and where state lives

Whether PostJr can post as a connected account. D1 `channel` (`migrations/0002_core.sql:23-41`, rebuilt in `0011`, `0032:17-38`): `status CHECK IN ('active','needs_reconnect','disconnected')`, plus `credentials_ct`, `access_expires_at`, `last_checked_at`, `last_error`, `credential_version` (0018), `lock_token/lock_until`, `meta_user_id` (0033). `UNIQUE (workspace_id, network, external_id)` (`0032:37`).

The same row is read as "counts toward the plan" when `status != 'disconnected'` (`billing.ts:42`).

### 2. Writers of `status` (all of them)

| To | Writer | File:line |
|---|---|---|
| active (new row) | `upsertChannel` insert | `channels.ts:195-198` |
| active (reconnect, same row) | `upsertChannel` conflict | `channels.ts:199-201` |
| active | `checkChannel` healthy | `channels.ts:219-223` |
| active | `saveCredentials` after a refresh | `channels.ts:124-128` |
| needs_reconnect | `checkChannel` unhealthy | `channels.ts:226` |
| needs_reconnect | `freshCredentials` on `Unauthorized` | `channels.ts:261` |
| needs_reconnect | publisher, publish `Unauthorized` | `publisher/consume.ts:268` |
| needs_reconnect | publisher, delete `Unauthorized` | `publisher/consume.ts:620` |
| needs_reconnect | Meta deauthorize | `meta-callbacks.ts:89` |
| disconnected | `disconnectStatements` (API, MCP tool, Meta delete) | `channels.ts:312`, called from `channels.ts:323` and `meta-callbacks.ts:106` |

`markChannel` accepts any `Channel["status"]`, including `disconnected` (`channels.ts:152`), though no caller passes it. The type allows a transition the code never means.

### 3. Transitions

| From | Event | To | Guard | Side effects |
|---|---|---|---|---|
| (none) | connect succeeds | active | plan allows and a place is free, in the same statement (`channels.ts:198`: `WHERE (count) < limit`) | none |
| active / needs_reconnect | reconnect with the same account | active, `last_error=NULL`, version+1 | `wrongAccount` check first (`connect.ts:85-100`) | none |
| disconnected | connect the same external account | active (same id, revived) | plan and room (`channels.ts:190`) | old cancelled publications stay cancelled |
| active | health check says not ok | needs_reconnect | `status != 'disconnected' AND credential_version = read` (`channels.ts:154-155`) | none |
| active | refresh gets `Unauthorized` | needs_reconnect | same | none |
| active | publisher gets `Unauthorized` | needs_reconnect | same | the publication fails `unauthorized` |
| needs_reconnect | manual "check" says ok | active | version match | none |
| needs_reconnect | refresh succeeded (publisher or check) | active | lease and version match (`channels.ts:126`) | none |
| active/needs_reconnect | Meta deauthorize | needs_reconnect, credentials replaced by `{}` | `status != 'disconnected'` (`meta-callbacks.ts:90`) | none |
| any non-disconnected | disconnect | disconnected, `credentials_ct = x''`, version+1 | none | cancels `scheduled` publications, removes group membership, fails media-processing publications (`channels.ts:313-319`) |
| any | Meta data deletion | disconnected and profile erased (`FORGET_PROFILE`, `channels.ts:305`) | none | same, plus a `data_deletion_request` row |

Nothing moves a channel out of `needs_reconnect` on its own. The daily maintenance only checks `status = 'active'` channels (`publisher/cron.ts:97,106`).

### 4. Concurrency

The credential writes are well fenced: `lock_token`, `status != 'disconnected'` and `credential_version = ?` in one statement (`channels.ts:125-127`, `154-155`, `221-222`). Reconnect, disconnect and deauthorize all bump the version, so a verdict or refresh that started earlier is dropped.

Blind writes:
- `upsertChannel` conflict branch (`channels.ts:199-201`) has no lease and no version check. It is meant to win, so it is a deliberate blind write. It also resets `status='active'` for a row the publisher may be failing at that moment.
- `disconnectStatements` (`channels.ts:312-318`) is unguarded and unfenced against the publisher (see P-M4-3).
- `meta-callbacks.ts:89` has no version check. It only needs `status != 'disconnected'`.

### 5. Problems

**P-M4-1 (high) Any failed health check becomes `needs_reconnect`, and nothing brings it back.**
- **Fixed: Report provider outages apart from refused tokens; label needs_reconnect "Needs reconnecting".** Health answers are `healthy | auth | unreachable`; `channelStep` (`packages/domain/src/channel.ts`) is the one table, `applyChannelEvent` the one writer. E2E: `channel-health.spec.ts` (failed with `needs_reconnect` before the fix).
- Evidence: Bluesky `getSession` with any non-OK status returns `unhealthy` (`packages/providers/src/bluesky.ts:489`), including 5xx and 429. Mastodon (`mastodon.ts:352-353`), Threads (`threads.ts:265-266`) and Instagram (`instagram.ts:374-375`) turn every error, including network failures, into `unhealthy`. Only X, TikTok and LinkedIn pass `RateLimited` as healthy (`x.ts:531`, `tiktok.ts:587`, `linkedin.ts:430`). `checkChannel` writes `needs_reconnect` for every unhealthy result (`channels.ts:225-227`). The publisher then refuses non-active channels (`publisher/consume.ts:485`) and the daily run skips them (`publisher/cron.ts:97,106`).
- Scenario: a Mastodon server is down for ten minutes at the moment the daily health message runs. The channel flips to `needs_reconnect`. Every post scheduled to it fails with `channel_needs_reconnect` until the owner notices.
- E2E: make the fake provider answer 503 on the health route for one run; assert the channel stays `active` and a later run succeeds. Today it goes `needs_reconnect` and stays there.
- Fix shape: the adapter returns `healthy | unhealthy(auth) | unknown(transient)`; only `unhealthy(auth)` writes `needs_reconnect`.

**P-M4-2 (medium) `needs_reconnect` has no automatic exit and no scheduled re-check.** Same cause as P-M4-1; separate fix. **Partly fixed:** a transient failure now never enters `needs_reconnect`, so the daily run keeps checking it. A channel already in `needs_reconnect` still has no automatic exit (open). A channel flagged because the owner's token expired and later renewed by the provider stays flagged. Only the manual check (`http.ts:263-275`) or a reconnect clears it.

**P-M4-3 (medium) Disconnect leaves work in flight and a state with no exit.**
- Evidence: `disconnectStatements` cancels only `state = 'scheduled'` publications and media-processing ones (`channels.ts:313-319`). `claimed`, `publishing` and `unconfirmed` rows are untouched. The reconcile query joins `c.status = 'active'` (`publisher/cron.ts:111-113`), so an `unconfirmed` publication on a disconnected or `needs_reconnect` channel is never reconciled. The only exit is the manual resolve (`http.ts:433-461`).
- Scenario: a post is `unconfirmed` (network gave an ambiguous answer), the owner disconnects the account. The copy stays `unconfirmed` forever; if it did go out, it is public and unknown.
- E2E: put a publication in `unconfirmed`, disconnect, run maintenance, assert it leaves `unconfirmed` or is shown as needing manual review.
- Cross-reference: publication state machine (other area).

**P-M4-4 (medium) The web calls `needs_reconnect` "Disconnected", but `disconnected` is a different state.** **Fixed: Report provider outages apart from refused tokens; label needs_reconnect "Needs reconnecting".** `accounts.spec.ts` now expects the new label. `apps/web/src/pages/Accounts.tsx:150-152` renders `<Badge>Disconnected</Badge>` when `broken()` (`status === "needs_reconnect"`, `:66`). Real disconnected channels are never sent to the web (`channels.ts:92` filters them). Two states share one word, so the words cannot be told apart in tests or in support.

**P-M4-5 (medium) The MCP tool list includes `disconnect_channel` (`mcp.ts:158`), but the consent text does not say agents can disconnect accounts** (`apps/web/src/pages/AgentConsent.tsx:46`: read, draft, schedule, publish, delete posts). Disconnect erases credentials and needs a browser to undo. API keys and OAuth callers can also start Checkout and open the portal (`http.ts:477-483` are not `sessionOnly`, compare `:116`). Whether that is intended is **suspected**.

**P-M4-6 (low) Two connects of one new account at once.** Both read no `existing` (`channels.ts:184-188`) and insert with different ids. `ON CONFLICT (id)` (`:199`) does not cover `UNIQUE (workspace_id, network, external_id)` (`0032:37`), so the second insert raises a constraint error, which is a defect (500), not a clean answer.

**P-M4-7 (low) Stale fields.** `disconnectStatements` leaves `last_error` and `access_expires_at` (`channels.ts:312`). `reconnectBy` is derived from `access_expires_at` (`:87`) and has meaning only for non-disconnected rows.

**P-M4-8 (low) No D1 invariant links `status = 'disconnected'` to `credentials_ct = x''`**, or `needs_reconnect` after deauthorize to `{}` sealed credentials. Both are enforced only by code order.

**P-M4-9 (low) The channel CHECK still permits Reddit after its adapter was removed.** **Not real**: no Reddit channel exists in production as of 2026-11-24; migration 0049 still allows the value.

### 6. Proposal

`packages/domain`: `ChannelState = Active | NeedsReconnect{reason} | Disconnected`, plus one `channelStep(state, event)` for the events {Connected, HealthOk, HealthAuthFailed, HealthTransient, RefreshOk, RefreshUnauthorized, PublishUnauthorized, Deauthorized, Disconnected, Forgotten}. `HealthTransient` is a no-op (fixes P-M4-1). The five `needs_reconnect` writers and three `active` writers become one `applyChannelEvent(id, event, readVersion)` in `channels.ts`. Disconnect also cancels `claimed`/`unconfirmed` or moves them to a visible manual-review state.

---

## M5. Credentials refresh and channel lease

**State:** `channel.lock_token`, `lock_until` (a D1 row lock, `publisher/lease.ts:24-26`), `credentials_ct`, `access_expires_at`, `credential_version`.

States: `fresh` (not within 10 minutes of expiry, `channels.ts:233,250`), `due`, `refreshing` (needs the lease), `saved`, `lost`.

| From | Event | To | Guard | Writer |
|---|---|---|---|---|
| due | refresh succeeds | saved (version+1) | lease held, not disconnected, version matches (`channels.ts:125-127`) | `saveCredentials` |
| due | refresh succeeds but version moved (reconnect) | reconnect's credentials used | status active (`:135-138`) | same |
| due | refresh succeeds but disconnected | `Unauthorized` | `:133` | same |
| due | refresh succeeds, nothing matches | **die** "Lost the lease" (`:141`) | none | same |
| due | `Unauthorized` | needs_reconnect | version (`:261`) | `freshCredentials` |
| due | other failure | unchanged | none | `freshCredentials` (`:263`) |

**Problems:**

**P-M5-1 (medium) A single-use refresh token can be consumed and then lost.** `Effect.die` at `channels.ts:141` runs after the provider has already rotated the token. If the lease expired during a slow refresh, the new tokens are dropped and the old refresh token is dead. The channel stays `active` with unusable credentials until the next call fails with `Unauthorized`. **Suspected** (needs a refresh slower than `CHANNEL_LEASE_MS`). E2E: fake provider that delays a refresh past `FAKE_CHANNEL_LEASE_MS` (`publisher/lease.ts:10`).

**P-M5-2 (low) `credential_version` has two meanings.** It is bumped for "credentials changed" and for "a status or profile write happened" (`channels.ts:155,221`). A healthy check therefore invalidates any verdict a non-lease writer read earlier. Within the lease the writers are serialized, so today this is only a hidden link: anyone adding a lease-free reader must remember it.

**P-M5-3 (low) The lease is taken on any channel id, even a disconnected one** (`lease.ts:24-26` has no status check). Harmless, but it writes a lock onto a row that should be inert.

---

## M6. Connect attempt (OAuth state, reconnect)

**State:** D1 `oauth_state(state PK, workspace_id, network, instance_domain, channel_id, verifier_ct, expires_at)` (`0002:43-50`, `0012:3`). TTL 10 minutes (`oauth.ts:6`).

**Writers:** `saveState` insert (`oauth.ts:29-32`); `takeState` delete (`:43-44`); daily cleanup `DELETE ... expires_at < now` (`publisher/cron.ts:91`); account deletion (`accounts.ts:63`).

| From | Event | To | Guard | Writer |
|---|---|---|---|---|
| (none) | `startOAuthFor` / `startMastodonAt` | saved | plan and room if a new account (`connect.ts:29,71`); meta networks need `metaLive` (`:67`) | `connect.ts:56,75` |
| saved | callback with the state, same workspace and network | taken (row deleted, atomic `DELETE ... RETURNING`) | `expires_at >= now` else treated as expired (`oauth.ts:47`) | `oauth.ts:40-50` |
| taken | denied, no code | error outcome | `connect.ts:123` | `finishConnect` |
| taken | exchange fails | error outcome, state gone | `:128` | same |
| taken | wrong account on reconnect | error outcome, nothing written | `wrongAccount` (`:85-100`) | same |
| taken | plan lapsed or room gone | error outcome | `upsertChannel` count in the statement (`channels.ts:198`) | same |
| taken | success | connected or reconnected | none | same |

`takeState` is a proper compare-and-delete. Replays and two tabs cannot both use one state.

**Problems:**

**P-M6-1 (medium) The attempt is consumed before the work is done.** A transient failure of the token exchange destroys the state (`oauth.ts:43` runs before `connect.ts:126`), so the owner must start again and cannot retry the callback. The user sees "refused the connection". Acceptable for security, but nothing tells the user it can be retried by restarting. Low impact; kept here because it is a half-finished attempt with no record.

**P-M6-2 (low) A Mastodon app registration is a blind upsert** (`connect.ts:39-44`) when `redirect_uri` changed. Two starts at once overwrite each other's `client_secret_ct`, and a callback reads the row at callback time (`:155`), not at start. **Suspected**; only reachable after an `APP_URL` change.

**P-M6-3 (low) Abandoned attempts accumulate until the daily cleanup** (`publisher/cron.ts:91`) and are not capped per workspace. The 60 writes per minute limit (`limits.ts` through `http.ts:80`) bounds it.

**P-M6-4 (low) The result reaches the web as URL parameters** (`http.ts:186`, `Accounts.tsx:498,531`). A reload shows the message again, and `connected=<id>` of a channel that is gone shows nothing. No state change, but the page's state lives in the URL.

Bluesky and the test network connect directly with no stored state (`http.ts:193-225`), so they skip the state machine but still get the same plan and room check inside `upsertChannel`.

---

## M7. Meta deauthorize and data deletion callbacks

Four routes (`meta-callbacks.ts:21-26`) for Threads and Instagram, each with its own app secret.

| Event | Guard | To | Writer |
|---|---|---|---|
| deauthorize | signature valid (`:46-61`), `algorithm = HMAC-SHA256` (`:70`) | every matching channel: needs_reconnect, credentials `{}` | `:84-98` |
| delete | same | every matching channel: disconnected and profile erased, plus one `data_deletion_request` row | `:101-112` |
| either, no match | same | answers 200 anyway so Meta gets a code | `:110-111` |
| status page | none | reads `data_deletion_request` | `:134-138` |

The delete batch is atomic with the request record, so a code always names finished work.

**P-M7-1 (medium, suspected) Instagram channels are matched by `meta_user_id`, which is nullable and was added in 0033 without a backfill** (`0033:6-7`, `meta-callbacks.ts:36`). A channel connected before 0033 and not reconnected since is never matched. The callback then answers 200 and a confirmation code for data it did not delete. Likely moot while the Meta networks are gated by `META_APPS_LIVE` (`channels.ts:15`).

**P-M7-2 (medium, suspected) "Forget" erases the channel row's profile only** (`channels.ts:305`). Publication snapshots and attempt rows may still carry the handle or ids. Not confirmed here; it belongs to the publication area's data inventory.

**P-M7-3 (low)** A replayed signed request repeats the same action (no expiry in the signature, `:42-44`). Idempotent, noted by the author.

**P-M7-4 (low)** The two Meta actions are blind writes with no version fence beyond the version bump (`:89-90`); the fence works through the bump, so this is a hidden link, not a bug.

---

## M8. Identity: sign-up, sign-in, verification, linking, password reset, passkeys, sessions

### 1. Where state lives

Better Auth tables (`0001_auth.sql`, `0004_passkey.sql`): `user(emailVerified 0/1)`, `account(providerId credential|github|google)`, `session`, `verification`, `passkey`, `rateLimit` (storage `database`, `auth.ts:195`). PostJr tables: `workspace`, `workspace_member(role CHECK 'owner')` (`0002:1-12`). The web holds a mode signal (see M14).

### 2. The implicit state

An identity is the product of: `emailVerified` x {has password, GitHub, Google} x passkeys x live sessions x `mailEnabled()` x workspace row. Rules held in code, not in data:

- At most one of GitHub or Google (`auth.ts:269-280`, only on account create).
- Linking requires a verified email, a signed-in click on the link, and mail on (`auth.ts:139-153,187-191`).
- Passkey registration and delete-user need a sign-in under 10 minutes old (`auth.ts:60-71,155-165`).
- A user with no `workspace_member` row can sign in but cannot call the API (`caller.ts:72-75`).

### 3. Transitions (main ones)

| From | Event | To | Guard | Side effects |
|---|---|---|---|---|
| (none) | sign-up | user (unverified) plus workspace plus owner row | password-key shape (`:169-176`), captcha if both keys set (`:32-40`), rate limit (`:199`) | verification mail if mail on (`:232`) |
| unverified | verify link clicked by the signed-in owner of that address | verified | `session.user.email === token email` else redirect `SIGN_IN_TO_VERIFY` (`:144-153`) | none |
| any | password reset on a verified account | password replaced, sessions revoked, OAuth grants removed | `revokeSessionsOnPasswordReset` (`:223`), `revokeOAuthCredentials` (`:226`) | mail |
| any | password reset on an **unverified** account | takeover: passkeys, sessions, OAuth grants removed, API keys revoked, marked verified | `adoptAccount` (`accounts.ts:112-124`) | mail |
| any | change password | OAuth grants removed | after-hook (`:179-183`) | none |
| any | revoke sessions | OAuth grants removed | before-hook (`:95-99`) | none |
| any | social sign-in with same email | linked only if the password account is verified | Better Auth trusted providers (`:191`) | none |
| any | second social provider | refused | `account.create.before` (`:269-280`) | none |
| any | delete user | see M9 | password key or recent sign-in | see M9 |

### 4. Concurrency

- Rate limits are stored in D1 and counted by Better Auth.
- Reset-then-sign-in in one browser flow: the reset token is single-use (see P-M14-1).
- `adoptAccount` is one D1 batch (`accounts.ts:113-124`), but the password write happens before it in Better Auth's own statement.

### 5. Problems

**P-M8-1 (high) A user can exist without a workspace, permanently.**
- **Fixed: Create a workspace on first use so a failed sign-up write cannot lock a user out.** `ensureWorkspace` is one idempotent batch, run by the sign-up hook and by `bySession` when a signed-in user has no membership. E2E: `workspace-bootstrap.spec.ts` (failed with 401 before the fix).
- Evidence: `databaseHooks.user.create.after` inserts the workspace and the owner row in a separate batch after Better Auth has inserted the user (`auth.ts:282-291`). If that batch fails (D1 error, isolate evicted), the user row stays. Every API call then resolves to no caller: `bySession` returns null without a member (`caller.ts:72-75`), so the answer is 401 "Sign in or send an API key." (`http.ts:88`). Sign-in itself succeeds, so the user is signed in and locked out. Nothing creates the workspace later.
- Scenario: first sign-up request, D1 times out on the second statement.
- E2E: make the workspace insert fail once (a fake-network hook or a failing trigger), sign up, then assert `GET /v1/account/me` works after the next sign-in. Today it does not.
- Fix: create the workspace lazily in `bySession` (`INSERT ... SELECT ... WHERE NOT EXISTS`) or in the same batch as the user.

**P-M8-2 (medium) Takeover on reset is not atomic with the password change.** `onPasswordReset` runs after the new password is stored (`auth.ts:224-228`; the comment at `accounts.ts:105-111` says "The password is already replaced"). If `adoptAccount` throws, the squatter's passkeys, API keys and OAuth grants survive and the account stays unverified. **Suspected** for the failure path; the ordering is verified. E2E: sign up as the squatter, add a passkey and a key, reset with a failing D1 write; assert both are revoked or the password did not change.

**P-M8-3 (medium) Without mail (`mailEnabled() = false`) the account has no recovery and no verification.** `mailOptions` returns `{}` (`auth.ts:236`): no reset, no verification, so no social linking (`:187-191`). A lost password cannot be recovered. This is a design limit; the web gates the verify button on `health().mail` (`Settings.tsx:345`). The state "mail off" is an env switch with product-wide effects but no one place that says so.

**P-M8-4 (low) "One workspace per user, owner only" is not enforced.** `workspace_member` has `PRIMARY KEY (workspace_id, user_id)` and no `UNIQUE (user_id)` (`0002:7-12`). Three queries pick a workspace differently: `bySession` has no `ORDER BY` (`caller.ts:72`), the consent reference id filters `role='owner'` (`mcp-auth-options.ts:46`), the consent page does too (`mcp-consent.ts:17`), and API keys resolve the owner of the key's workspace (`caller.ts:51-53`). They agree only while there is one row.

**P-M8-5 (low) `credentialLive` for a session checks only that the row exists** (`caller.ts:39`), not `expiresAt`. A write started on an expired but undeleted session passes. The request was authenticated moments before, so this is narrow.

**P-M8-6 (low) The unlink case has no machine.** The web offers "Link Google" and "Add passkey" but the rule "at most one social provider" lives in a hook (`auth.ts:269-280`). Deleting the only sign-in method is not checked here (**suspected**, Better Auth may refuse it).

### 6. Proposal

Keep Better Auth as the owner of its tables. Add one `identityOf(user)` in `packages/domain` returning a closed type: `Unverified | Verified`, with `methods: {password, github|google, passkeys}`, and use it for the web (Settings rows) and the server rules (link, reset takeover, delete-user). Make the workspace bootstrap idempotent and run it from both the hook and `bySession`.

---

## M9. Account deletion

`deleteAccount` (`accounts.ts:25-73`), called from Better Auth `beforeDelete` (`auth.ts:252-264`).

| Step | Guard | Failure answer |
|---|---|---|
| 1 password key or a fresh sign-in | `auth.ts:155-163` | 403 `SIGN_IN_AGAIN` |
| 2 pending network deletions | `publication.deletion = 'pending'` (`accounts.ts:35-37`) | 409 `DELETIONS_PENDING` (`auth.ts:261`) |
| 3 cancel live Stripe subscriptions (rows with an id and `status != 'canceled'`) | `billingOn()` (`:40-47`) | 502 `BILLING_NOT_CANCELED` (`auth.ts:260`) |
| 4 one atomic D1 batch of 18 deletes (`:50-69`) | foreign keys | defect |
| 5 R2 files | failure is logged and swallowed (`:70-72`) | none |

States: requested, blocked, stripe-cancelled, rows-deleted, files-deleted. Only the middle two have no stored mark: after step 3 and before step 4 the row still says `active` until Stripe's `deleted` webhook arrives.

**Problems:**

**P-M9-1 (high)** Orphan Stripe subscription. See P-M1-1. Steps 2 and 3 read, then step 4 writes; the deletion has no way to cancel a subscription that Stripe created for a Checkout still open or not yet reported.

**P-M9-2 (medium) The table list in the batch is a hidden link.** Foreign keys are on in D1. `deleteAccount` lists every table that references `workspace`, `post`, `publication`, `channel` or `media_asset` without cascade (`accounts.ts:51-67`). A new table with such a reference (new feature) makes the batch fail after Stripe was already cancelled, and the user can never delete. The existing spec (`e2e/specs/account-deletion.spec.ts`) covers today's tables only. **Suspected** for future tables; no missing table was found today (checked `0002`, `0003`, `0006`, `0013`, `0022`, `0023`, `0024`, `0028`, `0029`, `0030`).

**P-M9-3 (low) The pending-deletion check (`:35-37`) is not in the batch.** A deletion requested between the check and the batch is lost along with its publication row.

**P-M9-4 (low) The Stripe customer and its card stay.** Only subscriptions are cancelled (`stripe.ts:43`). PII retention; **suspected** product decision.

**P-M9-5 (low) After a failed batch the Stripe side is already cancelled** while the local row says active until the webhook lands. A retry is safe (404 accepted, `stripe.ts:52`), but the plan the user sees is wrong for a short time.

**Proposal:** make step 3 and step 4 one flow with an explicit `deleting` mark (a column on `workspace` or `user`) set first, so a Checkout completing for a `deleting` workspace cancels the subscription (fixes P-M1-1). Generate the table list from one array shared with a test that reads `sqlite_master` foreign keys (fixes P-M9-2).

---

## M10. API key

D1 `api_key(id, workspace_id, name, prefix, hash UNIQUE, created_at, last_used_at, revoked_at)` (`0002:133-142`). States: active (`revoked_at IS NULL`), revoked. Closed; the representation is a timestamp, which is clear enough.

| From | Event | To | Guard | Writer |
|---|---|---|---|---|
| (none) | create | active | session caller only (`http.ts:116,145`), credential still live and count under the limit **in the same statement** (`http.ts:157-158`) | `http.ts:156` |
| active | revoke | revoked | `WHERE revoked_at IS NULL` (`http.ts:177`) | `http.ts:177` |
| active | password-reset takeover | revoked | `revoked_at IS NULL` (`accounts.ts:120`) | `accounts.ts:119-122` |
| active | account deletion | row deleted | none | `accounts.ts:64` |
| active | used | `last_used_at` updated at most once per minute | none (benign blind write) | `caller.ts:60-62` |

Create and revoke are compare-and-set. Good. A key resolves its caller through the workspace's `owner` member row (`caller.ts:51-53`), so a key silently dies if that row is missing (see P-M8-1).

**P-M10-1 (medium) No expiry or rotation, and a key is valid after the plan lapses by design.** Not a bug; recorded because the key is the only credential that survives the 10-minute and session-age rules. **suspected** as a product gap.

**P-M10-2 (low)** An API key can call the connect, disconnect, checkout and portal routes (see P-M4-5), while key management is session-only (`http.ts:116`). The rule "keys cannot do account-level actions" is applied in one place only.

**P-M10-3 (low)** `last_used_at` is read-then-written (`caller.ts:60-61`) with no CAS; two requests can both write. Benign.

---

## M11. MCP OAuth client, consent and tokens

Better Auth OAuth provider tables (`0020`): `oauthClient`, `oauthConsent(referenceId = workspace)`, `oauthAccessToken` (1 h), `oauthRefreshToken` (30 days), `oauthClientAssertion`. Config: `mcp-auth-options.ts:17-53`.

| From | Event | To | Guard | Writer |
|---|---|---|---|---|
| (none) | `/oauth2/register` | client registered | 32 KiB body, 1-128 redirect URIs that are exact HTTPS or loopback, 10 per hour per IP, trigger caps the table at 1,000 (`auth.ts:101-125`, `0020:46-50`) | Better Auth |
| registered, unused > 1 day | next registration call | deleted | no consent, no tokens (`auth.ts:118-121`) | `auth.ts:118` |
| registered | user approves on `/agent-consent` | consented (row per client, user, workspace) | signed query check (`mcp-consent.ts:10-12`), owner workspace lookup (`mcp-auth-options.ts:46`) | Better Auth |
| consented | code exchange / refresh | token live | `oauth_access_consent` and `oauth_refresh_consent` triggers abort when the consent row is gone (`0020:60-69`) | Better Auth |
| consented | delete consent (Settings), password change, session revoke, takeover, account delete | revoked: trigger deletes tokens (`0020:53-57`), plus the explicit deletes (`accounts.ts:76-81,115-117`) | none | `ConnectedAgents.tsx:29`, `auth.ts:98,182`, `accounts.ts` |
| token live | used on `/mcp` | caller resolved | not revoked, not expired, client not disabled, `confirmation IS NULL`, resource and scope match, consent row exists (`caller.ts:78-94`) | none |

This one is well modelled: the revoke is atomic through triggers, which is exactly what the other machines lack.

**P-M11-1 (medium) The consent text and the capability disagree** (`AgentConsent.tsx:46` against `mcp.ts:158`, see P-M4-5). The consent is the only gate.

**P-M11-2 (medium, suspected) Registration cleanup compares `"createdAt" < ?1` with an ISO string against a `date` column** (`auth.ts:118-121`), while the capacity check counts every row (`:122-124`). If the stored format does not compare as text with `toISOString()`, unused clients never expire and the 1,000 cap is reached for good. Not checked against a live D1. E2E: insert a client with an old `createdAt` through the API's own storage, call register, assert it was removed.

**P-M11-3 (low)** `refreshTokenReuseInterval: 0` (`mcp-auth-options.ts:29`): a refresh whose response is lost leaves the client holding a rotated-away token. **Suspected**; depends on Better Auth's reuse handling.

**P-M11-4 (low)** The workspace is looked up in two places (consent page, `mcp-consent.ts:17`, and consent reference id, `mcp-auth-options.ts:46`). They must agree; nothing says so (see P-M8-4).

---

## M12. Abuse limits

No stored machine. Each limit derives a verdict from rows or counters:

| Limit | Source | Where | Race |
|---|---|---|---|
| requests and writes per minute | Workers rate-limit bindings per workspace, approximate and per location (`http.ts:70-81`) | `spendRequest` | approximate by design |
| posts per day | `COUNT(*) FROM post` in 24 h, cap depends on `isEntitled` (`post-limits.ts:18-46`) | `requirePostRoom` | read then insert (`posts.ts:421` then `:436`): **not CAS** |
| per-account and X posts | scheduled publications in the 24 h around the time (`post-limits.ts:62-110`) | `scheduleLimits` | read then write, noted in its comment (`:60`) |
| waiting posts | `COUNT(*) ... state = 'scheduled'` (`:102`) | same | same |
| uploads per day | `COUNT/SUM FROM media_asset` (`media-upload.ts:86-112`) | `requireUploadRoom` | read then write |
| AI descriptions in trial | `COUNT(*) FROM media_asset WHERE described_at` within 24 hours (`describe.ts` `requireDescriptionRoom`) | `describeAsset` | read then write; simultaneous requests can pass together |
| API keys | in the insert statement (`http.ts:158`) | `createKey` | **CAS** |
| support requests | in the insert statement (`support.ts:47-52`) | `sendSupportRequest` | **CAS** |
| accounts per plan | in the insert statement (`channels.ts:198`) | `upsertChannel` | **CAS** |
| sign-up, mail, delete-user, register | Better Auth `rateLimit` table (`auth.ts:193-203`) | Better Auth | handled by Better Auth |

`trialing` also turns on, in the same read-time way: the distinct-accounts limit (`requireTrialRoom`), 20 copies per UTC day (`scheduleLimits`), no X reads (`sweepMetrics`, `refreshMetrics`, `checkChannel`) and 20 AI descriptions in 24 hours, counted by `media_asset.described_at` (`requireDescriptionRoom`). All of them read `trialOf`, so one status change moves them together; `docs/billing.md` lists them.

Which cap applies flips on entitlement (`post-limits.ts:21`, `media-upload.ts:89`), and the X cap flips on `onTrial` (`post-limits.ts:91`). So billing state changes the abuse limits with no event, only at read time. That is a hidden link: the two machines must change together.

**P-M12-1 (medium) The post, upload and schedule caps are check-then-act.** Parallel requests at the cap all pass. The overshoot is bounded by the 60 writes per minute limit and by the 24-hour window, so the harm is small. E2E: send N parallel creates at `postsPerDay - 1` (set with `FAKE_LIMITS`, `limits.ts:10`) and count.

**P-M12-2 (low)** The per-minute limits use bindings that are approximate and per location (`http.ts:70`); a limit of N can pass more than N. Documented.

**P-M12-3 (low)** Which limit applies depends on `isEntitled`, so a lapsed grace changes caps with no event (hidden link to M1).

**P-M12-4 (low)** `limits.ts:10` reads overrides only when `FAKE_PROVIDER_URL` is set; the guard lives in the deploy stack, not the module (documented in the comment).

**P-M12-5 (low) Trial AI description quota is a check before the model call, not a reservation.** Two simultaneous requests can both pass the count and make a few extra calls. **By design**: the comment in `describe.ts` accepts this small overshoot.

---

## M13. Support request

D1 `support_request(..., emailed_at)` (`0039:3-14`). States: stored (`emailed_at IS NULL`), emailed (`emailed_at` set).

| From | Event | To | Guard |
|---|---|---|---|
| (none) | send | stored | per-user hourly count inside the insert (`support.ts:47-52`), else 429 |
| stored | mail accepted | emailed | `UPDATE ... emailed_at` (`:70`), blind but idempotent |
| stored | mail off or failed | stored, logged only (`:62-73`) | none |

**P-M13-1 (low)** A request that was stored and not mailed is never retried, and nothing reads the table. A mail outage loses every report in practice. The retry belongs in the maintenance run (send rows with `emailed_at IS NULL`, oldest first).

**P-M13-2 (low)** The row is deleted with the account (`accounts.ts:58`) before an unmailed request is read by anyone.

---

## M14. Web machines in this area

### M14a. Sign-in form (`apps/web/src/pages/SignIn.tsx`)

State: `mode` in {sign-in, sign-up, forgot, reset} (`:27,58`), plus independent signals `busy`, `via`, `leaving`, `error`, `notice`, `captchaToken`. `reset` is chosen from the URL at load (`:57-58`). `switchTo` from `reset` reloads (`:71`).

Legal combinations are about 10; the signals allow many more (for example `leaving` set while `busy`, or `notice` set while `error` is). They are kept apart by disabling buttons (`:198-218`), not by a type. bfcache restore is handled by `useLeaving` (`form.ts:33-37`).

**P-M14-1 (medium) Reset succeeds, sign-in fails, mode stays `reset`.** `submit` calls `resetPassword` (`:101`), which consumes the token, then signs in (`:108-110`). If the sign-in answers an error (a 429, a captcha), `error` is set and `mode` stays `reset` (`:118`). The next submit calls `resetPassword` again with the used token and gets "This link has expired or was already used" (`:103`), although the password was changed. E2E: reset with the sign-in route rate limited (`FAKE_LIMITS`/Better Auth `/sign-in/email` window), then submit again; expect a sign-in, not an expiry message.

### M14b. Verify-email row (`Settings.tsx:103-132`)

State `idle | sending | sent`. **P-M14-2 (low)** `sent` has no exit: no resend, no timeout, until reload. The server's verification link works for the signed-in user only (`auth.ts:144-153`), and the text says "within the hour".

### M14c. Agent consent (`pages/AgentConsent.tsx`)

State: `details` (async memo: loading, null, ready), `busy`, `error`. After approve success nothing changes on screen (`:28-30`); the page relies on the redirect. **P-M14-3 (low)** if the redirect target cannot open (loopback client closed) the person sees a normal page and no result. Deny and Approve are both disabled while busy (`:50-51`), so a double click is safe.

### M14d. Billing gate and card (`components/Billing.tsx`)

Derived from `getBilling()` (`:112,134`): `needsPlan` when `enabled && !exempt && status === "none"` off `/settings` (`:114`); the past-due banner (`:118-122`); `managed()` (`:136`). `statusLine` covers all seven statuses (`:23-42`). Missing: "past due, grace over" (P-M1-3), "returned from Checkout, webhook pending" (P-M1-2). If the billing read fails, the gate steps aside (`:105-109`) and the server still refuses (documented).

### M14e. Accounts page (`pages/Accounts.tsx`)

Reads `status` from the channel list. `needs_reconnect` is drawn as "Disconnected" (P-M4-4). Connect results arrive as `?connected|reconnected|error` (P-M6-4). The Reconnect button is hidden for the fake network (`:77`) and for Bluesky opens a form (`:69-70`).

---

## Hidden links and special cases (the untangle view)

1. **Five writers set `needs_reconnect`, three set `active`** with different column sets (M4 section 2). One `applyChannelEvent` removes the duplication and gives the transient case (P-M4-1) one place to be fixed.
2. **Entitlement is read in about ten places** (`posts.ts:401,756,795`, `webhooks.ts:40,78`, `webhook-events.ts:59`, `series.ts:94`, `post-limits.ts:21`, `media-upload.ts:89`, `connect.ts:29,71`, `channels.ts:190`). They all go through `verdictOf`, which is good. What does not go through it is the web's own reading of `status` (`Billing.tsx:114,118,136`), which is where the "grace over" bug lives.
3. **"One workspace per user, owner only"** is assumed in four lookups and enforced in none (P-M8-4).
4. **`deleteAccount`'s table list** must match every foreign key (P-M9-2). Nothing links a new migration to it.
5. **`credential_version` means two things** (P-M5-2).
6. **The `if (!channelId) requireRoom(...)` special case** in `connect.ts:29,71` exists because reconnect and connect share a start function; reconnect then relies on `upsertChannel` to decide (`channels.ts:190`). A reconnect of a `disconnected` channel is treated as a new account there, and not at the start.
7. **`trial_used`, `trial_refused`, `card_hash`, `status = 'canceled'`** together encode a four-way "trial history" with no name (M1). A `TrialHistory = Never | Used | Refused` field would replace three columns' worth of conditions (`billing.ts:67-68,140`, `billing-webhook.ts:87,134`).
8. **The Stripe cancel inside the webhook planner** (P-M2-1) and **the announce after commit** (P-M1-8) exist because the handler mixes deciding, writing and acting.
9. **Environment switches change the machine**: billing off, exempt workspace, mail off, Meta off, captcha off (`billing.ts:30-35`, `auth.ts:236`, `channels.ts:15`, `auth.ts:32-40`). Each is a different machine; tests run one of them.

## Top problems, by severity

| # | Sev | Problem | Evidence | Exit/test |
|---|---|---|---|---|
| 1 | high | A Stripe subscription can bill with no row and nothing to cancel it (deleted workspace, deletion before the webhook) | `billing-webhook.ts:96,109,120-122,187-190`; `accounts.ts:41-47` | cancel on missing workspace; `deleting` mark |
| 2 | high | A second subscription can be started (return page offers Checkout; `incomplete` allows it), and its events are dropped but never cancelled | `billing.ts:128-141`; `Billing.tsx:114,136,153`; `billing-webhook.ts:136-137` | pending state on return; cancel extras |
| 3 | high | One transient health failure flips a channel to `needs_reconnect` for good | `bluesky.ts:489`, `mastodon.ts:352`, `threads.ts:265`, `instagram.ts:374`; `channels.ts:225`; `consume.ts:485`; `cron.ts:106` | three-valued health |
| 4 | high | A user created without a workspace is signed in and locked out for good | `auth.ts:282-291`; `caller.ts:72-75` | lazy or atomic workspace |
| 5 | medium | "Past due, grace over" is not a state; the web says the user can still schedule | `domain/billing.ts:52`; `billing.ts:62-71`; `Billing.tsx:38,118-122` | `lapsed` flag |
| 6 | medium | No reconciliation with Stripe; entitlement ignores trial and period dates | `domain/billing.ts:48-50`; `cron.ts:89-126` | daily reconcile |
| 7 | medium | `unconfirmed` publications on a disconnected or broken channel are never reconciled | `cron.ts:111-113`; `channels.ts:313-319` | include them or fail visibly |
| 8 | medium | Repeated-card branch is a blind overwrite, undone by a late event | `billing-webhook.ts:94-99,136` | guard with `event_created` |
| 9 | medium | Reset takeover is not atomic with the password change | `auth.ts:224-228`; `accounts.ts:105-124` | suspected |
| 10 | medium | Reset succeeds, sign-in fails, the form stays on a spent token | `SignIn.tsx:100-118` | move to sign-in mode |
| 11 | medium | `deleteAccount`'s table list can drift from the schema and block deletion after Stripe is cancelled | `accounts.ts:50-69` | schema test |
| 12 | medium | Consent text omits that agents can disconnect accounts; API keys and agents can start Checkout | `AgentConsent.tsx:46`; `mcp.ts:158`; `http.ts:477-483` | align text or restrict |
| 13 | medium | Post, upload and schedule caps are check-then-act | `posts.ts:421,436`; `media-upload.ts:86-111` | parallel e2e |
| 14 | medium | A refresh token can be consumed and lost on `die` | `channels.ts:141` | suspected |
| 15 | medium | `needs_reconnect` shown as "Disconnected" | `Accounts.tsx:150-152` | rename label |
| 16 | medium | Meta matching by nullable `meta_user_id`; forget leaves snapshots | `meta-callbacks.ts:36`; `channels.ts:305` | suspected |
| 17 | medium | Webhook cancel runs inside the planner before commit | `billing-webhook.ts:90` | suspected |
| 18 | low | `trial_refused` never cleared; wrong status text | `billing-webhook.ts:110,134`; `Billing.tsx:40` | e2e |
| 19 | low | Events with no workspace recorded as handled | `billing-webhook.ts:120,149,188` | e2e |
| 20 | low | Announce after commit lost on retry | `billing-webhook.ts:183,192-196` | |
| 21 | low | Constraint error on two connects of one account | `channels.ts:199`; `0032:37` | e2e |
| 22 | low | Unmailed support requests are never retried | `support.ts:62-73` | |
| 23 | low | `stripe_event` is never pruned | `cron.ts:89-126` | |
| 24 | low | `credential_version` double meaning; `workspace_member` uniqueness unenforced | `channels.ts:155,221`; `0002:7-12` | |
| 25 | low | Unused-client cleanup may never match (`createdAt` format) | `auth.ts:118-121` | suspected |

## Suggested order for fixes

1. Items 1, 2 and 4 are money or lock-out: fix first, each with one e2e on the fake Stripe or a failing D1 write.
2. Item 3 with a three-valued health result, then the single `applyChannelEvent`.
3. Items 5 and 6 together: one `Plan` type with a `lapsed` field and a reconcile step.
4. The rest in the order of the table.

## Decisions taken (batch A)

- An unreachable provider keeps the channel's status and records last_error; it does not stamp last_checked_at, so the daily run looks again. Only a refused token (401, or a Rejected answer) needs a reconnect.
- A subscription no row can hold (workspace gone or deleting, or the workspace already holds a live one) is cancelled at Stripe. Never double-charging wins over keeping the later subscription.
- An open Checkout is returned again rather than replaced; a paid one with no plan row yet refuses a second Checkout until its webhooks land. A cancelled row may start a new Checkout.
- Account deletion marks the workspace (deleting_since) before it cancels; a failed deletion clears the mark.
- The daily reconcile reads at most 50 stale rows a run (oldest first, 23-hour threshold); a Stripe 404 counts as canceled. A failed read skips that row and the run goes on.
- The subscription table is rebuilt (migration 0042) with CHECKs: (status = 'past_due') = (past_due_since IS NOT NULL) and 	rial_refused = 0 OR status = 'canceled'. Existing rows that broke them are repaired in the copy.
- Dropped: none.

## Review fixes (batch A follow-up)

Fixed: Settle a subscription's outcome from its write; make Checkout, deletion and reconcile race-safe

- Admission is decided by the write, not by reads before it. The subscription write reports whether it landed (D1 changes); a live subscription whose write did not land because the workspace is gone or deleting, or the row holds another live subscription, is cancelled at Stripe. The event is recorded as handled only after that settles; if the cancel fails the handler answers 5xx and Stripe retries. The preflight usable/liveElsewhere reads are gone. E2E: `billing-machine.spec.ts` "two subscriptions for one workspace arriving together" and "a workspace deleted while the webhook was mid-way" (the fake Stripe's `gateReads` stops the handler at its subscription read).
- Checkout creation sends a Stripe `Idempotency-Key` of workspace plus the Checkout it replaces, then stores the session with a compare-and-set on `checkout_session_id`; a click that loses the set returns the stored session. E2E: "two Checkout clicks at once open one session".
- `deleteAccount`: everything after the `deleting_since` mark is one failure boundary that clears it. A D1 read failure between the mark and the batch cannot be injected in the e2e suite, so this has no e2e test; the previous per-operation handlers are replaced by the single `Effect.onError`.
- Reconcile writes `event_created` cut to the whole second, Stripe's resolution for a webhook's `created`, so a cancellation made in the second of a reconcile still applies (`>=`). Limit: an older event from that same second also applies. E2E: "a cancellation made in the second of a reconcile still applies".
- Channel statuses: connect, refresh, deauthorize, disconnect and `unreachable` now take their status from `channelStep` (bound as a parameter, each write keeping its own guard on `credential_version` or `status`). No observable behaviour changed, so no failing e2e exists for this one; the existing channel-health, reconnect, accounts and meta-callbacks specs cover it.
