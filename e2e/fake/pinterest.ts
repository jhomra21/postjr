/**
 * The fake network's copy of Pinterest's OAuth 2.0 flow and the API v5 calls PostJr's Pinterest adapter makes, under
 * /pinterest. PostJr's real adapter talks to it in e2e runs.
 *
 * - GET /oauth/ is the consent page: it needs client_id (the app id), response_type=code, a redirect_uri and a scope list
 *   holding the four scopes PostJr needs, then grants the handle's `scopes` (what was asked for, by default). Codes work
 *   once and last 30 seconds.
 * - POST /v5/oauth/token takes the app id and secret as HTTP Basic and a form body. A code (with the exact redirect_uri)
 *   trades for a `pina_` access token (lasting `tokenTtlS`) and a `pinr_` refresh token; a refresh answers a new access
 *   token and the same refresh token again (continuous refresh). POST /__pinterest/revoke ends the handle's grant: every
 *   token is answered 401 {code: 2} and a refresh 400.
 * - Every other /v5 call needs the bearer token, else 401 {code: 2}.
 * - GET /v5/user_account answers the handle's id, username and a business account.
 * - GET /v5/boards lists three boards per handle (one SECRET), after an empty first page with a bookmark, as the Sandbox
 *   does; GET /v5/boards/{id}/sections lists a board's sections (the first board has two); GET /v5/boards/{id}/pins lists
 *   its Pins newest first, and so does the sections' pins path. POST /__pinterest/deny-boards?handle= makes every board read
 *   answer 403 PINNER_DATA_ACCESS_DENIED, as for an app registered after 14 Sep 2026 that Pinterest has not approved.
 *   `readback` "down" answers 503 to the Pins list.
 * - POST /v5/pins checks what Create Pin checks: a numeric board_id of the handle's (404 otherwise), title up to 100,
 *   description up to 800, link up to 2048, alt_text up to 500, and a media_source: image_url (fetched from the link),
 *   multiple_image_urls (2 to 5 items, each fetched) or video_id (a media id of the handle that finished processing, with
 *   a cover_image_key_frame_time or a cover image). Modes apply as follows: rate-limit answers 429 with
 *   x-ratelimit-reset (seconds), reject 400, unauthorized 401, error 503, timeout-before hangs with nothing created,
 *   timeout-after creates the Pin and hangs (with `lateMs`, the Pin appears that long after the request).
 * - POST /v5/media registers a video and answers an upload URL with form fields; POST /upload/{id} takes the multipart
 *   body (no bearer token) with every field echoed back and a file, answers 204 and starts processing, which lasts
 *   `processMs` and ends in `succeeded` (or `failed` when `processResult` is "error"); GET /v5/media/{id} says which.
 * - DELETE /v5/pins/{id} answers 204 and removes the Pin, or 404.
 */
import { createHash } from "node:crypto"
import { Schema } from "effect"
import { consent, type Fetched, mediaFetcher, type ReceiptEntry } from "./meta.ts"

export interface PinterestBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  /** timeout-after: how long after the request the Pin is created (0: at once). */
  readonly lateMs: number
  readonly readback: "ok" | "down"
  readonly retryInMs: number
  readonly processMs: number
  readonly processResult: "finished" | "error"
  readonly tokenTtlS: number
  readonly scopes: string | null
}

interface Deps {
  readonly behaviorOf: (handle: string) => PinterestBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
}

const CLIENT_ID = "fake-pinterest-app"
const CLIENT_SECRET = "fake-pinterest-secret"
const REQUIRED_SCOPES = ["boards:read", "pins:read", "pins:write", "user_accounts:read"]
const CODE_TTL_MS = 30_000

/** A Pin as GET /__posts lists it. */
export interface PinterestFakePost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  /** The description, as Pinterest holds it. */
  readonly text: string
  readonly title: string
  readonly link: string | null
  readonly altText: string | null
  readonly boardId: string
  readonly sectionId: string | null
  readonly kind: "image" | "carousel" | "video"
  readonly images: ReadonlyArray<never>
  /** What Pinterest fetched for each image, or the one uploaded video. */
  readonly media: ReadonlyArray<Fetched>
  readonly videoSha256: string | null
  readonly videoBytes: number | null
  readonly cover: string | null
  readonly createdAt: number
}

interface Media {
  readonly id: string
  readonly handle: string
  readonly fields: Record<string, string>
  status: "registered" | "processing" | "succeeded" | "failed"
  bytes: number
  sha256: string | null
  readyAt: number
}

/** The Create Pin body fields the fake checks; anything else Pinterest accepts is ignored. */
const CreateBody = Schema.Struct({
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  link: Schema.optional(Schema.String),
  alt_text: Schema.optional(Schema.String),
  board_id: Schema.optional(Schema.String),
  board_section_id: Schema.optional(Schema.NullOr(Schema.String)),
  media_source: Schema.optional(
    Schema.Struct({
      source_type: Schema.optional(Schema.String),
      url: Schema.optional(Schema.String),
      items: Schema.optional(Schema.Array(Schema.Struct({ url: Schema.String }))),
      media_id: Schema.optional(Schema.String),
      cover_image_url: Schema.optional(Schema.String),
      cover_image_key_frame_time: Schema.optional(Schema.Finite),
    }),
  ),
})

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const failure = (status: number, code: number, message: string) => Response.json({ code, message }, { status })
const unauthorized = () => failure(401, 2, "Authentication failed.")
const digits = (text: string) => String(Number.parseInt(sha256(new TextEncoder().encode(text)).slice(0, 10), 16))

export const pinterestFake = (deps: Deps) => {
  let pins: Array<PinterestFakePost> = []
  const medias = new Map<string, Media>()
  const pages = consent({ label: "Pinterest", decide: `http://127.0.0.1:${deps.port}/pinterest/oauth/decide`, fragment: "" })
  const access = new Map<string, { handle: string; expiresAt: number }>()
  const refresh = new Map<string, string>()
  const revoked = new Set<string>()
  const denied = new Set<string>()
  const base = `http://127.0.0.1:${deps.port}/pinterest`
  let counter = 0
  let ids = 0

  const boardsOf = (handle: string) => {
    const owner = digits(`user-${handle}`)

    return [
      { id: `${owner}1`, name: "Dinner ideas", privacy: "PUBLIC" },
      { id: `${owner}2`, name: "Garden", privacy: "PUBLIC" },
      { id: `${owner}3`, name: "Private notes", privacy: "SECRET" },
    ]
  }

  const sectionsOf = (boardId: string) => (boardId.endsWith("1") ? [{ id: `${boardId}7`, name: "Weeknights" }, { id: `${boardId}8`, name: "Baking" }] : [])

  const issueAccess = (handle: string) => {
    const accessToken = `pina_${handle}_${++counter}`
    const ttl = deps.behaviorOf(handle).tokenTtlS
    access.set(accessToken, { handle, expiresAt: Date.now() + ttl * 1000 })

    return { accessToken, ttl }
  }

  const token = async (req: Request, url: URL) => {
    const params = new URLSearchParams(await req.text())
    const grant = params.get("grant_type")
    const record = (handle: string | null, status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: url.pathname, handle, grant, status, ...extra })
    const basic = req.headers.get("authorization") ?? ""

    if (basic !== `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`) {
      record(null, 401, { error: "invalid_client" })

      return failure(401, 2, "Authentication failed.")
    }

    if (grant === "refresh_token") {
      const handle = refresh.get(params.get("refresh_token") ?? "")

      if (!handle || revoked.has(handle) || deps.behaviorOf(handle).publish === "unauthorized") {
        record(handle ?? null, 400, { error: "invalid_refresh_token", refreshToken: params.get("refresh_token") })

        return failure(400, 2, "Invalid refresh token.")
      }

      const { accessToken, ttl } = issueAccess(handle)
      record(handle, 200, { refreshToken: params.get("refresh_token") })

      return Response.json({ access_token: accessToken, refresh_token: params.get("refresh_token"), token_type: "bearer", expires_in: ttl, refresh_token_expires_in: 60 * 24 * 60 * 60, scope: REQUIRED_SCOPES.join(",") })
    }

    if (grant !== "authorization_code") return failure(400, 1, "Only authorization_code and refresh_token are offered.")
    const issued = pages.take(params.get("code"))

    if (!issued || issued.issuedAt + CODE_TTL_MS < Date.now()) {
      record(issued?.handle ?? null, 400, { error: "invalid_code" })

      return failure(400, 1, "Invalid or expired code.")
    }

    if (params.get("redirect_uri") !== issued.request.get("redirect_uri")) {
      record(issued.handle, 400, { error: "redirect_uri_mismatch" })

      return failure(400, 1, "Redirect URI mismatch.")
    }

    const scope = deps.behaviorOf(issued.handle).scopes ?? issued.request.get("scope") ?? ""
    const { accessToken, ttl } = issueAccess(issued.handle)
    const refreshToken = `pinr_${issued.handle}`
    refresh.set(refreshToken, issued.handle)
    revoked.delete(issued.handle)
    record(issued.handle, 200, { scope })

    return Response.json({ access_token: accessToken, refresh_token: refreshToken, token_type: "bearer", expires_in: ttl, refresh_token_expires_in: 60 * 24 * 60 * 60, scope })
  }

  /** The handle a bearer token belongs to, or Pinterest's 401. */
  const who = (req: Request): string | Response => {
    const saved = access.get(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")

    if (!saved || saved.expiresAt < Date.now() || revoked.has(saved.handle) || deps.behaviorOf(saved.handle).publish === "unauthorized") return unauthorized()

    return saved.handle
  }

  const createdAt = (at: number) => new Date(at).toISOString().replace(/\.\d+Z$/, "")

  const view = (pin: PinterestFakePost) => ({
    id: pin.id, title: pin.title, description: pin.text, link: pin.link, alt_text: pin.altText, board_id: pin.boardId, board_section_id: pin.sectionId, created_at: createdAt(pin.createdAt),
    media: { media_type: pin.kind === "video" ? "video" : "image" },
  })

  const boardPage = (handle: string, path: string, url: URL, items: ReadonlyArray<unknown>) => {
    const record = (status: number) => deps.receipt({ method: "GET", path, handle, status })

    if (denied.has(handle)) {
      record(403)

      return Response.json({ code: 403, message: "PINNER_DATA_ACCESS_DENIED", detail: "This app has not been approved to read this account's boards." }, { status: 403 })
    }

    record(200)

    // The Sandbox answers an empty page with a bookmark before the real one; the adapter must keep paging.
    if (!url.searchParams.get("bookmark")) return Response.json({ items: [], bookmark: "page-2" })

    return Response.json({ items, bookmark: null })
  }

  const listPins = (handle: string, boardId: string, sectionId: string | null) => {
    const b = deps.behaviorOf(handle)
    const list = pins.filter((p) => p.handle === handle && p.boardId === boardId && (sectionId === null || p.sectionId === sectionId)).toReversed()
    deps.receipt({ method: "GET", path: sectionId ? "/pinterest/v5/boards/sections/pins" : "/pinterest/v5/boards/pins", handle, status: b.readback === "down" ? 503 : 200, items: list.length })

    if (b.readback === "down") return new Response("Service Unavailable", { status: 503 })

    if (denied.has(handle)) return Response.json({ code: 403, message: "PINNER_DATA_ACCESS_DENIED" }, { status: 403 })

    return Response.json({ items: list.map(view), bookmark: null })
  }

  const route = (handle: string, req: Request, url: URL, tail: string): Response => {
    const boards = boardsOf(handle)
    const sections = /^\/v5\/boards\/(\d+)\/sections$/.exec(tail)
    const boardPins = /^\/v5\/boards\/(\d+)\/pins$/.exec(tail)
    const sectionPins = /^\/v5\/boards\/(\d+)\/sections\/(\d+)\/pins$/.exec(tail)

    if (req.method === "GET" && tail === "/v5/user_account") return Response.json({ id: digits(`user-${handle}`), username: handle, account_type: "BUSINESS", business_name: `Fake ${handle}` })

    if (req.method === "GET" && tail === "/v5/boards") return boardPage(handle, "/pinterest/v5/boards", url, boards)

    if (req.method === "GET" && sections) {
      return boards.some((b) => b.id === sections[1]) ? boardPage(handle, "/pinterest/v5/boards/sections", url, sectionsOf(sections[1]!)) : failure(404, 40, "Board not found.")
    }

    if (req.method === "GET" && boardPins) return boards.some((b) => b.id === boardPins[1]) ? listPins(handle, boardPins[1]!, null) : failure(404, 40, "Board not found.")

    if (req.method === "GET" && sectionPins) return listPins(handle, sectionPins[1]!, sectionPins[2]!)

    return failure(404, 1, `Unknown Pinterest route ${req.method} ${tail}`)
  }

  const fetchImage = mediaFetcher(deps.receipt, "/pinterest/image")

  const create = async (req: Request, handle: string) => {
    const b = deps.behaviorOf(handle)
    const body = Schema.decodeUnknownSync(CreateBody)(await req.json())
    const source = body.media_source ?? {}
    const title = body.title ?? ""
    const description = body.description ?? ""
    const link = body.link ?? null
    const altText = body.alt_text ?? null
    const boardId = body.board_id ?? ""
    const sectionId = body.board_section_id ?? null
    const record = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: "POST", path: "/pinterest/v5/pins", handle, mode: b.publish, status, title, description, link, altText, boardId, sectionId, sourceType: String(source.source_type), ...extra })
    const refuse = (status: number, code: number, message: string) => (record(status, { detail: message }), failure(status, code, message))

    if (b.publish === "rate-limit") {
      record(429)

      return Response.json({ code: 8, message: "You have exceeded your rate limit. Try again later." }, { status: 429, headers: { "x-ratelimit-limit": "100", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.ceil(b.retryInMs / 1000)) } })
    }

    if (b.publish === "reject") return refuse(400, 1, "The fake Pinterest rejected this Pin: the image could not be used.")

    if (!/^\d+$/.test(boardId)) return refuse(400, 1, "board_id must be a number.")

    if (!boardsOf(handle).some((board) => board.id === boardId)) return refuse(404, 40, "Board not found.")

    if (sectionId !== null && !sectionsOf(boardId).some((s) => s.id === sectionId)) return refuse(404, 40, "Board section not found.")

    if (title.length > 100) return refuse(400, 1, "title must be at most 100 characters.")

    if (description.length > 800) return refuse(400, 1, "description must be at most 800 characters.")

    if (link !== null && link.length > 2048) return refuse(400, 1, "link must be at most 2048 characters.")

    if (altText !== null && altText.length > 500) return refuse(400, 1, "alt_text must be at most 500 characters.")

    let kind: PinterestFakePost["kind"]
    let media: Array<Fetched> = []
    let video: Media | undefined
    let cover: string | null = null

    if (source.source_type === "image_url" && source.url !== undefined) {
      kind = "image"
      media = [await fetchImage("image", source.url, altText ?? "")]
    } else if (source.source_type === "multiple_image_urls" && source.items !== undefined) {
      if (source.items.length < 2 || source.items.length > 5) return refuse(400, 1, "multiple_image_urls takes 2 to 5 items.")
      kind = "carousel"
      media = await Promise.all(source.items.map((item) => fetchImage("image", item.url, altText ?? "")))
    } else if (source.source_type === "video_id" && source.media_id !== undefined) {
      kind = "video"
      video = medias.get(source.media_id)

      if (!video || video.handle !== handle || video.status !== "succeeded") return refuse(400, 1, "The video is not ready.")

      if (source.cover_image_url !== undefined) cover = "url"
      else if (source.cover_image_key_frame_time !== undefined) cover = `frame:${source.cover_image_key_frame_time}`
      else return refuse(400, 1, "A cover image is required for a video Pin.")
    } else {
      return refuse(400, 1, "media_source is missing or not one of image_url, multiple_image_urls and video_id.")
    }

    if (media.some((m) => m.status !== 200)) return refuse(400, 1, "Unable to reach the URL of the image.")

    switch (b.publish) {
      case "timeout-before":
        record(0)

        return deps.hang(req)
      case "error":
        record(503)

        return new Response("Service Unavailable", { status: 503 })
    }

    const make = () => {
      const id = String(900_000_000_000 + ++ids)

      const pin: PinterestFakePost = {
        id, url: `https://www.pinterest.com/pin/${id}/`, key: null, handle, text: description, title, link, altText, boardId, sectionId, kind, images: [], media,
        videoSha256: video?.sha256 ?? null, videoBytes: video?.bytes ?? null, cover, createdAt: Date.now(),
      }

      pins.push(pin)
      record(201, { pinId: id })

      return pin
    }

    if (b.publish === "timeout-after") {
      // A late commit has to happen after this request is abandoned, so it needs a timer; it fires once and holds nothing.
      if (b.lateMs > 0) setTimeout(make, b.lateMs)
      else make()

      return deps.hang(req)
    }

    return Response.json(view(make()), { status: 201 })
  }

  const registerMedia = async (req: Request, handle: string) => {
    // SAFETY: PostJr's adapter sends {media_type: "video"}.
    const { media_type: mediaType } = (await req.json()) as { media_type?: string }

    if (mediaType !== "video") return failure(400, 1, "media_type must be video.")
    const id = `media-${++ids}`
    const fields = { key: `uploads/${id}`, policy: `policy-${id}`, "x-amz-signature": `sig-${id}` }
    medias.set(id, { id, handle, fields, status: "registered", bytes: 0, sha256: null, readyAt: 0 })
    deps.receipt({ method: "POST", path: "/pinterest/v5/media", handle, status: 201, mediaId: id })

    return Response.json({ media_id: id, media_type: "video", upload_url: `${base}/upload/${id}`, upload_parameters: fields }, { status: 201 })
  }

  const upload = async (req: Request, url: URL) => {
    const media = medias.get(url.pathname.split("/").pop() ?? "")

    if (!media) return new Response("NoSuchKey", { status: 404 })
    const form = await req.formData()
    const file = form.get("file")
    const echoed = Object.entries(media.fields).every(([key, value]) => form.get(key) === value)

    if (!(file instanceof Blob) || !echoed) {
      deps.receipt({ method: "POST", path: "/pinterest/upload", handle: media.handle, status: 403, mediaId: media.id })

      return new Response("AccessDenied", { status: 403 })
    }

    const bytes = new Uint8Array(await file.arrayBuffer())
    media.bytes = bytes.length
    media.sha256 = sha256(bytes)
    media.status = "processing"
    media.readyAt = Date.now() + deps.behaviorOf(media.handle).processMs
    deps.receipt({ method: "POST", path: "/pinterest/upload", handle: media.handle, status: 204, mediaId: media.id, bytes: bytes.length, sha256: media.sha256 })

    return new Response(null, { status: 204 })
  }

  const mediaStatus = (handle: string, id: string) => {
    const media = medias.get(id)

    if (!media || media.handle !== handle) return failure(404, 40, "Media not found.")

    if (media.status === "processing" && Date.now() >= media.readyAt) media.status = deps.behaviorOf(handle).processResult === "error" ? "failed" : "succeeded"
    deps.receipt({ method: "GET", path: "/pinterest/v5/media/status", handle, status: 200, mediaId: id, mediaStatus: media.status })

    return Response.json({ media_id: id, media_type: "video", status: media.status })
  }

  const remove = (handle: string, id: string) => {
    const index = pins.findIndex((p) => p.id === id && p.handle === handle)
    const b = deps.behaviorOf(handle)
    const record = (status: number) => deps.receipt({ method: "DELETE", path: "/pinterest/v5/pins/delete", handle, pinId: id, status })

    if (b.publish === "reject") {
      record(403)

      return failure(403, 29, "You are not permitted to delete this Pin.")
    }

    if (index === -1) {
      record(404)

      return failure(404, 50, "Pin not found.")
    }

    pins.splice(index, 1)
    record(204)

    return new Response(null, { status: 204 })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const tail = url.pathname.slice("/pinterest".length)
    const call = `${req.method} ${tail}`

    if (call === "GET /oauth/") {
      const q = url.searchParams
      const scopes = (q.get("scope") ?? "").split(/[\s,]+/)

      if (q.get("client_id") !== CLIENT_ID || q.get("response_type") !== "code" || !q.get("redirect_uri") || !REQUIRED_SCOPES.every((scope) => scopes.includes(scope))) {
        return new Response("Invalid request (client_id, response_type=code, redirect_uri and the scopes boards:read, pins:read, pins:write and user_accounts:read are required)", { status: 400 })
      }

      return pages.authorize(url)
    }

    if (call === "GET /oauth/decide") return pages.decide(url)

    if (call === "POST /v5/oauth/token") return token(req, url)

    // The upload address is Pinterest's storage: its form fields are the credential, and the request carries no bearer token.
    if (req.method === "POST" && tail.startsWith("/upload/")) return upload(req, url)

    const caller = who(req)

    if (caller instanceof Response) return caller

    if (call === "POST /v5/pins") return create(req, caller)

    if (call === "POST /v5/media") return registerMedia(req, caller)

    const status = /^\/v5\/media\/([\w-]+)$/.exec(tail)

    if (req.method === "GET" && status) return mediaStatus(caller, status[1]!)

    const pin = /^\/v5\/pins\/(\d+)$/.exec(tail)

    if (req.method === "DELETE" && pin) return remove(caller, pin[1]!)

    return route(caller, req, url, tail)
  }

  return {
    handle,
    posts: () => pins,
    /** Pinterest ends every token of a revoked grant: the next use of the access or refresh token is refused. */
    revoke: (handle: string) => revoked.add(handle),
    denyBoards: (handle: string) => denied.add(handle),
    reset: () => {
      pins = []
      medias.clear()
      pages.clear()
      access.clear()
      refresh.clear()
      revoked.clear()
      denied.clear()
    },
  }
}
