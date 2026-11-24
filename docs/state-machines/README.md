# State machines

PostJr's server and web app hold many things that move between states: a publication, a subscription, a connected account, a webhook delivery, a composer's save. Each map below lists those machines, their states and moves, where the code makes each move, and the problems found when they were only implicit. Each problem ends with how it was settled: "Fixed: <commit subject>", "Gone with Composer v2", "Not real", "By design" or "Not fixed", with the reason.

| Map | Covers | Fixed in |
| --- | --- | --- |
| [publishing.md](publishing.md) | A publication from scheduled to published or failed, thread parts and their gates, attempts, provider waits, reconcile after a lost answer, the scheduler's claim, lease, sweep and alarm, deletion from the network, approval holds, rate-limit waits, metrics on publications | Batch B |
| [accounts-billing.md](accounts-billing.md) | Subscription, plan price changes and entitlement, Stripe events, Checkout, connected accounts and their health, credentials refresh, sign-in and identity, account deletion, API keys, MCP OAuth, abuse limits including trial AI description quota | Batch A |
| [background.md](background.md) | Recurring series, feeds, outgoing webhooks, client review links, media assets, short links, analytics reads, follower snapshots, channel purge and read permission, the workspace Durable Object's alarm, daily maintenance | Batch C |
| [frontend.md](frontend.md) | Composer autosave and send, media attachment, freshness and stale tabs, paging, sign-in, pending buttons, calendar drag, command palette, accounts, settings, review, analytics page and long-lived web state, how a publication is shown | Batch D |

Each map has a "Decisions taken" section that records what was chosen where more than one behaviour was reasonable, and why.

## Where the machines live

- Publication states and the moves between them: `packages/domain/src/publication.ts` (`PublicationStates`, `PublicationEvents`); every write goes through `move` and `transition` in `apps/worker/src/publisher/transitions.ts`, a compare-and-set on the state it leaves. The table's CHECKs (migration 0043) refuse a row that disagrees.
- Connected account health: `channelStep` in `packages/domain/src/channel.ts`, applied by `applyChannelEvent` in `apps/worker/src/channels.ts`.
- When something is next due (a publication, a feed, a webhook delivery): `deadlineOf` and `earliest` in `packages/domain/src/deadline.ts`, and the SQL in `publicationDeadlines`, `feedDeadlines` and `webhookDeadlines` (`apps/worker/src/publisher/due.ts`).
- Subscription status and what it allows: `packages/domain/src/billing.ts`, written only by the Stripe webhook and the daily reconcile (`apps/worker/src/billing-webhook.ts`, `billing-reconcile.ts`).
- Analytics read schedule: `nextRead` and `ANALYTICS` in `packages/domain/src/networks.ts`; `metrics_due_at` is swept hourly by `sweepMetrics` in `apps/worker/src/metrics.ts`.
- How the web app shows a publication: `shownState`, `worstState` and `isInFlight` in `apps/web/src/format.ts`.

## Adding to a machine

Add the state or event to its one definition first, then the move that reaches it, as a compare-and-set on the state it leaves. Write a failing end-to-end test that drives the new path, and record the decision in the map's "Decisions taken" section.
