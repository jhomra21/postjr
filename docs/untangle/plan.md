# Untangle plan (round 2)

Branch `claude/keen-noether-1lmham` at `feeac4b`. Baseline on this commit: `bun run typecheck` passes, `bun run lint` reports 0 warnings on 232 files. The e2e suite was not run for this plan; the numbers below come from reading the code and `rg`. Round 1 of this plan was reviewed in `docs/untangle/review-sol-1.md`; section 5 lists what changed and which review points were kept or rejected, with evidence.

Line counts are as `Read` reports them. Every slice leaves behavior unchanged: same HTTP responses, same SQL predicates and batch boundaries, same UI strings. The slices move, rename, dedupe and delete; none adds a feature or a schema change. The only additions are e2e specs and fake-network behaviors that pin down behavior before a slice touches it.

## 1. Findings

Severity: **H** costs every reader or hides a real risk; **M** costs on every change to the area; **L** small, fix when passing.

| id | area | evidence | problem | why it costs | sev |
|---|---|---|---|---|---|
| F1 | worker/posts.ts | 686 lines; editing and scheduling lines 1–495, deletion lines 497–666 (`KEEPS_POST`, `IN_FLIGHT`, `keepers`, `refusal`, `removePosts`, `deletePost`, `deletePosts`, `finishRequestedDelete`) | Two reasons to change in one module: how a post is saved/scheduled, and how it is deleted | A reader of the save path scrolls past 170 lines of deletion SQL; a change to deletion rules touches the file that owns the mutation-token fence | H |
| F2 | worker import graph | `publisher/consume.ts:10` imports `finishRequestedDelete` from `../posts.ts`; `posts.ts:13` imports `claim` from `./publisher/cron.ts`; `cron.ts:6` imports `./due.ts`; `publications.ts:9` imports `DELETION_GRACE_MS` from `./publisher/due.ts` | The queue consumer imports the post-editing module, which imports the publisher's `cron.ts`. Each import is a module dependency whatever the imported function references internally; the chain `consume → posts → cron → due` exists today. It is not a cycle only because nothing under `publisher/` imports `consume.ts` | One more import (`posts.ts` from `consume.ts`, or `cron.ts` from `posts.ts`) closes a cycle; the module boundaries do not say which direction is allowed | H |
| F3 | worker/http.ts | 570 lines. `startMastodonAt` (158–189) writes `mastodon_instance`; `finishMastodon` (275–310) reads it and decrypts; `disconnect` (362–381) runs a 4-statement batch; `AccountLive` (87–141) runs `api_key` SQL; `describe` (422–449) parses the path by hand | Handlers do SQL, encryption and provider calls themselves. The channel-connect flow (Mastodon and OAuth) is ~200 lines inside the router | Connect logic cannot be reused by the CLI or exercised without the router; a change to the `mastodon_instance` table edits the router; `rotation.ts` already knows `mastodon_instance` columns separately | H |
| F4 | worker/http.ts `finishMastodon` vs `finishOAuth` | 275–310 and 324–347 | Same branch order twice: take state once (279/329), "expired" redirect (281/331, identical text), denied-or-no-code (284/333), provider lookup (286–289 Mastodon app row; 334–336 registry), exchange (291–300/337), `wrongAccount` (303/340), `upsertChannel` (306/343), redirect with `connected`/`reconnected` (308/345). The differences: the expired test (`!saved?.instanceDomain` vs `!saved`), how the exchange call is built, the provider-missing message, and `instanceDomain` on the upsert | Two copies of the callback contract; a fix to one (for example the redirect target) must be repeated. No spec exercises the Mastodon copy: `rg -i mastodon e2e` matches nothing | M |
| F5 | worker/http.ts `describe` | 426 `pathname.split("/").at(-2)!`; 428 repeats the `media_asset` SELECT that `asset()` (400–405) wraps; 431 and 437 both check `2 * 1024 * 1024` | A raw handler re-implements what `asset()` gives it; the limit literal appears twice | A change to the asset lookup or the frame limit must land in three places | M |
| F6 | worker/media.ts | 436 lines: upload (82–138, 307–343), AI description (148–228), stored-video box walk (236–298), snapshot/adapter media (352–435), orphan sweep (370–392) | Five concerns in one file; `findAssets` (345–350) calls `env.DB.prepare` directly while every other query uses `db.ts` | Reading how an image is stored means scrolling past the Gemma prompt | M |
| F7 | worker: alt-text message | `media.ts:66,152,159,224` and `posts.ts:142` | "Every image and video needs alt text." written five times, once as `noAltText()` and four times as literals | A wording change misses one; `alt-text.spec.ts:114` and `draft-alt-text.spec.ts:83` assert the exact text | L |
| F8 | worker: in-flight states | `posts.ts:464` `state IN ('claimed', 'publishing', 'processing', 'unconfirmed')`, `posts.ts:504` `KEEPS_POST` repeats it, `posts.ts:505` `IN_FLIGHT` array repeats it, `posts.ts:375` derives it from `LiveStates` minus `scheduled` | The same set of four states is spelled four ways in one file | A new state is a four-place edit with no compile error for a miss | M |
| F9 | worker: queue batch size | `publications.ts:150` `MAX_BATCH = 100` with `Arr.chunksOf(messages, MAX_BATCH)` (174); `due.ts:55–60` `send()` does `Arr.chunksOf(messages, 100)` | `requestDeletions` re-implements `send()` with a different message shape (`{ body }` wrapped) | Two chunked `sendBatch` loops to keep in step with the Queue limit | L |
| F10 | worker: base64url | `crypto.ts:98 base64url`, `public-media.ts:31–32 toBase64Url/fromBase64Url`, `cursor.ts:11 encodeCursor`, `password.ts:24`, `domain/password.ts:12` | Five hand-rolled base64url encoders | The decoder in `public-media.ts` has no counterpart in `crypto.ts`; a padding bug is fixed in one and stays in four | L |
| F11 | worker/consume.ts naming | `consume.ts:369 deletePost` deletes a *publication* from its network; `posts.ts:560 deletePost` deletes a *post* | Same name, different meaning, one import away | A reader following "deletePost" in the publisher lands on the wrong concept | L |
| F12 | web/pages/Compose.tsx | 999 lines; `Composer` component lines 145–889 (745 lines) holds two stores, ten signals, three element refs and one `StageHandle`; the publish retry loop with its `visibilitychange` promise is 381–486 | One component owns attachment, alt text, canvas placement, copy tabs, publishing with retry, autosave wiring, layout and keyboard shortcuts | Any change to the composer means holding ~20 pieces of state in your head; the retry loop is 100 lines of control flow inside a component | H |
| F13 | web/pages/Compose.tsx `input()` | 350–361 builds the API `Content` from the `Draft`; `compose/draft.ts` has `toDraft`/`toMedia` but not the reverse | The Draft → Content mapping lives in the page; the autosave session's `read` (372) depends on page code. (`PostActions.tsx:83–84` builds a create payload from a saved `Post`, not from a `Draft`; it is not a copy of this mapping) | A new Draft field is added in `draft.ts` and forgotten in the page | M |
| F14 | web: canvas-full message | `Compose.tsx:517,530` and `posts.ts:156` build "The canvas holds N items." | Same user-facing sentence in two apps | Dropped from the slices: sharing it means a new domain export for one sentence; fix incidentally if a slice touches both lines | L |
| F15 | web: error-to-message idiom | 18 sites of `e instanceof Error ? e.message : String(e)` (`PublicationItem.tsx:36,61,101`, `DeletePost.tsx:40,77`, `Compose.tsx:272,539`, …); two sites of the longer form that appends `ApiError.problems` (`Calendar.tsx:233`, `PostActions.tsx:14 messageOf`), byte-identical to each other | No shared helper; the two variants produce different strings on purpose (`PostActions.tsx:13` says why) | Each new component re-derives it | L |
| F16 | web/api.ts | 337 lines: client wrapper (27–50), queries (64–173), `usePages` Solid primitive (175–264), mutation table (266–336). `run` (36) is private and every query and fetcher (89–93, 124–173) calls it | `usePages` (189–260) is a reusable reactive primitive sitting between query definitions and the mutation table; it depends only on `Page<T>` | A reader looking for "what does the web call" scrolls through paging state machinery | M |
| F17 | web: revalidation key lists | `api.ts:274 CONTENT`, `api.ts:280 POST_LIST`, `api.ts:304,315` literal `["publications", "posts"]`, `autosave.ts:100` `["post"]`, `events.ts:7 KEYS` | Two identical literal arrays in `api.ts`. The other lists differ on purpose: `POST_LIST` and `autosave.ts:100` are narrower (api.ts:276–279, autosave.ts:96), `events.ts` is wider. Query names are prefixes (`api.ts:116–119`: revalidating `posts` refreshes `posts-page`), so their spelling is a cache contract, not a constant to centralize | The two literals can drift from each other | L |
| F18 | web/Agenda.tsx + Calendar.tsx | `Agenda.tsx:29–38 toRows` and `Calendar.tsx:30–47 toBlocks` both group publications by `${postId}:${dueAt}` into `{ key, postId, dueAt, text, copies }` | Two copies of the "copies that go out together" grouping | A change to what counts as one row is a two-file edit | M |
| F19 | dead exports | `media.ts:62 UploadProblem` (0 uses), `ui/sheet.tsx SheetFooter` (0 uses), `canvas/camera.ts toScreen` (0 uses), `groups.ts:49 getGroup`, `cursor.ts encodeCursor`/`Cursor`, `oauth.ts OAUTH_STATE_TTL_MS`, `due.ts:15 CLAIM_LIMIT` exported but used only in-file | Unused or needlessly public | Each is a false lead for a reader asking "who calls this" | L |
| F20 | comments: stale | `posts.ts:65` "what savePost wrote" (no `savePost`; `createPost`/`updatePost` write it); `api.ts:291` "Queue enables Schedule" (no Queue page; the Agenda and `PublishButton` do); `process-tree.ts:40` "as the old shell launcher did"; `format.ts:21` "for grouping the queue" | Comments name code that is gone. (`accounts.ts:55–57` is correct: line 60 still removes `renditions/` prefixes, so the comment describes live code; left alone) | A reader greps `savePost` and finds nothing | M |
| F21 | comments: narrating | `db.ts:4–8` restates the function names; `cron.ts:14–18` repeats `claim`'s signature | Doc comments that restate the identifier. (`media.ts:98` carries information: deduplicated by SHA-256, header-only, never resizes; kept. `channels.ts:71` has no comment) | Noise between the comments that carry a reason | L |
| F22 | comments: missing why | `posts.ts:282` `.pipe(Effect.catchTag("NotFound", Effect.die))` in `createPost`; `http.ts:505` `yield* getPublicationDetail(...)` before `Conflict` (it turns an unknown id into 404, unstated); `media.ts:417` `bytes: 0` in `publicMediaUrl` for images | Non-obvious choices without a reason | The next person "fixes" them | M |
| F23 | e2e fixtures | `readFileSync(new URL("../fixtures/…"))` at 50 sites in 38 specs (`rg` above); `PNG` names `landscape.png` in 13 specs and `location.png` in 7 (`schedule-race.spec.ts:15`, `images.spec.ts:6`); `upload`/`uploadVideo`/`uploadClip` helpers in 14 specs with different header policies (`video.spec.ts:94–118` sends missing or invalid headers on purpose; `tiktok.spec.ts:77–85` takes size and duration; `instagram.spec.ts:68–75` takes duration only) | Every spec re-reads fixtures and re-implements `POST /v1/media` | A header change is a 14-file edit; the fixture a name means differs per spec | H |
| F24 | e2e OAuth specs | `x.spec.ts`, `tiktok.spec.ts`, `instagram.spec.ts` each define `startUrl`, `consentAs`, the approved-callback walk, `maintain`; `threads.spec.ts` has a partial copy | The connect-through-the-fake-consent-page walk is copied per network. The publish helpers are *not* equivalent: TikTok publishes atomically with settings (`tiktok.spec.ts:88–95`), X and Instagram create then schedule (`x.spec.ts:73–76`, `instagram.spec.ts:101–104`); `untilRetried` carries an `attemptCount > 0` guard (`tiktok.spec.ts:125–133`); receipt schemas differ per fake | A fourth OAuth network copies the connect walk a fourth time | M |
| F25 | e2e second instances | `restart.spec.ts:7 PORT = 8791`, `key-rotation.spec.ts:20 PORT = 8792`, `prod-guard.spec.ts:40` ports `8792 + index`, `:55,63` 8795–8796; state dirs `.state-restart`, `.state-rotation`, `.state-prod-guard-*`; none honor `E2E_PORT_SHIFT` (`support.ts:20`) or `parallelIndex` (`support.ts:17`) | Fixed ports and state dirs. Two checkouts with different `E2E_PORT_SHIFT` still both bind 8791/8792, and two workers of one run that pick these specs share state dirs. The key-rotation vs prod-guard 8792 overlap is **unproven** as a live collision: prod-guard's 8792 case fails in `alchemy.run.ts:39` before the Worker binds a port (`prod-guard.spec.ts:40–46` asserts `startsLogged === 0`) | `support.ts:19` promises port shifting that these specs break; the state-dir sharing is a real present risk under `fullyParallel: true` | H |
| F26 | e2e second-instance helpers | `restart.spec.ts:11–35`, `key-rotation.spec.ts:26–50`, `prod-guard.spec.ts:21–34` each spawn `start-worker.ts` with their own `start`/`kill`/`stop`; all use `killProcessTree` (fire-and-forget), none awaits `stopProcessTree`; a `stackReady` timeout leaves the child running | Three copies of "spawn an instance, wait for `Done:`, kill the tree" | A fix to startup detection or shutdown lands in one | M |
| F27 | e2e sleeps | `schedule-race.spec.ts:31` 800 ms so the save lands while describe is held; `video.spec.ts:553` 1 s inside `page.evaluate` so playback advances before `currentTime` is read; `x.spec.ts:450` 61 s; `compose-autosave.spec.ts:77,145,279` negative assertions on the idle window; `compose-autosave.spec.ts:316,319` queue a debounce behind a held save (not negative assertions); `alarm.spec.ts:59` 6 s, `async.spec.ts:69` 7 s negative; `pause` helper in 5 race specs | Only the 800 ms race window is a guess about timing: it depends on the Worker reaching the fake within 800 ms. The others wait for durations that are part of the behavior (debounce, playback, a minute of clock) | Flaky under load (the race window) and slow when not (61 s) | M |
| F28 | e2e page keys | `keys.ts:16` drops a key while `dialog[open], [popover=auto]:popover-open` matches (toasts are not in the selector). `agenda-keys.spec.ts:91–92` already waits for the dialog to hide after `Escape`; `history.spec.ts:152–179` presses keys before its `Escape` at 181; `agenda-actions.spec.ts:393–395` presses `w` right after `Escape` on the Filter popover with no wait | One demonstrated gap: a key pressed before a popover has closed is dropped by design | An intermittent "URL did not change" failure at `agenda-actions.spec.ts:396` | L |
| F29 | e2e screenshot paths | `SHOTS`/`shot` defined in `history.spec.ts:20`, `duplicate.spec.ts:25`, `calendar-memory.spec.ts:27`, `agenda-keys.spec.ts:25`, `agenda-actions.spec.ts:42`, all under `docs/design/round-2/built/` | The folder base repeated per spec | A folder rename is a 5-file edit | L |
| F30 | e2e header comments | `history.spec.ts:2`, `duplicate.spec.ts:2`, `calendar-memory.spec.ts:2`, `agenda-keys.spec.ts:2`, `agenda-actions.spec.ts:3` say "(round 2, phase 5)" | Project-phase references in test headers | Say nothing about the behavior under test | L |
| F31 | e2e date helpers | `HOUR`, `dayStart`, `pad`, `dateKey`, `local` defined in `agenda-actions`, `agenda-keys`, `calendar`, `calendar-memory`, `duplicate` | Local-date arithmetic copied per spec | A DST bug is fixed five times | L |
| F32 | quadratic grouping | `Agenda.tsx:34` `rows.set(key, [...(rows.get(key) ?? []), p])`, `Agenda.tsx:43` same for days, `Calendar.tsx:35` same, `groups.ts:44` same for group members | Each append copies the bucket so far: O(n²) in the bucket size on every render (Agenda, Calendar) and every `listGroups` call on the Worker | A workspace with hundreds of copies at one `dueAt`, or a group with many members, pays for the copy on every list; the Worker path counts against the 10 ms CPU budget | M |

## 2. Shared rules for every slice

- Each slice ends with `bun run typecheck`, `bun run lint`, and the named specs (`bun run e2e -- <spec>`); the full suite runs before the branch merges.
- Slices that change a Worker runtime path (S1, S5, S4a, S4b, S9's `groups.ts` part) also run the profiler before and after: `bun e2e/profile/profile.ts prep` once, then `bun e2e/profile/profile.ts run <label> A C D cold warm` on the base commit and on the slice, and `report` for both. The slice attaches both reports; the after-numbers must sit inside the before-run's cold and warm spread. The profiler needs wrangler under `e2e/.state-profile/tools` and ports 4411, 8890, 9339 (`profile.ts:11`), none of which the S14 port blocks use.
- "Haiku high" is for slices whose every move is named here with exact symbols and no open choice. "Sonnet medium" is for slices that still need judgment at the keyboard; the plan says where.
- Diff size counts added **and** deleted lines (`git diff --shortstat`), so a 150-line move is ~300 lines.
- Dead-export removals (F19) and comment edits (F20–F22, F30) ride in the slice that owns the file. No standalone comment or dead-code slice.

## 3. Slices

Three tracks. Slices inside a track are serialized because they share files (named per slice). Tracks run in parallel with each other except where a slice says it must wait for another track.

### Track E (e2e): S14 → S15a → S15b → S15c → S12a → S12b → S13

#### S14. Second instances: non-overlapping ports, indexed state, one launcher (F25, F26) — first, isolated

Files: `e2e/instance.ts` (new), `e2e/support.ts` (export `PORT_SHIFT` and `parallelIndex`, document the port layout), `e2e/specs/restart.spec.ts`, `e2e/specs/key-rotation.spec.ts`, `e2e/specs/prod-guard.spec.ts`, `e2e/process-tree.ts:40` comment (F20).

Port layout, written as a comment in `support.ts` above `PORT_SHIFT`:
- main stack: Worker `8800 + SHIFT + index`, fake `4320 + SHIFT + index` (unchanged, `support.ts:23–28`).
- auxiliary instances: `8900 + SHIFT + index * 10 + slot`, slot 0–9. With at most 8 workers one run occupies `[8800 + SHIFT, 8980 + SHIFT)`; two runs need shifts at least 200 apart, which is the documented `E2E_PORT_SHIFT=200` (`support.ts:19`). The round-1 proposal (`9000 + SHIFT + …`) collided with a shifted run's main stack at 9000; this one does not for any `index < 10`.
- `E2E_WORKERS > 9` is refused in `instance.ts` with a message naming the layout, rather than silently overlapping.

```ts
// e2e/instance.ts
/**
 * A J-Post instance beside the worker's own, for tests that kill, restart or
 * re-key it. Port and state dir follow the worker index and E2E_PORT_SHIFT so
 * two workers, or two checkouts, never share one. `stage` is passed through
 * untouched: prod-guard needs the literal "prod" (alchemy.run.ts:39 tests
 * equality).
 */
export interface Instance {
  readonly port: number
  readonly base: string          // http://localhost:<port>
  readonly state: string         // `.state-<label>-<index>`, relative to e2e/ as start-worker.ts expects
  /** Spawns start-worker.ts and waits for one more `Done:` than before. On a timeout the child is stopped and the error rethrown. */
  readonly start: (o: { stage: string; env?: Record<string, string>; keep?: boolean }) => Promise<ChildProcess>
  /** SIGKILL for the instance and everything it started: a simulated crash. Awaits stopProcessTree so the port is free when it resolves. */
  readonly stop: (child: ChildProcess) => Promise<void>
  /** Starts without waiting for readiness: for a start that must fail (prod-guard). Returns the dev.log path. */
  readonly spawnOnly: (o: { stage: string; env?: Record<string, string> }) => { child: ChildProcess; log: string }
}
export const instance = (label: string, slot: number): Instance
```

Per spec:
- `restart.spec.ts`: `instance("restart", 0)`, stage `e2e-restart-${index}`; `start({ keep })` replaces lines 11–30; `stop` replaces `kill`; `BASE` becomes `inst.base`.
- `key-rotation.spec.ts`: `instance("rotation", 1)`, stage `e2e-rotation-${index}`; the `.master-key`/`.previous-master-key` writes stay in the spec (they are the test), using `inst.state`.
- `prod-guard.spec.ts`: three leak cases take slots 2–4 with `spawnOnly({ stage: "prod", env })`; the clean case slot 5 with `start({ stage: "prod", env: NONE })`; the other-stage case slot 6 with `start({ stage: \`e2e-prod-guard-${index}\`, env })`. The literal `"prod"` stays on four of the five; `FAKE_PROVIDER_URL: "http://127.0.0.1:4311"` in the other-stage case stays (it is never contacted).
- Every `start` is inside `try { … } finally { await inst.stop(child) }`; `start` itself stops the child and removes nothing else if `stackReady` times out (the state dir keeps `dev.log` for the failure report).
- `.gitignore` is not touched: line 9 `e2e/.state*/` already matches the new names.
- `playwright.config.ts:22` `baseURL: "http://localhost:8800"` is overridden by the `test` fixture for every spec; replace it with a comment saying so, or delete it. Decide at implementation: delete if no spec reads `baseURL` outside the fixture (`rg "baseURL" e2e/specs` shows them all taking it from the fixture).

Risks: `start-worker.ts:13` resolves the state dir relative to `e2e/`; keep passing a relative name. `stopProcessTree` (`process-tree.ts:36`) is the awaited form; `killProcessTree` (`:25`) stays for callers that need a synchronous kill, if any remain.

Verify: `restart.spec.ts`, `key-rotation.spec.ts`, `prod-guard.spec.ts` alone; then those three with `E2E_WORKERS=3` so they run concurrently; then the full suite in two terminals, one with `E2E_PORT_SHIFT=200`, to show no collision. Grep: `rg "PORT = \d{4}|localhost:87|localhost:88|localhost:89" e2e/specs` returns nothing; `rg "killProcessTree" e2e/specs` returns nothing.

Worker: Sonnet medium (the prod-guard split between `spawnOnly` and `start` needs reading the spec's assertions). ~320 lines changed.

#### S15a. Schedule race: an arrival event and a release gate in the fake (F27 part 1) — after S14

Today (`schedule-race.spec.ts:27–31`) the spec sets `describeDelayMs: 3000` and sleeps 800 ms hoping the schedule's describe call is in flight. `receiptsFor` cannot observe it: it filters by handle (`support.ts:188–191`) and describe calls carry none, and the fake writes the receipt after the delay (`fake-provider.ts:261–264`).

Files: `e2e/fake-provider.ts`, `e2e/support.ts`, `e2e/specs/schedule-race.spec.ts`.

Fake: a hold scoped by an id the test chooses, so another test's describe (none runs concurrently in one worker, but the scope makes that explicit):
- `Behavior` gets `describeHold?: string` (an id; absent or empty means no hold).
- On `POST /describe` (line 257), before the existing delay: if `fallback.describeHold`, push `{ id: fallback.describeHold, arrivedAt: Date.now() }` onto `heldDescribes` and `await` a promise stored under that id. The receipt and `descriptions` entry stay where they are (after).
- `GET /__describe/held?id=<id>` answers `{ count }` of arrivals under the id.
- `POST /__describe/release { id }` resolves every promise under the id and answers `{ released }`.
- `POST /__reset` releases every held promise.

Support: `holdDescribe(request, id)`, `describeArrived(request, id)` (an `expect.poll` on the count ≥ 1), `releaseDescribe(request, id)`.

Spec: replace lines 27–43 with: set the hold; start `racing`; `await describeArrived(request, id)`; send the save and assert 200 and `revision + 1`; `await releaseDescribe(request, id)`; `await racing` is 409; `finally` releases and clears the hold. The release happens well inside the Worker's `FAKE_PROVIDER_TIMEOUT_MS` (6000 ms, `start-worker.ts:62`), so the 409 is the token check in `schedulePost` (`posts.ts:397–406`), not a provider timeout; assert the 409 body does not mention a timeout.

Verify: `bun run e2e -- --repeat-each 5 schedule-race.spec.ts`; `alt-text.spec.ts` and `draft-alt-text.spec.ts` (describe path unchanged when no hold is set). Grep: `rg "setTimeout\(resolve, 800\)" e2e/specs` returns nothing.

Worker: Sonnet medium. ~90 lines.

#### S15b. Playback wait, shared `pause`, one popover wait (F27 part 2, F28) — after S15a

Files: `e2e/specs/video.spec.ts:550–556`, `e2e/support.ts`, the five race specs that define `pause` (`stale-verdict:16`, `refresh-race:15`, `publish-save-race:19`, `post-fence:19`, `channel-check-race:16`), `e2e/specs/agenda-actions.spec.ts:393–395`.

- `video.spec.ts:553`: the 1 s waits for playback to advance. Replace with waiting on the element: `await new Promise(r => element.addEventListener("timeupdate", function f() { if (element.currentTime > 0.5) { element.removeEventListener("timeupdate", f); r() } }))` inside the same `evaluate`, bounded by Playwright's evaluate timeout. The assertions at 558–559 stay.
- `pause(ms)` moves to `support.ts` with the comment: "Only for negative assertions: the test says nothing should happen within `ms`." The five specs import it. `compose-autosave.spec.ts`, `alarm.spec.ts:59`, `async.spec.ts:69` keep their waits: `compose-autosave.spec.ts:316,319` queue a debounce behind a held save and must outlast `IDLE_MS` (800 ms in `compose/autosave.ts`); the others assert absence. Add one comment to each site that names the duration it outlasts, if it has none.
- `agenda-actions.spec.ts:393–395`: after `Escape` on the Filter popover, `await expect(page.locator("[popover=auto]:popover-open, dialog[open]")).toHaveCount(0)` before pressing `w`. Through a `keysFree(page)` helper in `support.ts` that uses the selector from `keys.ts:16`. `agenda-keys.spec.ts:92` already waits; `history.spec.ts` presses no key after an `Escape` before 181; neither changes.

Verify: `video.spec.ts`, `agenda-actions.spec.ts --repeat-each 3`, the five race specs. Grep: `rg "const pause =" e2e/specs` returns nothing.

Worker: Haiku high. ~60 lines.

#### S15c. X duplicate test without the 61 s sleep (F27 part 3) — after S15b

`x.spec.ts:449–450` sleeps 61 s so the first post is older than `SKEW_MS` (`packages/providers/src/x.ts:77`, 60 000 ms) when the repeat's reconciliation calls `recent` with `start_time = attempt − SKEW_MS` (`x.ts:362–366`). The minute separates an old post from the search window; it is not a timed duplicate rule in the fake.

Change: the fake X gains a per-handle `backdateMs` behavior applied to the `created_at` of the next post it creates. The spec sets `backdateMs: 61_000` before the first `publishNow`, clears it, then publishes the repeat without sleeping. Two assertions replace the one at 451–454 so a faster fake cannot hide a reconciliation bug:
1. the repeat is `unconfirmed` with `errorMessage` containing "duplicate" and `attemptCount === 1` (as today);
2. the fake's receipt for the repeat's `recent` call (X timeline read) carries a `start_time` later than the first post's backdated `created_at`: read it from the receipts and compare, so the test shows the first post lay outside the window.

Find the fake's X routes with `rg "created_at|/2/users" e2e` before editing; the receipt for the timeline read may need the `start_time` query added to it.

Verify: `x.spec.ts --repeat-each 2`. Grep: `rg "61_000" e2e/specs` returns nothing.

Worker: Sonnet medium. ~50 lines.

#### S12a. Fixtures, dates, screenshot base, headers (F23 part 1, F29, F30, F31) — after S15c

Files: `e2e/fixtures.ts` (new), `e2e/dates.ts` (new), `e2e/support.ts` (`designShot`), every spec in the `rg "readFileSync\(new URL\(\"\.\./fixtures/" e2e/specs` list.

`fixtures.ts` exports one constant per file, named after the file, so a spec says which image it means: `LANDSCAPE_PNG`, `LOCATION_PNG`, `LOCATION_JPG`, `LOCATION_GIF`, `SQUARE_JPG`, `TALL_JPG`, `CLIP_MP4`, `LARGE_SQUARE_WEBM`, plus `fixture(name)` for the four specs that pick by name (`x.spec.ts:32`, `instagram.spec.ts:32`, `canvas-phone.spec.ts:20`, `canvas-drag.spec.ts:22`). `location.spec.ts:29 source(extension)` stays: it compares bytes of its own files. `video.spec.ts:327` (mediabunny bundle) stays.

Per spec the local `const PNG = …` is replaced by an import of the constant for the same file; the identifier used in the spec body may stay `PNG` through `import { LOCATION_PNG as PNG }` to keep the diff to the import line, or be renamed; prefer the rename when the spec is under 200 lines.

`dates.ts`: `HOUR`, `DAY`, `pad`, `dateKey`, `dayStart`, `local` from the five specs in F31, after confirming the five bodies are identical (`rg -A3 "const dayStart" e2e/specs`); a spec whose copy differs keeps its own and the difference is noted in the slice's PR.

`designShot(page, folder, name, fullPage = false)` in `support.ts` with base `docs/design/round-2/built/`; the five F29 specs pass their folder. In the same five specs drop "(round 2, phase 5)" from the header comments (F30), keeping the rest.

Verify: every touched spec. Grep: `rg "readFileSync\(new URL\(\"\.\./fixtures/" e2e/specs` returns only `location.spec.ts`; `rg "round 2, phase 5" e2e` returns nothing.

Worker: Haiku high. ~250 lines.

#### S12b. Upload helpers that keep the malformed requests malformed (F23 part 2) — after S12a

Files: `e2e/fixtures.ts`, the 14 specs with an `upload`/`uploadVideo`/`uploadClip` helper.

```ts
// e2e/fixtures.ts
/** Uploads an image and decodes the Media it answers; fails the test on any other status. */
export const uploadImage = (request, data: Buffer, mime: string): Promise<Media>
/** Uploads a video with the three x-media-* headers spelled out by the caller; no defaults, so a spec that omits one is sending a malformed request on purpose through uploadRaw instead. */
export const uploadVideo = (request, data: Buffer, facts: { width: number; height: number; durationMs: number }, mime = "video/mp4"): Promise<Media>
/** The raw response, for specs that assert a refusal or read headers. */
export const uploadRaw = (request, data: Buffer, headers: Record<string, string>): Promise<APIResponse>
```

Mapping rules (written into the PR as a table, one row per replaced helper): a helper that asserts `ok()` and returns the id or Media → `uploadImage`/`uploadVideo` with its headers copied literally (`640, 360, 3000` where the spec said so; `tiktok.spec.ts:77` keeps its size and duration parameters by passing them through); a call that sends a wrong or missing header (`video.spec.ts:94–118`, `upload-limit.spec.ts`, `images.spec.ts:37`, `location.spec.ts`) → `uploadRaw` with the same headers. No default header is added anywhere: a diff line that adds an `x-media-*` header a spec did not send is a bug in the slice.

Verify: every touched spec; `rg "x-media-width" e2e/specs` afterwards lists only `uploadRaw` calls and `fixtures.ts`.

Worker: Haiku high. ~300 lines.

#### S13. The OAuth connect walk, once (F24) — after S12b

Files: `e2e/oauth.ts` (new); `x.spec.ts`, `tiktok.spec.ts`, `instagram.spec.ts`, `threads.spec.ts`, and `refresh-race.spec.ts`, `multi-account.spec.ts`, `accounts.spec.ts` where they define the same walk.

Moves only the connect walk: `startUrl(request, network)`, `consentAs(page or request, handle, …)`, the approved-callback follow, and `connectVia(request, network, handle)` returning the channel id, plus `maintain(request)` if the three copies are identical (`rg -A4 "const maintain" e2e/specs` first). Stays per spec, by name: `publishNow` (atomic with settings for TikTok vs create-then-schedule for X and Instagram), `untilRetried` (the `attemptCount > 0` guard), `receipts`/`Sent`/`XPost` schemas, every refusal and negative-callback test. A refusal test that today walks the consent page by hand and asserts the error redirect keeps its hand-written walk; `connectVia` asserts success and is not used there.

Verify: the seven specs. Grep: `rg "const (startUrl|consentAs) =" e2e/specs` returns nothing; `rg "const publishNow =" e2e/specs` still lists `x`, `tiktok`, `instagram`.

Worker: Haiku high (the list of what moves is closed; a copy that differs stays). ~180 lines.

### Track W (worker): S1 → S5 → S3a → S3b → S2a → S4a → S4b → (S2b → S2c after Track E's S15a)

#### S1. Move post deletion out of `posts.ts`, below the publisher (F1, F2, F8, F11, F20, F22)

Goal: `posts.ts` owns saving and scheduling; `post-deletion.ts` owns deletion and imports nothing from `posts.ts` or `publisher/`; the publisher imports deletion, not editing.

Resulting import directions: `http.ts → posts.ts, post-deletion.ts`; `posts.ts → publisher/cron.ts, publications.ts`; `publisher/consume.ts → post-deletion.ts`; `post-deletion.ts → publications.ts, db.ts, env.ts, events.ts, @j-post/domain`. `post-deletion.ts` does not import `posts.ts` (that would re-create `consume → posts → cron`), and `posts.ts` does not import `post-deletion.ts`.

Files:
- `packages/domain/src/publication.ts`: beside `LiveStates`, `export const InFlightStates: ReadonlySet<PublicationState> = new Set(["claimed", "publishing", "processing", "unconfirmed"])` with the comment "Live and not merely waiting: a post with one of these cannot be edited or deleted."
- `apps/worker/src/publications.ts`: `export const IN_FLIGHT_SQL = [...InFlightStates].map((s) => \`'${s}'\`).join(", ")` next to `DELETABLE`/`ON_UNDELETABLE`, which are built the same way. Order stays `claimed, publishing, processing, unconfirmed`.
- `apps/worker/src/post-deletion.ts` (new): lines 497–666 of `posts.ts` moved: `KEEPS_POST` (now `(state IN (${IN_FLIGHT_SQL}) OR …)`), `publishing`, `keepers`, `refusal` (uses `InFlightStates.has(p.state)`), `isForeignKeyFailure`, `removePosts`, `deletePost`, `DeletePostResult`, `deletePosts`, `finishRequestedDelete`. The `IN_FLIGHT` array is deleted. The two `yield* postRow(workspaceId, postId)` calls (`deletePost:562` existence check; `deletePosts` uses its own `found` SELECT at 588) become a local `const mustExist = (workspaceId, postId) => first<{ id: string }>("SELECT id FROM post WHERE workspace_id = ?1 AND id = ?2", workspaceId, id).pipe(Effect.filterOrFail(Predicate.isNotNull, () => new NotFound({ message: "Post not found." })))`: same SQL predicate, same error and message as `postRow` (`posts.ts:75–78`), narrower columns.
- `apps/worker/src/posts.ts`: delete 497–666; line 464 uses `${IN_FLIGHT_SQL}`; `busy()` (374–375) becomes `pubs.find((p) => (!channelIds || channelIds.has(p.channelId)) && InFlightStates.has(p.state))`, which is the same set as `LiveStates minus scheduled` (confirm by reading `LiveStates`). Comment at 65: "what savePost wrote" → "what createPost and updatePost wrote" (F20). Above line 282's `.pipe(Effect.catchTag("NotFound", Effect.die))` add a one-line reason after reading `createPost` and `changedPost` (F22); if the reason is not clear from the code, leave the line alone and say so in the PR.
- `apps/worker/src/publisher/consume.ts:10`: import `finishRequestedDelete` from `../post-deletion.ts`; rename the local `deletePost` (369) to `deleteFromNetwork` (F11).
- `apps/worker/src/http.ts`: import `deletePost`, `deletePosts` from `./post-deletion.ts`.

Risks: the SQL predicates must stay equal; whitespace is not a contract (the partial indexes in `migrations/0003_async.sql:67–69` have their own predicates and are not affected by how this `IN (...)` is spelled). Batch boundaries in `removePosts` and `deletePosts` stay as they are.

Verify: `post-deletion.spec.ts`, `deletion.spec.ts`, `account-deletion.spec.ts`, `publish-save-race.spec.ts`, `post-fence.spec.ts`, `compose-autosave.spec.ts`, `agents.spec.ts`, `parity.spec.ts`; profiler A, C, D cold/warm. Grep: `rg "from \"\.\./posts\.ts\"" apps/worker/src/publisher` returns nothing; `rg "from \"\./posts\.ts\"" apps/worker/src/post-deletion.ts` returns nothing; `rg "'claimed', 'publishing', 'processing', 'unconfirmed'" apps packages` returns nothing.

Worker: Haiku high. ~400 lines (170 moved = 340, plus edits).

#### S5. One queue `send`, one base64url (F9, F10, F19 part) — after S1

Files: `apps/worker/src/publisher/messages.ts`, `apps/worker/src/publisher/due.ts`, `apps/worker/src/publications.ts`, `apps/worker/src/crypto.ts`, `apps/worker/src/public-media.ts`, `apps/worker/src/cursor.ts`.

- `messages.ts` (types only today, no imports) gains `/** A Queue sendBatch takes at most this many messages. */ export const QUEUE_BATCH = 100`. `due.ts:57` uses it. `publications.ts:150` becomes `export const MAX_BATCH = QUEUE_BATCH` with its comment ("Most ids one request may name: one queue batch"). `due.ts` does not import `publications.ts` (`publications.ts:9` already imports `due.ts`).
- `publications.ts:171–177`: `yield* send(rows.map((r) => ({ kind: "delete" as const, channelId: r.channel_id, publicationId: r.id })))` from `./publisher/due.ts`; the local `chunksOf` loop and the `Arr` import go if unused.
- `crypto.ts` exports `fromBase64url` beside `base64url`; `public-media.ts:31–32` and `cursor.ts:11` use the pair. `apps/worker/src/password.ts:24` and `packages/domain/src/password.ts:12` stay (the domain package cannot import the worker; both encode a stored format).
- F19: drop `export` from `CLAIM_LIMIT` (`due.ts:15`), `encodeCursor` and `Cursor` (`cursor.ts`) after `rg` shows no other user.

Verify: `deletion.spec.ts`, `post-deletion.spec.ts`, `list-paging.spec.ts`, `threads.spec.ts`, `instagram.spec.ts`; profiler A, C cold/warm. Grep: `rg "chunksOf" apps/worker/src` returns only `due.ts`; `rg "replaceAll\(\"\+\", \"-\"\)" apps/worker/src` returns only `crypto.ts`.

Worker: Haiku high. ~60 lines.

#### S3a. Pin the describe frame branches with a spec (F5 prerequisite) — after S5

A new `e2e/specs/describe-frame.spec.ts` (new file, so it does not collide with Track E's edits to `alt-text.spec.ts`). Each case uploads an image (and a video) with `request.post("/v1/media", …)` inline, as the specs do today, and calls `POST /v1/media/:id/describe`:
1. body with `content-type: text/plain` on an image asset → the body is ignored and the stored image is described (200, `alt` from the fake);
2. the same on a video asset → 422 "Every image and video needs alt text." (`media.ts:152`: a video with no frame);
3. `content-type: image/jpeg` with a body that is not a JPEG → 422 "Send a JPEG frame.";
4. `content-length` header above 2 MiB → 422 "Description frames must be 2 MB or smaller." before the body is read (send a small body with a large declared length if Playwright allows; otherwise send 2 MiB + 1 of real bytes and accept that the check at 431 or 437 answers; the message is the same);
5. a JPEG frame over 2 MiB with a matching content-length → the same 422;
6. an unknown asset id with a malformed frame → 404 Media not found, proving the asset lookup runs before frame validation;
7. a valid JPEG frame on a video asset → 200.

Verify: the new spec passes on the base commit, three times. Worker: Sonnet medium (cases 4 and 5 need checking what the client sends). ~120 lines added.

#### S3b. `describe` uses `asset()` and one frame reader (F5, F22) — after S3a

Files: `apps/worker/src/http.ts:422–449`, `apps/worker/src/media.ts`.

```ts
// apps/worker/src/media.ts, beside describeAsset
export const MAX_FRAME_BYTES = 2 * 1024 * 1024

/**
 * The JPEG frame a describe request carries, or undefined when its body is not
 * declared image/jpeg (such a body is ignored, not refused). Checked in this
 * order, as the handler always has: declared length, actual length, JPEG magic.
 */
export const readFrame = (request: Request): Effect.Effect<Uint8Array<ArrayBuffer> | undefined, Invalid>
```
`readFrame` holds lines 431–439 verbatim with the two literals replaced by `MAX_FRAME_BYTES`. The handler becomes: `const row = yield* asset(id)` (asset lookup first, as at 428), `const input = yield* readFrame(request)`, then the language line and the `describeAsset` call unchanged. The path parse at 426 stays unless `handleRaw` exposes `params` in this Effect version (check `HttpApiBuilder.handleRaw`'s signature in `node_modules/effect`; if it does, use `params.id`).

F22: above `http.ts:505` add `// A row that exists but is not unconfirmed answers 409; one that does not exist answers 404 through getPublicationDetail.`

Verify: `describe-frame.spec.ts`, `alt-text.spec.ts`, `draft-alt-text.spec.ts`, `video.spec.ts`, `images.spec.ts`, `upload-limit.spec.ts`. Grep: `rg "2 \* 1024 \* 1024" apps/worker/src/http.ts` returns nothing.

Worker: Haiku high. ~50 lines.

#### S2a. Pull the connect flow out of `http.ts`, verbatim (F3, F19 part) — after S3b

Files: `apps/worker/src/connect.ts` (new), `apps/worker/src/channels.ts`, `apps/worker/src/http.ts`, `apps/worker/src/oauth.ts` (drop `export` from `OAUTH_STATE_TTL_MS` if `rg` shows no other user).

Moves, each verbatim:
- `http.ts:145–225` → `connect.ts`: `mastodonRedirect`, `oauthRedirect`, `connectFailed`, `startMastodonAt`, `startOAuthFor`, `wrongAccount`.
- `http.ts:276–309` body → `connect.ts` `export const finishMastodonConnect = (workspaceId: string, query: { state: string; code?: string; error?: string }) => Effect.Effect<Outcome, never, R>` where `type Outcome = { readonly connected: string } | { readonly reconnected: string } | { readonly error: string }`; each `back({...})` becomes `return { ... }`. The handler becomes `Effect.map(finishMastodonConnect(workspaceId, query), toAccountsRedirect)` with `const toAccountsRedirect = (o: Outcome) => HttpServerResponse.redirect(\`/accounts?${new URLSearchParams(o)}\`)` in `http.ts`.
- `http.ts:325–346` body → `connect.ts` `finishOAuthConnect(workspaceId, network: typeof OAuthNetwork.Type, query)`, same treatment.
- `http.ts:366–379` (the `disconnect` batch) → `channels.ts` `export const disconnectChannel = (channelId: string)`; the handler keeps the `getChannel … orNotFound` line and calls it.
- `R` is whatever the moved bodies need (`CurrentWorkspace` is read by the handler and passed in, so the functions take `workspaceId`).

Not in this slice: no shared callback body, no behavior change. The query keys `connected`, `reconnected`, `error` are what `Accounts.tsx` reads; they are unchanged by construction.

Verify: `accounts.spec.ts`, `multi-account.spec.ts`, `x.spec.ts`, `tiktok.spec.ts`, `instagram.spec.ts`, `threads.spec.ts`, `refresh-race.spec.ts`, `channel-check-race.spec.ts`, `stale-verdict.spec.ts`, `tenants.spec.ts`. Grep: `rg "mastodon_instance|HttpServerResponse.redirect\(\`/accounts" apps/worker/src/http.ts` returns only `toAccountsRedirect`.

Worker: Haiku high. ~420 lines (mostly moved).

#### S2b. A fake Mastodon server and a Mastodon connect spec (F4 prerequisite) — after S2a and after Track E's S15a (both edit `fake-provider.ts`)

The fake network has no Mastodon routes and no spec connects a Mastodon channel (`rg -i mastodon e2e` matches nothing), so the callback at `http.ts:275–310` runs untested today. Before deduplicating it:
- `e2e/fake-provider.ts` (or a new `e2e/fake/mastodon.ts` if the file's existing per-network modules are split that way; check how `threads` is wired at line 210): `POST /api/v1/apps` (register), `GET /oauth/authorize` (consent page that redirects to the callback with a code), `POST /oauth/token`, `GET /api/v1/accounts/verify_credentials`, `GET /api/v1/instance` (limits). The Worker reaches the domain through `FAKE_PROVIDER_URL`; read `packages/providers/src/mastodon*.ts` and `apps/worker/src/rotation.ts` to see how the domain is turned into a base URL in e2e.
- `e2e/specs/mastodon.spec.ts`: connect, reconnect same account, reconnect wrong account (the `wrongAccount` message), expired state (the "sign-in link expired" redirect), denied consent, a second account on the same server (`promptLogin`, `http.ts:179–188`).

Worker: Sonnet medium. ~300 lines added.

#### S2c. One callback body for Mastodon and OAuth (F4) — after S2b

File: `apps/worker/src/connect.ts`.

```ts
/** What the callbacks share once the state is taken: refuse denial, exchange, refuse a wrong account, upsert. */
const finishConnect = (o: {
  readonly workspaceId: string
  readonly network: Network
  readonly label: string
  readonly saved: { readonly channelId: string | null; readonly verifier: string }   // takeState's success value with instanceDomain already checked by the caller (oauth.ts:49)
  readonly query: { readonly code?: string | undefined; readonly error?: string | undefined }
  /** Built by the caller with the code and verifier it holds; fails with the provider's message. */
  readonly exchange: (code: string) => Effect.Effect<Exchanged, { readonly message: string }, R>
  readonly instanceDomain?: string
}): Effect.Effect<Outcome, never, R>
```
where `Exchanged` is the success type both `exchangeCode` (Mastodon) and `registry.get(network).oauth.exchange` return today (read both signatures and name the common type; if they differ, map the Mastodon one in the caller). Branch order inside `finishConnect`: denied or no code → `{ error: \`${label} did not grant access.\` }` (Mastodon's text is "Mastodon did not grant access.", which is `label` for Mastodon: confirm `rulesFor("mastodon").label === "Mastodon"`); exchange; failure → `{ error: \`${label} refused the connection: ${message}\` }`; `wrongAccount`; `upsertChannel({ workspaceId, network, ...exchanged, instanceDomain })`; `{ [saved.channelId ? "reconnected" : "connected"]: row.id }`.

Stays per callback, before `finishConnect`: `takeState` and the expired check (`!saved?.instanceDomain` for Mastodon, `!saved` for OAuth; same message), the Mastodon app row read and secret decrypt (`http.ts:286–295` today), and the OAuth "not set up for" check (`334–336`). Each callback then returns `finishConnect({...})`.

Verify: `mastodon.spec.ts`, plus S2a's list. Grep: `rg "refused the connection" apps/worker/src` returns one site.

Worker: Sonnet medium. ~80 lines.

#### S4a. `describe.ts` and the alt-text constant (F6 part 1, F7, F19, F22) — after S2a

Files: `apps/worker/src/describe.ts` (new), `apps/worker/src/media.ts`, `apps/worker/src/posts.ts`, `apps/worker/src/http.ts`, `packages/domain/src/api.ts`.

- `media.ts` exports what the description needs and already has: `streamOf` (53), `problem` (64), `fetchObject` (394), `AssetRow`. The import direction is `describe.ts → media.ts` only; `media.ts` imports nothing from `describe.ts` (grep after).
- `describe.ts`: `describeAsset` (148–228), `base64`, `noAltText`, `readFrame`, `MAX_FRAME_BYTES` (from S3b), moved verbatim. `posts.ts:12` and `http.ts` import `describeAsset`/`readFrame` from `./describe.ts`.
- `packages/domain/src/api.ts`, beside `LIMITS`: `export const NO_ALT_TEXT = "Every image and video needs alt text."`. `posts.ts:142`, `describe.ts` (four sites) use it.
- `findAssets` (345–350) uses `all<AssetRow>(…)` from `db.ts`.
- Delete `UploadProblem` (62).
- F22: at `media.ts:417` add `// Images are streamed whole; only video links carry a size, for the Range answer.` after confirming in `public-media.ts:69`.

Verify: `images.spec.ts`, `video.spec.ts`, `alt-text.spec.ts`, `draft-alt-text.spec.ts`, `describe-frame.spec.ts`; profiler C cold/warm. Grep: `rg "Every image and video needs alt text" apps packages` returns only `packages/domain/src/api.ts`; `rg "env\.DB\.prepare" apps/worker/src` returns only `db.ts` and `auth.ts`; `rg "describe\.ts" apps/worker/src/media.ts` returns nothing.

Worker: Haiku high. ~200 lines.

#### S4b. `video-upload.ts` (F6 part 2) — after S4a

Files: `apps/worker/src/video-upload.ts` (new), `apps/worker/src/media.ts`.

Moves `CONTAINER_START`, `MAX_TOP_LEVEL_BOXES`, `boxLength`, `rangeOf`, `storedVideoHasLocation`, `stripStoredVideo` (236–298) verbatim; `storeVideo` stays in `media.ts` and imports them. Direction: `media.ts → video-upload.ts`; `video-upload.ts` imports `env.ts` only if the moved code already uses `env` (check: `rangeOf` reads R2 ranges through `fetchObject`? if so, `fetchObject` moves too or is passed in; decide by reading, and record the choice in the PR).

The orphan sweep (`sweepOrphanMedia`, 370–392) stays in `media.ts`: `media-sweep.ts` is imported by `e2e/check-migrations.ts:9` without a Worker and must keep holding SQL only; moving 23 lines of execution into a third file buys nothing.

Verify: `video.spec.ts`, `location.spec.ts`, `media-cleanup.spec.ts`, `migrations.spec.ts`; profiler C cold/warm. Grep: `rg "media-sweep" apps/worker/src e2e` unchanged from base.

Worker: Haiku high. ~140 lines.

### Track B (web): S6 → S8a → S8b → S7 → S9

#### S6. `compose/draft.ts` owns Draft → Content; `compose/publish.ts` owns the retry (F12 part 1, F13)

Files: `apps/web/src/compose/draft.ts`, `apps/web/src/compose/publish.ts` (new), `apps/web/src/pages/Compose.tsx:350–361, 381–486`.

- `draft.ts`: `export const toContent = (draft: Draft): Content` (the body of `input()`, 350–361). Compose's `input` becomes `() => toContent(draft)`; the autosave `read` (372) is unchanged.
- `publish.ts`:
```ts
/** Resolves when the page is visible, or rejects with the signal's reason. */
export const whenVisible = (signal: AbortSignal): Promise<void>

/**
 * Sends a create or update with the session's revision as read before each
 * attempt. A publish whose request got no answer is sent again, up to three
 * times, after the page is visible: Safari suspends requests while hidden.
 * HTTP errors are not retried; a save without a schedule is not retried.
 * `signal` only ends the visibility wait and skips the result after the
 * composer is gone; it is not passed to the request, so a response that
 * lands after cleanup still updates the session (adopt runs before the
 * aborted check, as at Compose.tsx:424–426).
 */
export const sendPost = (o: {
  readonly id: string
  readonly payload: Content & { readonly schedule?: { readonly channelIds: NonEmptyReadonlyArray<string>; readonly dueAt?: number } }
  readonly session: Pick<Session, "revision" | "adopt">
  readonly signal: AbortSignal
}): Promise<{ readonly post: Post; readonly created: boolean } | undefined>   // undefined when aborted before the result could be used
```
`created` is `revision === null` as read before the successful attempt: `Compose.tsx:441–442` branch on it after the send, and `session.adopt` has already changed the revision by then, so the function must return it.
- `Compose.tsx` `save()`: lines 381–409 unchanged (validation, `payload` captured before the lock); `const unlock = await session.lock()`; `try { const sent = await sendPost({...}); if (!sent) return; toast and navigate branches from 428–442 using `sent.post` and `sent.created` } catch (e) { 475–481 unchanged } finally { unlock(); setBusy(false) }`.

Risks: `attempt >= 3`, the `!schedule` and `NetworkError` conditions (445), and the `visible()` call-before-wait at 469 move unchanged. `whenVisible` registers `abort` with `{ once: true }` and removes both listeners on either path, as 451–468 do.

Verify: `atomic-publish.spec.ts` (mandatory: it covers the retry), `publish.spec.ts`, `compose-autosave.spec.ts`, `scheduled-autosave.spec.ts`, `publish-save-race.spec.ts`, `toast.spec.ts`, `input-bounds.spec.ts`, `contract.spec.ts`. Grep: `rg "visibilitychange" apps/web/src/pages` returns nothing.

Worker: Sonnet medium. ~220 lines.

#### S8a. `usePages` as its own primitive (F16) — after S6

Files: `apps/web/src/paging.ts` (new), `apps/web/src/api.ts`.

Moves `Page<T>` (82–85), `Pages<T>` (175–180) and `usePages` (182–260) verbatim into `paging.ts`, which imports only `solid-js`. `api.ts` imports `Page`, `usePages` from it and re-exports `Page` and `Pages` so pages that import them from `api.ts` keep working (or their imports are updated; `rg "Page\b|Pages\b" apps/web/src --type ts -l` first). `toPage` (87, reads `NEXT_CURSOR`), `fetchPosts`, `fetchPublications`, `readAll`, every `query(...)` and `usePostPages`/`usePublicationPages` stay in `api.ts`: they need the private `run` (36) and are needed by the retained queries (124–173), so moving them would split `run` from its callers or create `api ↔ paging` imports. Every query name is unchanged, including `posts-page`, `publications-page`, `publications-all`.

Verify: `list-paging.spec.ts`, `lists.spec.ts`, `history.spec.ts`, `agenda.spec.ts`. Grep: `rg "createSignal|createEffect|untrack" apps/web/src/api.ts` returns nothing.

Worker: Haiku high. ~180 lines.

#### S8b. `messageOf`, one list constant, one comment (F15, F17, F20) — after S8a

Files: `apps/web/src/api.ts`, the 18 sites listed under F15, `apps/web/src/components/PostActions.tsx:14`, `apps/web/src/pages/Calendar.tsx:233`.

- `api.ts` exports `export const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))` and `export const messageWithProblems = (cause: unknown): string => (cause instanceof ApiError ? [cause.message, ...Object.values(cause.problems).flat()].join(" ") : messageOf(cause))`. The 18 one-line idioms call `messageOf`; `PostActions.tsx:14` and `Calendar.tsx:233` call `messageWithProblems`. Every site produces the same string as before: the two helpers are the two bodies that exist today, and no site switches between them. Any site whose idiom differs from these two by a character stays as it is and is listed in the PR.
- `api.ts:304,315`: `revalidate(LISTS)` with `const LISTS = ["publications", "posts"]` beside `CONTENT`. `POST_LIST`, `autosave.ts:100`, `events.ts:7` stay.
- `api.ts:291`: "Queue enables Schedule" → "PublishButton enables Schedule" (F20).

Verify: `failures.spec.ts`, `live.spec.ts`, `shell.spec.ts`, `calendar.spec.ts`, `history.spec.ts`. Grep: `rg "instanceof Error \? \w+\.message : String\(" apps/web/src` returns only `api.ts`; `rg "Object.values\(\w+\.problems\)" apps/web/src` returns only `api.ts`.

Worker: Haiku high. ~60 lines.

#### S7. Composer sub-components (F12 part 2, F19 part) — after S8b

Files: `apps/web/src/components/compose/MediaRow.tsx` (new), `apps/web/src/components/compose/CopyTabs.tsx` (new), `apps/web/src/pages/Compose.tsx`, `apps/web/src/ui/sheet.tsx` (delete `SheetFooter`), `apps/web/src/canvas/camera.ts` (delete `toScreen`).

- `MediaRow`: `Thumbnail` (50–90), the media list (772–792) and the alt-text editor (793–822). Props: `media: ReadonlyArray<DraftMedia>` (the store slice, read through `props.media` in JSX, never destructured), `files`, `altOpen`, `altIndex`, `onToggleAlt(assetId)`, `onAlt(index, text)`, `onMove(index, by)`, `onRemove(index)`, `onDragAt(item, e)`, `onDrop(item, e)`. The `<For each={props.media}>` keyed list keeps its position so Solid keeps the same nodes; the `<Show when={props.media[props.altIndex()]}>` editor keeps its `id={\`alt-${assetId}\`}` and `aria-label`s; focus on the textarea must survive a move or remove exactly as today (check with `draft-alt-text.spec.ts`).
- `CopyTabs`: the tablist (699–722) and `ChannelCopy` (92–143). Props: `channels: ReadonlyArray<Channel>`, `copyId`, `onTab(id | "all")`, `overrides`, `tiktok`, plus what `ChannelCopy` takes today.
- `Compose.tsx` keeps `Composer` orchestration, `EditPost`, `ComposePage`. Expected size after S6 and S7: about 740 lines (999 − ~90 from S6 − ~165 moved here). There is no line-count gate; the goal is that the two new components own their props and the page owns state.

Risks: `data-testid` values (`variant-${id}`, `previews`, `issues`, `counter`, `x-cost`, `save-state`, `drag-ghost`) and `aria-label`s must not change: specs select by them. Index-based callbacks must take the index at call time (`index()` in the `For` callback), not a captured number.

Verify: `compose-layout.spec.ts`, `compose-when.spec.ts`, `compose-autosave.spec.ts`, `alt-text.spec.ts`, `draft-alt-text.spec.ts`, `canvas.spec.ts`, `canvas-drag.spec.ts`, `canvas-phone.spec.ts`, `previews.spec.ts`, `tiktok.spec.ts`, `x.spec.ts`. Grep: `rg "const Thumbnail|const ChannelCopy" apps/web/src/pages` returns nothing.

Worker: Sonnet medium. ~400 lines.

#### S9. One grouping of copies, one pass (F18, F32, F19 part, F20) — after S7

Files: `apps/web/src/copies.ts` (new), `apps/web/src/pages/Agenda.tsx:29–46`, `apps/web/src/pages/Calendar.tsx:30–47`, `apps/worker/src/groups.ts:42–49`, `apps/web/src/format.ts:21` comment.

```ts
// apps/web/src/copies.ts
export interface CopyGroup { readonly key: string; readonly postId: string; readonly dueAt: number; readonly text: string; readonly copies: ReadonlyArray<Publication> }
/** Copies that go out together: one post at one time. Groups keep first-seen order; copies keep input order. */
export const groupCopies = (publications: ReadonlyArray<Publication>): ReadonlyArray<CopyGroup>
```
Implemented with `Map.groupBy(publications, (p) => \`${p.postId}:${p.dueAt}\`)` (already used at `posts.ts:56–57`), which is one pass and keeps insertion order. `Agenda.toRows` becomes `groupCopies([...items].sort(byDueAt))`; `Agenda.byDay` uses `Map.groupBy(rows, (r) => dayKey(r.dueAt))` and `[...days.values()]`; `Calendar.toBlocks` maps `groupCopies(publications)` adding `state: worstState(copies)` and `draggable`. `groups.ts:42–44` becomes `const byGroup = Map.groupBy(members, (m) => m.group_id)` and `toGroup(row, (byGroup.get(row.id) ?? []).map((m) => m.channel_id))`.

Order argument: `Map.groupBy` keeps keys in first-seen order and members in input order, which is what the spread-append loops produce; `toBlocks` did not sort and still does not (Calendar sorts in its `blocks()` memo). Output of both pages is unchanged.

F19: drop `export` from `getGroup` (`groups.ts:49`). F20: `format.ts:21` "for grouping the queue" → "for grouping the agenda".

Verify: `agenda.spec.ts`, `agenda-actions.spec.ts`, `agenda-keys.spec.ts`, `calendar.spec.ts`, `calendar-memory.spec.ts`, `fanout.spec.ts`, `groups.spec.ts` (or whichever spec lists groups: `rg "groups" e2e/specs -l`); profiler B, D cold/warm for the Worker part. Grep: `rg "\[\.\.\.\(\w+\.get\(\w+\) \?\? \[\]\), " apps` returns nothing.

Worker: Haiku high. ~70 lines.

## 4. Non-goals, and what was considered and rejected

- **A repository or database service layer in the worker.** `db.ts` is 22 lines and every query is a string next to the code that needs it. `docs/untangle-log.md:179–183` reached the same conclusion. Rejected.
- **Splitting `publisher/consume.ts` (485 lines).** One reason to change (how one queue message settles); its six message kinds share `withTokenRetry`, `record`, `bounded`. Rejected; only the `deleteFromNetwork` rename (S1).
- **Moving the orphan sweep's execution out of `media.ts`.** `media-sweep.ts` must stay SQL-only for `e2e/check-migrations.ts:9`; a third file for 23 lines adds a layer. Rejected (S4b).
- **A `KEYS` table for every query name.** Names are prefixes that `revalidate` matches (`api.ts:116–119`); a table would not catch a wrong prefix at compile time and would touch 13 names for two duplicated literals. Only the two identical literals share a constant (S8b).
- **A single `messageOf` that appends `ApiError.problems` everywhere.** Changes the wording in `PublicationItem`, `DeletePost`, `SignInAgain`, `DeleteAccount`, `MediaEditor`. Two helpers keep every string as it is (S8b).
- **A generic `useAction` hook** for the busy/error pattern. `docs/untangle-log.md:187` already rejected it.
- **Replacing `packages/domain/src/api.ts` (730 lines) with several files.** It is the contract, read top to bottom. Rejected.
- **Deriving `KEEPS_POST`/`DELETABLE` from `LiveStates`.** The two predicates differ on purpose; only the in-flight list is shared (S1).
- **Sharing the canvas-full sentence (F14).** A domain export for one sentence in two apps; only if a slice already touches both lines.
- **A line-count target for `Compose.tsx`.** The named moves sum to ~255 lines; a gate under 600 would force extractions the plan has not designed (S7).
- **Shared `publishNow`/`untilRetried`/receipt schemas across OAuth specs.** They differ by network on purpose (F24); only the connect walk is shared (S13).
- **Default `x-media-*` headers in the shared upload helper.** Several specs send malformed requests on purpose; a default would repair them silently (S12b).
- **Removing the negative-assertion waits** (`async.spec.ts:69`, `alarm.spec.ts:59`, `compose-autosave.spec.ts:77,145,279`) and the debounce waits (`compose-autosave.spec.ts:316,319`). They wait for durations that are the behavior. Kept, commented (S15b).
- **Dropping the base64url copies in `password.ts` and `domain/password.ts` (F10).** The domain package cannot import the worker; both encode a stored format. Kept.
- **Renaming `api` object methods to the contract names.** Churn across every page. Rejected.
- **Unit tests for extracted pure functions.** AGENTS.md forbids them; the named specs cover the behavior.

## 5. Revision log (round 1 → round 2)

Changed, with the review point in parentheses:
- S15 schedule-race (1): the receipts-based wait is replaced by a hold id in the fake with an arrival count and an explicit release (S15a). Confirmed `receiptsFor([])` returns nothing (`support.ts:188–191`) and the describe receipt is written after the delay (`fake-provider.ts:261–264`).
- S14 (2): auxiliary ports move to `8900 + SHIFT + index * 10 + slot`, which stays below a shifted run's main stack (9000 with shift 200) for every index under 10; `STAGE: "prod"` stays literal on the prod-guard cases (`alchemy.run.ts:39` tests equality); `start` stops the child on a readiness timeout and every spec stops in `finally` with the awaited `stopProcessTree`. S14 runs first and alone.
- S1 (3): `post-deletion.ts` does not import `posts.ts`; the existence check is a local SELECT with the same predicate and error. `IN_FLIGHT_SQL` lives in `publications.ts`, which both modules already import. F2 rewritten: a module import is a dependency regardless of what the imported function references.
- S5 (3): `due.ts` does not import `publications.ts`; `QUEUE_BATCH` lives in `publisher/messages.ts` and `MAX_BATCH` aliases it.
- S8 (4): only `Page`, `Pages`, `usePages` move; `run`, the fetchers and every query stay in `api.ts` with their names. The two literal `["publications","posts"]` arrays share one constant; `POST_LIST`, `autosave.ts:100` and `events.ts:7` stay as they are (deliberately different sets).
- S3 (5): `readFrame` keeps the handler's order (asset lookup, declared length, actual length, JPEG magic) and ignores non-JPEG bodies; a new `describe-frame.spec.ts` pins the seven branches before the refactor (S3a).
- S6 (6): `sendPost` returns `{ post, created }` where `created` is the pre-send revision decision; the signal is not passed to the request; payload capture stays before `lock`, `unlock` in `finally`; `atomic-publish.spec.ts` is named mandatory.
- S2 (7): split into verbatim extraction (S2a), a fake Mastodon and `mastodon.spec.ts` (S2b; `rg -i mastodon e2e` matches nothing today), then dedup (S2c) with `saved` typed as `takeState`'s success value, an `exchange(code)` callback, and the branch order written out. F4 corrected: the two expired messages are identical.
- S4 (8): split into `describe.ts` (S4a) and `video-upload.ts` (S4b); `streamOf`, `problem`, `fetchObject` are exported from `media.ts` and the direction is `describe → media` only; the sweep stays in `media.ts` so `media-sweep.ts` keeps holding SQL only.
- S7 (9): the under-600 gate is dropped; the two extractions are named with their props and the keyed-list, focus and index rules; `compose-autosave.spec.ts` and `alt-text.spec.ts` added to its checks.
- S12/S13 (10): per-file fixture constants (`LANDSCAPE_PNG`, `LOCATION_PNG`, …); `uploadVideo` takes every header from the caller and `uploadRaw` carries malformed requests; the OAuth harness shares only the connect walk, and `publishNow`, `untilRetried` and schemas stay per spec.
- F27/F28 (11): `video.spec.ts:553` is a playback wait (now `timeupdate`); `compose-autosave.spec.ts:316,319` are debounce waits, kept; the only key-after-close gap is `agenda-actions.spec.ts:393–395`; `agenda-keys.spec.ts:92` and `history.spec.ts` need nothing.
- S15 X timing (12): backdate only the first post and assert, from the fake's receipt, that the reconciliation window's `start_time` excludes it.
- Parallelism (13): three tracks, each serialized on its shared files (`support.ts`, `fake-provider.ts`, `http.ts`, `publications.ts`, `api.ts`, `Compose.tsx`, `Calendar.tsx`); line estimates count added and deleted lines; S4, S2, S8, S12, S15 split.
- F32 (14): quadratic bucket appends in `Agenda.tsx:34,43`, `Calendar.tsx:35`, `groups.ts:44` added and fixed in S9 with `Map.groupBy`. Profiler runs (`e2e/profile/profile.ts`) required for S1, S5, S4a, S4b, S9.
- Low items (15): F20 drops the `accounts.ts` entry (the comment describes live code); F21 drops `channels.ts:71` (no comment) and keeps `media.ts:98`; F13 drops the `PostActions` "duplicate" claim; F25 marks the 8792 collision unproven; `.gitignore` untouched; S1's index claim replaced by "same predicates, same batch boundaries"; S8b requires unchanged wording; S4a's grep looks under `packages`.
- Slice changes: S14 first; S16 dropped (its one constant rides in S12a); dead exports and comment fixes merged into owning slices; the `db.ts`/`cron.ts` comment pruning dropped; F14 dropped.

Review points rejected or narrowed, with evidence:
- "Put sweep execution elsewhere" (8): kept in `media.ts`. `media-sweep.ts` must stay import-free for `check-migrations.ts:9`; the 23-line sweep has no second reader, so a third module adds a layer with no owner.
- A full query-name constant table (4, "preserve every query name"): names are preserved by not moving them; a `KEYS` object is rejected because names act as prefixes (`api.ts:116–119`) and a table does not type-check a prefix.
- "Haiku high only for fully specified moves" applied to S13 (13): kept Haiku high because the moved set is closed and a copy that differs stays; the review's reason (unresolved decisions) applied to the round-1 version that moved `publishNow`.
