import { VIDEO_MIME_TYPES, VIDEO_TARGET } from "@postjr/domain/networks"
import { Invalid, TooManyRequests } from "@postjr/domain/api"
import { MAX_VIDEO_METADATA_BYTES, VIDEO_METADATA_BOXES, hasLocation, readVideoFacts, stripVideoLocation } from "@postjr/image/metadata"
import { Effect } from "effect"
import { ulid } from "ulid"
import { env } from "./env.ts"
import { DAY_MS } from "./limits.ts"
import { type AssetRow, insert, MAX_SIDE, problem, type UploadCaps } from "./media.ts"
import type { UploadBody } from "./media-upload.ts"

const MAX_DURATION_MS = 3 * 60 * 60_000

const wholeNumber = (value: string | null, max: number) => {
  const n = Number(value)

  return Number.isInteger(n) && n > 0 && n <= max ? n : null
}

/** MP4 and modern QuickTime files open with an `ftyp` box; older QuickTime files may open with another top-level atom. */
const CONTAINER_START = new Map<string, ReadonlySet<string>>([
  ["video/mp4", new Set(["ftyp"])],
  ["video/quicktime", new Set(["ftyp", "moov", "wide", "free", "skip", "mdat"])],
])

const MAX_TOP_LEVEL_BOXES = 64

/** A box's length from its size field: 1 means a 64-bit size follows the type, 0 means it runs to the end of the file. */
const boxLength = (view: DataView, short: number, remaining: number) => {
  if (short === 1) return Number(view.getBigUint64(8))

  if (short === 0) return remaining

  return short
}

const rangeOf = async (key: string, offset: number, length: number) =>
  new Uint8Array(await (await env.MEDIA.get(key, { range: { offset, length } }))!.arrayBuffer())

/**
 * Walks a stored video's top-level boxes with range reads and checks only the
 * metadata boxes, so samples never enter JavaScript. A malformed box ends the
 * walk as clean, as in stripVideoLocation; a file with more boxes than the walk
 * allows counts as located, so it is still stripped.
 */
const storedVideoHasLocation = async (key: string, size: number) => {
  for (let p = 0, n = 0; p + 8 <= size; n++) {
    if (n === MAX_TOP_LEVEL_BOXES) return true
    const head = await rangeOf(key, p, Math.min(16, size - p))
    const view = new DataView(head.buffer)
    const short = view.getUint32(0)

    if (short === 1 && head.length < 16) return false
    const length = boxLength(view, short, size - p)

    if (!Number.isSafeInteger(length) || length < 8 || p + length > size) return false
    const type = new TextDecoder("latin1").decode(head.subarray(4, 8))

    if (VIDEO_METADATA_BOXES.has(type) && length <= MAX_VIDEO_METADATA_BYTES && hasLocation(await rangeOf(key, p, length), "video/mp4")) return true
    p += length
  }

  return false
}

/**
 * Copies a stored video through the sanitizer to a new key and returns it.
 * JavaScript sees every chunk here (about 25 ms of CPU per MB in production),
 * so it runs only for files that carry location: raw phone video sent through
 * the API. The composer strips location in the browser.
 */
const stripStoredVideo = async (from: string, workspaceId: string, size: number, mime: string) => {
  const to = `originals/${workspaceId}/${ulid()}`

  const fixed = new FixedLengthStream(size)

  ;(await env.MEDIA.get(from))!.body.pipeThrough(stripVideoLocation()).pipeTo(fixed.writable).catch(() => {})
  await env.MEDIA.put(to, fixed.readable, { httpMetadata: { contentType: mime } })
  await env.MEDIA.delete(from)

  return to
}

/**
 * Streams an uploaded video into R2 without reading it: the body goes from the
 * request to R2 by a native pipe. Only the box headers and metadata boxes are
 * read back, to refuse files that are not video and to strip location. The
 * client states the display size and duration in headers (the composer reads
 * them with Mediabunny); the networks check them again.
 */
export const storeVideo = (workspaceId: string, request: UploadBody, caps: UploadCaps, signal?: AbortSignal) =>
  Effect.gen(function* () {
    const mime = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase()

    if (!VIDEO_MIME_TYPES.has(mime)) return yield* problem("Invalid", "Use an MP4 or QuickTime video.")
    const declared = wholeNumber(request.headers.get("content-length"), Number.MAX_SAFE_INTEGER)

    if (declared === null || !request.body) {
      yield* Effect.promise(async () => { await request.body?.cancel() })

      return yield* problem("Invalid", signal ? "The video server must send its size (Content-Length)." : "Send the video with a Content-Length header.")
    }

    if (declared > VIDEO_TARGET.maxBytes) {
      yield* Effect.promise(() => request.body!.cancel())

      return yield* problem("TooLarge", `Videos must be ${VIDEO_TARGET.maxBytes / 1_000_000} MB or smaller.`)
    }

    const supplied = {
      width: wholeNumber(request.headers.get("x-media-width"), MAX_SIDE),
      height: wholeNumber(request.headers.get("x-media-height"), MAX_SIDE),
      durationMs: wholeNumber(request.headers.get("x-media-duration-ms"), MAX_DURATION_MS),
    }

    if (!signal && (supplied.width === null || supplied.height === null || supplied.durationMs === null)) {
      yield* Effect.promise(() => request.body!.cancel())

      return yield* problem("Invalid", "Send x-media-width, x-media-height and x-media-duration-ms with a video.")
    }

    const uploaded = `originals/${workspaceId}/${ulid()}`

    return yield* Effect.gen(function* () {
      const bytes = declared
      yield* Effect.tryPromise({
        try: async () => {
          // Both raw and remote bodies use the native pipe. Restore the length lost to
          // peeking; FixedLengthStream enforces the exact declared byte count at runtime.
          const fixed = new FixedLengthStream(bytes)

          const piping = async () => {
            const writer = fixed.writable.getWriter()

            try {
              for (const chunk of request.prefix ?? []) await writer.write(chunk)
            } catch (cause) {
              await request.body!.cancel(cause)
              await writer.abort(cause)
              throw cause
            } finally { writer.releaseLock() }

            await request.body!.pipeTo(fixed.writable, signal ? { signal } : {})
          }

          const stored = env.MEDIA.put(uploaded, fixed.readable, { httpMetadata: { contentType: mime } })
          await Promise.all([piping(), stored])
        },
        catch: () => new Invalid({ message: signal ? "Could not read the remote video." : "Could not read the upload." }),
      })

      const facts = signal
        ? yield* Effect.tryPromise({ try: () => probeStoredVideo(uploaded, bytes, signal), catch: () => new Invalid({ message: "The file is not an MP4 or QuickTime video PostJr can read." }) })
        : supplied

      const width = wholeNumber(String(facts.width), MAX_SIDE)
      const height = wholeNumber(String(facts.height), MAX_SIDE)
      const durationMs = wholeNumber(String(facts.durationMs), MAX_DURATION_MS)

      if (width === null || height === null || durationMs === null) return yield* problem("Invalid", "The video has invalid dimensions or duration.")
      const box = yield* Effect.promise(() => env.MEDIA.get(uploaded, { range: { offset: 4, length: 4 } }).then((o) => o?.text() ?? ""))

      if (!CONTAINER_START.get(mime)!.has(box)) return yield* problem("Invalid", "The file is not an MP4 or QuickTime video.")

      const key = (yield* Effect.promise(() => storedVideoHasLocation(uploaded, bytes)))
        ? yield* Effect.promise(() => stripStoredVideo(uploaded, workspaceId, bytes, mime))
        : uploaded

      const row: AssetRow = { id: ulid(), workspace_id: workspaceId, kind: "video", r2_key: key, mime, bytes, width, height, duration_ms: durationMs, description: null }
      const stored = yield* insert(row, null, caps).pipe(Effect.onError(() => Effect.promise(() => env.MEDIA.delete(key))))

      if (!stored) {
        // The day's quota was spent by uploads that landed while this one streamed in.
        yield* Effect.promise(() => env.MEDIA.delete(key))

        return yield* new TooManyRequests({ message: "This workspace has used its uploads for the last 24 hours. Try again later.", retryAfter: DAY_MS / 1000 })
      }

      return row
    }).pipe(Effect.onError(() => Effect.promise(() => env.MEDIA.delete(uploaded))))
  })

/** Probe the stored container with bounded range reads, not a download or a decoder. */
const probeStoredVideo = async (key: string, bytes: number, signal: AbortSignal) => {
  for (let p = 0, n = 0; p + 8 <= bytes && n < MAX_TOP_LEVEL_BOXES; n++) {
    signal.throwIfAborted()
    const head = await rangeOf(key, p, Math.min(16, bytes - p))
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
    const short = view.getUint32(0)
    const header = short === 1 ? 16 : 8

    if (head.length < header) break
    const length = boxLength(view, short, bytes - p)

    if (!Number.isSafeInteger(length) || length < header || p + length > bytes) break

    if (new TextDecoder("latin1").decode(head.subarray(4, 8)) === "moov") {
      if (length > MAX_VIDEO_METADATA_BYTES) break
      const facts = readVideoFacts(await rangeOf(key, p, length))
      signal.throwIfAborted()

      if (facts) return facts
      break
    }

    p += length
  }

  throw new Error("Missing or invalid video metadata.")
}
