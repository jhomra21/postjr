# Implementation plan

## Decision log

- Web: Solid 2. The latest observed 2.0 release is an RC; pin a known working build and confirm router, forms, and SSR compatibility before choosing a framework. Start with a Vite SPA if SSR does not deliver meaningful value.
- Runtime/package manager: Bun. Do not use npm for installation.
- Services: Effect. Keep pure business rules as simple functions.
- Data: PostgreSQL first, with explicit migrations.
- Background delivery: a leased PostgreSQL job table before adopting external orchestration.
- Infrastructure: Alchemy 2 (Effect-based beta). Keep deployment profiles separate and pinned.
- UI: one application. Do not build a mobile/desktop frontend until the core workflow works.
- Licensing: undecided; do not attach a license by assumption.

## Milestone 1: local vertical slice

1. Create a Bun workspace and Solid 2 Vite application.
2. Build Effect HTTP API and typed client. Implement workspace-less single-user mode locally, keeping a path to workspace scoping.
3. Add migration for posts, variants, publications, and attempts.
4. Implement create draft, edit draft, schedule, list queue, cancel schedule, and delivery history.
5. Add a fake provider that persists outbound requests to a local receipt file so the first end-to-end check does not need real credentials.
6. Add a publisher loop with claims, leases, retries, restart recovery, and failure classification.
7. Run an end-to-end browser workflow: draft -> schedule -> worker -> receipt -> published state. Save a replayable command, screenshot, and receipt file.

Exit: A user can close the tab, restart the worker, and still see the scheduled publication arrive once in the local fake adapter. A deliberately ambiguous provider timeout must not cause an automatic duplicate publish.

## Milestone 2: actual networks

Add Bluesky and Mastodon adapters behind the same provider contract. Build per-network preview, OAuth/session storage appropriate to each network, status reconciliation where supported, and a connection health screen. Test with dedicated disposable accounts and record published post URLs.

Do not launch with unsupported promises about Instagram, TikTok, or X.

## Milestone 3: first deployable stack

Implement one real Alchemy profile, plus Docker Compose for generic self-hosting. Deploy into a disposable account, run the same public-URL acceptance workflow, verify durable scheduling after restarts, and save deployment outputs. Then add a second cloud profile and run the same acceptance checks independently.

Do not imply universal one-click support until every advertised target is exercised.

## Milestone 4: managed beta

Add managed sign-up, workspaces, Stripe webhook-backed billing, event logs, credential encryption, alerting, backups, abuse/rate controls, public privacy/terms pages, and an incident procedure. Invite a small set of real users before a public launch.

## Early decisions still to validate

- Which two clouds to advertise first after the Docker baseline.
- Whether Cloudflare's execution model needs a separate queue/schedule adapter.
- Hosted PostgreSQL location for each deployment profile.
- How to provision per-user social OAuth apps on self-hosted domains.
- Which provider gives us the first commercially meaningful content publishing integration.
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
