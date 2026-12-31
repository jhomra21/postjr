# What PostJr costs to run on Cloudflare

This is a measured model, not a guess. A local instance plays a scripted day for 100 users, counts every unit Cloudflare bills for, prices the units, and projects a month at 100, 1,000, 10,000 and 100,000 users. Run it again after any change that touches request counts, D1 queries or Durable Object use.

Prices were read from Cloudflare's pricing pages on 2026-11-10. Each price in `e2e/cost/prices.ts` has its source URL and fetch date next to it. All figures use the Workers Paid plan: $5 a month, with the included amounts subtracted before anything is billed.

## How to run it

```
bun run cost light 100      # or medium, heavy, all
bun run cost reproject      # prices the stored receipts again after a price or model change
bun run cost calibrate      # 5 heavy users on a quiet machine: prints DO_MS, OUTSIDE_HOLD_SHARE and COMPLETION_MS for model.ts, and fails on a loaded run or a model/meter gap
bun run cost check          # the honesty check below
bun run cost off            # proves the meter is absent when FAKE_METER is unset
```

Each profile writes `e2e/cost/results/<date>-<profile>.json` (the receipt) and rewrites `e2e/cost/report.html`, a self-contained page with three charts: monthly cost by users, cost split by service, units per user-day. A run is only valid if every request succeeded and every scheduled copy was published. The three receipts here are valid: 200, 1,000 and 6,000 publications published, 0 failed requests. Each receipt also records the publish latency (each copy's due time to the `published` socket event: p50, p95, max) and the number of Workers AI calls the fake network received.

Set `COST_PORT_SHIFT` to run next to other instances (the stack uses ports 7400 and 7401 plus the shift).

## What grows with the number of users

`bun run cost:scale` (`e2e/cost/scale.ts`, default 4,000 workspaces) answers a different question from the profiles: which statements read more rows because other people use PostJr, and which read far more than they return for one large account.

It fills the local D1 file with SQL (`scale-fill.ts`) at a tenth of the size and then at the full size, signs up the same small and large probe accounts in both, calls each endpoint and both scheduled runs, and records every statement's rows read and `EXPLAIN QUERY PLAN`. `full-sql.preload.ts` makes the meter log whole statements for this run only. The receipt is `e2e/cost/results/<date>-scale.json`: the mix and row totals, `growing`, `heavy`, every statement, endpoints, scheduled runs with the work they left behind, storage per table and index, and indexes no measured statement used. Run it before and after a change to a query or an index.

It uses ports 7420 and 7421 and the folders `e2e/.state-cost-scale-<size>`. Billing is on, against the fake Stripe. Rows read is the number to compare. Times come from one machine and a local runtime.

SQLite uses a partial index only for a query that repeats the index's `WHERE` in the same words: `state IN ('scheduled')` misses an index on `state = 'scheduled'`. `BY_STATE_SQL` (`publisher/held.ts`) is the predicate of `publication_workspace_state`, which holds a workspace's copies in every state but claimed, publishing and published. A unary `+` on a column (`+workspace_id = ?`) keeps SQLite from choosing that column's index, where a known id or a small partial index finds the rows sooner. `e2e/check-migrations.ts` asserts the plans that depend on either.

Measured on 2026-12-30 at 4,000 workspaces, before and after migrations 0062 and 0064 and the queued daily work (`2026-12-30-scale-before.json`, `2026-12-30-scale-after.json`; both daily runs include the weekly media sweep):

| | Before | After |
|---|---|---|
| Hourly run, rows read | 1,938,103 | 48,674 |
| Daily run, rows read | 14,035,997 | 11,498,490, of which the media sweep is 9,067,517 |
| Daily run, stale subscriptions left | 3,953 | 0 |
| Schedule a post, large account, rows read | 21,412 | 1,012 |
| Schedule a post, rows written | 21 | 23 |
| Queue work for one published copy, rows written | 26 | 28 |

Still growing with the number of workspaces: the token cleanup (1.77 million rows a day; its longest statement took 0.2 s) and the connected agents list. Post search and analytics still read one account's whole history. The local database was 1.6 GB, for 90 days of posts, about 1,400 bytes for each copy with its attempts and numbers; D1 holds 10 GB on the Paid plan.

## What grows with one account

`bun run cost:growth` (`e2e/cost/growth.ts`, about 20 seconds) asks whether one account's own data makes a request read more rows than it should. It grows one dimension at a time to n, 2n and 4n on one signed-up user, calls each endpoint once at each size and sums the rows its statements read. The run fails when log2(rows at 4n / rows at n) / 2 is above 1.3 (1 is linear, 2 is quadratic) and the growth is over 200 rows. No endpoint is excused. Run it after changing a query or an index, next to `cost:scale`, which grows the other accounts instead.

The dimensions: copies of one post (40 to 160 on two accounts: one waiting copy each, and older cancelled copies written straight to the database, because a reschedule no longer makes them), published history (1,000 to 4,000), waiting copies (200 to 800), the parts of one thread with four images each (6 to 24, the cap) and accounts one post goes to (25 to 100, the cap). It uses ports 7440 and 7441 and the folder `e2e/.state-cost-growth`, with billing off. The receipt is `e2e/cost/results/<date>-growth.json`.

Rescheduling or editing a post updates its waiting copies in place. Until 2026-12-31 it cancelled each one and inserted another, so older posts still hold many cancelled copies, and an Agency plan sends one post to 100 accounts. Rows read, measured on 2026-12-30 before and after migration 0065 and the once-per-post drafts answer (`2026-12-30-growth-before.json`, `2026-12-30-growth.json`), on 2026-12-31 once the post requests stopped reading the same rows twice (`2026-12-31-growth-before.json`), with the updates in place (`2026-12-31-growth.json`), with the post's token as the only check on the copies (`2026-12-31-growth-2.json`), and with that check made once for the whole save and each row counted once (`2026-12-31-growth-3.json`):

| | Before | After 0065 | Read once | In place | One check | One fence, now |
|---|---|---|---|---|---|---|
| Read a post with 40 / 80 / 160 copies | 1,018 / 3,618 / 13,618 | 299 / 579 / 1,139 | 93 / 173 / 333 | 94 / 174 / 334 | 93 / 174 / 334 | 93 / 173 / 333 |
| List its cancelled copies | 465 / 1,725 / 6,645 | 123 / 243 / 483 | 122 / 242 / 482 | 122 / 242 / 482 | 122 / 242 / 482 | 122 / 242 / 482 |
| Reschedule it | 2,415 / 7,940 / 28,586 | 899 / 1,704 / 3,310 | 218 / 383 / 709 | 170 / 293 / 537 | 164 / 287 / 531 | 112 / 194 / 356 |
| Read a post to 25 / 50 / 100 accounts | 766 / 2,766 / 10,516 | 194 / 369 / 719 | 64 / 114 / 214 | 63 / 113 / 213 | 63 / 114 / 214 | 63 / 114 / 214 |
| List its waiting copies | 862 / 2,962 / 10,912 | 291 / 566 / 1,116 | 266 / 516 / 1,016 | 265 / 515 / 1,015 | 265 / 516 / 1,016 | 265 / 516 / 1,016 |
| Edit it | 5,714 / 20,139 / 75,239 | 1,569 / 3,094 / 6,144 | 675 / 1,325 / 2,625 | 424 / 821 / 1,621 | 320 / 622 / 1,222 | 143 / 221 / 422 |
| Reschedule it | | 1,266 / 2,485 / 4,935 | 575 / 1,125 / 2,225 | 424 / 822 / 1,622 | 347 / 674 / 1,324 | 195 / 323 / 624 |
| Schedule it the first time | | 632 / 1,234 / 2,434 | 370 / 720 / 1,421 | 369 / 720 / 1,420 | 370 / 719 / 1,419 | 246 / 422 / 821 |
| Cancel it | | 698 / 1,370 / 2,720 | 269 / 519 / 1,019 | 219 / 417 / 817 | 217 / 419 / 819 | 217 / 418 / 819 |
| Analytics for its accounts | | 292 / 567 / 1,117 | 240 / 465 / 915 | 240 / 465 / 915 | 240 / 465 / 915 | 240 / 465 / 915 |
| List its accounts | | 55 / 105 / 205 | 29 / 54 / 104 | 29 / 54 / 104 | 29 / 54 / 104 | 29 / 54 / 104 |

Rows written changed only with the updates in place. D1 charges 1,000 times more for a row written than for one read, so this is most of what an edit costs:

| | Read once | In place and now |
|---|---|---|
| Edit a post to 25 / 50 / 100 accounts | 252 / 502 / 1,002 | 27 / 52 / 102 |
| Reschedule it | 251 / 501 / 1,001 | 101 / 201 / 401 |
| Schedule it the first time | 201 / 401 / 801 | 201 / 401 / 801 |
| Cancel it | 51 / 101 / 201 | 51 / 101 / 201 |

An edit that keeps the time writes one row per copy. A new time also moves three index entries, so a reschedule writes four. An insert writes eight and a cancel two.

What made the difference when the post requests began to read each row once:

- `readCopiesOfPosts` leads with the post, so the post, its series and its first media are read once instead of once per copy, and the copies are sorted in the Worker: a sort in SQL counts every row a second time.
- A save, schedule or cancel reads the post's open copies once. It used to read the whole post first, look up failures and cancel copies account by account, and read the copies again to announce them.
- Accounts are looked up by id from the list of ids. `id IN (SELECT value FROM json_each(...))` reads three rows for each id, `json_each` joined to the table reads two.

Until that last step the post's own update looked at every copy again, 303 rows for an edit to 100 accounts and 201 for a reschedule. Now everything that takes a waiting copy away from a save changes the post's token (docs/state-machines/publishing.md, section 9), and migration 0066 answers in one row whether an account was disconnected.

An edit to 100 accounts now reads each row about once in each of four steps: 101 for the open copies, 101 for the accounts, 101 for the update and 103 for the answer. What took it from 1,222 rows to 422:

- A save's batch asks once whether it won the post (`commitSave`, docs/state-machines/publishing.md, section 9), so its other statements name no other table. SQLite then updates the copies as it reads them, one row each instead of four, or three instead of six when the time changes and index entries move. An insert reads four instead of six. The form that walks the post's copies runs only for a text that goes to over a quarter of them; the others are found by id. With a different text for each of 100 accounts an edit reads 821 rows.
- A save that adds no waiting copy does not count the workspace's waiting copies, and one that keeps every time and adds no parts does not read the day around it (`scheduleLimits`). An edit with 800 other copies waiting reads 26 rows.
- The copies due within a day are summed in the Worker. The join to the accounts and the `GROUP BY` counted each row twice more.
- The accounts a save read are not read again for its answer, and a save to 50 accounts or more reads them by workspace, one row each instead of two.

A post to one account in a workspace of 100 went from 32 to 29 rows for a schedule, 36 to 29 for a reschedule and 33 to 25 for an edit; to three accounts, from 52 to 43, 60 to 43 and 55 to 35. Local times did not change beyond the noise.

Of the 821 rows of a first schedule, 400 insert the copies (each looks up its workspace, post and account), 201 are the limits, 101 the accounts and 103 the answer. A cancel still reads 819: its update takes 600, six for each copy, in every form tried (by post, by ids), because the copy moves between the partial indexes. It has read no accounts, so its answer still does.

An index on `post_id` for failed copies only would let a save skip the cancelled copies an older post has piled up, about one row each. It would write one more row when a copy fails and one more when that copy is retried, and none for a copy that publishes. It is not built.

A move could write three rows per copy instead of four if `publication_workspace_due_all` held only published copies. Scheduling and publishing a copy would write 17 rows together either way. It was tried on a scratch database on 2026-12-31 and is not built: SQLite checks `publication.workspace_id` when a workspace is deleted, and without an index on every copy that read 24,735 rows instead of 4, more with every customer. The weekly media sweep would read every workspace's copies too unless rewritten, and the unfiltered list read 610 rows instead of 524.

No dimension grows faster than its data any more. The queue work for one published copy still writes 12 rows (this run has no webhook endpoint, whose deliveries add the rest of the 28 above).

`returnsToDrafts` depends on every copy of a post, and each copy used to ask it of all the others. `readPublications` (`publications.ts`) now works it out once per post, in the statement that reads the copies, so the answer comes from one snapshot and costs no extra round trip. Two shortcuts keep small reads at their old cost: a published copy and the only copy of a post never need it. Indexes for each copy to seek by were tried first; they cost up to three more rows written per published copy, and D1 charges 1,000 times more for a row written than for one read.

The price of that step was more rows in some reads: 3 for a post with two waiting copies, 4 for a single waiting copy of a post with six, one per copy in a list of published copies (1,231 instead of 1,030 for 200), and twice as many for one waiting or cancelled copy of a post with a long past (172 instead of 87 at 160 copies). A list of one-account posts costs the same as before until it also holds a waiting or cancelled copy of a post with several copies; then the whole page is worked out, up to about twice the rows (5,257 instead of 2,438 for 400 copies, all states). All of these stay linear.

**Analytics reads an account's whole published history.** It is linear: 58,179 rows at 16,000 published copies. An index on (workspace_id, published_at) would cost one more row written per published copy, and at that size pays for itself only after about 275 views, so it waits until an account passes about 20,000 published copies. `due_at` cannot stand in for it, because a copy can be published any time after it is due.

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
| Modelled duration, heavy, 10 users, fixed counts and constants (notify 100 runs at 2 ms, alarm 20 runs at 10 ms with 0.5 of it outside holds, 15 posts of 5,000 + 100 ms) | (76,500 + 20 + 10) ms x 0.128 GB, the wait handler's 999 runs not counted | 9.79584 GB-s per user-day |
| Modelled duration, light, alarm 20 runs for 10 users at 10 ms | nothing is held, so the alarm's whole time counts: 2 x 10 ms x 0.128 GB | 0.00256 GB-s per user-day |
| Overlap rule: a wait on [0, 100] ms, an alarm on [90, 130], a notify inside it on [95, 105] | the alarm owns 40 ms and 30 of them are past the hold; the nested notify owns 0 | 40, 0 and 30 ms |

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
| Worker requests | 87 | 232 | 609 |
| Worker CPU, ms (estimated, see below) | 288 | 780 | 2,146 |
| Handler wall time, ms (context only, load-dependent) | 14,203 | 26,920 | 1,269,689 |
| Durable Object requests | 16 | 51 | 318 |
| Durable Object duration, GB-s (modelled, see "Durable Object duration") | 0.006 | 0.010 | 9.84 |
| D1 queries | 505 | 1,346 | 4,139 |
| D1 rows read | 9,038 | 26,826 | 144,335 |
| D1 rows written | 59 | 251 | 1,394 |
| Queue messages (operations) | 3 (9) | 12 (36) | 64 (192) |
| R2 class A / class B | 0 / 0 | 0 / 0 | 5 / 40 |
| Images transformations | 0 | 0 | 0 (was 2) |
| Workers AI calls / neurons (estimated) | 0 / 0 | 0 / 0 | 2 / 8.7 |
| D1 stored, first day | 3.7 KB | 11 KB | 62 KB |
| R2 stored a day | 0 | 0 | 976 KB |

These receipts were rerun on 2026-11-11 for the duration fixes, on a shared machine: the heavy day had p50 / p95 publish latency of 94 / 100 s (all 6,000 copies published, 0 failures) and the medium and light days 2.0 / 11.9 s and 1.6 / 2.6 s. A late publication makes the agent reopen its wait more often (5,452 wait rounds for 1,500 sessions, against 1,500 in the quiet run of the previous receipts) and the tab refetch more, so heavy's Worker requests, D1 queries and Durable Object requests are 4 to 7% above the quiet-run figures of the previous receipts (566, 3,940 and 297). Handler wall time swings with how loaded the local runtime is (see "Local runtime is saturated"). Durable Object duration does not: it is computed from counts and measured means.

## Monthly cost

Plan fee included. Workers CPU time is in the total, priced from the estimate below.

| Users | light | medium | heavy |
| --- | --- | --- | --- |
| 100 | $5.00 (free plan fits) | $5.00 (free plan fits) | $5.00 |
| 1,000 | $5.00 | $5.18 | $11.50 |
| 10,000 | $12.27 | $58.46 | $563.58 |
| 100,000 | $244.03 | $1,088.69 | $6,483.98 |

These are receipts of 2026-11-11 priced with the modelled Durable Object duration. Heavy uses 9.84 GB-s per user-day: about 295,000 GB-s a month at 1,000 users (under the 400,000 allowance, $0), 2.95 million at 10,000 ($37.50 after the allowance and rounding up to 3 million) and 29.5 million at 100,000 ($375). The heavy row moved up from the previous receipt ($10.88, $555.89, $6,393.13) mostly because this run was on a loaded machine (see the note under "Units per user per day"), and the duration line itself rose from 9.79 to 9.84 GB-s. Earlier versions of this table priced the duration the local run happened to measure (22.08 GB-s on a loaded machine, $12.50 at 1,000 users); see "Durable Object duration". The hill-climb tables below were written with the duration line left out and are unchanged.

### Cost hill climb, 2026-11-11

Two changes cut the heavy profile: the composer sends its own description JPEG (no Images transformation) and live events refetch only the views they can change. The same harness, with the CPU estimate and the latency record, ran on the tree before and after. Light and medium did not get dearer.

| Users | light before / after | medium before / after | heavy before / after |
| --- | --- | --- | --- |
| 1,000 | $5.00 / $5.00 | $5.18 / $5.18 | $38.69 / $11.50 |
| 10,000 | $12.51 / $12.27 | $59.08 / $58.46 | $857.71 / $563.58 |
| 100,000 | $246.73 / $244.03 | $1,097.01 / $1,088.69 | $9,447.08 / $6,483.98 |

Both columns use the same model (pricing model version 2): queue CPU per message and the modelled Durable Object duration (see "Durable Object duration"). The "before" receipts were measured on the tree before the cost changes and priced again with `bun run cost reproject`, so the columns compare like for like. With duration modelled, heavy uses about 295,000 GB-s a month at 1,000 users in both columns, under the 400,000 allowance, so the duration line is $0 there and $37.50 / $375 at 10,000 / 100,000. Earlier versions of this section priced the duration each local run happened to measure and reported $51.19 → $23.44; those figures came from load, not from the product. Heavy at 1,000 users, per service:

| Service | before | after |
| --- | --- | --- |
| Plan | $5.00 | $5.00 |
| Workers requests | $2.35 | $2.48 |
| Workers CPU (estimated) | $0.66 | $0.69 |
| Durable Objects requests | $1.20 | $1.35 |
| Durable Objects duration | $0 (295,074 GB-s) | $0 (295,074 GB-s) |
| Queues | $1.90 | $1.90 |
| R2 | $0.08 | $0.08 |
| Images | $27.50 | $0 |
| Total | $38.69 | $11.50 |

That is a 70% cut; the target was 75% (about $9.67). The Images line is gone; the rest is lines that cannot move without changing what they are for: Workers requests, Durable Object requests and Queues (see "Measured and left alone"). The "after" receipt ran on a loaded machine, which inflated its request counts by 4–7% over the earlier quiet "after" run ($10.94, a 72% cut); the duration line is unaffected by load. The duration cliff still matters: heavy sits at 74% of the allowance at 1,000 users, and an agent that starts waiting about 1.8 s earlier than the assumed 5 s would cross it and add $12.50.
The receipts in `e2e/cost/results/` are the "after" runs of 2026-11-11 on the final tree, rerun after the two harness fixes below; `e2e/cost/results/before/` holds the "before" run (the tree before the cost changes, with the new harness), re-priced with the fixed model. Its measurements are untouched.

### Harness fixes, 2026-11-11

Two review findings changed the numbers. The new "after" receipts are new runs, so every line moved a little (light at 100,000 users went from $228.76 to $244.05, mostly the completed day and the per-message CPU). Both sides now use the same model.

1. **Incomplete day.** A user's day ended as soon as every copy scheduled so far was final, even when later posts were not scheduled yet. The light receipt called itself valid with 200 publications and 156 latency samples: the other 36 finished with the 100 maintenance messages, where `dailyOfTwo` charged them at a seventh of their weight and the latency statistics did not see them. A user's day now ends only after scheduling has finished and every planned copy is final, and a run whose latency samples differ from its planned publications is marked invalid before maintenance starts. All three new receipts have samples equal to publications (200, 1,000, 6,000).
2. **Queue CPU per batch.** The 3.8 ms warm figure was profiled on one queue message but was multiplied by `workers.requests.queue`, which counts batch invocations (up to 4 messages each; the old heavy receipt charged 6,000 messages 1,500 times). Warm CPU is now charged per consumed message (`queues.consumed`) and the cold increment per batch. `bun run cost check` asserts the arithmetic (4 messages in 1 batch = 15.454 ms) and that consumed messages are at least the batches. `reproject` rebuilds Worker CPU from the receipt's stored class totals, so it also fixes the old receipts.

The first version of this table (before review) read $5.00 / $5.11 / $37.89 at 1,000 users, $11.27 / $54.77 / $838.42 at 10,000 and $229.62 / $1,049.62 / $9,294.39 at 100,000. The changes then: Durable Object requests, duration and SQLite rows are now rounded up to the next million after the allowance (Cloudflare's Durable Objects pricing page states this rule; the Workers, D1, Queues and R2 pages state none, so nothing else is rounded), duration now counts every handler that runs (including the socket accept and close), queue retry reads count only redelivered messages, and R2 storage is the average of daily peaks.

If handler wall time were all billed CPU time, add (receipts of the duration fixes, wall time inflated by the loaded machine): light $85 / $852 at 10k / 100k users, medium $161 / $1,615, heavy $7,618 / $76,181. That is the old upper bound; it is kept only as context. Each average millisecond of CPU per Worker request adds about $0.52 (light), $1.39 (medium) or $3.65 (heavy) a month at 10,000 users.

Cost split at 10,000 users (before the plan fee):

| Service | light | medium | heavy |
| --- | --- | --- | --- |
| Workers (requests and CPU) | $5.99 | $21.99 | $64.07 |
| Durable Objects | $0.60 | $2.25 | $51.75 (with $37.50 of duration) |
| D1 | $0 | $25.30 | $389.53 |
| Queues | $0.68 | $3.92 | $22.64 |
| R2 | $0 | $0 | $5.09 |
| Images | $0 | $0 | $0 (was $297.50) |
| Workers AI | $0 | $0 | $25.50 |

At 10,000 users D1 is 69% of the heavy bill. It is the next place to look.

## Durable Object duration

The measured duration was the union of each object's handler wall time in the compressed run, and it moved with the machine: heavy at 1,000 users read about 310,000 GB-s a month on a quiet run and 662,000 on a loaded one, either side of the 400,000 allowance ($0 against $12.50, since duration is billed rounded up to the next million GB-s). Two things drove that. Almost all of it is the agent's wait: `waitForEvent` holds an RPC open until a notify names one of its copies or its timer fires, `waitForPublications` reopens it each round, and the harness agent starts 5 s before a post is due and loops until every copy is final, so a post holds the object for the lead plus the publish latency. A loaded machine stretches the latency. And the compressed day puts one user's posts about 40 s apart, so slow holds overlap and the union under-counts what a real day (posts hours apart) would bill.

Cloudflare's rules ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)): an object is billed for wall-clock time while a request or event is processing (awaited I/O included) and while a `setTimeout` is pending; an idle object that can hibernate is not billed, so there is no idle tail; sockets accepted with `acceptWebSocket` and auto-response pings add no duration; duration is per object, shared by concurrent requests, billed at 128 MB.

The model therefore prices a count and measured means (`model.ts`):

```
durationGbSeconds per user-day =
  ( agentPosts x (agentLeadMs + COMPLETION_MS)
    + sum over handlers except waitForEvent of runs x DO_MS[handler] x (agent ? OUTSIDE_HOLD_SHARE[handler] : 1) ) / 1000 x 0.128
```

Scope: this is the duration of non-overlapping sessions. Each agent session is assumed to be alone on its workspace (a real day puts posts hours apart), so each post adds a full lead plus `COMPLETION_MS`. Two waits open on one workspace at once share duration (the object is billed once for overlapping time), so the formula would over-count them. The compressed local day cannot show that case, so it is not modelled. Handler time that overlaps a hold is not added on top of it: in the heavy path the agent is already waiting while the alarm claims and queues a post (`apps/worker/src/events.ts`, `alarm`), so only the share of a handler's time outside the holds is added.

- `agentPosts` is the profile's posts when it has an agent (15 for heavy). `agentLeadMs` (5,000 ms, `profiles.ts`) is a harness assumption about agent behaviour: how long before a post is due an agent starts waiting. It is not measured and it is the input that matters most.
- `COMPLETION_MS` is the mean, over the calibration run's 75 agent sessions, of the time from a post's due time to the end of its agent's last wait round: 121.547 ms (median 97, p99 and max 557 ms). A mean, because the model multiplies it by a post count; a session that ended on a round's 25 s timer counts at its full length (none did in the calibration run, and the gate below fails the run if one does).
- `DO_MS` is the mean wall time per run of each other handler, with handlers that overlap counted once for the one that started first (the alarm calls `notify`): `alarm` 13.413 ms, `armBefore` 0.24, `notify` 0.065, `fetch` and `cancelWait` 0. The meter's clock has 1 ms resolution, so the small means are quantised; the fractions are kept. The earlier constants were medians (`alarm` 7 ms, the rest 0), which do not add: the mean alarm is nearly twice its median because a few alarms run long (p99 170 ms). `waitForEvent` is left out of the sum because a hold is already counted per post; counting its runs too would count it twice.
- `OUTSIDE_HOLD_SHARE` is the share of each handler's `DO_MS` time that falls outside every `waitForEvent` hold on the same object, from the meter's own intervals: `alarm` 0.057, `notify` 0.432, the others 1. It applies only to a profile with an agent; without one nothing is held and the whole time counts. The alarm's 0.057 is measured against an instant fake feed check (see the caveats).
- All of them come from `bun run cost calibrate` (5 heavy users), measured 2026-11-11 on one Windows machine (workerd local, about 2% CPU load before the run). The calibration day ran 1.0002 of its plan, p95 publish latency 246 ms. The command fails unless: overrun is at most 1.01; p95 latency is at most 2 s; no agent session ran more than 1 s (p99) or 2 s (max) longer than its lead, which also means none reached a 25 s timer round; the modelled agent hold matches the meter's own `waitForEvent` union within 10% (384.1 s against 382.6 s, 0.4% apart); and the modelled total duration matches the observed total within 10% (9.836 against 9.798 GB-s per user-day, 0.4% apart). The gates look at the session tails, not only at p95 latency, because one 60 s completion among 75 posts would pass a p95 gate and still move a mean.
- The old union stays in each receipt as `do.durationGbSecondsObserved`, not priced. A receipt also records `pricingModelVersion` (2 here; 1 was the wall-time union), `run.overrun` (day length over the planned length, from the last due time), `run.observedDurationLooksQuiet` and `run.agentWaits` (sessions, rounds, observed hold seconds, longest and p99 hold). `observedDurationLooksQuiet` is a heuristic, not a proof: true when overrun is at most 1.02, p95 publish latency is at most 2 s and the longest agent session is within 2 s of its lead. It is `null` (unknown) when the receipt lacks the evidence, never true by default. `report.html` shows it next to the observed figure.
- `bun run cost reproject` re-prices every stored receipt from its stored handler counts and its own `profileDefinition` (not today's `PROFILES`). A receipt made before the lead was a profile field gets the 5,000 ms every agent then used (`LEGACY_AGENT_LEAD_MS`, `run.ts`); a receipt from before this model keeps its old duration as the observed figure, and one without an overrun or a longest hold gets `null`. Both "before" heavy and the current receipts are re-priced this way.

Break-even against the 400,000 GB-s allowance, per heavy user-day (15 posts):

| Users | Allowance a user-day | Hold a user-day | Per heavy post |
| --- | --- | --- | --- |
| 100 | 133 GB-s | 1,042 s | 69 s |
| 1,000 | 13.3 GB-s | 104 s | 6.9 s |
| 10,000 | 1.33 GB-s | 10.4 s | 0.69 s |
| 100,000 | 0.133 GB-s | 1.04 s | 0.07 s |

Heavy holds 76.8 s a user-day (5.12 s a post), so at 1,000 users it sits at 74% of the allowance because of the 5 s lead assumption, not because of noise: an agent that starts about 1.8 s earlier crosses the line and adds $12.50. At 10,000 users and above, heavy is past the allowance under any lead above about 0.6 s.

Load independence, heavy at 100 users: the quiet-machine run of the previous receipts (p95 publish latency 240 ms, overrun 1.0002) observed 9.758 GB-s per user-day, and the run of the receipts here (p95 100 s, all 6,000 copies published, 0 failures, `observedDurationLooksQuiet` false) observed 69.2, while the modelled figure was 9.836 on this tree's counts, a change of under 0.5% between constants and none from load. Earlier runs with a CPU burner on every core and on a busy shared machine observed 123.1 and 52.1 against a modelled 9.795 and 9.790. The observed figure moves by a factor of 12 with the machine; the modelled one does not.

Caveats specific to this line:
- `alarm` runs `checkDueFeeds`, which takes seconds against real feeds and is instant against the local fake, so `DO_MS.alarm` is a lower bound, and `OUTSIDE_HOLD_SHARE.alarm` (0.057) was measured against that instant check. The alarm claims and queues a post while the agent's hold is open, but the feed check that follows runs after the published event may have ended the hold, so a slow feed check is mostly outside the hold. The alarm runs 15 times per heavy user-day: at 1 s each and the measured share the line adds about 0.11 GB-s a user-day, and at a share of 1 it adds 1.9 GB-s. The truth for a real 1 s feed check is nearer the second number; the earlier claim that one-second alarms necessarily add 1.9 GB-s was an upper bound, not a result.
- The harness agent is one agent per post that starts exactly 5 s early. A real agent that polls earlier, later, or never waits changes the figure in proportion, and agents of one workspace that wait at once share duration (see the scope above).
- Real publish latency includes the provider's response time, which holds the wait longer than the 121.5 ms measured against the fake.
- `waitForEvent` round counts move with load (a wait round returns on any change to its copies): 1,500 sessions needed 1,500 rounds on a quiet machine and 5,452 on the loaded one. That moves the Durable Object requests line by cents, not duration.
- Between two rounds of one wait the object is not held (the Worker rereads D1 first); the model counts that gap inside the hold, which is why the modelled hold is 0.4% above the meter's `waitForEvent` union.
- Light and medium have no agent, so their duration is the handler terms alone with the whole time counted (0.006 and 0.010 GB-s a user-day).

## What drives the cost

1. **D1 writes and reads, heavy users.** About 1,400 rows written per heavy user-day; 50 million are included, then $1 per million. A scheduled copy writes rows in several tables, and each state change writes again. Reads are 144,000 rows per heavy user-day (138,000 on a quiet run), mostly list queries the web app re-runs on every event.
2. **Image transformations (gone for the web app).** $0.50 per 1,000 after 5,000 free; this was the second-largest heavy line ($297.50 at 10,000 users). The composer now makes the JPEG the model reads (at most 1024 px on the long side, quality 0.85) and sends it with the describe request, so the server's `IMAGES.info` (free) finds it within bounds and skips the transform. Uploads from the API, MCP or agents that name no alt text still pay one transformation per description, as does anything the browser cannot decode (the composer then sends no frame) and a stored image described later without a frame. The harness plays only the web app's path; an API client that leaves alt text empty adds $0.50 per 1,000 such images.
3. **Worker requests.** The web app refetched six lists on every socket event. An event now names the views it can change (events.ts, `keysFor`): a copy moving to claimed, publishing or processing can only change the lists that draw in-flight copies, the posts and the open post or review; scheduled and settled copies refetch every publication list; failed, unconfirmed and published ones also refetch channels (a failure can turn a channel to needing a reconnect). A publishing event right after claimed draws the same ("Publishing" in both) and refetches nothing. Heavy went from 594 to 566 requests per user-day. Most of the rest is page loads (240) and the composer (135 + 75 after a schedule).
4. **Durable Object duration, agents.** A `waitForEvent` RPC stays open up to 25 s, and the object is billed for that time. Only the heavy profile has agents: 9.84 GB-s per user-day, which is $37.50 at 10,000 users and $375 at 100,000 (the line is $0 at 1,000). See "Durable Object duration".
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
- **Durable Object duration** is modelled from handler counts and the mean constants in `model.ts` (see "Durable Object duration" for the formula and its scope: non-overlapping agent sessions). The local run's own wall-time union is kept as `do.durationGbSecondsObserved`, context only.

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
