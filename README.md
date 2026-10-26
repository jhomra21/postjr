# J-Post

J-Post is a social publishing app for people who manage multiple accounts.

Write once, customize per network, and schedule delivery. Run it on infrastructure you control or pay for a managed instance.

Status: architecture and product planning. No application runtime exists yet.

## Proposed stack

- Solid 2 for the web application (currently a release candidate).
- Bun for package management and server-side execution.
- Effect for the API, domain services, errors, and resource ownership.
- PostgreSQL for accounts, drafts, publish jobs, and delivery records.
- Alchemy 2 for deployment definitions (currently in beta).
- A single API with a separate scheduled publishing process. Web, CLI, and agent clients share that API.

The first code milestone is a local end-to-end flow that saves a draft, schedules it, and publishes it to a test adapter. We then add Bluesky and Mastodon, followed by officially approved commercial networks.

## Plans

- [Architecture](docs/architecture.md)
- [Product and business](docs/product-and-business.md)
- [Implementation plan](docs/implementation-plan.md)
- [Engineering instructions](AGENTS.md)

No license has been selected yet. Postiz is AGPL-3.0; J-Post is being designed as an independent implementation. Do not copy Postiz source code or UI assets into this repository without a separate license review.
