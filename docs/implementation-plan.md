# PostJr v1 implementation plan

This plan turns the agreed expectations into tasks that a Claude Code session can build and check on its own. Each task names the files it creates, the behavior it adds, and the check that proves it works. Research for this plan was done on 27 October 2026 and checked again on 30 October 2026; the version table at the end lists what was current then.

## Status

Updated 6 November 2026, with the launch network, billing and mail rows updated 13 November 2026. Open work and who owns it: docs/handoff.md.

| Milestone | State |
|---|---|
| 0. Toolchain spike | Done. Findings in docs/spike-notes.md. |
| 1. Sign-in and app shell | Done. Open sign-up, one private workspace per account. GitHub sign-in checked in production on 5 November; Google and same-email linking not yet checked there. |
| 2. Publishing engine | Done. The end-to-end suite covers the failure table. |
| 3. Bluesky and Mastodon | Done. Verified in production, including deletion from the networks. |
| 4. Images | Done, with video (4.5) and automatic alt text (4.2.1). Verified in production and on iPhone Safari. |
| 5. Deploy to Cloudflare | 5.1 and 5.2 done; deploys run only from the owner's machine. 5.3: `e2e/live/check.ts` publishes and deletes live posts by hand, no Playwright project yet. 5.4: `bun run backup` and the Time Travel restore steps (README) built on 6 November; the first real export runs with the next deploy. |
| 6. Threads, Instagram and TikTok | All three built against the fake network (`threads.spec.ts`, `instagram.spec.ts`, `tiktok.spec.ts`) and deployed on 7 November, off until their keys are set; Threads and Instagram also stay "Coming soon" until `META_APPS_LIVE=true` (after Meta's app review). TikTok (6.6) is video only and private until TikTok audits the app, and it is a launch network from 2026-11-13. Photos and inbox drafts came later. TikTok approved the app on 2026-12-23; the audit for public posts was submitted the same day and is waiting for an answer (`docs/networks/tiktok-app-review.md`). |
| 7. X | Built against the fake network (`x.spec.ts`) and deployed on 7 November, off until its keys are set: OAuth 2.0 with PKCE, text, up to 4 images with alt text, video in segments, reconcile from the timeline, deletion, weighted counting and the cost label. X went live in production on 2026-11-12 and is a launch network from 2026-11-13. |
| 8. API keys and MCP | Done. MCP uses Cloudflare's official stateless handler. |
| 9. Polish | Partly done: several accounts per network with Reconnect that refuses another account (`multi-account.spec.ts`) built on 7 November; master key rotation (`J_POST_MASTER_KEY_PREVIOUS`, re-sealed by the daily run, `key-rotation.spec.ts`) built on 7 November; reconnect banner, empty and error states, live queue updates. README setup is written. Account deletion, post and draft deletion, and batch posting and deleting (web, REST, MCP) built on 6 November, deployed on 7 November (`7b03557`). Password reset and email verification built on 6 November behind `MAIL_FROM`, `SMTP_USER` and `SMTP_PASSWORD` (Gmail SMTP over a TCP socket, `apps/worker/src/mail.ts`). |
| Async publishing | Done. Channels publish concurrently, each publication settles on its own, networks that finish later are parked and resumed, and open tabs update as each result lands. |

## What v1 is

PostJr v1 is a scheduler that one person, the owner, uses for their own social accounts. The owner writes a post once, adjusts it per network, attaches images, picks a time, and PostJr publishes it from Cloudflare without any browser open. The owner can do the same from a script or an AI agent through a REST API and an MCP server.

v1 is done when all of these hold:

1. The owner signs in, connects real Bluesky and Mastodon accounts, schedules a text post with images, closes the tab, and later sees the published post URLs in PostJr.
2. The same flow works for Threads, Instagram and X.
3. The same flow works from `curl` with an API key and from an MCP client.
4. The deployed instance runs on a `workers.dev` hostname, and the local instance runs on Cloudflare's local runtime with the same code.
5. The end-to-end suite passes, including the failure cases listed under milestone 2, and saves screenshots and receipts.

Bluesky and Mastodon with text and images is the first point where v1 is useful. The plan marks it as the core gate (end of milestone 4). Everything after it extends a working product.

## Decisions

These came from the questions asked before planning. They are fixed for v1 unless the owner changes them.

| Topic | Decision |
|---|---|
| Users | Open sign-up, with one private workspace per account. |
| Sign-in | Better Auth with browser-derived password keys, passkeys, GitHub, and Google. |
| Database | Cloudflare D1 for everything, including auth tables and the publish queue state. |
| Hosting | Local through `alchemy dev`, and Cloudflare Workers on `workers.dev` on the Free plan. No custom domain yet. |
| Publisher | Worker-native. A Durable Object alarm per workspace claims due rows in D1 at their time (a daily Cron Trigger does maintenance) and sends them to a Cloudflare Queue. The queue consumer publishes channels concurrently, and each publication settles on its own. |
| Live updates | A Durable Object per workspace pushes each publication change to open browser tabs over a hibernating WebSocket. |
| Media | Text, images and video. All processing (resize, crop, trim, compress) runs in the browser; Mediabunny for video. |
| Networks, in order | Bluesky, Mastodon, Threads, Instagram, TikTok, X. |
| Skipped networks | LinkedIn, YouTube. Reasons are under "Out of scope". Both were added after v1 and are live: LinkedIn profiles and YouTube Shorts (`docs/networks/youtube.md`). |
| Agent access | REST API with API keys; the web app, the CLI and the MCP server are clients of that one API (`docs/one-api-many-clients.md`). |
| Stack | Solid 2, Effect 4, Alchemy 2 beta, all pinned exactly. |
| UI bar | Clean and usable. Tailwind and native HTML elements, no component library. |
| Builder | Claude Code sessions, one milestone or less per session. |
| Timeline | No fixed date. The plan is ordered so each milestone leaves a working product. |

## Changes from the earlier architecture docs

The docs in this PR first described PostgreSQL, a long-lived container publisher, and Docker Compose as the first target. The owner chose a Cloudflare-native v1 instead. These are the consequences.

- D1 has no interactive transactions. Every multi-statement write uses `db.batch()`, which D1 runs atomically. A publication is claimed with one conditional `UPDATE ... RETURNING`. D1 serializes writes per database, so two concurrent claims cannot both win.
- The publisher is three Worker handlers in one Worker (cron, queue consumer, HTTP) instead of a container. Text and image posts fit inside the queue consumer's 15-minute wall-clock limit. Video would need a Cloudflare Container later.
- Self-hosting means running PostJr in your own Cloudflare account. A Postgres and Docker profile is deferred until after v1 and would sit behind the same domain code.
- Effect 4 is stable now (4.0.0 shipped on 1 October 2026), so the earlier rule about keeping Alchemy on a separate Effect major is gone. The whole workspace uses one pinned `effect` version.
- There is no Alchemy 1.x. The pre-2.0 line is 0.94.0, which stopped receiving releases in August 2026. Pinning the 2.0 beta exactly is the hedge, not a fallback to an older line.
- The Worker is a plain module (`fetch`, `scheduled`, `queue`) with bindings declared in the Alchemy stack. Alchemy's Effect-native Worker form would tie application code to Alchemy's beta runtime, so only `infra/alchemy` imports Alchemy.
- The MCP server uses Cloudflare's official stateless handler (`createMcpHandler` from `agents/mcp/server`) over the MCP SDK v2. Under workerd the SDK validates with a JSON Schema validator that generates no code, so it runs on Workers without a Durable Object.
- Web, CLI and MCP call the API through `@postjr/client`, which derives each call from the HttpApi contract. That puts the Effect runtime in the browser bundle; the owner accepted the cost (about +67 kB gzip on the main chunk, `docs/one-api-many-clients.md`, step 6).
- Channels publish concurrently. A lease row in D1 per channel keeps one channel's provider calls and single-use token refreshes from overlapping across invocations. A Durable Object per channel is the upgrade if lease contention ever shows up.

## Repository layout

```
apps/
  cli/                 Bun CLI over @postjr/client
  web/                 Solid 2 SPA, built by Vite into apps/web/dist
  worker/              The one Cloudflare Worker: HTTP, cron, queue consumer
    src/
      index.ts         Worker entry: fetch, scheduled, queue
      http.ts          Effect HttpApi handlers for /v1
      mcp.ts           MCP tools, each calling one /v1 endpoint through @postjr/client
      publisher/       claim, consume, sweep, reconcile, refresh
      db/              D1 service and query functions
      media/           R2 storage, upload checks, presigned URLs
      crypto/          credential encryption
    migrations/        Numbered .sql files, applied by Alchemy and by the e2e setup
packages/
  client/              Typed client derived from the HttpApi, shared by web, CLI and MCP
  domain/              Pure code shared by web and worker
    src/
      api.ts           HttpApi definition (groups, endpoints, schemas, errors)
      text/            Per-network text counting and facet detection
      networks.ts      Capability table per network
      publication.ts   Publication state machine as pure functions
      errors.ts        Tagged error types
  image/               Image helpers shared by web and worker
  providers/           One adapter per network plus the fake adapter
infra/
  alchemy/
    alchemy.run.ts     Stack definition for dev and prod stages
e2e/
  playwright.config.ts
  fake-provider.ts     Bun HTTP server that records receipts
  specs/               End-to-end specs
  live/                Scripted checks against real disposable accounts
docs/
```

Four workspace packages plus the infra package. The worker owns its database code because nothing else touches D1. The domain package does no I/O; the client package does only the HTTP calls the contract defines.

## Pinned versions

Install every package by exact version with `bunfig.toml` set to `[install] exact = true`. Keep shared versions in a root `catalog`. These were the current versions on 27 to 30 October 2026.

| Package | Version | Note |
|---|---|---|
| bun | 1.4.4 | Runtime for scripts and the fake provider |
| typescript | 7.0.2 | Native compiler; `baseUrl` is removed in 7, use package `exports` |
| solid-js, @solidjs/web | 2.0.4 | Stable since 2.0.0 (2026-11-17); stores live in `solid-js`; JSX types come from `@solidjs/web`. `patches/` adds one fix to `@solidjs/signals` 2.0.4 from Solid's main branch (solidjs/solid#5657): without it a page can keep its first, empty lists for good. 2.0.6 does not have the fix; drop the patch when upgrading to a release that does, with `e2e/specs/live.spec.ts` passing |
| @solidjs/vite-plugin | 3.0.1 | Replaces `vite-plugin-solid` |
| @solidjs/router | 2.0.1 | Config routes, plain `<a>` links, `query` with async `createMemo` |
| vite | 8.3.5 | |
| tailwindcss, @tailwindcss/vite | 4.3.4 | Custom classes use `@utility` |
| effect | 4.1.2 | HttpApi at `effect/http-api`, HTTP at `effect/http`; Alchemy beta.85 needs 4.1 or later |
| alchemy, @alchemy.run/cloudflare | 2.0.0-beta.85 | `latest` tag; read CHANGELOG before any bump |
| better-auth, auth, @better-auth/passkey | 1.7.17 | Keep all equal; `auth` is the schema generator |
| @cloudflare/workers-types | 5.20261104.1 | |
| ulid | 3.0.2 | Sortable text ids |
| @playwright/test | 1.64.1 | Runs on Node 22.12 or newer |
| mediabunny, @mediabunny/aac-encoder | 1.65.2 | Keep equal; released in lockstep. Browser only, loaded lazily. MPL-2.0: unmodified use is fine |
| @effect/tsgo, oxlint, oxlint-tsgolint | 0.67.4, 1.91.0, 7.0.2006 | Effect language service and its Oxlint rules (`bun run lint`). Upgrade together: each @effect/tsgo release supports specific oxlint, oxlint-tsgolint and TypeScript versions, and checks them |
| twitter-text, @types/twitter-text | 3.1.0, 3.1.10 | e2e only: the fake X API judges post text with it, independently of PostJr's own counter (`xLength`), which is not bundled because the package is from 2020, pulls core-js and twemoji-parser, and its regexes cost milliseconds to compile |

Better Auth's Solid client (`better-auth/solid`) requires Solid 1 and imports a subpath Solid 2 removed. Use `better-auth/client` with a small bridge (task 1.4).

## Architecture

### Request routing

One Worker serves everything on one origin, so cookies work without CORS.

| Path | Handler |
|---|---|
| `/api/auth/*` | Better Auth handler |
| `/v1/*` | Effect HttpApi |
| `/mcp` | MCP server, Streamable HTTP |
| anything else | Static assets from `apps/web/dist`, with single-page-application fallback |

Static assets are configured with `not_found_handling: "single-page-application"` and `run_worker_first: ["/api/*", "/v1/*", "/mcp"]`. Without `run_worker_first`, OAuth callbacks arrive as browser navigations and get `index.html` instead of the Worker.

### Cloudflare resources

| Resource | Binding | Purpose |
|---|---|---|
| Worker | none | HTTP, cron, queue consumer |
| D1 database | `DB` | All data |
| R2 bucket | `MEDIA` | Uploaded images and videos, already processed in the browser |
| Workers AI | `AI` | Vision captions for images without an embedded photo caption |
| Queue | `PUBLISH_QUEUE` | Publish, check, reconcile, refresh and health jobs |
| Durable Object | `EVENTS` | `WorkspaceEvents`, one per workspace: browser WebSockets for live updates |
| Images | `IMAGES` | Reading dimensions and resizing AI description inputs |
| Cron Trigger | none | `17 4 * * *` (daily maintenance, with the weekly media sweep, due when 7 days have passed since the last, recorded in `maintenance_task`; publishing and feed checks run on Durable Object alarms) |

v1 targets the Workers Free plan. Its limit is 10 ms of CPU per invocation; time spent waiting on the network, D1, R2 or the Images binding does not count. Better Auth's scrypt took 112–121 ms of CPU on the first deploy. Password sign-in now runs PBKDF2 in the browser and only a keyed HMAC in the Worker. Passkeys avoid password hashing. Both remove the slow server hash. In production, password sign-in then measured 34 ms of CPU on a fresh isolate and 14 ms warm; a refused raw password, which hashes nothing, took 8 ms, so most of what remains is Better Auth's own request handling.

### Data model

All ids are ULIDs stored as text. All times are integer milliseconds since the Unix epoch in UTC. Booleans are integers. JSON columns hold JSON text. Every application table carries `workspace_id`.

Better Auth owns `user`, `session`, `account`, `verification`, `rateLimit` and `passkey`. Migration `0004_passkey.sql` adds the passkey plugin's table and indexes without changing applied migrations. Because Better Auth already uses the name `account`, PostJr calls a connected social account a channel.

```sql
-- 0002_core.sql (0001 is the generated Better Auth schema)
CREATE TABLE workspace (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE workspace_member (
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  user_id TEXT NOT NULL REFERENCES user(id),
  role TEXT NOT NULL CHECK (role IN ('owner')),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE mastodon_instance (
  domain TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  client_secret_ct BLOB NOT NULL,
  redirect_uri TEXT NOT NULL,
  config_json TEXT NOT NULL,
  config_fetched_at INTEGER NOT NULL
);

CREATE TABLE channel (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  network TEXT NOT NULL CHECK (network IN ('fake','bluesky','mastodon','threads','instagram','x')),
  external_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  display_name TEXT,
  avatar_url TEXT,
  instance_domain TEXT REFERENCES mastodon_instance(domain),
  credentials_ct BLOB NOT NULL,
  access_expires_at INTEGER,
  refresh_expires_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('active','needs_reconnect','disconnected')),
  last_checked_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (workspace_id, network, external_id)
);

CREATE TABLE oauth_state (
  state TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  network TEXT NOT NULL,
  instance_domain TEXT,
  verifier_ct BLOB NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE media_asset (                 -- as rebuilt by 0006_video.sql
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  kind TEXT NOT NULL CHECK (kind IN ('image','video')),
  r2_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  duration_ms INTEGER,                     -- video only
  sha256 TEXT,                             -- images only; hash after location stripping
  description TEXT,                        -- photo caption or generated alt text
  created_at INTEGER NOT NULL,
  UNIQUE (workspace_id, sha256)
);

CREATE TABLE post (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  body TEXT NOT NULL,
  media_json TEXT NOT NULL DEFAULT '[]',   -- [{assetId, alt}]
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE post_variant (
  post_id TEXT NOT NULL REFERENCES post(id),
  channel_id TEXT NOT NULL REFERENCES channel(id),
  body TEXT,                               -- NULL means use post.body
  media_json TEXT,                         -- NULL means use post.media_json
  settings_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (post_id, channel_id)
);

CREATE TABLE publication (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  post_id TEXT NOT NULL REFERENCES post(id),
  channel_id TEXT NOT NULL REFERENCES channel(id),
  revision INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,             -- final text, media keys, alt text, settings
  due_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN
    ('scheduled','claimed','publishing','published','failed','unconfirmed','cancelled')),
  claim_token TEXT,
  lease_until INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  external_id TEXT,
  external_url TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX publication_due ON publication (due_at) WHERE state = 'scheduled';
CREATE INDEX publication_lease ON publication (lease_until) WHERE state IN ('claimed','publishing');
CREATE UNIQUE INDEX publication_live ON publication (post_id, channel_id)
  WHERE state IN ('scheduled','claimed','publishing','unconfirmed');

CREATE TABLE publish_attempt (
  id TEXT PRIMARY KEY,
  publication_id TEXT NOT NULL REFERENCES publication(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  provider_ref TEXT,                       -- e.g. Bluesky rkey, Meta container id
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  outcome TEXT CHECK (outcome IN ('published','rejected','retryable','ambiguous','reconciled')),
  http_status INTEGER,
  provider_code TEXT,
  detail TEXT
);

CREATE TABLE api_key (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,                    -- first 8 characters, shown in the UI
  hash TEXT NOT NULL UNIQUE,               -- SHA-256 of the full key, hex
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
```

A post holds content. A publication is one post revision going to one channel at one time. Editing or rescheduling a scheduled post writes the new snapshot, time and revision into its waiting publications, which keep their ids, in the same `db.batch()` as the post's own update. Only a publication that was never tried changes in place: one with an attempt, a sent part or a failure is cancelled and a new one is inserted. The partial unique index `publication_live` makes a second live publication for the same post and channel impossible.

### Publication states

| State | Meaning | Next states |
|---|---|---|
| `scheduled` | Waiting for `due_at`; an edit or a reschedule changes it in place until its first attempt | `claimed`, `cancelled` |
| `claimed` | The workspace alarm (or a post-now request) took it and sent a queue message | `publishing`, `scheduled` (lease expired before any attempt) |
| `publishing` | An attempt row exists and the provider call may have happened | `published`, `failed`, `scheduled` (retryable), `processing`, `unconfirmed` |
| `processing` | The network accepted the work and finishes it later; a check is queued | `publishing` (a check takes it), `failed` (processing error or gave up on media), `unconfirmed` (gave up after the network committed the post) |
| `published` | The provider confirmed; `external_id` and `external_url` are set | none |
| `failed` | The provider rejected it permanently, or attempts ran out | none (the owner can duplicate the post) |
| `unconfirmed` | The outcome is unknown and reconciliation could not settle it | `published`, `scheduled`, `cancelled` by the owner or by reconciliation |
| `cancelled` | The owner cancelled it or removed its account from the post, or a save replaced it after it was tried or failed | none |

Every SQL update that changes `state` checks the current state, and the claim token where there is one, in its `WHERE` clause. A late or duplicate message therefore cannot move a row it no longer owns. The SQL is the only place transitions are enforced; a second copy in TypeScript would drift.

### Publishing flow

Each workspace's Durable Object alarm runs at the earliest deadline in D1 (a due post, a lease end, an overdue check, a stalled deletion, a due RSS feed check), sweeps and claims for that workspace, checks its due feeds, and arms the next one (`apps/worker/src/publisher/due.ts`, `events.ts`). A request that creates a deadline arms the alarm before it commits (`armBefore`), so a commit is never left without its wake-up, and a failing alarm tries again a minute later instead of giving up; the publisher's own transitions arm through the live-events RPC they already make, covered meanwhile by the alarm already set at the claim's lease. Nothing polls. The daily cron (`MAINTENANCE_CRON`) refreshes tokens, checks channels, reconciles posts that need review, and re-arms every workspace as a last resort; e2e runs fire the same catch-up without maintenance at a chosen `scheduledTime`.

1. Claim. One statement takes up to 25 due rows:
   ```sql
   UPDATE publication
   SET state = 'claimed', claim_token = ?1, lease_until = ?2 + 900000, updated_at = ?2
   WHERE id IN (SELECT id FROM publication WHERE state = 'scheduled' AND due_at <= ?2
                ORDER BY due_at LIMIT 25)
   RETURNING id, claim_token;
   ```
   It selects `due_at <= now`, not "due this minute", so a late alarm still claims everything that came due.
2. Enqueue. `env.PUBLISH_QUEUE.sendBatch` with one `{ kind: "publish", publicationId, claimToken }` message per row, awaited inside the handler. If the send fails, the rows stay `claimed` and step 3 releases them after the lease ends.
3. Sweep. Rows in `claimed` with an expired lease go back to `scheduled`. No attempt started for them, so this is safe. Rows in `publishing` with an expired lease move to `unconfirmed` and get a `reconcile` message, because their provider call may have happened.
4. Maintenance, at minute 0 of each hour only. Send `refresh` messages for channels whose tokens expire within 7 days, and `health` messages for channels not checked in 24 hours.

The queue consumer takes batches of up to 4 messages (`maxWaitTimeMs` 0, so a lone message, such as "Publish now", is delivered at once instead of waiting a second for company; `maxRetries` 5) and leaves concurrency to Queues autoscaling. Four messages keep a batch under the Free plan's 50 external subrequests per invocation. In `apps/worker/src/publisher/consume.ts`, `consumeBatch` groups a batch by channel, runs the groups concurrently and each group's messages in order. Every message settles on its own: it is acked as soon as its work commits, retried alone if it hits a defect, and announced to open tabs. One slow or failing channel cannot hold up or fail the others.

Every message except `health` runs under the channel's lease: a conditional `UPDATE channel SET lock_token, lock_until` that only one invocation can win, released by token on success, failure or interruption. Refreshed credentials are saved only while the lease is still held, so an expired holder can never overwrite a newer single-use refresh token. A message that finds the channel busy retries after 10, 20, 30, 40 and 50 seconds, which outlasts a lease left by a crashed invocation, then gives up and leaves the work to the sweep.

Each message has a 90-second budget, and each provider call 60 seconds. A provider call that runs out of time counts as ambiguous and goes through reconciliation. The channel lease lasts 120 seconds and a publication's lease 5 minutes, so a live consumer never outlasts either.

For a `publish` message:

1. Load the publication. If its state is not `claimed` or its claim token differs, stop. This handles duplicate delivery.
2. In one `db.batch()`, set the publication to `publishing` where its state is `claimed` and the token matches, and insert a `publish_attempt` row with a new ULID as the idempotency key only if that update moved the row.
3. Load and decrypt the channel credentials. Refresh them first if the access token expires within 10 minutes.
4. Call the adapter's `publish` with the snapshot, the image bytes or a video stream, and the idempotency key.
5. Record the result in one `db.batch()`:
   - Done: `published`, with external id and URL.
   - Wait: `processing`, with `next_check_at`, `give_up_at` (set by the attempt's first wait only) and the provider ref on the attempt. A `check` message is sent with that delay. No worker waits on the network.
   - Rejected permanently: `failed`, with the provider's code and message.
   - Rate limited: back to `scheduled` at the provider's reset time or by backoff, until `attempt_count` reaches 5, then `failed`.
   - Unauthorized: `failed` for this publication, and the channel moves to `needs_reconnect`.
   - Ambiguous (timeout, dropped connection, 5xx): `unconfirmed`, then reconcile at once.
6. Reconcile. Found means `published`. Proven absent means back to `scheduled` for a new attempt. Unknown means it stays `unconfirmed` and the UI shows it under "Needs review", where the owner can paste the live URL, retry anyway, or cancel. PostJr never retries automatically out of `unconfirmed`.

A `check` message is fenced on `check_count`, so a duplicate does nothing. It moves the row from `processing` to `publishing` under a lease before calling the adapter's `resume`, because resume may make the final, non-idempotent publish call; a crash then goes through the usual lease sweep and reconciliation. Past `give_up_at` the publication fails (media phase) or becomes unconfirmed (post phase). The workspace alarm's sweep re-sends checks that are more than a minute overdue, which covers lost messages and waits longer than the 15-minute queue delay PostJr uses.

Backoff for retryable errors is `min(30 s × 2^(attempt − 1), 30 min)`, with ±20% jitter, or the provider's reset time when it sends one. The wait is stored in `due_at` or `next_check_at`, never slept inside an invocation.

The queue is a delivery mechanism, not state. Local dev runs an in-memory queue that loses messages on restart. That is acceptable because every message can be rebuilt from D1 by the sweep.

### Provider contract

`packages/providers` exports one adapter per network. Each adapter is an object with this shape, written with Effect so errors are typed:

```ts
interface Adapter {
  network: Network
  connect: PasswordConnect | OAuthConnect
  publish(input: PublishInput): Effect<Step, PublishError>        // Done | Wait
  resume?(input: ResumeInput): Effect<Step, PublishError>         // one status check, never sleeps
  reconcile(input: ReconcileInput): Effect<Reconciled, never>   // Found | Absent | Unknown
  refresh?(credentials: Credentials): Effect<Credentials, RefreshError>
  health(credentials: Credentials): Effect<HealthResult, never>
}

type PublishError =
  | Rejected        // permanent; carries provider code and message
  | RateLimited     // carries retryAt when the provider sends it
  | Unauthorized    // token revoked or expired beyond refresh
  | Ambiguous       // the request may have been applied
```

Adapters use `fetch` directly. An adapter never touches D1 or R2; the consumer passes in everything it needs, including a `saveProviderRef` callback that stores a provider reference (a Bluesky rkey, a Meta container id) on the attempt row before the risky call. Every adapter reads its base URL from configuration so the end-to-end suite can point it at the fake provider.

The capability table in `packages/domain/src/networks.ts` drives composer validation and server validation from the same data.

| Network | Text limit | Counting | Images | Required media | Idempotency | Reconcile |
|---|---|---|---|---|---|---|
| Bluesky | 300 graphemes and 3000 bytes | `Intl.Segmenter` graphemes | 4, JPEG or PNG, keep at 976 KB or less | No | `createRecord` with a client TID rkey; a second create with that key cannot make a second post | `getRecord` by rkey |
| Mastodon | From `/api/v2/instance`, 500 on stock servers | Graphemes, each URL counts 23 | From instance, 4 on stock servers | No | `Idempotency-Key` header, honored for 1 hour | Re-send with the same key within the hour; after that, list recent statuses |
| Threads | 500 | Characters, emoji count as UTF-8 bytes | Up to 20 in a carousel, JPEG or PNG, 8 MB | No | None | Container status, then list recent posts |
| Instagram | 2200, 30 hashtags, 20 mentions | Characters | 1, or 2 to 20 in a carousel, JPEG only, 8 MB, aspect 4:5 to 1.91:1 | Yes | None | Container status, then list recent media |
| X | 280 weighted, one cashtag | twitter-text v3: URLs (bare domains too) count 23, emoji and CJK count 2 | 4 (JPEG, PNG, WebP), 5 MB; or 1 video | No | None; duplicate text returns 403 | `GET /2/users/:id/tweets` with `start_time`, matched by media key or normalized text |

### Credentials

Provider tokens are encrypted with AES-256-GCM through WebCrypto (`crypto.subtle`) inside the Worker. The key is the `J_POST_MASTER_KEY` secret: 32 random bytes, base64. The Worker refuses to serve `/v1` or run the publisher if the secret is missing or the wrong length.

The stored value is `version (1 byte) | key id (4 bytes) | IV (12 bytes) | ciphertext with tag`. The additional authenticated data is `workspace_id|channel_id|field`, so a ciphertext copied to another row fails to decrypt. Decryption happens only in `apps/worker/src/crypto`, called by the publisher and the connect handlers. API responses never include credentials.

### Authentication

Better Auth runs with `database: env.DB`. It detects the D1 binding and uses its built-in D1 dialect with transactions off. No adapter package is needed. Configuration:

- `baseURL` and `secret` from Worker vars and secrets.
- Password clients use `packages/domain/src/password.ts`. The key is unpadded base64url of 256-bit PBKDF2-HMAC-SHA256 with 600,000 iterations. The password is UTF-8 after NFKC normalization. The salt is SHA-256 of UTF-8 `j-post/password/v1\u0000${origin}\u0000${email.trim().toLowerCase()}`. The separators are NUL bytes. The browser uses `location.origin`, which must equal `APP_URL`. The public, deterministic salt separates users and instances without a lookup or account-enumeration endpoint.
- The Worker accepts only 43-character base64url password keys. It stores `jp1$` plus unpadded base64url HMAC-SHA256 of the UTF-8 key. The HMAC key comes from HKDF-SHA256 of UTF-8 `BETTER_AUTH_SECRET`, with an empty salt and info `j-post password pepper v1`. It is imported lazily once per auth instance and reused for the isolate. Workerd's `crypto.subtle.timingSafeEqual` compares hashes. Other hash versions fail verification. There are no legacy production password accounts to migrate.
- A derived key is a replayable password equivalent. Keep HTTPS, session protections and rate limits; never log or store it in the browser. A database-only leak cannot check guesses without the pepper. A leak of both the database and pepper still requires PBKDF2 per password guess. A compromised browser or server can capture a usable key, and this design does not prevent phishing. The server cannot enforce raw-password strength, so the form keeps its eight-character minimum. Changing `APP_URL` or `BETTER_AUTH_SECRET` invalidates password sign-in; preserve both or plan account recovery first.
- Malformed sign-up keys return 400 `PASSWORD_KEY_REQUIRED`. A before hook makes malformed sign-ins return the normal 401 `INVALID_EMAIL_OR_PASSWORD`, including missing accounts. The hash callback also throws a readable `APIError` on malformed input. Verification returns false for malformed keys or old hashes. Better Auth 1.7.17 calls `password.hash` before user creation in `src/api/routes/sign-up.ts`; `src/api/routes/sign-in.ts` calls `hash` for missing accounts and maps a false `verify` result to 401. These are the installed package's `dist/api/routes/sign-up.mjs` and `sign-in.mjs`.
- The official `@better-auth/passkey` 1.7.17 plugin uses `rpID: new URL(APP_URL).hostname`, `rpName: "PostJr"` and `origin: APP_URL`. Signed-in users add, list and delete passkeys in Settings. Sign-in has a separate passkey button. Registration requires a fresh session by the plugin's default. Passkeys are tied to the hostname; use `localhost`, not `127.0.0.1`, for local testing.
- Email and password, GitHub and Google all allow sign-up. Account linking trusts GitHub and Google and keeps Better Auth's default requirement that the existing local email be verified. This prevents account pre-hijacking through password sign-up. Verification mail (when `MAIL_FROM`, `SMTP_USER` and `SMTP_PASSWORD` are set) only verifies when its link is opened while signed in to that account, and a password reset on an unverified account removes its passkeys and API keys before verifying it. Social sign-in to an unverified password account is refused with `account_not_linked`, shown on the sign-in page.
- `rateLimit: { enabled: true, storage: "database" }`, with the client IP read from `cf-connecting-ip`. `/get-session` is exempt: it takes no guessable secret, and every page load asks it.
- `advanced.database.validateSchema: false`, to avoid a known hang in Workers isolates (Better Auth issues 11651 and 10315). Upgrade and drop the setting once fixes ship.
- Every user creation also creates a private workspace and its owner membership.

Every `/v1` handler resolves the caller either from the Better Auth session cookie or from an `Authorization: Bearer jp_...` API key, and then scopes every query to that workspace.

GitHub allows one callback URL per OAuth app, so the owner creates two GitHub apps, one for local and one for production. Google allows several redirect URIs on one client.

### Media

Resizing and transcoding happen in the owner's browser. Location stripping runs in the browser first, then in the Worker on upload and publication. The server pass covers API-key uploads and old originals. `@postjr/image/metadata` scans container headers without decoding pixels or samples. It preserves EXIF Orientation and all video sizes and offsets. Malformed metadata passes unchanged; video metadata above 16 MB also passes unchanged with one warning per stream. These availability fallbacks are exceptions to the privacy guarantee.

1. **Images.** `packages/image` (`@postjr/image`) exposes `encodeJpeg(bitmap, { crop, maxSide, quality })`, which returns the encoded Blob and dimensions. The caller owns the decoded bitmap and closes it after its quality attempts. Decoding with EXIF orientation, cropping and resizing use native `createImageBitmap` calls, followed by one canvas draw and one encode. The composer re-encodes every still image as JPEG, caps the long side at 2048 px and steps quality down until the file is at most 976 KB. A fitting GIF keeps its animation and has its XMP blanked in place.
2. **Video.** The composer uses Mediabunny (1.65.2, MPL-2.0, lazily loaded) to trim, crop and compress to H.264 and AAC in MP4, long side at most 1920 px and short side at most 1080 px (`VIDEO_TARGET`), without upscaling and with even dimensions. The editor keeps the original frame rate up to 60 fps by default, or can encode at 30 fps. An unedited MP4 or QuickTime file with a long side up to 1920 px and within the size limit is remuxed without tags, then passed through the byte-level sanitizer. This also covers HEVC phone video that a browser cannot decode; the networks transcode it. Edits transcode both tracks rather than copying, because a copy-trim leaves a lead-in hidden behind an MP4 edit list that network pipelines may not honor. While processing and uploading, the composer requests a screen wake lock. If work fails after the page was hidden, it waits until visible and retries up to twice. Chromium has no AAC encoder, so `@mediabunny/aac-encoder` is registered when `canEncodeAudio("aac")` is false.
3. **Upload.** `POST /v1/media` takes the raw file. Images (JPEG, PNG, WebP, GIF, at most 20 MB and 12,000 px a side) are read with `env.IMAGES.info()`, stripped of location, and deduplicated by the stored bytes' SHA-256. Videos (MP4 or QuickTime, at most 95,000,000 bytes) stream from the request into R2 by a native pipe. The Worker then reads the top-level box headers and metadata boxes with range requests; only a video that carries location is copied through the sanitizer into a new key (about 25 ms of CPU per MB in production, so it is meant for raw phone video from API clients). The client states display width, height and duration in `x-media-*` headers. The networks validate again on upload.
4. **Rules.** One post carries up to 4 images or one video on its own (Bluesky, Mastodon and X all forbid mixing). `validateVariant` checks every target's limits against the stored files when the post is scheduled, and the composer runs the same check as you type.
5. **Publishing.** Images are read whole and stripped again. A video is opened as a fresh R2 stream per attempt and passed on with a known length (`FixedLengthStream`), so it never enters JavaScript. Stored videos are already clean. Mastodon gets a hand-built multipart body, since `FormData` would need the whole file as a Blob.
   - Bluesky: a service-auth token from the user's PDS (`aud` the PDS host, `lxm` `com.atproto.repo.uploadBlob`, 30 minutes), `app.bsky.video.uploadVideo` on `video.bsky.app`, then `getJobStatus` every 5 s through the Wait/resume path, and `createRecord` with `app.bsky.embed.video` once the job has a blob. The record key is chosen and saved before the upload, as for image posts.
   - Mastodon: `POST /api/v2/media` with the streamed file, then the existing 202 → Wait → `GET /api/v1/media/:id` path, checked every 10 s for up to 30 minutes.
6. Alt text is required at publication. The composer fills it from a photo caption or background model call; API and MCP clients can omit it and the server resolves it before saving.
7. Threads and Instagram download media from a public URL: an expiring `/v1/public-media/` link the Worker seals with the master key and serves itself (`apps/worker/src/public-media.ts`), with images stripped of location again. Real checks work only on the deployed instance, because Meta's servers cannot reach a local Worker. Instagram needs an aspect ratio between 4:5 and 1.91:1; the composer's crop presets cover it.

Network limits PostJr applies (from the lexicons, Mastodon source and `/api/v2/instance`, November 2026):

| Network | Images | Video |
|---|---|---|
| Bluesky | 4, at most 976 KB each (the lexicon allows 2 MB; self-hosted PDSes may still enforce 1 MB) | 1 alone, 300 MB, 10 minutes |
| Mastodon | instance `max_media_attachments`, `image_size_limit` | 1 alone, `video_size_limit` (99 MB default), `video_matrix_limit` (3840×2160 default) |
| Instagram | 4 (Meta takes 20), JPEG only, 8 MB, aspect 4:5 to 1.91:1; one is required | 1 alone as a Reel, 95 MB (the upload cap; Meta takes 300 MB), 3 s to 15 minutes |
| Test network | 4, 5 MB | 1 alone, 50 MB, 1 minute, 1920×1080 |

### API

The HttpApi definition lives in `packages/domain/src/api.ts` and is the single source for the Worker handlers, the web client and the OpenAPI document. Errors are tagged Schema classes with an HTTP status.

| Method and path | Purpose |
|---|---|
| `GET /v1/me` | Current user and workspace, and whether the email is verified |
| `GET /v1/channels` | Connected channels with status |
| `POST /v1/channels/bluesky` | Connect Bluesky with handle and app password |
| `POST /v1/channels/mastodon/connect`, `POST /v1/channels/oauth/:network/connect` | Start a connect; returns the provider URL |
| `GET /v1/channels/mastodon/callback`, `GET /v1/channels/oauth/:network/callback` | Connect callbacks; redirect to the channels page |
| `POST /v1/channels/:id/reconnect` | Start signing a channel in again; returns the provider URL |
| `POST /v1/channels/:id/check` | Run a health check now |
| `DELETE /v1/channels/:id` | Disconnect; cancels its live publications |
| `POST /v1/media` | Upload an image |
| `GET /v1/media/:id` | Image metadata and a short-lived preview URL |
| `GET /v1/media/:id/file` | The stored file, with byte ranges |
| `POST /v1/media/:id/describe` | Read the saved caption or generate alt text; video accepts an optional JPEG frame |
| `GET /v1/posts`, `POST /v1/posts` | List and create posts; create accepts optional `id` and `schedule` |
| `GET /v1/posts/:id`, `PATCH /v1/posts/:id` | Read and edit; update accepts optional `expectedRevision` and `schedule` |
| `POST /v1/posts/:id/schedule` | Body: `channelIds` and optional `dueAt` in UTC ms or `at` (ISO 8601 with an offset or Z), at most one; omit both to publish now |
| `POST /v1/posts/:id/cancel` | Cancel live publications |
| `DELETE /v1/posts/:id` | Delete a post or draft with its scheduled publications; 409 while a copy is live on a network (a TikTok copy until it is marked deleted) or still publishing |
| `POST /v1/posts/bulk` | Create and optionally schedule up to 20 posts; each item succeeds or fails on its own (`{index, post}` or `{index, error}`), and client ids make retries safe |
| `POST /v1/posts/delete` | Delete up to 100 posts. `fromNetworks: true` cancels their scheduled copies, deletes their live copies from the networks, and keeps a post that was published with its copies marked Deleted (`kept`; `DELETE /v1/posts/:id` removes it afterwards); a post never published is removed (`removed`); a post still publishing, or with a TikTok copy not marked deleted, is refused. `thenRemove: true` (with `fromNetworks`) also records `post.remove_when_deleted`; the post is removed at once if no copy is on a network, else when the last network deletion succeeds or the last Instagram/TikTok copy is marked deleted (those copies are then left for the owner to mark) |
| `POST /v1/publications/delete` | Delete from the networks, keeping the posts: publication ids, and every live copy of the post ids named (up to 100) |
| `GET /v1/publications` | Filter by state, channel and date range; offset pagination |
| `GET /v1/publications/:id` | One publication with its attempts |
| `POST /v1/publications/:id/resolve` | For `unconfirmed`: `{ url }`, `{ retry: true }` or `{ cancel: true }` |
| `POST /v1/publications/:id/delete` | Delete a published post from its network in the background; `deletion` goes `pending` → `deleted` or `failed` (reason in `errorMessage`, retry allowed). 409 on TikTok, whose API cannot delete |
| `POST /v1/publications/:id/mark-deleted` | Record that a TikTok copy was deleted in TikTok (`deletion` becomes `deleted`); only for networks that cannot delete |
| `GET /v1/channels/:id/tiktok` | A TikTok channel's posting options, read from TikTok now (privacy levels, interactions turned off, longest video) |
| `GET /v1/api-keys`, `POST /v1/api-keys`, `DELETE /v1/api-keys/:id` | Manage keys; the full key is shown once. Only a signed-in session may call these: an API-key caller gets 403 |
| `GET /v1/openapi.json` | Generated OpenAPI document |
| `GET /v1/health` | Liveness, no auth; also which sign-in methods exist and whether the instance can send mail |

Create and update accept `schedule: { channelIds: [string, ...string[]], dueAt?: number, at?: string }`.
Validation resolves media alt text and checks variants, targets and network limits before the write.
The post, its variants and its new revision's publications commit in one D1 batch.
A 422 leaves all of those rows unchanged. Due-now work is claimed after commit;
the workspace alarm, armed before the commit, recovers it if the client disconnects before the claim.

Create accepts a client-generated, canonical uppercase ULID in `id`. Invalid ids return 422.
Reusing an id in the same workspace returns the current post with 200 and no new rows
only when its last save has the same content and schedule. A changed request or an id
unavailable to that workspace returns the same generic 409, without another tenant's data.
Omitting `id` keeps the server-generated-id behavior and does not make create retries safe.

Update with `schedule` requires `expectedRevision`, the revision the caller edited.
The batch checks the revision before changing any rows. A mismatch returns the current
post with 200 only if the last save committed that same request from that expected revision;
otherwise it returns 409. Replays also work while publication is in flight or finished.
An explicit schedule replaces all scheduled targets, including cancellation of removed targets.
Without `schedule`, edits keep the existing scheduled channels and times.
Separate `/schedule` and `/cancel` calls clear save replay eligibility.

Content comparison keeps body text and media order exact, treats omitted media and variants
as empty, ignores variants with a null body, no TikTok settings and no own media, and sorts variants by channel id. Schedule channel ids are
deduplicated and sorted. The original optional due time is compared, not the server's
clamped time, so retrying a publish-now request does not change its due time.

### MCP server

`/mcp` serves the Model Context Protocol through Cloudflare's stateless `createMcpHandler` (agents 0.33.0, `@modelcontextprotocol/server` 2.4.0, zod 4.6.7; upgrade them together). It speaks both the 2026-07-28 per-request protocol and older `initialize` clients, needs no Durable Object, and accepts only a bearer API key; a session cookie is refused, and requests from another origin get 403. Tool inputs are Effect Schemas exposed as Standard Schema with JSON Schema. Each tool calls one `/v1` endpoint through `@postjr/client` in process, with the caller's own API key, and answers the API's body (`docs/one-api-many-clients.md`); changes are announced to open tabs.

| Tool | Does |
|---|---|
| `list_channels` | Channels with network, handle, status and resolved text limits |
| `check_channel` | Run a channel's health check now |
| `get_media` | An uploaded file's kind, type, size, dimensions and description |
| `list_posts`, `get_post` | Read posts |
| `create_post` | Text, optional per-channel overrides, media ids, retry-safe `id` and atomic `schedule` |
| `update_post` | Edit a post; with `schedule` and `expectedRevision`, save and schedule atomically |
| `schedule_post` | Post id, channel ids, `dueAt` (ms) or `at` (ISO 8601), or neither for now |
| `list_publications` | Filter by state (comma list), channel and due-time range; 20 by default |
| `get_publication` | Status, URL and last error; each publication finishes on its own, so an agent polls this per publication |
| `resolve_publication` | For `unconfirmed`: exactly one of `url`, `retry` or `cancel` |
| `cancel_post` | Cancel live publications |
| `delete_publication` | Delete a published post from its network; follow `deletion` with `get_publication` |
| `create_posts` | Up to 20 posts in one call, each like `create_post`, with per-item results |
| `delete_posts` | Up to 100 posts; with `fromNetworks`, a published post is kept and deleted from every network. Without it, removes posts with nothing live and never touches the networks |
| `delete_from_networks` | Delete copies from the networks, keeping the posts in PostJr |
| `get_tiktok_options` | A TikTok channel's posting options, to show before scheduling a TikTok post |
| `mark_publication_deleted` | Record that a TikTok copy was deleted in TikTok |

Image upload stays on the REST API in v1. An agent uploads with `POST /v1/media` and passes the id to `create_post`.

`create_post` and `schedule_post` accept optional media alt text. Blank image alt uses the stored photo caption or Workers AI. Video requires a saved description or a JPEG frame sent to `POST /v1/media/:id/describe`.

### Web app

Routes:

| Route | Screen |
|---|---|
| `/sign-in` | Email and password form, passkey sign-in, GitHub and Google buttons, and account registration. |
| `/` | Queue: upcoming publications grouped by day, then "Needs review" and "Failed" sections |
| `/compose`, `/posts/:id` | Composer |
| `/history` | Published, failed and cancelled publications with filters and links |
| `/channels` | Connected channels, connect buttons, health status, reconnect |
| `/settings` | API keys, account, passkeys, sign out |

The composer has one shared text area and a row of channel chips. Each selected channel shows a live counter computed by the domain package's counting function for that network, and turns red when over the limit. "Customize" on a channel copies the shared text into an override for that channel only; "Reset" removes the override. Image thumbnails sit under the text with alt text fields. A preview per channel shows the text as that network will display it, including link and mention highlighting for Bluesky facets and the Instagram crop. The schedule control is `<input type="datetime-local">` in the browser's time zone with a "Post now" option. The server stores UTC.

Publish and Schedule send a single save request with `schedule`, a stable client-generated
post id for create, and the edited revision for update. JSON bodies below 60,000 bytes use
`keepalive: true`. After a network failure, the composer retries the identical captured
request at most three times. If hidden, it waits for a visible `visibilitychange` event
before retrying. It shows "Publishing…" during the operation and never retries a returned
4xx or 5xx response.

Use native elements where they exist: `<dialog>` for confirmations, the `popover` attribute for menus, `<input type="datetime-local">` for time. No component library has a stable Solid 2 release.

Network state reaches the UI through `apps/web/src/api.ts`: router `query` functions for reads and mutations that revalidate the affected queries. While signed in, `apps/web/src/events.ts` keeps a WebSocket to `/v1/events`. Each publication change refetches the open views, coalesced over 100 ms, so every result appears the moment its own work commits. Events are hints; the page also refetches after reconnecting or regaining focus, so a missed event only delays an update. The queue does not poll. Recently published posts stay on the queue for an hour, so a batch's results stay visible together.

### Local runtime and testing

The end-to-end suite is Playwright, run with `bunx playwright test` under Node 22.12 or newer. Global setup builds the web app once. Each Playwright worker starts its own `e2e/fake-provider.ts` and Worker on Cloudflare's local runtime, with separate ports, state, stage, owner account and receipts. Set `E2E_WORKERS` to tune the worker count (by default about one per 3 GiB of memory, at most eight).

Each worker's fake provider appends one JSON line per call to `e2e/results/receipts-<worker>.jsonl` with time, path, idempotency key, body and the response it gave. `POST /__mode` switches its behavior per scenario: `ok`, `timeout-before` (hang and record nothing), `timeout-after` (record, then hang), `rate-limit` (429 with a reset time), `reject` (400) and `unauthorized` (401). `GET /__posts` returns what it recorded, for reconciliation. The `fake` network adapter in `packages/providers` talks to it, and is only registered when `FAKE_PROVIDER_URL` is set.

A local Worker can reach `127.0.0.1` because the local runtime allows private addresses. Production does not, so the fake adapter cannot work there even if misconfigured.

Specs fire the cron handler through the local scheduled route with a `time` parameter instead of sleeping, then poll the API for the terminal state with `expect.poll`. Playwright's `timezoneId` option sets the browser zone for the time zone specs.

Real networks are checked by scripts in `e2e/live/`, one per network, run by hand against disposable accounts: connect, publish text, publish with images, read back, delete. Each run writes a receipt with the live URLs to `e2e/results/live/`.

`e2e/results/` and the local state directories are gitignored.

## Milestones

Each milestone ends with a demo the owner can run and an end-to-end check that passes. Tasks inside a milestone are ordered. A session should finish a task, run its check, commit, and only then start the next.

### Milestone 0: toolchain spike

Goal: prove the pinned stack runs together locally and on Cloudflare before writing product code. Output is a working skeleton and `docs/spike-notes.md` recording what was verified and what was decided.

**0.1 Workspace skeleton.** Create the root `package.json` with workspaces `apps/*`, `packages/*`, `infra/*`, a `catalog` of the pinned versions, `bunfig.toml` with exact installs, `tsconfig.base.json` (strict, `moduleResolution: bundler`, `jsxImportSource: @solidjs/web` in the web package), `.gitignore` for `dist`, `.alchemy`, `.wrangler`, `e2e/results`, `.env*`. Check: `bun install` succeeds and `bunx tsc --noEmit -p .` passes on empty packages.

**0.2 Solid 2 SPA.** `apps/web` with `@solidjs/vite-plugin`, Tailwind 4 through `@tailwindcss/vite`, router 2 with two routes, a hand-written `index.html` and `render()` entry. Check: `bun run --filter web build` produces `apps/web/dist/index.html`, and `vite preview` serves both routes.

**0.3 Worker with Effect HttpApi.** `apps/worker/src/index.ts` exports `fetch`, `scheduled` and `queue`. Define one `GET /v1/health` endpoint in `packages/domain/src/api.ts` and serve it with `HttpRouter.toWebHandler` built once at module scope, with the FileSystem, Path and HttpPlatform stubs the Effect docs list for Workers. Compare with Alchemy's Effect-native Worker form and record which one the project uses. Check: `/v1/health` returns 200 locally.

**0.4 Alchemy stack.** `infra/alchemy/alchemy.run.ts` declaring the Worker with static assets, D1 with the migrations folder, R2, the queue with its consumer settings, the Images binding and the cron. Run with `bun alchemy dev --config infra/alchemy/alchemy.run.ts` from the repo root. Check: the SPA and `/v1/health` load from the dev URL, and a `0000_spike.sql` migration creates a table.

**0.5 Local runtime facts.** Verify each of these and record the result in the spike notes:
- The cron handler can be fired manually with a chosen `scheduledTime`.
- A queue message sent from the cron handler reaches the consumer locally.
- The Worker can `fetch` a Bun server on `127.0.0.1`.
- The local D1 state lives in a directory the e2e setup can delete and re-migrate.
- `env.IMAGES.info()` and a resize work locally.

If `alchemy dev` fails any of these, use `wrangler dev` with a minimal `wrangler.jsonc` for the e2e suite only, and record why. Do not keep two configs if one works.

**0.6 Better Auth on D1.** Generate the auth schema with `bunx auth generate` against a CLI-only config that uses `bun:sqlite` in memory, save it as `migrations/0001_auth.sql`, mount the handler at `/api/auth/*`, and sign up through `curl`. Check: the user row exists in local D1 and the response sets the session cookie.

**0.7 Deploy and destroy.** Deploy the `dev_<user>` stage to Cloudflare, load the SPA and `/v1/health` on the `workers.dev` URL, confirm the cron runs (log line), then destroy the stage. Check: both URLs return 200 before destroy.

**0.8 Provider library fit.** Check whether `@atproto/api`'s `RichText` facet detection bundles and runs in workerd, and whether the MCP SDK's stateless Streamable HTTP server transport runs in a Worker fetch handler. Record the answers; milestones 3 and 8 depend on them.

Exit: `docs/spike-notes.md` lists each fact above as verified or replaced, with the chosen local runtime and Worker form. If Solid 2 RC, Effect 4 HttpApi in workerd, or Alchemy dev blocks progress for more than one session, stop and bring the blocker to the owner before working around it.

### Milestone 1: sign-in and app shell

**1.1 Auth configuration.** Implement the Better Auth settings listed under Authentication, with the hook that creates a private workspace per account. Check (e2e): UI and API sign-up succeed, and accounts cannot read or change each other's resources through REST, MCP or live events.

**1.2 GitHub and Google.** Add both providers with local OAuth credentials in `.env`. Check (manual, recorded in the PR): sign in with each on localhost. The e2e suite covers email and password only.

**1.3 API guard.** A `CurrentWorkspace` Effect service resolved from the session cookie, used by every `/v1` handler except health. Check (e2e): `/v1/me` returns 401 without a cookie and the workspace with one.

**1.4 Web shell.** Sign-in page, layout with navigation, empty queue page, settings page with sign-out. Session state comes from `better-auth/client`, bridged to Solid with `createSignal` and `authClient.useSession.subscribe` inside a component, cleaned up with `onCleanup`. Unauthenticated users are redirected to `/sign-in`. Check (e2e): sign in, see the shell, sign out, land on sign-in; screenshots saved.

### Milestone 2: publishing engine with the fake provider

**2.1 Core schema.** Write `migrations/0002_core.sql` from the data model above. Check: migrations apply cleanly to an empty local database.

**2.2 Database service.** A small Effect service over the D1 binding with `query`, `first`, `run` and `batch`, decoding rows with Effect Schema. Query functions per table live next to the code that uses them. Check: covered by 2.4 onward.

**2.3 Credential encryption.** `apps/worker/src/crypto` with `encrypt(value, aad)` and `decrypt(blob, aad)` and the boot check for the master key. Check (e2e): connecting the fake channel stores a blob that does not contain the token text, and the publisher can use it.

**2.4 Fake channel and posts API.** Connect a fake channel (`POST /v1/channels/fake`, registered only with `FAKE_PROVIDER_URL`), create, edit and list posts, schedule, cancel. Check (e2e, API level): create, schedule and cancel round-trip with correct states.

**2.5 Claim, enqueue and sweep.** The cron handler as described under Publishing flow. Check (e2e): a due publication becomes `claimed` and a message arrives at the consumer; firing cron twice for the same minute claims it once.

**2.6 Consumer, attempts and outcomes.** The consumer steps 1 to 5 with the fake adapter, the backoff rule and the attempt limit. Check: the failure matrix below, rows 1 to 6.

**2.7 Reconciliation and review.** Consumer step 6, the `reconcile` message, the sweep's move to `unconfirmed`, and `POST /v1/publications/:id/resolve`. Check: matrix rows 7 to 9.

**2.8 Composer and queue UI, text only.** Composer with shared text, channel chips, per-channel counters and overrides, schedule control; queue page; history page; publication detail with attempts. Check (e2e, browser): the happy path below, with screenshots of composer, queue and history.

Failure matrix for milestone 2. List these before writing any spec, as AGENTS.md asks, and keep one spec per row.

| # | Scenario | Expected |
|---|---|---|
| 1 | Schedule, close the browser context, fire cron | `published`, exactly one receipt |
| 2 | Two cron runs fire for the same minute | One claim, one attempt, one receipt. A duplicate queue delivery takes the same path: the claim token check acks it without an attempt. |
| 3 | Fake returns 429 with a reset time | `scheduled` with `due_at` at the reset, then `published` on the next run |
| 4 | Fake returns 400 | `failed` with the provider message, one receipt |
| 5 | Fake returns 401 | Publication `failed`, channel `needs_reconnect` |
| 6 | Fake returns 503 five times | `failed` after five attempts with backoff between them |
| 7 | `timeout-before` | Reconcile finds nothing, retries once, exactly one receipt |
| 8 | `timeout-after` | Reconcile finds the post, `published`, exactly one receipt |
| 9 | Fake read-back unavailable during reconcile | Stays `unconfirmed`, shown under "Needs review", resolve with a URL marks it `published` |
| 10 | Worker killed while the provider holds the request open | After the 15-minute lease the sweep marks it unconfirmed, reconciliation finds no post, and it publishes once |
| 11 | Edit a scheduled post | Old publication `cancelled`, new revision published with the new text |
| 12 | Cancel before due | `cancelled`, no receipt |
| 13 | Schedule across a DST change in `America/New_York` | Due time in UTC matches the wall time the owner picked |

Async publishing specs, added with the concurrency change:

| Spec | Scenario | Expected |
|---|---|---|
| fanout | Two posts are scheduled at the same moment to ten channels: three with an image, delays from 0.3 to 4.8 s, one rejected, one processed by the network first | Each result appears on the queue page within 1.5 s of the network answering, the failure shows while five or more are still working, the processing channel shows Processing while others publish, one post per channel, no navigation |
| concurrency | A slow channel beside two fast ones; one channel failing; two posts to one channel | Fast ones publish while the slow one is still publishing; the failure leaves the other alone; same-channel calls do not overlap |
| async | Container processed in 4 s; a duplicate check; a processing error; a network that never finishes | Parked then published once; one post; `processing_failed`; `processing_timeout` after the give-up time |
| live | Events endpoint without a session, from another origin, without an upgrade; a result landing on an open queue page | 401, 403, 426; the item changes state with no reload |
| agents | The official MCP client in legacy and auto negotiation, scheduling to three channels | Tool list accepted, each publication followed on its own, the fastest finishes first, bad arguments return errors |


### Milestone 3: Bluesky and Mastodon, text

**3.1 Text tools in the domain package.** Grapheme counting with `Intl.Segmenter`, Mastodon URL weighting, Bluesky facet detection for links, mentions and hashtags with UTF-8 byte offsets. Use `@atproto/api`'s `RichText` if 0.8 showed it runs in workerd; otherwise write the detector, and resolve mention handles to DIDs at publish time. Check (e2e): composer counters match the limits on sample texts with emoji, links and CJK.

**3.2 Bluesky connect.** Form for handle and app password. Resolve the handle to a DID and its PDS, call `com.atproto.server.createSession`, store the access and refresh tokens encrypted, show the profile. OAuth is a later upgrade. Check (live script): connect a disposable account.

**3.3 Bluesky adapter.** `publish` generates a TID rkey, stores it on the attempt with `saveProviderRef`, and calls `com.atproto.repo.createRecord` on the user's PDS with that rkey and `createdAt` set to the actual publish time. The fixed rkey means a second create cannot produce a second post. `reconcile` calls `getRecord` for the rkey. `refresh` calls `refreshSession` and stores the new pair; a failed refresh marks the channel `needs_reconnect`. Map 429 with `RateLimit-Reset` to `RateLimited`. Check (live script): publish text and an image post and record the URLs.

**3.4 Mastodon connect.** Ask for the instance domain, fetch `/api/v2/instance`, register an app once per instance with `POST /api/v1/apps` (scopes `read:accounts read:statuses write:statuses write:media`, which work on servers older than 4.3; redirect URI `<baseURL>/v1/channels/mastodon/callback`), run the authorization code flow with state and PKCE S256, store the token encrypted, read the account with `verify_credentials`. Mastodon tokens do not expire, so health checks replace refresh. Check (live script): connect a disposable account on a public instance.

**3.5 Mastodon adapter.** `publish` posts to `/api/v1/statuses` with `Idempotency-Key` set to the attempt key and never sends `scheduled_at`. `reconcile` re-sends the same request with the same key if the attempt is under 55 minutes old, which returns the existing status; otherwise it lists the account's statuses with `min_id` around the attempt time and matches the text. Read limits from the cached instance config, refreshed daily. Check (live script): publish, re-send with the same key and confirm one status, delete.

**3.6 Channels page.** List, connect, health status with last check time, reconnect that keeps the channel id and its scheduled publications, disconnect with confirmation. Check (e2e with the fake channel): a 401 shows the reconnect banner; reconnecting clears it.

Exit: the owner publishes real text posts to Bluesky and Mastodon from the local instance and sees their URLs in history.

### Milestone 4: images

**4.1 Upload.** `POST /v1/media` streams to R2 and inspects with the Images binding, with the limits under Media. Check (e2e): upload a PNG and get its dimensions; a 25 MB file returns 413.

**4.2 Composer media.** Attach up to the strictest selected network's limit, automatically fill editable alt text from an embedded photo caption or a background image description, reorder and remove. Publishing is not blocked while the field is empty. Check (e2e): captions, generated text, user edits and publication with an empty field.

**4.2.1 API descriptions.** `POST /v1/media/:id/describe` returns a saved `{alt}`. It accepts an optional JPEG frame for video; without a frame or saved description, video returns 422. Post create/update accepts missing alt text and fills it before persistence. The browser passes `navigator.language`; API and MCP default to English. A blank alt that cannot be generated returns the existing "Every image and video needs alt text." 422.

Workers AI uses `@cf/google/gemma-4-26b-a4b-it`, with reasoning disabled, at most 100 output tokens and a JPEG no larger than 1024 px on its long side. A small image costs about 12 neurons; the Free plan includes 10,000 neurons per day. The model is Cloudflare-hosted and advertises zero data retention. E2E runs send images to the fake network, never Workers AI.

**4.3 Browser processing.** The composer crops and compresses images to `IMAGE_TARGET` before upload, and the Worker checks stored files against each target's limits at schedule time. Browser and server both remove location. Check (e2e): the composer's upload reaches the fake provider as a JPEG within the target; API images keep their pixels and Orientation, but lose GPS and XMP.

**4.4 Bluesky and Mastodon images.** Bluesky uploads each image with `uploadBlob` and embeds `app.bsky.embed.images` with alt text and aspect ratio. Mastodon uploads with `POST /api/v2/media` with the description, then references the ids. Check (live scripts): image posts with alt text on both networks.

**4.5 Video.** Mediabunny trim, crop and compression in the composer; streamed upload and relay (see Media). Check (e2e, `video.spec.ts`): bytes and hash arrive unchanged with Content-Length, async processing completes, mixing and limits are refused, ranges are served, and the composer's trimmed and cropped output arrives with the edited size and duration.

Exit, which is also the core gate: the done criterion 1 holds on the local instance.

### Milestone 5: deploy to Cloudflare

**5.1 Production stage.** Add the `prod` stage to the Alchemy stack with secrets from `.env.prod` bound through Alchemy's secret handling: `BETTER_AUTH_SECRET`, `J_POST_MASTER_KEY`, GitHub and Google client secrets, R2 access key id and secret. Nothing secret goes in `vars` or in a `VITE_` variable. Check: `bun run deploy` applies migrations and the site loads on `workers.dev`.

**5.2 Production OAuth apps.** Create the production GitHub app, add the production redirect URI to Google, and connect Mastodon again in production. Local and production use separate D1 databases, so each registers its own Mastodon app with its own callback. Check (manual): sign in with all three methods on the deployed site.

**5.3 Deployed smoke check.** A Playwright project that runs sign-in, connect status and one real Bluesky post against the deployed URL, reading credentials from the environment. Check: the project passes and saves receipts.

**5.4 Backups.** Document D1 Time Travel restore and add `bun run backup`, which runs `wrangler d1 export` to a dated file outside the repo. Check: a backup file is produced.

### Milestone 6: Threads and Instagram

Before starting, the owner confirms in the Meta app dashboard: the Threads use case is added with their Threads account as Threads Tester; for Instagram, the app belongs to a business portfolio, "API setup with Unified login" is added with its login configuration, and their Instagram professional account is an Instagram Tester (no Facebook Page is needed); redirect URIs for the production `workers.dev` callbacks are registered. Real checks for this milestone run on the deployed instance only.

**6.1 Presigned media URLs.** Sign one-hour R2 GET URLs with `aws4fetch`. Check (deployed): a signed URL loads in a private browser window and fails after expiry.

**6.2 Threads connect.** Authorization code flow with scopes `threads_basic,threads_content_publish`, exchange the short-lived token for a 60-day token, store the user id. `refresh` uses the Threads refresh endpoint once the token is at least 24 hours old; the hourly maintenance run refreshes anything expiring within 7 days. Check (live script): connect.

**6.3 Threads adapter.** Create the container (`TEXT`, `IMAGE`, or `CAROUSEL` with 2 to 20 children), store its id with `saveProviderRef`, and return `Wait` with a 3-second first check and a give-up time about 10 minutes out. `resume` reads the container status once: `IN_PROGRESS` waits again, 5, 10, 20 and 40 seconds, then 60 (`checkDelayMs`, keyed on the publication's `check_count`), `FINISHED` calls `threads_publish`, `ERROR` is a rejection. Text posts with `auto_publish_text` are done at once. Check `threads_publishing_limit` before creating containers. `reconcile` checks whether the container reached `PUBLISHED`, then lists recent posts. Check (live script): text, single image and carousel posts.

**6.4 Instagram connect.** The Instagram API with Unified Login (built on Facebook Login for Business), which needs no Facebook Page: a Page owned by a business portfolio does not show in `/me/accounts`, which broke the first design (Facebook Login, 2026-11-06 to 2026-11-13), and apps created from October 2026 cannot use Instagram Login. `https://www.facebook.com/dialog/oauth` with `client_id` (the Meta app's own), `config_id`, `redirect_uri`, `response_type=code` and `prompt=login` (no `scope`: the configuration holds the permissions `instagram_basic`, `instagram_content_publish`, `business_management`); the code is traded at `GET https://graph.facebook.com/v27.0/oauth/access_token` for a Business Integration System User token, which the configuration lets live without an expiry (so there is no `refresh`; a revoked token, code 190, asks to reconnect). `/me` is the system user, not the Instagram account: `/me/assigned_instagram_accounts?fields=id,username,name,profile_picture_url` lists the accounts the person shared (none, or more than one, is refused with a message) and the account's id is the channel's external id and sits in every Graph path. The system user's `/me` `id` is stored as `meta_user_id`, which is what PostJr matches the deauthorize and data-deletion callbacks to. Meta documents its delete call for Facebook Login only, so Instagram is in `CANNOT_DELETE` like TikTok. Check (live script): connect; that `/me/assigned_instagram_accounts` returns the account; and that the `user_id` the deauthorize and data-deletion callbacks sign is the `/me` id (Meta does not document it for Unified Login).

**6.5 Instagram adapter.** Image container with `image_url`, caption and alt text, or child containers (no caption) plus a `CAROUSEL` container; one video is a `REELS` container with `share_to_feed=true` and no alt text. An image container is checked at once and a Reel waits (3 seconds, then 5, 10, 20, 40 and every 60). `resume` reads `status_code` once and calls `media_publish` only on `FINISHED`; anything else waits, `ERROR` and `EXPIRED` are rejections, `PUBLISHED` reconciles. Every call goes to `graph.facebook.com/v27.0/<instagram account id>/...`. A published copy is deleted in Instagram and marked deleted in PostJr. Instagram's error codes are classified in `meta.ts`. Read `content_publishing_limit` and stop at its quota. The composer blocks an Instagram variant without an image and shows the crop. `reconcile` checks the container, then lists recent media by timestamp and caption. Check (live script): a single image, a carousel and a Reel, each deleted by hand afterwards.

**6.6 TikTok** (added on 6 November at the owner's request; since 2026-12-23 videos are sent with PULL_FROM_URL, so the chunked upload described here is gone). Login Kit for Web (scopes `user.info.basic,video.publish`, no PKCE for a web client; the token answer's `scope` must include `video.publish`), a 2-hour access token and a rotating refresh token that dies 180 days after the first sign-in (health asks to reconnect a week ahead). Content Posting API, Direct Post, video only as FILE_UPLOAD: `creator_info` before each post (privacy offered, longest video), `video/init`, then one chunk per queue message piped from an R2 range (`Video.openRange`), one chunk up to 64,000,000 bytes, otherwise two halves. A lost chunk answer resyncs from `status/fetch`'s `uploaded_bytes`; an expired link or `FAILED internal` goes through reconcile to a fresh attempt; the attempt gives up 55 minutes after init, inside the upload link's hour. A post's TikTok variant carries `tiktok` settings (privacy with no default, interactions, disclosures, AI-generated), which the composer shows with TikTok's consent line. The publish id names the post; only a public post gets a post id (19 digits, read from the text). TikTok's API cannot delete, so such a copy is marked deleted by hand (`POST /v1/publications/:id/mark-deleted`) before its post can be deleted. Migration 0011 widens the channel CHECK. No webhooks: status checks are delayed queue messages. Check (e2e): `tiktok.spec.ts`; (live script): `bun run live tiktok`, one private video.

### Milestone 7: X

Built against the fake network first; the live check needs the owner's app at console.x.com with OAuth 2.0 user authentication (Web App), the production callback, and prepaid credits (`docs/self-hosting.md`).

**7.1 Counting and cost** (done). `xLength` in `packages/domain/src/text.ts` follows twitter-text 3.1's `parseTweet` with config v3 instead of bundling the package: NFC text, each URL 23 (http(s) links and bare domains whose top-level domain is on IANA's list, `tlds.ts`), code points in X's light ranges 1 and others 2, each emoji sequence 2, plain ASCII without the Unicode regex. `rulesFor("x")`: 280, one cashtag (the self-serve limit), 4 JPEG, PNG or WebP images of 5,000,000 bytes (no GIF: X takes an animated GIF only alone, as `tweet_gif`), or one video up to 20 minutes. The composer shows `about N¢` per X variant (`xCostCents`: 1.5, 20 with a URL, plus 0.5 per alt text; docs.x.com pricing, 2026-11). Check (e2e): `x.spec.ts` compares the counter with twitter-text and posts exactly 280 weighted characters past the fake's twitter-text judge.

**7.2 X connect** (done). Authorization code with PKCE (S256) for a confidential client: every OAuth connect now gets a PKCE pair (`pkce` in `oauth.ts`), whose verifier stays encrypted with the state; Threads, Instagram and TikTok leave the challenge out. Scopes `tweet.read tweet.write users.read offline.access media.write`; the token endpoint takes Basic auth; a token answer without `tweet.write`, `media.write` or `offline.access` is refused. Access tokens last 2 hours and refresh tokens are single-use, so every refresh saves the new pair under the channel lease; the daily maintenance refreshes every X channel, which keeps the 6-month refresh token alive. A refresh refused with 400 asks to reconnect. Settings: `X_CLIENT_ID`, `X_CLIENT_SECRET`.

**7.3 X adapter** (done). Images go up one request each (`POST /2/media/upload`, `tweet_image`), alt text through `POST /2/media/metadata`, then `POST /2/tweets`. The provider ref (media ids, saved for text alone too) is stored before the post call. A lost post answer waits `checkMs` (30 s) for X's timeline and then reconciles: `GET /2/users/:id/tweets` from 10 minutes before the attempt, matched by media key, else by text without links (X shows t.co links, HTML-escaped, with a trailing media link). A 403 for duplicate content is ambiguous, because the earlier post may exist. Errors: 401 refreshes once then asks to reconnect, 402 fails with "X API credits ran out", 429 waits for `x-rate-limit-reset` (or the 24-hour reset when used up), 5xx reconciles. Deleting is `DELETE /2/tweets/:id`, and 404 counts as deleted. Health reads `/2/users/me`.

**7.4 X video** (done). `POST /2/media/upload/initialize`, then one 4 MiB segment per queue message, piped from an R2 range into a multipart body (`append`); a lost answer, 429 or 5xx sends the same segment again. Then `finalize` and STATUS checks (`pending`, `in_progress`, `succeeded`, `failed`) at X's `check_after_secs`; a lost finalize answer asks STATUS first. Failed processing is final. The attempt gives up an hour after initialize.

**7.5 Fake X API and e2e** (done). `e2e/fake/x.ts` copies the endpoints above with X's MB scaled down, judges text with twitter-text, refuses duplicates, rewrites text as X stores it, and can lose append, finalize and post answers, lag or drop the timeline, rate-limit, and run out of credits. `e2e/specs/x.spec.ts` covers connect, counting and cost, 4 images, video, lost answers, refusals, token rotation and deletion. Check (live script): `bun run live x`, a text post, an image with alt text and a video, then deletes them, for about $0.30 in credits (the text post has a link).

### Milestone 8: API keys and MCP

**8.1 API keys.** Create keys as `jp_` plus 32 random bytes in base64url, store the SHA-256 hash and an 8-character prefix, show the full key once, revoke. Update `last_used_at` at most once a minute per key. Check (e2e): create a key, schedule a post with `curl`-equivalent requests, revoke, get 401.

**8.2 OpenAPI.** Serve the generated document at `/v1/openapi.json`. Check: the document lists every `/v1` route.

**8.3 MCP server.** Implement the tools above at `/mcp` with the transport chosen in 0.8. Check (e2e): an MCP client lists the tools, creates and schedules a post on the fake channel, and reads it back as `published`.

### Milestone 9: polish

**9.1 UI pass.** Keyboard flow in the composer (send with Cmd or Ctrl plus Enter, focus order), empty states for every list, error states for failed requests, loading states. Check: screenshots of every screen in the e2e run, reviewed by the owner.

**9.2 Connection health.** A banner on every page when any channel is `needs_reconnect`, linking to the channels page. Check (e2e): the 401 scenario shows the banner on the queue page.

**9.3 Docs.** README sections for local setup, deploying your own instance, creating each provider app, and rotating the master key. Check: a fresh clone follows the README to a running local instance.

Exit: all five done criteria hold.

## Security checklist

- Session cookies are HttpOnly, Secure in production, SameSite Lax (Strict would drop the cookie on OAuth callback navigations).
- OAuth `state` values expire after 10 minutes, are single-use, and are deleted on callback. PKCE verifiers are stored encrypted.
- Callback handlers check that the state's workspace matches the signed-in workspace.
- Disconnecting a Mastodon channel does not call `/oauth/revoke` if another channel uses the same token. Mastodon reuses tokens for the same app and account.
- PostJr never fetches user-supplied URLs in v1. Link cards for Bluesky are out of scope, which removes the SSRF surface for now.
- API keys and Better Auth secrets never appear in logs. Error messages from providers are stored truncated to 1 KB.

## Out of scope for v1

| Item | Reason |
|---|---|
| LinkedIn | The self-serve API terms prohibit automated posting; the Community Management API is for registered organizations. |
| TikTok photos, public TikTok posts | Photos need a verified media host and another endpoint. Public posts need TikTok's audit, which TikTok refuses to tools that post only to their owner's accounts. |
| YouTube | Video only. Added after v1: YouTube Shorts are live. |
| Bluesky link cards | PostJr would have to fetch arbitrary URLs for Open Graph data. |
| Bluesky OAuth | App passwords work and need no public client metadata. |
| Threads replies, X threads | Not needed for the first version; X restricts replies on self-serve access. |
| Calendar view, queue slots | The queue list covers one user's volume. |
| Multiple users, invites | Owner only. Billing was out of scope for v1; it has been built since 2026-11-13 (`docs/billing.md`). |
| Postgres and Docker profile | After v1, behind the same domain code. |
| Analytics | Not part of the publishing promise. |

## Risks and upgrade triggers

- `alchemy dev` 2.0.0-beta.85 leaves its `workerd` runtime running when stopped, and `workerd` sits in its own process group. `e2e/start-worker.ts` stops the whole process tree; stop a manual `bun run dev` with Ctrl+C and check for a leftover `workerd` if a port stays busy. Re-check on each Alchemy upgrade.
- The batch size of 4 stays: production queue invocations run 7–59 ms with no `exceededCpu` outcome so far, and Cloudflare tolerates infrequent overruns per isolate. Lower it when Workers Logs shows `exceededCpu` on a queue invocation (item 5 in `docs/handoff.md`).

- Alchemy 2 is a beta with breaking changes between betas. Pin it, keep `alchemy.run.ts` short, and read the changelog before every bump.
- Better Auth issues 11651 and 10315 can hang Workers isolates. Upgrade when they close and remove `validateSchema: false`.
- Instagram Standard Access for tester accounts is documented but some features "might not work properly until your app has been granted Advanced Access". Milestone 6 proves feed images and carousels with a real account before calling the milestone done.
- X pricing moved to pay-per-use in 2026 and may move again. The composer shows the estimated cost so a change is visible.
- Cron Triggers have no documented retry for missed runs. The `due_at <= now` claim and the lease sweep make a missed minute a one-minute delay.

## What milestone 0 verified

docs/spike-notes.md records each check. In short:

1. `alchemy dev` runs D1 with migrations, R2, the queue and its consumer, the Images binding (through Sharp), the cron, and outbound fetch to 127.0.0.1, all without a Cloudflare login. One config serves dev and e2e; wrangler is not used.
2. Effect 4's `HttpRouter.toWebHandler` serves the HttpApi inside the Worker with `HttpServer.layerServices` providing the platform stubs.
3. Better Auth accepts the raw D1 binding with no adapter package. Each sign-up creates a private workspace and owner membership.
4. Bluesky's `putRecord` replay and Mastodon's one-hour `Idempotency-Key` window are not checked yet. They need real accounts; the live script covers publishing, and reconciliation logic is covered against the fake network.

## Cost

| Item | Monthly |
|---|---|
| Cloudflare Workers | $0 on the Free plan |
| D1, R2, Queues, Images at this volume | $0, inside included amounts |
| X credits | Prepaid pay-per-use, no minimum spend on the pricing page; about $1.50 for 100 link-free posts, $0.20 a post with a link, and about $0.30 a month per channel for the daily health check |
| Bluesky, Mastodon, Threads, Instagram | $0 |
