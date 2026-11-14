/**
 * The fake network's copy of LinkedIn's OAuth 2.0 flow, userinfo and the
 * versioned REST APIs (Posts, Images, Videos), under /linkedin. PostJr's real
 * LinkedIn adapter talks to it in e2e runs.
 *
 * - The consent page needs client_id, response_type=code and exactly
 *   `openid profile email w_member_social`, and refuses a `prompt` (LinkedIn
 *   answers prompt=none with an error page), then grants the handle's
 *   `scopes` (all asked for by default; granted scopes are comma-separated in
 *   the token answer). Codes work once and last 30 seconds. The token
 *   endpoint needs the client id and secret in the form body and the exact
 *   redirect_uri; its answer has no refresh token. Tokens last `tokenTtlS`,
 *   then answer 401.
 * - GET /v2/userinfo answers sub and name (the handle), and no picture: other
 *   specs count the images on the page, and an avatar would add one.
 * - REST calls need `Linkedin-Version: 202610` (an older or missing one
 *   answers 426 NONEXISTENT_VERSION) and `X-Restli-Protocol-Version: 2.0.0`.
 * - Images: initializeUpload names an upload URL, a PUT sends the bytes (the
 *   sha256 and whether they carry GPS are kept). GET /rest/images answers
 *   403, as it does for a w_member_social token.
 * - Videos: initializeUpload cuts the file into 100,000-byte parts, each with
 *   its own upload URL. A PUT answers the part's ETag, and a part sent again
 *   replaces itself. finalizeUpload needs the upload token and every ETag in
 *   part order. GET /rest/videos goes WAITING_UPLOAD, PROCESSING for
 *   `processMs`, then AVAILABLE or PROCESSING_FAILED (`processResult`).
 * - POST /rest/posts checks the author is the token's member, the
 *   commentary's escaping of little text format's reserved characters (a
 *   "#" that starts a tag may stay), a 3,000-character limit, a text the
 *   member already posted (422 DUPLICATE_POST), and media that exists, is
 *   the member's and, for a video, is AVAILABLE. A post is answered 201 with
 *   its URN in x-restli-id. `publish` modes apply here.
 * - DELETE /rest/posts/{urn} answers 204 whether the post exists or not.
 */
import { createHash } from "node:crypto"
import { hasLocation } from "@postjr/image/metadata"
import { Schema } from "effect"
import { consent, type ReceiptEntry } from "./meta.ts"

export interface LinkedInBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  /** A rate-limit answer's `Retry-After`, in milliseconds from now (sent as whole seconds). */
  readonly retryInMs: number
  readonly delayMs: number
  readonly processMs: number
  readonly processResult: "finished" | "error"
  readonly tokenTtlS: number
  readonly scopes: string | null
}

interface Deps {
  readonly behaviorOf: (handle: string) => LinkedInBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
}

const CLIENT_ID = "fake-linkedin-client"
const CLIENT_SECRET = "fake-linkedin-secret"
const SCOPES = "openid profile email w_member_social"
const CODE_TTL_MS = 30_000
const VERSION = "202610"
const PART_BYTES = 100_000
const COMMENTARY_MAX = 3000
const RESERVED = new Set("\\|{}@[]()<>#*_~".split(""))

interface Asset {
  readonly id: string
  readonly urn: string
  readonly handle: string
  readonly kind: "image" | "video"
  mime: string
  /** What the video's initialize announced; an image's size once it is sent. */
  bytes: number
  sha256: string | null
  hasLocation: boolean
  // Video only.
  readonly uploadToken: string
  readonly parts: Map<number, { readonly bytes: Uint8Array; readonly etag: string }>
  finalizedAt: number | null
}

/** A post as GET /__posts lists it. */
export interface LinkedInFakePost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  /** The commentary as PostJr sent it, escapes and all. */
  readonly commentary: string
  /** The commentary as LinkedIn shows it: escapes removed. */
  readonly text: string
  readonly images: ReadonlyArray<never>
  readonly media: ReadonlyArray<{ readonly urn: string; readonly kind: "image" | "video"; readonly mime: string; readonly bytes: number; readonly sha256: string; readonly hasLocation: boolean; readonly alt: string }>
  readonly createdAt: number
}

const restError = (status: number, code: string, message: string, headers: Record<string, string> = {}) => Response.json({ status, code, message }, { status, headers })
const oauthError = (status: number, error: string, description: string) => Response.json({ error, error_description: description }, { status })
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

const sniff = (bytes: Uint8Array) =>
  bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg"
  : bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png"
  : bytes[0] === 0x47 && bytes[1] === 0x49 ? "image/gif"
  : null

/** The first place the commentary breaks little text format, as LinkedIn would not parse it, or null. */
const escapingError = (text: string) => {
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!

    if (c === "\\") {
      if (!RESERVED.has(text[i + 1] ?? "")) return `A backslash at ${i} escapes nothing.`
      i++
    } else if (RESERVED.has(c) && !(c === "#" && (i === 0 || /\s/.test(text[i - 1]!)) && /[\p{L}\p{N}]/u.test(text[i + 1] ?? ""))) {
      return `Unescaped reserved character "${c}" at ${i}.`
    }
  }

  return null
}

const InitImage = Schema.Struct({ initializeUploadRequest: Schema.Struct({ owner: Schema.String }) })
const InitVideo = Schema.Struct({ initializeUploadRequest: Schema.Struct({ owner: Schema.String, fileSizeBytes: Schema.Finite }) })
const Finalize = Schema.Struct({ finalizeUploadRequest: Schema.Struct({ video: Schema.String, uploadToken: Schema.String, uploadedPartIds: Schema.Array(Schema.String) }) })

const PostBody = Schema.Struct({
  author: Schema.String,
  commentary: Schema.String,
  visibility: Schema.String,
  lifecycleState: Schema.String,
  content: Schema.optional(
    Schema.Struct({
      media: Schema.optional(Schema.Struct({ id: Schema.String, altText: Schema.optional(Schema.String) })),
      multiImage: Schema.optional(Schema.Struct({ images: Schema.Array(Schema.Struct({ id: Schema.String, altText: Schema.optional(Schema.String) })) })),
    }),
  ),
})

export const linkedinFake = (deps: Deps) => {
  let posts: Array<LinkedInFakePost> = []
  const assets = new Map<string, Asset>()
  const pages = consent({ label: "LinkedIn", decide: `http://127.0.0.1:${deps.port}/linkedin/oauth/v2/decide`, fragment: "" })
  const access = new Map<string, { handle: string; expiresAt: number }>()
  const base = `http://127.0.0.1:${deps.port}/linkedin`
  let counter = 0
  let ids = 7_000_000_000_000_000_000n
  const nextId = () => String(++ids)
  const sub = (handle: string) => sha256(new TextEncoder().encode(`sub-${handle}`)).slice(0, 10)

  const token = async (req: Request, url: URL) => {
    const params = new URLSearchParams(await req.text())
    const issued = pages.take(params.get("code"))
    const fail = (description: string) => (deps.receipt({ method: req.method, path: url.pathname, handle: issued?.handle ?? null, status: 400, error: description }), oauthError(400, "invalid_request", description))

    if (params.get("grant_type") !== "authorization_code") return oauthError(400, "unsupported_grant_type", "Only authorization_code is offered.")

    if (params.get("client_id") !== CLIENT_ID || params.get("client_secret") !== CLIENT_SECRET) return oauthError(401, "invalid_client", "Client authentication failed")

    if (!issued || issued.issuedAt + CODE_TTL_MS < Date.now()) return fail("The provided authorization grant is invalid, expired or revoked.")

    if (params.get("redirect_uri") !== issued.request.get("redirect_uri")) return fail("Unable to retrieve access token: appid/redirect uri/code verifier does not match authorization code.")
    const b = deps.behaviorOf(issued.handle)
    const accessToken = `lat-${issued.handle}-${++counter}`
    access.set(accessToken, { handle: issued.handle, expiresAt: Date.now() + b.tokenTtlS * 1000 })
    deps.receipt({ method: req.method, path: url.pathname, handle: issued.handle, status: 200 })

    return Response.json({ access_token: accessToken, expires_in: b.tokenTtlS, scope: (b.scopes ?? issued.request.get("scope") ?? "").replaceAll(" ", ",") })
  }

  /** The handle a bearer token belongs to, or LinkedIn's 401. */
  const who = (req: Request): string | Response => {
    const saved = access.get(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")

    if (!saved || saved.expiresAt < Date.now() || deps.behaviorOf(saved.handle).publish === "unauthorized") {
      return restError(401, "EXPIRED_ACCESS_TOKEN", "The token used in the request has expired")
    }

    return saved.handle
  }

  const versioned = (req: Request) => {
    if (req.headers.get("linkedin-version") !== VERSION) return restError(426, "NONEXISTENT_VERSION", `Requested version ${req.headers.get("linkedin-version") ?? "(none)"} is not active`)

    if (req.headers.get("x-restli-protocol-version") !== "2.0.0") return restError(400, "MISSING_PROTOCOL_VERSION", "X-Restli-Protocol-Version: 2.0.0 is required")

    return null
  }

  const addAsset = (handle: string, kind: Asset["kind"], bytes: number) => {
    const id = nextId()
    const asset: Asset = { id, urn: `urn:li:${kind}:${id}`, handle, kind, mime: "", bytes, sha256: null, hasLocation: false, uploadToken: `upload-token-${id}`, parts: new Map(), finalizedAt: null }
    assets.set(asset.urn, asset)

    return asset
  }

  const initImage = async (req: Request, handle: string) => {
    const body = Schema.decodeUnknownSync(InitImage)(await req.json())

    if (body.initializeUploadRequest.owner !== `urn:li:person:${sub(handle)}`) return restError(403, "ACCESS_DENIED", "The owner is not the member.")
    const asset = addAsset(handle, "image", 0)
    deps.receipt({ method: req.method, path: "/linkedin/rest/images", handle, assetId: asset.urn, status: 200 })

    return Response.json({ value: { uploadUrlExpiresAt: Date.now() + 3_600_000, uploadUrl: `${base}/upload/image/${asset.id}`, image: asset.urn } })
  }

  const putImage = async (req: Request, id: string) => {
    const asset = assets.get(`urn:li:image:${id}`)

    if (!asset) return restError(404, "NOT_FOUND", "Unknown upload URL.")
    const bytes = new Uint8Array(await req.arrayBuffer())
    const mime = sniff(bytes)

    if (!mime) return restError(400, "INVALID_IMAGE", "Images are JPG, PNG or GIF.")
    Object.assign(asset, { mime, bytes: bytes.length, sha256: sha256(bytes), hasLocation: hasLocation(bytes, mime) })
    deps.receipt({ method: req.method, path: "/linkedin/upload/image", handle: asset.handle, assetId: asset.urn, bytes: bytes.length, status: 201 })

    return new Response(null, { status: 201 })
  }

  const initVideo = async (req: Request, handle: string) => {
    const body = Schema.decodeUnknownSync(InitVideo)(await req.json()).initializeUploadRequest

    if (body.owner !== `urn:li:person:${sub(handle)}`) return restError(403, "ACCESS_DENIED", "The owner is not the member.")
    const asset = addAsset(handle, "video", body.fileSizeBytes)
    const count = Math.ceil(body.fileSizeBytes / PART_BYTES)

    const uploadInstructions = Array.from({ length: count }, (_, n) => ({
      firstByte: n * PART_BYTES, lastByte: Math.min((n + 1) * PART_BYTES, body.fileSizeBytes) - 1, uploadUrl: `${base}/upload/video/${asset.id}/${n}`,
    }))

    deps.receipt({ method: req.method, path: "/linkedin/rest/videos/initialize", handle, assetId: asset.urn, bytes: body.fileSizeBytes, parts: count, status: 200 })

    return Response.json({ value: { uploadUrlsExpireAt: Date.now() + 3_600_000, video: asset.urn, uploadInstructions, uploadToken: asset.uploadToken } })
  }

  const putPart = async (req: Request, id: string, n: number) => {
    const asset = assets.get(`urn:li:video:${id}`)
    const first = n * PART_BYTES
    const expected = asset ? Math.min(first + PART_BYTES, asset.bytes) - first : 0

    if (!asset || expected <= 0) return restError(404, "NOT_FOUND", "Unknown upload URL.")
    const bytes = new Uint8Array(await req.arrayBuffer())

    if (bytes.length !== expected) {
      deps.receipt({ method: req.method, path: "/linkedin/upload/video", handle: asset.handle, assetId: asset.urn, part: n, bytes: bytes.length, status: 400 })

      return restError(400, "BAD_PART", `Part ${n} is ${expected} bytes; got ${bytes.length}.`)
    }

    const etag = `"${sha256(bytes).slice(0, 16)}-${n}"`
    asset.parts.set(n, { bytes, etag })
    deps.receipt({ method: req.method, path: "/linkedin/upload/video", handle: asset.handle, assetId: asset.urn, part: n, bytes: bytes.length, status: 200 })

    return new Response(null, { status: 200, headers: { etag } })
  }

  const finalizeVideo = async (req: Request, handle: string) => {
    const body = Schema.decodeUnknownSync(Finalize)(await req.json()).finalizeUploadRequest
    const asset = assets.get(body.video)
    const count = asset ? Math.ceil(asset.bytes / PART_BYTES) : 0
    const etags = asset ? Array.from({ length: count }, (_, n) => asset.parts.get(n)?.etag ?? null) : []
    const refuse = (message: string) => (deps.receipt({ method: req.method, path: "/linkedin/rest/videos/finalize", handle, assetId: body.video, status: 400, detail: message }), restError(400, "BAD_FINALIZE", message))

    if (!asset || asset.handle !== handle || asset.kind !== "video") return refuse("Unknown video.")

    if (body.uploadToken !== asset.uploadToken) return refuse("The upload token does not match.")

    if (etags.includes(null)) return refuse("A part was never uploaded.")

    if (JSON.stringify(body.uploadedPartIds) !== JSON.stringify(etags)) return refuse("uploadedPartIds are not every part's ETag in part order.")
    const whole = Buffer.concat(etags.map((_, n) => asset.parts.get(n)!.bytes))
    asset.sha256 = sha256(whole)
    asset.mime = "video/mp4"
    asset.finalizedAt ??= Date.now()
    deps.receipt({ method: req.method, path: "/linkedin/rest/videos/finalize", handle, assetId: asset.urn, bytes: whole.length, status: 200 })

    return new Response(null, { status: 200 })
  }

  const videoStatus = (urn: string, handle: string) => {
    const asset = assets.get(urn)

    if (!asset || asset.handle !== handle || asset.kind !== "video") return restError(404, "NOT_FOUND", "Unknown video.")
    const b = deps.behaviorOf(handle)

    const status =
      asset.finalizedAt === null ? "WAITING_UPLOAD"
      : Date.now() < asset.finalizedAt + b.processMs ? "PROCESSING"
      : b.processResult === "error" ? "PROCESSING_FAILED"
      : "AVAILABLE"

    deps.receipt({ method: "GET", path: "/linkedin/rest/videos", handle, assetId: urn, state: status, status: 200 })

    return Response.json({ id: urn, status, processingFailureReason: status === "PROCESSING_FAILED" ? "INVALID_VIDEO" : undefined })
  }

  const createPost = async (req: Request, handle: string) => {
    const b = deps.behaviorOf(handle)
    const body = Schema.decodeUnknownSync(PostBody)(await req.json())
    const record = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: "/linkedin/rest/posts", handle, mode: b.publish, status, commentary: body.commentary, ...extra })
    const refuse = (status: number, code: string, message: string) => (record(status, { detail: message }), restError(status, code, message))

    if (b.delayMs) await Bun.sleep(b.delayMs)

    if (body.author !== `urn:li:person:${sub(handle)}`) return refuse(403, "ACCESS_DENIED", "The author is not the member.")

    if (body.visibility !== "PUBLIC" || body.lifecycleState !== "PUBLISHED") return refuse(400, "INVALID_FIELD", "visibility PUBLIC and lifecycleState PUBLISHED are required.")
    const escaping = escapingError(body.commentary)

    if (escaping) return refuse(400, "INVALID_COMMENTARY", escaping)

    if (body.commentary.length > COMMENTARY_MAX) return refuse(400, "COMMENTARY_TOO_LONG", `Commentary is ${body.commentary.length} characters; the limit is ${COMMENTARY_MAX}.`)
    const content = body.content
    const refs = content?.media ? [content.media] : (content?.multiImage?.images ?? [])

    if (content?.media && content.multiImage) return refuse(400, "INVALID_CONTENT", "One content type per post.")

    if (content?.multiImage && (refs.length < 2 || refs.length > 20)) return refuse(400, "INVALID_CONTENT", "multiImage takes 2 to 20 images.")
    const items = refs.map((r) => ({ ref: r, asset: assets.get(r.id) }))

    if (items.some((i) => !i.asset || i.asset.handle !== handle)) return refuse(400, "INVALID_MEDIA", "A media URN is unknown.")

    if (items.some((i) => i.asset!.kind === "image" && i.asset!.sha256 === null)) return refuse(400, "INVALID_MEDIA", "An image was never uploaded.")

    for (const i of items) {
      if (i.asset!.kind === "video" && (i.asset!.finalizedAt === null || Date.now() < i.asset!.finalizedAt + b.processMs || b.processResult === "error")) {
        return refuse(400, "VIDEO_NOT_AVAILABLE", "The video is not AVAILABLE yet.")
      }
    }

    switch (b.publish) {
      case "timeout-before":
        record(0)

        return deps.hang(req)
      case "rate-limit":
        record(429)

        return restError(429, "TOO_MANY_REQUESTS", "Resource level throttle", { "retry-after": String(Math.ceil(b.retryInMs / 1000)) })
      case "reject":
        return refuse(400, "INVALID_FIELD", "The fake LinkedIn rejected this post.")
      case "error":
        record(503)

        return restError(503, "SERVICE_UNAVAILABLE", "Service unavailable")
    }

    if (posts.some((p) => p.handle === handle && p.commentary === body.commentary)) return refuse(422, "DUPLICATE_POST", "Content is a duplicate of urn:li:share:1")
    const id = nextId()
    const urn = `urn:li:share:${id}`

    posts.push({
      id: urn, url: `https://www.linkedin.com/feed/update/${urn}/`, key: null, handle, commentary: body.commentary, text: body.commentary.replace(/\\(.)/g, "$1"), images: [],
      media: items.map((i) => ({ urn: i.asset!.urn, kind: i.asset!.kind, mime: i.asset!.mime, bytes: i.asset!.bytes, sha256: i.asset!.sha256 ?? "", hasLocation: i.asset!.hasLocation, alt: i.ref.altText ?? "" })),
      createdAt: Date.now(),
    })

    record(201, { postId: urn })

    if (b.publish === "timeout-after") return deps.hang(req)

    return new Response(null, { status: 201, headers: { "x-restli-id": urn } })
  }

  const remove = (req: Request, handle: string, urn: string) => {
    const index = posts.findIndex((p) => p.id === urn && p.handle === handle)
    deps.receipt({ method: req.method, path: "/linkedin/rest/posts/delete", handle, postId: urn, status: 204, existed: index !== -1 })

    if (index !== -1) posts.splice(index, 1)

    return new Response(null, { status: 204 })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const route = `${req.method} ${url.pathname.slice("/linkedin".length)}`

    if (route === "GET /oauth/v2/authorization") {
      const q = url.searchParams

      if (q.get("client_id") !== CLIENT_ID || q.get("response_type") !== "code" || q.get("scope") !== SCOPES || q.has("prompt") || !q.get("redirect_uri")) {
        return new Response("Unknown client_id, a prompt, or missing response_type=code or the exact scopes", { status: 400 })
      }

      return pages.authorize(url)
    }

    if (route === "GET /oauth/v2/decide") return pages.decide(url)

    if (route === "POST /oauth/v2/accessToken") return token(req, url)
    const part = /^PUT \/upload\/video\/(\d+)\/(\d+)$/.exec(route)

    if (part) return putPart(req, part[1]!, Number(part[2]))
    const image = /^PUT \/upload\/image\/(\d+)$/.exec(route)

    if (image) return putImage(req, image[1]!)

    const caller = who(req)

    if (caller instanceof Response) return caller

    if (route === "GET /v2/userinfo") {
      return Response.json({ sub: sub(caller), name: caller })
    }

    const wrong = versioned(req)

    if (wrong) return wrong

    if (route === "POST /rest/images" && url.searchParams.get("action") === "initializeUpload") return initImage(req, caller)

    // A w_member_social token cannot read an image back.
    if (route.startsWith("GET /rest/images/")) return restError(403, "ACCESS_DENIED", "Not enough permissions to access: images.GET.NO_VERSION")

    if (route === "POST /rest/videos" && url.searchParams.get("action") === "initializeUpload") return initVideo(req, caller)

    if (route === "POST /rest/videos" && url.searchParams.get("action") === "finalizeUpload") return finalizeVideo(req, caller)
    const video = /^GET \/rest\/videos\/(.+)$/.exec(route)

    if (video) return videoStatus(decodeURIComponent(video[1]!), caller)

    if (route === "POST /rest/posts") return createPost(req, caller)
    const deletion = /^DELETE \/rest\/posts\/(.+)$/.exec(route)

    if (deletion) return remove(req, caller, decodeURIComponent(deletion[1]!))

    return restError(404, "NOT_FOUND", `Unknown LinkedIn route ${route}`)
  }

  return {
    handle,
    posts: () => posts,
    reset: () => {
      posts = []
      assets.clear()
      pages.clear()
      access.clear()
    },
  }
}
