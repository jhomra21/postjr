import { NotFound } from "@postjr/domain/api"
import { Effect, Exit, Option, Schema } from "effect"
import { base64url, decrypt, encrypt, fromBase64url } from "./crypto.ts"
import { env } from "./env.ts"
import { spendRequest } from "./limits.ts"
import { mediaView } from "./media.ts"
import { storeUpload } from "./media-upload.ts"
import { testTimings } from "./test-timings.ts"

/**
 * An address that takes one workspace's uploads without credentials, for an agent that has a file but no public URL for it. Like
 * public-media.ts the link is sealed with the master key (AES-GCM, its own scope), so it names its workspace and expiry and cannot be
 * forged or extended. It is stateless: it expires, and takes more files until then. Never store or log these URLs.
 */
const UPLOAD_LINK_TTL_MS = 10 * 60_000
const SCOPE = ["media-upload-link"]
export const UPLOAD_LINK_PATH = "/v1/upload-links/"

const Link = Schema.Struct({ w: Schema.String, e: Schema.Finite })
const decodeLink = Schema.decodeUnknownOption(Schema.fromJsonString(Link))

export const createUploadLink = (workspaceId: string) =>
  Effect.gen(function* () {
    const expiresAt = Date.now() + ((yield* testTimings(workspaceId)).uploadLinkTtlMs ?? UPLOAD_LINK_TTL_MS)
    const sealed = yield* encrypt(JSON.stringify({ w: workspaceId, e: expiresAt }), SCOPE)

    return { uploadUrl: `${env.APP_URL}${UPLOAD_LINK_PATH}${base64url(sealed)}`, expiresAt }
  })

const STATUS = new Map([["NotFound", 404], ["Invalid", 422], ["TooLarge", 413], ["TooManyRequests", 429]])

/**
 * POST or PUT of a file to a link. Not part of the API contract: the router caps a path parameter at 100 characters and a sealed link
 * is longer, so like public media it is read from the path here. Errors keep the API's shape, and never repeat the link.
 */
export const receiveUpload = (request: Request) =>
  Effect.gen(function* () {
    const { pathname } = new URL(request.url)

    if (request.method !== "POST" && request.method !== "PUT") return new Response(null, { status: 405, headers: { allow: "POST, PUT" } })

    const workspaceId = yield* openUploadLink(pathname.slice(UPLOAD_LINK_PATH.length))

    // The link stands in for the API's sign-in, so its uploads count against the same per-minute allowance.
    yield* spendRequest(workspaceId, request.method)

    return Response.json(mediaView(yield* storeUpload(workspaceId, request)), { headers: { "cache-control": "no-store" } })
  }).pipe(
    Effect.catch((e) =>
      Effect.succeed(
        Response.json(
          { _tag: e._tag, message: e.message, ...("retryAfter" in e && { retryAfter: e.retryAfter }) },
          { status: STATUS.get(e._tag) ?? 400, headers: { "cache-control": "no-store", ...("retryAfter" in e && { "retry-after": String(e.retryAfter) }) } },
        ),
      ),
    ),
  )

/** The workspace a link belongs to; any bad, foreign or expired link is a plain not found. */
const openUploadLink = (token: string) =>
  Effect.gen(function* () {
    const opened = yield* Effect.exit(Effect.suspend(() => decrypt(fromBase64url(token), SCOPE)))
    const link = Exit.isSuccess(opened) ? decodeLink(opened.value) : Option.none()

    if (Option.isNone(link) || link.value.e < Date.now()) return yield* new NotFound({ message: "This upload link does not exist or has expired." })

    return link.value.w
  })
