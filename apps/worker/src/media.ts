import type { MediaRef } from "@j-post/domain/api"
import { IMAGE_MIME_TYPES, VIDEO_MIME_TYPES, VIDEO_TARGET, type MediaFacts } from "@j-post/domain/networks"
import type { Image, Video } from "@j-post/providers/adapter"
import { stripImageLocation, stripVideoLocation } from "@j-post/image/metadata"
import { Effect } from "effect"
import { ulid } from "ulid"
import { sha256Hex } from "./crypto.ts"
import { first, run } from "./db.ts"
import { env } from "./env.ts"

/**
 * The composer resizes, crops and trims. The Worker removes location on upload
 * and publication, including originals stored before upload stripping existed.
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

export type UploadProblem = { readonly _tag: "TooLarge" | "Invalid"; readonly message: string }
const problem = (_tag: UploadProblem["_tag"], message: string) => Effect.fail<UploadProblem>({ _tag, message })

const insert = (row: AssetRow, sha256: string | null) =>
  run(
    `INSERT INTO media_asset (id, workspace_id, kind, r2_key, mime, bytes, width, height, duration_ms, sha256, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    row.id, row.workspace_id, row.kind, row.r2_key, row.mime, row.bytes, row.width, row.height, row.duration_ms, sha256, Date.now(),
  )

/** Stores an uploaded image once per workspace (deduplicated by SHA-256). Only reads its header; never resizes. */
export const storeImage = (workspaceId: string, bytes: Uint8Array<ArrayBuffer>) =>
  Effect.gen(function* () {
    if (bytes.length === 0) return yield* problem("Invalid", "The upload is empty.")
    if (bytes.length > MAX_IMAGE_BYTES) return yield* problem("TooLarge", "Images must be 20 MB or smaller.")
    const info = yield* Effect.tryPromise({
      try: () => env.IMAGES.info(streamOf(bytes)),
      catch: (): UploadProblem => ({ _tag: "Invalid", message: "The file is not an image J-Post can read." }),
    })
    if (!("width" in info) || !IMAGE_MIME_TYPES.has(info.format)) return yield* problem("Invalid", "Use a JPEG, PNG, WebP or GIF image.")
    if (info.width > MAX_SIDE || info.height > MAX_SIDE) return yield* problem("Invalid", `Images must be at most ${MAX_SIDE} pixels on each side.`)
    const clean = stripImageLocation(bytes, info.format)
    const sha = yield* Effect.promise(() => sha256Hex(clean))
    const existing = yield* first<AssetRow>("SELECT * FROM media_asset WHERE workspace_id = ?1 AND sha256 = ?2", workspaceId, sha)
    if (existing && (yield* hasObject(existing.r2_key))) return existing
    // A row whose file is gone (a reset local bucket) gets the file back, so attaching the image again repairs it.
    const row: AssetRow = existing ?? {
      id: ulid(), workspace_id: workspaceId, kind: "image", r2_key: `originals/${workspaceId}/${sha}`,
      mime: info.format, bytes: clean.length, width: info.width, height: info.height, duration_ms: null,
    }
    yield* Effect.promise(() => env.MEDIA.put(row.r2_key, clean, { httpMetadata: { contentType: row.mime } }))
    if (!existing) yield* insert(row, sha)
    return row
  })

const wholeNumber = (value: string | null, max: number) => {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 && n <= max ? n : null
}

/** MP4 and modern QuickTime files open with an `ftyp` box; older QuickTime files may open with another top-level atom. */
const CONTAINER_START: Record<string, ReadonlySet<string>> = {
  "video/mp4": new Set(["ftyp"]),
  "video/quicktime": new Set(["ftyp", "moov", "wide", "free", "skip", "mdat"]),
}

/**
 * Streams an uploaded video into R2, buffering only bounded container metadata
 * to remove location without touching samples. The client states the display size and duration in headers (the
 * composer reads them with Mediabunny); the networks check them again. Only the
 * container's first box is read back, to refuse files that are not video.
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
    const key = `originals/${workspaceId}/${ulid()}`
    const fixed = new FixedLengthStream(bytes)
    request.body.pipeThrough(stripVideoLocation()).pipeTo(fixed.writable).catch(() => {})
    yield* Effect.promise(() => env.MEDIA.put(key, fixed.readable, { httpMetadata: { contentType: mime } }))
    const box = yield* Effect.promise(() => env.MEDIA.get(key, { range: { offset: 4, length: 4 } }).then((o) => o?.text() ?? ""))
    if (!CONTAINER_START[mime]!.has(box)) {
      yield* Effect.promise(() => env.MEDIA.delete(key))
      return yield* problem("Invalid", "The file is not an MP4 or QuickTime video.")
    }
    const row: AssetRow = { id: ulid(), workspace_id: workspaceId, kind: "video", r2_key: key, mime, bytes, width, height, duration_ms: durationMs }
    yield* insert(row, null)
    return row
  })

export const findAssets = (workspaceId: string, ids: ReadonlyArray<string>) =>
  Effect.promise(() =>
    env.DB.prepare("SELECT * FROM media_asset WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))")
      .bind(workspaceId, JSON.stringify(ids))
      .all<AssetRow>(),
  ).pipe(Effect.map((r) => new Map(r.results.map((a) => [a.id, a]))))

/** What a publication sends: the stored files themselves, in post order. */
export const snapshotMedia = (assets: ReadonlyMap<string, AssetRow>, media: ReadonlyArray<MediaRef>) => {
  const images: Array<SnapshotImage> = []
  let video: SnapshotVideo | undefined
  for (const ref of media) {
    const a = assets.get(ref.assetId)!
    const base = { key: a.r2_key, mime: a.mime, alt: ref.alt, width: a.width, height: a.height }
    if (a.kind === "video") video = { ...base, bytes: a.bytes, durationMs: a.duration_ms ?? 0 }
    else images.push(base)
  }
  return { images, ...(video ? { video } : {}) }
}

export const hasObject = (key: string) => Effect.promise(async () => (await env.MEDIA.head(key)) !== null)

const fetchObject = async (key: string) => {
  const object = await env.MEDIA.get(key)
  if (!object) throw new Error(`Missing media object ${key}`)
  return object
}

/** Images are at most a few MB, so they are read whole. Null when one is missing from R2. */
export const loadImages = (images: ReadonlyArray<SnapshotImage>) =>
  Effect.forEach(images, (i) =>
    Effect.promise(async (): Promise<Image | null> => {
      const object = await env.MEDIA.get(i.key)
      if (!object) return null
      return { data: stripImageLocation(new Uint8Array(await object.arrayBuffer()), i.mime), mime: i.mime, alt: i.alt, width: i.width, height: i.height }
    }),
  ).pipe(Effect.map((list) => (list.every((i): i is Image => i !== null) ? list : null)))

/** A video for an adapter: opened as a fresh stream on each call, never read into memory here. */
export const videoOf = (v: SnapshotVideo): Video => ({
  mime: v.mime,
  alt: v.alt,
  width: v.width,
  height: v.height,
  durationMs: v.durationMs,
  bytes: v.bytes,
  open: () => Effect.promise(async () => (await fetchObject(v.key)).body.pipeThrough(stripVideoLocation())),
})
