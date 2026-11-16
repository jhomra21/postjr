# Media upload: how fast are we, and what changed

Date: 2026-11-14. Question from the owner: should video work like an image (tap to edit, no blocking step), should uploads happen in the background, and are we as fast as we can be?

## What the references say

Sources read: mediabunny guides [writing](https://mediabunny.dev/guide/writing-media-files), [converting](https://mediabunny.dev/guide/converting-media-files), [reading](https://mediabunny.dev/guide/reading-media-files); Diffusion Studio [core](https://github.com/diffusionstudio/core). OpenCode v2, solid-primitives and `monorepo-new` were not read: none of them is about upload pipelines, and `monorepo-new` needs access this agent does not have.

- **Remux is the fast path.** Mediabunny copies packets by default ("fast and lossless"). Only a trim that does not start at 0, a crop, a frame-rate change, or a codec the target does not take forces a transcode. We already do this: `apps/web/src/media/video.ts` remuxes a file that fits (`VIDEO_MIME_TYPES`, long side at most 1920, at most 95 MB) and transcodes the rest in 5 s checkpointed segments.
- **Targets.** `BufferTarget` is fine under about 100 MB; `StreamTarget` is for large outputs. Our cap is 95 MB (`VIDEO_TARGET` in `packages/domain/src/networks.ts`), so the buffer is bounded. The worker needs a `Content-Length` for the R2 stream (`apps/worker/src/video-upload.ts`), which a streamed fast-start MP4 cannot give before it ends. Streaming the output would need multipart upload; see "Not done".
- **Hardware acceleration** is already the WebCodecs default in Chromium and Safari. Nothing to switch on.
- **Workers.** Mediabunny runs in a worker. Diffusion Studio core is a compositing engine (WebCodecs plus Canvas2D) and says little about uploads. Our measured main-thread cost is small (below), so a worker is not justified yet.

## Where we stood (Chromium, local worker, so upload is loopback)

Fixtures are generated with ffmpeg (`e2e/results/media-bg/fixtures/`, not committed). `large-4k.png` stands in for a 4K HEIC, which Chromium cannot decode (HEIC is refused up front in `probeSource`). Harness: `e2e/specs/media-bench.spec.ts`, run on demand with `MEDIA_BENCH=<label> bun run --cwd e2e audit specs/media-bench.spec.ts`.

Bottlenecks found:

1. **The person waited for everything.** An image appeared only after processing and upload (0.3 s); a video waited behind an editor and a "Use video" click, then processing, then upload (up to 34 s for 200 MB).
2. Transcoding a 200 MB 4K file takes ~33 s, nearly all of it encoder time. It is off the critical path now, but it is the largest cost left.
3. Uploads were one at a time.
4. HEVC over 95 MB cannot be remuxed (too large) or transcoded where the browser has no HEVC decoder. It fails with a clear message.

## Before and after

All times in ms; "attach" is the time until the thumbnail shows.

| file | attach before | attach after | process before | process after | upload before | upload after | sent MB | long tasks after (n / total / max ms) |
|---|---|---|---|---|---|---|---|---|
| photo 5 MB JPEG | 328 | 22 | 196 | 241 | 63 | 67 | 0.69 | 0 |
| 4K PNG (HEIC stand-in) | 319 | 23 | 249 | 354 | 29 | 29 | 0.74 | 0 |
| 20 MB H.264 MP4 | 702 | 20 | 498 | 388 | 172 | 214 | 18.77 | 0 |
| 20 MB HEVC MOV | 410 | 22 | 168 | 129 | 228 | 193 | 19.36 | 0 |
| 200 MB H.264 MP4 (transcoded to 45.7 MB) | 33,937 | 22 | 33,479 | 33,147 | 420 | 421 | 45.71 | 14 / 1,346 / 111 |
| 200 MB HEVC MOV | error at ~78 s | error at ~0.1 s | | | | | 0 | |

Reading it honestly:

- The gain is **perceived speed**: the thumbnail and the rest of the composer are usable in about 20 ms instead of 0.3 to 34 s, and the video no longer needs a click. Processing and upload time themselves are unchanged within noise: the work is the same.
- The 200 MB HEVC file now fails after probing, not after 78 s.
- Not measured: WebKit, real network upload time (loopback hides it), and peak memory. The JS heap sampler reads 10 MB throughout because it does not see Blob and ArrayBuffer memory, so I do not report it.
- Parallelism (up to 3 uploads at once) is covered by an e2e test, not by this table, since each row is one file.

## What changed

- A picked image or video is attached at once as a placeholder (`apps/web/src/compose/composer-media.ts`, `attachFile`) with a poster thumbnail and a progress ring. Processing and upload run in a queue of 3 (`MAX_PARALLEL`). The shared processing code is `apps/web/src/compose/media-jobs.ts`.
- Tap a thumbnail for its tools (`MediaRow.tsx`). Image: alt, crop (applies at once), view, remove. Video: alt, crop, frame rate, trim, Apply edits, play, remove. An edit re-makes the file from the original source; applying what it already has does nothing.
- A failed upload shows "Failed" and Retry on the thumbnail. A failed edit leaves the stored file as it was.
- `MediaEditor` and its blocking step are removed. The background-resume logic (wake lock, resume after the page was hidden) moved into `media-jobs.ts` unchanged.
- **Save draft** saves the text right away and does not wait; the media joins the draft by autosave once it is stored. Reason: waiting would freeze the one button people press to be safe.
- **Schedule / Publish now** while a file is still going up shows "Waiting for files to finish uploading…" and sends nothing until every file is stored. If one failed, it stops with "A file did not upload. Retry it or remove it, then schedule again."
- Safety unchanged: images are re-encoded (location stripped), videos pass `stripVideoLocationBytes`, size limits and alt/describe flows run as before.

## Not done

- **Worker-based processing:** main-thread cost is 14 long tasks, 1.3 s in total over a 33 s transcode (max 111 ms). Not worth a worker boundary yet.
- **Streaming output and R2 multipart:** the 95 MB cap bounds memory, and the worker needs a known length. Revisit if the cap grows.
- **Reuse across "Use for all accounts":** media is stored once and referenced by id, so nothing is processed twice; I did not add new code for it.
- **HEVC over 95 MB in browsers without an HEVC decoder** still fails with an instruction to export H.264.
