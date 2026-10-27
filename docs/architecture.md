# Architecture

## One product, two ways to run it

Self-hosted and managed instances run the same API, publisher, schema, and web client. Billing, support, provisioning, and operational controls belong to the managed deployment, not to publishing domain logic.

The app has three logical processes:

1. Web: Solid 2 and Vite, served as a static SPA. It calls the same versioned HTTP API as every other client.
2. API: Effect HTTP application. It authenticates users, validates drafts, manages accounts, writes schedules, and reads delivery status.
3. Publisher: Effect worker that claims due jobs, calls a provider adapter, and records the outcome. It must work when no client is open.

The publisher is one long-lived process in a container on every deployment target. It is not a cron job on one cloud, a queue consumer on another, and a loop under Docker. Scheduling, retries, and uncertain-outcome handling are the product; they get one implementation, tested once against the fake adapter, and run unchanged everywhere. The Docker profile may run API and publisher in one container.

Avoid separate services for every UI or platform. CLI, MCP, and future native clients should call the existing API. Do not introduce a desktop or mobile app in v1.

## Suggested package ownership

```
apps/
  web/                 Solid 2 dashboard and editor
  api/                 Effect HTTP API
  publisher/           Long-lived publishing worker
packages/
  domain/              Schemas, errors, publishing rules, provider contracts
  database/            PostgreSQL queries and migrations
  providers/           Bluesky, Mastodon, then approved networks
  media/               Validation, renditions, chunked upload helpers
  client/              Generated or typed API client
infra/
  docker/              Reference self-host profile (Compose)
  alchemy/             AWS and Cloudflare profiles, independently tested
docs/
```

Bun workspaces. Keep package boundaries narrow: a provider package must not import web components or billing. Use Effect Layers to swap platform adapters, storage, encryption, and clocks. Favor normal TypeScript functions where Effect does not add lifecycle or error-handling value.

`infra/alchemy` carries its own dependency set. Alchemy 2 pulls in an Effect 4 beta; the API and publisher must not be forced onto it by a transitive dependency.

## Domain records

- `workspace`, `member`, `membership`: ownership and role-based access.
- `social_account`: provider, external account ID, encrypted OAuth credentials, expiration, scopes, and refresh state.
- `post`: canonical content and creation status.
- `post_variant`: platform-specific text, media, and settings.
- `media_asset`: ownership, checksum, object-storage key, MIME type, dimensions, duration, and derived renditions.
- `publication`: one post variant intended for one account and scheduled time.
- `publish_attempt`: immutable attempt record with idempotency key, provider response, external post ID and failure category.
- `api_key` and `webhook_subscription`: later public API integrations.

Every table carries `workspace_id` from the first migration. A single-user self-hosted install gets one default workspace and never sees the concept. Retrofitting tenancy is the expensive path; carrying an always-equal column is the cheap one.

A publication is the idempotency boundary. Editing content after scheduling creates a new revision; the worker publishes the recorded snapshot, not whatever happens to be in the editor later.

Initial API routes: `/v1/session`, `/v1/accounts`, `/v1/posts`, `/v1/publications`, `/v1/media`. Routes are scoped to an authenticated workspace; server-side authorization checks apply to every read and write.

## Publishing reliability

PostgreSQL is the queue on every target. Do not require Redis, a broker, or Temporal before the first useful release, and do not substitute a cloud scheduler on some targets. The pattern is the one pg-boss and Graphile Worker use:

- In one database transaction, create or revise a publication and its due job.
- The publisher polls for due rows and claims them with `SELECT ... FOR UPDATE SKIP LOCKED`, writing the claim owner and a lease expiry.
- Persist state transitions: `scheduled -> claimed -> publishing -> published | failed | unconfirmed`.
- Retry proven transient failures with bounded exponential backoff and rate-limit handling. Effect's typed errors and `Schedule` earn their keep here: the error type decides whether a retry is allowed at all.
- Run a backstop sweep for expired leases, expired credentials, and late publications.
- Treat provider create-post APIs as non-idempotent unless the provider documents otherwise. No system can promise exactly-once delivery without provider cooperation.

The attempt sequence, in order:

1. Insert the `publish_attempt` row with a fresh idempotency key and commit, before any network call. If the provider accepts a client token, send this key.
2. Call the provider. On a clear success, record the external post ID and mark `published`. On a clear rejection, classify it and mark `failed` or schedule a retry.
3. On a timeout, dropped connection, or ambiguous response, do not retry yet. Mark the attempt `unconfirmed` and reconcile: read the account's recent posts from the provider and look for the attempt's content, client token, or timestamp window.
4. If reconciliation finds the post, record its ID and mark `published`. If it proves the post is absent, retry. If it cannot tell, or the provider has no read API, leave the publication `unconfirmed` and surface it for manual review. Never retry automatically out of `unconfirmed`.

Support per-provider limits, quiet failures with diagnostic records, manual retry, and user-visible scheduled/publishing/published/failed/unconfirmed status.

## Media

Media is where schedulers get hard, and most of the work is outside the HTTP adapter. Each network has its own image and video constraints: dimensions, aspect ratio, duration, codec, bitrate, file size, and container. TikTok, Instagram, and YouTube require chunked or resumable uploads with their own session protocols, and video usually needs an ffmpeg pass before a network will accept it. Treat it as a product area, not a storage choice.

- `media_asset` stores the original once. Per-network renditions are derived, cached by checksum and target profile, and recorded against the asset.
- Validation runs on upload (type, size, dimensions, duration) and again against the target network's capability table at schedule time, so a failing variant is rejected in the composer rather than in the publisher at 3 a.m.
- Transcoding and chunked upload run inside the publisher process. This is the second reason the publisher is a container: ffmpeg and multi-minute uploads do not fit an edge function or a short-lived job.
- Storage is S3-compatible object storage behind one interface: local filesystem for development, S3 on AWS, R2 on Cloudflare, MinIO or any S3 endpoint for self-hosting.

Text and single-image posts ship first. Video is its own milestone.

## Secrets and trust boundaries

Never put social access tokens or app secrets in browser storage. Encrypt credentials at rest with a per-deployment key and restrict decryption to the publisher/auth layer. Use OAuth with state and PKCE where supported, and validate callback URLs. All webhook payloads need signature verification and replay protection. Validate uploaded media and public URLs to prevent SSRF. Keep all operations tenant-scoped and support account disconnection and data deletion.

Token refresh is a scheduled job of its own, not something that happens on the way into a publish call. It runs in the publisher, refreshes credentials ahead of expiry under a per-account lock, records the outcome on `social_account`, and flags accounts whose refresh fails so the user hears about it before the next scheduled post does. Credential encryption and the refresh job are needed the day the first real network is connected, so they belong to the Bluesky/Mastodon milestone, not to the managed beta.

Self-hosted installs register their own developer applications with each network and pass that network's review themselves. In practice a self-hosted J-Post ships with Bluesky, Mastodon, and whichever networks the operator gets approved. A managed instance uses J-Post's approved developer apps. Those approvals are a release gate and the main thing the managed tier sells.

## Deployment profiles

In order of delivery:

1. Local: Bun processes, PostgreSQL, and a local filesystem media adapter.
2. Docker Compose: the first production profile and the reference self-host path. API plus publisher in one container, PostgreSQL, and any S3-compatible store. Portable to a VPS or VM on any cloud. This is where self-hosters actually live; Postiz's own recommended path is Compose.
3. Alchemy AWS: a container runtime for API and publisher, managed PostgreSQL, and S3. The first cloud profile because every piece exists natively.
4. Alchemy Cloudflare: the hardest target, done last. Workers suit the API, but the publisher needs Cloudflare Containers or a Durable Object host because it holds connections for minutes and runs ffmpeg. Cloudflare does not host PostgreSQL; the profile reaches a managed database (for example PlanetScale Postgres, billed through the Cloudflare account) through Hyperdrive. R2 covers media.

Every profile runs the same publisher binary against the same schema. Alchemy supports multiple provider Layers, but resource support does not mean every cloud can execute the same deployment manifest unchanged. Each profile gets its own end-to-end installation and publishing acceptance check. Keep the Alchemy code thin so an Alchemy 2 breaking change is a small diff.

## Reference implementation

Postiz separates frontend, backend, and a Temporal orchestrator, with PostgreSQL, Redis, and storage. Its publishing workflow code explicitly treats uncertain network outcomes as potentially duplicate-producing. That is the behavior to preserve, not its dependencies: routing all async work through Temporal is why a one-click Postiz deployment provisions Temporal, its UI and database, Redis, and Elasticsearch alongside the app. A scheduler for five to twenty accounts does not need that.

- https://github.com/gitroomhq/postiz-app
- https://docs.postiz.com/howitworks
- https://github.com/gitroomhq/postiz-docs/blob/main/self-host/architecture.mdx
- https://railway.com/deploy/postiz--postiz-with-temporal
- https://alchemy.run/infrastructure-as-code/provider/
- https://alchemy.run/getting-started/
- https://developers.cloudflare.com/hyperdrive/planetscale/
- https://developers.cloudflare.com/containers/
