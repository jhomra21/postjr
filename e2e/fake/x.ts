/**
 * The fake network's copy of the X API v2 with OAuth 2.0 user tokens, under
 * /x. PostJr's real X adapter talks to it in e2e runs.
 *
 * - The consent page needs S256 PKCE and the five scopes, separated by
 *   spaces, and grants the handle's `scopes` (all asked for by default).
 *   Codes work once and last 30 seconds. The token endpoint needs Basic auth
 *   with the client id and secret, the exact redirect_uri and the verifier of
 *   the code's challenge, and errors as OAuth does ({error,
 *   error_description}, 400 or 401). Access tokens last `tokenTtlS`, at most
 *   X's 2 hours; a refresh rotates the refresh token and refuses a used one.
 * - API errors are problem JSON ({title, detail, type, status}).
 * - Images go up in one multipart request (media_category required, at most
 *   5,000,000 bytes, image types only); videos through initialize, append
 *   and finalize, with X's MB scaled to 25,000 bytes (a segment is at most 8
 *   of them). Appending a segment again replaces it, and finalize needs every
 *   byte. `upload` can lose one append's or the finalize's answer after X
 *   acted (`xUpload`). STATUS goes pending, in_progress, then succeeded or failed
 *   (`processResult`) over `processMs`. The sha256 of what arrived is kept.
 * - Alt text over 1000 characters is refused.
 * - POST /2/tweets judges the text with twitter-text itself (280 weighted
 *   characters, one cashtag), so it checks PostJr's own counter; it refuses
 *   more than 4 images, mixed media, unprocessed media and a text the
 *   account already posted (403 duplicate content). `publish` modes apply
 *   here, and `credits: "depleted"` answers 402. A post's text comes back as
 *   X stores it: links as t.co, HTML-escaped, and with media a t.co link at
 *   the end.
 * - The account's timeline honors start_time, max_results and exclude.
 *   `readback: "down"` answers 503 (GET /2/tweets too), and `lagMs` hides posts younger than that.
 *   GET /2/tweets answers every public metric; the profile answers `followers_count` (POST /__followers).
 *   `backdateMs` stamps new posts that much older. Its receipt carries the
 *   `startTime` asked for, and a post's receipt its `createdAt`.
 * - `reply.in_reply_to_tweet_id` must name a post that exists (else 403); the
 *   post lists it as `replyTo`, and the timeline answers it as a replied_to
 *   reference. `rejectNth` refuses one numbered post of a handle with 400.
 * - DELETE /2/tweets/:id deletes the account's post, then answers 404.
 */
import { createHash, type Hash } from "node:crypto"
import { hasLocation } from "@postjr/image/metadata"
import { Schema } from "effect"
import twitterText from "twitter-text"
import { consent, type Counts, type ReceiptEntry } from "./meta.ts"

export interface XBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  readonly readback: "ok" | "down"
  readonly lagMs: number
  /** Stamp each new post this much older than it is. */
  readonly backdateMs: number
  readonly retryInMs: number
  readonly delayMs: number
  readonly processMs: number
  readonly processResult: "finished" | "error"
  readonly tokenTtlS: number
  /** Hold each refresh-token answer this long; the old token is used up on arrival. */
  readonly refreshDelayMs: number
  readonly scopes: string | null
  readonly xUpload: "ok" | "lose-append-answer" | "lose-finalize-answer"
  readonly credits: "ok" | "depleted"
  /** Refuse the Nth post this handle sends (counting each request), so a thread can fail at one part; 0 refuses none. */
  readonly rejectNth: number
}

interface Deps {
  readonly behaviorOf: (handle: string) => XBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
  readonly countsOf: (id: string) => Counts
  readonly followersOf: (handle: string) => number
  /** A post the network no longer returns by id (POST /__vanish), as one deleted there or made private. */
  readonly vanished: (id: string) => boolean
}

const CLIENT_ID = "fake-x-client"
const CLIENT_SECRET = "fake-x-secret"
const SCOPES = ["tweet.read", "tweet.write", "users.read", "offline.access", "media.write"]
const CODE_TTL_MS = 30_000

/** X's MB scaled down, so the e2e clip (338,802 bytes) goes in several segments. */
const MB = 25_000
const MAX_SEGMENT = 8 * MB

interface Media {
  readonly id: string
  readonly handle: string
  readonly kind: "image" | "video"
  readonly mime: string
  readonly totalBytes: number
  readonly segments: Map<number, Uint8Array>
  alt: string
  sha256: string | null
  hasLocation: boolean
  finalizedAt: number | null
  answerLost: boolean
}

/** A post as GET /__posts lists it. */
export interface XFakePost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  /** As PostJr sent it. */
  readonly text: string
  /** As X stores it and the timeline answers it. */
  readonly xText: string
  readonly images: ReadonlyArray<never>
  readonly media: ReadonlyArray<{ readonly id: string; readonly kind: "image" | "video"; readonly mime: string; readonly bytes: number; readonly sha256: string; readonly hasLocation: boolean; readonly alt: string }>
  readonly createdAt: number
  /** The post this one answers, or null. */
  readonly replyTo: string | null
}

const problem = (status: number, title: string, detail: string, type = "about:blank") =>
  Response.json({ title, detail, type, status }, { status, headers: { "content-type": "application/problem+json" } })

const oauthError = (status: number, error: string, description: string) => Response.json({ error, error_description: description }, { status })
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))

/** The image type by its first bytes, as X tells; a part's Content-Type is not trusted. */
const sniff = (bytes: Uint8Array) =>
  bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg"
  : ascii(bytes, 1, 4) === "PNG" ? "image/png"
  : ascii(bytes, 0, 4) === "GIF8" ? "image/gif"
  : ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP" ? "image/webp"
  : null

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url")

/** What PostJr's X adapter sends, as far as the fake reads it. */
const InitializeBody = Schema.Struct({ media_type: Schema.optional(Schema.String), total_bytes: Schema.optional(Schema.Finite), media_category: Schema.optional(Schema.String) })
const MetadataBody = Schema.Struct({ id: Schema.optional(Schema.String), metadata: Schema.optional(Schema.Struct({ alt_text: Schema.optional(Schema.Struct({ text: Schema.optional(Schema.String) })) })) })
const TweetBody = Schema.Record(Schema.String, Schema.Unknown)

const TweetFields = Schema.Struct({
  text: Schema.optional(Schema.String),
  media: Schema.optional(Schema.Struct({ media_ids: Schema.optional(Schema.Array(Schema.String)) })),
  reply: Schema.optional(Schema.Struct({ in_reply_to_tweet_id: Schema.String })),
  community_id: Schema.optional(Schema.String),
})

export const xFake = (deps: Deps) => {
  let posts: Array<XFakePost> = []
  /** How many posts each handle has sent, for `rejectNth`. */
  const sends = new Map<string, number>()
  const media = new Map<string, Media>()
  const pages = consent({ label: "X", decide: `http://127.0.0.1:${deps.port}/x/i/oauth2/decide`, fragment: "" })
  const access = new Map<string, { handle: string; expiresAt: number }>()
  const refreshTokens = new Map<string, { handle: string; scopes: string; used: boolean }>()
  let counter = 0
  /** 19-digit ids, as X's are. */
  let ids = 1_900_000_000_000_000_000n
  const nextId = () => String(++ids)
  const userId = (handle: string) => String(BigInt(`0x${sha256(new TextEncoder().encode(handle)).slice(0, 12)}`))

  const issue = (handle: string, scopes: string) => {
    const n = ++counter
    const expiresIn = Math.min(deps.behaviorOf(handle).tokenTtlS, 7200)
    access.set(`xat-${handle}-${n}`, { handle, expiresAt: Date.now() + expiresIn * 1000 })
    const offline = scopes.split(" ").includes("offline.access")

    if (offline) refreshTokens.set(`xrt-${handle}-${n}`, { handle, scopes, used: false })

    return Response.json({
      token_type: "bearer", expires_in: expiresIn, access_token: `xat-${handle}-${n}`, scope: scopes,
      refresh_token: offline ? `xrt-${handle}-${n}` : undefined,
    })
  }

  const token = async (req: Request, url: URL) => {
    if (req.headers.get("authorization") !== `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`) return oauthError(401, "invalid_client", "Missing valid authorization header")
    const params = new URLSearchParams(await req.text())
    const grant = params.get("grant_type")

    if (grant === "authorization_code") {
      const issued = pages.take(params.get("code"))

      const fail = (description: string) => {
        deps.receipt({ method: req.method, path: url.pathname, grant, handle: issued?.handle ?? null, status: 400, error: description })

        return oauthError(400, "invalid_request", description)
      }

      if (!issued || issued.issuedAt + CODE_TTL_MS < Date.now()) return fail("Value passed for the authorization code was invalid.")

      if (params.get("redirect_uri") !== issued.request.get("redirect_uri")) return fail("Value passed for the redirect uri did not match the uri of the authorization code.")
      const challenge = base64url(createHash("sha256").update(params.get("code_verifier") ?? "").digest())

      if (challenge !== issued.request.get("code_challenge")) return fail("Value passed for the code verifier did not match the code challenge.")
      deps.receipt({ method: req.method, path: url.pathname, grant, handle: issued.handle, status: 200 })

      return issue(issued.handle, deps.behaviorOf(issued.handle).scopes ?? issued.request.get("scope") ?? "")
    }

    if (grant === "refresh_token") {
      const sent = params.get("refresh_token") ?? ""
      const saved = refreshTokens.get(sent)
      deps.receipt({ method: req.method, path: url.pathname, grant, handle: saved?.handle ?? null, refreshToken: sent, status: saved && !saved.used ? 200 : 400 })

      if (!saved || saved.used) return oauthError(400, "invalid_request", "Value passed for the token was invalid.")
      // Each refresh token works once.
      saved.used = true
      const delay = deps.behaviorOf(saved.handle).refreshDelayMs

      if (delay) await Bun.sleep(delay)

      return issue(saved.handle, saved.scopes)
    }

    return oauthError(400, "unsupported_grant_type", "Unknown grant_type.")
  }

  /** The handle a bearer token belongs to, or X's 401. */
  const who = (req: Request): string | Response => {
    const saved = access.get(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")

    if (!saved || saved.expiresAt < Date.now() || deps.behaviorOf(saved.handle).publish === "unauthorized") return problem(401, "Unauthorized", "Unauthorized")

    return saved.handle
  }

  const uploadImage = async (req: Request, handle: string) => {
    const form = await req.formData()
    const file = form.get("media")
    const category = form.get("media_category")

    if (!(file instanceof Blob) || category !== "tweet_image") return problem(400, "Invalid Request", "media and media_category=tweet_image are required.")
    const bytes = new Uint8Array(await file.arrayBuffer())
    const mime = sniff(bytes)

    if (!mime || bytes.length > 5_000_000) {
      deps.receipt({ method: req.method, path: "/x/media/upload", handle, bytes: bytes.length, status: 400 })

      return problem(400, "Invalid Request", "Images are JPG, PNG, GIF or WEBP of up to 5 MB.")
    }

    const id = nextId()
    media.set(id, {
      id, handle, kind: "image", mime, totalBytes: bytes.length, segments: new Map(), alt: "",
      sha256: sha256(bytes), hasLocation: hasLocation(bytes, mime), finalizedAt: Date.now(), answerLost: false,
    })
    deps.receipt({ method: req.method, path: "/x/media/upload", handle, mediaId: id, bytes: bytes.length, status: 200 })

    return Response.json({ data: { id, media_key: `3_${id}`, size: bytes.length, expires_after_secs: 86400 } })
  }

  const initialize = async (req: Request, handle: string) => {
    const body = Schema.decodeUnknownSync(InitializeBody)(await req.json())

    if (body.media_category !== "tweet_video" || !body.media_type?.startsWith("video/") || !body.total_bytes) return problem(400, "Invalid Request", "media_type, total_bytes and media_category are required.")
    const id = nextId()
    media.set(id, {
      id, handle, kind: "video", mime: body.media_type, totalBytes: body.total_bytes, segments: new Map(), alt: "",
      sha256: null, hasLocation: false, finalizedAt: null, answerLost: false,
    })
    deps.receipt({ method: req.method, path: "/x/media/initialize", handle, mediaId: id, totalBytes: body.total_bytes, status: 200 })

    return Response.json({ data: { id, media_key: `7_${id}`, expires_after_secs: 86400 } })
  }

  const append = async (req: Request, handle: string, item: Media) => {
    if (req.headers.get("content-length") === null) return problem(400, "Invalid Request", "Send Content-Length.")
    const form = await req.formData()
    const index = Number(form.get("segment_index"))
    const file = form.get("media")

    if (!(file instanceof Blob) || !Number.isInteger(index) || index < 0 || index > 9999 || item.finalizedAt !== null) return problem(400, "Invalid Request", "segment_index and media are required before finalize.")
    const bytes = new Uint8Array(await file.arrayBuffer())

    if (bytes.length > MAX_SEGMENT) return problem(400, "Invalid Request", "A segment is at most 8 MB.")
    item.segments.set(index, bytes)
    deps.receipt({ method: req.method, path: "/x/media/append", handle, mediaId: item.id, segment: index, bytes: bytes.length, status: 200 })

    if (deps.behaviorOf(handle).xUpload === "lose-append-answer" && index === 1 && !item.answerLost) {
      item.answerLost = true

      return deps.hang(req)
    }

    return Response.json({ data: { expires_at: Math.floor(Date.now() / 1000) + 86400 } })
  }

  const processingInfo = (item: Media) => {
    const b = deps.behaviorOf(item.handle)
    const elapsed = Date.now() - item.finalizedAt!

    if (elapsed >= b.processMs) {
      return b.processResult === "error"
        ? { state: "failed", progress_percent: 100, error: { code: 1, name: "InvalidMedia", message: "Unsupported video." } }
        : { state: "succeeded", progress_percent: 100 }
    }

    return { state: elapsed < b.processMs / 2 ? "pending" : "in_progress", check_after_secs: 1, progress_percent: Math.floor((100 * elapsed) / b.processMs) }
  }

  const finalize = (req: Request, handle: string, item: Media) => {
    if (item.finalizedAt !== null) return problem(400, "Invalid Request", "The media was already finalized.")
    const ordered = [...item.segments.keys()].sort((a, b) => a - b)

    if (ordered.some((index, i) => index !== i)) return problem(400, "Invalid Request", "Segments are missing.")
    const hash: Hash = createHash("sha256")
    let bytes = 0

    for (const index of ordered) {
      hash.update(item.segments.get(index)!)
      bytes += item.segments.get(index)!.length
    }

    if (bytes !== item.totalBytes) return problem(400, "Invalid Request", `Received ${bytes} of ${item.totalBytes} bytes.`)
    item.sha256 = hash.digest("hex")
    item.finalizedAt = Date.now()
    deps.receipt({ method: req.method, path: "/x/media/finalize", handle, mediaId: item.id, segments: ordered.length, bytes, status: 200 })
    const answer = Response.json({ data: { id: item.id, media_key: `7_${item.id}`, size: bytes, expires_after_secs: 86400, processing_info: deps.behaviorOf(handle).processMs > 0 ? processingInfo(item) : undefined } })

    return deps.behaviorOf(handle).xUpload === "lose-finalize-answer" ? deps.hang(req) : answer
  }

  const status = (url: URL, handle: string) => {
    const item = media.get(url.searchParams.get("media_id") ?? "")

    if (url.searchParams.get("command") !== "STATUS" || !item || item.handle !== handle) return problem(400, "Invalid Request", "Unknown media_id.")
    deps.receipt({ method: "GET", path: "/x/media/status", handle, mediaId: item.id, status: item.finalizedAt === null ? 400 : 200 })

    if (item.finalizedAt === null) return problem(400, "Invalid Request", "The media is not finalized.")

    return Response.json({ data: { id: item.id, media_key: `7_${item.id}`, processing_info: deps.behaviorOf(handle).processMs > 0 ? processingInfo(item) : undefined } })
  }

  const metadata = async (req: Request, handle: string) => {
    const body = Schema.decodeUnknownSync(MetadataBody)(await req.json())
    const item = media.get(body.id ?? "")
    const text = body.metadata?.alt_text?.text ?? ""

    if (!item || item.handle !== handle) return problem(400, "Invalid Request", "Unknown media id.")

    if (Array.from(text).length > 1000) return problem(400, "Invalid Request", "Alt text is at most 1000 characters.")
    item.alt = text
    deps.receipt({ method: req.method, path: "/x/media/metadata", handle, mediaId: item.id, status: 200 })

    return Response.json({ data: { id: item.id, associated_metadata: { alt_text: { text } } } })
  }

  /** The text as X stores it: links as t.co, HTML-escaped, and a post with media ends with a t.co link to it. */
  const stored = (text: string, withMedia: boolean) => {
    let out = ""
    let from = 0

    for (const u of twitterText.extractUrlsWithIndices(text)) {
      out += `${text.slice(from, u.indices[0])}https://t.co/${(++counter).toString(36).padStart(10, "a")}`
      from = u.indices[1]
    }

    out = (out + text.slice(from)).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

    return withMedia ? `${out} https://t.co/${(++counter).toString(36).padStart(10, "m")}` : out
  }

  const createPost = async (req: Request, handle: string) => {
    const b = deps.behaviorOf(handle)
    const sent = Schema.decodeUnknownSync(TweetBody)(await req.json())
    const body = Schema.decodeSync(TweetFields)(sent)
    const text = body.text ?? ""
    const mediaIds = body.media?.media_ids ?? []

    const record = (status: number, extra: ReceiptEntry = {}) =>
      deps.receipt({ method: req.method, path: "/x/tweets", handle, mode: b.publish, status, body: { text, mediaIds, communityId: body.community_id }, ...extra })

    const refuse = (status: number, title: string, detail: string) => (record(status, { detail }), problem(status, title, detail))

    if (b.delayMs) await Bun.sleep(b.delayMs)

    if (Object.keys(sent).some((k) => k !== "text" && k !== "media" && k !== "reply" && k !== "community_id")) return refuse(400, "Invalid Request", "Unknown fields.")
    const replyTo = body.reply?.in_reply_to_tweet_id ?? null

    if (replyTo !== null && !posts.some((p) => p.id === replyTo)) return refuse(403, "Forbidden", "Reply to a post that does not exist.")
    sends.set(handle, (sends.get(handle) ?? 0) + 1)

    if (b.rejectNth === sends.get(handle)) return refuse(400, "Invalid Request", "The fake X rejected this post.")

    const items = mediaIds.flatMap((id) => {
      const item = media.get(id)

      return item && item.handle === handle ? [item] : []
    })

    if (items.length !== mediaIds.length) return refuse(400, "Invalid Request", "Your media IDs are invalid.")
    const videos = items.filter((m) => m.kind === "video")

    if (items.length > 4 || (videos.length > 0 && items.length > 1)) return refuse(400, "Invalid Request", "A post takes up to 4 photos or 1 video.")

    if (videos.some((v) => v.finalizedAt === null || processingInfo(v).state !== "succeeded")) return refuse(400, "Invalid Request", "Your media IDs are invalid.")

    if (!text && items.length === 0) return refuse(400, "Invalid Request", "text or media is required.")
    const length = text ? twitterText.parseTweet(text).weightedLength : 0

    if (length > 280) return refuse(400, "Invalid Request", `Text is ${length} weighted characters; the limit is 280.`)

    if (twitterText.extractCashtags(text).length > 1) return refuse(400, "Invalid Request", "A post may have one cashtag.")

    switch (b.publish) {
      case "timeout-before":
        record(0)

        return deps.hang(req)
      case "rate-limit":
        record(429)

        return new Response(JSON.stringify({ title: "Too Many Requests", detail: "Too Many Requests", type: "about:blank", status: 429 }), {
          status: 429,
          headers: { "content-type": "application/problem+json", "x-rate-limit-reset": String(Math.ceil((Date.now() + b.retryInMs) / 1000)) },
        })
      case "reject":
        return refuse(400, "Invalid Request", "The fake X rejected this post.")
      case "error":
        record(503)

        return problem(503, "Service Unavailable", "Service Unavailable")
    }

    if (b.credits === "depleted") return refuse(402, "CreditsDepleted", "Your enrolled account does not have any credits to fulfill this request.")

    if (text && posts.some((p) => p.handle === handle && p.text === text)) return refuse(403, "Forbidden", "You are not allowed to create a Tweet with duplicate content.")
    const id = nextId()
    const createdAt = Date.now() - b.backdateMs
    posts.push({
      id, url: `https://x.com/${handle}/status/${id}`, key: null, handle, text, xText: stored(text, items.length > 0), images: [],
      media: items.map((m) => ({ id: m.id, kind: m.kind, mime: m.mime, bytes: m.totalBytes, sha256: m.sha256 ?? "", hasLocation: m.hasLocation, alt: m.alt })),
      createdAt, replyTo,
    })
    record(201, { postId: id, createdAt })

    if (b.publish === "timeout-after") return deps.hang(req)

    return Response.json({ data: { id, text, edit_history_tweet_ids: [id] } }, { status: 201 })
  }

  const timeline = (url: URL, handle: string) => {
    const b = deps.behaviorOf(handle)
    const since = url.searchParams.has("start_time") ? Date.parse(url.searchParams.get("start_time")!) : 0
    deps.receipt({ method: "GET", path: "/x/timeline", handle, status: b.readback === "down" ? 503 : 200, startTime: since })

    if (b.readback === "down") return problem(503, "Service Unavailable", "Service Unavailable")
    const max = Number(url.searchParams.get("max_results") ?? 10)

    if (max < 5 || max > 100) return problem(400, "Invalid Request", "max_results is 5 to 100.")
    const mine = posts.filter((p) => p.handle === handle && p.createdAt >= since && p.createdAt + b.lagMs <= Date.now()).reverse()
    const page = mine.slice(0, max)

    const data = page.map((p) => ({
      id: p.id, text: p.xText, edit_history_tweet_ids: [p.id],
      referenced_tweets: p.replyTo ? [{ type: "replied_to", id: p.replyTo }] : undefined,
      attachments: p.media.length > 0 ? { media_keys: p.media.map((m) => `${m.kind === "video" ? 7 : 3}_${m.id}`) } : undefined,
    }))

    // As X answers: no `data` key for an empty page, ids only when there is a page, next_token only when there is more.
    return Response.json({
      data: data.length > 0 ? data : undefined,
      meta: { result_count: data.length, newest_id: page[0]?.id, oldest_id: page.at(-1)?.id, next_token: mine.length > max ? "fake-next" : undefined },
    })
  }

  const remove = (req: Request, handle: string, id: string) => {
    const index = posts.findIndex((p) => p.id === id && p.handle === handle)
    deps.receipt({ method: req.method, path: "/x/tweets/delete", handle, postId: id, status: index === -1 ? 404 : 200 })

    if (index === -1) return problem(404, "Not Found Error", `Could not find tweet with id: [${id}].`, "https://api.x.com/2/problems/resource-not-found")
    posts.splice(index, 1)

    return Response.json({ data: { deleted: true } })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const route = `${req.method} ${url.pathname.slice("/x".length)}`

    if (route === "GET /i/oauth2/authorize") {
      const q = url.searchParams
      const scopes = new Set((q.get("scope") ?? "").split(" "))

      if (q.get("client_id") !== CLIENT_ID || q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256" || !q.get("code_challenge") || SCOPES.some((s) => !scopes.has(s))) {
        return new Response("Unknown client_id, or missing response_type=code, S256 PKCE or scopes", { status: 400 })
      }

      return pages.authorize(url)
    }

    if (route === "GET /i/oauth2/decide") return pages.decide(url)

    if (route === "POST /2/oauth2/token") return token(req, url)

    const caller = who(req)

    if (caller instanceof Response) return caller

    if (route === "GET /2/users/me") {
      return Response.json({ data: { id: userId(caller), name: `Fake ${caller}`, username: caller, profile_image_url: `https://pbs.twimg.com/profile_images/${caller}_normal.jpg`, public_metrics: { followers_count: deps.followersOf(caller) } } })
    }

    if (route === "POST /2/media/upload") return uploadImage(req, caller)

    if (route === "GET /2/media/upload") return status(url, caller)

    if (route === "POST /2/media/upload/initialize") return initialize(req, caller)

    if (route === "POST /2/media/metadata") return metadata(req, caller)

    if (route === "POST /2/tweets") return createPost(req, caller)
    const chunked = /^POST \/2\/media\/upload\/(\d+)\/(append|finalize)$/.exec(route)

    if (chunked) {
      const item = media.get(chunked[1]!)

      if (!item || item.handle !== caller || item.kind !== "video") return problem(400, "Invalid Request", "Unknown media id.")

      return chunked[2] === "append" ? append(req, caller, item) : finalize(req, caller, item)
    }

    const tweets = /^GET \/2\/users\/(\d+)\/tweets$/.exec(route)

    if (tweets) return tweets[1] === userId(caller) ? timeline(url, caller) : problem(403, "Forbidden", "Only the account's own posts.")
    const deletion = /^DELETE \/2\/tweets\/(\d+)$/.exec(route)

    if (deletion) return remove(req, caller, deletion[1]!)

    if (route === "GET /2/tweets") {
      const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean)
      const found = posts.filter((p) => ids.includes(p.id) && p.handle === caller && !deps.vanished(p.id))
      const down = deps.behaviorOf(caller).readback === "down"
      // One receipt per request, with the ids asked for: X bills each post a read returns.
      deps.receipt({ method: req.method, path: "/x/tweets/read", handle: caller, postIds: ids, status: down ? 503 : 200 })

      if (down) return problem(503, "Service Unavailable", "Service Unavailable")
      const missing = ids.filter((id) => !found.some((p) => p.id === id))

      return Response.json({
        ...(found.length > 0 && {
          data: found.map((p) => {
            const n = deps.countsOf(p.id)

            return {
              id: p.id,
              text: p.xText,
              public_metrics: { like_count: n.likes, reply_count: n.replies, retweet_count: n.reposts ?? 0, quote_count: n.quotes ?? 0, bookmark_count: n.saves ?? 0, impression_count: n.views ?? 0 },
            }
          }),
        }),
        ...(missing.length > 0 && { errors: missing.map((id) => ({ resource_id: id, title: "Not Found Error", detail: `Could not find tweet with id: [${id}].` })) }),
      })
    }

    return problem(404, "Not Found", `Unknown X route ${route}`)
  }

  return {
    handle,
    posts: () => posts,
    /** The newest refresh token of a handle, so a test can use it up as a lost answer would. */
    refreshTokenOf: (handle: string) => [...refreshTokens].findLast(([, t]) => t.handle === handle && !t.used)?.[0] ?? null,
    reset: () => {
      posts = []
      sends.clear()
      media.clear()
      pages.clear()
      access.clear()
      refreshTokens.clear()
    },
  }
}
