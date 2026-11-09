# Sol review of plan.md (round 1)

## High

1. **S15’s schedule-race replacement cannot work.** `receiptsFor([])` always returns nothing because it filters by membership (`e2e/support.ts:188–191`). The fake records `/describe` **after** its delay, not before (`e2e/fake-provider.ts:257–264`). Waiting for that receipt would also miss the intended race window. Specify an arrival event plus an explicit release gate, scoped to this request.

2. **S14 introduces a cross-checkout port collision and risks invalidating prod-guard.** With shift 200, the main stack starts at 9000 (`e2e/support.ts:27`), colliding with the proposed unshifted auxiliary stack at 9000 (`docs/untangle/plan.md:287`). Allocate nonoverlapping blocks for the entire run. Preserve literal `STAGE: "prod"` in prod-guard: the guard checks exact equality (`infra/alchemy/alchemy.run.ts:39`); indexing that stage would stop testing production protection. Require awaited shutdown and cleanup on startup failure.

3. **S1 does not achieve its dependency goal.** The proposed `post-deletion.ts → posts.ts` import for `postRow` leaves `consume → post-deletion → posts → cron` intact (`plan.md:54–56`; `posts.ts:13,75–78`). Put the narrow existence lookup below both modules, or keep it local to deletion. Reject the optional `posts → post-deletion` SQL-constant import. Likewise, S5 must reject `due → publications`: `publications.ts:9` already imports `due`. F2’s explanation is wrong: importing one export still creates a module dependency; the function’s internal references do not determine cycles.

4. **S8’s proposed boundary creates another dependency cycle.** Moved fetchers require private `run` in `api.ts`, while retained query definitions require those fetchers (`apps/web/src/api.ts:36,89–93,124–173`). Extract only generic `usePages` and its types, leaving query/fetch wrappers together. Preserve every query name, including `posts-page`, `publications-page`, and `publications-all`, not just the six proposed constants. Preserve autosave’s deliberately narrower invalidation (`compose/autosave.ts:96–100`, `api.ts:274–280`).

5. **S3’s stated frame contract changes behavior.** Currently non-JPEG bodies are ignored, subject to the Content-Length check; only bodies declared JPEG undergo byte validation (`apps/worker/src/http.ts:431–439`). “Invalid when it is not a JPEG” changes responses. Preserve current precedence, including media-not-found before frame validation. Add E2E cases for wrong MIME, malformed JPEG, oversize declared/actual length, and foreign/missing media. The named specs do not assert these branches.

6. **S6’s extraction contract omits information needed by its caller.** Navigation depends on the revision read **before** sending (`Compose.tsx:417,441–442`), but `sendPost` adopts the new revision before returning. Return or otherwise preserve that original create/update decision. Do not pass the new `signal` into the API request: today cleanup must still allow a committed response to update the session (`Compose.tsx:419–426`). Keep `atomic-publish.spec.ts` as mandatory coverage for retries; retain payload capture before locking and unlock in `finally`.

## Medium

7. **S2 is underspecified and its Mastodon coverage claim is unsupported.** `Awaited<ReturnType<typeof takeState>>` is an Effect, not its success value (`oauth.ts:40–50`). The exchange callback accepts only a verifier although exchanging also needs the validated code. Specify exact error/environment types and branch order: consume state once, reject denied access, check provider availability, exchange, validate reconnect identity, upsert (`http.ts:279–308,329–345`). Both expired messages are already identical, contrary to F4. No executable Mastodon callback tests appear in the named specs. Add those before deduplicating callbacks; preserve `ChannelsLive`, authentication provisioning, endpoint schemas, and OpenAPI.

8. **S4 leaves a known import failure as an implementation-time choice.** `e2e/check-migrations.ts:9` directly imports `media-sweep.ts`; keep its SQL module free of Worker imports. Put sweep execution elsewhere. Also resolve `describeAsset`’s dependencies on private `streamOf`, `problem`, and `fetchObject` before assigning a mechanical move (`media.ts:52–66,155–166,394–400`). Do not accidentally create a reverse `media → describe → media` dependency.

9. **S7’s size target is unattainable from the specified moves.** Thumbnail, ChannelCopy, tabs, media list, and alt editor occupy roughly 170 lines, not 350 (`Compose.tsx:50–143,699–722,772–822`). Combined with S6, this does not reduce 999 lines below 600. Drop that gate or define another coherent extraction. Preserve keyed/unkeyed boundaries, focus, asset-ID selection, and reactive indices during reorder/removal. Include `compose-autosave.spec.ts` and `alt-text.spec.ts`, not only layout/canvas checks.

10. **S12/S13 must preserve deliberate differences, not normalize them.**
   - `PNG` means either `landscape.png` or `location.png`; use filename-specific exports (`schedule-race.spec.ts:15`, `images.spec.ts:6`).
   - Video helpers exercise missing headers, invalid dimensions, and custom duration. Defaults must not silently repair malformed requests (`video.spec.ts:94–118`, `tiktok.spec.ts:77–90`, `instagram.spec.ts:68–75`).
   - TikTok publishes atomically with consent settings; X/Instagram create then schedule (`tiktok.spec.ts:88–95`, `x.spec.ts:73–76`, `instagram.spec.ts:101–104`). F24 overstates equivalence. Keep these wrappers network-specific.
   - Preserve `untilRetried`’s `attemptCount > 0` guard (`tiktok.spec.ts:125–133`), receipt schemas, and negative callback paths. A generic helper that asserts connection success would weaken refusal tests.

11. **F27/F28 contain unsupported diagnoses.** `video.spec.ts:550–559` waits for playback advancement, not a download; observe decoded playback/time instead. Autosave waits at `compose-autosave.spec.ts:316–319` create queued work, not negative assertions. Preserve their duration relative to debounce. `agenda-keys.spec.ts:91–92` already waits for its dialog to hide; `history.spec.ts:152–179` precedes Escape. Toasts are not the blocking selector (`keys.ts:16`). Limit readiness waits to demonstrated gaps such as `agenda-actions.spec.ts:393–395`.

12. **S15’s X time change needs an independent assertion.** The minute separates an old post from the reconciliation search window, not a timed duplicate rule (`x.spec.ts:449–454`, `packages/providers/src/x.ts:77,361–365`). Backdate only the first post, then assert it falls outside the actual `start_time` while still causing duplicate refusal. Otherwise the faster fake can conceal the reconciliation bug.

13. **Parallelism and line estimates need rebuilding.** S1/S2/S3 edit `http.ts`; S1/S5 edit `publications.ts`; S6 edits worker/domain files despite being called independent; S8 edits Compose/Calendar alongside S6/S7; S12 overlaps S13/S15 and S11’s headers; S14/S15/S16 share `support.ts`. Count additions **and** deletions: S4’s approximately 300 moved lines already exceed a 400-line diff. Split it by concern. Keep Haiku high for fully specified moves; S4/S8/S13 currently contain unresolved design decisions and are not mechanical briefs.

14. **The plan misses actual repeated quadratic work.** Grouping copies repeatedly spreads each accumulated bucket (`Agenda.tsx:32–43`, `Calendar.tsx:33–35`); channel grouping does likewise on the Worker (`groups.ts:44`). Prefer one-pass local accumulation or `Map.groupBy`, preserving order. This has more payoff than sentence deduplication. Add cold/warm Worker CPU comparison for changed runtime paths using the existing profiler (`e2e/profile/profile.ts:2–11`); Playwright success alone does not establish 10 ms headroom.

## Low

15. **Trim inaccurate findings and churn.**
   - F20: the rendition comment describes code still executed (`accounts.ts:55–61`), not dead terminology.
   - F21: `channels.ts:71` has no comment to delete. Preserve the deduplication/header-only/no-resize information at `media.ts:98`.
   - F13: duplicating a persisted Post is not another Draft conversion (`PostActions.tsx:83–84`).
   - F25: fixed ports are real isolation debt, but the alleged current 8792 listener collision is unproven: that prod-guard case intentionally fails before Worker startup (`prod-guard.spec.ts:40–46`).
   - `.gitignore:9` already covers auxiliary state directories.
   - S1’s byte-for-byte SQL/index claim is overstated; the partial lease index has a different predicate (`migrations/0003_async.sql:68`). Preserve predicates and atomic batch boundaries, not whitespace.
   - S8 must require unchanged error wording, not offer a behavior-changing helper as an option.
   - S4’s alt-message grep expects a definition under `apps` after moving it to `packages`; correct the check.

## Slice changes

- **First:** corrected S14, isolated from refactors.
- **Split:** S2 extraction/deduplication; S4 description/video/sweep moves; S8 paging/keys/error wording; S12 fixtures/uploads/dates; S15 race synchronization/playback/X timing.
- **Serialize:** shared router, Compose, API, and test-support edits as identified above.
- **Merge:** dead-export and targeted comment edits into the owning slices.
- **Drop:** S16 as a standalone slice, broad comment pruning, forced `<600` Compose target, and F14 message plumbing unless done incidentally.

Read-only review. No files edited, commits created, subagents started, or E2E suite run.
