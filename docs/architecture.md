# Architecture

This document describes the shape of PostJr and the rules that keep it simple as it grows. docs/implementation-plan.md has the v1 schema, publishing flow, API and task list.

## One product, two ways to run it

Self-hosted and future managed instances run the same Worker, schema and web client. Anyone can register, with one private workspace per account. Billing, support and provisioning belong to the managed deployment, not to publishing domain logic. Self-hosting in v1 means deploying PostJr into your own Cloudflare account.

## v1 shape

One Cloudflare Worker, on the Free plan, serves the Solid 2 single-page app as static assets, the Better Auth routes, the `/v1` REST API, and the `/mcp` server, all on one origin. The Worker is a plain module; only `infra/alchemy` imports Alchemy. The same Worker exports a queue consumer that publishes, and a Durable Object per workspace whose alarm claims each scheduled post at its time; a daily cron handler does maintenance. Cloudflare D1 holds all data, R2 holds images, and the Images binding resizes them. Alchemy 2 declares these resources for local dev and for deployment.

```
browser, curl, MCP client
        |
   Worker fetch ---- /api/auth/*  Better Auth
        |       ---- /v1/*        Effect HttpApi
        |       ---- /mcp         MCP tools over the same domain functions
        |       ---- static SPA
        |
   D1 (state)    R2 (media)    Images binding
        ^
   Workspace alarm (at the earliest deadline in D1): claim due publications, sweep expired leases, re-send overdue checks, fail stalled deletions
   Worker scheduled (daily): token refresh, channel health, and, queued per workspace, compare subscriptions with Stripe, remove orphan media (weekly), re-arm every workspace's alarm as a last resort
        |
   Queue  -->  Worker queue consumer: channels in parallel, each message settled on its own
        |          attempt, provider call, record (published | processing | failed | unconfirmed), reconcile
        v
   WorkspaceEvents Durable Object  -->  open browser tabs over WebSocket, one event per change
```

Web, CLI and agent clients all call the same API. Publishing never depends on a browser being open.

## Package ownership

- `apps/web`: Solid 2 SPA. Talks to the Worker through a small typed client that uses the domain package's types.
- `apps/worker`: the Worker. Owns D1 access, R2 access, credential encryption, the publisher and the HTTP handlers. `posts.ts` owns draft edits and scheduling. `publications.ts` owns publication rows, snapshots, reads and deletion requests.
- `packages/domain`: pure code shared by web and worker. The HttpApi definition, schemas, tagged errors, per-network text counting, the capability table, and publication constants. No I/O.
- `packages/providers`: one adapter per network plus the fake adapter. Adapters take everything they need as input, call `fetch`, and return typed results. They never touch D1 or R2.
- `packages/image`: the browser's `encodeJpeg` function and the shared byte-level metadata sanitizer. The encoder returns a Blob and dimensions; callers own and close the decoded bitmap.
- `infra/alchemy`: the stack definition.

A provider package must not import web code. The web app must not import worker code. Use Effect Layers where they manage lifecycle or swap implementations, and plain functions everywhere else.

## Publishing reliability

The rules below hold for every network and every deployment target.

- Publish and Schedule in the composer send one create or update request with a `schedule` object. The Worker validates media, alt text, variants and target limits before writing the post, variants and publication snapshots in one D1 batch. A disconnected request commits all of them or none. After commit, due-now publications are claimed immediately. The request arms the workspace alarm before it commits, so if it stops before that claim, the alarm picks them up.
- A variant may carry its own `media` (stored in `post_variant.media_json`; null means the shared media, `[]` none). Validation, alt text, the publication snapshot and the media sweep all use the media the channel actually gets, so the publisher needs no special case. An X variant may also carry `xCommunityId` (a community link or number, stored as the number in `settings_json`); the X adapter sends it as `community_id` on the first post of a thread only. A group's per-member starting content (`startingVariants`) carries the same field.
- The composer supplies a ULID for a new post and `expectedRevision` for an edit. The post stores the last save request's fingerprint and a write token. Inserts and revision-checked updates set the token, and every child write in that batch checks it. Replayed requests return the committed post without creating new publications, even after publication finishes. Changed requests with a reused id or stale revision return 409. A separate schedule or cancel clears the fingerprint.
- Composer publishing uses `keepalive` for JSON bodies below 60,000 bytes. A network failure retries the captured request up to three times, waiting for `visibilitychange` if the page is hidden. HTTP error responses are not retried. The composer shows "Publishing…" until the request finishes.
- D1 is the source of truth. The queue only delivers work, and the sweep can rebuild any lost message from D1.
- A publication is the idempotency boundary. It records a snapshot of the post revision, which is what the publisher sends. Editing or rescheduling a post updates its waiting copies in place (`updateInPlace` in `posts.ts`): the id stays, and the snapshot, time and revision change in the same batch as the post. That is allowed only until the first attempt, which `attempt_id` records and nothing clears. A copy that was tried, that failed or that has parts out is cancelled, and a new copy takes over. The post's own update carries the token and the condition that every copy to be changed still qualifies, so a claim or a disconnected account in between refuses the whole save (409).
- Every state change checks the current state and the claim token in the same SQL statement. Multi-statement writes use D1's atomic `batch()`.
- An attempt row with a fresh idempotency key is written before any provider call. Provider references such as a Bluesky rkey or a Meta container id are stored on the attempt before the risky call.
- Retryable failures wait in D1 with a backoff `due_at`. Permanent failures stop. Unauthorized responses mark the channel for reconnect.
- An ambiguous outcome is never retried blindly. Reconciliation reads the provider to prove the post exists or does not. If it cannot tell, the publication waits in `unconfirmed` for the owner.
- Channels publish concurrently. A lease row in D1 per channel keeps one channel's provider calls and token refreshes from overlapping, so single-use refresh tokens cannot be spent twice.
- Networks that finish later return a wait. The row parks in `processing` and a delayed check resumes it; no invocation sleeps on a provider.
- Every committed change is announced to open tabs, so each publication's result shows the moment it lands.
- A thread is one publication that sends its parts one at a time (`publication_part` keeps each sent part, so the next one to send is the number of rows). A follow-up part may carry `delayMinutes` (0 to 10,080). When a part lands and the next has a delay, the row goes back to `scheduled` with `due_at` = now + the delay, so the ordinary due sweep and workspace alarm send it: no message waits, no polling, no browser needs to be open. While some parts are out and the next waits (`betweenParts` in the API), the state stays `scheduled`; the web app draws it as Publishing with "2 of 3 parts sent · Part 3 at 14:30", and it becomes `published` only when the last part lands. A failed part fails the copy; scheduling the post again makes a new copy that takes the sent parts over and resumes at the failed one, no earlier than the last sent part's time plus that part's delay. Cancelling or deleting from the network cancels the waiting part (`requestDeletions`) and deletes the sent ones. Delays are real minutes everywhere, so `e2e/specs/thread-delay.spec.ts` waits a real minute twice. A part may instead wait for the first post's likes (`minLikes`) or comments (`minReplies`, shown to people as "comments"; Bluesky, Mastodon, X and Instagram can be read; `adapter.counts`, or `adapter.countsMany` for X). The row goes back to `scheduled` with `gate_since` set and `due_at` one gap on (2 min, 5, 15, 30, 1 h, then hourly to 6 h, then every 6 h); the due sweep claims it, `consume.ts` `gate` reads the counts and either sends the part, reschedules it (`gate_checks` + 1), or ends the thread once the planned gaps add up to 7 days (`gateGivenUp`, counted from the gaps so the e2e clock can step through it). Reads per watched post: a post is read once per look and never after its trigger fires or 7 days pass, which is 35 looks at most (10 in the first 22 hours, then every 6 hours until day 7). X bills each post a read returns, so every post of an account whose look falls within a minute of another goes in one `GET /2/tweets?ids=` request (up to 100), and the counts that request returned are kept on each publication (`gate_likes`, `gate_replies`, `gate_look_at`, the time that look was due) so a look inside that minute reads nothing. A post with no pending trigger is never in a request. Posts whose looks are far apart still cost one read each; sharing only removes repeats. Ending the thread leaves the copy `published` with `parts_note` ("Did not reach 50 likes in 7 days"): the post itself is out, so a later part never fails the post. Instagram sends parts 2 and up as comments on part 1 through the same chain (`snapshot.comments`); a comment Instagram refuses ends the thread the same way. `variants[].later` replaces each part's own timing for one network (`timingOn` in `posts.ts`). `e2e/specs/thread-parts.spec.ts` covers this with the test clock and POST `/__metrics` on the fake network.
- Provider create-post calls are not idempotent unless the provider says so. Bluesky (`putRecord` with a client rkey) and Mastodon (`Idempotency-Key` for one hour) are; Threads, Instagram and X are not.

## Post analytics

A published copy is read on a fixed schedule and the numbers are stored; the API answers from D1 and never calls a network. `ANALYTICS` in `packages/domain/src/networks.ts` says which numbers each network reports and when it is read (1 hour, 6 hours, 1, 3, 7 and 30 days after publishing; X at 1, 7 and 30 days; Instagram at 2, 7 and 30 days); a network not in the table is never read. The statement that publishes a copy also sets `publication.metrics_due_at` and `metrics_step`. An hourly cron (`ANALYTICS_CRON`) runs `sweepMetrics`: one index lookup per account for a due copy, and one `metrics` queue message per channel that has one. The consumer (`apps/worker/src/metrics.ts`) runs under the channel lease like a publish, reads that channel's due copies in the adapter's batch size, and writes the rows and the next step in one D1 batch. It never changes a publication's state; a failed read leaves the copy due for the next sweep. Reads end for a post the network no longer returns, a deleted or disconnected copy, and a workspace without an active plan. A reply-trigger read (`gate`) stores its counts too, with no extra call. `health` returns the follower count where the same call has it, and a channel check keeps one `channel_daily` row per day. `GET /v1/analytics`, `POST /v1/publications/:id/metrics/refresh` (once per the plan's `metricsRefreshMinutes`), and the `metrics` field of every publication are the surfaces; MCP and the CLI mirror them. `e2e/specs/analytics.spec.ts` covers it with the test clock and writes `e2e/results/analytics/receipt.json`. The design is in [analytics.md](analytics.md).

## Media

Each network has its own size, format and aspect rules. The composer crops and compresses images with `@postjr/image` and edits video with Mediabunny. Transcoded video keeps its aspect ratio, does not upscale, and fits within 1920 px on the long side and 1080 px on the short side. The editor keeps up to 60 fps by default and offers 30 fps as a faster option. Processing and upload request a screen wake lock; if either fails after the page was hidden, the composer waits until visible and retries up to twice. It removes location before upload, including XMP in GIFs and metadata in unedited videos.

The Worker removes location again on upload, for API-key clients, and from images again before publication, because round 1 images were stored with their metadata. The shared `@postjr/image/metadata` module edits EXIF GPS without removing Orientation, blanks XMP, and neutralizes video location boxes without moving samples or changing offsets. A video upload goes to R2 by a native pipe; the Worker then reads only its top-level box headers and metadata boxes (up to 16 MB each) with range requests. Only a video that carries location is copied through the sanitizer, which costs about 25 ms of CPU per MB, so the composer strips first. Malformed metadata or boxes above the cap pass unchanged. Those fallback cases cannot carry a strict privacy guarantee. The Worker never resizes or transcodes published media.

Before location stripping, image uploads also read EXIF ImageDescription, XMP `dc:description` and simple IPTC Caption-Abstract fields. The caption becomes the editable alt text in the composer and is saved on the media asset. Without one, the composer requests a short description from `@cf/google/gemma-4-26b-a4b-it` in the browser language. REST and MCP can omit alt text; the Worker resolves it before saving, and a model error returns the usual 422 "Every image and video needs alt text." Video descriptions need a browser-extracted JPEG frame unless an alt description is already stored. Publishing does not wait for the composer.

The Worker sends a JPEG with a long side no greater than 1024 px, disables reasoning, and caps output at 100 tokens. Cloudflare lists zero data retention; pricing is $0.10 per million input tokens and $0.30 per million output tokens. A ≤1 MP image costs about 12 neurons, against the Free plan's 10,000 neurons per day. E2E requests go to the fake network, not Workers AI.

The scanner handles standard EXIF GPS, image XMP, PNG text chunks, QuickTime `©xyz` and `loci`, location-named `meta` keys, and Adobe XMP UUID boxes. It does not interpret proprietary MakerNotes or timed telemetry inside media samples. The file endpoint still serves older image originals as stored; the publication pass protects their provider uploads.

Threads and Instagram fetch media themselves, from expiring `/v1/public-media/` links sealed with the master key (`apps/worker/src/public-media.ts`). Those links serve images with location stripped again, so they do not bypass the publication sanitizer.

## Short links

A post's "Shorten links" option (`shortenLinks` in the API, `--shorten-links` in the CLI; off by default) sends each http(s) link in its text as `<APP_URL>/l/<code>`. The post and each publication keep the original text. The scheduler only marks the snapshot (`shorten: true`); the rewrite happens when the publication is sent, in `apps/worker/src/short-links.ts`, for a first attempt, a resume and a reconcile alike, so every copy of a post gets the same code for the same URL. A `short_link` row holds one URL per post (unique on post and URL), a 7-character random base62 code (the primary key) and a click count. The post read lists them as `shortLinks: [{ url, short, clicks }]`, and the post page shows a "Links" line per URL.

Every code has the same length, so a copy's shortened length is known before any code exists. The composer's counters and the server's length check (`validateTarget`) both count the text with a stand-in code (`withShortLinks`), so Bluesky and the others count the short link, and X and Mastodon, which count any URL as 23, are unchanged.

`GET /l/<code>` (the Worker runs first for `/l/*`, see `runWorkerFirst` in `infra/alchemy/alchemy.run.ts`) answers 302 to the original URL with `no-store`, and counts the visit in the same statement (`UPDATE ... RETURNING url`): one indexed write and one round trip, no `waitUntil`. It stores no address, agent or cookie. An unknown code is a 404 page. Only a workspace that may schedule can turn the option on (the same plan check as scheduling); links already sent keep redirecting after the post is edited or deleted, and go only with the account.

## Secrets and trust boundaries

Social tokens never reach the browser. They are encrypted with AES-256-GCM using a per-deployment master key, with the workspace, channel and field bound as additional authenticated data. Only the worker's crypto module decrypts them. OAuth uses state and PKCE where supported, with exact callback URLs. Request-scoped resource queries use the caller's workspace or an already-authorized parent resource. Alarm, cron and queue processing are global or per workspace, with per-channel leases and credentials. Live events route to a Durable Object per workspace.

Self-hosted owners register their own developer apps with each network. In practice a self-hosted PostJr works with Bluesky, Mastodon, and whichever networks the owner gets approved. Meta allows publishing to accounts that hold tester roles on your own app without review, and X needs only prepaid credits, so a single owner can cover five networks.

## Later

- A Postgres and Docker Compose profile for self-hosting outside Cloudflare, behind the same domain package and provider adapters. The publisher logic is written against a small database service so a second implementation is possible.
- A Durable Object per channel if lease contention in D1 ever shows up.
- Managed multi-tenant hosting. Billing is built (`docs/billing.md`, 2026-11-13) and stays off until `STRIPE_SECRET_KEY` is set.

## Reference implementation

Postiz separates frontend, backend and a Temporal orchestrator, with PostgreSQL, Redis and storage. Its publishing workflow treats uncertain network outcomes as potentially duplicate-producing and records them as errors with a warning. PostJr keeps that caution and adds reconciliation against the provider.

- https://github.com/gitroomhq/postiz-app
- https://docs.postiz.com/howitworks
- https://developers.cloudflare.com/d1/
- https://developers.cloudflare.com/queues/
- https://v2.alchemy.run/
