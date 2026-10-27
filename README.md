# J-Post

J-Post is a social publishing app for people who manage multiple accounts.

Write once, customize per network, and schedule delivery. Run it on infrastructure you control, as one container plus PostgreSQL, or pay for a managed instance.

Status: architecture and product planning. No application runtime exists yet.

## Proposed stack

- Solid 2 for the web application, as a Vite SPA (Solid 2 is currently a release candidate).
- Bun for package management and server-side execution.
- Effect for the API, domain services, errors, and resource ownership.
- PostgreSQL for accounts, drafts, publish jobs, and delivery records. The job queue is a leased PostgreSQL table; no Redis or Temporal.
- A single API and a separate long-lived publishing worker, run as a container on every target. Web, CLI, and agent clients share that API.
- Docker Compose as the first production profile, then Alchemy 2 profiles for AWS and Cloudflare (Alchemy 2 is currently in beta).

The first code milestone is a local end-to-end flow that saves a draft, schedules it, and publishes it to a test adapter. We then add Bluesky and Mastodon, followed by officially approved commercial networks.

A self-hosted install ships with Bluesky, Mastodon, and any network you register your own developer app for. Approved Instagram, TikTok, LinkedIn, and X apps are part of the managed tier.

## Plans

- [Architecture](docs/architecture.md)
- [Product and business](docs/product-and-business.md)
- [Implementation plan](docs/implementation-plan.md)
- [Engineering instructions](AGENTS.md)

No license has been selected yet. Postiz is AGPL-3.0; J-Post is being designed as an independent implementation. Do not copy Postiz source code or UI assets into this repository without a separate license review.
