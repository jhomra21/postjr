# Product and business

## Who J-Post is for

Start with independent developers, founders, and small teams promoting their own products across multiple social accounts. They want to schedule one message, adjust copy by platform, and see which posts actually published. Do not begin with agency approvals, a social inbox, AI-generated videos, or an all-in-one marketing suite.

The product idea is closer to Post Bridge's simple cross-posting workflow. Postiz is the main public technical reference. J-Post should be an independent product with its own UI.

## First paid promise

A person can connect their approved social accounts, draft a post, preview the per-network variants, set a schedule, and trust J-Post to publish it or explain why it failed. They can do the same thing through an API later.

V1 UI needs five areas: connections, composer, queue/calendar, publishing history, and settings. One Solid web app is enough. Billing appears only on managed cloud.

## Scope and release gates

1. Local proof: create draft, schedule, publish through a local fake adapter, view result.
2. Real integrations: Bluesky and Mastodon for early end-to-end coverage. Add image support once text is reliable.
3. Managed beta: billing, isolated workspaces, protected secrets, backups, operational alerts, provider connection health, terms and privacy policy.
4. Commercial network expansion: LinkedIn, Instagram, Threads, and other networks only once API access, UX constraints, app verification, quotas, and recurring costs are confirmed.
5. Later: CLI, REST API, MCP, analytics, video upload, bulk tools, approvals and shared teams.

Each social network needs a capability table: auth type, scopes, text limit, image/video constraints, publication visibility, status lookup, idempotency, token expiry, review status, and quota/cost.

TikTok Direct Post limits unaudited apps to private posts. Meta's Instagram publishing endpoints require specific account types and permission scopes. Do not claim support for these networks merely because the HTTP adapter compiles.

## Pricing hypothesis, not a commitment

- Self-host: free application source, with users covering cloud costs and developer-app access; licensing decision remains open.
- Managed Solo: $19/month for up to five social accounts.
- Managed Team: $49/month for up to twenty accounts and shared workspaces.

Start with a manual beta before offering yearly contracts. Avoid claims of unlimited media processing or guaranteed availability. Set fair-use and API quota policies after real measurements. Check Stripe fees, OAuth platform charges, media storage/egress, backups, observability, payment disputes, and support per paying workspace.

As of October 2026, public listed monthly comparables include Postiz from $29/month for five channels and Post Bridge Marketer at $39/month for fifteen accounts; both have higher tiers. Prices and included features may change.

Sources:
- https://postiz.com/pricing
- https://www.post-bridge.com/
- https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post
- https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api

## Managed-cloud boundaries

Do not maintain a private fork of the publishing engine. Build one product and one release process. Managed cloud adds onboarding, hosted OAuth application credentials, Stripe subscriptions, limits, backup/restore, audits, email notifications, and incident handling.

Use Stripe Checkout, customer portal, and signed webhook processing. Persist subscription entitlement state and reconcile it rather than trusting a client-side redirect. Billing failure must not silently discard already scheduled posts; establish a clear grace period and downgrade policy before charging customers.

## Open-source decision

Postiz source is AGPL-3.0. Do not copy implementation files, source layouts verbatim, branding, screenshots, or UI assets into an independently licensed product. Read and compare public behavior and protocols, then implement our own code.

Before publishing J-Post, decide between AGPL-3.0, Apache-2.0, and a documented dual-license approach. An AGPL project can sell a managed service, but its terms also apply to redistributed or network-accessible derivative software. Get a license review before importing third-party code.

## Metrics to track after launch

- Connection success per provider
- Percentage of scheduled publications successfully delivered
- Unconfirmed and duplicate publication incidents
- Time from signup to first successful post
- Trial-to-paid conversion, churn, and monthly gross margin

No AI-generation costs or guaranteed outcomes are assumed in these numbers.
