import { stripImageLocation } from "@j-post/image/metadata"
import { Effect, Exit, Option, Schema } from "effect"
import { decrypt, encrypt } from "./crypto.ts"
import { env } from "./env.ts"
import { objectResponse } from "./stored-file.ts"

/**
 * Links that networks which fetch media themselves (Threads, Instagram,
 * TikTok) download a post's files from. The path holds the file's key,
 * type and expiry, sealed with the master key (AES-GCM, its own scope), so a
 * link reveals nothing and cannot be forged or extended; it expires after
 * PUBLIC_MEDIA_TTL_MS. Images are served with location stripped again, as the
 * publisher does for networks it uploads to. Never store or log these URLs.
 */

/** Long enough for a network to fetch a video it processes asynchronously (Meta gives up after 30 minutes, TikTok after an hour). */
const PUBLIC_MEDIA_TTL_MS = 2 * 60 * 60 * 1000
const SCOPE = ["public-media"]
export const PUBLIC_MEDIA_PATH = "/v1/public-media/"

const Item = Schema.Struct({
  k: Schema.String,
  m: Schema.String,
  t: Schema.Literals(["image", "video"]),
  b: Schema.Finite,
  e: Schema.Finite,
})

const decodeItem = Schema.decodeUnknownOption(Schema.fromJsonString(Item))

const toBase64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
const fromBase64Url = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0))

/** A public, expiring link to one stored file. `bytes` is the stored size; images may pass 0. */
export const publicMediaUrl = (file: { readonly key: string; readonly mime: string; readonly kind: "image" | "video"; readonly bytes: number }) =>
  Effect.map(
    encrypt(JSON.stringify({ k: file.key, m: file.mime, t: file.kind, b: file.bytes, e: Date.now() + PUBLIC_MEDIA_TTL_MS }), SCOPE),
    (sealed) => `${env.APP_URL}${PUBLIC_MEDIA_PATH}${toBase64Url(sealed)}`,
  )

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } })

/** GET or HEAD a public media link. Any bad, foreign or expired link is a plain 404. */
export const servePublicMedia = (request: Request) =>
  Effect.gen(function* () {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } })
    const token = new URL(request.url).pathname.slice(PUBLIC_MEDIA_PATH.length)
    const opened = yield* Effect.exit(Effect.suspend(() => decrypt(fromBase64Url(token), SCOPE)))
    const item = Exit.isSuccess(opened) ? decodeItem(opened.value) : undefined

    if (!item || Option.isNone(item) || item.value.e < Date.now()) return notFound()
    const { k: key, m: mime, t: kind, b: bytes } = item.value

    if (kind === "image") {
      const object = yield* Effect.promise(() => env.MEDIA.get(key))

      if (!object) return notFound()
      const clean = stripImageLocation(new Uint8Array(yield* Effect.promise(() => object.arrayBuffer())), mime)
      const headers = { "content-type": mime, "content-length": String(clean.byteLength), "cache-control": "no-store" }

      return new Response(request.method === "HEAD" ? null : clean, { headers })
    }

    if (request.method === "HEAD") {
      const head = yield* Effect.promise(() => env.MEDIA.head(key))

      if (!head) return notFound()

      return new Response(null, { headers: { "content-type": mime, "content-length": String(bytes), "accept-ranges": "bytes", "cache-control": "no-store" } })
    }

    const ranged = request.headers.has("range")
    const object = yield* Effect.promise(() => env.MEDIA.get(key, ranged ? { range: request.headers } : {}))

    return object ? objectResponse(object, { mime, bytes }, ranged, "no-store") : notFound()
  })
