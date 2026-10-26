# Architecture

## One product, two ways to run it

Self-hosted and managed instances run the same API, publisher, schema, and web client. Billing, support, provisioning, and operational controls belong to the managed deployment, not to publishing domain logic.

The app has three logical processes:

1. Web: Solid 2 and Vite. It calls the same versioned HTTP API as every other client.
2. API: Effect HTTP application. It authenticates users, validates drafts, manages accounts, writes schedules, and reads delivery status.
3. Publisher: Effect worker that claims due jobs, calls a provider adapter, and records the outcome. It must work when no client is open.

They can share one container in the Docker preset. Cloud deployments may run the publisher as a scheduled job rather than a permanent process.

Avoid separate services for every UI or platform. CLI, MCP, and future native clients should call the existing API. Do not introduce a desktop or mobile app in v1.

## Suggested package ownership

```
apps/
  web/                 Solid 2 dashboard and editor
  api/                 Effect HTTP API
  publisher/           Scheduled execution entrypoint
packages/
  domain/              Schemas, errors, publishing rules, provider contracts
  database/            PostgreSQL queries and migrations
  providers/           Bluesky, Mastodon, then approved networks
  client/              Generated or typed API client
infra/
  docker/              Generic self-host profile
  alchemy/             Cloudflare and AWS profiles, independently tested
docs/
```

Bun workspaces. Keep package boundaries narrow: a provider package must not import web components or billing. Use Effect Layers to swap platform adapters, storage, encryption, clocks, and delivery backends. Favor normal TypeScript functions where Effect does not add lifecycle or error-handling value.

## Domain records

- `workspace`, `member`, `membership`: ownership and role-based access.
- `social_account`: provider, external account ID, encrypted OAuth credentials, expiration and scopes.
- `post`: canonical content and creation status.
- `post_variant`: platform-specific text, media, and settings.
- `media_asset`: ownership, checksum, object-storage key, MIME type, dimensions.
- `publication`: one post variant intended for one account and scheduled time.
- `publish_attempt`: immutable attempt record, provider response, external post ID and failure category.
- `api_key` and `webhook_subscription`: later public API integrations.

A publication is the idempotency boundary. Editing content after scheduling creates a new revision; the worker publishes the recorded snapshot, not whatever happens to be in the editor later.

Initial API routes: `/v1/session`, `/v1/accounts`, `/v1/posts`, `/v1/publications`, `/v1/media`. Routes are scoped to an authenticated workspace; server-side authorization checks apply to every read and write.

## Publishing reliability

Start with PostgreSQL as the job source of truth; do not require Redis, a broker, and Temporal before the first useful release.

- In one database transaction, create or revise a publication and its due job.
- Claim due rows with a lease and row locking, e.g. `FOR UPDATE SKIP LOCKED`, or a cloud equivalent that preserves ownership.
- Persist state transitions: `scheduled -> claimed -> publishing -> published | failed | unconfirmed`.
- Record each attempt and provider-generated external ID.
- Retry proven transient failures with bounded exponential backoff and rate-limit handling.
- Do not blindly retry a request that may already have published. Mark it `unconfirmed`, reconcile against the provider if supported, or request manual review.
- Run a backstop sweep for lost claims, expired credentials, and late publications.
- Treat provider create-post APIs as potentially non-idempotent. No system can promise exactly-once delivery without provider cooperation.

Support per-provider limits, quiet failures with diagnostic records, manual retry, and user-visible scheduled/publishing/published/failed/unconfirmed status.

## Secrets and trust boundaries

Never put social access tokens or app secrets in browser storage. Encrypt credentials at rest with a per-deployment key and restrict decryption to the publisher/auth layer. Use OAuth with state and PKCE where supported, validate callback URLs, and maintain token refresh locking. All webhook payloads need signature verification and replay protection. Validate uploaded media and public URLs to prevent SSRF. Keep all operations tenant-scoped and support account disconnection and data deletion.

For self-hosted installs, users generally register their own developer applications and configure OAuth credentials. A managed instance may use J-Post's approved developer apps. Approval and provider terms are release gates, not assumptions.

## Deployment profiles

- Local: Bun services, PostgreSQL, and a local filesystem/media adapter.
- Generic self-host: a documented Docker Compose profile, portable to a VPS or VM on any cloud that supports Docker.
- Alchemy Cloudflare: Worker/cron/queue/R2 resources where compatible, plus PostgreSQL reachable through an approved connection or managed provider. A Cloudflare-only account does not automatically include PostgreSQL.
- Alchemy AWS: an independently maintained compute/scheduler, PostgreSQL, and S3 profile.

Alchemy supports multiple provider Layers, but its resource support does not mean every cloud can execute the same deployment manifest unchanged. Each profile gets its own end-to-end installation and publishing acceptance check. The first production profile will be chosen after a local proof.

## Reference implementation

Postiz currently separates frontend, backend, and Temporal orchestrator, with PostgreSQL, Redis, and storage. Its publishing workflow code explicitly treats uncertain network outcomes as potentially duplicate-producing. That is the behavior to preserve, not its dependencies.

- https://github.com/gitroomhq/postiz-app
- https://github.com/gitroomhq/postiz-docs/blob/main/self-host/architecture.mdx
- https://alchemy.run/infrastructure-as-code/provider/
- https://alchemy.run/getting-started/
