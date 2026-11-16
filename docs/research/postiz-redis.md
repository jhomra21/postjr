# Postiz Redis use, and what PostJr does instead

Research date: 2026-11-16. Read-only. This is the only file written.

## Scope and method

- **Postiz pin:** `gitroomhq/postiz-app` at `e0991b2f74eb22a6b0e1c686abd948896fac8717` (same pin as `docs/research/analytics-postiz.md`). Permalink base: `https://github.com/gitroomhq/postiz-app/blob/e0991b2f74eb22a6b0e1c686abd948896fac8717/`.
- **How I read the source:** single files came from `raw.githubusercontent.com`. The GitHub code search API returned 401. The contents API gave the tree, but I needed a full grep. So I downloaded the same pinned commit as an archive from `codeload.github.com` into `%TEMP%` (outside the repo) and searched it. Line numbers below are from that archive.
- **Docs read:** [Configuration reference](https://docs.postiz.com/self-host/configuration/reference.md), [Migration to Temporal](https://docs.postiz.com/self-host/installation/migration.md). Cloudflare pages: KV limits, KV pricing, KV FAQ, How KV works, Cache API, Durable Objects pricing and limits, Workers limits, D1 limits.
- **Postiz is AGPL-3.0.** This report names identifiers and environment variables only. It quotes no code.
- **Not run:** I did not start Postiz or PostJr. Anything marked *derived* comes from reading code, not from a run. Anything I could not confirm is marked **Unverified**.

## Summary

1. **Postiz uses Redis (through `ioRedis`) for seven jobs:** connect and sign-in state, two caches, upload-session state, a clipping lock and flags, a wallet login challenge, and the API throttler's counters. It runs no job queue in Redis.
2. **Redis is in the Compose file, and `postiz` depends on it.** The docs say it is required and checked at boot. The code only logs a warning when `REDIS_URL` is missing. It then falls back to an in-process mock. So the app starts without Redis, but several features break quietly.
3. **PostJr has no Redis.** It keeps state in D1, uses a row per channel as a lease, a Durable Object for live updates, and Cloudflare Rate Limiting bindings for request limits.
4. **KV fits none of the candidate uses.** The Free plan allows 1,000 writes a day across all keys. Reads can be up to 60 seconds stale.
5. **Recommendation: use KV for nothing.** Details in section 5.

## 1. Every Redis use in Postiz (pin e0991b2)

### The client

`libraries/nestjs-libraries/src/redis/redis.service.ts`:

- Imports the `ioredis` package (line 1).
- `ioRedis` is a real client when `REDIS_URL` is set (lines 39-43). It sets `maxRetriesPerRequest: null` (line 41).
- Otherwise `ioRedis` is `MockRedis` (lines 4-36). That is an in-process `Map`.
- `MockRedis.set` takes only key and value (lines 11-14). So `EX` and `NX` are ignored, and it always returns `'OK'`.
- `MockRedis.expire` does nothing (lines 31-33).
- `MockRedis` has no `call`, `incr`, or `eval`.

### Files that import `ioRedis`

| File | Import line | Uses |
| --- | --- | --- |
| `apps/backend/src/app.module.ts` | 19 | throttler storage (line 42) |
| `apps/backend/src/services/auth/providers/wallet.provider.ts` | 6 | wallet challenge (38, 52) |
| `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts` | 55 | connect state (391-400) |
| `apps/backend/src/api/routes/integrations.controller.ts` | 11 | connect state (262-280) |
| `apps/backend/src/api/routes/no.auth.integrations.controller.ts` | 10 | connect state reads and deletes (63-358) |
| `apps/backend/src/api/routes/enterprise.controller.ts` | 4 | connect state (106-112) |
| `libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts` | 18 | analytics cache (510-531) |
| `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts` | 50 | post analytics cache write (381-388) |
| `libraries/nestjs-libraries/src/database/prisma/media/media.service.ts` | 23 | upload session (239-296) |
| `libraries/nestjs-libraries/src/database/prisma/clipping/clipping.service.ts` | 24 | clipping lock and flags (225-381) |

### Each use

| # | Use | Key pattern | TTL | What it is for | Without `REDIS_URL` (mock) |
| --- | --- | --- | --- | --- | --- |
| 1 | API throttler storage | Built by `@nest-lab/throttler-storage-redis` 1.2.0 (`package.json` line 74). Its source builds keys `{<key>:<throttler>}:hits` and `:blocked` (npm tarball, `throttler-storage-redis.service.js`). | 1 hour: `ttl: 3600000` (`app.module.ts:38`) | Request limit, default 90 (`API_LIMIT`, `app.module.ts:39`). The guard counts only `POST` to `/public/v1/posts` and public comment `POST`s (`libraries/nestjs-libraries/src/throttler/throttler.provider.ts:14-21`). | *Derived:* the storage calls Redis `eval` directly. The mock has no `call`, and the package falls back to making its own client from the mock object. That client points at the default local Redis address. **Unverified** by a run. Likely the counted POSTs fail. |
| 2 | Connect and sign-in state | `login:<state>`, `organization:<state>`, `refresh:<state>`, `onboarding:<state>`, `redirect:<state>`, `external:<state>`, `webhookUrl:<state>` | 3600 s (`EX 3600`) at `public.integrations.controller.ts:391-400`, `integrations.controller.ts:262-280`, `enterprise.controller.ts:106-112` | Holds the PKCE verifier, the org id, the return URL, and the refresh target between the connect click and the callback. Read and deleted in `no.auth.integrations.controller.ts:63-98` and `300-321`. | The store is per process. A callback that lands on another instance finds nothing and fails with "expired or already used" (*derived*). |
| 3 | Wallet sign-in challenge | `wallet:<publicKey>` | 60 s (`wallet.provider.ts:38`) | One-time challenge for wallet login. | Per process (*derived*). |
| 4 | Account analytics cache | `integration:<org>:<integration>:<days>` | 1 s when `NODE_ENV` is unset or `development`, else 3600 s (`integration.service.ts:524-531`) | Caches the account analytics answer. | The mock ignores `EX`, so entries never expire until restart. Not shared between instances. |
| 5 | Post analytics cache (write only) | `integration:<org>:<post.id>:<date>` | Same rule (`posts.service.ts:381-388`) | Cache write. The read is commented out (`posts.service.ts:365-370`). | Same as row 4. |
| 6 | Upload session (MCP widget) | `uploadSession:<id>` (3600 s, `media.service.ts:239`); `uploadTicket:<ticket>` (600 s, `252-257`); `uploadSessionMedia:<id>` list (`rpush`, `expire` 3600 s, `289-290`) | As listed | Session and ticket checks for the upload widget. | The list and TTLs are not kept. Sessions never expire until restart. |
| 7 | Clipping start lock | `clippingStart:<org>` with `NX`, 15 s, deleted in `finally` (`clipping.service.ts:225`, `232`) | 15 s | Stops two clippings starting at once. | `NX` is ignored and `set` returns `'OK'`, so the lock always succeeds. The lock does nothing. |
| 8 | Clipping widget ticket | `clippingTicket:<ticket>` (`343-348`) | 600 s | Short-lived credential for the widget. | Never expires. |
| 9 | Clipping "report once" flag | `clippingReported:<id>` with `NX`, 24 h (`365-374`) | 24 h | Makes sure only one open widget tells the chat the clips are ready. | `NX` is ignored and `set` returns `'OK'`, so every widget gets `report: true`. *Derived:* duplicate messages. |

### What Postiz does not use Redis for

- **Job queues.** `package.json` has no `bullmq`. No file under `apps/orchestrator` mentions Redis. Scheduled posts run as Temporal workflows (section 2).
- **Pub/sub.** I found no subscribe or publish on Redis. The only `subscribe` hit is an unrelated Nostr relay call.
- **Sessions.** Docs say sessions are JWTs signed with `JWT_SECRET` (`reference.md`). No `express-session` or `connect-redis` in the tree.
- **The `redis` npm package.** Listed in `package.json` (line 221), but no source file imports it.
- **Stale doc claims.** `.github/copilot-instructions.md:8` says "Redis (BullMQ) is used for queues and caching." `reference.md` says Redis is used for "queues, rate limiting, and short-lived caches." Neither matches this pin.

## 2. Is Redis required?

| Source | What it says or does |
| --- | --- |
| `reference.md`, `REDIS_URL` | Marked **Required**, "validated on boot: Postiz will fail to start if they're missing or malformed." |
| `libraries/helpers/src/configuration/configuration.checker.ts:65-79` | Adds an issue when `REDIS_URL` is missing or is not `redis://`. |
| `apps/backend/src/main.ts:104-118` | At boot, issues are logged as warnings only. Nothing throws. |
| `apps/commands/src/tasks/configuration.ts` | `config:check` prints issues and exits. |
| `docker-compose.yaml:13` | `postiz` sets `REDIS_URL`. |
| `docker-compose.yaml:133-134` | `postiz` waits for `postiz-redis` to be healthy. |
| `docker-compose.yaml:153-165` | `postiz-redis` is `redis:7.2`. |
| `docker-compose.dev.yaml:21-24` | Dev Compose runs `redis:7-alpine`, plus RedisInsight. |
| `.env.example:5` | `REDIS_URL="redis://localhost:6379"`. |

**Answer:**

- **To boot:** not required by the code in this pin. Missing `REDIS_URL` only logs a warning.
- **To work correctly:** required for the shipped Compose setup. Without a shared Redis, connect flows break across instances, the throttler fails, and the clipping lock does nothing. This is the same point as the table in section 1.
- **Unverified:** what else fails at boot without Redis. I did not run it.

### Temporal took over the jobs

- `reference.md` says "Since v2.12.0, Postiz uses Temporal for scheduled posts and background workflows." The migration page says the same.
- `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts`, `startWorkflow` (lines 941-979), starts a workflow with ID `post_<postId>` and conflict policy `TERMINATE_EXISTING` (lines 977-979).
- The Compose files run a Temporal stack (`docker-compose.dev.yaml:87-123`; `docker-compose.yaml` from line 177).
- **Unverified:** how Temporal stores its own data. I read only its image names and environment in Compose.

## 3. PostJr: what it uses instead

A grep of the PostJr repo finds no Redis in code. The only hits are `bun.lock` entries for `@redis/*` and `redis`, and docs. Nothing imports them.

| Postiz Redis use | PostJr equivalent | Where |
| --- | --- | --- |
| Connect state, 10 minutes, with the verifier (row 2) | D1 table `oauth_state`. The verifier is encrypted with the state as additional data. The row is taken once with `DELETE ... RETURNING`. Expired rows are swept daily. | `apps/worker/src/oauth.ts:6` (10 min TTL), `:20-35` (save), `:62` (take), `:65` (peek); `apps/worker/src/publisher/cron.ts:116` (sweep) |
| Mastodon app registration cache | D1 table `mastodon_instance`, one row per domain. Registration runs only when the row is missing or the redirect URI changes. The client secret is encrypted. | `apps/worker/src/connect.ts:26-47` |
| Token refresh and publish lease | D1 columns `channel.lock_token` and `lock_until`, taken with one conditional `UPDATE`. Refresh writes are fenced on the lease, so a stale holder cannot overwrite a newer single-use refresh token. | `apps/worker/src/publisher/lease.ts:18-35`; `apps/worker/src/channels.ts:138-159` (fenced save), `:287-300` (`freshCredentials`) |
| API and abuse limits (row 1) | Cloudflare Rate Limiting bindings per workspace: `REQUESTS` 600 a minute, `WRITES` 240 a minute. D1 counters for posts a day, uploads, and daily caps for X, YouTube and Pinterest. | `apps/worker/src/http.ts:82-84`; `infra/alchemy/alchemy.run.ts:98-100` (bindings; the comment says the count is approximate and per Cloudflare location); `packages/domain/src/abuse.ts:6-31`; `apps/worker/src/limits.ts:14-32` |
| Sign-in rate limits | Better Auth `rateLimit` with `storage: "database"`, so the counters are in D1 table `rateLimit`. | `apps/worker/src/auth.ts:192-200`; `apps/worker/migrations/0001_auth.sql:9` |
| Review-link rate limit | D1 table `review_hit`, one row per time slot, incremented on each hit. The daily cron deletes old slots. | `apps/worker/src/review.ts:191`; `apps/worker/src/publisher/cron.ts:117` |
| Analytics cache (rows 4 and 5) | None needed. Metrics are written to D1 on a schedule. The GET endpoint reads D1 and never calls a network. | `docs/architecture.md:67`; `apps/worker/src/metrics.ts` |
| Short-link redirect | D1 table `short_link`. Each visit is one `UPDATE ... RETURNING`, then a 302 with `no-store`. No cache. | `apps/worker/src/short-links.ts:90-101` |
| Scheduled jobs (Temporal in Postiz) | A publish queue `PublishQueue`, a Durable Object alarm per workspace set to the earliest deadline in D1, and a daily cron. D1 is the source of truth. | `infra/alchemy/alchemy.run.ts:70` (queue), `:88` (crons), `:97` (`EVENTS` Durable Object), `:161-165` (consumer); `apps/worker/src/events.ts:64-69`; `docs/architecture.md:11`, `:53` |
| Live updates to open tabs (Postiz has no equivalent in Redis) | `WorkspaceEvents` Durable Object with hibernatable WebSockets | `apps/worker/src/events.ts:69-90` |
| Wallet challenge, clipping locks and flags, upload tickets (rows 3, 6-9) | None. PostJr's social sign-in is GitHub and Google through Better Auth (`apps/worker/src/auth.ts:190`). A grep finds no clipping or upload-ticket code in `apps/worker/src`. | grep |
| Sessions (not in Redis for Postiz) | Better Auth. The config sets no `secondaryStorage`, so sessions default to the database. *Derived from config.* | `apps/worker/src/auth.ts` |

Notes:

- "Freshness-like code" in your brief is ambiguous. I took it as the token freshness check, `freshCredentials` in `channels.ts`. Tell me if you meant another file.
- `docs/architecture.md:100` already says a Durable Object per channel is the next step "if lease contention in D1 ever shows up."

## 4. Would Cloudflare Workers KV help PostJr?

### KV limits (docs dated 2026-10-30)

| Item | Free plan | Paid plan |
| --- | --- | --- |
| Reads | 100,000 a day | 10 million a month, then $0.50 per million |
| Writes to different keys | 1,000 a day | 1 million a month, then $5.00 per million |
| Writes to the same key | 1 a second | 1 a second |
| Deletes | 1,000 a day | 1 million a month, then $5.00 per million |
| List requests | 1,000 a day | 1 million a month, then $5.00 per million |
| Storage | 1 GB | 1 GB, then $0.50 per GB-month |
| Minimum `cacheTtl` | 30 s | 30 s |
| Key size | 512 bytes | 512 bytes |
| Value size | 25 MiB | 25 MiB |

Sources: [limits](https://developers.cloudflare.com/kv/platform/limits/index.md), [pricing](https://developers.cloudflare.com/kv/platform/pricing/index.md). Free-plan daily limits reset at 00:00 UTC.

**Consistency.** KV is eventually consistent. A change is usually visible at the location that made it. Other locations can take up to 60 seconds or more. Missing keys are cached too. Cloudflare's own guidance says write-heavy, Redis-like workloads are not a good fit for KV, and points to Durable Objects ([How KV works](https://developers.cloudflare.com/kv/concepts/how-kv-works/index.md)).

**Workers Free limits that matter here** ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/index.md)): 100,000 requests a day, 10 ms CPU per request, 50 subrequests per request, 6 simultaneous connections. A KV or D1 call counts as a subrequest.

### Cache API and Durable Objects, side by side

| | Workers KV | Cache API (`caches.default`) | Durable Objects (SQLite) | D1 (PostJr today) |
| --- | --- | --- | --- | --- |
| Consistency | Eventual, up to 60 s or more | Per data centre, not replicated. Entries can be evicted. | Strong. One object is single-threaded. | Strong |
| Free-plan write limit | 1,000 a day, all keys | Only `GET`-keyed responses can be stored. No quota on the page I read. | 100,000 rows written a day; 100,000 requests a day; about 1,000 requests a second per object (soft) | Not read (**Unverified** here) |
| Atomic conditional update | No | No | Yes, inside the object | Yes, with conditional SQL (the lease uses this) |
| Cost on Free | Within limits above | No charge listed on the page I read | Free tier above; only SQLite backend on Free | Free tier, 500 MB per database, 5 GB per account, 50 queries per invocation (a `batch()` counts as one) |
| Good for | Read-mostly config | Short-lived read cache per location | Per-key atomic state | Relational state, which PostJr has |

Durable Objects: [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/index.md), [limits](https://developers.cloudflare.com/durable-objects/platform/limits/index.md). Free-plan `setAlarm` is billed as one row written. Cache API: [docs](https://developers.cloudflare.com/workers/runtime-apis/cache/index.md). D1: [limits](https://developers.cloudflare.com/d1/platform/limits/index.md).

### Use by use

| Candidate | PostJr today | KV better? | Why |
| --- | --- | --- | --- |
| Caching analytics answers | Metrics are stored in D1 on a schedule. The API reads D1. | No | The data is already stored. KV would add a second copy with up to 60 s of staleness, and it would share the 1,000 writes a day. |
| Rate limiting | Rate Limiting bindings, plus D1 counters for daily caps | No | A limit needs an atomic count on every request. KV writes are eventual and capped at 1 a second per key, so a limit could be passed across locations. A per-request counter would use the 1,000 daily writes within a very short time. |
| OAuth state | D1 row, taken once with `DELETE ... RETURNING` | No | Single use needs an atomic take. A KV delete can take up to 60 s to reach other locations, so one state could be used twice. Deletes are also capped at 1,000 a day. |
| Sessions | Better Auth in D1 (*derived*) | No | Refreshes write, and sign-out must take effect at once. Reads per request would fit KV, but writes per refresh and immediate revocation would not. |
| Feature flags | None found in PostJr | Yes, if they are added | This is the KV shape: many reads, rare writes. There is no current need, so no code to change today. |
| Cached network rate-limit headers | None stored | No | The headers change on each provider call. That is a write per call, so KV's write cap would break. If needed, store them in D1 with the publication. |
| Mastodon app registrations | D1 `mastodon_instance`, one row per instance (`connect.ts:26-47`) | No | Written once per instance and read on connect. KV would add a second store for an encrypted secret and gain nothing. |
| Short-link redirects | D1 `UPDATE ... RETURNING` per visit (`short-links.ts:94`) | No | Every visit must count a click, and that is a write. KV could serve the code-to-URL lookup, but the write stays in D1, so the redirect is still one D1 statement. KV reads would also be capped at 100,000 a day on Free. |

### Code KV would add

For any use above, KV needs a namespace binding in `infra/alchemy/alchemy.run.ts`, a field in `apps/worker/src/env.ts`, read and write helpers, and handling for stale reads and a 1-second-per-key write rate. That is more code than the D1 or Durable Object paths PostJr already has.

## 5. Recommendation

**Use KV for nothing now.** No candidate use clearly wins.

The numbers that decide it:

- **Free-plan writes:** 1,000 a day across all keys, and 1 a second per key. Any use that writes on each request would run out in minutes at scale.
- **Staleness:** up to 60 seconds. That rules out single-use state (OAuth), immediate sign-out, and leases.
- **Reads:** 100,000 a day on Free. The only use with a read-heavy shape is feature flags, and PostJr has none.

What PostJr already does is the right shape: D1 for strongly consistent state, conditional writes for leases and single-use state, a Rate Limiting binding for request bursts, and a Durable Object for live updates.

Revisit KV if PostJr adds read-many, written-rarely data, such as feature flags or a settings table. If D1 write contention appears, the next step is a Durable Object, as `docs/architecture.md:100` already says.

## 6. Takeaways for PostJr

- **Do not copy Postiz's mock.** Its ignored `EX` and `NX` make failures silent. PostJr has no such fallback, which is correct.
- **Postiz's docs overstate `REDIS_URL`.** It is labelled required and "validated on boot," but in this pin the check only logs.
- **Postiz's Redis work is mostly short-lived state.** PostJr keeps that kind of state in D1 with an expiry column and a sweep. That covers the same ground.

## Unverified

- What Postiz does at boot without `REDIS_URL` (not run).
- The throttler's behaviour with the mock. This is derived from the npm package source and from how it builds its client. The default Redis address was not checked against ioredis docs.
- The `@Throttle` decorators on auth and OAuth routes (`auth.controller.ts:304,316`; `oauth.controller.ts:82,183`) are never reached, because the global guard returns `true` for other URLs (`throttler.provider.ts:14-21`). *Derived from the guard code only.*
- Better Auth's default session storage. *Derived from config.*
- Cache API quota and charges. The pages I read list none. I did not confirm that none exist.
- D1 Free-plan daily rows read and written. Not on the limits page I read.
- How Temporal stores its own data.
- `maxRetriesPerRequest: null` queues commands while Redis is down. This is from the option name, not a run.

## Method notes

- One edit I attempted to `docs/architecture.md` failed (text not found), so the file is unchanged.
- The Postiz archive and the npm package are in `%TEMP%\postiz-pin`. Nothing in the repo changed except this file.
