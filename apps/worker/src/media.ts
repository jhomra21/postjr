import type { MediaRef } from "@j-post/domain/api"
import type { RenditionProfile } from "@j-post/domain/networks"
import type { Image } from "@j-post/providers/adapter"
import { Effect } from "effect"
import { ulid } from "ulid"
import { sha256Hex } from "./crypto.ts"
import { first, run } from "./db.ts"
import { env } from "./env.ts"

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024
const MAX_SIDE = 12_000
const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"])

export interface AssetRow {
  readonly id: string
  readonly workspace_id: string
  readonly r2_key: string
  readonly mime: string
  readonly bytes: number
  readonly width: number
  readonly height: number
}

/** Per-network output: JPEG, long side capped, bytes capped by lowering quality. */
const PROFILES: Record<RenditionProfile, { readonly maxSide: number; readonly maxBytes: number }> = {
  bsky: { maxSide: 2000, maxBytes: 976 * 1024 },
  masto: { maxSide: 2560, maxBytes: 8 * 1024 * 1024 },
  fake: { maxSide: 1600, maxBytes: 5 * 1024 * 1024 },
}
const QUALITIES = [85, 75, 65, 55, 45] as const

export interface SnapshotImage {
  readonly key: string
  readonly mime: string
  readonly alt: string
  readonly width: number
  readonly height: number
}

/**
 * The bytes as a one-chunk stream. A Blob stream hands the Images binding 4 KiB
 * pieces, which it reads several times over: about 13 ms more CPU per rendition
 * of a 3 MB original, measured in workerd. The buffer stays usable afterwards.
 */
const streamOf = (bytes: Uint8Array<ArrayBuffer>) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })

export type UploadProblem = { readonly _tag: "TooLarge" | "Invalid"; readonly message: string }

/** Stores an uploaded image once per workspace (deduplicated by SHA-256). */
export const storeUpload = (workspaceId: string, bytes: Uint8Array<ArrayBuffer>) =>
  Effect.gen(function* () {
    if (bytes.length === 0) return yield* Effect.fail<UploadProblem>({ _tag: "Invalid", message: "The upload is empty." })
    if (bytes.length > MAX_UPLOAD_BYTES) return yield* Effect.fail<UploadProblem>({ _tag: "TooLarge", message: "Images must be 20 MB or smaller." })
    const info = yield* Effect.tryPromise({
      try: () => env.IMAGES.info(streamOf(bytes)),
      catch: (): UploadProblem => ({ _tag: "Invalid", message: "The file is not an image J-Post can read." }),
    })
    if (!("width" in info) || !ACCEPTED.has(info.format)) {
      return yield* Effect.fail<UploadProblem>({ _tag: "Invalid", message: "Use a JPEG, PNG, WebP or GIF image." })
    }
    if (info.width > MAX_SIDE || info.height > MAX_SIDE) {
      return yield* Effect.fail<UploadProblem>({ _tag: "Invalid", message: `Images must be at most ${MAX_SIDE} pixels on each side.` })
    }
    const sha = yield* Effect.promise(() => sha256Hex(bytes))
    const existing = yield* first<AssetRow>("SELECT * FROM media_asset WHERE workspace_id = ?1 AND sha256 = ?2", workspaceId, sha)
    if (existing) return existing
    const row: AssetRow = {
      id: ulid(),
      workspace_id: workspaceId,
      r2_key: `originals/${workspaceId}/${sha}`,
      mime: info.format,
      bytes: bytes.length,
      width: info.width,
      height: info.height,
    }
    yield* Effect.promise(() => env.MEDIA.put(row.r2_key, bytes, { httpMetadata: { contentType: row.mime } }))
    yield* run(
      "INSERT INTO media_asset (id, workspace_id, r2_key, mime, bytes, width, height, sha256, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
      row.id, row.workspace_id, row.r2_key, row.mime, row.bytes, row.width, row.height, sha, Date.now(),
    )
    return row
  })

export const findAssets = (workspaceId: string, ids: ReadonlyArray<string>) =>
  Effect.promise(() =>
    env.DB.prepare("SELECT * FROM media_asset WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))")
      .bind(workspaceId, JSON.stringify(ids))
      .all<AssetRow>(),
  ).pipe(Effect.map((r) => new Map(r.results.map((a) => [a.id, a]))))

const fetchObject = async (key: string) => {
  const object = await env.MEDIA.get(key)
  if (!object) throw new Error(`Missing media object ${key}`)
  return new Uint8Array(await object.arrayBuffer())
}

const readObject = (key: string) => Effect.promise(() => fetchObject(key))

export type OriginalReader = (key: string) => Effect.Effect<Uint8Array<ArrayBuffer>>

/** Reads each original at most once, for one request that builds several profiles from the same files. */
export const originalReader = (): OriginalReader => {
  const read = new Map<string, Promise<Uint8Array<ArrayBuffer>>>()
  return (key) =>
    Effect.promise(() => {
      const cached = read.get(key)
      if (cached) return cached
      const pending = fetchObject(key)
      read.set(key, pending)
      return pending
    })
}

interface RenditionRow {
  readonly r2_key: string
  readonly mime: string
  readonly width: number
  readonly height: number
}

/** Builds the network-specific rendition once and caches it in R2 and D1. */
const rendition = (asset: AssetRow, profile: RenditionProfile, readOriginal: OriginalReader) =>
  Effect.gen(function* () {
    const cached = yield* first<RenditionRow>("SELECT r2_key, mime, width, height FROM media_rendition WHERE asset_id = ?1 AND profile = ?2", asset.id, profile)
    if (cached) return cached
    const spec = PROFILES[profile]
    const original = yield* readOriginal(asset.r2_key)
    const scale = Math.min(1, spec.maxSide / Math.max(asset.width, asset.height))
    const width = Math.round(asset.width * scale)
    const height = Math.round(asset.height * scale)
    let output: Uint8Array<ArrayBuffer> | undefined
    for (const quality of QUALITIES) {
      const result = yield* Effect.promise(() =>
        env.IMAGES.input(streamOf(original)).transform({ width, height, fit: "scale-down" }).output({ format: "image/jpeg", quality }),
      )
      output = new Uint8Array(yield* Effect.promise(() => result.response().arrayBuffer()))
      if (output.length <= spec.maxBytes) break
    }
    if (!output || output.length > spec.maxBytes) return yield* Effect.die(new Error(`Could not fit image ${asset.id} under ${spec.maxBytes} bytes`))
    const row: RenditionRow = { r2_key: `renditions/${asset.id}/${profile}`, mime: "image/jpeg", width, height }
    yield* Effect.promise(() => env.MEDIA.put(row.r2_key, output, { httpMetadata: { contentType: row.mime } }))
    yield* run(
      "INSERT OR IGNORE INTO media_rendition (asset_id, profile, r2_key, mime, bytes, width, height) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      asset.id, profile, row.r2_key, row.mime, output.length, width, height,
    )
    return row
  })

/** Renditions for a publication snapshot, in post order. */
export const snapshotImages = (
  assets: ReadonlyMap<string, AssetRow>,
  media: ReadonlyArray<MediaRef>,
  profile: RenditionProfile,
  readOriginal: OriginalReader,
) =>
  Effect.forEach(media, (ref) =>
    Effect.map(rendition(assets.get(ref.assetId)!, profile, readOriginal), (r): SnapshotImage => ({ key: r.r2_key, mime: r.mime, alt: ref.alt, width: r.width, height: r.height })),
  )

export const loadImages = (images: ReadonlyArray<SnapshotImage>) =>
  Effect.forEach(images, (i) => Effect.map(readObject(i.key), (data): Image => ({ data, mime: i.mime, alt: i.alt, width: i.width, height: i.height })))
