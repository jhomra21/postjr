# Abuse limits: what Postiz, Post Bridge and Buffer do, and what PostJr should add

Researched 2026-11-14. Question from the owner: what limits and protections do Postiz, Post Bridge and Buffer have for account creation, posts, and for keeping us from spamming third-party APIs and from being spammed ourselves?

Postiz is AGPL. Its source was read for behaviour only (shallow clone of `gitroomhq/postiz-app` at commit `c22451b`); no code was copied. Paths below are relative to that repo. "Not published" means nothing public was found in the pages read, not that the product has no limit.

## Short answer

- None of the three publishes much about sign-up abuse (captcha, per-IP sign-up caps, login brute force). Postiz's source shows email activation and an optional block on `+` addresses, and nothing else.
- Every product limits the public API. Postiz is the weakest (90 requests an hour, and only on create-post). Post Bridge limits per key per second plus posts and uploads per account. Buffer has the most complete scheme: three windows, by plan, with standard headers.
- Only Buffer publishes per-network daily posting caps (for example 50 a day on unverified X, 25 on TikTok). Postiz caps concurrent jobs per network. Post Bridge publishes nothing on how it protects the networks.
- PostJr already has strong protection against hammering a network (per-channel lease, retries capped, `Retry-After` honoured, 48 hour patience). It has almost nothing that stops one workspace from sending us many requests, or sending many posts, or many uploads. The only request-rate limits are on public review links, support, the auth routes and OAuth client registration.

## Part 1: the three products

### Postiz (self-hosted and cloud)

| Area | What it does | Evidence |
| --- | --- | --- |
| Sign-up | Email activation required before use ("User is not activated"). `DISALLOW_PLUS` env blocks `+` emails. `DISABLE_REGISTRATION=true` closes sign-up after the first org. No captcha on register or login found: a grep for `recaptcha` finds only a comment-form token. No per-IP limit on login or register found. | `apps/backend/src/services/auth/auth.service.ts:24-33, 43-44, 109-110`; `libraries/nestjs-libraries/src/dtos/comments/add.comment.dto.ts:50` |
| Trial | 7-day trial, only when `allowTrial` is true for the org. Card requirement is not stated in the source or docs read. | `libraries/nestjs-libraries/src/services/stripe.service.ts:783, 844` |
| Accounts and seats | Channels per plan: 5 / 10 / 30 / 100 (Standard / Team / Pro / Ultimate). Reconnecting a channel and channels flagged for reconnect do not count. Team members unlimited on plans that include them. | [Limits page](https://docs.postiz.com/cloud/limits); `apps/backend/src/services/auth/permissions/permissions.service.ts:83-90` |
| Posts | "Effectively unlimited" on paid plans per the docs. The code has a `posts_per_month` check that counts posts from the subscription anniversary. | [Limits page](https://docs.postiz.com/cloud/limits); `permissions.service.ts:105-122` |
| Other caps | Webhooks 2 / 10 / 30 / 10,000. AI images 20-500 a month, AI videos 3-60, clipping minutes 60-600 a month; clipping is one at a time and 20 a day. | [Limits page](https://docs.postiz.com/cloud/limits) |
| Public API rate limit | 90 requests an hour (docs say 100 on cloud), per organisation, only on `POST /public/v1/posts` and public comment posts. Same value on every plan. Redis-backed. `API_LIMIT` env changes it. One request may carry many posts. Unauthenticated requests are keyed by IP. | `apps/backend/src/app.module.ts:35-43`; `libraries/nestjs-libraries/src/throttler/throttler.provider.ts` (guard applies only to those routes; tracker is `org.id + "_posts"` or `"_other"`); [API overview](https://docs.postiz.com/public-api/introduction) |
| Public endpoints | 30 an hour per IP on `/public/connect/:token`, `/authorize/self-hosted`, the HubSpot callback and Farcaster signer creation; 1,000 an hour for Farcaster polling. Comments say the reason: each call makes a request to a third party. | `apps/backend/src/api/routes/no.auth.integrations.controller.ts:380-383`; `oauth.controller.ts:79-83, 180-184`; `auth.controller.ts:302-317` |
| Request and upload size | JSON body 50 MB. Images 10 MB, video 1 GB per file. | `apps/backend/src/main.ts:71`; `libraries/nestjs-libraries/src/upload/custom.upload.validation.ts:22-24`; [Limits page](https://docs.postiz.com/cloud/limits) |
| Protecting the networks | Per-network concurrent job cap (`maxConcurrentJob`) on the worker queue for each provider, split across servers by `WORKER_CONCURRENCY_DIVIDER`. Default 1; X 10 (comment: X limits are 300 posts per 3 hours per user); Bluesky 6; LinkedIn 8; Reddit 1 ("1 request per second"); Mastodon 10; Facebook 500; Instagram 400; TikTok 10,000. Activities retry 3 times, 2 minutes apart, no growth. X media upload retries on rate limit. TikTok's "5 pending posts in 24 hours" is turned into a user message. | `libraries/nestjs-libraries/src/integrations/social.abstract.ts:172`; `…/social/x.provider.ts:81-86, 697-711`; `…/social/reddit.provider.ts:57`; `…/social/tiktok.provider.ts:201`; `libraries/nestjs-libraries/src/temporal/temporal.module.ts:10-25, 57-73`; `apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.2.ts:33-37` |
| Duplicate and spam protection | No de-duplication of identical posts, no per-account spacing, no per-account daily cap found. | grep of the repo; nothing found |
| Email sending | Own queue paced to the email provider's limit (Resend, 10 requests a second). | `libraries/nestjs-libraries/src/temporal/email.queues.ts:1` |
| Webhooks, MCP | Webhook count per plan only. No MCP-specific limit found; MCP uses the same public API key and the same limiter. | [Limits page](https://docs.postiz.com/cloud/limits) |

### Post Bridge

| Area | What it says | Source |
| --- | --- | --- |
| Sign-up | Email verification, captcha, per-IP limits: not published. 7-day free trial on both plans, "$0.00 due today, cancel anytime". Whether a card is needed is not stated. | [Pricing](https://www.post-bridge.com/pricing) |
| Accounts and seats | Marketer $39 a month: 15 connected accounts, one person. Operator $99: 99 accounts minimum, $1 each after, team members. Workspaces: not published. | [Pricing](https://www.post-bridge.com/pricing) |
| Posts | Unlimited for paying users, 5 for free users; one post to 4 platforms counts as 4. | [Pricing FAQ](https://www.post-bridge.com/pricing) |
| Abuse limits per account (the email login) | Posts: 400 an hour and 100 per 5 minutes. Media uploads: 1,000 an hour and 250 per 5 minutes. | [Platform limits](https://support.post-bridge.com/media-limits-and-processing/post-bridge-platform-limits-and-restrictions) |
| API rate limit | 10 requests a second per API key; every call counts. No bulk endpoint for posts or upload URLs. Responses carry `RateLimit-Policy`; a 429 from the per-second limit carries `x-ratelimit-limit/remaining/reset`; a 429 from the post or media limits carries `Retry-After`. Docs tell clients to send calls one after another and retry 429 with backoff. | [Platform limits](https://support.post-bridge.com/media-limits-and-processing/post-bridge-platform-limits-and-restrictions); [API reference](https://api.post-bridge.com/reference) |
| Uploads | Video MP4 or MOV, 3 to 300 seconds. Images JPG or PNG, 8 MB each, 35 images. "Max total upload size" 500 MB on both plans. Unattached media deleted after 24 hours. | [Platform limits](https://support.post-bridge.com/media-limits-and-processing/post-bridge-platform-limits-and-restrictions); [API reference](https://api.post-bridge.com/reference) |
| Protecting the networks | Not published: no per-network throttling, retry caps, spacing or de-duplication. Its FAQ only claims reach is the same as manual posting. | [Pricing FAQ](https://www.post-bridge.com/pricing) |
| Webhooks, MCP | MCP, API and CLI are included on every current plan ([API overview](https://support.post-bridge.com/api/post-bridge-api-overview-access-and-pricing)). No separate MCP or webhook limit published. | |

### Buffer

| Area | What it says | Source |
| --- | --- | --- |
| Sign-up | Free plan with no trial needed. 14-day trial of paid plans; with no card entered the account drops to Free. Two-factor sign-in available on all plans. Captcha, per-IP limits: not published. Email verification matters: Pinterest allows 25 posts a day for verified email and 5 for unverified. | [Pricing](https://buffer.com/pricing); [Daily posting limits](https://support.buffer.com/article/646-daily-posting-limits) |
| Accounts and seats | Free 3 channels; paid plans priced per channel, no stated maximum. Users: 1 on Free and Essentials, unlimited on Team. | [Pricing](https://buffer.com/pricing) |
| Queue caps | Free: 10 scheduled posts per channel (slot frees on publish). Paid: "unlimited", but a fair-use cap of 5,000 posts per channel. Threads: 1 on Free. | [Pricing FAQ](https://buffer.com/pricing) |
| Daily posting caps per channel (24 hours, rolling) | Facebook 35, Instagram 50 (posts, reels and stories together), X 100 verified or 50 unverified, LinkedIn 50, Pinterest 25 or 5, TikTok 25, Google 50, YouTube Shorts 10 unverified and unlimited verified, Mastodon 100, Threads 250, Bluesky 100, Substack 100. Stated as set "in accordance with each social network's guidelines". Only posts sent through Buffer count. API exposes them as `dailyPostingLimits`. | [Daily posting limits](https://support.buffer.com/article/646-daily-posting-limits); [Efficient API usage](https://developers.buffer.com/guides/efficient-api-usage.html) |
| Public API limit | Per plan, shared by all keys and MCP connections: Free 150 per 15 minutes, 600 per day, 1,000 per channel per 30 days (max 3,000). Essentials 450 / 1,800 / 3,000 per channel (max 30,000). Team 1,500 / 6,000 / 10,000 per channel (max 100,000). API keys: 1 / 3 / 5. App clients: 1 / 3 / 5, each with its own limit that grows with authorised users (100 + 10 per user per 15 minutes, up to 1,000 users). | [Rate limits](https://developers.buffer.com/guides/api-limits.html) |
| 429 behaviour | `Retry-After`, `RateLimit` and `RateLimit-Policy` headers on every response. A 429 is not charged to the quota. Buffer may reduce or suspend access for clients that keep sending excess requests. | [Rate limits](https://developers.buffer.com/guides/api-limits.html) |
| Query limits (GraphQL) | Complexity 175,000 points, depth 25, 30 aliases, 50 directives, 15,000 tokens. | [Rate limits](https://developers.buffer.com/guides/api-limits.html) |
| MCP and agents | Same bucket as API keys. Docs give agents rules: stop on a 429 and report `Retry-After`, retry a write at most once, and no idempotency key exists on writes. IDs are checked by pattern before a request is spent. | [Efficient API usage](https://developers.buffer.com/guides/efficient-api-usage.html) |
| Webhooks | None ("There are no webhooks"). | [Efficient API usage](https://developers.buffer.com/guides/efficient-api-usage.html) |
| Uploads | Not found in the pages read. | |
| Protecting the networks | The daily caps above are the only published mechanism. Per-network throttling, retry caps and de-duplication: not published. | |

## Part 2: PostJr today

Paths are in this repo at commit `edd7275`.

### Sign-up and sign-in

- Email and password (43-character derived key), passkeys, GitHub, Google: `apps/worker/src/auth.ts:71-72, 166`.
- Email verification mail is sent on sign-up (`auth.ts:201-204`), but sign-in does not require it (`emailAndPassword` at `auth.ts:71` has no `requireEmailVerification`). A verification link only verifies for the person signed in to that account (`auth.ts:119-133`). A password account links to GitHub or Google only once verified (`auth.ts:167-171`).
- One GitHub or Google sign-in per account (`auth.ts:237-250`).
- Better Auth rate limiter on, stored in D1 (`auth.ts:173`, table `apps/worker/migrations/0001_auth.sql:9`). The library default is 100 requests per 10 seconds, and 3 per 10 seconds on `/sign-in/email` ([Better Auth docs](https://www.better-auth.com/docs/concepts/rate-limit)); we add `/delete-user` 3 per 10 seconds and `/oauth2/register` 10 per hour. The client address comes from `cf-connecting-ip` only (`auth.ts:177`), which is the right setting behind Cloudflare. There is no custom rule for `/sign-up/email`, so sign-up falls under the 100 per 10 seconds default.
- MCP OAuth client registration: 10 per hour per IP, 1,000 clients for the instance, metadata 32 KiB, 128 callback URLs, unused registrations deleted after a day (`auth.ts:15-18, 81-105`, `173`).
- Passkey add and account delete need a sign-in less than 10 minutes old (`auth.ts:40-51, 145`).
- Each new user gets a private workspace (`auth.ts:254-260`). No captcha or bot check anywhere.

### Plan gates

- One plan: $29 a month, 6 accounts, 7-day trial, 7-day payment grace (`packages/domain/src/billing.ts:3-11`).
- Trial needs a card and is given once per workspace (`apps/worker/src/billing.ts:131`, `apps/worker/src/stripe.ts:66-75`; copy at `apps/web/src/components/Billing.tsx:65`). The trial flag is per workspace, so a new sign-up gets a new trial. I found no check on card fingerprint or email in the code read.
- A workspace with no plan, a payment failed more than 7 days ago, or cancelled gets 402 `PlanRequired` on schedule, connect, webhook create and test (`apps/worker/src/billing.ts:77`; `packages/domain/src/api.ts:918-921`).
- The sixth-account cap is checked in the same SQL statement that writes the channel, so two parallel connects cannot pass it (`apps/worker/src/billing.ts:110`, `apps/worker/src/channels.ts:206`).

### Request limits

All in `packages/domain/src/api.ts` unless noted. They bound the size of one request; none counts requests over time.

- `LIMITS` (`api.ts:106-126`): text 100,000 characters, alt text 5,000, 32 media items, 100 channels per post, name 200, handle 320, display name 100, 24 thread parts, thread delay up to 7 days.
- Bulk: `MAX_BULK = 20` posts per request (`api.ts:657`, enforced `apps/worker/src/posts.ts:872`). The doc string says the cap protects the Free plan's CPU.
- Media: images 20 MB (`apps/worker/src/media.ts:20`, `media-upload.ts:81, 106`); video 95 MB (`packages/domain/src/networks.ts:308`). No count or total-storage cap.
- Feeds: 20 per workspace, checked at most every 30 minutes, back off up to a day (`api.ts:796-799`, `apps/worker/src/feeds.ts:96, 106`).
- Webhooks: 5 per workspace (`api.ts:1354`); delivery retries on 1 min, 5 min, 30 min, 2 h, 6 h, 14 h, so 7 attempts (`packages/domain/src/webhook.ts:6-8`).
- Review links: 200 comments and 100 decisions per post (`api.ts:385-390`). Public review routes: 60 requests a minute per caller (address kept as a hash) and 20 comments plus decisions a minute per link, in D1 (`apps/worker/src/review.ts:25-29, 184-196, 208-219`). Answers 429 `TooManyRequests` (`api.ts:31`).
- Support form: 10 per user per hour, then 429 (`api.ts:1525`, `apps/worker/src/support.ts:58`).
- API keys: `jp_` prefix, hashed, created from a session only, revocable, `last_used_at` tracked (`apps/worker/src/caller.ts:43-100`, `http.ts:124-143`). There is no cap on how many keys a workspace has and no per-key request limit.
- MCP: bearer only (API key or OAuth), never cookies; each tool call goes through the same API with the caller's token (`apps/worker/src/mcp.ts:307-312, 382-392`). It inherits the API's limits, which are the ones above, so it has no request-rate limit either.

### Publishing protection (third-party APIs)

- Per-channel lease in D1, 120 s, released on success, failure and interruption. One channel never has two provider calls at once (`packages/domain/src/publication.ts:35`, `apps/worker/src/publisher/lease.ts:18-35`). A message that finds its channel busy retries after 10, 20, 30, 40, 50 seconds (`apps/worker/src/publisher/consume.ts:25-31`).
- 5 attempts per part for ordinary failures, backoff 30 s doubling to 30 min with ±20% jitter (`publication.ts:36, 44-49`).
- Rate-limit answers do not spend attempts; the waits are capped together at 48 hours, then the post fails with `rate_limit_exhausted` (`publication.ts:38-42`, `consume.ts:103-129, 270`). The adapters read `Retry-After` (`packages/providers/src/http.ts:27`; TikTok's 429 at `tiktok.ts:197`).
- A queue message is cut after 90 s; a claim lasts 5 minutes (`publication.ts:24, 32`).
- Reading likes for thread gates: looks at 2 min, 5, 15, 30, 1 h, hourly to 6 h, every 6 h, stop at 7 days (`api.ts:1166`). X looks within 60 s of each other on one account are one request (`consume.ts:21-22, 325-336`); Bluesky takes up to 25 ids per read (`packages/providers/src/bluesky.ts:449`), X batches too (`x.ts:501`).
- Safe retries: a client-supplied ULID `id` makes a repeated create return the same post (`api.ts:1166`); each attempt has a unique idempotency key (`apps/worker/migrations/0003_async.sql:50`); one live copy per post and account.
- One cron a day; publishing runs on per-workspace alarms, not polling (`publication.ts:51-59`, `infra/alchemy/alchemy.run.ts:80`).
- Cost warning in the API itself: each X post spends the instance's X credits, about 1.5 cents, 20 with a link (`api.ts:1166`).

### Cloudflare level

`infra/alchemy/alchemy.run.ts` defines D1, R2, one Queue (line 62), Images, AI, the Durable Object `WorkspaceEvents` and one cron. I found no rate-limiting binding, WAF rule, Turnstile or queue consumer concurrency setting in `infra/` or `apps/worker/src` (grep for `ratelimit`, `turnstile`, `captcha`, `waf` found nothing).

### Gaps, stated plainly

| Question | Answer today |
| --- | --- |
| Per-workspace cap on posts per day? | No. A workspace can create posts and publications as fast as the API answers, 20 posts per bulk call. |
| Per-channel daily send cap? | No. Nothing stops 500 posts a day to one X account, which both spends our X credits and risks the person's account. |
| Cap on scheduled posts in the queue? | No. |
| API requests per minute? | No limit for session, API key or MCP callers. |
| Uploads per hour or total storage? | No. Per file size only. Unreferenced media is removed after a week by the cron. |
| Sign-ups per IP? | Only Better Auth's generic default (100 per 10 seconds). No captcha. |
| Verification and reset mail per address? | Not limited beyond the generic default. A sign-up form can make us send mail to any address. |
| API keys per workspace? | No cap. |
| Trial repeat with a new email and the same card? | No check found. |
| Identical posts under different ids? | Not blocked. |
| Webhook test calls? | Plan-gated only; no rate limit found. |
| Short link redirects (`/l/*`) and other public routes besides review? | Not inspected here. |

## Part 3: comparison and recommendations

### Comparison

| Protection | Postiz | Post Bridge | Buffer | PostJr |
| --- | --- | --- | --- | --- |
| Email verification at sign-up | Yes, activation required | Not published | Not published (affects Pinterest cap) | Mail sent, sign-in does not require it |
| Captcha / bot check | None found | Not published | Not published | None |
| Per-IP sign-up or login limit | None found | Not published | Not published | Better Auth default only (login 3 per 10 s) |
| Trial | 7 days, card not stated | 7 days, card not stated | 14 days, no card | 7 days, card required, once per workspace |
| Social accounts | 5 / 10 / 30 / 100 by plan | 15 or 99+ by plan | Per channel, paid | 6 |
| Seats | Unlimited where included | One on Marketer, team on Operator | 1 or unlimited by plan | Not published as a limit (one owner) |
| Posts per month | Effectively unlimited | Unlimited paid, 5 free | Unlimited, 5,000 fair use per channel | No limit |
| Posts per hour or day | None found | 400 per hour, 100 per 5 min per account | Per channel per 24 h by network (X 50 or 100, TikTok 25, and so on) | None |
| Scheduled queue cap | Not published | Not published | 10 on Free, 5,000 fair use paid | None |
| API requests | 90 per hour on create-post only, same on all plans | 10 per second per key | 150 to 1,500 per 15 min, plus daily and 30-day, by plan | None |
| Rate-limit headers | Not published | `RateLimit-Policy`, `Retry-After`, `x-ratelimit-*` | `RateLimit`, `RateLimit-Policy`, `Retry-After` | `Retry-After` only on review and support 429 |
| Upload limits | Image 10 MB, video 1 GB, body 50 MB | 1,000 per hour, 250 per 5 min; image 8 MB, video 500 MB | Not found | Image 20 MB, video 95 MB; no count cap |
| Bulk | One request may hold many posts | No bulk endpoint | Batch via aliases, 30 per query | 20 per request |
| Per-network throttle | Concurrent jobs per network | Not published | Daily cap per network | One call at a time per channel |
| Retry and backoff | 3 tries, 2 min apart | Not published | Not published | 5 tries, 30 s to 30 min, plus 48 h patience on rate limits |
| De-duplication | None found | Not published | None (no idempotency key) | Client ULID id |
| API keys | Not published | Not published | 1 / 3 / 5 | Unlimited |
| MCP / agent limits | Same as API | Not published | Same bucket as API, agent rules published | Same as API (none) |
| Webhooks | 2 to 10,000 by plan | Not published | None | 5, retries over about 22 hours |
| Edge protection | Not published | Not published | Not published | None configured |

### Recommendations for PostJr, in order

Numbers are starting points. PostJr has one plan and six accounts, so one set of numbers is enough; there is no tiering to design. Log how often each limit trips for a month before moving any number.

1. **Per-workspace API request limit for every credential (session, key, OAuth, MCP).**
   - Start with 300 requests a minute per workspace for all calls, and 60 a minute for writes (POST, PATCH, DELETE). A person using the web app makes a few requests a second at most; a six-account agent publishing a day's posts needs far fewer than 60 writes a minute. Post Bridge allows 10 a second per key (600 a minute), Buffer's Team plan 1,500 per 15 minutes (100 a minute), so these sit between them.
   - Answer 429 `TooManyRequests` with `Retry-After`, `RateLimit` and `RateLimit-Policy` (the Buffer and Post Bridge shape), and say so in the OpenAPI text so MCP tool descriptions pick it up. Tell agents to stop on 429, as Buffer's docs do.
   - Where: one function at the top of the authenticated request path next to `resolveCaller` (`apps/worker/src/caller.ts:98-100`), keyed by workspace. The existing `spend` in `apps/worker/src/review.ts:185` shows the D1 pattern, but a D1 write on every request costs money and latency. The Durable Object that already exists per workspace (`WorkspaceEvents`) or Cloudflare's Workers rate-limiting binding is cheaper; check Alchemy 2 supports the binding before choosing.
   - Cost: about one counter update per request. Small, and it is the main protection against a runaway agent.

2. **Per-channel posts per 24 hours, rolling, defaulting to Buffer's table.**
   - Start with Buffer's published numbers (X 50, Instagram 50, LinkedIn 50, Facebook 35, TikTok 25, Threads 250, Bluesky 100, Mastodon 100) since they come from each network's own guidance. X is first because every X post costs us about 1.5 cents (20 with a link); 50 a day on one account is at most $1 (about $10 with links), and without a cap an agent bug is unbounded.
   - Enforce at schedule time with a clear 422 ("This X account already has 50 posts in the next 24 hours"), and again when the publisher claims a post so a backlog spreads out instead of failing. Count the 24 hours around the post's due time.
   - Where: schedule path in `apps/worker/src/posts.ts` and the claim step in `apps/worker/src/publisher/due.ts`; the limits belong beside `CHANNEL_LEASE_MS` in `packages/domain/src/publication.ts` or in `networks.ts` with the other per-network rules. Show the number in the composer as "X limit · 50 a day".
   - Cost: one indexed count on `publication` per schedule. Small.

3. **Sign-up and mail abuse.**
   - Add a `/sign-up/email` rule in `auth.ts:173`: 5 per hour per IP (Better Auth already counts by `cf-connecting-ip`). Add rules for `/send-verification-email` and `/request-password-reset` of 3 per hour per IP. The risk here is that our forms mail arbitrary addresses and ruin our sending reputation, not data theft.
   - Add Cloudflare Turnstile (free) to sign-up only, not sign-in. Postiz, as far as its source shows, has no captcha either, so this is beyond the field, but sign-up is the one public route that creates rows and sends mail.
   - Trial abuse: the card is already required. Add a Stripe card-fingerprint check on first trial (`apps/worker/src/billing.ts:131`) so one card gets one trial; Stripe's Radar rules can do this without code.
   - Cost: one extra widget and three config lines; no per-request cost.

4. **Upload limits per workspace.**
   - Start with 100 uploads per 5 minutes and 500 per hour (Post Bridge allows 250 and 1,000 per account, but its posts are not limited to six accounts), and a cap on live media per workspace of 2 GB, counted from `media` rows not attached to a post or already posted. Refuse with 429 for the rate and a 422 "storage full" message for the size.
   - Where: `apps/worker/src/media-upload.ts` and `media.ts`; R2 storage is the cost we keep paying until the weekly cleanup runs.
   - Cost: a count and a sum per upload. Small.

5. **Queue and key caps.**
   - Scheduled posts in the queue: 2,000 live publications per workspace (Buffer's fair use is 5,000 per channel; six accounts at 100 a day over a few weeks is under 2,000). Refuse with 422 at schedule time. Prevents one workspace filling the alarm and sweep queries.
   - API keys: 10 per workspace (Buffer allows 5 on its top plan). Check the count in the same insert as `createKey` (`apps/worker/src/http.ts:136`).
   - Webhook test: 10 per hour per workspace; each makes us fetch an arbitrary public URL.
   - Cost: one count each.

Lower priority, listed so they are not lost:

6. **Queue consumer concurrency.** Set a maximum consumer concurrency and batch size on `PublishQueue` in `infra/alchemy/alchemy.run.ts:62` so a burst cannot fan out to every provider at once. Postiz caps concurrency per network; PostJr's per-channel lease already covers one account, but not many workspaces on one network. Check whether Alchemy 2 exposes the consumer settings first.
7. **Cloudflare edge rules.** A WAF rate rule of about 600 requests a minute per IP on `/api/*` and `/v1/*` stops floods before they reach the Worker. Free-plan rules allow one rate rule; check the account plan.
8. **Duplicate content.** Warn (not block) when the same text goes to the same channel twice within 24 hours. No competitor does it; networks do flag identical posts, so a warning is cheap to add in the schedule path. Do this after items 1 to 5.

What not to copy:

- Postiz's limit on create-post only (90 an hour): it leaves every other endpoint open and is tiny for an agent product.
- Buffer's 30-day request quota: it suits a per-channel price but would confuse one flat plan.
- Post Bridge's lack of a bulk endpoint: PostJr's 20-per-request bulk is kinder to agents, and rule 1 protects the server either way.

## Sources

- Postiz: [Limits](https://docs.postiz.com/cloud/limits), [Public API](https://docs.postiz.com/public-api/introduction), [source](https://github.com/gitroomhq/postiz-app)
- Post Bridge: [Pricing](https://www.post-bridge.com/pricing), [Platform limits](https://support.post-bridge.com/media-limits-and-processing/post-bridge-platform-limits-and-restrictions), [API reference](https://api.post-bridge.com/reference), [API overview](https://support.post-bridge.com/api/post-bridge-api-overview-access-and-pricing)
- Buffer: [Pricing](https://buffer.com/pricing), [Rate limits](https://developers.buffer.com/guides/api-limits.html), [Efficient API usage](https://developers.buffer.com/guides/efficient-api-usage.html), [Daily posting limits](https://support.buffer.com/article/646-daily-posting-limits)
- Better Auth: [Rate limit](https://www.better-auth.com/docs/concepts/rate-limit)
