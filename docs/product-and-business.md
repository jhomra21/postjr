# Product and business

## Who PostJr is for

Start with independent developers, founders, and small teams promoting their own products across multiple social accounts. They want to schedule one message, adjust copy by platform, and see which posts actually published. Do not begin with agency approvals, a social inbox, AI-generated videos, or an all-in-one marketing suite.

The product idea is closer to Post Bridge's simple cross-posting workflow. Postiz is the main public technical reference. PostJr should be an independent product with its own UI.

## Why someone switches

"Simpler than Postiz, deeper than Post Bridge" describes features, not a reason to move. The reason to switch is deployment. PostJr is the scheduler you can run in your own cloud account in an afternoon, with a managed option for people who would rather not.

- Post Bridge is closed SaaS. Your tokens and content live on their servers, full stop.
- Postiz can be self-hosted, but its own pricing page calls self-hosting "a secondary option," and a one-click deployment provisions Temporal, Redis, Elasticsearch, and two databases alongside the app.
- PostJr v1 deploys as one Cloudflare Worker with D1, R2 and a queue into your own Cloudflare account, declared by one Alchemy file. A Postgres and Docker profile for running outside Cloudflare comes after v1. Your tokens never leave an account you control.

This pitch lands with developers, agencies with client-data obligations, and teams that already run a VPS. It prices up, not down, and it is consistent with every architectural choice in this plan. API and MCP access are expected on every plan in this market (Post Bridge includes both at $39), so they are table stakes, not the reason to switch.

The alternative considered was agent-first programmatic publishing. It was rejected as the lead because Post Bridge already sells API and MCP access on its entry tier; it stays in the roadmap as a feature.

## First paid promise

A person can connect their approved social accounts, draft a post, preview the per-network variants, set a schedule, and trust PostJr to publish it or explain why it failed. They can do the same thing through an API.

V1 UI needs five areas: connections, composer, queue/calendar, publishing history, and settings. One Solid web app is enough. Billing appears only on managed cloud.

## Scope and release gates

1. v1, with open sign-up and a private workspace per account: Bluesky, Mastodon, X and TikTok live at launch (Threads, Instagram and Facebook "Coming soon" until Meta approves the app), with text and images, a REST API with keys, and an MCP server, deployed on Cloudflare. docs/implementation-plan.md has the milestones.
2. Self-host release: install docs for deploying into your own Cloudflare account, then a Postgres and Docker profile.
3. Managed beta: billing, hosted approved apps, operational alerts, terms and privacy policy.
4. Network expansion: LinkedIn company pages through the Community Management API (personal profiles are live through Share on LinkedIn), public TikTok posts once TikTok audits the app (TikTok approved it on 2026-12-23, so drafts are live; YouTube Shorts are live since Google verified the app in November 2026), and other networks as each clears API access, app review, quotas and cost.
5. Later: analytics, video, bulk tools, approvals and shared teams.

Each social network needs a capability table: auth type, scopes, text limit, image/video constraints, publication visibility, status lookup, idempotency, token expiry, review status, and quota/cost.

TikTok Direct Post limits unaudited apps to private posts. Meta's Instagram publishing endpoints require specific account types and permission scopes. Do not claim support for these networks merely because the HTTP adapter compiles.

## What self-hosting actually includes

A self-hosted PostJr ships with Bluesky, Mastodon, and any network the operator registers an app for and gets approved. Instagram, TikTok, LinkedIn, YouTube, and X access is per-app and cannot be inherited from PostJr's managed apps. For an owner publishing only to their own accounts, Meta app roles and X prepaid credits are enough, without app review. Say this plainly in the README and the install guide.

That makes the approved integrations the managed tier's centerpiece, ahead of hosting and backups. Postiz already sells paid app-approval help to its self-hosters, which suggests a later add-on: approved-app access for self-hosted installs, if the networks' terms allow it.

## Pricing hypothesis, not a commitment

Do not undercut. A $10 gap does not move anyone off Buffer's free plan or Postiz's free self-host, and it signals a weaker product. Price at parity with Postiz per account and win on deployment model.

- Self-host: free application source, with users covering cloud costs and developer-app access; licensing decision remains open.
- Managed plans (owner decision, 2026-11-16, replacing the one $29 plan of 2026-11-13): Starter $29/month for 6 connected accounts, Pro $49 for 30, Agency $99 for 100, each also yearly ($279, $470, $950), API on every plan, 7-day free trial on any of them. The numbers live in `PLANS` (`packages/domain/src/billing.ts`); see `docs/billing.md`.
- Shared workspaces and per-member API keys are not built, so no plan offers them yet.

Start with a manual beta before offering yearly contracts. Avoid claims of unlimited media processing or guaranteed availability. Set fair-use and API quota policies after real measurements. Check Stripe fees, OAuth platform charges, media storage/egress, backups, observability, payment disputes, and support per paying workspace.

Public monthly list prices as of 27 October 2026:

| Product | Tier | Monthly | Accounts | Notes |
|---|---|---|---|---|
| Postiz | Standard | $29 | 5 | Unlimited posts; annual $23 |
| Postiz | Team | $39 | 10 | Unlimited posts |
| Postiz | Pro | $49 | 30 | Unlimited posts |
| Postiz | Ultimate | $99 | 100 | Unlimited posts |
| Post Bridge | Marketer | $39 | 15 | Unlimited posts, API and MCP included |
| Post Bridge | Operator | $99 | 99+ | $1 per account beyond 99, team invites |

Postiz is open source and free to self-host. Post Bridge's free tier is five posts. Buffer has a free plan. Prices and included features change; re-check before publishing a comparison.

Sources:
- https://postiz.com/pricing
- https://www.post-bridge.com/
- https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post
- https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api

## Managed-cloud boundaries

Do not maintain a private fork of the publishing engine. Build one product and one release process. Managed cloud adds onboarding, hosted OAuth application credentials, Stripe subscriptions, limits, backup/restore, audits, email notifications, and incident handling.

Use Stripe Checkout, customer portal, and signed webhook processing. Persist subscription entitlement state and reconcile it rather than trusting a client-side redirect. Billing failure must not silently discard already scheduled posts; establish a clear grace period and downgrade policy before charging customers. Built on 2026-11-13: a 7-day grace after the first failed payment, and copies already scheduled keep publishing even after it ends (`docs/billing.md`).

## Open-source decision

Postiz source is AGPL-3.0. Do not copy implementation files, source layouts verbatim, branding, screenshots, or UI assets into an independently licensed product. Read and compare public behavior and protocols, then implement our own code.

Choose the license on purpose, before the repository goes public. The options have different consequences for the managed business:

- AGPL-3.0: anyone can self-host; anyone who hosts it as a service for others must publish their changes. This is why Postiz chose it. It protects the managed tier from a competitor running PostJr against us without contributing back.
- Apache-2.0 or MIT: maximum adoption and the easiest story for contributors and enterprises. It also lets any cloud host PostJr commercially with no obligation to us.
- Dual licensing or a source-available license: more control, more friction, and a harder sell to contributors.

Default hypothesis is AGPL-3.0 with a contributor license agreement, because the reason to switch is self-hosting and the revenue is managed hosting; that is the combination AGPL is designed for. Get a license review before importing third-party code.

## Metrics to track after launch

- Connection success per provider
- Percentage of scheduled publications successfully delivered
- Unconfirmed and duplicate publication incidents
- Time from signup to first successful post
- Self-host installs that complete the acceptance workflow
- Trial-to-paid conversion, churn, and monthly gross margin

No AI-generation costs or guaranteed outcomes are assumed in these numbers.
