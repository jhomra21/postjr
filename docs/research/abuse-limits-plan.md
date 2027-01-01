# Abuse limits: what to build, and how

Written 2026-11-14 from `docs/research/abuse-limits.md`, checked against the code at `3ad3be6` and against primary docs. The owner's brief: build every limit that matters in production, and refuse with a clear message when one is hit. There is no log-only phase.

This is a plan. It changes no code.

## What the limits are for

PostJr has three things to protect, in this order:

1. **The database.** D1 stops at 10 GB. Today anyone who signs up, with no card, can create drafts as fast as the API answers. A draft can hold about 2 MB of text (D1's row limit), and `POST /v1/posts/bulk` takes 20 at once. One free account can fill the database in under an hour, and then PostJr is down for everyone.
2. **Money per post and per file.** Each X post costs about 1.5 cents (20 with a link). Six X accounts with no daily cap is an open bill. R2 storage is paid for every month, and uploads need no plan today (`storeUpload` never calls `requireEntitled`).
3. **Mail.** The default SMTP server is Gmail (`env.ts`, `SMTP_HOST`), which sends a few hundred messages a day. Sign-up mails any address someone types, so a script can use up the day's mail and stop password resets.

A runaway agent is the likely cause of the first two. It is a paying customer with a bug, so the refusals must tell an agent when to try again.

## What the research got right and wrong

Its file and line references are accurate. Four claims need correcting:

| Research says | What is true |
| --- | --- |
| Sign-up falls under Better Auth's 100 per 10 seconds default. | Better Auth 1.7.17 already holds `/sign-up*`, `/sign-in*`, `/change-password*` and `/change-email*` to 3 per 10 seconds, and `/request-password-reset` and `/send-verification-email` to 3 per 60 seconds (`better-auth/dist/api/rate-limiter/index.mjs`, `getDefaultSpecialRules`). That is still 1,080 sign-ups an hour from one address. |
| PostJr sends `Retry-After` on the review and support 429. | No route sets that header (a search of `apps/worker/src` finds none). Both put the wait in the message text only. Better Auth sends `X-Retry-After`, not `Retry-After`. |
| Unreferenced media is removed after a week. | The weekly sweep removes at most 100 files a run from each workspace (`media.ts`, `SWEEP_LIMIT`), so one workspace's large backlog drains at 100 a week. |
| Stripe Radar can give one trial per card without code. | Not confirmed. Radar has a `card_fingerprint` attribute, but I found no attribute that means "this card had a trial before", and custom rules need Radar for Fraud Teams. Treat it as code (item 9). |

External facts checked:

- **Rate limiting binding.** Alchemy 2.0.0-beta.85 has it: `Cloudflare.RateLimit(name, { namespaceId, simple: { limit, period } })` in `@alchemy.run/cloudflare/src/Workers/RateLimit.ts`, with `period` typed as `10 | 60`. `alchemy dev` runs it locally (`RuntimeBindings.ts`, `case "ratelimit"` returns `RateLimit.local`). Cloudflare's docs say the count is approximate, kept per Cloudflare location, and updated in the background, so requests can pass the limit; for a strict limit they point to a Durable Object. The key is any string; they advise a user or tenant id over an IP address.
- **Better Auth `customRules`.** A rule is matched by exact path (or a `*` pattern) and replaces the built-in rule. Storage is already D1 here.
- **Better Auth captcha plugin.** `captcha({ provider: "cloudflare-turnstile", secretKey, endpoints })` from `better-auth/plugins`; the browser sends the token in the `x-captcha-response` header. `siteVerifyURLOverride` lets a test point it at a fake. Cloudflare publishes test keys that always pass or always fail.
- **Stripe.** A card PaymentMethod carries `card.fingerprint`, the same for one card number across customers.

## Decisions

| # | Protection | Verdict | Why |
| --- | --- | --- | --- |
| 1 | Requests per minute per workspace | Keep, batch 1 | Stops a looping agent before it reaches D1. Costs nothing per request. |
| 2 | Posts per account per 24 hours | Keep, batch 1 | Bounds the X bill and keeps a person's account from being flagged. |
| 3 | Posts created per 24 hours, and posts waiting to go out | Keep, batch 1 | The only thing between a free account and a full database. |
| 4 | Uploads per 24 hours (files and bytes) | Keep, batch 1 | Bounds R2 and the Images binding. |
| 5 | Sign-up and mail rules per address | Keep, batch 1 | Three lines; bounds mail from one address. |
| 6 | `Retry-After` on every 429 | Keep, batch 1 | Agents and the CLI need the number, and today it is missing. |
| 7 | API keys per workspace | Keep, batch 2 | One condition in an existing insert. |
| 8 | Turnstile on sign-up | Keep, batch 2, owner decides | The per-address rule does not stop a script that changes address. Adds a widget to the sign-up form. |
| 9 | One trial per card | Keep, batch 2, owner decides | Repeat trials cost real X credits. Needs a Stripe read and a product choice. |
| 10 | Webhook test, feed preview, media from URL rate limits | Drop | Each is a POST, so item 1's write limit covers them. |
| 11 | Queue consumer concurrency | Drop | The per-account lease already keeps one account to one call. Alchemy exposes `maxConcurrency` if a network ever needs it. |
| 12 | Duplicate-text warning | Drop | No cost to PostJr, and item 2 bounds the volume. |
| 13 | Edge (WAF) rate rule per IP | Owner action, no code | Signed-out floods never reach item 1. One dashboard rule; see "Owner actions". |
| 14 | A per-request limit per API key, a 30-day quota | Drop | One plan and one workspace per key set: the workspace limit is the right unit. |
| 15 | Limits on groups, notes and other small rows | Drop | Bounded by item 1's write limit, and the rows are small. |

## Shared plumbing (do first)

### One place for the numbers

Add `ABUSE` beside `LIMITS` in `packages/domain/src/api.ts`, so the OpenAPI text and the MCP tool summaries can quote the numbers:

```ts
export const ABUSE = {
  requestsPerMinute: 600,
  writesPerMinute: 240,
  postsPerDay: 300,
  postsPerDayNoPlan: 25,
  postsWaiting: 3_000,
  uploadsPerDay: 500,
  uploadBytesPerDay: 5_000_000_000,
  uploadBytesPerDayNoPlan: 250_000_000,
  apiKeys: 25,
  signUpsPerHour: 5,
  mailsPerHour: 5,
} as const
```

Per-network daily caps go in `packages/domain/src/networks.ts` as a `postsPerDay` field on `NetworkRules`, set in `rulesFor` (item 2).

### Overrides for the e2e suite

The suite shares one owner workspace across parallel tests, so production numbers would fail it. Add one local-only setting, `FAKE_LIMITS`, a JSON object whose keys override `ABUSE` and the per-network caps (`{"writesPerMinute":3,"fake":2}`):

- `infra/alchemy/alchemy.run.ts`: add `FAKE_LIMITS` to the `fake` group. The existing guard then refuses a deploy that has it set. The two rate-limit bindings read their `limit` from it here, since a binding's limit is fixed at deploy time.
- `apps/worker/src/env.ts`: `readonly FAKE_LIMITS?: string`, documented like `FAKE_CHANNEL_LEASE_MS`.
- New `apps/worker/src/limits.ts`: exports `limits`, which is `ABUSE` with `FAKE_LIMITS` merged in only when `env.FAKE_PROVIDER_URL` is set, and `postsPerDayFor(network)`. Every check reads from here, never from `ABUSE` directly.
- `e2e/start-worker.ts`: pass `FAKE_LIMITS: process.env.E2E_LIMITS ?? <values large enough to never trip>`. The limits spec starts its own instance with small values, the way `billing.spec.ts` starts one with Stripe keys (`e2e/instance.ts`).

### `Retry-After` on every 429

- `packages/domain/src/api.ts`: add `retryAfter: Schema.Finite` (whole seconds) to `TooManyRequests`. Update its doc comment, which still says it is for the review API only.
- `apps/worker/src/review.ts` `spend` and `apps/worker/src/support.ts`: fill the new field with the seconds they already compute.
- `apps/worker/src/index.ts`: beside `withBuild`, a small wrapper that, for a 429 from `apiHandler`, reads `retryAfter` from the JSON body and sets the `Retry-After` header. Check first whether Effect's `HttpApi` can set a header from the error class itself; if it can, do it there and skip the wrapper.
- How clients see it. MCP returns the API body as the tool's error text (`mcp.ts`, `answer`), so an agent reads `{"_tag":"TooManyRequests","message":"…","retryAfter":42}`. The CLI prints the problem as JSON on stderr and exits 1 (`main.ts`); the message carries the wait in words. The web app shows the message as it shows any API error. No client retries by itself, and none should be added.
- Add one sentence to the API's top-level description and to the MCP server instructions: "On 429, stop and wait `retryAfter` seconds before the next call."

## Batch 1

### 1. Requests per minute per workspace

- **Numbers.** 600 requests a minute, and 240 a minute for anything that is not GET or HEAD. Post Bridge allows 600 a minute per key; Buffer's top plan about 100. Before settling 240, measure what the composer sends while someone types (autosave plus `POST /v1/posts/check`); `e2e/specs/requests.spec.ts` already counts requests. If typing uses more than a third of the write limit, raise the limit, do not exempt routes.
- **Storage.** Two rate-limiting bindings in `alchemy.run.ts`: `REQUESTS` (`namespaceId: 1001`, `period: 60`) and `WRITES` (`namespaceId: 1002`, `period: 60`). No D1 write and no Durable Object call per request. The count is approximate and per Cloudflare location; that is acceptable here because this limit guards against a loop, and the exact limits below are counted in D1.
- **Where.** `apps/worker/src/http.ts`, `AuthenticatedLive`, straight after `resolveCaller` succeeds: `env.REQUESTS.limit({ key: workspaceId })`, then for a write `env.WRITES.limit({ key: workspaceId })`. Session, API key and OAuth callers all pass through here, and so does every MCP tool call, because `mcp.ts` calls `apiHandler` in-process with the caller's token. `/v1/events` (the WebSocket) and the public review routes do not pass through it and keep their own rules. Add `TooManyRequests` to the `Authenticated` middleware's `error` in `api.ts` so every endpoint declares it.
- **Error.** 429 `TooManyRequests`, `retryAfter: 60` (the binding does not say when its window ends, so answer the whole period).
- **Message.** "Too many requests from this workspace. Try again in a minute."
- **Composer.** Nothing new.
- **Harm to agents.** A bulk call is one request for 20 posts, so 240 writes a minute is far above any real plan for six accounts.

### 2. Posts per account per 24 hours

- **Numbers** (`postsPerDay` in `rulesFor`): X 50, Instagram 50, LinkedIn 50, TikTok 25, Bluesky 100, Mastodon 100, Threads 250, test network 100. These are Buffer's published caps for the networks PostJr has. A thread counts each part, because each part is a post the network bills and counts.
- **Rule.** A post due at time T is refused for an account when that account already has `postsPerDay` posts due within 24 hours before or after T. Checking both sides is what makes "no more than N in any 24 hours" true when posts are scheduled out of order. A side effect: a steady poster reaches the cap at about half of N a day. Say this in the API text.
- **What counts.** Publications of that channel in every state except `cancelled` and `failed`, except the copies this save moves (updates in place) or cancels, which are left out by publication id. The post's other copies, waiting for another account or already published, count like any other. A save is refused only by a number it adds to: an account whose waiting copy keeps its time and gets no more parts is not checked again, a network's workspace total is checked only when one of its accounts changes, and the trial's day only when the save puts a copy on that UTC day that was not there. Units per publication: `1 + coalesce(json_array_length(snapshot_json, '$.thread'), 0)`.
- **Storage.** One D1 read per schedule call for all targets: the units of each copy where `workspace_id = ?` and `due_at` is in the 48-hour span, summed per `channel_id` in TypeScript (grouping in SQL would count each row once more). The existing index `publication_workspace_due_all (workspace_id, due_at, id)` serves it. No new table.
- **Where.** `apps/worker/src/posts.ts`, `planPublications`, beside the `validateTarget` loop, so create-with-schedule, `schedulePost` and `updatePost` all get it. Also run it in `checkPost` when a schedule is given, so `POST /v1/posts/check` and the composer's own check report it before the person presses Schedule.
- **Not atomic, on purpose.** The check is a read before the batch. Two schedule calls in flight at once can both pass, so the cap can be passed by the number of calls in flight. Making it strict means a count inside every insert and a way to undo the post update when one insert is refused. The overshoot is small and item 1 bounds it; do not build the strict version. The free trial's 20 copies a day are counted the same way and stay so for the same reason: a schedule's own update would have to count the day's copies again as it commits, one row for each, and answer a refusal that is neither a conflict nor a success, all to stop a trial workspace that sends schedules at the same instant from getting a few more copies out. X, YouTube and Pinterest, the networks that cost PostJr something for each post, have their own smaller caps.
- **Not checked again at publish time.** The research proposed that. A post accepted at schedule time should go out at its time; delaying it silently is worse than the small overshoot.
- **Known gap.** A repeating series creates its copies in `series.ts`, not through `planPublications`. A series makes at most one post a day per account, so it cannot run away. Leave it.
- **Error.** 422 `Invalid`, with `problems[channelId]` holding the message, which is the shape the composer already uses to mark an account ("Fix the highlighted channels before scheduling.").
- **Message.** "@handle already has 50 posts within 24 hours of this time, the most PostJr sends to one X account in a day. Choose another time, or cancel one of them."
- **Composer.** No new control and no standing "X limit · 50 a day" label: DESIGN.md says a control appears only where it can act, and the app never shows what a post costs PostJr. The message appears on the account through the existing problems display. Check it at 1440 and 390.
- **Cost bound this gives.** One workspace with six X accounts: at most 300 X posts a day, about $4.50, or $60 if every post has a link.

### 3. Posts created per 24 hours, and posts waiting

- **Numbers.** 300 posts created per workspace per 24 hours (drafts and scheduled alike; six accounts at 50 a day). 25 for a workspace with no plan (see owner decision A). 3,000 scheduled publications waiting per workspace.
- **Storage.** D1 counts. New migration `0040_abuse_limits.sql` with `CREATE INDEX post_workspace_created ON post (workspace_id, created_at)`. The waiting count uses the partial index `publication_workspace_state` (migration 0064).
- **Where.** `apps/worker/src/posts.ts`: a `requirePostRoom(workspaceId, adding)` called at the top of `createPost` and once in `createPosts` with the item count, before any item runs. A retry of a post that already exists (same `id`) must not be refused: check for the existing id first, as `createPost` does today. The waiting count goes in `scheduleLimits` (`post-limits.ts`), which `planPublications` calls, with item 2's read. It leaves out only the copies the save moves or cancels, and it is skipped for a save that adds no waiting copy, so a workspace over the number can still edit and move its posts. Feed drafts are made by the feed check, not `createPost`; give `feed-check.ts` the same call so 20 feeds cannot pass the cap, and have it skip the item (the feed tries again at its next check).
- **Plan lookup.** `isEntitled(workspaceId)` in `billing.ts` already answers whether a workspace has a plan, and answers true when billing is off, so a self-hosted instance gets the full numbers.
- **Error.** Created per day: 429 `TooManyRequests` with `retryAfter` (seconds until the oldest post in the window is 24 hours old). Waiting: 422 `Invalid`, since waiting does not fix it.
- **Messages.**
  - "This workspace has made 300 posts in the last 24 hours. Try again in 3 hours."
  - No plan: "Without a plan you can make 25 posts a day. Start your 7-day free trial to make more."
  - "This workspace has 3,000 posts waiting to go out. Cancel some, or wait for some to publish, then schedule more."
- **Composer.** Nothing new; the save error shows the message.

### 4. Uploads per 24 hours

- **Numbers.** 500 files and 5 GB per workspace per 24 hours; 250 MB for a workspace with no plan (owner decision A). A heavy video user sends about 1 GB a day.
- **Storage.** One D1 read: `SELECT COUNT(*), SUM(bytes), MIN(created_at) FROM media_asset WHERE workspace_id = ? AND created_at > ?`. Add `CREATE INDEX media_asset_workspace_created ON media_asset (workspace_id, created_at)` to migration 0040.
- **Where.** `apps/worker/src/media-upload.ts`, at the top of `storeUpload`, before the body is read. Upload and media-from-URL both go through it. Compare the bytes already stored plus this request's `content-length`; a body with no length is judged on what is already stored.
- **Error.** 429 `TooManyRequests`, `retryAfter` from `MIN(created_at)`.
- **Messages.**
  - "This workspace has uploaded 500 files in the last 24 hours. Try again in 2 hours."
  - "This workspace has uploaded 5 GB in the last 24 hours. Try again in 2 hours."
  - No plan: "Without a plan you can upload 250 MB a day. Start your 7-day free trial to upload more."
- **Composer.** Nothing new; the attach error shows the message.
- **Follow-up, not in this plan.** `SWEEP_LIMIT = 100` a week for one workspace is too slow once uploads can reach 500 a day. Raise it in its own change.

### 5. Sign-up and mail rules

- **Numbers.** `/sign-up/email`: 5 an hour per address. `/send-verification-email` and `/request-password-reset`: 5 an hour per address each. Sign-in keeps Better Auth's 3 per 10 seconds.
- **Where.** `apps/worker/src/auth.ts`, the `customRules` object in `authOptions`: three entries with `window: 3600`. `authOptions` is shared with the schema generator, so pass the numbers in from the caller (`betterAuthFor` reads `limits`; the generator uses `ABUSE`).
- **Storage.** Better Auth's own `rateLimit` table in D1, already in use.
- **Error.** Better Auth's 429 with `X-Retry-After` and "Too many requests. Please try again later."
- **Message.** In the web app's sign-in and sign-up forms, show a 429 from these routes as: "Too many tries from this network. Wait an hour, then try again." The form is `apps/web/src/pages/SignIn.tsx`, which has no case for a 429 today; add the one case where it maps Better Auth errors.
- **Harm.** An office behind one address gets five new accounts an hour. That is enough.
- **e2e risk.** Specs pick a random address from 150 for each context (`e2e/support.ts`), and many sign up. The suite's default `FAKE_LIMITS` must raise `signUpsPerHour` and `mailsPerHour`.

### e2e for batch 1

One spec, `e2e/specs/abuse-limits.spec.ts`, on its own instance (`e2e/instance.ts`) with:

`E2E_LIMITS={"requestsPerMinute":20,"writesPerMinute":5,"fake":2,"postsPerDay":6,"postsPerDayNoPlan":2,"postsWaiting":4,"uploadsPerDay":3,"uploadBytesPerDay":200000,"signUpsPerHour":2,"mailsPerHour":2}`

Failure modes to write at the top of the spec before any test:

- a limit refuses one request early or lets one extra through when calls are sent one after another
- a 429 has no `Retry-After` header, or the header and `retryAfter` in the body differ, or the wait is zero or negative
- an API key, an OAuth token and a session in one workspace get separate allowances
- an MCP tool call is not counted, or its error text does not carry `retryAfter`
- a second workspace is refused because the first is over its limit
- a retry of an already-created post (same `id`) is refused by the posts-per-day cap
- rescheduling a post counts its own old copy against the account's cap
- a three-part thread counts as one post against the account's cap
- a post 25 hours away from the full window is refused, or one 23 hours away is allowed
- the per-account refusal does not name the account, or is not under `problems[channelId]`
- a bulk call of 20 is half-applied when the cap falls inside it (each item must succeed or carry its own error)
- an upload over the byte cap is read into R2 before it is refused
- the review and support 429 lose their message or gain no header
- the sign-up rule also blocks sign-in, or the form shows Better Auth's raw text
- the main suite trips a limit (run the whole suite once with the default `FAKE_LIMITS` and confirm no 429 in `dev.log`)

Each test drives the real API (and one MCP call, one CLI call) until the refusal, then asserts status, `_tag`, message text, header and that nothing was written. The spec writes `e2e/results/abuse-limits/receipt.json` with, per limit, the configured number, how many calls passed, and the refusal as received. Take screenshots at 1440 and 390 of the composer showing the per-account refusal and of the sign-up form's 429 message.

## Batch 2

### 7. API keys per workspace

- 25 live keys. `apps/worker/src/http.ts`, `createKey`: add `AND (SELECT COUNT(*) FROM api_key WHERE workspace_id = ? AND revoked_at IS NULL) < 25` to the insert's `WHERE`, the way `webhooks.ts` does. When nothing is inserted, tell the two causes apart by re-reading, as `createWebhook` does.
- 422 `Invalid`: "A workspace has up to 25 API keys. Revoke one first."
- e2e: extend `api-keys.spec.ts` on the limits instance with `"apiKeys":2`.

### 8. Turnstile on sign-up (owner decision B)

- Why it is here and not dropped: item 5 bounds one address. A script that changes address still makes PostJr mail any inbox, and the mail goes through an account with a daily cap. GitHub and Google sign-ups send no mail and need no check.
- How: `captcha({ provider: "cloudflare-turnstile", secretKey: env.TURNSTILE_SECRET_KEY, endpoints: ["/sign-up/email"] })` in `auth.ts`, added only when the key is set, so self-hosted instances and the main e2e suite run without it. The widget's site key reaches the web app through `GET /v1/health`. The sign-up form renders the widget and sends its token as `x-captcha-response`. Alchemy has a `Turnstile.Widget` resource to create the widget.
- UI: a third-party widget on the sign-up form. Read DESIGN.md first; use the invisible or managed mode so nothing shows for most people.
- Message when it fails: "We could not confirm you are a person. Reload the page and try again."
- e2e: an instance with Cloudflare's always-pass and always-fail test keys, and `siteVerifyURLOverride` pointed at the fake network so the suite needs no outside call.

### 9. One trial per card (owner decision C)

- Today the trial flag is per workspace (`billing.ts`, `startCheckout`), so a new email gets a new trial with the same card. Each repeat trial can spend up to about $31 of X credits at item 2's caps.
- How: in `billing-webhook.ts`, on `checkout.session.completed` for a trial, read the subscription's default payment method from Stripe (`card.fingerprint`), and store its SHA-256 on the `subscription` row (new column, migration 0041). If another workspace's row already has that hash with `trial_used = 1`, cancel the new subscription at once (`cancelSubscription` exists in `stripe.ts`) and mark this workspace `trial_used = 1`, so its next checkout has no trial.
- Message on the Billing section after the cancelled checkout: "This card has already had a free trial. Start the plan to continue; you will be charged $29 today."
- The fake Stripe (`e2e/fake/stripe.ts`) needs a payment-method read and a fingerprint it can be told to repeat. Extend `billing.spec.ts`.
- Do not charge the card straight away in place of the trial: Checkout told the person "$0 today", and a charge would invite disputes.

## Owner decisions

- **A. Smaller limits without a plan.** Recommended: yes, 25 posts and 250 MB a day until a trial starts. Without it, a free account gets the full 300 posts and 5 GB a day. The alternative is to require a plan for uploads and drafts at all, which stops people trying the composer before entering a card.
- **B. Turnstile on sign-up.** Recommended: yes, in batch 2, invisible mode. The cost is a Cloudflare script on the sign-up page.
- **C. One trial per card.** Recommended: yes, cancelling the repeat trial and offering the plan without one.
- **D. The X number.** 50 posts per account per 24 hours bounds a workspace at about $4.50 a day, or $135 a month if someone posts at the cap every day on six X accounts, against $29 of revenue. Buffer's number is 50 (100 for verified accounts). If the X bill matters more than matching Buffer, set X to 25, or add a cap across the whole workspace. Links cost 13 times more, and this plan does not count them separately; say so if a separate link cap is wanted.
- **E. X during the trial.** A trial can spend up to about $31 of X credits in seven days (six accounts at the cap). A lower X cap while `status = 'trialing'` (for example 15 a day) cuts that to about $9. Not in the plan unless asked for.

## Owner actions (no code)

- Add one Cloudflare WAF rate-limiting rule on the app's zone: about 600 requests a minute per IP on `/v1/*`, `/api/*`, `/mcp` and `/l/*`. This is the only thing that stops a signed-out flood; a request with a made-up key still costs one D1 read, and each `/l/<code>` visit is one D1 write.
- If Turnstile is approved, create the widget (or let Alchemy do it) and add `TURNSTILE_SECRET_KEY` to `.env.prod`.

## Order of work

**Batch 1**, one worker, in this order: shared plumbing (numbers, `FAKE_LIMITS`, `retryAfter` and the header); item 1; item 2; item 3; item 4; item 5; the e2e spec; then `bun run typecheck`, `bun run lint`, `bun run e2e`. Update `docs/billing.md` or the API docs where they list limits, and add the numbers to the OpenAPI text of the endpoints they affect.

**Batch 2**, after the owner answers B and C: item 7, then 8, then 9, each with its e2e.
