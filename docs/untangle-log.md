# Untangle decision log

## Scope and evidence

Started from `b15e0ed`. The owner selected Comments and Tests. No subagents,
unit tests, dependency upgrades, deployment, production access or schema changes.
The HTTP API, MCP arguments, authentication and native video pipes must stay.

Before implementation, I read application, package and e2e sources, generated a
signature skeleton and import graph with a temporary script outside the checkout,
and inspected `git log --name-only`. The graph covers 81 TypeScript files in
apps, packages, e2e and infra: 307 import edges, 179 local/workspace edges.
Its apparent cycles run through `env.ts`'s type-only `WorkspaceEvents` import.
They are not runtime cycles and do not justify a new binding abstraction.

Co-change evidence:

- `2bdd1db`, `3796648` and `c83eb31` change posts, REST and MCP together.
  They cover descriptions, video and deletion respectively.
- `413ea15` introduced the Mediabunny-shaped image API and its only caller
  together. Repository-wide search finds no consumer of its PNG/WebP formats,
  alpha configuration, fit modes or named quality levels.
- `7c9f664` introduced location stripping in the browser, worker and metadata
  package. `34c8667` subsequently made video inspection use R2 ranges to avoid
  JavaScript copies. That constraint is not an abstraction opportunity.

## Decisions made before implementation

- [x] Put publication persistence and views in `apps/worker/src/publications.ts`,
  below REST, MCP and the publisher, without changing transition SQL.
  - Hidden link: publication rows, snapshots, SELECT and mapping live in
    `posts.ts`; the queue consumer imports the post-editing module to read them.
    Posts already imports the scheduler. This makes publication reading depend
    on a higher-level scheduling workflow.
  - Hidden link: REST owns publication detail reads while MCP repeats the
    single-publication lookup. Both know the same workspace boundary.
  - Needless link: deletion belongs to a publication, but is housed with draft
    editing. Move it intact; keep queue delivery and announcements in order.
- [x] Make post mutations own their notifications and channel queries own their
  joined SELECT.
  - Hidden link: REST and MCP each define an `announced` wrapper and must remember
    which mutations need it. A new caller can silently omit browser updates.
  - Hidden link: schedule target loading repeats the channel/instance join from
    `channels.ts`. Let one channel query accept the target ids.
- [x] Resolve media once per edit or schedule and pass the checked result into
  publication planning. Use native grouping rather than repeated array copies.
  - Hidden call-order link: an edit checks media, then each due-time group checks
    it again, including description generation and persistence.
  - Surplus: `inList` only wraps `JSON.stringify`; `publishDueNow` only wraps one
    conditional call.
  - Surplus: post hydration, due-time grouping and queue day grouping rebuild
    arrays on every insertion. The cost is quadratic for one large group.
  - Typecheck rejected Map.groupBy in the browser's ES2023 library target.
    Kept that target and used a local Map with push instead. Worker grouping
    uses Map.groupBy, already used by the original queue consumer.
- [x] Replace the unused still-image framework with a JPEG encoder over an
  already-decoded bitmap. Keep size limits, orientation, crop, quality sequence,
  white transparency backdrop and GIF behavior unchanged.
  - Surplus: BlobSource, Input, Output, BlobTarget, OutputFormat and Quality
    objects reproduce another library's API for one fixed JPEG workflow.
  - Needless link: the web image workflow depends on their mutable output target
    and an init/execute/read sequence, rather than a returned file.
  - Surplus: unused format subclasses, named quality levels and fit modes.
- [x] Share the video metadata inspection policy between the sanitizer and R2
  scanner. Keep bounded range reads and the sole documented strip copy.
  - Hidden link: both modules carry a 16 MiB bound and a metadata-box list.
  - Surplus: the streaming sanitizer accepts an override for that bound, but
    no caller overrides it. Use the shared policy rather than an extension point.
  - Bug exposed by that link: the R2 preflight list omits top-level `©xyz` and
    `loci`, though the sanitizer handles them. A video with only those location
    boxes skips sanitization. Reproduce through the real upload/file API before
    the fix, then extend the existing location e2e scenario last.
- [x] Run the Comments pass after structural changes.
  - Surplus: many doc comments merely name a function's implementation.
    Remove those, not protocol contracts, failure safety or outside constraints.
- [x] Run the Tests pass last.
  - Surplus: `location.spec.ts` compares a fixture with a second read of itself;
    it cannot catch a product regression.
  - Needless link: `live.spec.ts` sleeps one second instead of observing that the
    live-event refetch completed before checking unsaved editor text.
  - Needless link: the frame-rate test uses requestAnimationFrame to manufacture
    a purported 60 fps source. Host display cadence is not product behavior.
    Replace it with deterministic timestamps, keeping decoded output checks.
  - Other repeated flows cover different entry points or failures. Do not remove
    a test merely because it overlaps another one. Review all 76 before deciding.
  - Extend the existing image-composer scenario with a square transparent PNG:
    verify the decoded JPEG dimensions, white corner pixels, then publication.
    Existing coverage checks large-image scaling and EXIF orientation, but not
    crop or the transparency backdrop removed from the general format API.
  - Extend scheduled-edit coverage to two channels at different due times, with
    generated image alt text and a variant. Verify replacement ids, saved times,
    cancelled old rows and final network content together.

## Special cases and why they stay

This inventory was made before changes. Recheck it after each pass.

- Worker: D1 batches and conditional state transitions, claim/check tokens,
  channel leases, attempt limits, reconciliation, backoff, queue busy retries,
  hourly maintenance and delayed checks implement crash and duplicate safety.
  Keep their SQL, clocks and call order.
- Worker: workspace predicates, OAuth single-use state, API-key-only MCP,
  origin checks, password-key validation and startup auth initialization protect
  authentication or the Free-plan CPU budget. Keep auth behavior unchanged.
- Worker: missing R2 objects fail publication; reattaching an image restores a
  missing local object. Description failures become media validation errors.
  Events are hints, so failed notifications never roll back committed state.
- Media: native R2 responses, sized streams and streamed multipart bodies avoid
  video copies. Only located uploads use the documented strip copy. Metadata
  ranges, depth/size bounds, malformed pass-through and legacy image stripping
  remain because input media and older stored data vary.
- Providers: Bluesky token errors sometimes use HTTP 400, video jobs can return
  409, unconfirmed email is not token expiry, and job reads may fail transiently.
  Keep those protocol distinctions and persisted record keys.
- Providers: Mastodon limits vary per instance, GIF pixel limits are not exposed
  by its API, tokens are reused, deletion accepts 404, and idempotency expires.
  Keep defaults for old config, old media refs and old snapshots.
- Browser: still GIFs must keep animation; HEIC needs useful advice; undecodable
  HEVC can remux; H.264 requires even dimensions; AAC may need WASM; trim must
  re-encode; rate/size/bitrate bounds and cancellation preserve usable output.
- Browser: wake locks are optional, hidden-page encoding may restart, sockets
  need keepalive/reconnect/coalescing and cleanup, Solid 2 uses a neutral auth
  atom, keyed lists preserve input, and sign-out reload drops stale session data.
- Image buffers: encoders return native Blobs rather than copying canvas output
  into ArrayBuffers. The old target wrapper was unnecessary, not that constraint.
- E2E: fixed local ports, one shared fake network, fresh handles, startup-log
  readiness, separate crash/restart state, Windows process-tree shutdown,
  fake delays/failures, synthetic GPS restoration and migration/storage checks
  exercise failures that a happy-path browser check cannot.

## Validation and later passes

- Locked dependency installation succeeded. Bun reported one blocked postinstall.
- Baseline typecheck and full e2e run started before implementation.
- Import graph after: 82 files, 315 import edges, 186 local/workspace edges; no runtime relative-import cycles (pass 2).
- Bug fixed: top-level `©xyz` and `loci` now share the sanitizer's inspection
  policy. Repeating the same real API uploads returns 200, preserves all
  338,828 bytes and removes the coordinate payload in both cases.
  Typecheck passed. The Tests pass added both cases to location.spec.ts.
- Comments pass removed 43 lines in 23 files. They restated implementations.
  Protocol, CPU/memory, Safari/iOS, privacy and duplicate-safety comments stay.
  No runtime statements changed in that pass.
- Tests pass implementation is complete; typecheck and the full suite passed.
  No whole test was removed: each of the original 76 covers a
  behavior or failure. Removed one fixture self-comparison, rewrote live-refetch
  waiting and frame-rate fixture generation, strengthened image crop/backdrop
  and multi-due-time edit coverage, and added two top-level location cases.
  The resulting suite has 78 tests. No unit tests were added.
- Whole-codebase re-scan passes: three, recorded below.
- Final validation on `01aa1e4`: typecheck passed and the full suite passed 78 of 78 in 7.2m. The new crop test first sampled a corner that shares JPEG blocks with its red square; it now samples the opposite corner.

## Baseline findings

- The top-level location omission reproduced against the unchanged local Worker.
  Both `©xyz` and `loci` uploads returned 200, kept all 338,828 bytes and retained
  the literal coordinate payload. The standalone reproducer is outside the repo.
- Baseline typecheck passed. The unchanged e2e suite passed all 76 tests in 7.1m.
  Publication extraction also passed typecheck. Only the consumer's import
  changed, not its lease, attempt, provider-call or transition logic.
- Notification ownership and checked-media planning each passed typecheck.
  The full suite passed all 76 tests in 7.1m after those three commits.
- Image conversion now returns a Blob and dimensions directly. Typecheck passed.
  The Safari WebP constraint comment stays beside the JPEG encoder. Temporary
  decoded frames close before encoding, and source bitmaps close in the caller.
- Tests review also found that async disconnect uses a seven-second observation
  window. Keep it: the assertion is that a later queued check does not publish,
  not merely that the immediate API response says failed.
- No test is disabled. No entire test is tautological; remove the fixture
  self-comparison, not its useful privacy end-to-end scenario.

## Whole-codebase re-scan, pass 1

The signature/import re-scan confirms the consumer now reads publications without
loading post editing or scheduling. The graph has 82 files, 315 import edges and
186 local/workspace edges at this checkpoint. The extra edges are the explicit
publication owner, not a cycle. No runtime cycle was introduced.

Reviewed the remaining boundary cases against their callers. Kept per-network
rate-limit parsing, optional refresh/resume, snapshot compatibility, all lease
and reconciliation rules, and R2 range/header handling. A generic provider or
repository layer would hide protocol differences without reducing callers.
REST and MCP list filters intentionally differ, so they retain their own query
construction over the shared publication SELECT and mapper.

Browser mutation invalidation and live-event invalidation overlap but represent
different operations: live events also refresh channels. Keep the short lists
local rather than create a cache framework. UI action helpers also differ in
return/error semantics and do not justify a shared hook.

## Whole-codebase re-scan, pass 2

Read the changed modules and rechecked the complete signatures and dependency
graph after image simplification and comment removal. The still-image package
now has one Rect type and one encoder, with no mutable target or unused formats.
The media scanner and sanitizer use the same bound and box set.

Compared all four publisher modules against `b15e0ed`, stripping only block
comments and accounting for the moved import. All four match. Protected API,
authentication, migrations, crypto and Alchemy files have empty diffs.

No additional structural fix is worth the compatibility risk. Kept the existing
64-box range-scan limit, metadata pass-through and all protocol cases listed
above. The browser still owns encoding, AI frames stay small, and file responses
still hand the R2 body directly to Response. Production CPU and real providers
cannot be checked without the prohibited deployment or external writes.

Checked the real local upload/file path at the maximum 95,000,000-byte video
size from a fresh Bun client process. All bytes arrived with the same SHA-256;
the suffix request returned 206 and `bytes 94999990-94999999/95000000`, with
the expected final ten bytes. Wall time was 1,127 ms. This is not a production
CPU measurement. Runtime relative-import cycles are zero.

## Whole-codebase re-scan, pass 3

- [x] Derive the worker and browser post-input types from the existing
  `PostInput` schema using type-only imports.
  - Hidden link: `PostContent` in the worker and `PostInput` in the browser
    repeat the schema's body, media and variant fields by hand. An API change
    currently requires three matching edits. Keep the public schema byte-for-byte
    unchanged; do not ship Effect into the browser for type sharing.

Other client types describe narrower local operations, such as a video with a
known non-null duration. They are not additional wire schemas to consolidate.

The type aliases passed typecheck and add no runtime imports. The comments
recheck retained the native-Blob constraint beside the encoder. The full media
and comments suite passed all 76 tests in 7.1m before the Tests pass.
