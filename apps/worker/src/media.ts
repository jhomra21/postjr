import { Invalid, type MediaRef, TooLarge, TooManyRequests } from "@postjr/domain/api"
import { fitSizeFor, IMAGE_MIME_TYPES, type MediaFacts } from "@postjr/domain/networks"
import type { Image, MixedItem, Video } from "@postjr/providers/adapter"
import { readImageCaption, stripImageLocation } from "@postjr/image/metadata"
import { Effect } from "effect"
import { ulid } from "ulid"
import { sha256Hex } from "./crypto.ts"
import { all, first, run, stmt } from "./db.ts"
import { env } from "./env.ts"
import { DAY_MS } from "./limits.ts"
import { ORPHAN_ASSETS_SQL } from "./media-sweep.ts"
import { publicMediaUrl } from "./public-media.ts"

/**
 * The composer resizes, crops, trims and strips location. The Worker strips
 * location again on upload, for API clients, and from images on publication,
 * since images stored before upload stripping kept their metadata. No video was
 * stored before it, so stored videos go out as they are.
 */

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024
export const MAX_SIDE = 12_000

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
  /** Set on an image PostJr generated (generate-image.ts); rows read with `SELECT *` carry them, the ones a store builds do not. */
  readonly generated_model?: string | null
  readonly generated_prompt?: string | null
}

export const mediaView = (a: AssetRow) => ({
  id: a.id, kind: a.kind, mime: a.mime, bytes: a.bytes, width: a.width, height: a.height, durationMs: a.duration_ms, url: `/v1/media/${a.id}/file`,
  ...(a.generated_model && { generated: { model: a.generated_model, prompt: a.generated_prompt ?? "" } }),
})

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

/** A file of a post that mixes images and videos, kept in the order the person set. */
export type SnapshotItem = (SnapshotImage & { readonly kind: "image" }) | (SnapshotVideo & { readonly kind: "video" })

/** The bytes as a one-chunk stream; a Blob stream would hand the Images binding 4 KiB pieces. */
export const streamOf = (bytes: Uint8Array<ArrayBuffer>) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })

export const problem = (kind: "TooLarge" | "Invalid", message: string) => Effect.fail(kind === "TooLarge" ? new TooLarge({ message }) : new Invalid({ message }))

/** What a workspace may hold of uploads in the last day: files, and bytes. */
export interface UploadCaps {
  readonly files: number
  readonly bytes: number
}

/**
 * Writes the asset row, the one write that makes an upload exist (its file is in R2 first), and answers whether it did. The count
 * of the day's uploads and their bytes ride on the insert, so concurrent uploads cannot each pass a check made before any of them
 * landed; a second upload of the same bytes finds the row of the first (the unique SHA) and writes nothing.
 */
export const insert = (row: AssetRow, sha256: string | null, caps: UploadCaps) => {
  const now = Date.now()

  return run(
    `INSERT INTO media_asset (id, workspace_id, kind, r2_key, mime, bytes, width, height, duration_ms, sha256, description, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
     WHERE (SELECT COUNT(*) FROM media_asset WHERE workspace_id = ?2 AND created_at > ?13) < ?14
       AND (SELECT COALESCE(SUM(bytes), 0) FROM media_asset WHERE workspace_id = ?2 AND created_at > ?13) + ?6 <= ?15
     ON CONFLICT (workspace_id, sha256) DO NOTHING`,
    row.id, row.workspace_id, row.kind, row.r2_key, row.mime, row.bytes, row.width, row.height, row.duration_ms, sha256, row.description, now,
    now - DAY_MS, caps.files, caps.bytes,
  ).pipe(Effect.map((changes) => changes === 1))
}

const OVER_LIMIT = new Error("The upload is over the size limit.")

/**
 * An image upload's body, counted as it streams in: a request with no
 * Content-Length, or one that understates it, is stopped at the limit instead
 * of being buffered whole first.
 */
export const readImageBody = (request: Pick<Request, "body">) =>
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
export const storeImage = (workspaceId: string, bytes: Uint8Array<ArrayBuffer>, caps: UploadCaps) =>
  Effect.gen(function* () {
    if (bytes.length === 0) return yield* problem("Invalid", "The upload is empty.")

    if (bytes.length > MAX_IMAGE_BYTES) return yield* problem("TooLarge", "Images must be 20 MB or smaller.")

    const info = yield* Effect.tryPromise({
      try: () => env.IMAGES.info(streamOf(bytes)),
      catch: () => new Invalid({ message: "The file is not an image PostJr can read." }),
    })

    if (!("width" in info) || !IMAGE_MIME_TYPES.has(info.format)) return yield* problem("Invalid", "Use a JPEG, PNG, WebP or GIF image.")

    if (info.width > MAX_SIDE || info.height > MAX_SIDE) return yield* problem("Invalid", `Images must be at most ${MAX_SIDE} pixels on each side.`)
    const description = readImageCaption(bytes, info.format)
    const clean = stripImageLocation(bytes, info.format)
    const sha = yield* Effect.promise(() => sha256Hex(clean))
    const existing = yield* first<AssetRow>("SELECT * FROM media_asset WHERE workspace_id = ?1 AND sha256 = ?2", workspaceId, sha)

    if (existing && (yield* hasObject(existing.r2_key))) {
      // Found again, so it is in use now: the orphan sweep ages it from here, and not from its first upload. created_at stays, which is what the day's quota counts.
      yield* run("UPDATE media_asset SET last_used_at = ?3, description = COALESCE(description, ?1) WHERE id = ?2", description, existing.id, Date.now())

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

    if (existing) {
      yield* run("UPDATE media_asset SET last_used_at = ?3, description = COALESCE(description, ?1) WHERE id = ?2", description, existing.id, Date.now())

      return row
    }

    if (yield* insert(row, sha, caps)) return row

    // Nothing was written: another upload of these bytes landed first, or the day's quota was spent meanwhile. Either way this upload's file is not wanted.
    yield* Effect.promise(() => env.MEDIA.delete(row.r2_key))
    const winner = yield* first<AssetRow>("SELECT * FROM media_asset WHERE workspace_id = ?1 AND sha256 = ?2", workspaceId, sha)

    if (winner) return winner

    return yield* new TooManyRequests({ message: "This workspace has used its uploads for the last 24 hours. Try again later.", retryAfter: DAY_MS / 1000 })
  })

export const findAssets = (workspaceId: string, ids: ReadonlyArray<string>) =>
  all<AssetRow>("SELECT * FROM media_asset WHERE +workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))", workspaceId, JSON.stringify(ids)).pipe(
    Effect.map((rows) => new Map(rows.map((a) => [a.id, a]))),
  )

export const snapshotMedia = (assets: ReadonlyMap<string, AssetRow>, media: ReadonlyArray<MediaRef>) => {
  const images: Array<SnapshotImage> = []
  const items: Array<SnapshotItem> = []
  let video: SnapshotVideo | undefined

  for (const ref of media) {
    const a = assets.get(ref.assetId)!
    const base = { key: a.r2_key, mime: a.mime, alt: ref.alt ?? "", width: a.width, height: a.height }

    if (a.kind === "video") {
      video = { ...base, bytes: a.bytes, durationMs: a.duration_ms ?? 0 }
      items.push({ ...video, kind: "video" })
    } else {
      images.push(base)
      items.push({ ...base, kind: "image" })
    }
  }

  // Only a network that takes images and videos together (Instagram) is handed a mix, and only as `items`; every other post keeps `images` or `video`.
  return video !== undefined && items.length > 1 ? { images: [], video: undefined, items } : { images, video }
}

export const hasObject = (key: string) => Effect.promise(async () => (await env.MEDIA.head(key)) !== null)

/** Assets this old with nothing naming them are orphans. A week covers a draft's scratch media between two sittings. */
export const ORPHAN_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** Assets one sweep removes from a workspace: one D1 statement and one R2 delete call, whatever the backlog. The next week takes the rest. */
export const SWEEP_LIMIT = 100

/** The workspaces with files old enough to be orphans. */
export const sweepableWorkspaces = (now: number) =>
  Effect.map(
    all<{ workspace_id: string }>("SELECT DISTINCT workspace_id FROM media_asset WHERE COALESCE(last_used_at, created_at) < ?1", now - ORPHAN_AGE_MS),
    (rows) => rows.map((r) => r.workspace_id),
  )

/**
 * The weekly sweep of one workspace: deletes media_asset rows older than ORPHAN_AGE_MS that no
 * post's media or canvas and no publication snapshot names, then their R2
 * objects. Posts name assets by id; snapshots name R2 keys (see
 * ORPHAN_ASSETS_SQL). The row goes first, so a failed R2 delete leaves an
 * unreachable file and never a row that points at a missing one.
 */
export const sweepOrphanMedia = (workspaceId: string, now: number) =>
  Effect.gen(function* () {
    const { results } = yield* Effect.promise(() =>
      stmt(ORPHAN_ASSETS_SQL, now - ORPHAN_AGE_MS, SWEEP_LIMIT, workspaceId).all<{ r2_key: string }>(),
    )

    if (results.length === 0) return
    yield* Effect.promise(() => env.MEDIA.delete(results.map((r) => r.r2_key)))
    console.log(`orphan media sweep removed ${results.length} assets of ${workspaceId}`)
  })

export const fetchObject = async (key: string, range?: R2Range) => {
  const object = await env.MEDIA.get(key, range ? { range } : {})

  if (!object) throw new Error(`Missing media object ${key}`)

  return object
}

/**
 * The post's images for an adapter, or null when one is missing from R2. Only
 * their presence is checked here; bytes are read (and stripped of location)
 * only by adapters that upload them, and networks that fetch media get a link.
 */
const imageOf = (i: SnapshotImage): Image => ({
  mime: i.mime,
  alt: i.alt,
  width: i.width,
  height: i.height,
  read: Effect.promise(async () => stripImageLocation(new Uint8Array(await (await fetchObject(i.key)).arrayBuffer()), i.mime)),
  // Images are streamed whole; only video links carry a size, for the Range answer.
  publicUrl: publicMediaUrl({ key: i.key, mime: i.mime, kind: "image", bytes: 0 }),
  fittedUrl: (fit) => publicMediaUrl({ key: i.key, mime: i.mime, kind: "image", bytes: 0, fit: fitSizeFor(fit, i.width, i.height) ?? (fit.native.has(i.mime) ? undefined : { width: i.width, height: i.height }) }),
})

export const imagesOf = (images: ReadonlyArray<SnapshotImage>) =>
  Effect.forEach(images, (i) => hasObject(i.key)).pipe(Effect.map((present) => (present.every(Boolean) ? images.map(imageOf) : null)))

/** The files of a mixed post for an adapter, in order, or null when one is missing from R2. */
export const mixedOf = (items: ReadonlyArray<SnapshotItem>) =>
  Effect.forEach(items, (i) => hasObject(i.key)).pipe(
    Effect.map((present) => (present.every(Boolean) ? items.map((i): MixedItem => (i.kind === "video" ? { kind: "video", video: videoOf(i) } : { kind: "image", image: imageOf(i) })) : null)),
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
