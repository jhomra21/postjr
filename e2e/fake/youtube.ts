/**
 * The fake network's copy of Google's OAuth 2.0 web-server flow and the YouTube Data API v3 calls PostJr's YouTube
 * adapter makes, under /youtube. PostJr's real adapter talks to it in e2e runs.
 *
 * - The consent page needs client_id, response_type=code, exactly the `youtube` scope, access_type=offline and
 *   prompt=consent, then grants the handle's `scopes` (all asked for by default). Codes work once and last 30 seconds.
 *   The token endpoint needs the client id and secret in the form body and the exact redirect_uri. A code trades for an
 *   access token (lasting `tokenTtlS`) and a refresh token; a refresh answers a new access token and no refresh token,
 *   as Google does, so the one saved at connect keeps working until it is revoked (POST /__youtube/revoke), when the
 *   answer is 400 invalid_grant.
 * - GET /youtube/v3/channels?mine=true answers the handle's one channel: id, title, customUrl `@<handle>`, and its
 *   uploads playlist, and no thumbnail (other specs count the images on a page).
 * - POST /upload/youtube/v3/videos?uploadType=resumable checks the JSON metadata the way videos.insert does (a title of 1
 *   to 100 UTF-16 units without < or >, a description of at most 5,000 bytes, a category) and answers the session URI in
 *   Location. A privacyStatus and selfDeclaredMadeForKids are optional for the API (PostJr's own UI and API require
 *   both); left out, the video is public and not made for kids. The `publish` modes apply here as follows:
 *   rate-limit answers 403 quotaExceeded, reject answers 400 invalidTitle, unauthorized answers 401. `refuse` (below)
 *   answers 403 with any other reason.
 * - PUT to the session URI carries the same bearer token as every other call (Google's protocol sends Authorization on
 *   each PUT) and takes bytes with Content-Range. A chunk must be a multiple of 256 KiB unless it ends the file. A chunk
 *   that does not end the file is answered 308 with Range: bytes=0-N; a probe (empty body, Content-Range bytes *-slash-TOTAL)
 *   answers 201 and the video once it is made, 308 and its Range before, and no Range when nothing is held. The chunk that
 *   completes the file creates the video, answered 201, subject to `publish`: error is 503 with nothing created;
 *   timeout-before hangs with nothing created; timeout-after creates the video and hangs (a lost answer); with `lateMs`
 *   the video is created that long after the request instead. A session lasts a week; `expireAfter` ends it sooner.
 * - GET /youtube/v3/playlistItems lists the handle's uploads playlist, newest first, with title and publishedAt, in pages
 *   of `maxResults` (default 5, at most 50) with a nextPageToken. `readback` "down" answers 503.
 * - POST /revoke (Google's oauth2.googleapis.com/revoke) takes `token`, an access or refresh token, and ends the grant.
 * - POST /__youtube/knobs?handle= sets what only YouTube has (YouTubeKnobs): a quota reason, Retry-After, a partly taken
 *   chunk, a lost answer, an expiring session.
 * - DELETE /youtube/v3/videos?id= needs the `youtube` scope (youtube.upload alone is 403, as in Google's docs), answers
 *   204 and removes the video, or 404 videoNotFound.
 */
import { createHash } from "node:crypto"
import { Schema } from "effect"
import { consent, type ReceiptEntry } from "./meta.ts"

export interface YouTubeBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  /** timeout-after: how long after the request the video is created (0: at once). */
  readonly lateMs: number
  readonly readback: "ok" | "down"
  readonly tokenTtlS: number
  readonly scopes: string | null
}

/** What only YouTube's fake has, per handle, set with POST /__youtube/knobs; absent fields do nothing. */
export interface YouTubeKnobs {
  // Not readonly: a knob that is used once is deleted when it fires.
  /** videos.insert answers 403 with this reason (uploadLimitExceeded, rateLimitExceeded, quotaExceeded...). */
  refuse?: string
  /** Seconds sent as Retry-After on a refusal and on every 308. */
  retryAfterS?: number
  /** The next data chunk keeps only this many bytes (0: none) and is answered 308. Used once. */
  accept?: number
  /** The answer to this data chunk (counting from 0) is lost once: its bytes are kept and the response hangs. */
  loseAnswerOfChunk?: number
  /** A session ends after it has taken this many data chunk requests: every later PUT answers 404. */
  expireAfter?: number
  /** Video ids omitted from videos.list until this knob is changed. */
  missingVideoIds?: ReadonlyArray<string>
}

interface Deps {
  readonly behaviorOf: (handle: string) => YouTubeBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
}

const CLIENT_ID = "fake-youtube-client"
const CLIENT_SECRET = "fake-youtube-secret"
const SCOPE = "https://www.googleapis.com/auth/youtube"
const CODE_TTL_MS = 30_000
const TITLE_MAX = 100
const DESCRIPTION_BYTES = 5000
const PRIVACY = new Set(["public", "unlisted", "private"])
const CHUNK_UNIT = 256 * 1024
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const PAGE_DEFAULT = 5
const PAGE_MAX = 50

/** A video as GET /__posts lists it. */
export interface YouTubeFakePost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  /** The description, as YouTube holds it. */
  readonly text: string
  readonly title: string
  readonly privacy: string
  readonly madeForKids: boolean
  readonly categoryId: string
  readonly images: ReadonlyArray<never>
  readonly mime: string
  readonly bytes: number
  readonly sha256: string
  readonly createdAt: number
}

interface Session {
  readonly id: string
  readonly handle: string
  readonly total: number
  readonly mime: string
  readonly meta: Omit<YouTubeFakePost, "id" | "url" | "bytes" | "sha256" | "createdAt" | "images" | "key" | "handle" | "mime">
  readonly expiresAt: number
  chunks: Array<Uint8Array>
  held: number
  /** Data chunk requests taken so far; probes do not count. */
  requests: number
  videoId: string | null
}

const InitBody = Schema.Struct({
  snippet: Schema.Struct({ title: Schema.optional(Schema.String), description: Schema.optional(Schema.String), categoryId: Schema.optional(Schema.String) }),
  status: Schema.Struct({ privacyStatus: Schema.optional(Schema.String), selfDeclaredMadeForKids: Schema.optional(Schema.Boolean) }),
})

const apiError = (status: number, reason: string, message: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { code: status, message, errors: [{ message, domain: "youtube.video", reason }] } }, { status, headers })

const retryHeader = (knobs: YouTubeKnobs): Record<string, string> => (knobs.retryAfterS === undefined ? {} : { "retry-after": String(knobs.retryAfterS) })

const oauthError = (status: number, error: string, description: string) => Response.json({ error, error_description: description }, { status })
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const utf8Bytes = (text: string) => new TextEncoder().encode(text).length

export const youtubeFake = (deps: Deps) => {
  let videos: Array<YouTubeFakePost> = []
  const sessions = new Map<string, Session>()
  const pages = consent({ label: "Google", decide: `http://127.0.0.1:${deps.port}/youtube/o/oauth2/v2/decide`, fragment: "" })
  const access = new Map<string, { handle: string; scope: string; expiresAt: number }>()
  const refresh = new Map<string, { handle: string; scope: string }>()
  const revoked = new Set<string>()
  const knobs = new Map<string, YouTubeKnobs>()
  const knobsOf = (handle: string) => knobs.get(handle) ?? {}
  const base = `http://127.0.0.1:${deps.port}/youtube`
  let counter = 0
  let ids = 0
  const channelOf = (handle: string) => `UC${sha256(new TextEncoder().encode(`channel-${handle}`)).slice(0, 22)}`
  const uploadsOf = (handle: string) => `UU${channelOf(handle).slice(2)}`

  const issueAccess = (handle: string, scope: string) => {
    const accessToken = `yat-${handle}-${++counter}`
    const ttl = deps.behaviorOf(handle).tokenTtlS
    access.set(accessToken, { handle, scope, expiresAt: Date.now() + ttl * 1000 })

    return { accessToken, ttl }
  }

  const token = async (req: Request, url: URL) => {
    const params = new URLSearchParams(await req.text())
    const grant = params.get("grant_type")
    const record = (handle: string | null, status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: url.pathname, handle, grant, status, ...extra })

    if (params.get("client_id") !== CLIENT_ID || params.get("client_secret") !== CLIENT_SECRET) return oauthError(401, "invalid_client", "The OAuth client was not found.")

    if (grant === "refresh_token") {
      const saved = refresh.get(params.get("refresh_token") ?? "")

      if (!saved || revoked.has(saved.handle) || deps.behaviorOf(saved.handle).publish === "unauthorized") {
        record(saved?.handle ?? null, 400, { error: "invalid_grant", refreshToken: params.get("refresh_token") })

        return oauthError(400, "invalid_grant", "Token has been expired or revoked.")
      }

      const { accessToken, ttl } = issueAccess(saved.handle, saved.scope)
      record(saved.handle, 200, { refreshToken: params.get("refresh_token") })

      // Google's answer to a refresh holds no refresh_token: the saved one stays.
      return Response.json({ access_token: accessToken, expires_in: ttl, scope: saved.scope, token_type: "Bearer" })
    }

    if (grant !== "authorization_code") return oauthError(400, "unsupported_grant_type", "Only authorization_code and refresh_token are offered.")
    const issued = pages.take(params.get("code"))

    if (!issued || issued.issuedAt + CODE_TTL_MS < Date.now()) {
      record(issued?.handle ?? null, 400, { error: "invalid_grant" })

      return oauthError(400, "invalid_grant", "Bad Request")
    }

    if (params.get("redirect_uri") !== issued.request.get("redirect_uri")) {
      record(issued.handle, 400, { error: "redirect_uri_mismatch" })

      return oauthError(400, "redirect_uri_mismatch", "Bad Request")
    }

    const scope = deps.behaviorOf(issued.handle).scopes ?? issued.request.get("scope") ?? ""
    const { accessToken, ttl } = issueAccess(issued.handle, scope)
    const refreshToken = `yrt-${issued.handle}`
    refresh.set(refreshToken, { handle: issued.handle, scope })
    revoked.delete(issued.handle)
    record(issued.handle, 200)

    return Response.json({ access_token: accessToken, expires_in: ttl, refresh_token: refreshToken, scope, token_type: "Bearer" })
  }

  /** Google's revoke endpoint: an access or refresh token ends the whole grant. */
  const revoke = async (req: Request, url: URL) => {
    const given = new URLSearchParams(await req.text()).get("token") ?? ""
    const handle = refresh.get(given)?.handle ?? access.get(given)?.handle ?? null
    deps.receipt({ method: req.method, path: url.pathname, handle, status: handle ? 200 : 400, refreshToken: given })

    if (!handle) return oauthError(400, "invalid_token", "Token expired or revoked")
    revoked.add(handle)

    return new Response(null, { status: 200 })
  }

  /** The handle and scope a bearer token belongs to, or Google's 401. */
  const who = (req: Request): { handle: string; scope: string } | Response => {
    const saved = access.get(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")

    if (!saved || saved.expiresAt < Date.now() || revoked.has(saved.handle) || deps.behaviorOf(saved.handle).publish === "unauthorized") {
      return Response.json({ error: { code: 401, message: "Invalid Credentials", errors: [{ message: "Invalid Credentials", domain: "global", reason: "authError" }] } }, { status: 401 })
    }

    return saved
  }

  const initSession = async (req: Request, handle: string) => {
    const b = deps.behaviorOf(handle)
    const { snippet, status } = Schema.decodeUnknownSync(InitBody)(await req.json())
    const title = snippet.title ?? ""
    const description = snippet.description ?? ""
    const total = Number(req.headers.get("x-upload-content-length"))

    const record = (code: number, extra: ReceiptEntry = {}) =>
      deps.receipt({ method: req.method, path: "/youtube/upload/init", handle, mode: b.publish, status: code, title, description, privacy: status.privacyStatus, madeForKids: status.selfDeclaredMadeForKids, categoryId: snippet.categoryId, ...extra })

    const refuse = (code: number, reason: string, message: string) => (record(code, { detail: message }), apiError(code, reason, message))

    const k = knobsOf(handle)

    if (k.refuse) return (record(403, { detail: k.refuse }), apiError(403, k.refuse, `The fake YouTube refused with ${k.refuse}.`, retryHeader(k)))

    if (b.publish === "rate-limit") return refuse(403, "quotaExceeded", "The request cannot be completed because you have exceeded your quota.")

    if (b.publish === "reject") return refuse(400, "invalidTitle", "The fake YouTube rejected this video.")

    // Google reads a title by its UTF-16 length; PostJr counts the same way so it never sends one the API would cut.
    if (title === "" || title.length > TITLE_MAX || /[<>]/.test(title)) return refuse(400, "invalidTitle", "The request metadata specifies an invalid or empty video title.")

    if (utf8Bytes(description) > DESCRIPTION_BYTES || /[<>]/.test(description)) return refuse(400, "invalidDescription", "The request metadata specifies an invalid video description.")

    if (snippet.categoryId === undefined) return refuse(400, "invalidCategoryId", "The snippet.categoryId property specifies an invalid category ID.")

    // The API treats both as optional (the channel's defaults apply); PostJr's own rules ask for both before it sends.
    if (status.privacyStatus !== undefined && !PRIVACY.has(status.privacyStatus)) return refuse(400, "invalidVideoStatus", "privacyStatus is invalid.")

    if (!Number.isFinite(total) || total <= 0 || !req.headers.get("x-upload-content-type")?.startsWith("video/")) return refuse(400, "mediaBodyRequired", "A video of known length and type is required.")
    const id = `upload-${handle}-${++ids}`

    sessions.set(id, {
      id, handle, total, mime: req.headers.get("x-upload-content-type")!, chunks: [], held: 0, requests: 0, videoId: null, expiresAt: Date.now() + SESSION_TTL_MS,
      meta: { text: description, title, privacy: status.privacyStatus ?? "public", madeForKids: status.selfDeclaredMadeForKids ?? false, categoryId: snippet.categoryId },
    })

    record(200, { sessionId: id })

    return new Response(null, { status: 200, headers: { location: `${base}/upload/youtube/v3/videos?uploadType=resumable&upload_id=${id}` } })
  }

  const commit = (session: Session) => {
    const bytes = new Uint8Array(session.total)
    let at = 0

    for (const chunk of session.chunks) {
      bytes.set(chunk, at)
      at += chunk.length
    }

    const id = `vid${String(++ids).padStart(8, "0")}${session.handle.replace(/\W/g, "").slice(-3)}`
    session.videoId = id

    const video: YouTubeFakePost = {
      id, url: `https://youtube.com/shorts/${id}`, key: null, handle: session.handle, ...session.meta, images: [], mime: session.mime, bytes: session.total, sha256: sha256(bytes), createdAt: Date.now(),
    }

    videos.push(video)

    return video
  }

  const created = (video: YouTubeFakePost) =>
    Response.json({ kind: "youtube#video", id: video.id, snippet: { title: video.title, description: video.text, categoryId: video.categoryId }, status: { privacyStatus: video.privacy, selfDeclaredMadeForKids: video.madeForKids } }, { status: 201 })

  const putChunk = async (req: Request, url: URL, caller: { handle: string }) => {
    const session = sessions.get(url.searchParams.get("upload_id") ?? "")

    if (!session || session.handle !== caller.handle) return apiError(404, "uploadNotFound", "The upload session was not found.")
    const b = deps.behaviorOf(caller.handle)
    const k = knobsOf(caller.handle)
    const range = req.headers.get("content-range") ?? ""
    const bearer = req.headers.get("authorization")?.replace(/^Bearer /, "")
    const record = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: "/youtube/upload/chunk", handle: caller.handle, mode: b.publish, status, range, bearer, ...extra })
    const incomplete = () => new Response(null, { status: 308, headers: { ...(session.held > 0 && { range: `bytes=0-${session.held - 1}` }), ...retryHeader(k) } })

    if (session.expiresAt < Date.now() || (k.expireAfter !== undefined && session.requests >= k.expireAfter)) {
      record(404, { detail: "The session has expired." })

      return apiError(404, "uploadNotFound", "The upload session has expired.")
    }

    if (range === `bytes */${session.total}`) {
      record(session.videoId ? 201 : 308, { held: session.held })
      const done = videos.find((v) => v.id === session.videoId)

      return done ? created(done) : incomplete()
    }

    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range)

    if (!m || Number(m[3]) !== session.total || Number(m[1]) !== session.held) {
      record(400, { detail: "The chunk does not continue the bytes held." })

      return apiError(400, "badRange", "A chunk must continue the bytes the session holds.")
    }

    const chunk = new Uint8Array(await req.arrayBuffer())

    if (chunk.length !== Number(m[2]) - Number(m[1]) + 1) {
      record(400, { detail: "Content-Range does not match the body." })

      return apiError(400, "badRange", "Content-Range does not match the body.")
    }

    // Google: every chunk is a multiple of 256 KiB, except the one that ends the file.
    if (session.held + chunk.length < session.total && chunk.length % CHUNK_UNIT !== 0) {
      record(400, { detail: "A chunk that does not end the file must be a multiple of 256 KiB." })

      return apiError(400, "badChunkSize", "A chunk that does not end the file must be a multiple of 256 KiB.")
    }

    const index = session.requests++

    // The session keeps only what it took; the client has to read the Range and send the rest again.
    if (k.accept !== undefined && k.accept < chunk.length) {
      const kept = k.accept
      delete k.accept

      if (kept > 0) session.chunks.push(chunk.slice(0, kept))
      session.held += kept
      record(308, { bytes: kept, held: session.held })

      return incomplete()
    }

    if (session.held + chunk.length < session.total) {
      session.chunks.push(chunk)
      session.held += chunk.length
      record(308, { bytes: chunk.length, held: session.held })

      if (k.loseAnswerOfChunk === index) {
        delete k.loseAnswerOfChunk

        return deps.hang(req)
      }

      return incomplete()
    }

    // The chunk that completes the file.
    session.chunks.push(chunk)
    session.held += chunk.length

    switch (b.publish) {
      case "timeout-before":
        session.chunks.pop()
        session.held -= chunk.length
        record(0, { bytes: chunk.length })

        return deps.hang(req)
      case "error":
        session.chunks.pop()
        session.held -= chunk.length
        record(503, { bytes: chunk.length })

        return new Response("Service Unavailable", { status: 503, headers: retryHeader(k) })
    }

    if (b.publish === "timeout-after" && b.lateMs > 0) {
      // A late commit has to happen after this request is abandoned, so it needs a timer; it fires once and holds nothing.
      setTimeout(() => {
        const video = commit(session)
        record(201, { bytes: chunk.length, videoId: video.id })
      }, b.lateMs)

      return deps.hang(req)
    }

    const video = commit(session)
    record(201, { bytes: chunk.length, videoId: video.id })

    if (b.publish === "timeout-after") return deps.hang(req)

    return created(video)
  }

  const listUploads = (url: URL, caller: { handle: string }) => {
    const b = deps.behaviorOf(caller.handle)
    const list = videos.filter((v) => v.handle === caller.handle).toReversed()
    const size = url.searchParams.has("maxResults") ? Number(url.searchParams.get("maxResults")) : PAGE_DEFAULT
    const from = Number(url.searchParams.get("pageToken") ?? 0)
    deps.receipt({ method: "GET", path: "/youtube/v3/playlistItems", handle: caller.handle, status: b.readback === "down" ? 503 : 200, items: list.length, maxResults: size })

    if (b.readback === "down") return new Response("Service Unavailable", { status: 503 })

    if (url.searchParams.get("playlistId") !== uploadsOf(caller.handle)) return apiError(404, "playlistNotFound", "The playlist was not found.")

    if (!Number.isInteger(size) || size < 1 || size > PAGE_MAX) return apiError(400, "invalidParameter", `maxResults must be from 1 to ${PAGE_MAX}.`)

    return Response.json({
      ...(from + size < list.length && { nextPageToken: String(from + size) }),
      items: list.slice(from, from + size).map((v) => ({
        snippet: { title: v.title, publishedAt: new Date(v.createdAt).toISOString(), resourceId: { kind: "youtube#video", videoId: v.id } },
        contentDetails: { videoId: v.id },
      })),
    })
  }

  const remove = (req: Request, url: URL, caller: { handle: string; scope: string }) => {
    const b = deps.behaviorOf(caller.handle)
    const id = url.searchParams.get("id") ?? ""
    const index = videos.findIndex((v) => v.id === id && v.handle === caller.handle)
    const record = (status: number) => deps.receipt({ method: req.method, path: "/youtube/v3/videos/delete", handle: caller.handle, videoId: id, scope: caller.scope, status })

    // Google lists youtube, youtube.force-ssl and youtubepartner for videos.delete; youtube.upload alone is not enough.
    if (!caller.scope.split(" ").includes(SCOPE)) {
      record(403)

      return apiError(403, "insufficientPermissions", "Insufficient Permission")
    }

    if (b.publish === "reject") {
      record(403)

      return apiError(403, "forbidden", "The fake YouTube refused this deletion.")
    }

    if (index === -1) {
      record(404)

      return apiError(404, "videoNotFound", "The video that you are trying to delete cannot be found.")
    }

    videos.splice(index, 1)
    record(204)

    return new Response(null, { status: 204 })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const route = `${req.method} ${url.pathname.slice("/youtube".length)}`

    if (route === "GET /o/oauth2/v2/auth") {
      const q = url.searchParams

      if (q.get("client_id") !== CLIENT_ID || q.get("response_type") !== "code" || q.get("scope") !== SCOPE || q.get("access_type") !== "offline" || q.get("prompt") !== "consent" || !q.get("redirect_uri")) {
        return new Response("Error 400: invalid_request (client_id, response_type=code, the youtube scope, access_type=offline and prompt=consent are required)", { status: 400 })
      }

      return pages.authorize(url)
    }

    if (route === "GET /o/oauth2/v2/decide") return pages.decide(url)

    if (route === "POST /token") return token(req, url)

    if (route === "POST /revoke") return revoke(req, url)

    // Every call below, the session's PUTs included, must carry a live bearer token, as Google's protocol sends one on each.
    const caller = who(req)

    if (caller instanceof Response) {
      if (route === "PUT /upload/youtube/v3/videos") deps.receipt({ method: req.method, path: "/youtube/upload/chunk", handle: null, status: caller.status, range: req.headers.get("content-range") ?? "", bearer: req.headers.get("authorization") })

      return caller
    }

    if (route === "PUT /upload/youtube/v3/videos") return putChunk(req, url, caller)

    if (route === "GET /youtube/v3/channels") {
      if (url.searchParams.get("mine") !== "true") return apiError(400, "invalidChannel", "mine=true is required.")
      deps.receipt({ method: req.method, path: "/youtube/v3/channels", handle: caller.handle, status: 200 })

      return Response.json({
        items: [{ id: channelOf(caller.handle), snippet: { title: `Fake ${caller.handle}`, customUrl: `@${caller.handle}` }, contentDetails: { relatedPlaylists: { uploads: uploadsOf(caller.handle) } }, statistics: { subscriberCount: "120" } }],
      })
    }

    if (route === "GET /youtube/v3/videos") {
      const ids = (url.searchParams.get("id") ?? "").split(",").filter(Boolean)
      const hidden = new Set(knobsOf(caller.handle).missingVideoIds ?? [])
      const items = videos.filter((video) => video.handle === caller.handle && ids.includes(video.id) && !hidden.has(video.id))
      deps.receipt({ method: req.method, path: "/youtube/v3/videos/list", handle: caller.handle, status: 200, items: items.length, postIds: ids })

      return Response.json({ items: items.map((video) => ({ id: video.id, statistics: { viewCount: "100", likeCount: "10", commentCount: "2" } })) })
    }

    if (route === "POST /upload/youtube/v3/videos") return initSession(req, caller.handle)

    if (route === "GET /youtube/v3/playlistItems") return listUploads(url, caller)

    if (route === "DELETE /youtube/v3/videos") return remove(req, url, caller)

    return apiError(404, "notFound", `Unknown YouTube route ${route}`)
  }

  return {
    handle,
    posts: () => videos,
    /** Google ends every token of a revoked grant: the next use of the access or refresh token is refused. */
    revoke: (handle: string) => revoked.add(handle),
    configure: (handle: string, next: YouTubeKnobs) => knobs.set(handle, next),
    reset: () => {
      knobs.clear()
      videos = []
      sessions.clear()
      pages.clear()
      access.clear()
      refresh.clear()
      revoked.clear()
    },
  }
}
