import { Invalid, type MediaRef, TooLarge } from "@j-post/domain/api"
import { IMAGE_MIME_TYPES, VIDEO_MIME_TYPES, VIDEO_TARGET, type MediaFacts } from "@j-post/domain/networks"
import type { Image, Video } from "@j-post/providers/adapter"
import { MAX_VIDEO_METADATA_BYTES, VIDEO_METADATA_BOXES, hasLocation, readImageCaption, stripImageLocation, stripVideoLocation } from "@j-post/image/metadata"
import { Effect, Schema } from "effect"
import { ulid } from "ulid"
import { sha256Hex } from "./crypto.ts"
import { first, run, stmt } from "./db.ts"
import { env } from "./env.ts"
import { ORPHAN_ASSETS_SQL } from "./media-sweep.ts"
import { publicMediaUrl } from "./public-media.ts"

/**
 * The composer resizes, crops, trims and strips location. The Worker strips
 * location again on upload, for API clients, and from images on publication,
 * since images stored before upload stripping kept their metadata. No video was
 * stored before it, so stored videos go out as they are.
 */

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_SIDE = 12_000
const MAX_DURATION_MS = 3 * 60 * 60_000

export interface AssetRow {
  readonly id: string
  readonly workspace_id: string
  readonly kind: "image" | "video"
  readonly r2_key: string
  readonly mime: string
  readonly bytes: number
  readonly width: number
  readonly height: number
  readonly duration_ms: number | null
  readonly description: string | null
}

export const factsOf = (a: AssetRow): MediaFacts => ({ kind: a.kind, mime: a.mime, bytes: a.bytes, width: a.width, height: a.height, durationMs: a.duration_ms })

export interface SnapshotImage {
  readonly key: string
  readonly mime: string
  readonly alt: string
  readonly width: number
  readonly height: number
}

export interface SnapshotVideo extends SnapshotImage {
  readonly bytes: number
  readonly durationMs: number
}

/** The bytes as a one-chunk stream; a Blob stream would hand the Images binding 4 KiB pieces. */
const streamOf = (bytes: Uint8Array<ArrayBuffer>) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })

/** What an upload or a description can fail with: the contract's own errors, answered as they are. */
export type UploadProblem = TooLarge | Invalid

const problem = (kind: "TooLarge" | "Invalid", message: string) => Effect.fail(kind === "TooLarge" ? new TooLarge({ message }) : new Invalid({ message }))

const noAltText = () => new Invalid({ message: "Every image and video needs alt text." })

const insert = (row: AssetRow, sha256: string | null) =>
  run(
    `INSERT INTO media_asset (id, workspace_id, kind, r2_key, mime, bytes, width, height, duration_ms, sha256, description, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    row.id, row.workspace_id, row.kind, row.r2_key, row.mime, row.bytes, row.width, row.height, row.duration_ms, sha256, row.description, Date.now(),
  )

const OVER_LIMIT = new Error("The upload is over the size limit.")

/**
 * An image upload's body, counted as it streams in: a request with no
 * Content-Length, or one that understates it, is stopped at the limit instead
 * of being buffered whole first.
 */
export const readImageBody = (request: Request) =>
  Effect.promise(async () => {
    let received = 0

    const limit = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.length

        if (received > MAX_IMAGE_BYTES) controller.error(OVER_LIMIT)
        else controller.enqueue(chunk)
      },
    })

    return new Uint8Array(await new Response(request.body?.pipeThrough(limit)).arrayBuffer())
  }).pipe(Effect.catchDefect((defect) => (defect === OVER_LIMIT ? problem("TooLarge", "Images must be 20 MB or smaller.") : Effect.die(defect))))

/** Stores an uploaded image once per workspace (deduplicated by SHA-256). Only reads its header; never resizes. */
export const storeImage = (workspaceId: string, bytes: Uint8Array<ArrayBuffer>) =>
  Effect.gen(function* () {
    if (bytes.length === 0) return yield* problem("Invalid", "The upload is empty.")

    if (bytes.length > MAX_IMAGE_BYTES) return yield* problem("TooLarge", "Images must be 20 MB or smaller.")

    const info = yield* Effect.tryPromise({
      try: () => env.IMAGES.info(streamOf(bytes)),
      catch: () => new Invalid({ message: "The file is not an image J-Post can read." }),
    })

    if (!("width" in info) || !IMAGE_MIME_TYPES.has(info.format)) return yield* problem("Invalid", "Use a JPEG, PNG, WebP or GIF image.")

    if (info.width > MAX_SIDE || info.height > MAX_SIDE) return yield* problem("Invalid", `Images must be at most ${MAX_SIDE} pixels on each side.`)
    const description = readImageCaption(bytes, info.format)
    const clean = stripImageLocation(bytes, info.format)
    const sha = yield* Effect.promise(() => sha256Hex(clean))
    const existing = yield* first<AssetRow>("SELECT * FROM media_asset WHERE workspace_id = ?1 AND sha256 = ?2", workspaceId, sha)

    if (existing && (yield* hasObject(existing.r2_key))) {
      if (description && !existing.description) yield* run("UPDATE media_asset SET description = ?1 WHERE id = ?2", description, existing.id)

      return { ...existing, description: existing.description ?? description }
    }

    // A row whose file is gone (a reset local bucket) gets the file back, so attaching the image again repairs it.
    // The SHA only finds duplicates: a key of its own per object keeps the sweep, which deletes the row and then the
    // file, from deleting the file of a row an upload of the same bytes created in between.
    const row: AssetRow = existing ?? {
      id: ulid(), workspace_id: workspaceId, kind: "image", r2_key: `originals/${workspaceId}/${sha}-${ulid()}`,
      mime: info.format, bytes: clean.length, width: info.width, height: info.height, duration_ms: null, description,
    }

    yield* Effect.promise(() => env.MEDIA.put(row.r2_key, clean, { httpMetadata: { contentType: row.mime } }))

    if (!existing) yield* insert(row, sha)
    else if (description && !existing.description) yield* run("UPDATE media_asset SET description = ?1 WHERE id = ?2", description, existing.id)

    return row
  })

const base64 = (bytes: Uint8Array) => {
  let binary = ""

  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))

  return btoa(binary)
}

export const MAX_FRAME_BYTES = 2 * 1024 * 1024

/**
 * The JPEG frame a describe request carries, or undefined when its body is not
 * declared image/jpeg (such a body is ignored, not refused). Checked in this
 * order, as the handler always has: declared length, actual length, JPEG magic.
 */
export const readFrame = (request: Request) =>
  Effect.gen(function* () {
    if (Number(request.headers.get("content-length")) > MAX_FRAME_BYTES) return yield* new Invalid({ message: "Description frames must be 2 MB or smaller." })

    const input = request.headers.get("content-type")?.split(";")[0] === "image/jpeg"
      ? new Uint8Array(yield* Effect.promise(() => request.arrayBuffer()))
      : undefined

    if (input && input.length > MAX_FRAME_BYTES) return yield* new Invalid({ message: "Description frames must be 2 MB or smaller." })

    if (input && (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8)) return yield* new Invalid({ message: "Send a JPEG frame." })

    return input
  })

export const describeAsset = (row: AssetRow, frame?: Uint8Array<ArrayBuffer>, language = "en") =>
  Effect.gen(function* () {
    if (row.description?.trim()) return row.description

    if (row.kind === "video" && !frame) return yield* problem("Invalid", "Every image and video needs alt text.")

    const jpegInfo = yield* Effect.tryPromise({
      try: async () => env.IMAGES.info(frame ? streamOf(frame) : (await fetchObject(row.r2_key)).body),
      catch: noAltText,
    })

    if (!("width" in jpegInfo)) return yield* problem("Invalid", "Every image and video needs alt text.")
    const scale = Math.min(1, 1024 / Math.max(jpegInfo.width, jpegInfo.height))
    const width = Math.max(1, Math.round(jpegInfo.width * scale))
    const height = Math.max(1, Math.round(jpegInfo.height * scale))

    const jpeg = yield* Effect.tryPromise({
      try: async () => {
        const input = env.IMAGES.input(frame ? streamOf(frame) : (await fetchObject(row.r2_key)).body)
        const output = await input.transform({ width, height, fit: "scale-down" }).output({ format: "image/jpeg" })

        return new Uint8Array(await output.response().arrayBuffer())
      },
      catch: noAltText,
    })

    const dimensions = { width, height }
    let alt: string

    if (env.FAKE_PROVIDER_URL) {
      alt = yield* Effect.tryPromise({
        try: async () => {
          const response = await fetch(`${env.FAKE_PROVIDER_URL}/describe`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ image: `data:image/jpeg;base64,${base64(jpeg)}`, language, ...dimensions }),
          })

          if (!response.ok) throw new Error("Description failed")

          return (await Schema.decodeUnknownPromise(Schema.Struct({ alt: Schema.String }))(await response.json())).alt
        },
        catch: noAltText,
      })
    } else {
      alt = yield* Effect.tryPromise({
        try: async () => {
          const result = await env.AI.run("@cf/google/gemma-4-26b-a4b-it", {
            messages: [{
              role: "user",
              content: [
                { type: "text", text: `Write one plain sentence of alt text describing what matters to someone who cannot see this image. Do not say "image of". Use ${language}. Keep it under 150 characters.` },
                { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64(jpeg)}`, detail: "low" } },
              ],
            }],
            max_completion_tokens: 100,
            chat_template_kwargs: { enable_thinking: false, clear_thinking: true },
            temperature: 0.2,
            store: false,
          })

          // SAFETY: the model answers in the OpenAI chat shape (Workers AI docs); workers-types gives the call no answer type.
          const choices = (result as { choices?: Array<{ message?: { content?: string | null } }> }).choices

          const answer = choices?.[0]?.message?.content?.trim().replace(/^["']|["']$/g, "").slice(0, 150)

          if (!answer) throw new Error("No description")

          return answer
        },
        catch: noAltText,
      })
    }

    alt = alt.trim().slice(0, 150)

    if (!alt) return yield* problem("Invalid", "Every image and video needs alt text.")
    yield* run("UPDATE media_asset SET description = ?1 WHERE workspace_id = ?2 AND id = ?3", alt, row.workspace_id, row.id)

    return alt
  })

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
export const storeVideo = (workspaceId: string, request: Request) =>
  Effect.gen(function* () {
    const mime = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase()

    if (!VIDEO_MIME_TYPES.has(mime)) return yield* problem("Invalid", "Use an MP4 or QuickTime video.")
    const bytes = wholeNumber(request.headers.get("content-length"), Number.MAX_SAFE_INTEGER)

    if (bytes === null || !request.body) return yield* problem("Invalid", "Send the video with a Content-Length header.")

    if (bytes > VIDEO_TARGET.maxBytes) return yield* problem("TooLarge", `Videos must be ${VIDEO_TARGET.maxBytes / 1_000_000} MB or smaller.`)
    const width = wholeNumber(request.headers.get("x-media-width"), MAX_SIDE)
    const height = wholeNumber(request.headers.get("x-media-height"), MAX_SIDE)
    const durationMs = wholeNumber(request.headers.get("x-media-duration-ms"), MAX_DURATION_MS)

    if (width === null || height === null || durationMs === null) {
      return yield* problem("Invalid", "Send x-media-width, x-media-height and x-media-duration-ms with a video.")
    }

    const uploaded = `originals/${workspaceId}/${ulid()}`
    yield* Effect.promise(() => env.MEDIA.put(uploaded, request.body, { httpMetadata: { contentType: mime } }))
    const box = yield* Effect.promise(() => env.MEDIA.get(uploaded, { range: { offset: 4, length: 4 } }).then((o) => o?.text() ?? ""))

    if (!CONTAINER_START.get(mime)!.has(box)) {
      yield* Effect.promise(() => env.MEDIA.delete(uploaded))

      return yield* problem("Invalid", "The file is not an MP4 or QuickTime video.")
    }

    const key = (yield* Effect.promise(() => storedVideoHasLocation(uploaded, bytes)))
      ? yield* Effect.promise(() => stripStoredVideo(uploaded, workspaceId, bytes, mime))
      : uploaded

    const row: AssetRow = { id: ulid(), workspace_id: workspaceId, kind: "video", r2_key: key, mime, bytes, width, height, duration_ms: durationMs, description: null }
    yield* insert(row, null)

    return row
  })

export const findAssets = (workspaceId: string, ids: ReadonlyArray<string>) =>
  Effect.promise(() =>
    env.DB.prepare("SELECT * FROM media_asset WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))")
      .bind(workspaceId, JSON.stringify(ids))
      .all<AssetRow>(),
  ).pipe(Effect.map((r) => new Map(r.results.map((a) => [a.id, a]))))

export const snapshotMedia = (assets: ReadonlyMap<string, AssetRow>, media: ReadonlyArray<MediaRef>) => {
  const images: Array<SnapshotImage> = []
  let video: SnapshotVideo | undefined

  for (const ref of media) {
    const a = assets.get(ref.assetId)!
    const base = { key: a.r2_key, mime: a.mime, alt: ref.alt ?? "", width: a.width, height: a.height }

    if (a.kind === "video") video = { ...base, bytes: a.bytes, durationMs: a.duration_ms ?? 0 }
    else images.push(base)
  }

  return { images, video }
}

export const hasObject = (key: string) => Effect.promise(async () => (await env.MEDIA.head(key)) !== null)

/** Assets this old with nothing naming them are orphans. A week covers a draft's scratch media between two sittings. */
export const ORPHAN_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** Assets one sweep removes: one D1 statement and one R2 delete call, whatever the backlog. The next week takes the rest. */
export const SWEEP_LIMIT = 100

/**
 * The weekly sweep: deletes media_asset rows older than ORPHAN_AGE_MS that no
 * post's media or canvas and no publication snapshot names, then their R2
 * objects. Posts name assets by id; snapshots name R2 keys (see
 * ORPHAN_ASSETS_SQL). The row goes first, so a failed R2 delete leaves an
 * unreachable file and never a row that points at a missing one.
 */
export const sweepOrphanMedia = (now: number) =>
  Effect.gen(function* () {
    const { results } = yield* Effect.promise(() =>
      stmt(ORPHAN_ASSETS_SQL, now - ORPHAN_AGE_MS, SWEEP_LIMIT).all<{ r2_key: string }>(),
    )

    if (results.length > 0) yield* Effect.promise(() => env.MEDIA.delete(results.map((r) => r.r2_key)))
    console.log(`orphan media sweep removed ${results.length} assets`)

    return results.length
  })

const fetchObject = async (key: string, range?: R2Range) => {
  const object = await env.MEDIA.get(key, range ? { range } : {})

  if (!object) throw new Error(`Missing media object ${key}`)

  return object
}

/**
 * The post's images for an adapter, or null when one is missing from R2. Only
 * their presence is checked here; bytes are read (and stripped of location)
 * only by adapters that upload them, and networks that fetch media get a link.
 */
export const imagesOf = (images: ReadonlyArray<SnapshotImage>) =>
  Effect.forEach(images, (i) => hasObject(i.key)).pipe(
    Effect.map((present) =>
      present.every(Boolean)
        ? images.map((i): Image => ({
            mime: i.mime,
            alt: i.alt,
            width: i.width,
            height: i.height,
            read: Effect.promise(async () => stripImageLocation(new Uint8Array(await (await fetchObject(i.key)).arrayBuffer()), i.mime)),
            publicUrl: publicMediaUrl({ key: i.key, mime: i.mime, kind: "image", bytes: 0 }),
          }))
        : null,
    ),
  )

/** A video for an adapter: opened as a fresh stream on each call, never read into memory here. */
export const videoOf = (v: SnapshotVideo): Video => ({
  mime: v.mime,
  alt: v.alt,
  width: v.width,
  height: v.height,
  durationMs: v.durationMs,
  bytes: v.bytes,
  // Effect.promise runs its function on every execution, so each yield* opens a fresh stream.
  open: Effect.promise(async () => (await fetchObject(v.key)).body),
  openRange: (offset, length) => Effect.promise(async () => (await fetchObject(v.key, { offset, length })).body),
  publicUrl: publicMediaUrl({ key: v.key, mime: v.mime, kind: "video", bytes: v.bytes }),
})
