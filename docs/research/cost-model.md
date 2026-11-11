# What J-Post costs to run on Cloudflare

This is a measured model, not a guess. A local instance plays a scripted day for 100 users, counts every unit Cloudflare bills for, prices the units, and projects a month at 100, 1,000, 10,000 and 100,000 users. Run it again after any change that touches request counts, D1 queries or Durable Object use.

Prices were read from Cloudflare's pricing pages on 2026-11-10. Each price in `e2e/cost/prices.ts` has its source URL and fetch date next to it. All figures use the Workers Paid plan: $5 a month, with the included amounts subtracted before anything is billed.

## How to run it

```
bun run cost light 100      # or medium, heavy, all
bun run cost reproject      # prices the stored receipts again after a price or model change
bun run cost calibrate      # 5 heavy users on a quiet machine: prints DO_MS and COMPLETION_MS for model.ts
bun run cost check          # the honesty check below
bun run cost off            # proves the meter is absent when FAKE_METER is unset
```

Each profile writes `e2e/cost/results/<date>-<profile>.json` (the receipt) and rewrites `e2e/cost/report.html`, a self-contained page with three charts: monthly cost by users, cost split by service, units per user-day. A run is only valid if every request succeeded and every scheduled copy was published. The three receipts here are valid: 200, 1,000 and 6,000 publications published, 0 failed requests. Each receipt also records the publish latency (each copy's due time to the `published` socket event: p50, p95, max) and the number of Workers AI calls the fake network received.

Set `COST_PORT_SHIFT` to run next to other instances (the stack uses ports 7400 and 7401 plus the shift).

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
| Images | none | none | every third post, uploaded as a JPEG as the composer does; every second of those has no embedded caption, so the composer asks the model to describe it at upload and sends its own 1024 px JPEG |
| Agent | no | no | `wait_for_publications` for every post, repeating 25 s waits |

Each user signs up once, which creates one workspace and so one Durable Object. A "day" is compressed into a window (2, 7 and 20 minutes) so alarms fire in real time. The tab's read mix comes from `apps/web/src` (what each page and the socket reconnect fetch), described in `e2e/cost/user.ts`. The daily maintenance cron runs twice through `/cdn-cgi/handler/scheduled`; the first run also includes the weekly media sweep, so the model charges the sweep one day in seven.

## Units per user per day (measured at 100 users, then scaled)

| Unit | light | medium | heavy |
| --- | --- | --- | --- |
| Worker requests | 87 | 232 | 566 |
| Worker CPU, ms (estimated, see below) | 288 | 780 | 2,007 |
| Handler wall time, ms (context only, load-dependent) | 7,392 | 30,416 | 122,450 |
| Durable Object requests | 16 | 52 | 297 |
| Durable Object duration, GB-s (modelled, see "Durable Object duration") | 0.002 | 0.005 | 9.79 |
| D1 queries | 500 | 1,347 | 3,940 |
| D1 rows read | 9,087 | 26,844 | 137,136 |
| D1 rows written | 59 | 251 | 1,394 |
| Queue messages (operations) | 3 (9) | 12 (36) | 64 (192) |
| R2 class A / class B | 0 / 0 | 0 / 0 | 5 / 40 |
| Images transformations | 0 | 0 | 0 (was 2) |
| Workers AI calls / neurons (estimated) | 0 / 0 | 0 / 0 | 2 / 8.7 |
| D1 stored, first day | 3.7 KB | 11 KB | 63 KB |
| R2 stored a day | 0 | 0 | 976 KB |

Handler wall time swings with how loaded the local runtime is (see "Local runtime is saturated"); the other rows do not. Durable Object duration no longer does: it is computed from counts and two measured constants.

## Monthly cost

Plan fee included. Workers CPU time is in the total, priced from the estimate below.

| Users | light | medium | heavy |
| --- | --- | --- | --- |
| 100 | $5.00 (free plan fits) | $5.00 (free plan fits) | $5.00 |
| 1,000 | $5.00 | $5.18 | $10.88 |
| 10,000 | $12.26 | $58.46 | $555.89 |
| 100,000 | $243.93 | $1,088.78 | $6,393.13 |

These are receipts of 2026-11-11 priced with the modelled Durable Object duration. Heavy uses 9.79 GB-s per user-day: about 294,000 GB-s a month at 1,000 users (under the 400,000 allowance, $0), 2.94 million at 10,000 ($37.50 after the allowance and rounding up to 3 million) and 29.4 million at 100,000 ($362.50). Earlier versions of this table priced the duration the local run happened to measure (22.08 GB-s on a loaded machine, $12.50 at 1,000 users); see "Durable Object duration". The hill-climb tables below were written with the duration line left out and are unchanged.

### Cost hill climb, 2026-11-11

Two changes cut the heavy profile: the composer sends its own description JPEG (no Images transformation) and live events refetch only the views they can change. The same harness, with the CPU estimate and the latency record, ran on the tree before and after. Light and medium did not get dearer.

| Users | light before / after | medium before / after | heavy before / after |
| --- | --- | --- | --- |
| 1,000 | $5.00 / $5.00 | $5.18 / $5.18 | $38.69 / $10.94 |
| 10,000 | $12.51 / $12.26 | $59.08 / $58.44 | $820.21 / $518.89 |
| 100,000 | $246.73 / $244.05 | $1,097.01 / $1,088.71 | $9,072.08 / $6,036.62 |

The heavy figures leave out the Durable Object duration line, which depends on how loaded the local runtime is. Both columns are priced with the corrected model (queue CPU per message, see "Worker CPU estimate"): the "before" receipts were measured before the cost changes and priced again with `bun run cost reproject`, so the two columns compare like for like. The "before" receipt as measured is $51.19, $920.21 and $9,997.08; its duration line is $12.50, $100 and $925 (24.75 GB-s per user-day in that run). The "after" receipt as measured is $23.44, $606.39 and $6,861.62; its duration is $12.50, $87.50 and $825 (22.08 GB-s per user-day). Heavy at 1,000 users, per service:

| Service | before | after |
| --- | --- | --- |
| Plan | $5.00 | $5.00 |
| Workers requests | $2.35 | $2.15 |
| Workers CPU (estimated) | $0.66 | $0.62 |
| Durable Objects requests | $1.20 | $1.20 |
| Durable Objects duration | $12.50 (24.75 GB-s a day, load) | $12.50 (22.08 GB-s a day, load) |
| Queues | $1.90 | $1.90 |
| R2 | $0.08 | $0.08 |
| Images | $27.50 | $0 |
| Total | $51.19 ($38.69 without duration) | $23.44 ($10.94 without duration) |

That is a 72% cut against the duration-free "before" figure and 54% against the measured one, because both measured runs sit on the duration cliff; the target was 75% of the duration-free figure (about $9.70). What remains above the plan fee sits in lines that cannot move without changing what they are for: Durable Object requests ($1.20), Queues ($1.90) and the Workers request line ($2.15). See "Measured and left alone". Durable Object duration is a cliff: past 400,000 GB-s the line rounds up to a whole million ($12.50). Heavy at 1,000 users used about 310,000 GB-s in an earlier run and about 662,000 in this one, so the same tree lands on either side depending on how loaded the machine is.

The receipts in `e2e/cost/results/` are the "after" runs of 2026-11-11 on the final tree, rerun after the two harness fixes below; `e2e/cost/results/before/` holds the "before" run (the tree before the cost changes, with the new harness), re-priced with the fixed model. Its measurements are untouched.

### Harness fixes, 2026-11-11

Two review findings changed the numbers. The new "after" receipts are new runs, so every line moved a little (light at 100,000 users went from $228.76 to $244.05, mostly the completed day and the per-message CPU). Both sides now use the same model.

1. **Incomplete day.** A user's day ended as soon as every copy scheduled so far was final, even when later posts were not scheduled yet. The light receipt called itself valid with 200 publications and 156 latency samples: the other 36 finished with the 100 maintenance messages, where `dailyOfTwo` charged them at a seventh of their weight and the latency statistics did not see them. A user's day now ends only after scheduling has finished and every planned copy is final, and a run whose latency samples differ from its planned publications is marked invalid before maintenance starts. All three new receipts have samples equal to publications (200, 1,000, 6,000).
2. **Queue CPU per batch.** The 3.8 ms warm figure was profiled on one queue message but was multiplied by `workers.requests.queue`, which counts batch invocations (up to 4 messages each; the old heavy receipt charged 6,000 messages 1,500 times). Warm CPU is now charged per consumed message (`queues.consumed`) and the cold increment per batch. `bun run cost check` asserts the arithmetic (4 messages in 1 batch = 15.454 ms) and that consumed messages are at least the batches. `reproject` rebuilds Worker CPU from the receipt's stored class totals, so it also fixes the old receipts.

The first version of this table (before review) read $5.00 / $5.11 / $37.89 at 1,000 users, $11.27 / $54.77 / $838.42 at 10,000 and $229.62 / $1,049.62 / $9,294.39 at 100,000. The changes then: Durable Object requests, duration and SQLite rows are now rounded up to the next million after the allowance (Cloudflare's Durable Objects pricing page states this rule; the Workers, D1, Queues and R2 pages state none, so nothing else is rounded), duration now counts every handler that runs (including the socket accept and close), queue retry reads count only redelivered messages, and R2 storage is the average of daily peaks.

If handler wall time were all billed CPU time, add: light $40 / $406 at 10k / 100k users, medium $79 / $797, heavy $690 / $6,905. That is the old upper bound; it is kept only as context. Each average millisecond of CPU per Worker request adds about $0.52 (light), $1.39 (medium) or $3.40 (heavy) a month at 10,000 users.

Cost split at 10,000 users (before the plan fee):

| Service | light | medium | heavy |
| --- | --- | --- | --- |
| Workers (requests and CPU) | $5.98 | $21.97 | $60.02 |
| Durable Objects | $0.60 | $2.25 | $100.55 (with $87.50 of duration) |
| D1 | $0 | $25.30 | $387.58 |
| Queues | $0.68 | $3.92 | $22.64 |
| R2 | $0 | $0 | $5.09 |
| Images | $0 | $0 | $0 (was $297.50) |
| Workers AI | $0 | $0 | $25.50 |

At 10,000 users D1 is 75% of the duration-free heavy bill. It is the next place to look.

## Durable Object duration

The measured duration was the union of each object's handler wall time in the compressed run, and it moved with the machine: heavy at 1,000 users read about 310,000 GB-s a month on a quiet run and 662,000 on a loaded one, either side of the 400,000 allowance ($0 against $12.50, since duration is billed rounded up to the next million GB-s). Two things drove that. Almost all of it is the agent's wait: `waitForEvent` holds an RPC open until a notify names one of its copies or its timer fires, `waitForPublications` reopens it each round, and the harness agent starts 5 s before a post is due and loops until every copy is final, so a post holds the object for the lead plus the publish latency. A loaded machine stretches the latency. And the compressed day puts one user's posts about 40 s apart, so slow holds overlap and the union under-counts what a real day (posts hours apart) would bill.

Cloudflare's rules ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)): an object is billed for wall-clock time while a request or event is processing (awaited I/O included) and while a `setTimeout` is pending; an idle object that can hibernate is not billed, so there is no idle tail; sockets accepted with `acceptWebSocket` and auto-response pings add no duration; duration is per object, shared by concurrent requests, billed at 128 MB.

The model therefore prices a count and two measured numbers (`model.ts`):

```
durationGbSeconds per user-day =
  ( agentPosts x (agentLeadMs + COMPLETION_MS) + sum over handlers except waitForEvent of runs x DO_MS[handler] ) / 1000 x 0.128
```

- `agentPosts` is the profile's posts when it has an agent (15 for heavy). `agentLeadMs` (5,000 ms, `profiles.ts`) is a harness assumption about agent behaviour: how long before a post is due an agent starts waiting. It is not measured and it is the input that matters most.
- `COMPLETION_MS` is quiet publish latency: the median time from a post's due time until every copy is final, 92 ms.
- `DO_MS` is the median wall time per run of each other handler (`alarm` 7 ms; `fetch`, `notify`, `cancelWait`, `armBefore`, `webSocketClose` read 0 ms on the meter's 1 ms clock, means 0.0 to 0.3 ms). `waitForEvent` is left out of that sum because a hold is already counted per post; counting its runs too would count it twice.
- Both constants come from `bun run cost calibrate` (5 heavy users, quiet machine; it fails unless the day ended within 1% of its last due time and p95 publish latency was under 2 s), measured 2026-11-11 on one Windows machine. The calibration day ran 1.0002 of its plan, p95 115 ms; modelled 9.60 against observed 9.77 GB-s per user-day (1.7% apart).
- The old union stays in each receipt as `do.durationGbSecondsObserved`, not priced. A receipt also records `run.overrun` (day length over the planned length, from the last due time), `run.observedDurationUsable` (false when overrun is over 1.02 or p95 publish latency is over 2 s) and `run.agentWaits` (sessions, rounds and observed hold seconds: 1,500 sessions held 7,682 s, 5.12 s each). `report.html` shows the flag next to the observed figure. `bun run cost reproject` re-prices every stored receipt from its stored handler counts; receipts from before this model keep their old duration as the observed figure and carry no overrun, so only their p95 decides the flag.

Break-even against the 400,000 GB-s allowance, per heavy user-day (15 posts):

| Users | Allowance a user-day | Hold a user-day | Per heavy post |
| --- | --- | --- | --- |
| 100 | 133 GB-s | 1,042 s | 69 s |
| 1,000 | 13.3 GB-s | 104 s | 6.9 s |
| 10,000 | 1.33 GB-s | 10.4 s | 0.69 s |
| 100,000 | 0.133 GB-s | 1.04 s | 0.07 s |

Heavy holds 76.5 s a user-day (5.09 s a post), so at 1,000 users it sits at 73% of the allowance because of the 5 s lead assumption, not because of noise: an agent that starts about 1.8 s earlier crosses the line and adds $12.50. At 10,000 users and above, heavy is past the allowance under any lead above about 0.6 s.

Load independence, heavy at 100 users, same tree: a run on a quiet machine (p95 publish latency 240 ms, overrun 1.0002) modelled 9.790 and observed 9.758 GB-s per user-day. A run with a CPU burner on every core (100% CPU; the day took 1,642 s, overrun 1.025, p95 latency 542 s; 36 of its scheduling calls were refused because their due time had passed, so the receipt is marked invalid and was not kept) modelled 9.795 and observed 123.1. A third run on a busy shared machine (p95 99.6 s) modelled 9.790 and observed 52.1. The modelled figure moved by 0.05%; the observed one by a factor of 12, and `observedDurationUsable` was false on both loaded runs.

Caveats specific to this line:
- `alarm` runs `checkDueFeeds`, which takes seconds against real feeds and is instant against the local fake, so `DO_MS.alarm` is a lower bound. It runs 15 times per heavy user-day, so even 1 s each would add about 1.9 GB-s a user-day.
- The harness agent is one agent per post that starts exactly 5 s early. A real agent that polls earlier, later, or never waits changes the figure in proportion.
- Real publish latency includes the provider's response time, which holds the wait longer than the 92 ms measured against the fake.
- `waitForEvent` round counts move slightly with load (a wait round returns on any change to its copies), which moves the Durable Object requests line by cents, not duration.
- Light and medium have no agent, so their duration is the handler terms alone (0.002 and 0.005 GB-s a user-day).

## What drives the cost

1. **D1 writes and reads, heavy users.** About 1,400 rows written per heavy user-day; 50 million are included, then $1 per million. A scheduled copy writes rows in several tables, and each state change writes again. Reads are 138,000 rows per heavy user-day, mostly list queries the web app re-runs on every event.
2. **Image transformations (gone for the web app).** $0.50 per 1,000 after 5,000 free; this was the second-largest heavy line ($297.50 at 10,000 users). The composer now makes the JPEG the model reads (at most 1024 px on the long side, quality 0.85) and sends it with the describe request, so the server's `IMAGES.info` (free) finds it within bounds and skips the transform. Uploads from the API, MCP or agents that name no alt text still pay one transformation per description, as does anything the browser cannot decode (the composer then sends no frame) and a stored image described later without a frame. The harness plays only the web app's path; an API client that leaves alt text empty adds $0.50 per 1,000 such images.
3. **Worker requests.** The web app refetched six lists on every socket event. An event now names the views it can change (events.ts, `keysFor`): a copy moving to claimed, publishing or processing can only change the lists that draw in-flight copies, the posts and the open post or review; scheduled and settled copies refetch every publication list; failed, unconfirmed and published ones also refetch channels (a failure can turn a channel to needing a reconnect). A publishing event right after claimed draws the same ("Publishing" in both) and refetches nothing. Heavy went from 594 to 566 requests per user-day. Most of the rest is page loads (240) and the composer (135 + 75 after a schedule).
4. **Durable Object duration, agents.** A `waitForEvent` RPC stays open up to 25 s, and the object is billed for that time. Only the heavy profile has agents: 9.79 GB-s per user-day, which is $37.50 at 10,000 users and $362.50 at 100,000 (the line is $0 at 1,000). See "Durable Object duration".
5. Everything else (queues, R2, storage, the daily cron, DO requests) is small at 1,000 users.

## Speed and stability

Each receipt records `run.publishLatencyMs` (the due time of each copy to the `published` event on the user's socket) and `run.failureCount`. Every run below had 0 failures and every copy published.

| Profile | before p50 / p95 / max | after p50 / p95 / max |
| --- | --- | --- |
| light (200 samples) | 0.78 / 1.45 / 1.85 s | 1.19 / 2.04 / 2.79 s |
| medium (1,000 samples) | 0.15 / 1.05 / 1.53 s | 0.37 / 1.48 / 2.65 s |
| heavy (6,000 samples) | 0.13 / 36.6 / 41.0 s | 0.31 / 26.0 / 30.5 s |

The "after" rows are the receipts rerun after the harness fixes, on a shared machine; every sample count equals the planned publications. The "before" rows are the earlier receipts. Earlier runs on a quieter machine and other heavy runs gave: light 0.66 / 1.31 / 1.84 s, medium 0.17 / 1.08 / 2.00 s, heavy from 0.12 / 3.8 / 6.7 s to 97 / 154 / 159 s, so differences of this size are machine load, not the tree.

Failures: 0 in every valid run. Every copy published in every valid run.

Other work on this machine (other test suites, a game) kept the CPU at 50 to 99% during these runs, so absolute latencies moved by a factor of two or more between runs of the same tree. The back-to-back rows ran the tree before the cost changes and the final tree one after the other under the same conditions: medium got faster, light slower, inside the spread of the noise. The cost changes touch the browser's describe call, which refetches the browser makes and a few Worker response sizes; none changes how a copy is claimed, queued or published.

Heavy is not repeatable: 6,000 copies in a 20-minute window overload the local runtime, and some runs fall behind by minutes (the day takes 1,250 s for a 1,200 s window in every run). It happened in the "before" tree and the "after" tree alike, so the heavy numbers are not evidence of speed or slowness either way. I also tried waking agent waits only on final states (see "Measured and left alone"); it showed no gain I could measure, and I dropped it.

The describe flow in the composer e2e path (`alt-text.spec.ts`, "composer keeps a source caption..."; time from clicking "Use image" until the alt text field holds the description, which includes the browser making the frame) went from 214 to 234 ms (median 232, five runs) to 180 to 193 ms (median 184, five runs). The fake describer answers at once and the local Images binding is fast; in production the saved Images round trip is on top.

## Worker CPU estimate

The harness used to price handler wall time as an upper bound: about 196 ms a request, which overstates CPU by roughly 50 times (wall time includes waiting for D1 and queueing in a saturated runtime). It now prices an estimate:

| Request kind | Warm CPU | Cold CPU | Source |
| --- | --- | --- | --- |
| HTTP fetch (and a socket upgrade) | 3.0 ms | 13.1 ms | `GET /v1/posts?limit=20` on workerd (docs/effect-on-workers.md, scenario B) |
| Queue message | 3.8 ms | 16.5 ms | the one-image message, scenario C |
| Cron (`scheduled`) | 3.8 ms | 16.5 ms | not profiled; priced like a queue message |

The estimate is `warm + 2% x (cold - warm)` for each fetch (3.2 ms) and for the cron (4.1 ms). A queue message pays the warm 3.8 ms each, and the cold increment (2% x 12.7 ms) is paid once per batch invocation, since the warm figure was profiled on one message and a batch holds up to 4. That gives 288, 780 and 2,027 ms per user-day (the old per-batch math gave about 280, 746 and 1,827). Handler wall time is still printed, as context.

What is measured: the per-kind warm and cold figures, on one Windows machine with a CPU profiler (0.5 ms resolution), in workerd through wrangler. What is estimated: the 2% cold share (a guess; no deployed measurement exists), the cron figure, and that every fetch costs what a 20-row list read costs. Heavier requests (lists of 200 or 500 rows, uploads, the describe call) cost more, so a busy day's real average may be higher. The first Workers Logs `cpuTimeMs` read after a deploy should replace these figures.

## Measured and left alone

Durable Object requests ($1.20 at 1,000 heavy users) and Queue operations ($1.90) were measured per kind and not changed, because each candidate changes what the object or the queue is for.

Heavy, per user-day (100 users, 60 copies each):

| Durable Object handler | Calls | Why |
| --- | --- | --- |
| `notify` | 135 | one per `announce`: copies scheduled (15), claimed, publishing and published or failed (about 2 per copy) |
| `waitForEvent` | 87 | the agent's wait: it returns on any change to its copies and the Worker reads D1 and waits again |
| `armBefore`, `alarm`, `cancelWait` | 15 each | one per post for the first two; one per wait call for the third |

- `notify` for the claimed-to-publishing step cannot be dropped: the same call arms the alarm for the lease expiry (`wakeAt`).
- `waitForEvent` could wake only on final states (published, failed, unconfirmed, cancelled), because a wake on any other state only makes the Worker read D1 and wait again. That would save about a quarter of these calls, around $0.12 a month at 1,000 users, and changes when the agent's wait returns early on in-flight changes. Tried on the rebased tree, four heavy runs: Durable Object requests fell from 293 to 253 to 287 a user-day (about $0.15 a month at 1,000 users), but each held wait now lasts until a final state, and duration came out at 10.8, 27 and 73 GB-s a user-day against 9.8 and 10.3 on the unchanged tree. At 1,000 users the allowance is 400,000 GB-s, so a duration above about 13 GB-s a user-day buys back the $12.50 cliff for a $0.15 gain. The runs were also noisy (other work on the machine) so I could not rule out the change as a cause of slower publishing. Not kept.
- `cancelWait` is sent at the end of every wait round even when the wait has already resolved; skipping it would save 15 calls ($0.06).
- Queue: one message per publication (64 per user-day) and 3 operations per message (write, read, delete). A message per post would cut it by a factor of up to 4 and would put four channels in one retry, rate-limit and failure unit, which the per-channel lease isolation exists to prevent. Not done.
- Own-tab events: scheduling already revalidates the lists, and the schedule event refetches again (75 requests per heavy user-day). A tab cannot tell its own event from another client's, and the refetch after a response may land either side of the event's 100 ms window. Skipping it by timestamp would save up to $0.70 at 1,000 users on a quiet network and nothing on a slow one. Not done.
- First connect: the socket's first open revalidates everything that the page loaded a moment before (48 requests per user-day). Skipping it opens a window of one lost event; the app's design is that nothing stays stale after a connect. Not done.

## Measured, extrapolated and not measurable

Measured in the run: Worker requests (by entry point), D1 queries and rows read and written, Durable Object handler calls and their wall time, Durable Object storage calls, queue sends and consumes with message sizes, R2 operations and bytes, Images calls, cron and queue-consumer activity.

Extrapolated, by arithmetic from the measured day:
- Months are 30 days, every user acts every day, and there is no churn.
- Users scale linearly. Storage is the average of a growing month: day-one size plus half of 30 days of growth.
- The weekly media sweep is charged one day in seven.
- The tab's open time is not played in real time. Events that reach an open tab are counted for the whole day by scaling the refetches by the share of the day a tab is open (2%, 8%, 17%). A refetch caused by the user's own action is counted in full. The simulated tab refetches what events.ts would for each event (`eventReads` in `e2e/cost/user.ts` mirrors `keysFor`), and the simulated composer uploads a JPEG and sends a describe frame as the web app does; change one and change the other.

Computed by the harness, not measured:
- **WebSocket pings.** The web app pings every 30 s, and `setWebSocketAutoResponse` answers without waking the object, so the meter never sees them. They are computed from tab minutes: 60, 240 and 480 incoming messages a day, billed 20 to 1. Socket connects are one per session.
- **Workers AI neurons.** The fake network answers describe requests, so `env.AI` is never called locally. The calls are counted from the describe requests the fake network received (`describeCalls` in the receipt), and the model assumes 360 input and 40 output tokens per description and the published per-token neuron rates.
- **Worker CPU** is an estimate per request kind (see "Worker CPU estimate"), priced in the total.
- **R2 storage** is the average of each day's peak, with data added every day from empty, so the month averages 15.5 days' worth of a day's uploads.
- **Durable Object duration** is modelled from handler counts and the two constants in `model.ts` (see "Durable Object duration"). The local run's own wall-time union is kept as `do.durationGbSecondsObserved`, context only.

Not measurable here:
- **Workers CPU time as a measurement.** Only wall time is available from a local run. It includes waiting for D1 and queueing under a saturated local runtime, so it overstates CPU by a large factor. It is printed as context; the total uses the estimate.
- **Free-plan fit** is judged on requests, rows, queue operations and neurons only. The Free plan's 10 ms CPU limit per request cannot be checked.
- **Images repeat billing.** Cloudflare bills a repeated transformation once; the harness counts every call, so the figure is an upper bound (the profile's images are all unique, so the gap should be small).
- **Real network latency and provider rate limits.** Publishing runs against a fake network with no failures, so retries are not in the numbers.

## Caveats that move the answer

- **D1 rows read grow with the table, and the run had only 100 users.** Some queries scan by state instead of by workspace, so rows read per query rise as other users' rows accumulate. 9,307 rows read for 505 queries in the light profile (18 per query) is higher than the single-user count of about 1,200 rows for 514 queries in an earlier 2-user smoke run. At 100,000 users the D1 read line is probably understated. Reading it from 1,000 users upward is the next measurement to take.
- **Local runtime is saturated.** The harness caps itself at 24 requests in flight, because the dev proxy returns 502 when hundreds of sockets open at once. Days run longer than their windows. This changes timing, not counts of requests, rows or queue operations, but it is why wall time is not usable as CPU. It moves the observed Durable Object duration (which is why that figure is no longer priced) and, a little, the agent's wait rounds, because both follow how late publications are (see "Speed and stability"). Wait rounds are the one load-dependent input still counted: they are Durable Object requests, worth cents.
- **Fake provider answers instantly.** In production a publish takes the provider's latency, which holds a queue consumer open longer (not billed as wall time on Queues, but billed as CPU only while computing).
- **Usage shape.** Behavior comes from my reading of `apps/web/src`. A user who leaves several tabs open, or one whose phone reconnects often, costs more.
- **Prices change.** `bun run cost reproject` re-prices the stored receipts after `prices.ts` is edited.
