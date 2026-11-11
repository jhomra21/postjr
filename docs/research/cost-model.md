# What J-Post costs to run on Cloudflare

This is a measured model, not a guess. A local instance plays a scripted day for 100 users, counts every unit Cloudflare bills for, prices the units, and projects a month at 100, 1,000, 10,000 and 100,000 users. Run it again after any change that touches request counts, D1 queries or Durable Object use.

Prices were read from Cloudflare's pricing pages on 2026-11-10. Each price in `e2e/cost/prices.ts` has its source URL and fetch date next to it. All figures use the Workers Paid plan: $5 a month, with the included amounts subtracted before anything is billed.

## How to run it

```
bun run cost light 100      # or medium, heavy, all
bun run cost reproject      # prices the stored receipts again after a price or model change
bun run cost check          # the honesty check below
bun run cost off            # proves the meter is absent when FAKE_METER is unset
```

Each profile writes `e2e/cost/results/<date>-<profile>.json` (the receipt) and rewrites `e2e/cost/report.html`, a self-contained page with three charts: monthly cost by users, cost split by service, units per user-day. A run is only valid if every request succeeded and every scheduled copy was published. The three receipts here are valid: 200, 1,000 and 6,000 publications published, 0 failed requests.

## How the counting works

One seam, `FAKE_METER=1`. With it set, `apps/worker/src/meter.ts` wraps the Worker's bindings (D1, the Durable Object stub, the queue, R2, Images, AI), the Worker's `fetch`/`scheduled`/`queue` entry points and the Durable Object's handlers. Each billable unit becomes one `[meter] {json}` line on stdout. The harness reads those lines from the dev log afterwards.

- Nothing is shared between isolates and nothing is written to D1, so the meter adds no billable units.
- D1 rows come from the `meta` object D1 returns for each query (`rows_read`, `rows_written`, `size_after`), not from an estimate.
- `FAKE_METER` is in the `fake` settings list in `infra/alchemy/alchemy.run.ts`, so any stage other than local dev and prod-style refuses it like the other fake switches. The `nodejs_als` compatibility flag (used to tie a D1 call to its request) is added only when it is set.
- Off by default: with `FAKE_METER` unset, `meterBindings` and `meterHandlers` return what they were given and the proxies never exist. `bun run cost off` signs up, connects a channel and reads a list against such an instance: `[meter] lines in dev.log: 0`.

### Honesty check: 1 user, 1 post

`bun run cost check` signs up one user, connects one fake channel, creates a post, schedules it three seconds out and waits for it. Every step has its own tag. The full output is in `e2e/cost/results/check-output.txt`.

| Step | Expected from the code | Meter |
| --- | --- | --- |
| Sign-up, D1 queries | rate-limit select and insert (2), user lookup (1), user, account and session inserts (3), workspace and member inserts (2) = 8 | 8 |
| Sign-up, D1 rows written | rate limit 3, user 3, account 3, session 4, workspace 2, member 2 (rows plus index entries) = 17 | 17 |
| Connect channel, D1 queries | session and user lookups (2), workspace of the user (1), duplicate check (1), insert (1), read back (1) = 6 | 6 |
| Create draft, Durable Object calls | none: `changedPost` announces only when a post has publications | 0 |
| Schedule, Durable Object calls | `armBefore` (posts.ts, schedule branch) and one `announce` = 2 | 2 stub calls, 2 handler runs |
| Whole flow, DO handler runs other than the alarm vs Worker-side stub calls | every handler run but the alarm has exactly one Worker-side caller | 9 and 9 |
| Whole flow, alarm runs | one post sets one alarm | 1 |

`bun run cost check` asserts every row above and exits non-zero if one differs. `bun run cost off` exits non-zero on a failed request or any `[meter]` line. A profile run saves its receipt and then throws if it is not valid.

Where I did not derive the number by hand: the D1 query counts of the create (13), schedule (22) and wait (7) steps. For those I read the printed SQL against the code path and found no query the code does not issue and none missing, but I did not independently predict the totals, so treat them as read rather than predicted.

## The day each profile plays

| | light | medium | heavy |
| --- | --- | --- | --- |
| Posts a day | 2 | 5 | 15 |
| Channels | 1 | 2 | 4 |
| Publications a day | 2 | 10 | 60 |
| App open | 30 min | 2 h | 4 h |
| Sessions a day | 2 | 4 | 6 |
| Images | none | none | every third post; every second of those has no alt text, so scheduling asks the model to describe it |
| Agent | no | no | `wait_for_publications` for every post, repeating 25 s waits |

Each user signs up once, which creates one workspace and so one Durable Object. A "day" is compressed into a window (2, 7 and 20 minutes) so alarms fire in real time. The tab's read mix comes from `apps/web/src` (what each page and the socket reconnect fetch), described in `e2e/cost/user.ts`. The daily maintenance cron runs twice through `/cdn-cgi/handler/scheduled`; the first run also includes the weekly media sweep, so the model charges the sweep one day in seven.

## Units per user per day (measured at 100 users, then scaled)

| Unit | light | medium | heavy |
| --- | --- | --- | --- |
| Worker requests | 89 | 238 | 583 |
| Handler wall time (CPU upper bound), ms | 5,597 | 12,130 | 114,205 |
| Durable Object requests | 15.4 | 51 | 296 |
| Durable Object duration, GB-s | 0.011 | 0.006 | 10.06 |
| D1 queries | 506 | 1,363 | 4,011 |
| D1 rows read | 9,310 | 27,679 | 138,390 |
| D1 rows written | 59 | 251 | 1,394 |
| Queue messages (operations) | 3 (9) | 12 (36) | 64 (192) |
| R2 class A / class B | 0 / 0 | 0 / 0 | 5 / 44 |
| Images transformations | 0 | 0 | 2 |
| Workers AI neurons (estimated) | 0 | 0 | 8.7 |
| D1 stored, first day | 3.7 KB | 11 KB | 62 KB |
| R2 stored a day | 0 | 0 | 985 KB |

## Monthly cost

Plan fee included. Workers CPU time is left out of the total (see the first caveat) and shown beside it.

| Users | light | medium | heavy |
| --- | --- | --- | --- |
| 100 | $5.00 (free plan fits) | $5.00 (free plan fits) | $5.50 |
| 1,000 | $5.00 | $5.18 | $37.93 |
| 10,000 | $11.33 | $54.88 | $844.16 |
| 100,000 | $229.76 | $1,049.74 | $9,306.58 |

The first version of this table (before review) read $5.00 / $5.11 / $37.89 at 1,000 users, $11.27 / $54.77 / $838.42 at 10,000 and $229.62 / $1,049.62 / $9,294.39 at 100,000. The changes: Durable Object requests, duration and SQLite rows are now rounded up to the next million after the allowance (Cloudflare's Durable Objects pricing page states this rule; the Workers, D1, Queues and R2 pages state none, so nothing else is rounded), duration now counts every handler that runs (including the socket accept and close), queue retry reads count only redelivered messages, and R2 storage is the average of daily peaks. The runs were repeated, so small differences in the measured units are in there too.

If handler wall time were all billed CPU time, add: light $33 / $335 at 10k / 100k users, medium $72 / $727, heavy $685 / $6,852. Real CPU is far below wall time. Each average millisecond of CPU per Worker request adds about $0.54 (light), $1.43 (medium) or $3.49 (heavy) a month at 10,000 users.

Cost split at 10,000 users (before the plan fee):

| Service | light | medium | heavy |
| --- | --- | --- | --- |
| Workers requests | $5.05 | $18.41 | $49.50 |
| Durable Objects | $0.60 | $2.25 | $50.70 |
| D1 | $0 | $25.30 | $387.78 |
| Queues | $0.68 | $3.92 | $22.64 |
| R2 | $0 | $0 | $5.54 |
| Images | $0 | $0 | $297.50 |
| Workers AI | $0 | $0 | $25.50 |

## What drives the cost

1. **D1 writes and reads, heavy users.** About 1,400 rows written per heavy user-day; 50 million are included, then $1 per million. A scheduled copy writes rows in several tables, and each state change writes again. Reads are 138,000 rows per heavy user-day, mostly list queries the web app re-runs on every event.
2. **Image transformations.** $0.50 per 1,000 after 5,000 free. In the heavy profile this is the second-largest line, from images without alt text that scheduling describes. If users supply alt text, or description is moved to a cheaper path, the line goes away. This is the line most sensitive to my profile choice.
3. **Worker requests.** The web app refetches six lists on every socket event, so a user with the app open causes many requests per publication.
4. **Durable Object duration, agents.** A `waitForEvent` RPC stays open up to 25 s, and the object is billed for that time. Only the heavy profile has agents: 10 GB-s per user-day, which with the other Durable Object lines is $51 a month at 10,000 users.
5. Everything else (queues, R2, storage, the daily cron, DO requests) is small.

## Measured, extrapolated and not measurable

Measured in the run: Worker requests (by entry point), D1 queries and rows read and written, Durable Object handler calls and their wall time, Durable Object storage calls, queue sends and consumes with message sizes, R2 operations and bytes, Images calls, cron and queue-consumer activity.

Extrapolated, by arithmetic from the measured day:
- Months are 30 days, every user acts every day, and there is no churn.
- Users scale linearly. Storage is the average of a growing month: day-one size plus half of 30 days of growth.
- The weekly media sweep is charged one day in seven.
- The tab's open time is not played in real time. Events that reach an open tab are counted for the whole day by scaling the refetches by the share of the day a tab is open (2%, 8%, 17%). A refetch caused by the user's own action is counted in full.

Computed by the harness, not measured:
- **WebSocket pings.** The web app pings every 30 s, and `setWebSocketAutoResponse` answers without waking the object, so the meter never sees them. They are computed from tab minutes: 60, 240 and 480 incoming messages a day, billed 20 to 1. Socket connects are one per session.
- **Workers AI neurons.** The fake network answers describe requests, so `env.AI` is never called locally. The model assumes 360 input and 40 output tokens per description and the published per-token neuron rates.
- **R2 storage** is the average of each day's peak, with data added every day from empty, so the month averages 15.5 days' worth of a day's uploads.
- **Durable Object duration** is the wall time of every handler that runs, the socket accept and close included (union per object), times 128 MB. Hibernated idle time is free and is not counted.

Not measurable here:
- **Workers CPU time.** Only wall time is available locally. It includes waiting for D1 and queueing under a saturated local runtime, so it overstates CPU by a large factor. It is priced as an upper bound and kept out of the total.
- **Free-plan fit** is judged on requests, rows, queue operations and neurons only. The Free plan's 10 ms CPU limit per request cannot be checked.
- **Images repeat billing.** Cloudflare bills a repeated transformation once; the harness counts every call, so the figure is an upper bound (the profile's images are all unique, so the gap should be small).
- **Real network latency and provider rate limits.** Publishing runs against a fake network with no failures, so retries are not in the numbers.

## Caveats that move the answer

- **D1 rows read grow with the table, and the run had only 100 users.** Some queries scan by state instead of by workspace, so rows read per query rise as other users' rows accumulate. 9,307 rows read for 505 queries in the light profile (18 per query) is higher than the single-user count of about 1,200 rows for 514 queries in an earlier 2-user smoke run. At 100,000 users the D1 read line is probably understated. Reading it from 1,000 users upward is the next measurement to take.
- **Local runtime is saturated.** The harness caps itself at 24 requests in flight, because the dev proxy returns 502 when hundreds of sockets open at once. Days run longer than their windows. This changes timing, not counts, but it is why wall time is not usable as CPU.
- **Fake provider answers instantly.** In production a publish takes the provider's latency, which holds a queue consumer open longer (not billed as wall time on Queues, but billed as CPU only while computing).
- **Usage shape.** Behavior comes from my reading of `apps/web/src`. A user who leaves several tabs open, or one whose phone reconnects often, costs more.
- **Prices change.** `bun run cost reproject` re-prices the stored receipts after `prices.ts` is edited.
