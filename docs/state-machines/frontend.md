# Frontend state machines (apps/web/src)

Mapping only. No code was changed. Every path below is under `apps/web/src` unless it starts with `packages/`.
"verified" means I read the lines cited. "suspected" means the claim rests on code I did not read in full, or on server behavior I did not check. Server-side CAS and D1 columns belong to the other areas' docs; here I only record what the client sends and assumes.

Not read in full (claims about them are marked suspected): `pages/Calendar.tsx` 740-1377 (week/month rendering), `CalendarFilter.tsx` 70-150, `Agenda.tsx` 460-508, `PublicationItem.tsx` (partly), `TikTokSettings`, `Sidebar`, `viewport.ts`, `shell.ts`, `keys.ts`, `clock.ts`, `storage.ts`, `popover.tsx` 239-288, `ui/sheet.tsx`, `styles.css`.

## Summary

| # | Machine | States (today) | Where state lives | High / Med / Low |
|---|---|---|---|---|
| A | Composer autosave session | idle, saving, saved, failed, conflict (+ hidden timer/retry/queued/leaving/failures) | `compose/autosave.ts` module `sessions` Map + signals | 0 / 3 / 2 |
| B | Composer explicit save / publish | idle, busy, publishing, waitingForMedia, error, refused, problems (7 independent signals) | `compose/session.ts` signals | 1 / 4 / 2 |
| C | Media attachment | processing, uploading, failed, done, describing, describeFailed, edit | `DraftMedia.work` in draft signal; module pool in `composer-media.ts` | 0 / 3 / 2 |
| D | Slash menu | closed, open(command, query) | `compose/slash-menu.ts` signals | 0 / 1 / 1 |
| E | When / repeat draft | now, later(unset, set, passed), repeat none/daily/weekly/monthly x never/until/count | `compose/draft.ts`, `when.ts`, `repeat.ts` | 0 / 1 / 2 |
| F | Freshness, live events, stale bundle | live, offline, reconnecting, newer-build, reloaded | `freshness.ts`, `events.ts`, `build.ts`, `fresh-bundle.ts`, sessionStorage | 0 / 3 / 3 |
| G | Pagination | head + tail pages, loading, generation | `paging.ts` signals | 0 / 1 / 1 |
| H | Sign-in modes + captcha + session | sign-in, sign-up, forgot, reset x busy/via/leaving/captcha | `pages/SignIn.tsx` signals, `session.ts` Better Auth atom | 0 / 3 / 3 |
| I | Pending buttons / leaving / bfcache | idle, busy, leaving, error, refused | `form.ts`, `ui/button.tsx` | 0 / 2 / 3 |
| J | Dialog / popover / presence / toast | open, exiting, closed, mounted | `ui/dialog.tsx`, `popover.tsx`, `presence.ts`, `toast.tsx` | 0 / 1 / 2 |
| K | Calendar drag, move queue, filter | drag none/move/again/trash, moves pending, filter in localStorage | `pages/Calendar.tsx` signals + plain Maps | 0 / 2 / 3 |
| L | Command palette | closed, typing(debounce), answered, active index | `CommandPalette.tsx` signals | 0 / 1 / 1 |
| M | Agenda select mode / drafts | browsing, selecting, scheduling, confirming-delete | `Agenda.tsx`, `DeletePost.tsx` | 0 / 1 / 2 |
| N | Accounts connect / reconnect / groups | channel status active, needs_reconnect, disconnected; OAuth outcome in URL; group optimistic copy | `Accounts.tsx`, `AddAccount.tsx` | 0 / 3 / 2 |
| O | Settings sections (billing, webhooks, feeds, support, agents, delete account, sign-in-again) | many small ones | per component | 0 / 4 / 4 |
| P | Review (reviewer page, owner panel) | none, waiting, approved, changes_requested; reviewer form sub-states | `pages/Review.tsx`, `ReviewPanel.tsx` | 0 / 2 / 3 |
| Q | Publication display state (derived, duplicated) | 8 states + deletion 3 + betweenParts -> ShownState | `format.ts` and 5 re-derivations | 0 / 2 / 1 |

Counts are my tally of the problems listed in each section; sections with unread code may have more.

---

## Decisions taken (batch D)

Each problem below carries a "Fixed:" (commit subject), "Gone with Composer v2:" or "Not fixed:" line where batch D checked it. Tests are in e2e/specs/state-d.spec.ts unless named.

- Autosave retries, conflict, stale-bundle flake: a state stuck after six failed sends, Edited elsewhere with Reload latest, a failing save outlives the composer. Tests in compose-autosave.spec.ts and stale-build.spec.ts.
- Passed time: send refuses a past time (Ctrl+Enter does not send a time that passed after it was chosen).
- Reset spent link / captcha: password-reset.spec.ts ( reset whose sign-in fails afterwards...).
- Billing: Access union and ccessOf in Billing.tsx feed the gate and the banner (illing-machine.spec.ts,  cancelled plan shows the same banner as a lapsed one). Billing card still reads the status directly.
- Double presses: useAction.run re-entrancy guard; Retry on an upload; Reconnect; the review decision (eview.spec.ts, Approve pressed twice in one tick sends one decision).
- A copy with a pending deletion reads Deleting (ShownState gained deleting;  published copy whose deletion is pending reads Deleting, not Published).
- Layout: the send control's quick times stay on one row at 1440 and 1280 with the previews open; version tab labels stay on one line (composer-* and YouTube tab tests; screenshots in e2e/results/state-d/).
- Batch D finish: every item has a Fixed, Not real, By design or Not fixed line. Not fixed are low items only (N.4, N.5, P.4, P.5).


## A. Composer autosave session (`compose/autosave.ts`)

**Purpose.** Persist the composer draft to the server without a save button, one writer at a time, surviving tab hide and page leave.

**State lives in.** Module-level `sessions` Map (L69) of per-post sessions. Inside each session: `Autosave` signal (L17) plus closure variables `timer`, `retry`, `queued` (ticket), `quiet`, `leaving`, `failures`, `wrote`, `jobs`, `attached`, `current` revision vs the `revision` signal, and a `tail` promise chain for serialising sends. No D1/R2 here; the server row is the `post` with `revision`.

**Writers.** `soon` (L242), `arrange` (L250), `hold` (L259), `send`/`sendTicket` (L176-208), `landed` (L113), `fail` (L164), `flush` (L224), `release` (L284), `end` (L123), `pagehide` / `visibilitychange` / `online` listeners (L234-236). Explicit save in `session.ts` calls `lock()` (L273).

**States.** `idle | saving | saved | failed | conflict` (L17). Labels (L19): `failed` and `conflict` both read "Not saved".

Representable but invalid / hidden:
- `state = saving` with no timer, no queued ticket and no job running (only `hold` L259 guards this, and only if `!owed && jobs===0`).
- `failed` with a backoff timer pending is the normal retry state but is indistinguishable from `failed` with no timer.
- `conflict` is terminal inside the session but the type allows any state to follow it.

**Transitions.**

| from | event | to | guard | writer | side effects |
|---|---|---|---|---|---|
| idle/saved | edit | saving | none | `soon` L242 | 800 ms timer |
| saving | timer fires | saving | none | `send` L176 | enqueue on `tail`, `expectedRevision: base` |
| saving | 2xx | saved or saving (if edited meanwhile) | revision match | `landed` L113 | `wrote = true`, revision set |
| saving | 409 | conflict | none | `fail` L164 / `sendTicket` L179 | timers stop |
| saving | network or 5xx | failed | retriable | `fail` L164-172 | backoff `2s * 2^n`, cap 30 s |
| failed | backoff timer | saving | none | `fail` L172 | retry |
| failed | `online` / visible / pagehide | saving | `flush` L224 | handlers L234-236 | keepalive if leaving |
| any | `hold` (slash menu open) | idle | `saving && !owed && jobs===0` | L259 | cancels timers |
| any | release (composer closes) | gone | none | L284 | `end` L123 refreshes `["post"]` only if `wrote` |

**Concurrency.**
- One in flight at a time via `tail`. Client-side optimistic concurrency: `expectedRevision: base` (server CAS not verified here).
- Two tabs on the same post: second tab's write returns 409, ends in `conflict` with no way out except reload (L21 says "Reload it" but there is no reload action).
- Leaving: `leaving` makes the next send use `keepalive`; `fitsKeepalive` (`api.ts` L66) refuses bodies of 60 KB or more, so a long draft with many parts is not saved on page leave (suspected, depends on what happens when `fitsKeepalive` is false).
- No blind writes in the client; the one unverified part is that the server really checks `expectedRevision`.

**Problems.**
1. **medium** Retry with no terminal state. `fail` (L172) reschedules forever at 30 s. A permanently failing post (e.g. 5xx from a poisoned payload) shows "Not saved" and sends every 30 s until the tab closes. Trigger: server returns 500 for the post body. E2E: mock 500 on `PUT /v1/posts/:id`, assert request count stays bounded, assert the UI offers a reload/copy.
   Fixed: Bound autosave retries, give a conflict its way out, keep a failing save alive after leaving (six failed sends, then "Try again").
2. **medium** `conflict` has no exit action. The text says "edited elsewhere. Reload it" (L21) and session.ts L222 copies it to `error`, but no button reloads or merges. Trigger: edit the same draft in two tabs. E2E: two pages, type in both, assert tab B shows a recover control.
   Fixed: Bound autosave retries, give a conflict its way out, keep a failing save alive after leaving ("Reload latest").
3. **medium (suspected)** Leaving save dropped. `fitsKeepalive` L66 skips keepalive for 60 KB or more; the page then closes with the last edit unsent and no `beforeunload` prompt (grep shows no `beforeunload` handler anywhere in `apps/web/src`). E2E: paste 70 KB, close the tab right after typing, reopen the post.
4. **low** `failed` and `conflict` share the label "Not saved" (L19), so the user cannot tell retrying from stuck.
   Fixed: Bound autosave retries, give a conflict its way out, keep a failing save alive after leaving (conflict now reads "Edited elsewhere").
5. **low** `hasUnsavedEdits` (L72) counts `failed` as unsaved, which blocks the stale-bundle reload forever during an endless retry (see F).
   Fixed: Bound autosave retries, give a conflict its way out, keep a failing save alive after leaving (also closes item 5).

**Proposal.** One discriminated union:
```ts
type Autosave =
  | { _tag: "Idle" } | { _tag: "Saved"; revision: number }
  | { _tag: "Saving"; owed: boolean }
  | { _tag: "Failed"; attempts: number; retryAt: number; cause: SaveError }
  | { _tag: "Conflict"; serverRevision: number }
const step: (s: Autosave, e: AutosaveEvent) => Autosave
```
Put `attempts` in the state so a max (e.g. 8) turns `Failed` into `Stuck` with a manual Retry. Add `Conflict` action "Reload latest" that calls `releaseAndReopen`. Location: `compose/autosave-machine.ts` (pure), shell stays in `autosave.ts`. Event type in `packages/domain` is not needed; this is client-only.

---

## B. Composer explicit save / publish (`compose/session.ts`, `compose/publish.ts`)

**Purpose.** Save draft, Schedule, Publish now from `PublishButton` and Ctrl/Cmd+Enter.

**State lives in.** Seven independent signals in `session.ts`: `busy`, `publishing`, `waitingForMedia`, `error`, `refused`, `problems`, plus `draft`. Server: post + publications.

**Writers.** `save()` L276-378 only; `setPublishing(schedule)` L279; resets at L295, L307, L318, L328; `finally` L374-377 resets only `unlock(); setBusy(false)`.

**States (as seen by the UI):** idle, saving-draft (`busy && !publishing`), publishing (`busy && publishing`), waiting for media, error, refused. Encoded as booleans so 2^6 combinations exist, about 8 are meaningful.

**Transitions.**

| from | event | to | guard | writer | side effects |
|---|---|---|---|---|---|
| idle | click Publish/Schedule | busy+publishing | `!busy` L277, `timeChosen` | L279 | `settle()` media, `cancelSeries` L341 first |
| busy | media failed | idle | none | L295 | clears publishing |
| busy | 2xx | idle (should be) | none | L358 | toast, `navigate("/agenda")`; `publishing` stays true |
| busy | 422 | idle | none | L366 | `session.soon()` |
| busy | other error | idle (should be) | none | catch L362 | `session.fail(e)`; `publishing` stays true |
| busy | composer closed | busy forever | abort | L290 | benign (composer gone) |

**Concurrency.** `busy` is a boolean mutex, no CAS on the client. `sendPost` (`publish.ts` L45-70) retries only when `payload.schedule` and `NetworkError`, max 3, re-reads `session.revision()` each attempt (the comment says "same id/revision"). If the first create reached the server but the response was lost, the retry is `createPost` with the same id; safe only if the server is idempotent on id (suspected, not verified). `adopt` runs even when aborted (L60).

**Problems.**
1. **HIGH (verified)** `publishing` stuck true. `setPublishing(schedule)` at L279; reset only on early returns (L295, 307, 318, 328). After a failed schedule (catch L362), a `!sent` return, or success the `finally` (L374-377) does not reset it. `PublishButton pending={publishing()}` (Composer.tsx L101) keeps the spinner and `disabled` (button.tsx L54), Save-draft pending is `busy() && !publishing()` (Composer.tsx L111, so Save draft stops showing pending), and the status line says "Publishing…" (L399). Trigger: Schedule with server 422/402/5xx, then try Publish again: button stays disabled until a later `save(false)` resets it (L279). E2E: stub schedule to 500, click Schedule, assert the button is enabled and not aria-busy.
   Gone with Composer v2: one phase signal (idle, saving, publishing) is reset only in inally.
2. **medium (verified)** `cancelSeries` (L341) runs before `sendPost`, with no rollback. Choosing "Does not repeat" on a repeating post, then a failed schedule (network/422) leaves the series ended and the post not rescheduled. E2E: edit a repeating post, set repeat none, make the schedule call fail, reload, assert the series state.
   Fixed: ScheduleInput gained optional endSeries; the worker ends the named series in the same D1 batch as the schedule (compare-and-set: the series is active and in the post's workspace), exposed in REST, MCP and the CLI (--end-series). The composer sends one request. Tests: recurring.spec.ts (REST, MCP and the CLI each end a series in the same write...; choosing Never on a repeating post ends the series only when the schedule lands).
3. **medium (verified)** Shortcut bypasses the passed-time guard. The button disables on `passed()` (PublishButton L170); Ctrl/Cmd+Enter only checks `timeChosen` (session.ts L443), so a past time is sent and the server publishes immediately (Move form, PostAgain both guard this, L27 and L61 respectively). E2E: pick a time, wait until it passes (or set it in the past via `at`), press Ctrl+Enter, assert refusal.
   Fixed: Refuse a passed time in the composer's send, and end a reset's spent link cleanly (the shortcut itself only opens the time panel in Composer v2; the passed time sent from the form is now refused).
4. **medium (verified)** Reopened draft drops a passed `plannedAt` silently: `planned = requested > Date.now()` (session.ts L65-66, L84), so the time vanishes and `at = ""` ("Choose a time"), no message.
5. **medium (verified)** The composer heading cannot show published, failed, in-flight or deleted: Compose.tsx L79 only says Publishing (partial thread), Scheduled (`everywhere()` = non-draft), Saved, Draft; `isDraft` (DeletePost.tsx L22) = no series and all copies failed/cancelled with `deletion` null, so a published post and a deleted post both read "Scheduled".
6. **medium (verified)** The composer loads the post once (Compose.tsx L187-229, comment L181-186) and ignores live events. Another tab or the publisher moving a copy to publishing while the composer is open leaves `props.post.publications` stale and the user can edit and re-schedule (E2E: open post, let the publisher claim it, assert the composer shows a lock).
7. **low** Two-tab edit -> 409 -> `conflict` (see A.2) while `save`'s own error text also shows; two messages for one failure.
8. **low** `toContent` drops `plannedAt` when `at` is unparsable.

**Proposal.**
```ts
type Send =
  | { _tag: "Idle" }
  | { _tag: "AwaitingMedia" }
  | { _tag: "Sending"; intent: "draft" | "schedule" | "now" }
  | { _tag: "Refused"; problems: Problems }
  | { _tag: "Failed"; error: string }
```
Replace `busy/publishing/waitingForMedia/error/refused/problems` with this one signal; `busy = state._tag === "Sending" || "AwaitingMedia"`, `publishing = Sending && intent !== "draft"`. A single `finally` writes `Idle` unless the state was set to Refused/Failed. Run `cancelSeries` after a successful `sendPost`, or make both one server call. Location: `compose/send-machine.ts`.

---

## C. Media attachment (`compose/composer-media.ts`, `compose/draft.ts`)

**Purpose.** Upload, process and describe attachments, with a placeholder id swapped for the real asset id.

**State lives in.** `DraftMedia.work?: { state: "processing"|"uploading"|"failed", progress, fresh, error?, note? }` plus `describing?`, `describeFailed?`, `edit?` in the draft signal. Module-level pool `running` (max 3) and `waiting` queue (L15-29); `hasMediaInFlight = running > 0` (L32). `held` and `stops` Maps keyed by asset id. Server: R2 object + asset row.

**Writers.** `finish` L192 (swaps `pending-<ulid>` for the real id), `retry` L238, `edit`, `describe` L332, `addToPost` L368, `discard`, `settle` L255.

**States.** processing, uploading, failed (fresh), failed (not fresh -> toast and cleared, L175-179), done (no `work`), plus orthogonal describing/describeFailed.

Invalid but representable: `describing && describeFailed`; `work.state === "failed"` with `fresh:false`.

**Transitions.**

| from | event | to | guard | writer | side effect |
|---|---|---|---|---|---|
| none | pick file | processing | pool slot | `place` L19 | AbortController in `stops` |
| processing | transcode done | uploading | none | job | progress |
| uploading | ok | done | item present | `finish` L192 | swap id |
| uploading/processing | error | failed | none | job | toast if not fresh |
| failed | Retry | processing | **none** | `retry` L238 | new job |
| any | remove | gone | none | `discard` | abort + drop `held` |

**Concurrency.** `retry` has no in-flight guard (unlike `edit()`, which checks `current.work`). `run()` overwrites `stops.get(assetId)` without aborting the previous controller.

**Problems.**
1. **medium (verified by reading)** Double Retry creates two concurrent jobs for one asset; the second `finish` finds no placeholder (`swapped` false) after uploading, leaving an orphan asset. Retry is only visible on failed tiles, but there is a window between click and the state flip (L241); whether Solid batching closes it is suspected. E2E: slow upload route, click Retry twice quickly, count asset uploads.
   Fixed: Close billing access to one source, and stop a repeated press from sending twice (etry ignores a second press while its job runs).
2. **medium (verified)** `finish` for a removed item (`!swapped`) leaves the uploaded asset orphaned server-side, no delete call.
3. **medium (verified)** `describe` swallows failure (`catch { alt = null }`, L337) into a flag; `addToPost` (L368) sets `describing:true` and relies on `describe` to clear it. If `describe` never runs (item removed between), the flag is left.
4. **low** `refusal()` checks `full()` without counting concurrent additions (a `flush()` workaround covers a batch).
5. **low** `hasMediaInFlight` is global across composers and blocks stale-bundle reload.

**Proposal.**
```ts
type MediaWork =
  | { _tag: "Queued" } | { _tag: "Processing"; progress: number }
  | { _tag: "Uploading"; progress: number } | { _tag: "Failed"; error: string; fresh: boolean }
  | { _tag: "Ready" }
const next: (w: MediaWork | undefined, e: MediaEvent) => MediaWork | undefined
```
`Retry` only from `Failed` (compile-time), making the second click a no-op. Describe state is a separate `{ _tag: "Describing" | "Described" | "DescribeFailed" }`. Location: `compose/media-machine.ts`.

---

## D. Slash menu (`compose/slash-menu.ts`)

**State.** `state` (null | `{start,end,command,query,token}`), `active`, `ticks`, `rangeAnchor`, `arrowSinceInput`.

**Hidden link.** `session.ts` L430: the `saved` memo is null while the menu is open, which calls `session.hold()` (cancels autosave timers). Closing by `onBlur={slashMenu.close}` (Composer.tsx L233) leaves the `/command` text in the body and then autosaves it as post text.

**Problems.**
1. **medium** Autosave suspension is a side effect of a UI menu; blur while typing `/sch` saves "/sch" as post text. E2E: type "/sch", click elsewhere, reload, read the body.
2. **low** `perform` returns silently if `addNote` refused; Enter with zero enabled options returns false and falls to the Ctrl+Enter check.

**Proposal.** Keep as is; make `hold` an explicit input to machine A (`Hold`/`Resume` events) rather than reading a memo that happens to be null.

---

## E. When / repeat draft (`compose/draft.ts` L49-77, `when.ts`, `repeat.ts`, `PublishButton.tsx`)

**State.** `when: "now"|"later"`, `at: string` ("" = not chosen), `RepeatDraft { frequency: none|daily|weekly|monthly, end: never|until|count, weekdays, monthDay, until, count }`.

Invalid but representable: `when:"now"` with stale `at`/`repeat` (repeat is gated by `draft.when==="later"`, session.ts L333); `weekly` with `weekdays: []`; `end:"until"` with empty `until`; `count` NaN. `ruleOf` returns `{rule, problem}`; the button disables only if `repeating() && !unset() && rule().problem !== undefined` (L170).

**Problems.**
1. **medium** See B.3 (shortcut bypass) and B.4.
   Fixed: Refuse a passed time in the composer's send, and end a reset's spent link cleanly (B.3).
2. **low** `withFrequency` copies weekday/monthDay from `at` once; later changing `at` does not update them, so the schedule day and repeat weekday can disagree.
3. **low** `passed(at)` is computed at render, not on a timer: a composer left open past the time keeps an enabled button until some other signal changes.

**Proposal.** `When = { _tag: "Now" } | { _tag: "Later"; at: Instant | null; repeat: Repeat | null }` so `Now` has no stale fields; `Repeat` is a union per frequency with `weekdays: NonEmpty`. Location: `compose/when.ts`.

---

## F. Freshness, live events, stale bundle (`freshness.ts`, `events.ts`, `build.ts`, `fresh-bundle.ts`)

**State lives in.** `freshness.ts`: `entries` Map, `live`, `epoch`. `events.ts`: `socket, ping, pending, reconnect, failures, closed, reconnecting`, sets `wanted`, `claimed`. `build.ts`: `newer`, `writes`, `heard`. sessionStorage key `postjr:reloaded-for-build`.

**States.** Socket: connecting, open (live), closed-reconnecting (backoff `500 * 2^failures`, cap 30 s, reset on open), closed-final. Bundle: current, newer-heard, reloaded-for-build.

**Transitions.** socket close -> `setLive(false)` -> cache TTL 30 s; reopen -> RECOVER refetch; hidden > 5 min -> RECOVER; message -> `keysOf` -> `refresh(keys)` (bumps epoch, deletes prefix-matched entries, router `revalidate`); newer build heard -> reload on next navigation (`useBeforeLeave`), on visibility return, or within 10 s of return, guarded by `hasUnsavedEdits()`.

**Concurrency.** `seed` skips if the epoch changed. A `publishing` event right after `claimed` for the same id returns `[]` (suppresses refetch).

**Problems.**
1. **medium (verified)** Hidden coupling: the `claimed -> publishing` suppression in `keysOf` depends on the two drawing identically (IN_FLIGHT_LISTS). If `STATE_LABELS` ever splits them, the list goes stale silently.
2. **medium (suspected)** `writes` only counts `trackedFetch` (build.ts L31-44). Better Auth client calls (sign-in, delete user, passkeys) use `authClient`, not tracked, so a reload can interrupt them.
3. **medium (verified)** Prefix matching on strings (`key.startsWith(prefix)`): `"post"` also matches `posts-page`, `posts-latest`; `"publications"` matches all `publications-*`. A new query key with a shared prefix is refreshed unintentionally. `getMedia`, `getPublicReview`, `getTikTokCreator` bypass freshness entirely (router 5 s cache).
4. **low** `onNewBuild` stores a single listener (`heard = listener`, build.ts L17); a second registrant silently replaces the first.
5. **low** `Changed.state` is `Schema.String` client-side; an unknown server state would index `STATE_LABELS` and get `undefined` (suspected).
6. **low** `announce` dedup Set `published` is never cleared.
7. Stale-bundle: one reload per build id; if the deploy serves the old bundle again the tab stays stale (by design, but silent).

**Proposal.** `type Link = { _tag: "Connecting" } | { _tag: "Live" } | { _tag: "Backoff"; failures: number } | { _tag: "Closed" }` in one `events-machine.ts`; replace string-prefix keys with a closed `QueryKey` union exported once from `packages/domain` or `freshness.ts`, and a table `EventState -> ReadonlyArray<QueryKey>` that is exhaustive over `PublicationStates` (`packages/domain/src/publication.ts` L1) so a new state is a compile error.

---

## G. Pagination (`paging.ts`, `components/LoadMore.tsx`)

**State.** `head` memo (first page), `tail` pages signal, `generation`, `loading`, `seen`.

**Concurrency.** `loading` boolean mutex; `generation` discards stale reads after a head refresh. After a head refresh with pages loaded, `readAfter(page.next, pages)` re-reads N pages sequentially.

**Problems.**
1. **medium (verified)** `loadMore` failure is swallowed; the tail re-read failure is `() => undefined` (comment says intentional). The user sees "Load more" again with no error. E2E: fail the second page, click, assert a message.
   Fixed: Pages gains failed(); LoadMore shows "Could not load more" with Try again (test: a Load more that fails says so and Try again reads the page).
2. **low** `unchanged` early-return couples `loading` and first load-more (hard to reason about).
3. Drafts rail and Agenda drafts count only loaded pages (`Count`, DraftsRail L96 shows "+" while `more()`): a draft beyond the loaded pages is invisible; Agenda `empty()` accounts for `more()`.

**Proposal.** `Page = Idle | Loading(generation) | Failed(error) | Done`, with `Failed` rendering a Retry in `LoadMore`.

---

## H. Sign-in modes, captcha, session (`pages/SignIn.tsx`, `session.ts`, `App.tsx`, `AgentConsent.tsx`)

**State.** `Mode = "sign-in"|"sign-up"|"forgot"|"reset"` (SignIn L27); `busy`, `via` (form|passkey), `leaving` (github|google), `captchaToken`, `error`, `notice`. `reset` derives from the URL at render (not reactive); `switchTo` in reset does `location.assign("/")` (L71). Session: Better Auth atom; `ready = createMemo((loaded=false) => loaded || !session().isPending)` latches; `session().data` truthy -> SignedIn else SignIn.

**Problems.**
1. **medium (verified)** Reset then sign-in: after `authClient.resetPassword` succeeds (L101) the code calls `signIn.email` (L110). If that fails, the token is spent, the page stays in `reset` mode with an error; retrying re-submits the spent token: "expired or already used". E2E: stub sign-in to fail after reset, resubmit.
   Fixed: Refuse a passed time in the composer's send, and end a reset's spent link cleanly (a failed sign-in after the reset returns to sign-in with a notice).
2. **medium (verified)** Captcha token spent on a thrown network error: `setCaptchaToken(null); resetCaptcha()` only runs for `result.error` (L113-116), not `catch`; the next submit sends a spent token -> verification failure.
   Fixed: Refuse a passed time in the composer's send, and end a reset's spent link cleanly (the captcha token is cleared in inally).
3. **medium (suspected)** No 401 handling anywhere in `apps/web/src` (grep found no relevant handler). A server-revoked session leaves the app "signed in" with generic `LoadFailed` until Better Auth refetches (focus refetch assumed, not verified). A session fetch network error with no data reads as signed out -> shows the sign-in form on an offline blip.
4. **low** `social()` sets `leaving` and clears only on thrown error; with no redirect (popup blocked, result without url) all buttons stay disabled until reload (bfcache restore clears via `onPageRestored`, form.ts L26).
   Fixed: signInWithProvider throws when the answer has no address, so the buttons are freed (also SignInAgain). No dedicated test.
5. **low** `AgentConsent`: `busy` cleared in `finally` (L33-35) even after a successful `oauth2.consent` that redirects, so Approve re-enables during the redirect (double-click). Details fetch uses raw `fetch` and treats any non-ok as "changed or expired" (L13-16, L42).
6. **low** `busy` + `via` two booleans; `PASSKEYS` evaluated at module load.

**Proposal.** `type Auth = { _tag: "Form"; mode: Mode; submit: Idle | Submitting(via) | Leaving(provider) } | { _tag: "Reset"; tokenSpent: boolean }`; on any captcha-consuming attempt, clear the token in `finally`. Add a single 401 handler in `api.ts` that sets `session` to signed-out.

---

## I. Pending buttons / leaving / bfcache (`form.ts`, `ui/button.tsx`)

**State.** `useAction` (form.ts L41-70): `busy`, `error`, `refused`; `leaving=true` keeps `busy` after success; `onPageRestored` resets `busy` only. `Button` (button.tsx L48-73): `pending` => `disabled` + `aria-busy`.

**Problems.**
1. **medium (verified)** `useAction.run` has no re-entrancy guard; it relies on every caller's button being `pending`. Programmatic and Enter-key paths are not guarded.
   Fixed: Close billing access to one source, and stop a repeated press from sending twice (un returns while an action runs).
2. **medium (verified)** Redirect flows that call `run(...)` with `leaving=false` clear `busy` the instant `window.location.href` is assigned: `Accounts.Row.reconnect` (Accounts.tsx L68-73) re-enables Reconnect during navigation (double OAuth start). `MastodonForm` (AddAccount L61-63) and `Billing.useLeave` (L45-49) use `leaving=true` correctly.
   Fixed: Close billing access to one source, and stop a repeated press from sending twice (Reconnect keeps usy while it leaves).
3. **low** `DeleteAccount.remove` clears `busy` in `finally` (L43-45) after `location.assign("/")`.
   Fixed: DeleteAccount stays busy after a successful delete while the page leaves (`run(..., leaving)`).
4. **low** `onPageRestored` does not clear `error`.
   Fixed: useAction's onPageRestored also clears the error and the refusal.
5. **low** Duplicated hand-rolled `busy/error` in `PublicationItem.tsx` (`MarkDeleted` L121+, `ResolveUnconfirmed`, `CopyItem.run` to L222); `MarkDeleted.mark` has no `if (busy())` guard.
   Fixed: MarkDeleted, ResolveUnconfirmed, CopyItem and FailureGroup use useAction (re-entry guarded). No dedicated test; delete-anywhere and kept-deleted still pass.
6. **low** `ConnectedAgents.revoke` shares one `busy` across every row.
   Fixed: one revoking id; only that row is pending and the others are disabled. No dedicated test.

**Proposal.** `type Action = Idle | Running | Leaving | Failed(error)` with `run` returning immediately when not `Idle`; make `leaving` a parameter that is required (no default) for redirecting calls. Move `MarkDeleted`/`ResolveUnconfirmed`/`CopyItem` onto `useAction`. Location: `form.ts`.

---

## J. Dialog, popover, presence, toast (`ui/dialog.tsx`, `ui/popover.tsx`, `ui/presence.ts`, `ui/toast.tsx`)

**State.** Dialog open is spread over: controlled `props.open` or a local signal, `createPresence` `mounted`/`element`, native `el.open`, `data-state="open"|"closed"`, and an `opener` variable. Escape -> `onCancel` preventDefault + `setOpen(false)`; native close happens in presence `onExit` -> `el.close()` after `exitPresence` waits on `getAnimations` (filters `endTime !== Infinity`). `onClose` guards `if (el.open) return`. Reopen during exit sets `mounted(true)` and `showModal()` only `if (!el.open)`.

Popover: `open`, `anchor`, `byHover` (plain var), leave timer 120 ms; `outside`/`escape` handlers skip when another modal is open (`modalOpen`). Toast: module `toasts` signal, `timers` Map, open/closing, dedup by key.

**Problems.**
1. **medium (suspected)** A closing toast is removed in `onAnimationEnd` (toast.tsx L103); under `prefers-reduced-motion` or no animation it may never be removed (styles.css not read).
   Not real: styles.css gives toasts a 200 ms fade under reduced motion, so animationend still fires.
2. **low** Hidden coupling: actions inside a popover must call `closeMenu` (Accounts.tsx L169, L214) before opening a dialog, or the popover stays.
   By design: a popover cannot know it opened a dialog; closeMenu before opening one is the convention.
3. **low** A never-ending transition keeps the dialog modal after `open=false` (guarded for `Infinity` only).
   Not real: transitions are finite in styles.css, and infinite animations are already filtered out (endTime !== Infinity).

**Proposal.** Dialog: one `Presence = Closed | Open | Exiting` signal driving `data-state`, `el.open` derived from it. Location: `ui/presence.ts`.

---

## K. Calendar drag, move queue, filter (`pages/Calendar.tsx`, `CalendarFilter.tsx`, `PostAgain.tsx`)

**State.** Block `drag: "move"|"again"|"trash"|null` from `dragOf` (L45-55). Six drag signals: `dragging, over, marker, overTrash, trashing, again`, cleaned by `endDrag()`, bound at `onDragEnd` (L733, verified). Moves: signal `moves` (Map moveKey -> dueAt), `sending` Set, plain `target` Map and `inFlight` Set, loop `for (sent; target.get(id) !== sent;) await api.schedule(...)` (L340-521). Filter: `loadFilter()` once at CalendarPage construction (L332), localStorage.

**Transitions.** drop on a day: refused if `dueAt <= Date.now()`; else `moves.set`, coalesce into the loop; on read-back equality (`b.dueAt === at`, L366 effect) the optimistic entry is removed. Post that already went out dropped on a day -> `PostAgain` dialog (`busy: "post"|"edit"|null`): "Post as is" `copyPost(... channelIds: active(), dueAt)`, "Make changes" `copyPost(... kept(), plannedAt)` then `navigate`.

**Problems.**
1. **medium (verified)** Duplicated lifecycle logic: "scheduled", "in-flight", "settled" are defined in `format.ts` L202-267, Calendar `dragOf` L45-55 + L163-165, `CalendarFilter` `STATE_GROUPS` L13-18, `events.ts` L36-47, `PostActions` L92-93 (`c.state === "scheduled"` without `betweenParts`, unlike `isScheduled`). A new state needs five edits.
   Fixed: format.ts (the existing shared module) owns isInFlight; events.ts, Calendar dragOf/isGoingOut and CalendarFilter use it, so a new state is one edit there. No new publication-view.ts: shownState, isScheduled and the labels already lived in format.ts.
2. **medium (verified)** `PostActions.cancel` and `cancelSeries` have no busy guard on re-entry beyond `disabled: cancelling()` on the menu item; the confirm dialog buttons (PostActions L222-224) are not disabled while `cancelling()` (dialog closes first, `setConfirming(false)`, fine), but the Retry `onSelect` (L154-156) uses a single `retrying` id, so two failed copies retried quickly overwrite each other's pending marker (`setRetrying(c.id)` then `finally setRetrying(null)` clears the other's spinner).
   Fixed: PostActions keeps a Set of retrying copy ids, so two retries each keep their own spinner. No dedicated test.
3. **low (verified)** `matches` filters on raw `copy.state`, not `shownState`, so a published copy with `deletion==="failed"` (shown as failed) filters under "published".
   Fixed: CalendarFilter groups by shownState (a published copy whose deletion failed is under Failed; a deleting one under Published). No dedicated test.
4. **low (verified)** `getPublicationsBetween` uses `CALENDAR_STATES` (no `cancelled`); `readAll` caps at MAX_ROWS=10,000 silently.
   By design: cancelled copies are not drawn on the calendar; the 10,000-row cap is far above what a window holds.
5. **low (suspected)** Two tabs: `saveFilter` is not reflected in another tab until reload; stale channel ids persist in storage (`withinAccounts` drops them only in a memo).
   By design: the filter is a personal preference read on load; a second tab picks it up on reload.
6. A move whose copy became claimed mid-drag relies on server rejection -> toast (works, no UI state for it).
   By design: the server refuses and the toast says why.
7. **low** A second calendar view switch aborts the first and `withViewTransition` awaits a rejected `finished` promise. **Not real**: `ViewTransition.finished` rejects only when the update callback throws. An aborted transition still runs the update callback; `ready` rejects, and the code does not read `ready`.

**Proposal.** One module `publication-view.ts` (see Q) that exports `isScheduled`, `isInFlight`, `isSettled`, `filterGroupOf`, used by all five places. Moves: `Move = Pending(at) | Sending(at) | Failed` in one Map instead of `moves`+`sending`+`target`+`inFlight`.

---

## L. Command palette (`CommandPalette.tsx`)

**State.** `query`, `posts`, `answered`, `active`; 150 ms debounce effect with one AbortController per query; `settle` sets `answered` only if not aborted. Open state owned by App (`paletteOpen`); `run()` closes before executing.

**Problems.**
1. **medium (suspected)** Enter inside the 150 ms debounce window runs the highlighted entry from the previous search's results: Enter is guarded by `isPending(flat)` (L225), not by `answered === query`. DESIGN.md says "No matches" only after the search answered, but that rule is applied to the label, not to Enter (lines 280-316 not read).
   Fixed: Enter before the search for the typed text answers waits for it, then opens the highlighted entry (test: Enter in the palette waits for the search of the typed text).
2. **low** `findPosts` errors are swallowed (`() => undefined`), so results silently stay stale.
   Fixed: a failed search shows "Could not search posts. Pages and accounts still work." and never "No matches" (same test).

**Proposal.** `Search = Idle | Waiting(query) | Answered(query, posts) | Failed`; Enter acts on posts only when `Answered.query === query`.

---

## M. Agenda select mode, drafts, batch actions (`pages/Agenda.tsx`, `DeletePost.tsx`)

**State.** `selecting` boolean + `selection` Set (the `ids` memo intersects with the present list); `lastTicked` plain var for shift range; `BatchAction` `confirming/busy/problems`; `ScheduleSelected` (L47-73) sequential `api.schedule` per draft; `justPublished` window of 1 h from a `now()` memo recomputed only when `upcoming()` changes.

**Problems.**
1. **medium (verified)** `ScheduleSelected` partial success: sequential schedule per draft, failures collected, successes stay applied; an empty `when` publishes immediately (comment in code treats this as intended, but a batch "publish now" is irreversible and has no per-item confirmation). E2E: select 3 drafts, fail the second, assert the UI shows 1 scheduled + 1 problem + selection of the rest.
   Not real: agenda-actions.spec.ts (Shift-click ticks the drafts... a bulk schedule names the draft that failed) already asserts the scheduled ones stay, the failure is named and the selection shrinks; with no time the button reads Publish N.
2. **low** `justPublished` stale (by design: never on a timer).
   By design (as written).
3. **low** `isListedDraft` = `isDraft && no failed copy`: a draft with a failed copy appears only under "Needs attention", and `needing()` may exceed shown (row handles it).
   By design: the row handles a draft that sits under Needs attention.

**Proposal.** `Selection = Browsing | Selecting(Set) | Running(done, failed)`.

---

## N. Accounts connect / reconnect / groups (`Accounts.tsx`, `AddAccount.tsx`)

**State.** Channel status `active|needs_reconnect|disconnected` (`packages/domain/src/api.ts` L59). OAuth outcome in URL `?connected=` / `?reconnected=` / `?error=` (Accounts.tsx L498, L529-535, L555). `GroupCard` (L252-291): local `g` mirror, optimistic `setGroup({...before, ...patch})`, serialized save queue with `expectedRevision`, rollback to `before` on failure, prop refetch accepted if `revision >= g().revision`. Sheet `open`/`network` reset on open.

**Problems.**
1. **medium (verified)** `disconnected` has no explicit Accounts row state: `Row` checks only `broken()` = `needs_reconnect`; the composer's `active()` filter drops non-active. `PostAgain` does handle it (L102-104, "No longer connected"). Whether the API returns `disconnected` channels in the list is unverified, so whether the Accounts page can show it is suspected.
   Not real: listChannels excludes status = 'disconnected' (channels.ts), so the page never receives one; PostAgain already handles a missing channel.
2. **medium (verified)** URL outcome params are never cleaned (unlike `takeLinkError`, which uses replaceState): reload re-shows the success/error banner; the error param shows a raw string. E2E: complete OAuth with `?error=x`, reload, assert the banner is gone.
   Fixed: Accounts reads connected, reconnected and error once and strips them with history.replaceState (test: Accounts shows what a connect link brought once).
3. **medium (verified)** GroupCard: a 409 (edited by a second tab or an agent) rolls back to a stale `before`; later queued edits are built from `before` too. Inputs `disabled={busy()}` while a save is in flight, which can drop focus mid-typing (comment L293-295 acknowledges this).
   Fixed: updateGroup and updateFeed share mutateRevised: on 409 the list is read again and the refusal says it was edited elsewhere (test: a feed edited elsewhere refuses the save, reloads, and says so; groups share the code, no separate test). The inputs still disable while a save is in flight.
4. **low** `Row` Check/Disconnect/Reconnect share one `busy`.
   Not fixed: low; each action already disables the row's buttons while one runs.
5. **low** Disconnect confirm lists `scheduled()` from `getUpcoming()` whose `readAll` is capped at 10k.
   Not fixed: low; the 10,000-row cap is above any real workspace.

**Proposal.** `OAuthOutcome` read once on mount into a signal then `history.replaceState` to strip the params. Group: `Group = Synced(g) | Saving(g, pending patch) | Conflict(g, server g)` and show "Edited elsewhere. Reload" on conflict.

---

## O. Settings sections (`pages/Settings.tsx`, `Billing.tsx`, `Webhooks`, `ApiKeys`, `Feeds`, `Support`, `ConnectedAgents`, `DeleteAccount`, `SignInAgain`)

**State.** Section in URL `?section=` (`SECTIONS` L282-288; unknown -> "account"; billing hidden if `!billing().enabled`). Billing: `BillingStatus.status` in none|incomplete|trialing|active|past_due|canceled (`packages/domain/src/billing.ts` L16) plus `enabled, exempt, trialAvailable, trialRefused, graceEndsAt, cancelAtPeriodEnd`. Webhooks: `active|disabled`, `failures`, `lastError`, `disabledReason`. Feeds: `active|paused`, `failures`, `lastError`, `nextCheckAt`. `VerifyEmail`: `"idle"|"sending"|"sent"`. DeleteAccount: `open, confirm, busy(label|null), error, needsSignIn`.

**Problems.**
1. **medium (verified)** Billing gate: `Gate.needsPlan` only gates `status === "none"` (Billing.tsx L114). `canceled`, `incomplete`, and `past_due` after grace get full pages and then 402s (`no_plan|past_due|canceled|account_limit`, `packages/domain/src/api.ts` L40-43). The banner for `past_due` shows "You can schedule posts until <date>" even after `graceEndsAt` has passed (no `now >= graceEndsAt` check, L118-126).
   Fixed: Access union and accessOf in Billing.tsx feed the gate and the banner (billing-machine.spec.ts), batch D.
2. **medium (verified)** `DeleteAccount.removeLive` loops `api.deletePublication` sequentially; the first failure aborts the rest, shows an error, successes are already applied. `deleting() > 0` is driven only by live events, so a missed event leaves "Posts are still being deleted." (blocked) until another event or reload.
   Fixed: every copy is tried and the dialog says "N of M posts could not be deleted from the networks" with the first reason (test: account-deletion.spec.ts, Delete them from the networks first tries every post). Not real: `deleting()` already refreshes after each delete (deletePublication runs through mutate(CONTENT)).
3. **medium (verified)** Feeds `updateFeed` with `expectedRevision`: 409 shows the raw error with no refetch or reload action; the revalidate only happens on success.
   Fixed: see N.3 (mutateRevised refetches feeds on 409 and says it was edited elsewhere; test in state-d.spec.ts).
4. **medium (suspected)** Deep link `?section=billing` with billing disabled silently shows Account; `providers` memo (`authClient.listAccounts()`) is fetched once and not refreshed after link/unlink.
   Not real: an unknown or hidden section falling back to Account is intended; `providers` is read on each visit, linking leaves the page, and there is no unlink.
5. **low** `VerifyEmail` `sent` is terminal (no resend).
   Fixed: a Send again button after Sent (test: a verification link that was sent can be sent again).
6. **low** Webhook `disabled` with null `disabledReason` renders blank (suspected). `tested` result signal never cleared.
   Fixed: a disabled endpoint with no reason reads "This endpoint is turned off."; the test result clears when a new test starts. No dedicated test.
7. **low** `SignInAgain.leave` stays `leaving` if social returns without redirect (same as H.4).
   Fixed: with H.4 (signInWithProvider in session.ts).
8. **low** ConnectedAgents: `Promise.all` of publicClient lookups; one failure rejects all (suspected).
   Fixed: a failing client lookup shows "Unnamed agent" instead of rejecting the list. No dedicated test.

**Proposal.** Billing: `type Access = Allowed | NeedsPlan | PastDue(graceEndsAt) | Locked(reason)` computed once from `BillingStatus` + `now` in `packages/domain/src/billing.ts` and used by `Gate` and the banner. DeleteAccount: `Idle | Confirming | Deleting(remaining) | NeedsSignIn | Failed`.

---

## P. Review (`pages/Review.tsx`, `ReviewPanel.tsx`)

**State.** `ReviewState = none|waiting|approved|changes_requested` (`packages/domain/src/api.ts` L57). Reviewer form: `confirming`, `unnamed`, `uncommented`, `sent`, two `useAction`s (`comment`, `decision`), `commentId` regenerated on input (idempotent resend), `seen/openAt/all`. Owner: `held() = needsApproval && state !== "approved"`. Link status `Revoked|Expired|Active` computed at render (`Links` L65).

**Problems.**
1. **medium (verified)** The decision form is always rendered regardless of `page().state` (Decision L74-236 has no state check); after `sent()` the buttons stay enabled, so a reviewer can approve then request changes repeatedly. Server idempotency/409 behavior not verified (suspected).
   Not real: the server lets a reviewer change a decision (capped by REVIEW.decisionsPerPost) and repeating the same one is idempotent.
2. **medium (verified)** `approveAll`/`requestChanges` post the comment first, then the decision. If the decision fails, the comment is already posted and the body cleared; the retry resubmits only the decision (fine) but the comment appears with no matching decision.
   By design: the comment posts first so the owner reads why; a retry resends only the decision.
3. **low** Link `status()` is not re-evaluated as time passes; a created secret URL stays visible after revoking.
   Fixed: the just-created link address hides once that link reads revoked. No dedicated test; expiry by the clock stays read at render.
4. **low** `narrow()` flip mid-session changes viewed/unviewed gating (layout coupled to approval semantics).
   Not fixed: low.
5. **low** `REFUSALS` handles 404 and 429 only.
   Not fixed: low; other errors show their own message.

**Proposal.** `Reviewer = Reviewing | Sending | Decided(state)`; hide or disable the form for `Decided`, and let the server's `page().state` return it to `Reviewing` only on a new version.

---

## Q. Publication / post display state (derived; duplicated everywhere)

**State.** Domain: `PublicationStates` = scheduled, claimed, publishing, processing, published, failed, unconfirmed, cancelled (`packages/domain/src/publication.ts` L1); `DeletionStates` = pending, deleted, failed (L6, null until asked). `format.ts` `shownState` (L202): published+deleted -> "deleted", published+deletion failed -> "failed", `betweenParts` -> "publishing", else `state`. `STATE_LABELS` / `STATE_BADGES` exhaustive over `ShownState` (L243-294). `isScheduled` L206, `isInFlight` L267.

**Problems.**
1. **medium (verified)** `deletion === "pending"` on a published copy shows plain "Published" (`shownState` ignores `pending`), and `departed()` skips the toast when `deletion !== null`. User asked to delete, sees "Published".
   Fixed: ShownState gained deleting (batch D; test: a published copy whose deletion is pending reads Deleting, not Published).
2. **medium (verified)** `claimed`, `publishing`, `processing` all show "Publishing" in the UI (by design) but Calendar's `dragOf`, `PostActions` L92 and `events.ts` treat them separately (see K.1).
   Fixed: with K.1, every place asks isInFlight.
3. **low** Compose.tsx L79 heading only knows Draft/Scheduled/Saved/Publishing (B.5).
   Fixed: the heading of a published or failed post uses worstLabel instead of a fixed Scheduled. No dedicated test.

**Proposal.** `packages/domain/src/publication-view.ts` exporting `shownState`, `isScheduled`, `isInFlight`, `isSettled`, `filterGroup`, and a `Record<ShownState, ...>` for labels, so all web files import them. `ShownState` gains `deleting`.

---

## Untangle lens: hidden links, duplicated logic, special-case `if`s

- Autosave hold <-> slash menu via a memo that is null while open (session.ts L430). Make it an event (D).
- `claimed -> publishing` refetch suppression in `events.ts` depends on label equality in `format.ts` (F.1).
- `"post"` / `"posts"` prefix refresh in `freshness.ts` (F.3): string matching standing in for a key type.
- Redirect-in-flight needs `leaving=true` in `useAction` and `useLeaving` (`AddAccount` L78-88) and manual `busy` in `PublicationItem`; three variants of one machine (I).
- `onPageRestored` (form.ts L26) exists to repair bfcache for `busy`, not `error` or `leaving` signals in `SignIn`/`SignInAgain`.
- "Scheduled/in-flight/settled" re-derived in 5 files (K.1, Q).
- Debounce and sleep: 800 ms autosave timer, 150 ms palette debounce, 120 ms popover leave, `2s * 2^n` retry, `500 * 2^n` socket backoff, 10 s reload window after visibility, 5 min recover threshold, 30 s cache TTL: each is a hand-rolled timer standing in for a state with an explicit timeout event.
- Swallowed errors: `describe` (C.3), `findPosts` (L.2), `loadMore` (G.1), tail re-read (G.1), details fetch in `AgentConsent` (H.5).

---

## R. Analytics page (`pages/Analytics.tsx`)

**Purpose.** Show stored publication and follower metrics for the selected accounts and time range.

**State lives in.** `?days=` in the route query, normalized by `readDays` to 7, 30 or 90 (invalid or repeated values use 30). The data comes from `getAnalytics(days())`; the page keeps the Most liked / Most viewed tab in a local signal.

**States.** Period 7, 30 or 90 days; top-post tab Most liked or Most viewed.

**Transitions.**

| From | Event | To | Guard | Writer |
|---|---|---|---|---|
| current period | choose 7, 30 or 90 days | new period and analytics query | only `ANALYTICS_PERIODS` links are offered | period link in `AnalyticsPage` |
| liked / viewed | select top-post tab | other ranking | the selected data exists; fallback chooses available ranking | local `tab` signal |

**Concurrency.** Changing the query changes the analytics cache key and fetch. The displayed range is derived from the route, not persisted separately.

**Problems.** No additional problem recorded.

## S. Long-lived web state inventory

These values outlive a component or route and are not captured by the machines above:

| State | Where it lives | Lifetime and behavior |
|---|---|---|
| `j-post.sidebar-collapsed` | localStorage, read and written by `createSidebarState` | Per-browser sidebar preference (`"1"` means collapsed). |
| `j-post.first-run-dismissed` | localStorage key exported from `storage.ts` | Per-browser dismissal of the Agenda first-run card. |
| `j-post.drag-hint-seen` | localStorage, used by Calendar | Per-browser record that the calendar drag hint was seen. |
| `j-post.review-name.<link-prefix>` | localStorage, key built in `pages/Review.tsx` from the first 12 token characters | Remembers the reviewer author name per review link on this browser. |
| Calendar clock | `useMinute` timer in `clock.ts` | Updates at the next minute boundary while visible; clears while hidden and on cleanup, then reads the clock on return. |
| Published-toast dedupe | module-level `published` Set in `ui/toast.tsx` | One publication id per copy seen during the session. Never cleared; grows by one id for each newly seen publication, a low-cost session-sized set. |
| Last calendar read | module-level `lastCalendarRead` in `pages/Calendar.tsx` | Keeps the prior publications in memory while a new range loads, scoped to the sorted channel ids; not persisted. |

**Problems.** No additional problem recorded.

## Top problems (by severity)

| # | Sev | Machine | Problem | Evidence |
|---|---|---|---|---|
| 1 | **high** | B | `publishing` never reset after failed or successful schedule; Publish button stuck disabled/spinning | session.ts L279 vs `finally` L374-377; Composer.tsx L101, button.tsx L54 |
| 2 | medium | B | `cancelSeries` runs before `sendPost`, no rollback | session.ts L341 |
| 3 | medium | B | Ctrl/Cmd+Enter bypasses the passed-time guard | session.ts L443 vs PublishButton L170 |
| 4 | medium | H | Reset flow spends the token, then sign-in failure leaves a dead reset form | SignIn.tsx L101-110 |
| 5 | medium | A | Autosave retries forever; `conflict` has no recovery action | autosave.ts L172, L21 |
| 6 | medium | O | Billing gate ignores `canceled`, `incomplete`, post-grace `past_due` | Billing.tsx L114-126 |
| 7 | medium | C | Retry not guarded; double click starts two uploads, orphan asset | composer-media.ts L238 |
| 8 | medium | I | Reconnect clears `busy` before navigation (`leaving=false`) | Accounts.tsx L68-73 |
| 9 | medium | Q | `deletion: "pending"` shown as "Published" | format.ts L202 |
| 10 | medium | B | Composer heading cannot show published/failed/deleted; composer ignores live changes | Compose.tsx L79, L181-229 |
| 11 | medium | N | OAuth outcome URL params never stripped | Accounts.tsx L498-555 |
| 12 | medium | P | Review decision form always live, repeat decisions possible (server check suspected) | Review.tsx L74-236 |
| 13 | medium | L | Enter in the debounce window runs a stale result (suspected) | CommandPalette.tsx L225 |
| 14 | medium | H | No 401/session-revoked handling; offline blip shows sign-in (suspected) | session.ts, App.tsx |
| 15 | medium | F | `writes` counter misses Better Auth calls; stale-bundle reload can interrupt them (suspected) | build.ts L31-44 |
| 16 | medium | K | Five duplicated copies of scheduled/in-flight logic; Retry pending marker shared across copies | PostActions L92-93, L154-156 |
| 17 | medium | G | `loadMore` failures silent | paging.ts |
| 18 | medium | O | DeleteAccount stops at first failure; Feeds 409 has no recovery | DeleteAccount, Feeds `updateFeed` |

Low-severity items are in the sections above.

## E2E reproduction notes

All use the existing local instance + fake network (`e2e/playwright.config.ts`): stub the API route with `page.route` (or the fake network's failure toggle) to return 500/422/409 for the named call, then assert on `aria-busy`, `disabled`, request counts, or reload state. For two-tab cases use two pages of one browser context.
