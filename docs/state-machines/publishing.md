# Publishing: implicit state machines

Scope: the post and publication lifecycle, thread parts and their gates, the approval hold, deletion from networks, the adapter `Step` protocol and each adapter's inner flow, claims, leases, attempts, rate-limit waits. Mapping only. No code was changed.

Evidence rule: every claim cites `file:line` read in this checkout. "Suspected" marks a claim that depends on provider behaviour or timing the code cannot show.

Paths: `W` = `apps/worker/src`, `P` = `packages/providers/src`, `D` = `packages/domain/src`, `M` = `apps/worker/migrations`.

## Summary

| # | Machine | States | Lives in | High / Med / Low |
|---|---|---|---|---|
| 1 | Publication lifecycle | 8 in `state`, plus 7 hidden sub-states of `scheduled`, 6 of `published`, 6 of `cancelled` | `publication.state` + about 14 side columns (`M/0003`, `0005`, `0026`, `0034`, `0037`, `0038`) | 1 / 7 / 4 |
| 2 | Thread parts and gates | part index = row count; wait kind = 3 columns | `publication_part` (`M/0028`), `publication.gate_*` (`M/0034`) | 0 / 4 / 3 |
| 3 | Attempt and idempotency key | open, finished(outcome) | `publish_attempt` (`M/0003`) | 0 / 2 / 1 |
| 4 | Provider wait (`Step`: Done / Wait) | 6 adapters, 4 ref shapes | `publication.processing_phase/check_count/give_up_at/next_check_at`, `publish_attempt.provider_ref` | 0 / 2 / 2 |
| 5 | Reconcile (`unconfirmed` resolution) | Found / Absent / Unknown per adapter | `publication.state='unconfirmed'` | 1 / 3 / 1 |
| 6 | Scheduler: claim, lease, sweep, alarm, queue | claimed, leased, swept | `publication.claim_token/lease_until`, `channel.lock_*`, DO alarm, Queue | 0 / 2 / 3 |
| 7 | Deletion from network | null, pending, deleted, failed | `publication.deletion*` (`M/0005`), `post.remove_when_deleted` (`M/0036`) | 0 / 3 / 3 |
| 8 | Approval hold | none/waiting/approved/changes_requested x needs_approval | `post.needs_approval/review_state` (`M/0022`) | 0 / 1 / 2 |
| 9 | Post mutation fence | token / key / revision | `post.mutation_token/mutation_key/revision` (`M/0008`, trigger `M/0017`) | 0 / 0 / 2 |
| 10 | Rate-limit waits | counters | `publication.rate_limit_attempts/rate_limit_wait_ms` (`M/0037`) | 0 / 0 / 2 |
| 11 | Webhook-out from publication state | dedupe key | `webhook_delivery.dedupe_key` | 0 / 1 / 1 |
| 12 | Video upload staging, key rotation | stateless / CAS | R2 keys, `channel.credentials_ct` | 0 / 0 / 1 |

Totals: 1 high (listed under both P1.1 and P5.1), about 24 medium, 25 low. P2.3 and P7.1 are one finding. Top problems are listed at the end.

---

## 1. Publication lifecycle

### 1.1 Where state lives, who writes it

Table `publication` (`M/0043_publication_machine.sql`) holds the eight-state CHECK, checks for `processing_phase`, `deletion` and `inbox`, plus six cross-column CHECKs for claim tokens, leases, attempts, check deadlines, unconfirmed timestamps and pending deletion timestamps. The `publication_live` unique index also limits live copies by post and channel. Closed set in code: `D/publication.ts` (`PublicationStates`, `LiveStates`, `InFlightStates`).

Every writer of `publication.state`:

| Writer | file:line | Blind or CAS |
|---|---|---|
| Claim `scheduled -> claimed` | `W/publisher/due.ts:89` | CAS (`state='scheduled' AND due_at<=? AND NOT HELD`) in one statement |
| Sweep `claimed -> scheduled` | `due.ts:116-118` | CAS on `state='claimed' AND lease_until<now` (the SQL also says `state IN ('claimed','publishing') AND state='claimed'`, a leftover) |
| Sweep `publishing -> unconfirmed` | `due.ts:121-123` | CAS on `state='publishing' AND lease_until<now` (same leftover) |
| `claimed -> publishing` + attempt insert | `consume.ts:396-405` | CAS on `claim_token` and `state` |
| `claimed -> scheduled` (gate look later) | `consume.ts:372-375` | CAS on `claim_token`, `state` |
| `claimed -> published` (gate gave up, `endThread`) | `consume.ts:288-295` | CAS on `state`, optional `claim_token` |
| `claimed -> scheduled` (channel busy, 6 tries) | `consume.ts:668-674` | CAS on `claim_token`, `state` |
| `publishing -> processing` (`park`) | `consume.ts:172-178` | CAS on `state='publishing'` only |
| `processing -> publishing` (`check`) | `consume.ts:489-492` | CAS on `state` and `check_count` |
| `publishing/processing -> failed` | `consume.ts:149-153`, `112-115` | CAS on `state = fromState` only |
| `publishing/processing/unconfirmed -> unconfirmed` | `consume.ts:155-159` | CAS on `state = fromState` only |
| `publishing/unconfirmed -> scheduled` (retry) | `consume.ts:126-130` | CAS on `state = fromState` only |
| `publishing/unconfirmed -> published or next part` (`landed`) | `consume.ts:216-234` | CAS on `state = from` only |
| `unconfirmed -> published / scheduled / cancelled` (owner) | `W/http.ts` `resolve` | CAS through `PublicationEvents`; URL resolution also stamps `published_at` and the first metrics deadline |
| `scheduled -> scheduled`: edit or reschedule of a copy that was never tried (new snapshot, time, revision; same id) | `posts.ts` `updateInPlace` | state and `post.mutation_token`: whatever takes a waiting copy that was never tried away from a save changes the token (section 9), so `openCopies` alone checks `attempt_id IS NULL`, no parts and no deletion |
| `scheduled -> cancelled`: edit or reschedule of a copy that was tried, account removed, cancel, series, disconnect, thread delete | `posts.ts` `cancelReplaced`, `cancelPost`; `post-deletion.ts:207`; `series.ts:133`; `series-api.ts:50`; `channels.ts:313`; `publications.ts:331` | CAS on `state='scheduled'`; `cancelPost`, the two series cancels and the disconnect also take a `claimed` copy (`NOT_STARTED_SQL`) and clear its claim |
| `processing(media) -> failed` (disconnect) | `channels.ts:316-320` | CAS on `state='processing' AND processing_phase='media'`; no attempt closed, no announce in the statement |
| insert `scheduled` | `posts.ts` `planPublications`, `series.ts` `occurrence` | n/a, in the save's batch (`commitSave`) / fenced on the series' post insert |
| delete rows | `post-deletion.ts:68-70`, `accounts.ts:52-53` | by `KEEPS_POST`, by workspace |

### 1.2 States as represented today

`state` is the primary axis. Eight values. The representation hides sub-states in side columns, and several `state` values mean different things depending on them.

| `state` | Sub-states encoded elsewhere | How the sub-state is told apart |
|---|---|---|
| `scheduled` | (a) first wait for `due_at` | `part=0`, `attempt_count=0`, no error |
| | (b) held for approval | `post.needs_approval=1 AND post.review_state!='approved'` (`due.ts:44`, `publications.ts:136`, `ReviewBadge.tsx:38`: three copies) |
| | (c) retry backoff | `attempt_count>0`, `error_message` set (`consume.ts:127`) |
| | (d) rate-limit wait | `rate_limit_attempts>0`, same row as (c) |
| | (e) between parts, delay | `part>0`, `gate_since IS NULL`, `due_at>now` |
| | (f) between parts, gate | `part>0`, `gate_since NOT NULL`, `gate_checks` |
| | (g) released claim | indistinguishable from (a) |
| `claimed` | claimed for part 1, or for part N (`landed` writes `claimed` directly, `consume.ts:223`) | `part` |
| `publishing` | attempt running; or parked-then-resumed (`check`, `consume.ts:489`); `claim_token` is NULL in the second case | none |
| `processing` | `processing_phase` `media` or `post` | column, nullable in the CHECK |
| `published` | (a) plain post, (b) thread complete, (c) thread ended early with `parts_note` (`consume.ts:288`), (d) TikTok inbox draft `inbox=1`, (e) owner-resolved by URL with a publication time, (f) `deletion` pending/failed/deleted | columns |
| `failed` | `content_rejected`, `error_code`: `attempts_exhausted`, `rate_limit_exhausted`, `unauthorized`, `channel_needs_reconnect`, `media_missing`, `channel_disconnected`, `processing_timeout`, provider codes; with or without sent parts | free-text `error_code` |
| `unconfirmed` | waiting for reconcile; waiting for owner (`error_message` starts "Needs review:", `consume.ts:549`) | message text prefix |
| `cancelled` | by owner; replaced by a new copy; series ended; channel disconnected; owner cancelled after unconfirmed; thread cancelled before all parts sent (`publications.ts:331`) | only the last has a message |

Flag combinations the representation allows that are not valid states (none has a CHECK):

- `state='processing'` with `processing_phase NULL`, `next_check_at NULL`, or `give_up_at NULL` (a never-expiring wait; see P1.8). `check()` treats NULL phase as `media` (`consume.ts:480`).
- `state IN ('claimed')` with `claim_token NULL`, or any state outside `claimed/publishing` with `lease_until` set. `publishing` legitimately has `claim_token NULL` after `check()` (`consume.ts:489`), so "publishing" has two shapes.
- `state='scheduled'` with `claim_token` or `lease_until` set (every writer clears them, nothing enforces it).
- `state='published'` with `external_id NULL` (valid for manual resolve and for no other case).
- `deletion='pending'` with `deletion_requested_at NULL` (the sweep predicate `deletion_requested_at < ?` never matches NULL, `due.ts:128`).
- `deletion` set on `scheduled/claimed/publishing/processing/unconfirmed`.
- `error_code/error_message` set on `published` (used for deletion failures, `consume.ts:603`) and on `scheduled` (retry text).
- `attempt_count` and `check_count` mean "this part" on threads (reset in `landed`, `consume.ts:217`, `223`) but "this publication" in the webhook dedupe key (`webhook-events.ts:99`, P11.1).

States the UI cannot display. `shownState` maps `betweenParts` to "publishing" even when `held` is true or the copy is in retry backoff or a rate-limit wait. It now returns `deleting` for `deletion='pending'`, `deleted` for completed deletion and `failed` for refused deletion. `claimed`, `publishing` and `processing` collapse to one label, which is intended.

### 1.3 Transition table

`H` = guard includes `NOT HELD_SQL`. Side effects: Q = queue message, A = `announce()` (DO alarm + tabs + webhook events), W = webhook event.

| From | Event | To | Guard | Writer | Side effects |
|---|---|---|---|---|---|
| (new) | create/schedule/save with schedule | scheduled | the save won the post (`commitSave`) | `posts.ts` `planPublications` | `armBefore`, `emitScheduled`, `claim()` if due |
| scheduled, never tried | edit or reschedule | (stays) new snapshot and `due_at` | token fence; never tried and no parts, as read | `posts.ts` `updateInPlace` | `armBefore`; `emitScheduled` and `claim()` if due, when a schedule was sent |
| scheduled | alarm / cron / post-now claims | claimed | due, H | `due.ts:89` | Q publish; trigger `M/0017` rotates `post.mutation_token` |
| claimed | lease ran out (message lost) | scheduled | `lease_until<now` | `due.ts:116` | none; A on alarm path |
| claimed | channel busy x6 | scheduled | token match | `consume.ts:668` | none |
| claimed | message starts, thread gate not met | scheduled | token, `attempt_count=0`, `gate_since NOT NULL` | `consume.ts:372` | none (alarm already armed) |
| claimed | gate expired / unreadable / reconnect needed | published (thread ended) | token | `consume.ts:366` | A, W |
| claimed | message starts | publishing | token + state | `consume.ts:396` | attempt row; A |
| publishing | channel inactive | failed | state | `consume.ts:414` | attempt closed |
| publishing | media missing from R2 | failed (`content_rejected=1`) | state | `consume.ts:429` | attempt closed |
| publishing | refresh failed: Unauthorized | failed | state | `consume.ts:280` | `markChannel` not called here |
| publishing | refresh failed: other | scheduled (retry) or failed | `spent>=MAX_ATTEMPTS` | `consume.ts:281` | none |
| publishing | adapter returns Wait | processing | state | `consume.ts:172` | Q check (delay capped at 900 s) |
| publishing | adapter returns Done, last part | published | state | `consume.ts:229` | A, W |
| publishing | Done, more parts, delay or gate | scheduled | state | `consume.ts:217` | alarm via A |
| publishing | Done, more parts, immediate | claimed | state | `consume.ts:223` | Q publish with a new token |
| publishing | Rejected | failed, or published if Instagram comment | state | `consume.ts:262` | |
| publishing | Unauthorized | failed + channel `needs_reconnect` | state | `consume.ts:267` | `markChannel` |
| publishing | RateLimited | scheduled (`due_at=retryAt`) or failed | patience 48 h | `consume.ts:270` | none |
| publishing | Ambiguous | unconfirmed, then reconcile in the same message | state | `consume.ts:271`, `459` | |
| publishing | lease ran out (5 min) | unconfirmed | `lease_until<now` | `due.ts:121` | Q reconcile |
| processing | check message | publishing | `check_count` | `consume.ts:489` | resume call |
| processing | give-up time passed | failed (media) or unconfirmed (post) | `give_up_at` | `consume.ts:487`, `477-483` | |
| processing | channel inactive | same split | | `consume.ts:485` | |
| processing | check overdue 60 s | (stays) `next_check_at=now` | | `due.ts:131` | Q check again |
| unconfirmed | reconcile Found | published / next part | state | `consume.ts:572` | |
| unconfirmed | reconcile Absent | scheduled or failed | state | `consume.ts:573-579` | `armBefore` |
| unconfirmed | reconcile Unknown / no credentials | unconfirmed (`updated_at` moved) | | `consume.ts:549` | |
| unconfirmed | owner: url / retry / cancel | published / scheduled / cancelled | state | `http.ts:444-447` | `claim()` for retry |
| scheduled | account removed; edit or reschedule after an attempt or a sent part | cancelled | state | see 1.1 | A |
| scheduled, claimed | owner cancel, series end, disconnect | cancelled | state | see 1.1 | A |
| processing (media) | channel disconnected | failed | phase | `channels.ts:316` | none |
| published/failed/cancelled | none | (terminal) | | | |

Terminal rows never move again. A retry of `failed` is a new row (`posts.ts:733`), so one post and channel accumulates failed rows. Exits that do not exist: `failed -> scheduled`, `cancelled -> scheduled`, `unconfirmed -> failed` (owner has no "give up" besides cancel).

### 1.4 Concurrency

- Claim vs cancel, edit, replan: both CAS on `state='scheduled'`; the trigger `M/0017:4-9` rotates `post.mutation_token` inside the claim, so a save that read the post earlier loses (`posts.ts:778`). Good.
- Edit in place vs messages already queued: a `publish` message acts only on a `claimed` row with its own claim token, and a copy that is edited in place is `scheduled` with none. A copy whose claim ran out before its attempt goes back to `scheduled`, may be edited, and gets a new token with its next claim, so the old message finds nothing.
- Save vs disconnect: a disconnect changes the token of every post with a copy waiting on the account, before it cancels those copies, so a save that read them loses whole. An account that had no waiting copy leaves no such trace, so the post's own write also requires that none of the accounts it schedules to is disconnected (`allConnected`, from the partial index of migration 0066). `e2e/tear/publisher.tear.ts` interleaves the real saves with claims, messages, evictions and a disconnect.
- Claim vs `deletePosts` marking `deletion='deleted'` for undeletable copies: the marking write has no state guard (`post-deletion.ts:191-197`).
- Two queue deliveries of one `publish`: only one inserts an attempt. `publish` (`consume.ts`) moves the row with a CAS on its claim token, which that move clears, and writes its own new `attempt_id`; the insert in the same batch asks for a `publishing` row with that `attempt_id`. The second delivery moves nothing, so it finds another attempt's id and inserts nothing. `inserted === 1` is therefore the ownership test (P1.4, fixed).
- Cancel vs a claim: the owner's cancel, a series' end and a disconnect take a `claimed` copy as well as a waiting one, and clear its claim token. If its message is on the way it finds no claim and stops; if it was lost, the lease sweep finds nothing to give back. A copy whose attempt has started (`publishing` on) is never cancelled.
- `record`, `landed`, `retryOrFail`, `failPublication`, `toUnconfirmed` fence on `state` only. No `attempt_id` or `claim_token` on the row. A late writer from attempt N lands on attempt N+1's `publishing` row. Safe today only because `MESSAGE_BUDGET_MS` (90 s, `D/publication.ts:32`) < `CHANNEL_LEASE_MS` (120 s, `:35`) < `LEASE_MS` (5 min, `:24`), so the channel lease serializes consumers and a row's lease outlives its message.
- Cron vs alarm vs post-now: all use the same `claimStatement`; one winner.
- Reconcile Absent -> `retryOrFail` vs owner "retry": both CAS on `unconfirmed`; one wins.
- Blind writes (no state in WHERE): `publish_attempt` updates (`consume.ts:135`, `449`, `179`), `gate_*` look cache (`:348`), `deletePosts` undeletable marking (`post-deletion.ts:193`), `post.remove_when_deleted` (`post-deletion.ts:206`), `post.needs_approval` (`review.ts:158`).

### 1.5 Problems

| ID | Sev | Problem | Evidence | Scenario | E2E |
|---|---|---|---|---|---|
| P1.1 | **High** (likelihood low, suspected) | After an Ambiguous write, reconcile runs at once in the same message, and "Absent" authorizes a new attempt. Instagram, Threads and Bluesky answer Absent from a read taken seconds after a timed-out write. Bluesky's retry picks a new `rkey` (`P/bluesky.ts:370`), so a late-committing first write becomes a duplicate public post. | `consume.ts:459`, `530`; `P/instagram.ts:340`; `P/threads.ts:212`; `P/bluesky.ts:426` | `createRecord` times out at 60 s, the PDS commits at 61 s, reconcile `getRecord` at 60.5 s says RecordNotFound, retry creates a second post | fake adapter: apply the write after the response is dropped, reconcile before it lands; assert one external post **Fixed: Wait before looking for a post whose answer was lost, and give unconfirmed copies an exit** |
| P1.2 | Med | State-only fences (no attempt or claim token after `claimed`). A stale writer can finish another attempt's row. Safety rests on three time constants in two files that nothing ties together. | `consume.ts:112-159`, `194-236`; `D/publication.ts:24-35` | Raise `MESSAGE_BUDGET_MS` above `LEASE_MS`, or a provider call outlives its message: the sweep moves it to unconfirmed, retry starts attempt 2, attempt 1 then writes `published` | e2e with `FAKE_CHANNEL_LEASE_MS` shortened and a fake that stalls past the lease **Fixed: Fence every publication write on its attempt and check the table's shape** |
| P1.3 | Med | `unconfirmed` has no exit without the owner for LinkedIn (every Ambiguous), a TikTok post whose init answer was lost, and any `Unknown`. Meanwhile it blocks the post (edit, schedule, delete) because it is in `InFlightStates`. | `P/linkedin.ts:402-411`; `P/tiktok.ts:547`; `D/publication.ts:14`; `posts.ts:751-752`, `814-816`; `post-deletion.ts:38` | LinkedIn `create` returns 502; post sits unconfirmed; owner cannot edit or delete until resolving | e2e: LinkedIn create 5xx, then assert edit refused and resolve works **Fixed: Wait before looking for a post whose answer was lost, and give unconfirmed copies an exit** |
| P1.4 | Med (latent) | The attempt-ownership test is unsound in principle. Comment says "its change count says whether this message owns the attempt", but the INSERT guard is true after a duplicate delivery too. Only the channel lease and the re-read at `:386` prevent a second attempt. | `consume.ts:394-407` | Lease expiry during a slow first delivery lets a duplicate pass `:386` before the first writes; both publish with different idempotency keys | e2e with lease shortened to under the message time **Fixed: Fence every publication write on its attempt and check the table's shape** |
| P1.5 | Med | A channel that is disconnected does not touch `unconfirmed` rows, and maintenance only reconciles rows on `active` channels. The row waits for an owner who has no account to look at. | `channels.ts:308-321`; `cron.ts:111-113` | Publish times out, owner disconnects the account, row stays unconfirmed forever and holds the post | e2e: unconfirmed + disconnect, assert a terminal state **Fixed: Wait before looking for a post whose answer was lost, and give unconfirmed copies an exit** |
| P1.6 | Med | A copy that only timed out between provider success and the D1 write becomes Ambiguous: the 90 s budget cuts the fiber after the provider answered. For LinkedIn and TikTok this means owner work for a post that succeeded. | `consume.ts:685-686`, `459`; `D/publication.ts:27-32` | slow token refresh + two 60 s calls | fake with delayed answers |
| P1.7 | Med | `betweenParts` is `scheduled AND part>0`, so a retry backoff or rate-limit wait of a later part reads as "between parts", and `shownState` shows "publishing" even when `held`. | `publications.ts:128`; `apps/web/src/format.ts` `shownState` | Thread part 2 rate-limited for 3 hours reads "2 of 3 parts sent · Part 3 next" with no hint of the limit | UI screenshot |
| P1.8 | Med | `give_up_at` is only set when `check_count=0` at park (`consume.ts:175`). Correct today because `publish()` resets `check_count`, but a row with NULL `give_up_at` never gives up (`:487`). Nothing enforces non-NULL while `processing`. | `consume.ts:172-176`, `487` | any future park path that skips the reset polls forever | DB CHECK, or e2e that asserts every `processing` row has all three columns |
| P1.9 | Low | The sweep statement filters `state IN ('claimed','publishing') AND state = 'claimed'`: a half-edited predicate. | `due.ts:117`, `123` | none; confuses the next reader | |
| P1.10 | Low | The deadline rule (what time wakes the alarm) is written four times: `nextDeadlineStatement`, `deadlineOf`, `rearm`, and the sweep statements. The comment says "change the three together". `catchUp` also reads `results[5]` by position. | `due.ts:105`, `157-178`, `209`; `cron.ts:41-67` | add a sweep statement and the index shifts | |
| P1.11 | Low | Disconnect fails `processing(media)` rows without closing the attempt (`finished_at` stays NULL) and without an announce. | `channels.ts:316-320` | attempt row shows as open forever | |
| P1.12 | Low | `landed` clears `gate_since` only in the delayed branch. An immediate part after a gated one keeps a stale `gate_since`, so on X (`countsMany`) the row is picked as a "watched" post and billed for a read. `gate_likes/replies/look_at` are never reset. | `consume.ts:217-226`, `326-331` | thread: part 2 gated, part 3 immediate with a retry backoff | e2e with X fake counting reads |
| P1.13 | Med | Resolving an unconfirmed copy with a URL, retry or cancel wrote `state` directly instead of using the transition table. URL resolution also lacked `published_at`, so Analytics missed that copy. | `http.ts` `resolve`; `PublicationEvents`, `move` | Resolve an ambiguous publication as published, then inspect Analytics totals. | **Fixed: fix(worker): close the state gaps found since the Nov 15 maps** |
| P1.14 | Low | A manual metrics refresh whose network answer no longer includes the post kept its old metrics, while a scheduled read deleted them. | `refreshMetrics`, `readDueMetrics` | Refresh an absent post after an earlier successful read. | **Fixed: fix(worker): close the state gaps found since the Nov 15 maps** |
| P1.15 | Low | A copy whose metrics read ended because the network no longer returned it loses both its stored metrics and future reads. The network no longer returns the post, for example because it was deleted or made private. | `readDueMetrics`, `refreshMetrics` | The network omits a post from a successful numbers response. | **By design**: keep no numbers for a post that is no longer available, and stop spending reads on it. |

### 1.6 Proposal

Closed type in `D/publication.ts`:

```ts
type Publication =
  | { state: "scheduled"; wait: "due" | "retry" | "rate_limit" | "part_delay" | "part_gate"; ... }
  | { state: "claimed"; token: string; leaseUntil: number }
  | { state: "publishing"; attemptId: string; leaseUntil: number }
  | { state: "processing"; attemptId: string; phase: "media" | "post"; nextCheckAt: number; giveUpAt: number; checkCount: number }
  | { state: "unconfirmed"; attemptId: string; needsOwner: boolean }
  | { state: "published"; ... } | { state: "failed"; code: ... } | { state: "cancelled"; reason: ... }
```

One module `W/publisher/transitions.ts` with one exhaustive table `(from, event) -> to` that builds the SQL for each: every UPDATE carries `WHERE state IN (...) AND attempt_id = ?`. Store `attempt_id` on the publication (set at `claimed -> publishing`, kept through `processing`), so a stale writer loses. Add a `wait` column (`due|retry|rate_limit|part_delay|part_gate`) and a `cancel_reason` column so the UI never infers them. Rebuild the table once (as `M/0003` did) to add CHECKs:

- `(state='claimed') = (claim_token IS NOT NULL)`
- `(state IN ('claimed','publishing')) = (lease_until IS NOT NULL)`
- `state='processing'` implies `processing_phase`, `next_check_at`, `give_up_at` NOT NULL
- `deletion='pending'` implies `deletion_requested_at NOT NULL`
- `deletion IS NOT NULL` implies `state IN ('published','failed','cancelled','scheduled')`

Replace the three `HELD` predicates with one function exported from `D`. Delete the `AND state = 'claimed'` leftovers.

---

## 2. Thread parts and gates

### 2.1 State

A thread copy is one `publication` row. "Which part is next" is not stored: it is `COUNT(*) FROM publication_part` (`publications.ts:100`, `PublicationRow.part`). `publication_part (publication_id, idx, external_id, external_url, created_at)` has PK `(publication_id, idx)` (`M/0028:6-13`). The plan is `snapshot_json` (`Snapshot.thread`, `publications.ts:80-89`), written in `planPublications` and rewritten only by a save before the first attempt (`updateInPlace`). Wait kind for the next part: `due_at` (delay), `gate_since/gate_checks/gate_likes/gate_replies/gate_look_at` (gate, `M/0034`). `parts_note` records an early end.

Writers of `publication_part`: insert in `landed` (`consume.ts:203-205`), move on retry (`posts.ts:744`), delete (`post-deletion.ts:69`, `accounts.ts:52`).

### 2.2 States

Per copy: `part k of n` with the next part in one of:

| Sub-state | Represented by |
|---|---|
| ready now | `claimed` right after `landed` (`consume.ts:223`) |
| waiting delay | `scheduled`, `due_at=now+delay`, `gate_since NULL` |
| waiting gate | `scheduled`, `gate_since NOT NULL`, `gate_checks` |
| sending | `publishing` / `processing` |
| retrying | `scheduled`, `attempt_count>0` (reads same as delay) |
| done | `published` |
| ended early | `published`, `parts_note` set (gate expired, comment refused) |
| stopped | `failed` / `cancelled` with parts present |

### 2.3 Transitions

| From | Event | To | Guard | Writer |
|---|---|---|---|---|
| part k sent | `landed`, k<n, delay or gate | `scheduled` (`attempt_count=0`, gate reset) | state=from | `consume.ts:216-220` |
| part k sent | `landed`, k<n, immediate | `claimed` new token + Q | state=from | `consume.ts:222-226`, `238-240` |
| part k sent | `landed`, k=n | `published`, `external_id` from part 0 | state=from | `consume.ts:228-234` |
| gated part, claimed | counts reached | continue to publish | | `consume.ts:360` |
| | counts not reached | `scheduled`, `due_at+=gateGapMs(checks)` | token, claimed | `consume.ts:371-376` |
| | reconnect needed, no counts API, `Rejected/Unauthorized` read, 7 days | `published` (ended) | | `consume.ts:313-315`, `357-366` |
| comment refused (Instagram) | Rejected on part>0 | `published` + note | | `consume.ts:260-262` |
| other network, part>0 | Rejected | `failed` with parts | | `consume.ts:263` |
| edit or re-schedule | `sentBefore` | with parts to resume: new `scheduled` row, `publication_part` moved; nothing out and never tried: same row | | `posts.ts` `sentBefore`, `planPublications` |
| delete request | thread between parts | `cancelled` | | `publications.ts:330-334` |

### 2.4 Concurrency

- The part insert is `ON CONFLICT DO NOTHING` guarded by `EXISTS (state=from)` and runs in the same batch as the state change (`consume.ts:236`). One atomic step. Good.
- `row.part` is read before the provider call and used in `landed` (`consume.ts:196`). A concurrent retry that moves parts (`posts.ts:744`) cannot run while the row is in flight (edits refuse in-flight), but it can run while the row is `scheduled` (between parts), which is the intended case.
- Edit between parts vs claim: the claim rotates `mutation_token`, so a plan made from an older read is undone whole (`commitSave`). The part move runs in the same batch, after the new row's insert.
- Two thread parts that wait on the same X account share one counts read (`consume.ts:318`, `326-331`). The cache is written blind (`:348`).

### 2.5 Problems

| ID | Sev | Problem | Evidence | Scenario | E2E |
|---|---|---|---|---|---|
| P2.1 | Med | Instagram reconcile of a comment matches by exact text among the root's comments and returns `Found` for a single match. If an earlier part of the same thread has the same text (a "👍" reply twice), a lost answer on part 3 "finds" part 2's comment. The wrong `external_id` is recorded at idx 2, the real comment never posts, and the thread reads sent. | `P/instagram.ts:316-328`; `consume.ts:560-569`, `572` | 3-part IG thread, parts 2 and 3 both "Thanks!", part 3 times out | e2e fake: timeout on third comment; assert 3 distinct comment ids |
| P2.2 | Med | X reconcile reads recent posts from `MIN(started_at)` over all of the publication's attempts, which is part 1's. After a delay or gate of hours or days, the window holds many posts, `max_results` is 10, `next_token` is set, and the answer is `Unknown` (owner work), for a part whose own attempt started minutes ago. The adapter's own comment says "posts before it cannot be any attempt's". | `consume.ts:567`; `P/x.ts:461-475` | X thread, part 2 after 24 h, ambiguous reply | e2e with test clock step; assert reconcile uses the part's start |
| P2.3 | Med | Requesting deletion of a between-parts thread cancels the thread before checking whether the network can delete it. For Instagram (in `CANNOT_DELETE`) the request is then answered "skipped" but the thread is already cancelled and its later comments will never post. | `publications.ts:330-334` vs `:299`; `D/networks.ts:18`, `40` | `POST /v1/publications/delete` on an Instagram thread between parts | e2e **Fixed: Leave a thread alone when its network cannot delete** |
| P2.4 | Med | A retry (`sentBefore`) accepts a failed copy whose `deletion` is `pending` or `failed` and moves its parts to the new copy while a delete message may be deleting those posts. | `posts.ts:671` (`deletion <> 'deleted'`) | delete requested on a failed thread, owner re-schedules before the delete message runs; new part replies to a deleted post | e2e **Fixed: Never resume a copy whose deletion was asked for** |
| P2.5 | Low | The retry keeps parts only up to the first changed part. The old copy keeps the later parts live and orphaned from the new one: they stay tracked by a `failed` row. | `posts.ts:681-684` | edit part 2 of a failed 4-part thread | |
| P2.6 | Low | Approval turned on, or the post edited back to `waiting`, while a thread is between parts holds the next part (`HELD_SQL`). No code path warns that half the thread is public. | `due.ts:44`, `90`; `review.ts:158` | | |
| P2.7 | Low | Same stale gate data as P1.12. | `consume.ts:217-226` | | |

### 2.6 Proposal

Store `parts_sent` (or derive it in one function `nextPart(row)`), and put the wait kind in the `wait` column from section 1. Move the gate reads to a `gate` function that returns a closed result `Reached | Look(at) | Stop(reason)` (it already almost does, `consume.ts:301-379`). Reset `gate_*` in one shared `nextPartFields` helper used by both branches of `landed`. Reconcile for a part passes `partStartedAt` (MIN over attempts of this part, add `publish_attempt.part idx`). Let `requestDeletions` cancel only after the DELETABLE check has accepted the id.

---

## 3. Attempt and idempotency key

`publish_attempt (id, publication_id, idempotency_key UNIQUE, provider_ref, started_at, finished_at, outcome CHECK(published|rejected|retryable|ambiguous|reconciled), http_status, provider_code, detail)` (`M/0003:47-58`).

Writers: insert at `consume.ts:400-404` (with the state change); `provider_ref` at `consume.ts:179` (park), `:449` (`saveProviderRef`); close at `consume.ts:133-137` (`finishAttempt`).

Open attempt = `finished_at IS NULL`. Nothing records which publication state it belongs to. `latestAttempt` is `ORDER BY started_at DESC LIMIT 1` (`consume.ts:42-43`), one per attempt, not per part.

Idempotency key: generated per attempt (`consume.ts:392`) and used only by Mastodon (`P/mastodon.ts:236`) and the fake adapter. Every other adapter ignores it.

Transitions: open -> closed(published | rejected | retryable | ambiguous | reconciled). Closed in the same batch as the state change, except:

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| P3.1 | Med | The attempt is closed by id with no `finished_at IS NULL` guard, and `park` writes `provider_ref` blind. A late writer rewrites a finished attempt (see P1.2). | `consume.ts:135`, `179`, `449` **Fixed: Fence every publication write on its attempt and check the table's shape** |
| P3.2 | Med | `reconcile` returns when there is no attempt row (`if (!attempt) return`, `consume.ts:557`), leaving `unconfirmed` with no note and no message. An attempt row is always inserted with the state change, so it needs data loss to hit; the early return is dead code or a silent stall. | `consume.ts:543`, `557` |
| P3.3 | Low | The "outcome" for a processing stop and a disconnect differ (`finishAttempt` vs nothing, `channels.ts:316`). | |

Proposal: add `attempt_id` to `publication`, close attempts only `WHERE finished_at IS NULL`, give `publish_attempt` a `part` column.

---

## 4. Provider wait (Step protocol)

### 4.1 The protocol

`publish(input) -> Step | PublishError`; `Step = Done{published} | Wait{ref, phase, checkAfterMs, giveUpAt}` (`P/adapter.ts:143-153`). `resume(input)` returns the same. Errors: `Rejected`, `RateLimited`, `Unauthorized`, `Ambiguous` (`:185-196`). `reconcile` returns `Found | Absent | Unknown` (`:198-204`).

Mapping in `record` (`consume.ts:243-274`): Done -> `landed`; Wait -> `park`; Rejected -> `failed` (or thread end for IG comments); Unauthorized -> `failed` + channel `needs_reconnect`; RateLimited -> `scheduled` or `failed`; Ambiguous -> `unconfirmed` + immediate reconcile.

State of a wait: `processing_phase`, `next_check_at`, `check_count` (fences duplicates), `give_up_at` (set by the attempt's first Wait only, `consume.ts:175`), plus the ref in `publish_attempt.provider_ref`. Phase semantics: `media` nothing is public, so giving up is a clean `failed`; `post` the provider committed, giving up is `unconfirmed` (`consume.ts:477-483`).

Check scheduling: a delayed queue message, capped at 900 s (`messages.ts:23-25`, `consume.ts:184`); the sweep resends a check 60 s overdue (`due.ts:131-135`); TikTok's webhook sends one early (`W/tiktok-webhook.ts:70-76`). All three carry `checkCount` and are fenced by `check_count` (`consume.ts:472`, `490`).

### 4.2 Per-adapter flows

Phase is what the adapter passes in `Wait`; "give up" is its `giveUpAt`.

| Adapter | Stages (ref) | Phase | Give up | Reconcile | Notes |
|---|---|---|---|---|---|
| Bluesky | image: upload blobs, save `rkey`, `createRecord`. Video: save `{rkey}`, upload to video service, Wait `{rkey, jobId}`, resume reads job, then `createRecord` (`P/bluesky.ts:366-409`) | media | 15 min | `getRecord(rkey)`: ok Found, RecordNotFound Absent, else Unknown (`:411-429`) | retry makes a new `rkey` (`:370`) |
| Mastodon | upload media, save `{mediaIds,kind}`, post with Idempotency-Key; wait for media 200 vs 206 (`P/mastodon.ts:246-285`) | media | 10 min images, 30 min video | within 55 min **replays** the post with the same key (so reconcile can publish), after that text match (`:302-321`) | `Unknown` on a deterministic 4xx replay |
| Instagram | single image: container, `saveProviderRef`, check then `media_publish`; video: container, Wait; carousel: child containers (`ItemsRef`), Wait for videos, then carousel container (new `Ref`), Wait, then publish; comment: `POST /comments` (`P/instagram.ts:128-309`) | media (also for the publish call) | 10 min image, 30 min video | container `PUBLISHED`? then find by caption; carousel with `items` ref is Absent; comments by exact text (`:311-357`) | `media_publish` runs inside a `media` phase |
| Threads | container, `saveProviderRef`, check then `threads_publish` (`P/threads.ts:109-196`) | media | 10 / 30 min | same as IG (`:203-229`) | publish for any status not IN_PROGRESS/ERROR/EXPIRED/PUBLISHED (`:126`) |
| TikTok | video and photo: save `{publishId:""}`, `video/init` or `content/init` with `PULL_FROM_URL` links, save id, then `post` phase wait for status (`P/tiktok.ts`) | post (TikTok may post once init is accepted) | 55 min from before init | status by `publishId`; empty id is `Unknown` | webhook hastens check |
| X | text/image: upload, save ref, `POST /2/tweets`; lost answer -> Wait `stage:'sent'` -> resume fails Ambiguous -> reconcile. Video: initialize, segments (one message each), finalize, status, post (`P/x.ts:266-369`, `404-451`) | media then post (`sent`) | 60 min video, 10 min sent | recent timeline by media key or text from `firstStartedAt` (`:453-481`) | 429 on append is a Wait, not RateLimited (`:308`) |
| LinkedIn | image: upload each, Wait `settleMs`, `create`; video: init, parts one per message, finalize, status, `create` (`P/linkedin.ts:221-319`, `353-382`) | media for all | 10 min image, 60 min video | no read API: Absent only before `processing`, else `Unknown` always (`:402-412`) | no idempotency |
| YouTube Shorts | `videos.insert` resumable: start the session (metadata and `Location`), save `{session, offset}` before any byte moves, then 256 KiB chunks one per message (308 and `Range` say how far it got); a lost non-final answer sets `sync` and asks the session with `bytes */TOTAL`; 200/201 is `Done` (`P/youtube.ts`) | media | 30 min from the session | the channel's uploads playlist (`playlistItems`, 50 newest): title and `publishedAt` no earlier than the copy's start; found is `Found`, not listed is `Absent` (the publisher's settle wait guards a commit that lands late), a failed read is `Unknown` | a lost final answer or 5xx on it is Ambiguous, never a second upload; `quotaExceeded` and its siblings are `RateLimited` due after midnight Pacific; a revoked grant is `Unauthorized` |
| Discord | one `POST /channels/{id}/messages` (JSON, or multipart with the files); the nonce is saved with `saveProviderRef` before the call and sent with `enforce_nonce`; later parts reply with `message_reference` (`P/discord.ts`) | post | none | `GET /channels/{id}/messages?limit=100`: the nonce, or the app's own message with the same text no earlier than a minute before the start (and the same parent for a reply); found is `Found`, not listed is `Absent`, a failed read is `Unknown` | a lost answer or 5xx is Ambiguous, never a second send; a 429 is `RateLimited` for `retry_after`; 401, `50001` and `10003` are `Unauthorized` (the bot lost the channel) |
| Telegram | one request, no stages: `sendMessage`, `sendPhoto`, `sendMediaGroup` (2 to 10 photos) or `sendVideo`; `{chatId}` saved before it (`P/telegram.ts`) | none | none | no read API. No saved ref is `Absent`. Otherwise the messages Telegram's webhook delivered for the chat since the attempt began (`telegram_post`, matched by a hash of the text or caption): a match is `Found` (an album's ids are grouped by `media_group_id`), no match is `Unknown`, never `Absent` | a lost answer or 5xx is Ambiguous and is never sent again; 429 is `RateLimited` with `retry_after`; a removed bot (403, chat not found, a chat that moved) is `Unauthorized`; with nothing seen the copy waits as unconfirmed until it expires after 48 hours as `failed unconfirmed_expired`; deleting is only possible for 48 hours after sending (`docs/networks/telegram.md`) |
| Pinterest | image or carousel: save `{boardId, sectionId, giveUpAt}` before anything is sent, `POST /v5/pins` with `image_url` or `multiple_image_urls`; video: save the ref, `POST /v5/media`, upload to the returned address, save `mediaId`, Wait polling `GET /v5/media/{id}`, then `POST /v5/pins` with `video_id` (`P/pinterest.ts`) | media | 30 min from the first attempt | the board's (or section's) Pins: same title or description and `created_at` no earlier than a minute before the first attempt; found is `Found`, not listed is `Absent`, a failed read or 403 is `Unknown` | no idempotency key: a lost answer or 5xx on the create is Ambiguous, never resent; 429 is `RateLimited` until `Retry-After` or `x-ratelimit-reset`; 401 is `Unauthorized`; 404 on create is a content refusal `board_not_found`; a failed media job is `video_failed` |
| Slack | images: `files.getUploadURLExternal`, POST the bytes, one `files.completeUploadExternal`; then `saveProviderRef` before `chat.postMessage` (the ref marks the message as attempted) with the idempotency key as the first block's `block_id`, and `thread_ts` for a later part (`P/slack.ts`) | none (one request chain) | none | `conversations.history` (`conversations.replies` for a thread part) from the attempt's start with `limit` 15: a message whose first block's `block_id` is the key is `Found`; none is `Absent` (the settle wait guards a late commit); no ref is `Absent`; a failed read, or no `*:history` permission, is `Unknown` | Slack answers `ok: false` with HTTP 200, so `exchange` reads the body; a 5xx or a cut-off body is Ambiguous, never a second post; `ratelimited` or 429 is `RateLimited` due at `Retry-After`; `invalid_auth`, `token_revoked`, `account_inactive` are `Unauthorized`; content refusals are `Rejected` 400 and channel refusals `Rejected` 403, each with the fix |

### 4.3 Problems

| ID | Sev | Problem | Evidence | Scenario | E2E |
|---|---|---|---|---|---|
| P4.1 | Med | `Wait.checkAfterMs` over 900 s is silently shortened to 900 s by the queue cap. `check()` does not compare `next_check_at` with `now`, so an early check runs (and costs a provider call). X video can ask for more (`check_after_secs`), as can a 429 on append. | `messages.ts:23-25`; `consume.ts:184`, `472-494`; `P/x.ts:308`, `323` | | e2e with a fake asking for 2 h |
| P4.2 | Med | A rate limit seen on a read inside a Wait phase (Meta status GET, X append 429, TikTok status 429) is either swallowed into another Wait or mapped to `RateLimited`. The second drops the whole attempt back to `scheduled` and creates fresh containers (`consume.ts:270`). The first never counts toward the 48 h patience. Two paths for one condition. | `P/instagram.ts:148-151`; `P/x.ts:308`; `consume.ts:270` | | |
| P4.3 | Low | `check()` dies if the adapter has no `resume` or the ref is missing, after `taken` has moved the row to `publishing`. The row then waits out `LEASE_MS` (5 min) and becomes `unconfirmed`. Not reachable with today's adapters. | `consume.ts:509` | | |
| P4.4 | Low | Every adapter keeps its own ref JSON shape (`Ref`, `ItemsRef`, `MediaRef`, `VideoRef`, plain `rkey`) and parses it with `as`. Two refs at different times of one attempt (IG carousel: `ItemsRef` then `Ref`) share one column. | `P/instagram.ts:77-85`, `198-200`; `P/bluesky.ts:300-303`, `379` | | |

### 4.4 Proposal

Put the stage in each adapter as a discriminated union validated with a Schema where it is read (they already use Schema for provider answers). In `park`, take `min(checkAfterMs, cap)` and store the true `next_check_at`; in `check()` return when `now < next_check_at` (re-queue). Make a rate limit in a Wait phase a `Step.Wait` with its `retryAt` everywhere, or a `RateLimited` everywhere.

---

## 5. Reconcile

### 5.1 Machine

Entry: `toUnconfirmed` from `publishing` (Ambiguous, `consume.ts:271`; lease sweep, `due.ts:121`; refresh failure in `post` phase, `:504`) or `processing` (`:481`). Exit: `Found -> landed(from='unconfirmed')`, `Absent -> retryOrFail`, `Unknown -> stay`, owner `resolve` (`http.ts:433-461`).

Triggers: the same message right after Ambiguous (`consume.ts:459`, `530`); the sweep message for a lease-expired `publishing` (`due.ts:202`); daily maintenance for up to 100 `unconfirmed` rows on active channels ordered by `updated_at` (`cron.ts:111-120`). No alarm deadline exists for `unconfirmed` (`due.ts:169-178`).

### 5.2 Problems

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| P5.1 | **High** (see P1.1) | Immediate reconcile after an ambiguous write | `consume.ts:459`, `530` **Fixed: Wait before looking for a post whose answer was lost, and give unconfirmed copies an exit** |
| P5.2 | Med | After `Unknown`, the next look is the next daily cron (up to 24 h), 100 rows a day for all workspaces. The wait is invisible to the UI beyond "Needs review:" text. | `cron.ts:111-120`; `consume.ts:549` **Fixed: Wait before looking for a post whose answer was lost, and give unconfirmed copies an exit** |
| P5.3 | Med | Mastodon reconcile publishes (replays the POST) inside a function named reconcile, and returns `Unknown` when the replay is rejected (a deterministic failure the post path would call `failed`). | `P/mastodon.ts:302-306` |
| P5.4 | Med | `firstStartedAt` is per publication, not per part (P2.2); Instagram comments match by text (P2.1). | |
| P5.5 | Low | An owner "retry" on `unconfirmed` does not reset `attempt_count`, so with 5 earlier attempts one more failure ends in `attempts_exhausted`. It also leaves `processing_phase` and `give_up_at` stale. | `http.ts:446`; `consume.ts:111` |

### 5.3 Proposal

Add `reconcile_after` to `unconfirmed` (now + 30-60 s for providers that can lag, 0 for those that cannot) and make the sweep and alarm use it as the deadline. Split `Reconciled` into `Found | Absent(proof) | Unknown`, where `Absent` must carry the proof ("container never made", "record not found at time T, T > write + settle"). Keep "no proof -> Unknown" the default.

---

## 6. Scheduler: claim, lease, sweep, alarm, queue

### 6.1 State

- `publication.claim_token`, `lease_until` (`M/0003:18-19`), partial index `publication_lease`.
- `channel.lock_token/lock_until` (`M/0003:74-75`, rebuilt in `M/0011`, `M/0032`): the channel lease, 120 s (`D/publication.ts:35`). Acquire is `UPDATE ... WHERE lock_until IS NULL OR lock_until<now` (`W/publisher/lease.ts:24-27`), release `WHERE lock_token=?` (`:34`). Lost lease raises `ChannelBusy`.
- Workspace Durable Object alarm and "intents" (`W/events.ts:127-167`); `armBefore` before a commit (`:241`).
- Queue messages (`W/publisher/messages.ts:7-17`): `publish`, `check`, `reconcile`, `delete`, `webhook`, `refresh`, `health`. `maxRetries 5, retryDelay 30` (`infra/alchemy/alchemy.run.ts:146`), no dead-letter queue.

### 6.2 Transitions (lifecycles)

| Lifecycle | Steps | Evidence |
|---|---|---|
| Message | consume (channel lease) -> `done` ack / `busy` retry (10..50 s, 6th time `unclaim` + ack) / defect retry 30 s | `consume.ts:681-700` |
| Channel lease | free -> held (token) -> released; or expired by time | `lease.ts:18-35` |
| Alarm | armed (earliest) -> fires -> `catchUp` -> re-armed at next deadline or +1 min on failure | `events.ts:127-145` |
| Deadline | scheduled `due_at`; claimed/publishing `lease_until`; processing `next_check_at+60 s`; deletion pending `requested+10 min`; none for `unconfirmed`, held | `due.ts:157-178` |

Recovery matrix (what repairs a lost message):

| Lost | Repaired by | Delay |
|---|---|---|
| `publish` | lease sweep -> `scheduled` -> claim | 5 min |
| `publish` (next part, from `landed`) | same | 5 min |
| `check` | sweep re-sends | 60 s overdue |
| `reconcile` | cron only | up to 24 h |
| `delete` | sweep fails it | 10 min |
| alarm | daily cron `rearm` | up to 24 h |

### 6.3 Concurrency

- `claimStatement` is a single `UPDATE ... WHERE id IN (SELECT ... LIMIT 25)`, so claimers do not overlap.
- Same-channel messages serialize on the channel lease; `ChannelBusy` messages retry for about 2.5 min, then `publish` is un-claimed (`consume.ts:694-696`); other kinds are dropped.
- Duplicate `check`: one wins `check_count`.
- Alarm retry window: `armBefore` stores an intent for 2 minutes (`events.ts:150`).

### 6.4 Problems

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| P6.1 | Med | A dropped `reconcile` or a defect after 5 retries (no DLQ) waits for the daily cron. A `reconcile` that keeps dying (for example `replyToOf` raising `Effect.die` on a missing part record, `consume.ts:72`) is retried 5 times and then silently dropped every day. | `consume.ts:689-693`; `alchemy.run.ts:146` **Fixed: Wait before looking for a post whose answer was lost, and give unconfirmed copies an exit** |
| P6.2 | Med | The relation `MESSAGE_BUDGET_MS (90 s) < CHANNEL_LEASE_MS (120 s) < LEASE_MS (5 min)`, `MAX_BUSY_ATTEMPTS` vs `maxRetries`, `DELETION_GRACE_MS`, `CHECK_GRACE_MS` and the queue delay cap are constants in four files with comments as the only link. | `D/publication.ts:24-35`; `consume.ts:30`; `due.ts:23-29`; `messages.ts:23`; `alchemy.run.ts:146` |
| P6.3 | Low | `announce` and `notify` swallow every failure (2 s timeout). A retry's alarm then depends on the lease alarm armed at claim; if both fail, the row waits for the next cron `rearm`. | `events.ts:199-203`, `228` |
| P6.4 | Low | `claim()` marks rows claimed, then sends. If the send throws, the row waits 5 min. | `cron.ts:26-28` |
| P6.5 | Low | A `publish` that finds the channel busy 6 times goes back to `scheduled` with no `due_at` change and no attempt counted: repeated busy cycles never reach a terminal state. | `consume.ts:668-697` |

### 6.5 Proposal

One `D/publication.ts` block `Timing` with the derived relations asserted at module load (`MESSAGE_BUDGET_MS < CHANNEL_LEASE_MS < LEASE_MS`). Give `unconfirmed` a deadline (section 5). Add a dead-letter queue whose consumer marks the row for the owner.

---

## 7. Deletion from network

### 7.1 State

`publication.deletion` (`NULL|pending|deleted|failed`, CHECK at `M/0005:4`), `deletion_requested_at` (`:5`, index `:6`), `error_code/error_message` (shared with the publishing failure). `post.remove_when_deleted` is `NULL` or `1` (`M/0036`, no CHECK).

Writers of `deletion`: `requestDeletions` (`publications.ts:337`), `markDeleted` (`publications.ts:370`), `deletePosts` undeletable marking (`post-deletion.ts:193`), consumer `finish` (`consume.ts:601-605`), sweep `deletion_stalled` (`due.ts:127`).

### 7.2 Transitions

| From | Event | To | Guard | Writer | Side effects |
|---|---|---|---|---|---|
| null / failed | request | pending | `DELETABLE` (`publications.ts:299`) | `publications.ts:337` | Q delete, `armBefore` +10 min, clears the error fields |
| pending | all remote deletes ok | deleted | `deletion='pending'` | `consume.ts:603` | `removeWhenDeleted` |
| pending | provider error, channel inactive, refresh failed | failed | `pending` | `consume.ts:607`, `611`, `623` | `markChannel` on Unauthorized |
| pending | no message or 6 busy | failed (`deletion_stalled`) after 10 min | `requested<now-10min` | `due.ts:127` | |
| null / failed | owner marks by hand | deleted | state published, undeletable network | `publications.ts:370` | `removeWhenDeleted` |
| any | `deletePosts` on undeletable copies, `!thenRemove` | deleted | none beyond the read | `post-deletion.ts:193` | |
| pending | `externalIds` empty | (stays) -> failed by sweep | | `consume.ts:598` | |

### 7.3 Concurrency

Request vs consumer: CAS on `pending`. Sweep vs slow consumer: the sweep can fail a delete that then succeeds remotely; `finish` is guarded by `pending`, so the late success is dropped and the row says "failed" for a post that is gone (retry is harmless, deleting is idempotent). Request vs retry-reschedule: P2.4. `removeWhenDeleted` is called from three places (`consume.ts:627`, `http.ts:469`, `post-deletion.ts:218`) but not when an in-flight copy fails without parts.

### 7.4 Problems

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| P7.1 | Med | Cancel-before-check (P2.3). | `publications.ts:330-334` **Fixed: Leave a thread alone when its network cannot delete** |
| P7.2 | Med | `error_code/error_message` are shared between the publishing failure and the deletion failure. Requesting a deletion on a `failed` thread copy clears the reason it failed (`publications.ts:337`); `finish(null)` clears it on success (`consume.ts:603`). | |
| P7.3 | Med | The UI offers delete only for `published` with an `externalId` or `betweenParts` (`DeletePost.tsx` `isLive`) while the server allows `failed` and `cancelled` with sent parts (`publications.ts` `requestDeletions`). A failed thread with live parts cannot be deleted from the UI. | `apps/web/src/components/DeletePost.tsx`; `apps/worker/src/publications.ts` |
| P7.4 | Low | `deletePosts` writes `deletion='deleted'` for undeletable copies by id with no state guard, before the cancel batch; a claim in between lands on a row already marked deleted. | `post-deletion.ts:191-213` |
| P7.5 | Low | `remove_when_deleted` is overwritten with NULL by a later `kept` call that has `thenRemove=false` (`?3 = thenRemove ? 1 : null`). | `post-deletion.ts:206` |
| P7.6 | Low | A post marked `remove_when_deleted` whose last blocker is an in-flight copy that then fails without parts is never removed (no one calls `removeWhenDeleted` on that transition). | `post-deletion.ts:80-84` |

### 7.5 Proposal

Add `deletion_error_code/deletion_error_message` columns (or a `publication_deletion` table). One function `deletableBy(pub, network)` in `D` used by SQL builder, `DeletePost.tsx` and the cancel step.

---

## 8. Approval hold

### 8.1 State

`post.needs_approval INTEGER 0|1` and `post.review_state IN (none, waiting, approved, changes_requested)` (`M/0022:4-5`). Held is derived: `scheduled AND needs_approval=1 AND review_state!='approved'`, written three times: `due.ts:44`, `publications.ts:136`, `review.ts:128` (UI panel, `ReviewPanel.tsx:128`).

Writers: `createReviewLink` (`review.ts:108-109`), `setNeedsApproval` (`:158`, blind), `decide` (`:341-349`, fenced on revision and not-already), `updatePost` resets approved/changes_requested to `waiting` (`posts.ts:847`), series copies (`series.ts:48-49`).

### 8.2 States and transitions

`review_state` x `needs_approval` gives 8 cells; the gate is a function of the pair. Transitions: link created (none -> waiting); decision (waiting/changes_requested/approved -> approved/changes_requested, on the revision read); edit (approved/changes_requested -> waiting, rev+1); toggle gate. Lifting the hold (approve or gate off) calls `release` (`review.ts:79-86`): claims due copies, arms the rest.

### 8.3 Problems

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| P8.1 | Med | Held is checked only at claim time. A copy already `claimed` or mid-thread is not held: turning the gate on mid-thread freezes later parts (if scheduled) but not an immediate next part (`claimed` written by `landed`), so the hold applies to some parts and not others. | `due.ts:90`; `consume.ts:222-226` |
| P8.2 | Low | A held copy has no deadline and no expiry: a post never approved stays `scheduled` forever; approved a week late it publishes at once (`release` claims `due_at<=now`). | `due.ts:169-178`; `review.ts:79-85` |
| P8.3 | Low | `review_state` can be `waiting` with `needs_approval=0` and `approved` with no link, so "needs review" is not a closed state. | `review.ts:108`, `posts.ts:847` |

### 8.4 Proposal

One `ApprovalHold = "none" | "open" | "approved" | "changes"` derived function `isHeld(post)` in `D`, used by the SQL (`HELD_SQL` built from the same constants), the API field and the UI.

---

## 9. Post mutation fence

State: `post.revision`, `mutation_key` (replay id for the same intent, `posts.ts:311-332`), `mutation_token` (rotated by every save, schedule, cancel, claim, `deletePosts`, an account's disconnect and the end of a series, the last two for each post that loses a waiting copy; `posts.ts:778`, `846`, `878`; `M/0017:4-9`; `post-deletion.ts:206`). The post's own update asks for the revision and token the save read and for accounts still connected (`allConnected`), and writes the save's new token.

A save commits through `commitSave` (`posts.ts`): the post's update, then a statement that fails unless the post now holds the save's token, then everything else. D1 runs a batch as one transaction and undoes all of it when a statement fails (developers.cloudflare.com/d1/worker-api/d1-database, `batch()`), so a save that lost writes nothing, and the statements after the check do not ask for the token again. `commitSave` knows its own failure by the text the statement puts in the error, and the caller answers 409 or the replay. Any other error stays an error: if D1 ever worded this one without that text, a lost save would answer 500 and still write nothing. A new statement of a save goes in `rest`, after the check; one sent in a batch of its own has no fence. Until 2026-12-31 every statement asked for the token itself.

The token is the only fence on a copy a save changes in place, so every write that takes an untried `scheduled` copy away must change it in the same batch. These write `publication` or `publication_part` without changing it, and cannot touch such a copy:

- `requestDeletions` cancels only `scheduled` copies with sent parts, and `markDeleted`, `deletePosts` and the end of a deletion mark only copies that are live on their network or being deleted.
- The publisher's moves after a claim, the sweeps' `release`, `unconfirm` and `expire`, and the owner's answers for an `unconfirmed` copy start from states a save does not update. The claim before them changed the token, and an attempt leaves `attempt_id`, so a copy that comes back to `scheduled` after a send counts as tried.
- Metrics and gate reads write columns no save reads.
- Removing a post, or its owner's account, deletes the post itself, so the save finds no row to win.

This is the only machine here with a deliberate CAS design. Gaps:

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| P9.1 | Low | `updatePost` returns success when `saved.mutation_key === key` even if the UPDATE affected 0 rows (same content resubmitted after an in-flight claim). Safe replay, but the caller cannot tell "applied" from "already there". | `posts.ts:862-864` |
| P9.2 | Med | Move to drafts or cancel answered 200 and the web said "Moved to drafts" when the publisher had already claimed the copy. | `cancelPost`; **Fixed: fix(worker): close the state gaps found since the Nov 15 maps** (returns 409 when the copy is going out and nothing was cancelled). |

---

## 10. Rate-limit waits

`rate_limit_attempts` (count of waits, not spent from `MAX_ATTEMPTS`) and `rate_limit_wait_ms` (sum of waits asked) (`M/0037`). Written in `retryOrFail` only (`consume.ts:105-130`). Terminal: `waited > 48 h` -> `failed rate_limit_exhausted`. A wait whose `retryAt` is null uses backoff (`backoffMs`, `D/publication.ts:46`).

Reset: new copy, and `landed` for each part (`consume.ts:217`, `223`).

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| P10.1 | Low | `rate_limit_wait_ms` adds the wait requested, not the wait served (a copy retried earlier by the owner or released by P6.5 still counts the full wait). | `consume.ts:108` |
| P10.2 | Low | Meta quota "used its 24 h of posts" returns `retryAt = now + 1 h`, repeated until 48 h: 48 wasted quota reads and attempts-per-hour churn, with no knowledge of the real reset. | `P/instagram.ts:253-255`; `P/threads.ts:164-166`; `P/meta.ts:59` |

---

## 11. Webhook-out from publication state

Events are derived from D1 after the fact: `announce` -> `emitPublications` for rows in `published|failed|unconfirmed` updated in the last hour (`webhook-events.ts:80-90`). Dedupe: `published:${id}`, `${state}:${id}:${attempt_count}` (`:99`).

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| P11.1 | Med | `attempt_count` resets for each thread part (`consume.ts:217`, `223`), so the second `unconfirmed` or `failed` ending of one thread copy repeats the key `unconfirmed:<id>:1`; `INSERT OR IGNORE` drops it. The owner's endpoint never hears about part 3. | `webhook-events.ts:99`, `67` **Fixed: Tell the webhook about every ending of a thread** |
| P11.2 | Low | A sweep that makes `unconfirmed` (alarm path) calls `notify`, not `announce`, so the event is emitted only when a later message announces the row. | `events.ts:135` vs `:206-217` |

---

## 12. Video upload staging and key rotation

`storeVideo` (`W/video-upload.ts:89-172`): stage `originals/<ws>/<ulid>` in R2, probe, optionally copy through a sanitizer to a second key and delete the first, insert the asset row. Failure cleanup is `onError` (`:168`, `:171`); a killed isolate leaves an orphan that the weekly sweep removes (`cron.ts:77-87`). Not a publishing state machine. `rotation.ts:36-72` is stateless (the key id is in the ciphertext) and CAS on `credentials_ct` (`:55`). One finding:

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| P12.1 | Low | `stripStoredVideo` swallows the pipe error (`.catch(() => {})`) and then deletes the source, so a failed strip can store a truncated copy as the asset. `FixedLengthStream` throws on a short body, so `put` should fail first; unverified. | `video-upload.ts:75-77` (suspected) |

---

## Hidden links and special cases (untangle)

Places that must change together with nothing saying so:

1. Deadline rule: `due.ts:157-178` x `cron.ts:41-67` x sweeps `due.ts:109-138` x `events.ts:127-145`.
2. "Held": `due.ts:44`, `publications.ts:136`, `review.ts:128`, `ReviewBadge.tsx:38`.
3. "Deletable": `publications.ts:296-299`, `post-deletion.ts:18`, `DeletePost.tsx:13`, `requestDeletions` cancel step.
4. Time constants: `D/publication.ts:24-42`, `consume.ts:19`, `22`, `30`, `due.ts:23-36`, `messages.ts:23`, `alchemy.run.ts:146`, each adapter's `GIVE_UP_MS` and `CHECK_MS`.
5. Sweep results by index: `due.ts:200`, `209`.
6. Queue message kinds: `messages.ts:7-17`, the `consume` switch (`consume.ts:650-664`), the sweep (`due.ts:201-206`), maintenance (`cron.ts:116-120`), `tiktok-webhook.ts:74`.
7. `part` meaning "next index" is derived by `COUNT(*)` (`publications.ts:100`) and as `partOf(row)` in `consume.ts:48-52`, `204-210`.
8. Instagram `PUBLISHED` -> `Ambiguous` and Threads (`P/instagram.ts:167-169`, `P/threads.ts:123-125`) relies on reconcile's text match to recover the id.

Special cases that exist because the machine is implicit:

- `if (inbox)` and `ref.inbox` for TikTok drafts: "published" that is not public (`consume.ts:232`, `P/tiktok.ts:331`); the UI has `sentAsDraft` (`format.ts`), which also covers a private YouTube upload.
- Instagram comment `endThread` path in `record` (`consume.ts:260-262`): a part failure that keeps the copy `published`.
- `labeled(row, ...)` prefixes ("Part 2 of 3: ...") on every message (`consume.ts:55-59`).
- `waitForOwner` touches `updated_at` "so this row does not hold a maintenance slot forever" (`consume.ts:546-549`): the state machine's missing "unknown, next look at T" is encoded as a timestamp bump.
- `retryOrFail`'s two terminal predicates (`rateLimited ? ... : ...`, `consume.ts:111`).
- Swallowed errors that leave state half-written: `announce` and `notify` (`events.ts:199-228`), `emit` for webhooks (`webhook-events.ts:77`), `removeWhenDeleted` failure returns `[]` (`post-deletion.ts:93`), `permalink` falls back to the profile URL (`P/instagram.ts:117-121`), `settle`'s outer catch (`consume.ts:700`), `mediaReady` turns Ambiguous into "not ready" (`P/mastodon.ts:227`).

---

## Top problems (by severity)

1. **High.** P1.1/P5.1: reconcile runs in the same message right after an ambiguous write, and "Absent" starts a new attempt. IG, Threads, Bluesky can publish twice (Bluesky also draws a new `rkey`). `consume.ts:459`, `530`; `P/bluesky.ts:370`, `426`.
2. **Med.** P1.2/P3.1: after `claimed`, writes fence on `state` only, with no attempt id. Safety is three time constants in four files (P6.2). `consume.ts:112-159`, `194-236`.
3. **Med.** P1.4: the "this message owns the attempt" test passes for a duplicate delivery. `consume.ts:394-407`.
4. **Med.** P1.3: `unconfirmed` for LinkedIn (always), TikTok (lost init answer) and any `Unknown` needs the owner and blocks edit and delete; there is no timeout or alternative terminal state.
5. **Med.** P1.5: disconnecting a channel leaves `unconfirmed` (and `processing(post)`, via `check`, the same way) rows with no way out except the owner. `channels.ts:308-321`.
6. **Med.** P2.1: Instagram comment reconcile returns the wrong comment when two parts have the same text. `P/instagram.ts:316-328`.
7. **Med.** P2.2: X reconcile window is the whole thread's first attempt; later parts always read `Unknown`. `consume.ts:567`.
8. **Med.** P2.3/P7.1: a delete request cancels a thread between parts before it checks the network can delete it (Instagram: skipped but cancelled). `publications.ts:330-334`.
9. **Med.** P2.4: retry can move parts of a copy whose deletion is pending. `posts.ts:671`.
10. **Med.** P7.2/P7.3: deletion and publishing failures share `error_*`; the UI offers delete for fewer copies than the server allows; `deletion=pending` is not displayed.
11. **Med.** P11.1: webhook dedupe key collides across thread parts because `attempt_count` resets per part. `webhook-events.ts:99`.
12. **Med.** P4.1/P4.2: `checkAfterMs` over 900 s is shortened silently; rate limits inside waits take two different paths.
13. **Med.** P5.2/P6.1: `reconcile` and dropped messages wait for the daily cron; no dead-letter queue.
14. **Med.** P8.1: the approval hold applies at claim only, so a thread is half held.
15. **Med.** P1.6, P1.7, P1.8, P5.3, P5.4: success turned ambiguous by the 90 s cut; `betweenParts` reads as "publishing" for retry backoff and rate-limit waits; `give_up_at` can be NULL while `processing`; Mastodon reconcile publishes.
16. **Low.** P1.9-P1.12, P2.5-P2.7, P3.2-P3.3, P4.3-P4.4, P6.3-P6.5, P7.4-P7.6, P8.2-P8.3, P9.1-P9.2, P10.1-P10.2, P11.2, P12.1: see the tables.

### Suggested order

1. Add `attempt_id` fence and CHECK constraints (P1.2, P1.4, P1.8, P3.1) in one rebuild migration.
2. One transition module with the table in 1.3 (replaces the 14 UPDATE builders in `consume.ts`/`due.ts`/`http.ts`).
3. `reconcile_after` and `Absent(proof)` (P1.1, P5.2).
4. Move `error_*` for deletion to their own columns (P7.2); share `deletableBy` and `isHeld` (P7.3, P8.1).
5. Per-part attempt and reconcile start (P2.1, P2.2, P11.1).

E2E for each lives in the existing suite (`e2e/`): the fake network at `P/fake.ts` already supports a delayed answer and `FAKE_CHANNEL_LEASE_MS` (`lease.ts:10`). Each test should write a machine-readable receipt (state history of the publication, attempts, external posts) so a rerun diffs.

## Decisions taken (batch B)

- **First look after a lost answer (P1.1).** The first look at an unconfirmed copy waits 5 minutes (`RECONCILE_SETTLE_MS`) after the answer was lost. Only a look at or after that deadline may answer "absent" with a new attempt; nothing looks earlier. A late commit minutes later is found, never posted twice. Cost: a copy whose write truly failed retries 5 minutes later than before.
- **Unconfirmed is bounded (P1.3).** An unconfirmed copy is looked at again every 6 hours (`RECONCILE_EVERY_MS`) on its own deadline (`next_check_at`), not the daily cron. After 48 hours (`UNCONFIRMED_PATIENCE_MS`) it ends as `failed` with `unconfirmed_expired` and says the post may be live and to check the network first. It is never posted again on its own; the owner can still schedule the post again. Chosen over auto-retry or auto-publish because either could duplicate a post.
- **Disconnecting an account (P1.5).** Its unconfirmed copies and parked copies whose post may already be public end as `failed` with `channel_disconnected` and the same "may be live" wording; their open attempts are closed as ambiguous. Parked copies with nothing public yet still fail cleanly. Open tabs and webhooks hear about it.
- **Retry and deletion (P2.4).** A copy anyone has asked to delete (pending, done or failed part way) is never resumed by a retry. A retry after a part-way deletion starts the thread again from its first part. This can leave a duplicate of parts that were not deleted; the owner asked for them gone, so it was chosen over replying to a deleted post.
- **Webhook key (P11.1).** `unconfirmed` and `failed` events are keyed by the attempt, not the per-part attempt count.
- **Owner resolution (P1.13).** Resolving an unconfirmed copy uses the publication event table and its state compare-and-set. Marking it published also stamps the publication time and its first metrics deadline, so Analytics counts the copy; a URL-resolved copy has no external id, so its first scheduled read ends without asking the network.
- **Cancel racing a claim.** Cancelling an already-cancelled copy remains successful. A copy that is claimed with no attempt started is cancelled too. If the compare-and-set loses to an attempt or a later publication state, the API returns 409 rather than telling the owner the post moved back to drafts.
- **Dropped reconcile messages (P6.1).** An unconfirmed copy has a deadline in the same union as every other deadline (`publicationDeadlines`), so a lost look is sent again by the workspace alarm. The daily cron no longer reconciles.
- **Dropped:** none. P1.2/P1.4/P3.1 were not reproducible as races on the local queue (its consumer runs one message per channel at a time), so they are guarded by the table's CHECKs and attempt fences rather than by a race test; `e2e/check-migrations.ts` covers the CHECKs.

## Review findings after batch B

| ID | Sev | Problem | Evidence |
|---|---|---|---|
| R1 | P1 | Reconcile was fenced on `state` only: a delayed or duplicate message from an earlier part or attempt could look inside the settle window, read "absent" and retry, so a late-committing post went out twice. Reconcile messages now carry the attempt id; the consumer refuses a look for another attempt or before `next_check_at`; the absent-to-retry write is itself a CAS on `state='unconfirmed'`, `attempt_id` and `next_check_at <= now` (`Fence.settled`). The last look at the expiry queues no further message. | `consume.ts` `reconcile`, `transitions.ts`; e2e `publish-machine` "a look delivered before the copy's deadline does nothing" **Fixed: Fence reconcile on its attempt and deadline** |
| R2 | P2 | A retry checked `deletion IS NULL` while planning but not when it took the parts, so a deletion committed in between let the deletion consumer remove posts the new copy treats as parents. The part transfer and the new copy's due time are now conditional on the source still having `deletion IS NULL` in the same batch; a lost race moves nothing and the new copy starts from its first part. | `posts.ts` `planPublications`; e2e "a delete request and a retry made at the same moment" (a guard: the window is milliseconds wide, so it does not fail on the old code) **Fixed: Take a copy's parts only while no deletion was asked for** |
| R3 | P2 | The alarm sweep ended copies (`unconfirmed_expired`, a stuck publish) and only told tabs, so endpoints never got `publication.failed` or `publication.unconfirmed`. `emitEndings` is now the one function that turns changed rows into webhook events; `announce` and the alarm both use it. The other sweep transitions (release, stalled deletion, claim) end in no state with an event. | `events.ts`; e2e "a copy the sweep ends as unconfirmed_expired is told to the owner's webhook" **Fixed: Tell the webhook about every ending the alarm makes** |
