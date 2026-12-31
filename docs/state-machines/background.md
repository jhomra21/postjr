# State machines: other server workflows

Mapping only; no code changed. Scope: recurring series, feeds, outgoing webhooks, client review, media lifecycle, short links, the TikTok webhook, the workspace Durable Object (events and alarm), the daily cron's maintenance, MCP.

Paths are under `apps/worker/src/` unless they start with `packages/` or `apps/worker/migrations/`. Line numbers are from this worktree. "Verified" means I read the code path; "suspected" means I inferred it and did not trace every caller. I did not read `video-upload.ts`, `stored-file.ts` or the web client; where a claim depends on them it says so.

## Summary

| Machine | States | Where it lives | High / Med / Low problems |
|---|---|---|---|
| 1. Series | active, ended, cancelled, stopped | D1 `series.state` (0023_recurring.sql:7) + `post.series_id/series_index` | 0 / 3 / 3 |
| 2. Feed | active, paused × (never-initialized, healthy, failing/backoff) | D1 `feed` (0024_feeds.sql:3-30), `feed_item` | 0 / 3 / 3 |
| 3a. Webhook endpoint | active, disabled | D1 `webhook_endpoint.status` (0029_webhooks.sql:9) | 0 / 2 / 2 |
| 3b. Webhook delivery | pending, delivered, failed | D1 `webhook_delivery.state` (0029_webhooks.sql:31) + queue + DO alarm | 1 / 2 / 3 |
| 4. Client review (state, gate, links) | none, waiting, approved, changes_requested; gate on/off; link live/expired/revoked | D1 `post.review_state`, `post.needs_approval`, `review_link`, `review_comment` | 0 / 4 / 3 |
| 5. Media asset lifecycle | implicit: (row?, R2 object?, referenced?, age) | D1 `media_asset`, R2 `MEDIA`, `maintenance_task` | 0 / 3 / 4 |
| 6. Short link | exists (+clicks) | D1 `short_link` (0030_short_links.sql:6) | 0 / 0 / 2 |
| 7. TikTok webhook | verified / ignored / nudge | stateless; fences on `publication.check_count` | 0 / 1 / 1 |
| 8. Workspace DO alarm + sockets | unarmed, armed(at), firing, retry; sockets open/aged/closed | DO storage alarm + `intents` key (events.ts:31, 148-167) | 0 / 2 / 3 |
| 9. Daily maintenance | one run: catchUp, rearm, maintenance steps; `media_sweep` task idle/claimed | Cron trigger, D1 `maintenance_task` | 0 / 2 / 2 |
| 10. MCP session | none (stateless per request) | `mcp.ts` | 0 / 0 / 2 |

Totals: 1 high, 22 medium, 28 low (counts of the numbered problems below; "suspected" ones are included and marked in their section).

Cross-cutting facts used throughout:

- D1 `batch()` is one transaction. Most CAS in this area is "INSERT … WHERE EXISTS" or "UPDATE … WHERE state = ?", fenced inside one batch.
- Deadlines are armed before they are committed (`armBefore`, events.ts:241), announced after (`announce`, events.ts:206). The cron re-arm is the backstop (publisher/cron.ts:41-67).
- The queue consumer acks on success, retries (30 s) on a defect, and redelivers (`settle`, publisher/consume.ts:681-700). Every handler must therefore be idempotent for its own `message` fields.

---

## 1. Recurring series

**Purpose.** A repeating post. Each occurrence is an ordinary `post`; the series row points at the newest one (`last_post_id`) and holds the rule.

**State lives in.** `series` (apps/worker/migrations/0023_recurring.sql:3-17): `state` has a CHECK for the closed set; `created_count`, `last_at`, `last_post_id` (no FK, line 13), `stop_reason` (free text), `rule_json`. Linking columns: `post.series_id`, `post.series_index` with partial unique index `post_series_index` (line 25). "Is there a next occurrence pending" is not stored: it is derived as "a `publication` of `last_post_id` is `scheduled`" (series.ts:91).

**Writers (every one).**

| Writer | Where | What |
|---|---|---|
| Create series | posts.ts:380-385 `insertSeries`, used by create and `restartSeries` (posts.ts:391-395) | INSERT `active`, `created_count = 1` fenced on the post having taken `series_id` |
| Advance | series.ts:104-122 `advanceSeries` → `occurrence` (series.ts:40-66) | post + variants + publications + `created_count + 1`, fenced on `state='active' AND created_count = ?` |
| End/stop in advance | series.ts:31-32 `stop`, called at :109 and :116 | `ended` or `stopped` with CAS on `created_count` and `state='active'` |
| Cancel (API) | series-api.ts:41-58 `cancelSeries` | token change, cancel scheduled copies, `cancelled`; no `created_count` fence |
| Cancel on restart | series.ts:128-136 `endSeries`, from posts.ts:394 | `cancelled`, fenced on the post's token |
| Stop on delete | post-deletion.ts:67 | `stopped` "The post was deleted." |
| Delete | accounts.ts:61 | row removed |

Advance is called from three places: `claim()` (publisher/cron.ts:30), `catchUp()` (publisher/due.ts:208, every alarm and cron run), and nothing else.

**States and representation.**

| State | Representation | Valid combination |
|---|---|---|
| active | `state='active'` | `stop_reason IS NULL` |
| ended | `state='ended'` | `stop_reason IS NULL` (series.ts:109 passes null) |
| stopped | `state='stopped'` | `stop_reason` set (two literal strings, series.ts:116, post-deletion.ts:67) |
| cancelled | `state='cancelled'` | `stop_reason IS NULL` |

Invalid combinations the schema allows: `stop_reason` on any state; `active` with `created_count > rule.count`; `last_post_id` pointing at a deleted post (no FK); `ended` with a scheduled copy still present. None is checked.

Hidden sub-states, derived and not stored: "waiting for the next occurrence" (active, a scheduled copy exists), "due to advance" (active, no scheduled copy), "wedged" (active, scheduled copy overdue and held, see S1).

**Transitions.**

| From | Event | To | Guard | Writer | Side effects |
|---|---|---|---|---|---|
| (none) | schedule with `repeat` | active (count 1) | post took `series_id` | posts.ts:380 | none |
| active | advance, next occurrence exists | active (count + 1) | no scheduled copy of `last_post_id`; workspace not lapsed; `created_count` unchanged; `post_series_index` unique | series.ts:120 | new post, variants, publications; announce → DO alarm armed |
| active | advance, `count` reached or `nextOccurrence` is null (`until` passed, or none in 800 days) | ended | CAS on `created_count` | series.ts:108-111 | none |
| active | advance, no connected channel left | stopped | same CAS | series.ts:115-118 | none |
| active | user cancels series | cancelled | `state='active'` on the series update only | series-api.ts:41-58 | cancels scheduled copies; announce |
| active | user reschedules the newest post with a new rule | cancelled (old) + active (new series) | post token | posts.ts `restartSeries` | the post's waiting copies move to the new rule's first time under the same ids |
| active | newest post deleted | stopped | `last_post_id IN posts` | post-deletion.ts:67 | none |
| ended, cancelled, stopped | any | no exit; only a new series via `restartSeries` | | | |

**Concurrency.**

- Two advances at once: safe. The post insert wins on `post_series_index`; every later statement is fenced on that post existing (series.ts:43, 57, 62). CAS.
- Advance vs cancel: both CAS on `state='active'`. If cancel commits first, advance no-ops. If advance commits first, cancel's publication update (series-api.ts:50) cancels the new copy because it matches `post_id IN (posts of series)`. Sound.
- Advance vs channel disconnect: not fenced. `latestCopies` reads channel status (series.ts:72), then the batch inserts publications from `channel` with no status check (series.ts:57). See S2.
- `stop()` is awaited with `Effect.promise(() => stop(...).run())` (series.ts:109, 116); a D1 rejection is a defect that aborts the whole pass, leaving later series in the batch unadvanced until the next alarm.

**Problems.**

- **S1 (medium, verified). Held or unapproved occurrence wedges a series.** `waiting` (series.ts:91) is "no scheduled copy". A copy held by the approval gate stays `scheduled` forever (due.ts:44 HELD_SQL), so the series never advances, never ends, and `nextAt` (series-api.ts:11, 22) is a time in the past. No state or timeout names this. Scenario: create a post with `needsApproval: true` and a daily repeat, never approve, move the clock three days. e2e: assert `series.createdCount === 1`, `state === 'active'`, `nextAt < now`.
 **Fixed: Make background jobs end, bound and fence their writes** (a held scheduled copy that is past its time no longer keeps the series waiting.)
- **S2 (medium, suspected).** Advance can schedule a copy on a channel that was just disconnected (series.ts:57 versus :72). Scenario: `disconnect_channel` commits between `latestCopies` and `env.DB.batch`. e2e: hold the advance with a delay hook, disconnect, release, check the new publication is not `scheduled` for a disconnected channel.
- **S3 (medium, verified). `ended` and `stopped` are decided only when the previous copy leaves `scheduled`.** A series whose `until` has passed still reads `active` with a `nextAt` until its last copy is claimed. Cancelling that last copy by hand (`cancel_post`) makes the next advance either end it or, if not ended, create another occurrence (the "skip" rule). One action therefore means "skip" or "end" depending on a computed rule. Not a bug per se; it is an undocumented transition. e2e: series `count: 2`, cancel occurrence 2, assert `ended`.
- **S4 (low, verified).** `stop_reason` is free text with two writers (series.ts:116, post-deletion.ts:67); the UI cannot branch on cause.
- **S5 (low, verified).** `INSERT … ON CONFLICT DO NOTHING` without a target (series.ts:50) also swallows a primary-key or other constraint conflict, so a real failure reads as "lost the race".
- **S6 (low, verified).** `cancelSeries` returns 200 with the unchanged state for an already ended or stopped series (series-api.ts:43-57: the publication update at :50 has no state guard, the series update at :51 does). The guards of the three statements differ.

**Proposal.**

- `packages/domain/src/recurrence.ts`: `type SeriesState = "active" | "ended" | "cancelled" | "stopped"` and `type SeriesStop = { state: "stopped"; reason: "post_deleted" | "no_channels" } | { state: "ended" } | { state: "cancelled" }`. Replace `stop_reason` text with a CHECKed `stop_code`.
- One module `series.ts` exports `transition(series, event)` with events `Advance | EndReached | NoChannels | UserCancel | PostDeleted | Restarted`. Each maps to one `UPDATE … WHERE state='active' AND created_count = ?`. Route `post-deletion.ts:67`, `series-api.ts` and `endSeries` through it so all writers share one guard.
- Add `CHECK (state = 'active' OR created_count >= 1)` and `CHECK ((state = 'stopped') = (stop_code IS NOT NULL))`.
- Give "held, overdue" a name: derive `stalled` in `toSeries` from a held overdue scheduled copy, so the UI can say "Waiting for approval".

---

## 2. Feeds

**Purpose.** Follow an RSS or Atom URL; every new item becomes a draft post. Never publishes.

**State lives in.** `feed` (0024_feeds.sql:3-30). `status` CHECK `active|paused`. Everything else is implicit sub-state: `initialized` (0 until a read succeeded, line 17, no CHECK), `failures`, `last_error`, `last_success_at`, `last_checked_at`, `next_check_at`, `etag`, `last_modified`. `feed_item (feed_id, item_key)` is the seen set (line 34). Alarm: the workspace DO (feed due time is not stored in the DO; it is read from D1 at each wake, events.ts:136).

**Writers.**

| Writer | Where | Columns |
|---|---|---|
| createFeed | feeds.ts:94-99 | INSERT `active`, `next_check_at = now + interval` |
| updateFeed | feeds.ts:131-137 | name, template, channels, group, `status`, `next_check_at`, `revision + 1`; CAS on `revision` |
| claim (alarm) | feed-check.ts:219-225 `claimDueFeeds` | `next_check_at = now + interval`, `last_checked_at = now` |
| claim (manual) | feed-check.ts:228-232 `claimFeed` | same, plus `status='active'` and 60 s rule |
| record (good read) | feed-check.ts:191-196 | `initialized=1`, validators, `last_checked_at`, `last_success_at`, `failures=0`, `last_error=NULL`, `latest_json`, `next_check_at`; blind `WHERE id` |
| fail | feed-check.ts:201-208 | `failures+1`, `last_error`, `last_checked_at`, `next_check_at = now + min(interval·2^(failures−1), 24 h)`; blind `WHERE id` |
| removeFeed | feeds.ts:162 | DELETE (cascades `feed_item`) |

**States (derived).**

| State | Representation |
|---|---|
| paused | `status='paused'` (failures and `last_error` stay as they were) |
| active, new | `status='active' AND initialized=0` |
| active, healthy | `initialized=1 AND failures=0 AND last_error IS NULL` |
| active, failing (backoff) | `failures>0`, `next_check_at` up to 24 h out |
| active, claimed (in flight) | not stored: `last_checked_at ≈ next_check_at − interval` |

Invalid combinations allowed: `failures>0 AND last_error IS NULL`; `initialized=0 AND last_success_at IS NOT NULL`; paused with `next_check_at` in the past and a stale backoff; active feed with `channel_ids_json='[]' AND group_id IS NULL` (see F6).

**Transitions.**

| From | Event | To | Guard | Writer | Side effects |
|---|---|---|---|---|---|
| (none) | follow URL | active/new then record → healthy | unique `(workspace, url)`; count < 20; first fetch must parse | feeds.ts:78-113 | `armBefore`; drafts if `first_fetch='latest'` |
| active | alarm: due | claimed → healthy | `next_check_at <= now` (CAS by UPDATE…RETURNING) | feed-check.ts:221-225, 211-216 | fetch; drafts; DO re-arm |
| active | manual check | same | `last_checked_at <= now−60 s` and active | feeds.ts:145-158 | fetch; arm |
| claimed | fetch ok / 304 | healthy | none (blind) | feed-check.ts:149-198 | drafts, `feed_item` rows in the same batch |
| claimed | fetch error | failing | none (blind) | feed-check.ts:201 | none |
| failing | check ok | healthy | none | record | `failures=0` |
| active | user pauses | paused | revision CAS | feeds.ts:131 | none |
| paused | user resumes | active, due now | revision CAS | feeds.ts:126-137 | `armBefore(now)` |
| any | user deletes | gone | none | feeds.ts:162 | cascade |

**Concurrency.**

- Alarm vs alarm vs manual: the claim moves `next_check_at` and `last_checked_at` in one `UPDATE … RETURNING`, so only one wins. CAS. Items are deduped by the `feed_item` primary key inside one batch (feed-check.ts:172-197).
- `record` and `fail` are blind (`WHERE id = ?1`). A check that began before a pause still records; harmless.
- `updateFeed` vs a check: `updateFeed` CASes on `revision` but checks never bump `revision`. See F1.

**Problems.**

- **F1 (medium, verified). `updateFeed` can restore a stale `next_check_at`.** It writes `next_check_at = row.next_check_at` from its read (feeds.ts:136). A check changes `next_check_at` without touching `revision` (feed-check.ts:192-196, 205). Scenario: rename a feed while a check is in flight. `row` was read while `next_check_at` was in the past (before the claim); the rename commits after the claim and sets `next_check_at` back to the past. The feed is due again on the next alarm and is fetched twice within seconds. Items dedupe, so the cost is one extra fetch, but the schedule is wrong and failure backoff is cancelled (the same write erases a `fail` backoff). e2e: stall the feed server, call `PATCH` name, release.
 **Fixed: Make background jobs end, bound and fence their writes** (the rename no longer writes `next_check_at`; a check writes only when `last_checked_at` is still the stamp it claimed.)
- **F2 (medium, verified). No terminal state for a feed that never recovers.** `fail` caps backoff at 24 h (feed-check.ts:206) and `failures` grows forever. Nothing pauses the feed or marks it dead. e2e: point a feed at a 404, run 30 checks via time travel, assert state.
 **Fixed: Make background jobs end, bound and fence their writes** (a feed is paused after 10 failures in a row (`FEED_PAUSE_AFTER`), the Feeds page says so, the owner resumes it.)
- **F3 (medium, verified). The claim stamps `last_checked_at` before the fetch.** feed-check.ts:219 sets it, and a swallowed D1 failure (feed-check.ts:215 `catchCause` → `console.error`) leaves `last_checked_at = now`, `failures` unchanged, `last_error` NULL. The UI reads "checked just now, fine" for a check that did nothing. The same field drives the manual 60 s rule (feed-check.ts:230), so an alarm check blocks a manual one with a 409 whose message blames "paused or checked less than a minute ago" (feeds.ts:151).
- **F4 (low, verified).** Resume (feeds.ts:126-137) sets `next_check_at = now` but keeps `failures`; if the first check fails, the wait is `2^(old failures−1)` intervals immediately.
 **Fixed: Make background jobs end, bound and fence their writes** (resume resets `failures`.)
- **F5 (low, verified).** `initialized` has no CHECK and `createFeed` calls `record` after the insert, outside any transaction with it (feeds.ts:94-110). A crash between them leaves `initialized=0`; the next check does the "first read" again. Safe, but only because `first_fetch` is re-read.
- **F6 (low, verified). A feed can have no destination and say nothing.** `group_id ON DELETE SET NULL` (0024_feeds.sql:10) leaves `channel_ids_json='[]'` when the group is deleted; `targetsOf` also drops disconnected channels (feed-check.ts:120-141). Drafts are made with `channel_ids_json='[]'`. Not displayable as "needs attention".

**Proposal.**

- Domain: `type FeedHealth = { kind: "new" } | { kind: "healthy" } | { kind: "failing"; failures: number; nextAt: number } | { kind: "dead" }` derived by one `feedHealth(row)` in `feed-check.ts` and used by `toFeed`.
- One `claim` and one `settle(row, outcome)` for `record` and `fail`, both `UPDATE … WHERE id=? AND last_checked_at = ?claimStamp`, so only the claimer settles. This also fixes F1 if `updateFeed` stops writing `next_check_at` unless resuming.
- Add `CHECK (initialized IN (0,1))`, `CHECK ((failures = 0) = (last_error IS NULL))` (after `record`/`fail` both honour it). After N consecutive failures, move to `paused` with a `pause_reason` column.

---

## 3. Outgoing webhooks

### 3a. Endpoint

**State lives in.** `webhook_endpoint` (0029_webhooks.sql:3-19): `status` CHECK `active|disabled`; `failures`, `disabled_reason`, `last_*`. No DO state.

**Writers.** createWebhook (webhooks.ts:47-51, INSERT `active`); delivery `attempt` (webhook-delivery.ts:125, 136, 148-154); `testWebhook` (webhooks.ts:83-91, blind `WHERE id`); deleteWebhook (webhooks.ts:66).

**States.** active (failures 0..2), disabled (reason set). Allowed but not valid: `active` with `disabled_reason NOT NULL`; `disabled` with `disabled_reason NULL`; `failures >= 3` on an `active` row (only the CASE in webhook-delivery.ts:150 enforces it).

**Transitions.**

| From | Event | To | Guard | Writer |
|---|---|---|---|---|
| active | a delivery fails for good (4xx, 3xx, 7th attempt failed) | failures + 1; disabled at 3 | arithmetic in SQL, atomic | webhook-delivery.ts:146-160 |
| active | a delivery succeeds | failures 0 | none | webhook-delivery.ts:125 |
| disabled | `test` succeeds | active, failures 0, reason cleared | none | webhooks.ts:83-91 |
| any | delete | gone (deliveries cascade) | | webhooks.ts:66 |

**Problems.**

- **W1 (medium, verified). Events are silently lost while disabled.** `emit` selects only `status='active'` endpoints (webhook-events.ts:57), and returns early when the workspace is not entitled (webhook-events.ts:59). No delivery row, no counter. After the owner fixes the receiver and runs `test`, nothing says "N events missed". e2e: disable via three 410s, publish a post, re-enable, assert the receiver got it (it will not).
 **Fixed: Make background jobs end, bound and fence their writes** (an event for a disabled endpoint is stored as `failed` / `endpoint_disabled`, and the endpoint's `notSent` counts them.)
- **W2 (medium, verified). `testWebhook` is a blind write and re-enables on any success.** webhooks.ts:83-91 has `WHERE id = ?1`, no workspace and no state guard. Races the disabling batch (webhook-delivery.ts:146-160): last writer wins, so an endpoint can flip active → disabled → active while a third delivery is retrying.
 **Fixed: Make background jobs end, bound and fence their writes** (`testWebhook` is scoped to the workspace and re-enables only if `failures` and `status` are still what it read.)
- **W3 (low, verified). Three terminal failures take ~3 × 22.5 h** for a receiver that returns 5xx, because `failures` counts only deliveries that used all 7 attempts (webhook-delivery.ts:131-149). Meanwhile new events keep queueing.
- **W4 (low, verified).** `disabled_reason` is composed in code (webhook-delivery.ts:144) even when the endpoint is not being disabled; the CASE discards it. Fine, but the "disabled after 3" wording is separate from the constant check at :150 only by interpolation.

### 3b. Delivery

**State lives in.** `webhook_delivery` (0029_webhooks.sql:24-38): `state` CHECK `pending|delivered|failed`, `attempt_count`, `next_attempt_at` (doubles as lease), `last_status`, `last_error`, UNIQUE `(endpoint_id, dedupe_key)`. Queue message `{kind:"webhook", deliveryId, attempt}` (publisher/messages.ts:15). DO alarm for retries. Policy constants: packages/domain/src/webhook.ts:6-11 (7 attempts, backoff 1 m, 5 m, 30 m, 2 h, 6 h, 14 h; lease 5 m).

**Writers.**

| Writer | Where |
|---|---|
| Create (+ queue send) | webhook-events.ts:63-76 `emit` (INSERT OR IGNORE, `next_attempt_at = now + 60 s`) |
| Claim attempt | webhook-delivery.ts:100-107 (CAS on `state='pending' AND attempt_count = ?expected AND attempt_count < MAX`) |
| Sweep claim | publisher/due.ts:144-154 (moves `next_attempt_at` by 5 m) |
| Delivered | webhook-delivery.ts:124 (blind `WHERE id`) |
| Retry scheduled | webhook-delivery.ts:135 (blind) |
| Failed (endpoint disabled) | webhook-delivery.ts:113 (blind), :156 (guarded `state='pending'`) |
| Failed (final) | webhook-delivery.ts:147 (blind) |
| Delete | publisher/cron.ts:94 (`created_at < now − 7 d`, any state) |

**States.**

| State | Representation |
|---|---|
| queued (first attempt) | `pending, attempt_count=0, next_attempt_at = created + 60 s` |
| waiting for retry | `pending, 1 ≤ attempt_count < 7, next_attempt_at` future |
| in flight (leased) | `pending, next_attempt_at = claim + 5 m` (not distinguishable from waiting) |
| delivered | `delivered` |
| failed | `failed` (two meanings: gave up, and cancelled because the endpoint was disabled, both with only `last_error` text to tell them apart) |
| stuck | `pending, attempt_count = 7` (see W5; no code reads it) |

**Transitions.**

| From | Event | To | Guard | Writer | Side effects |
|---|---|---|---|---|---|
| (none) | publication reaches published, failed or unconfirmed; schedule committed; post deleted | queued | dedupe key; endpoint active; entitled | webhook-events.ts:55-77 | queue send; no alarm armed (the sweep catches a lost message after 60 s) |
| queued, waiting | queue message or sweep | in flight | CAS on `attempt_count` | webhook-delivery.ts:100 | count + 1; POST |
| in flight | 2xx | delivered | none | :124 | endpoint failures = 0 |
| in flight | 5xx, 408, 429, timeout, network and `count < 7` | waiting | none | :135 | `arm(workspace, next)` |
| in flight | other answer, or 7th failure | failed | none | :147 | endpoint failures + 1, maybe disabled; other pending deliveries failed |
| in flight | endpoint missing or disabled | failed | none | :113 | none |
| pending | 7 days old | gone | | cron.ts:94 | |

**Concurrency.**

- Two queue deliveries or queue + sweep for one delivery: the claim CAS fixes it (`attempt_count = expected`). A redelivered message whose attempt was already used does nothing. CAS.
- Results are blind (`WHERE id = ?1`): every one of :113, :124, :135, :147 lacks `AND state='pending' AND attempt_count = ?claimed`. A late attempt (past the 5 min lease) could overwrite a later one. Unlikely given the 10 s request timeout (webhook-delivery.ts:14), so low.
- Two tabs: no UI write path.
- Webhook out of order: events carry no sequence; the receiver gets `publication.failed:id:attempt` and `publication.published:id` as independent deliveries and can see them swapped after a retry. Not a defect of the machine, but undocumented (docs/webhooks.md not re-read).

**Problems.**

- **W5 (high, verified). A delivery can stay `pending` forever.** The claim bumps `attempt_count` before the POST (webhook-delivery.ts:102). If the Worker dies, times out or fails the result write after the 7th claim (`attempt_count = 7`), the row is `pending` and excluded from every selector: the sweep (due.ts:150 `attempt_count < MAX`), the cron re-arm (cron.ts:56), the next-deadline query (due.ts:164), and the claim itself (webhook-delivery.ts:103). The queue redelivery has `attempt = 6` and the claim needs `= 6` but the count is 7, so it no-ops (:109 `return`). The row never reaches `failed`, never counts against the endpoint, and is deleted silently after 7 days (cron.ts:94). Severity high because the failure mode is "a lost, unrecorded event"; the trigger is rare. Scenario: kill the Worker during the 7th POST. e2e: fake receiver that hangs; set `attempt_count = 6` directly through the test hook, run the attempt, abort the consumer, assert the row is not `pending` after the lease.
 **Fixed: Make background jobs end, bound and fence their writes** (the sweep ends a pending delivery at its last attempt as `failed` / `unfinished`; migration 0047 does the same for rows already stuck.)
- **W6 (medium, verified). Same hole for any lease expiry on the last attempt only; earlier attempts self-heal** (sweep re-sends after the 5 min lease), at the price of a duplicate POST when the first one actually reached the receiver. The body keeps its `evt_` id (webhook-events.ts:69), so a receiver can dedupe; this is not stated to receivers.
- **W7 (medium, verified). One failure value for two meanings.** `failed` with `last_error = 'The endpoint is disabled.'` (webhook-delivery.ts:113, 156) is a cancel, not a failure of that event. The UI cannot count real failures.
 **Fixed: Make background jobs end, bound and fence their writes** (`webhook_delivery.fail_reason` (`exhausted`, `rejected`, `endpoint_disabled`, `unfinished`) tells a cancel from a failure.)
- **W8 (low, verified).** `webhook_delivery.type` is a free string (0029_webhooks.sql:28), while `WEBHOOK_EVENTS` is a closed list in packages/domain/src/api.ts. `emit` takes `type: string` (webhook-events.ts:55).
- **W9 (low, verified).** `emit` writes the delivery rows, then calls `sendBatch` (webhook-events.ts:63-76). If `sendBatch` throws, the whole `emit` is swallowed (line 77 `catchCause`) and only the sweep recovers the rows, after 60 s plus alarm. Works, but only because of a comment-level contract between `emit`, `webhookSweepStatement` and `SEND_GRACE_MS`.
- **W10 (low, verified).** In-flight and waiting are the same row shape; `listWebhooks` cannot show "retrying 3/7".

**Proposal.**

- Domain `packages/domain/src/webhook.ts`: `type DeliveryState = { s: "pending"; attempt: number; due: number } | { s: "delivered" } | { s: "failed"; why: "exhausted" | "rejected" | "endpoint_disabled" }`, a `WEBHOOK_EVENT_TYPES` tuple used by `emit` and the CHECK.
- One module `webhook-delivery.ts` exports `settle(deliveryId, claimedAttempt, outcome)` doing `UPDATE … WHERE id=? AND state='pending' AND attempt_count=?` for all four result writes; `claim` also writes the lease. Add a sweep rule: `pending AND attempt_count >= MAX AND next_attempt_at < now` → `failed/exhausted` (fixes W5).
- Add a `fail_reason` column with CHECK; stop reusing `last_error` text as a state.
- `testWebhook` should go through the same endpoint transition function with `WHERE id=? AND workspace_id=?`.

---

## 4. Client review (state, gate, links)

**Purpose.** A member shares a post by link. The reviewer comments and approves or requests changes. A gate (`needs_approval`) holds scheduled copies until approved.

**State lives in.** `post.review_state` CHECK `none|waiting|approved|changes_requested` and `post.needs_approval` 0/1 (0022_review_links.sql:4-5); `review_link` (:8-16): live/expired/revoked is derived from `expires_at` and `revoked_at`; `review_comment` (:21-32): `kind` doubles as comment and decision, `resolved_at` is the resolved flag; `review_hit` rate limit (:37). No DO or queue.

**Writers of `review_state`.** Three, in three files: review.ts:108 (`none → waiting` on first link), review.ts:349 (decision), posts.ts:847 (`approved|changes_requested → waiting` on every save). **Writers of `needs_approval`:** review.ts:109 (link creation), review.ts:158 (`setNeedsApproval`), posts.ts:437 (create), series.ts:48-49 (copied to the next occurrence). Link writers: review.ts:103 (insert), review.ts:166 (revoke).

**The gate is computed in three places that must agree:** `HELD_SQL` (publisher/due.ts:44), the JS `held` (publications.ts:136, `scheduled && needs_approval === 1 && review_state !== 'approved'`), and `statusOf` (review.ts:68-72). Only the first is authoritative for claiming.

**States.**

| Machine | States |
|---|---|
| review_state | none, waiting, approved, changes_requested |
| gate | `needs_approval` 0 (open) / 1 (held unless approved) |
| link | live (`revoked_at IS NULL AND expires_at > now`), expired, revoked |
| comment | open, resolved (`resolved_at`) |

Combinations: `needs_approval=1, review_state='none'` is "held with no way to approve" (see R3). `approved, needs_approval=0` is valid but the approval is meaningless until the gate turns on.

**Transitions (review_state).**

| From | Event | To | Guard | Writer | Side effects |
|---|---|---|---|---|---|
| none | first review link | waiting | `review_state='none'` | review.ts:108 | none |
| waiting, changes_requested, approved | reviewer decides D | D | post `revision` = what the reviewer saw; state ≠ D; fewer than 100 decisions | review.ts:341-349 | `announceReview`; if approved: `release` → `claim(now, ids)` + `announce` |
| approved, changes_requested | any save of the post | waiting | `revision` CAS of the save | posts.ts:846-848 | none |
| any | `needs_approval` off | gate open | none (blind) | review.ts:158 | `armBefore(now)`, `release` |
| none | schedule (create/save) with `needsApproval` | held | | posts.ts:437 | |

Link: live → revoked (`revoked_at IS NULL` CAS, review.ts:166); live → expired by clock only, no writer.

**Concurrency.**

- Decision vs edit: CAS on `revision`; the decision insert fails and the reviewer gets 409 (review.ts:352-355). Good.
- Two decisions: the second finds `review_state = D` and does nothing (idempotent retry, review.ts:357 path returns the page).
- Approval commit then crash before `release`: `armBefore(now)` before the batch (review.ts:336) makes the DO wake in ≥60 s and claim, so the copies are released late and not lost. Hidden link: this relies on `COMMIT_MARGIN_MS` (events.ts:28).
- `setNeedsApproval` is a blind `UPDATE post SET needs_approval` (review.ts:158) with no revision bump; a composer tab holding an older revision does not see the gate change and does not conflict.
- Double click on "Approve": same as two decisions; safe.
- bfcache or two tabs on the public page: the page carries `revision`; a stale tab gets 409. Safe.

**Problems.**

- **R1 (medium, verified). A post can run out of review links with no way back.** `COUNT(*) FROM review_link WHERE post_id = ?` counts revoked and expired links (review.ts:105); the limit is 20 (packages/domain/src/api.ts:396). The error says "Delete the post's unused ones first" (review.ts:112), but there is no delete (grep: the only `DELETE FROM review_link` are the post and account cascades, post-deletion.ts:73, accounts.ts:55). An agent that creates a link per request (MCP `create_review_link`) bricks a post. e2e: create 20 links, revoke all, create the 21st.
 **Fixed: Make background jobs end, bound and fence their writes** (the cap counts live links only, and the message says to revoke one.)
- **R2 (medium, verified). The decision cap is lifetime.** 100 decisions per post (api.ts:394), counted over every decision ever (review.ts:346). After it, editing resets to `waiting` (posts.ts:847) but no reviewer can ever decide again; the error "reached its limit of 100 decisions" (review.ts:357) is final. No terminal-state doc.
 **Fixed: Make background jobs end, bound and fence their writes** (the cap is per version of the post; an edit starts the count again, and the message says so.)
- **R3 (medium, verified). `needs_approval=1, review_state='none'` holds forever.** HELD_SQL treats `'none'` as not approved (due.ts:44), and nothing moves a no-link post out of `none`. Reachable from `create_post {needsApproval:true, schedule}` (posts.ts:437). The copy sits `scheduled` past its due time with no failure and no timeout (suspected: whether the UI says "Awaiting approval" for `none` I did not read).
 **Fixed: Make background jobs end, bound and fence their writes** (decision: the gate is the owner's explicit request, so a copy with the gate on and no approval stays held (F10 keeps this); `HELD_SQL` moved to publisher/held.ts with the reason, and the review panel already reads "Not shared" with the held badge.)
- **R4 (medium, verified). Every save un-approves.** posts.ts:847 resets on any save that wins the revision CAS, including a save that changes nothing the reviewer saw (canvas, notes, planned time). The reviewer's approval is lost and the copies are re-held.
- **R5 (low, verified). A reviewer can reverse after publication.** No guard that the post has non-scheduled copies: `approved → changes_requested` after publish (review.ts:341-349) sets a state the publisher does not honour.
- **R6 (low, verified).** Link status is derived from the client clock for display (getReview returns raw `expiresAt`, review.ts:139); the server uses `expires_at > now` (review.ts:217). A skewed clock shows a live link as expired.
- **R7 (low, verified).** `review_state` and `needs_approval` are copied by `occurrence` (series.ts:48-49) while links are not copied, so a series occurrence held with state ≠ approved has no link to approve (reachable only if the gate is switched on after the first occurrence, suspected).

**Proposal.**

- Domain: `type ReviewState = "none" | "waiting" | "approved" | "changes_requested"` plus a pure `isHeld({ needsApproval, reviewState })`; `HELD_SQL`, `publications.ts:136`, `statusOf` and the series copy all import the same fragment (SQL string exported next to the function).
- One module `review.ts` exports `reviewTransition(state, event)`: `FirstLink | Decide(D) | Edit | …`, each a `UPDATE post SET review_state = ? WHERE id = ? AND review_state IN (…)`; `posts.ts:847` calls it instead of an inline CASE.
- Add `DELETE /review-links/:id` (or exclude revoked and expired from the cap), and make the decision cap count only decisions on the current revision.
- Add CHECK `needs_approval IN (0,1)`; give `needs_approval=1, review_state='none'` a flag `held_reason` (`no_link | waiting | changes_requested`) for the UI.

---

## 5. Media asset lifecycle

**Purpose.** Uploaded images and videos, referenced by posts, canvases and publication snapshots; swept weekly if orphaned.

**State lives in.** There is no state column. The real state is four facts that must agree: a `media_asset` row (apps/worker/migrations/0002_core.sql:52; `UNIQUE (workspace_id, sha256)`, 0006_video.sql:29), an R2 object under `r2_key`, whether any post/variant/snapshot names it (media-sweep.ts:13-32), and `created_at` age (7 days, media.ts:167). Description is a second mutable field.

**Writers.** `storeImage` (media.ts:96-135: R2 put at :129, row insert at :131, description updates at :116, :132); `storeVideo` (video-upload.ts, not read); `mediaFromUrl` description (media-from-url.ts:31, guarded `description IS NULL OR ''`); `describeAsset` (describe.ts:120, blind); `sweepOrphanMedia` (media.ts:179-189, row delete then R2 delete); account deletion (accounts.ts:49, 60, `removeFiles` at :70, errors swallowed); public-media links are sealed, stateless tokens (public-media.ts:34-45).

**States (derived).**

| Row | Object | Referenced | Meaning |
|---|---|---|---|
| yes | yes | yes | in use |
| yes | yes | no, `< 7 d` | scratch upload |
| yes | yes | no, `≥ 7 d` | orphan, next sweep deletes |
| yes | no | any | broken (reset bucket); `storeImage` repairs it on re-upload (media.ts:115, 121-129) |
| no | yes | | leaked object; nothing ever lists R2, so it is permanent |
| no | no | | gone |

**Transitions.** upload → scratch (media.ts:129-131); attach → in use (post save elsewhere); last reference removed → scratch/orphan by age only (the clock is `created_at`, not "unreferenced since"); weekly sweep → gone (media.ts:179-189, 100 per run, `LIMIT ?2` at media-sweep.ts:31); re-upload of same bytes → returns existing row unchanged (media.ts:113-119).

**Concurrency.**

- Sweep vs upload dedupe: the sweep's age test uses `created_at` (media-sweep.ts:26), and dedupe never refreshes it (media.ts:113-119). A re-uploaded old unreferenced asset is returned to the client and may be deleted by the same weekly run before the client attaches it (M1).
- Sweep vs claimed cron run: serialised by the `maintenance_task` CAS (cron.ts:79-83).
- Two identical uploads at once: both see no row, each puts an R2 object under its own key (`…-${ulid()}`, media.ts:125), then the second `INSERT` hits the unique index (media.ts:131) → 500, and its R2 object is leaked (M3).
- Describe vs describe: concurrent calls can both spend a Workers AI request, but the write only fills an empty description (describe.ts:42, 120).

**Problems.**

- **M1 (medium, verified). Re-uploaded orphan is swept after being returned to the client.** media.ts:113-119 + media-sweep.ts:26. Scenario: an asset sits unreferenced for 8 days; the user re-uploads the same file; the weekly sweep (up to 7 days later, or minutes later) deletes it before the post is saved. The client holds an id that no longer exists. e2e: age the row via the clock hook, re-upload, run `sweepOrphanMedia`, save a post referencing the id.
 **Fixed: Make background jobs end, bound and fence their writes** (a found-again upload sets `last_used_at`, and the sweep ages orphans from it.)
- **M2 (medium, suspected). A composer open for more than a week with only unsaved media** has no reference; the sweep deletes it. I did not read the composer's draft persistence (apps/web/src/compose/media-jobs.ts exists); mark for the UI mapping.
- **M3 (medium, verified). Concurrent identical uploads leak an R2 object and return 500.** media.ts:129-131 (put before insert, plain INSERT).
 **Fixed: Make background jobs end, bound and fence their writes** (the insert is `ON CONFLICT DO NOTHING`; the loser deletes its own file and answers the winner's row.)
- **M4 (low, verified). Sweep drops R2 keys on failure.** The row delete `RETURNING r2_key` (media-sweep.ts:32) commits before `MEDIA.delete` (media.ts:185). If R2 fails, the keys are gone from every table; `sweepIfDue` resets only the schedule (cron.ts:86). Documented in the comment at media.ts:176 as an accepted cost, but there is no way to find the leaked files.
- **M5 (low).** Concurrent AI description requests can both spend a Workers AI request. **Not fixed**: the conditional write protects user-entered descriptions, but does not reserve quota or deduplicate concurrent requests.
- **M6 (low, verified).** The upload quota is checked before the body is read and not enforced at insert (media-upload.ts:86-112): concurrent uploads each see the same totals.
 **Fixed: Make background jobs end, bound and fence their writes** (the day's file and byte caps are part of the insert, so concurrent uploads cannot each pass a check made before any landed.)
- **M7 (low, verified).** A public-media link has three failure modes (forged, expired, object gone) that all return one 404 (public-media.ts:47, 57, 63, 88). Debugging a failed TikTok fetch cannot tell them apart.

**Proposal.**

- Domain `MediaHealth = "scratch" | "in_use" | "orphan" | "broken"` computed by one SQL fragment shared by `ORPHAN_ASSETS_SQL` and the Media list.
- Add `last_used_at` (set by every dedupe hit and attach) and sweep on `COALESCE(last_used_at, created_at)`.
- `storeImage`: `INSERT … ON CONFLICT (workspace_id, sha256) DO NOTHING RETURNING`, then read; delete its own R2 object if it lost.
- Write R2 keys that a sweep failed to delete into a small `media_graveyard` table (key, at), drained by the next run.

---

## 6. Short links

**State lives in.** `short_link` (0030_short_links.sql:6-13): `code` PK, `UNIQUE (post_id, url)` (:16), `clicks`. Only two writers: `shorten` INSERT OR IGNORE (short-links.ts:63-65) and the visit counter (short-links.ts:94). No delete except account deletion (accounts.ts:59). No FK to `post` by design (migration comment :4-5).

**States.** exists. Transitions: create-on-first-send; visit increments `clicks`. There is no machine to speak of; the problems are about missing lifecycle.

**Concurrency.** Two copies of one post publishing together: unique index + re-read; up to 3 attempts, then a defect (short-links.ts:60-69). Visit increments are atomic (`clicks = clicks + 1 … RETURNING`).

**Problems.**

- **L1 (low, verified). Rows outlive posts forever.** Deleting a post leaves its codes (by design), but no sweep ever removes codes of posts that were never published (a copy that failed before sending) or of deleted posts later; the table only grows.
- **L2 (low, verified). A visit to a stored URL that `URL.parse` rejects counts a click and answers 404** (short-links.ts:94-97): the increment happens before the URL validity check. Link unfurlers' GETs also count (no HEAD handling: HEAD gets 405, :92).

No proposal needed beyond a retention rule (e.g. delete codes with `clicks = 0` and no post after 90 days) in the daily maintenance.

---

## 7. TikTok webhook

**Purpose.** A signed callback that only means "look at this publication again". All state changes happen in the publisher's `check` (publisher/consume.ts).

**State.** None of its own. The fence is `publication.check_count`: the handler reads the current count (tiktok-webhook.ts:44-50) and sends `check` with it (:74); the consumer CASes on it.

**Transitions.** verified signature + outcome event + matching `processing` publication → enqueue one check. Anything else → 200 ("Ignored.") so TikTok stops retrying (:63-67). Bad signature → 401. Wrong or missing secret → 404.

**Concurrency.** Repeated event or race with the poller: the count moved, the check no-ops (comment at :69). Replay: 5 min tolerance (:17). CAS in the consumer.

**Problems.**

- **T1 (medium, suspected). An event that arrives before the publication is `processing` is dropped and never retried.** `waiting` requires `state='processing'` (tiktok-webhook.ts:45-47); with zero rows the handler answers 200 "Handled." (:78). If TikTok's callback beats the commit of the `processing` state (the consumer calls the provider, then writes), TikTok does not redeliver, and the check waits for the poller (`CHECK_GRACE_MS`). Latency, not loss. e2e: fake TikTok sending the event before the state write.
- **T2 (low, verified).** `publish_attempt` is chosen by `ORDER BY started_at DESC LIMIT 1` (:48); two attempts with equal `started_at` pick arbitrarily.

---

## 8. Workspace Durable Object: alarm, intents and sockets

**Purpose.** One DO per workspace: fan out events to browser tabs, hold the workspace's alarm (due posts, leases, checks, deletions, webhook retries, feed checks).

**State lives in.** DO alarm (one slot); DO storage keys `intents` (list of `{wakeAt, committedBy}`), `changedAt` (last announced change) and, for local tests only, `testTimings`; in-memory `#waiters`; hibernatable sockets with an `{openedAt}` attachment. D1 is the source of truth for every deadline.

**Writers of the alarm.** `#wakeBy` (events.ts:163-167: only earlier), `alarm()` (:127-145), `armBefore` (:148-153), `notify(events, wakeAt)` (:80-95).

**States.** unarmed; armed(at); firing; retrying with a wait that doubles from 60 seconds to 15 minutes; gave up after six consecutive failures. A successful run clears the failure count. The hourly analytics cron and the daily maintenance cron both run unscoped catch-up for every workspace. Intents: pending (within the 60-second commit margin) or expired (dropped on read). Socket: open, aged (> 1 h → closed with 4001), closed.

**Transitions.**

| From | Event | To | Writer |
|---|---|---|---|
| any | `notify` with an earlier `wakeAt` | armed(earlier) | events.ts:163-167 |
| armed | alarm fires | firing | runtime |
| firing | catchUp + feeds ok | armed(min of next, nextFeed, pending intents, floor 1 s) or unarmed if none | `#run` |
| firing | failure 1 through 5 | armed(now + doubling wait, capped at 15 min) | `#run` (events.ts:233-239) |
| firing | sixth consecutive failure | gave up; no retry alarm | `#run` |
| gave up | a later arm, hourly or daily cron catch-up | armed or work recovered | `#wakeBy`; `catchUp` |
| unarmed/armed | `armBefore(at)` | armed(max(at, now+60 s)); intent stored | events.ts:148-153 |

**Concurrency.** DO input gates serialise `notify`, `armBefore` and `alarm` around storage. Hidden: the alarm function runs `Effect.runPromise(catchUp(...))` (D1 batch plus queue send) and then `checkDueFeeds` (network fetches, 3 at a time, feed-check.ts:243); other RPCs interleave only at awaits, and each uses `#wakeBy`, which can only move the alarm earlier, so a late arm cannot delay a deadline.

**Problems.**

- **E1 (medium, verified). The "next deadline" rule is written four times and they differ.** `nextDeadlineStatement` (due.ts:157-166, includes webhook deliveries, excludes feeds), `deadlineOf` (due.ts:169-178, publications only), the cron `rearm` SQL (cron.ts:44-60, includes feeds and webhooks), and the feed query inside `checkDueFeeds` (feed-check.ts:245). The comment at due.ts:105 says "change the three together"; there are four and two of them know about feeds. A new deadline kind (a fifth table) is silently unarmed until the daily cron. e2e: add a feed with a short interval, delete its alarm via the test hook, assert the feed is checked before the next cron.
 **Fixed: Make background jobs end, bound and fence their writes** (one `deadlineOf` / `earliest` in packages/domain/src/deadline.ts for the alarm, and the SQL fragments `publicationDeadlines`, `feedDeadlines`, `webhookDeadlines` shared by `nextDeadlineStatement`, `rearm` and `checkDueFeeds`.)
- **E2 (medium, verified).** A poison row can make the workspace alarm work fail repeatedly. **Fixed: Make background jobs end, bound and fence their writes** (it backs off from 60 seconds, doubles to 15 minutes, and stops retrying after six consecutive failures. A later arm or the daily catch-up can run the work.)
- **E3 (low, verified).** `notify` swallows every failure (events.ts:199-203) and `announce` as well (:228); tabs go stale until reconnect. The client-side resync is out of this file's scope.
- **E4 (low, suspected).** No `webSocketError` handler, only `webSocketClose` echoing the close (events.ts:186-188). **Fixed: Drop the Durable Object's close handler.** From compatibility date 2026-04-07 the runtime answers a close frame itself, so the echo threw on a socket that had already closed (2 errors in production, Nov 2026), and with no handler a closing tab no longer wakes the object.
- **E5 (low, verified).** `intents` is pruned only when read (`#pendingIntents`), i.e. at the next `armBefore` or alarm; a DO that is armed once and never woken keeps one stale list. Bounded and small.
- **E6 (medium).** One failing statement in the all-workspace `catchUp` batch can fail catch-up for every workspace. No statement is known to fail; each workspace alarm runs the same work scoped. **Not fixed**: the shared batch has no per-workspace isolation.

**Proposal.**

- One `deadlines.ts` exporting a single `DEADLINES` array of `{ table, state, sql, fromRow }`; `nextDeadlineStatement`, `deadlineOf`, `rearm` and the feed minimum are generated from it, and an e2e test inserts a row of each kind and asserts all three views agree.
- Alarm failures are counted in DO storage. After six failures the alarm stops retrying until another arm or the daily catch-up runs.

---

## 9. Daily maintenance (cron)

**Purpose.** On the maintenance cron: catch up, re-arm every workspace, delete old rows, queue token refreshes, channel health checks, re-arms, billing comparisons and the weekly orphan sweep, re-seal keys (publisher/cron.ts, `maintenance`).

**Work per workspace goes through the queue.** The run only selects workspaces; the consumer does the work, so no run is limited by one invocation and none leaves workspaces for another day. `rearm` names 40 alarms a message; `reconcile_billing` and `sweep_media` name 5 workspaces a message, delivered 2 messages a second. Each can be repeated: an alarm only moves earlier, a compared subscription is no longer stale, and a removed file is gone. One workspace that fails costs the others nothing; its message is then retried, up to 5 times. After that a subscription is still stale tomorrow, and a workspace's orphans wait for next week. A lost arm is not retried until the next daily run.

**State lives in.** `maintenance_task (name, last_run_at)` for `media_sweep` (0025_maintenance_task.sql:3). Everything else is derived from channel and publication columns.

**Writers.** `sweepIfDue` claim (cron.ts:79-83, atomic upsert with `WHERE last_run_at <= now − 7 d … RETURNING`) and reset to 0 on failure (:86, errors ignored).

**States of the sweep task.** idle (`last_run_at` ≥ 7 days ago), claimed (just written), reset (0). Allowed but meaningless: `last_run_at` in the future.

**Transitions.** idle → claimed: the CAS upsert; claimed → reset to 0: only when the run could not queue the sweeps; otherwise stays claimed for a week. The sweep removes at most 100 files (`SWEEP_LIMIT`) per workspace, and reads only that workspace's posts and publications: nothing in another can name its files.

**Concurrency.** Two cron runs: the CAS gives one winner. Cron vs alarm: independent; the cron's `catchUp(now)` (no workspace) and an alarm's `catchUp(now, workspace)` both claim via CAS in `claimStatement` and sweep via `UPDATE … RETURNING`, so they do not double-claim.

**Problems.**

- **C1 (medium, verified). One failing cleanup statement skips the day's refreshes, health checks and reconciles.** `tick` runs `catchUp`, `rearm`, `maintenance` in sequence with no catch (cron.ts:133-141; index.ts:128 `Effect.runPromise`). Inside `maintenance`, the three DELETEs (cron.ts:91-94) and the three SELECTs run before `send` (:116-120) and are unguarded; only the sweep (:122) and `reseal` (:125) are caught. A D1 error in `DELETE FROM review_hit` skips `refresh`/`health`/`reconcile` messages for that day, and a `rearm` failure skips all of maintenance. e2e: make `review_hit` unwritable and assert refresh messages still go out.
 **Fixed: Make background jobs end, bound and fence their writes** (each maintenance step runs on its own and logs `Scheduled step failed: <name>`.)
- **C2 (medium, suspected). The reconcile queue can starve.** `open` selects `unconfirmed` publications `ORDER BY updated_at LIMIT 100` (cron.ts:111-114). If `reconcile` leaves a row `unconfirmed` without touching `updated_at`, the same 100 oldest are picked every day and row 101+ never. I did not read `reconcile` (publisher/consume.ts) to see whether it updates `updated_at`.
- **C3 (low, verified).** The reset after a failed sweep ignores its own error (cron.ts:86 `Effect.ignore`): if D1 is the cause of the failure, the reset also fails and the sweep is skipped for a week with only a log line.
- **C4 (low, verified).** `DELETE FROM webhook_delivery WHERE created_at < now − 7 d` (cron.ts:94) removes `pending` rows too (see W5), and is the only terminal event that "completes" a stuck delivery.

**Proposal.** Make `maintenance` a list of independent steps `{ name, run }`, each wrapped in `catchCause` that records the failure (one log line each, plus `maintenance_task.last_error`); run the queue-sending steps first. Keep the CAS upsert.

---

## 10. Post analytics reads

**Purpose.** Read post numbers on a schedule without delaying publishing. Networks and their read offsets are defined by `ANALYTICS` and `nextRead` in `packages/domain/src/networks.ts`. A published transition sets `published_at`, `metrics_step=0`, and the first `metrics_due_at` in the same write when that network has a read schedule.

**State lives in.** `publication.published_at`, `metrics_step` and `metrics_due_at`; the read history in `publication_metric`. A null `metrics_due_at` means no read is pending or the schedule ended. `metrics_step` is advanced with a compare-and-set on its prior value.

**States.** Not due; due; read in progress under the channel lease; waiting for a trial or permission; scheduled for another read; ended.

**Transitions.**

| From | Event | To | Guard | Writer / trigger |
|---|---|---|---|---|
| published, due | hourly `ANALYTICS_CRON` sweep | one `metrics` queue message per due channel | due time, readable permission, not a trial X read | `sweepMetrics`; `tick` in `publisher/cron.ts` |
| message queued | read starts | metrics fetched and recorded | channel lease; workspace has active plan; account not awaiting reconnect | `readDueMetrics` |
| due read succeeds | next scheduled offset | metric row stored; step and deadline advance | step compare-and-set | `readDueMetrics`; `nextRead` |
| due read returns no post | ended | stored metrics deleted and `metrics_due_at` cleared | successful network response omitted the post | `readDueMetrics` |
| workspace lapses or channel disconnects | ended | due reads cleared | all due reads for the channel | `readDueMetrics` |
| trial X or missing read permission | waiting | due time remains; no network request | trial policy or `reads_numbers != 1` | `sweepMetrics`, `readDueMetrics` |
| network has no numbers adapter | ended | due reads cleared | adapter has no counts method | `readDueMetrics` |
| read fails | due again | no changes; next hourly sweep retries | channel lease; `readDueMetrics` leaves rows due | `readDueMetrics` |
| owner asks for a manual refresh | immediate read | one metrics row added; scheduled deadline stays unchanged | channel lease and plan refresh interval | `refreshMetrics` |

**Concurrency.** A channel lease serializes scheduled and manual reads with token refresh and other channel work. Scheduled metric updates compare `metrics_step` so a stale result cannot advance a newer step. `metrics` messages carry the channel and sweep time; when a batch reaches its request cap, it queues another message rather than using a timer.

**Problems.**

- **A1 (medium).** A failing network read used to be retried each hour without a limit. **Fixed: fix(worker): close the state gaps found since the Nov 15 maps** (a read whose due time is more than seven days old ends instead of retrying forever).
- **A2 (medium).** A stale `read_scope_missing` response could revoke permission after credentials had been reconnected. **Fixed: fix(worker): close the state gaps found since the Nov 15 maps** (`markUnreadable` is fenced on `credential_version`).
- **A3 (low).** If a provider adapter is missing, leaving the rows due would enqueue the same channel every hour. **Fixed: fix(worker): close the state gaps found since the Nov 15 maps** (unsupported reads are ended).
- **A4 (low).** A manual refresh that finds no post keeps old metric rows. **Fixed: fix(worker): close the state gaps found since the Nov 15 maps** (see P1.14 in `publishing.md`).
- **A6 (low).** YouTube repeat reads would stop after a late read when earlier offsets had already passed. **Fixed: fix(worker): close the state gaps found since the Nov 15 maps** (`nextRead` keeps the repeat schedule going).
- **A6a (low).** YouTube reads do not end while the network continues to return the video. **By design**: YouTube's policy requires stored data to be refreshed or deleted every 30 days; reads repeat every 7 days after day 30, and the daily run deletes YouTube numbers older than 30 days.
- **A7 (low).** A lapse or channel disconnect ends reads, and resubscribing or reconnecting does not re-arm them. **By design**: no new schedule is created for an old published copy.
- **A8 (low).** Trial X reads are skipped without advancing their due time. **By design**: the next hourly sweep after the trial attempts the still-due reads.
- **A9 (low).** Copies published before migration 0055 get `published_at` from `updated_at` but no `metrics_due_at`. Analytics counts them in post totals, but has no metrics to show for them and never reads them. **Not fixed**: the migration intentionally did not run a late first read.

## 11. Follower snapshots

**Purpose.** Keep the account's follower count by day for Analytics.

**State lives in.** `channel_daily`, keyed by channel and calendar day, with a follower count.

**States.** No snapshot yet today; today's follower count stored.

**Transitions.**

| From | Event | To | Guard | Writer |
|---|---|---|---|---|
| no snapshot today | successful health check includes followers | one row for today | health result still matches the channel's `credential_version` and the channel is not disconnected | `checkChannel` |
| snapshot today | another successful check today | latest count for today | same health-check guard | upsert in `checkChannel` |
| any | YouTube account is forgotten on disconnect | snapshots deleted | channel network policy | `disconnectStatements` |

**Concurrency.** The daily primary key keeps one snapshot per channel and day. A health response only writes after its credential-version-guarded channel update succeeds.

**Problems.** No additional problem recorded.

## 12. YouTube reconnect grace and purge

**Purpose.** Erase stored YouTube channel data if Google refuses the grant and the owner does not reconnect within 30 days. Posts stay.

**State lives in.** `channel.status` and `channel.purge_after`. `applyChannelEvent` sets the deadline on the first transition to `needs_reconnect`; later failures keep that same deadline. Reconnect clears it.

**States.** Active; needs reconnect within the grace period; purged and disconnected.

**Transitions.**

| From | Event | To | Guard | Writer / trigger |
|---|---|---|---|---|
| YouTube active | authentication refused | needs reconnect with `purge_after = now + RECONNECT_GRACE_MS` | credential version | `applyChannelEvent` |
| needs reconnect | credentials reconnected | active, deadline cleared | credential version | `upsertChannel` / `saveCredentials` |
| needs reconnect, deadline passed | daily cleanup | disconnected and profile erased | `purge_after <= now` | `purgeStaleChannels`; `tick` |

**Concurrency.** The cleanup selects stale channel ids, then processes each id in its own `endChannel` batch. A reconnect between selecting and purging can therefore be disconnected by the cleanup.

**Problems.** **Y1 (low).** A YouTube channel reconnected after stale ids are selected but before its purge batch can still be disconnected. **Not fixed**: the gap is one D1 round trip in a once-a-day cleanup.

## 13. Read permission

**Purpose.** Record whether the credentials for a channel permit PostJr to read its numbers.

**State lives in.** `channel.reads_numbers`. `canRead` checks the credentials on each connection or credential refresh; channels without read permission do not have their due numbers read.

**States.** Readable (`1`); unreadable (`0`).

**Transitions.**

| From | Event | To | Guard | Writer |
|---|---|---|---|---|
| credential write | connect or credential refresh | permission allowed or denied | credentials being stored | `upsertChannel`, `saveCredentials` |
| allowed | provider refuses numbers with `read_scope_missing` | unreadable (`0`) | credential version read for the request | `markUnreadable` |
| unreadable | reconnect or refresh with granted scope | readable (`1`) | fresh credential write | `upsertChannel`, `saveCredentials` |

**Concurrency.** A read failure is fenced on the credential version it used so it cannot mark newly reconnected credentials unreadable.

**Problems.** **Y2 (low).** If stored scopes still claim read permission, the next credential refresh can set `reads_numbers` back to `1` after the provider refused the read. **Not fixed**: this can cause at most one refused read per refresh.

## 14. MCP

**Purpose.** A stateless Streamable HTTP handler: one server per request; each tool calls the same API in process with the caller's bearer token (mcp.ts:13-22, 307-324).

**State.** None. No session id, no DO (mcp.ts:14-15). The only module-level state is the tool table, the schema cache (`converted`, mcp.ts:34), and the warm-up run at import (mcp.ts:341-374). Handler selection is `createMcpHandler(createServer, …)` at module scope (mcp.ts:379).

**Transitions.** Per request: bearer present → `resolveCaller` → handler → tool → API. No bearer or unresolved → 401 (mcp.ts:385-391).

**Problems.**

- **P1 (low, verified).** The bearer is resolved twice: once in `handleMcp` (mcp.ts:388) and again inside every tool call via the API (`CallerAuthorization`, mcp.ts:303). A key revoked between the two yields a 401 inside an otherwise accepted MCP request, reported as a tool error (`isError`), not an auth failure. Benign.
- **P2 (low, verified).** `scopes` are `["mcp"]` for OAuth and `[]` for API keys (mcp.ts:392); the tools do not check scopes here, so authorisation is all in the API. If the API later adds scoped keys, MCP must be updated by hand: a hidden link with no code reference.
- Startup is a state machine of its own: a hanging `warmUp` step fails startup (comment at mcp.ts:339-340); a throwing step is only logged (mcp.ts:374). Two outcomes for two failure kinds.

---

## Top problems (by severity)

| # | Sev | Machine | Problem | Evidence |
|---|---|---|---|---|
| 1 | High | Webhook delivery | A delivery that crashes on its 7th attempt stays `pending` forever: it is excluded from the sweep, the re-arm, the next-deadline query and the claim, is never counted against the endpoint, and is deleted silently after 7 days (W5). | webhook-delivery.ts:102-109, due.ts:150, 164, cron.ts:56, 94 |
| 2 | Medium | Review | 20-link cap counts revoked and expired links, and no endpoint deletes one: a post can run out of links with an error that tells the user to do something impossible (R1). | review.ts:105, 112; api.ts:396 |
| 3 | Medium | Review | Lifetime decision cap of 100 per post; after that no reviewer can ever decide (R2). | review.ts:346-357 |
| 4 | Medium | Review | `needs_approval=1` with `review_state='none'` holds forever; no link, no approval, no timeout (R3). | due.ts:44, posts.ts:437 |
| 5 | Medium | Series | A held occurrence wedges the series: still `active`, `nextAt` in the past (S1). | series.ts:91, series-api.ts:11 |
| 6 | Medium | Cron | One failing DELETE skips refreshes, health checks and reconciles for the day (C1). | cron.ts:91-120, 133-141 |
| 7 | Medium | Feed | `updateFeed` writes a stale `next_check_at` that overrides the claim or backoff; checks never bump `revision` (F1). | feeds.ts:131-137, feed-check.ts:192-205 |
| 8 | Medium | Feed | No terminal state: a feed that always fails retries once a day forever (F2); `last_checked_at` is set before the fetch, so a swallowed failure looks like a check (F3). | feed-check.ts:206, 215, 219 |
| 9 | Medium | Deadlines | The "next deadline" rule exists four times and they differ (E1). | due.ts:105, 157-178, cron.ts:44-60, feed-check.ts:245 |
| 10 | Medium | DO alarm | The alarm backs off and gives up after six failures in a row (E2, now settled). | `#run` (events.ts:233-239) |
| 11 | Medium | Media | A re-uploaded old orphan is returned to the client and can be swept before attach (M1); concurrent identical uploads return 500 and leak an R2 object (M3). | media.ts:113-131, media-sweep.ts:26 |
| 12 | Medium | Webhook endpoint | Events are dropped without a record while an endpoint is disabled or the plan lapsed (W1); `testWebhook` is a blind write that races the disable (W2). | webhook-events.ts:57-59, webhooks.ts:83-91 |
| 13 | Medium | Webhook delivery | `failed` means both "gave up" and "cancelled because the endpoint was disabled" (W7). | webhook-delivery.ts:113, 147, 156 |
| 14 | Medium | Review | Every save un-approves (R4). | posts.ts:846-848 |
| 15 | Medium (suspected) | Series, TikTok, Cron | Advance can schedule onto a just-disconnected channel (S2); TikTok event before `processing` is dropped (T1); reconcile queue may starve past 100 (C2). | series.ts:57, 72; tiktok-webhook.ts:45; cron.ts:111-114 |
| 16 | Low | Various | Free-text `stop_reason` (S4), `ON CONFLICT DO NOTHING` without target (S5), `webhook_delivery.type` unclosed (W8), short-link rows never collected (L1), sealed-link failure modes collapse to 404 (M7), double bearer resolution (P1). | see sections |

## Hidden links to record

- Deadline rule: due.ts:105 comment says "three"; the code has four (E1).
- Gate: `HELD_SQL` (due.ts:44), `held` (publications.ts:136), `statusOf` (review.ts:68).
- Webhook policy: packages/domain/src/webhook.ts constants ↔ the WHERE clauses in webhook-delivery.ts:103, due.ts:150, cron.ts:56, due.ts:164 (four places repeat `attempt_count < MAX`).
- `COMMIT_MARGIN_MS` (events.ts:28) is what makes approval, resume and schedule survive a crash between commit and announce; nothing in review.ts or feeds.ts says so.
- `SEND_GRACE_MS` (webhook-events.ts:23) ↔ `webhookSweepStatement` (due.ts:144): a lost queue message is recovered only by this pairing.

## Special cases that exist because a machine is implicit

- `stop()` takes a `created_count` and `state='active'` for the same CAS that `advance` takes (series.ts:31, 62): one guard written twice.
- `emit` returns early if no endpoint exists or the plan lapsed (webhook-events.ts:59), and `emitPublications` repeats the endpoint check in SQL (:87): two copies of "should this event exist".
- The sweep's `onError` reset to 0 (cron.ts:86) is a hand-written "claimed → idle" rollback; a `last_error` column and an explicit state would replace it.
- `testWebhook` re-enables an endpoint by repeating the CASE logic of `attempt` (webhooks.ts:84-88 versus webhook-delivery.ts:149-152): one machine, two writers.

## Decisions taken (batch C)

- A webhook delivery ends: at its seventh attempt it is `delivered` or `failed`, and a claim that never wrote its result is failed as `unfinished` by the next sweep. Every result write is a compare-and-set on `state = 'pending'` and the attempt count it claimed.
- The "deadline" rule has one home, packages/domain/src/deadline.ts (the JS side) and the three SQL fragments beside `nextDeadlineStatement` in publisher/due.ts.
- A held copy (gate on, not approved) is never claimed and has no deadline. It does not stop a series: its next occurrence is made when its time passes.
- A feed that fails ten checks in a row is paused (`status = 'paused'`, `last_error` kept). Resuming it resets the count.
- The alarm gives up after six failures in a row. The hourly analytics cron and the daily maintenance cron both run catch-up for all workspaces as a safety net.
- An upload is one insert that carries its caps; its file is written first and removed by whoever loses.
