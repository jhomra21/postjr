# Implementation plan

## Decision log

- Web: Solid 2, pinned to a known working RC build. SolidStart went into maintenance mode when Solid 2 reached RC, so the web app is a Vite SPA served as static files; SSR is not planned for v1. Confirm router and forms against the pinned build before writing UI.
- Runtime/package manager: Bun. Do not use npm for installation.
- Services: Effect. Keep pure business rules as simple functions.
- Prerelease exposure: Solid 2 is an RC, Alchemy 2 is a beta, and Alchemy 2 installs an Effect 4 beta. Three pre-releases is a lot of upgrade churn for an open-source project with a small contributor pool. Pin every version, keep `infra/alchemy` on its own dependency set so the API and publisher pick their Effect major independently, and keep the Alchemy code thin. Fallback is Solid 1.x and Effect 3 if a pre-release bug blocks milestone 1 for more than a week.
- Data: PostgreSQL first, with explicit migrations. `workspace_id` on every table from the first migration.
- Background delivery: a leased PostgreSQL job table (`FOR UPDATE SKIP LOCKED`) on every target. The publisher is a long-lived container process everywhere. No per-cloud scheduler adapters.
- Deployment order: Docker Compose is the first production profile, then Alchemy AWS, then Alchemy Cloudflare.
- Infrastructure: Alchemy 2 (Effect-based beta). Keep deployment profiles separate and pinned.
- Positioning: own-infrastructure deployment is the wedge. API and MCP access are table stakes, not the differentiator. See docs/product-and-business.md.
- UI: one application. Do not build a mobile/desktop frontend until the core workflow works.
- Licensing: undecided. Decide before the repository goes public or takes its first outside contribution, whichever comes first.

## Parallel track: platform app reviews

File developer-app applications with Meta (Instagram, Threads), TikTok, LinkedIn, and X during milestone 1, not milestone 4. Reviews take weeks, they gate the business, and Bluesky and Mastodon prove the engine but not the market: the people who pay for schedulers are on Instagram, TikTok, and LinkedIn. Each application needs a privacy policy, terms, a demo video, and a reachable app URL, so stand up a minimal public site early. Record each network's capability table (see product doc) as part of the application work.

## Milestone 1: local vertical slice

1. Create a Bun workspace and Solid 2 Vite application.
2. Build Effect HTTP API and typed client. Run locally with one default workspace; every query is workspace-scoped from the start.
3. Add the first migration for workspaces, posts, variants, publications, and attempts, each with `workspace_id`.
4. Implement create draft, edit draft, schedule, list queue, cancel schedule, and delivery history.
5. Add a fake provider that persists outbound requests to a local receipt file so the first end-to-end check does not need real credentials. Give it switches for timeout-after-publish, timeout-before-publish, and rate-limit responses.
6. Add the publisher loop with claims, leases, retries, restart recovery, failure classification, and the reconcile step for `unconfirmed` attempts.
7. Run an end-to-end browser workflow: draft -> schedule -> worker -> receipt -> published state. Save a replayable command, screenshot, and receipt file.

Exit: A user can close the tab, restart the worker, and still see the scheduled publication arrive once in the local fake adapter. A deliberately ambiguous provider timeout must not cause an automatic duplicate publish: timeout-after-publish ends in `published` via reconciliation, timeout-before-publish ends in exactly one retry and one receipt.

## Milestone 2: actual networks

Add Bluesky and Mastodon adapters behind the same provider contract. This milestone also carries the credential work: encryption at rest with a per-deployment key, OAuth state and PKCE, and the token-refresh job with per-account locking and a connection health screen. Build per-network preview, status reconciliation where supported, and single-image upload with upload-time and schedule-time validation. Test with dedicated disposable accounts and record published post URLs.

Do not launch with unsupported promises about Instagram, TikTok, or X.

## Milestone 3: first deployable stack

Ship the Docker Compose profile first: one container for API and publisher, PostgreSQL, and an S3-compatible store. Deploy it to a disposable VPS, run the public-URL acceptance workflow, verify durable scheduling across container restarts, and save deployment outputs. Then implement the Alchemy AWS profile in a disposable account and run the same acceptance checks. Cloudflare comes after both, once Containers and Hyperdrive are proven for the publisher.

Do not imply universal one-click support until every advertised target is exercised.

## Milestone 4: managed beta

Add managed sign-up, hosted approved developer apps for the networks that have cleared review, Stripe webhook-backed billing, API keys, event logs, alerting, backups, abuse/rate controls, public privacy/terms pages, and an incident procedure. Invite a small set of real users before a public launch.

## Milestone 5: video

Per-network video capability tables, ffmpeg renditions, chunked and resumable uploads for the networks that need them, and the storage and egress cost model that comes with it. Scope this only after the managed beta has paying users on text and image posts.

## Early decisions still to validate

- Hosted PostgreSQL choice for the AWS and Cloudflare profiles.
- How self-hosters register and configure their own OAuth apps with the least friction, and whether to sell approved-app access to them later.
- Which commercial network clears review first and becomes the managed tier's lead integration.
- Whether the Alchemy 2 and Effect 4 betas stabilize before milestone 3, or the AWS profile ships on Alchemy 1.
- License and contribution model.

## Reference codebases

Use as comparisons, not templates to copy:

- https://github.com/anomalyco/opencode
- https://github.com/earendil-works/pi
- https://github.com/diffusionstudio/editor
- https://github.com/joshpuckett/dialkit
- https://github.com/solidjs-community/solid-primitives
- https://github.com/anomalyco/opentui
- https://github.com/gitroomhq/postiz-app

Writing pass: https://github.com/cursor/plugins/blob/main/pstack/skills/unslop/SKILL.md
