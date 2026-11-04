# J-Post

J-Post is a social publishing app for people who manage multiple accounts.

Write once, customize per network, attach images, and schedule delivery. J-Post publishes from Cloudflare without a browser open, and you can drive it from the web app, a REST API, or an MCP client.

Status: planning. No application code exists yet. The first version targets one owner publishing to Bluesky, Mastodon, Threads, Instagram and X.

## Stack

- Solid 2 single-page app, served as static assets by the Worker (Solid 2 is a release candidate).
- One Cloudflare Worker for the API, auth, MCP server, scheduler and publisher.
- Effect 4 for the API, domain services and typed errors.
- Cloudflare D1 for all data, R2 for images, Queues for delivery.
- Better Auth for sign-in with email and password, GitHub and Google.
- Alchemy 2 to declare the Cloudflare resources for local dev and deployment (Alchemy 2 is a beta).
- Bun for package management and scripts; Playwright for end-to-end tests.

Running your own instance means deploying into your own Cloudflare account and registering your own developer apps with each network.

## Plans

- [Implementation plan](docs/implementation-plan.md)
- [Architecture](docs/architecture.md)
- [Product and business](docs/product-and-business.md)
- [Engineering instructions](AGENTS.md)

No license has been selected yet. Postiz is AGPL-3.0; J-Post is an independent implementation. Do not copy Postiz source code or UI assets into this repository.
