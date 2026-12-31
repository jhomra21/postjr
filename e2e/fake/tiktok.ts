/**
 * The fake network's copy of TikTok's Login Kit and Content Posting API
 * (Direct Post and the inbox upload for a video, and photo posts, all as
 * PULL_FROM_URL), under /tiktok. PostJr's real TikTok adapter
 * talks to it in e2e runs.
 *
 * - The consent page grants the handle's `scopes` (by default all three
 *   PostJr asks for); codes work once, and the token exchange needs the exact
 *   callback path. video.publish opens Direct Post, video.upload the inbox:
 *   an endpoint answers scope_not_authorized without the one it needs.
 * - OAuth errors are flat ({error, error_description}) and come with HTTP
 *   200, so only a client that reads the body notices them. A refresh rotates
 *   the refresh token and refuses a used one with invalid_grant; refresh
 *   tokens die `refreshTtlS` after the first sign-in, however often they
 *   rotate. Access tokens last `tokenTtlS`, at most TikTok's 2 hours.
 * - creator_info answers the handle's `account` type as TikTok does (a
 *   private account offers Followers, Friends and Only me, and Duet and
 *   Stitch are off), or `creatorError` with HTTP 200.
 * - init checks the title, the privacy against the options, branded content
 *   against SELF_ONLY, the unaudited app's private-account rule and the daily
 *   cap. `publish` modes apply at init.
 * - video init takes only PULL_FROM_URL with a `video_url` under the verified
 *   prefix (`urlOwnership`; PostJr's /v1/public-media/ links), refuses
 *   FILE_UPLOAD, then fetches the video itself and keeps what arrived (sha256,
 *   bytes). It gives no upload_url. A link that cannot be fetched fails the
 *   post with video_pull_failed.
 * - content/init (photos) takes up to 35 URLs, checks the title (90) and
 *   description (4000), the privacy, and that the URLs sit under the verified
 *   prefix (`urlOwnership`; PostJr's /v1/public-media/ links), then fetches each
 *   one as TikTok does and keeps what arrived (sha256, bytes, mime, GPS). Only
 *   JPEG and WebP of at most 20 MB are taken; the https rule is not checked,
 *   since e2e runs on http. A link that cannot be fetched fails the post with
 *   photo_pull_failed. The inbox endpoints take no privacy and keep at most 5
 *   drafts a day.
 * - status/fetch reports PROCESSING_DOWNLOAD, then, after `processMs`, PUBLISH_COMPLETE (SEND_TO_USER_INBOX for
 *   the inbox) or FAILED with `failReason`. Only a public
 *   post gets a post id, and it has 19 digits (past 2^53) written as a JSON
 *   number, as TikTok's are. `readback: "down"` answers 500.
 * - POST /v2/video/query/ (video.list) takes `fields` in the query and up to 20 `filters.video_ids` (invalid_params
 *   over that), and returns the caller's public videos among them with view_count, like_count, comment_count and
 *   share_count from POST /__metrics; an id that is not the caller's, has no public video or was made to vanish is
 *   absent from the list. GET /v2/user/info/ (user.info.stats) answers follower_count from POST /__followers.
 *   Both answer scope_not_authorized without their scope, or when `readsRefused`, and 500 when `readback` is "down".
 *   Each query is a receipt with the ids it asked for.
 * - There is no delete: TikTok's API has none.
 */
import { Schema } from "effect"
import { consent, type Counts, type Fetched, mediaFetcher, type ReceiptEntry } from "./meta.ts"

export interface TikTokBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  readonly readback: "ok" | "down"
  readonly processMs: number
  readonly processResult: "finished" | "error"
  readonly tokenTtlS: number
  readonly account: "private" | "public"
  readonly audited: boolean
  readonly scopes: string | null
  readonly maxDurationSec: number
  readonly creatorError: string | null
  readonly dailyCap: number
  readonly failReason: string
  readonly refreshTtlS: number
  /** "unverified": the portal does not list PostJr's media host, so a video or photo post is refused with url_ownership_unverified. */
  readonly urlOwnership: "verified" | "unverified"
  /** video/query and user/info answer scope_not_authorized whatever the token was granted. */
  readonly readsRefused: boolean
  readonly readsHold: string
}

interface Deps {
  readonly behaviorOf: (handle: string) => TikTokBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
  /** The numbers a test gave a post (POST /__metrics), by its public video id; views, likes, replies and reposts are what TikTok reports. */
  readonly countsOf: (id: string) => Counts
  readonly followersOf: (handle: string) => number
  /** A video the network no longer returns (POST /__vanish). */
  readonly vanished: (id: string) => boolean
  readonly holdRead: (id: string) => Promise<void>
}

const SCOPES = "user.info.basic,video.publish,video.upload"
const CLIENT_KEY = "fake-tiktok-key"
const CLIENT_SECRET = "fake-tiktok-secret"
const DAY = 24 * 60 * 60 * 1000

const PRIVATE_OPTIONS = ["FOLLOWER_OF_CREATOR", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"]
const PUBLIC_OPTIONS = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"]

/** TikTok's photo post limits, and the inbox's cap on drafts waiting from apps. */
const MAX_PHOTOS = 35
const MAX_PHOTO_TITLE = 90
const MAX_PHOTO_DESCRIPTION = 4000
const MAX_PHOTO_BYTES = 20 * 1024 * 1024
const MAX_PENDING_SHARES = 5

/** Where PostJr serves media from; the fake's "verified" URL property is this path on whichever host sent it. */
const PUBLIC_MEDIA_PATH = "/v1/public-media/"

/** What PostJr's TikTok adapter sends to init, as far as the fake reads it. */
const PostInfo = Schema.Struct({
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  privacy_level: Schema.optional(Schema.String),
  disable_comment: Schema.optional(Schema.Boolean),
  disable_duet: Schema.optional(Schema.Boolean),
  disable_stitch: Schema.optional(Schema.Boolean),
  brand_organic_toggle: Schema.optional(Schema.Boolean),
  brand_content_toggle: Schema.optional(Schema.Boolean),
  is_aigc: Schema.optional(Schema.Boolean),
  auto_add_music: Schema.optional(Schema.Boolean),
})

type PostInfo = typeof PostInfo.Type

const SourceInfo = Schema.Struct({
  source: Schema.optional(Schema.String),
  video_url: Schema.optional(Schema.String),
  photo_images: Schema.optional(Schema.Array(Schema.String)),
  photo_cover_index: Schema.optional(Schema.Finite),
})

const InitBody = Schema.Struct({
  post_info: Schema.optional(PostInfo),
  source_info: Schema.optional(SourceInfo),
  post_mode: Schema.optional(Schema.String),
  media_type: Schema.optional(Schema.String),
  /** A photo post's AI-generated label sits beside post_info, not in it (developers.tiktok.com/doc/content-posting-api-reference-photo-post). */
  is_aigc: Schema.optional(Schema.Boolean),
})

const StatusBody = Schema.Struct({ publish_id: Schema.optional(Schema.String) })

interface Task {
  readonly id: string
  readonly handle: string
  readonly postInfo: PostInfo
  readonly behavior: TikTokBehavior
  /** A draft in the creator's inbox: it ends SEND_TO_USER_INBOX, never PUBLISH_COMPLETE. */
  readonly inbox: boolean
  /** A photo post; otherwise a video. */
  readonly photo: boolean
  /** What TikTok pulled from PostJr's links, in the order sent. */
  readonly pulled: ReadonlyArray<Fetched>
  readonly completedAt: number
  postId: string | null
}

/** A post as GET /__posts lists it. */
export interface TikTokPost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  readonly text: string
  readonly images: ReadonlyArray<never>
  readonly postInfo: PostInfo
  readonly video: { readonly bytes: number; readonly sha256: string } | null
  /** What TikTok pulled for a photo post, in the order sent; empty for a video. */
  readonly photos: ReadonlyArray<Fetched>
  /** "inbox": a draft the creator has not posted; TikTok never posts it until they do. */
  readonly mode: "direct" | "inbox"
  /** Only public posts get one. */
  readonly postId: string | null
  readonly createdAt: number
}

const apiError = (code: string, message: string, status: number) => Response.json({ error: { code, message, log_id: "fake" } }, { status })
const ok = <A>(data: A) => Response.json({ data, error: { code: "ok", message: "", log_id: "fake" } })

/** OAuth's flat error. TikTok documents no status for it. */
const oauthError = (error: string, description: string) => Response.json({ error, error_description: description, log_id: "fake" })

export const tiktokFake = (deps: Deps) => {
  const scopesOf = (handle: string) => deps.behaviorOf(handle).scopes ?? SCOPES
  let posts: Array<TikTokPost> = []
  const tasks = new Map<string, Task>()
  const externalIds = new Map<string, string>()
  const externalIdOf = (handle: string) => externalIds.get(handle) ?? `open-${handle}`

  const pages = consent({
    label: "TikTok", decide: `http://127.0.0.1:${deps.port}/tiktok/v2/auth/decide`, fragment: "",
    granted: (handle) => ({ scopes: scopesOf(handle) }),
  })

  const access = new Map<string, { handle: string; scopes: string; expiresAt: number }>()
  /** Refresh token -> its account, when the chain started, and whether it was used. */
  const refreshTokens = new Map<string, { handle: string; scopes: string; firstIssuedAt: number; used: boolean }>()
  let counter = 0
  /** Post ids above 2^53, as TikTok's are. */
  let postIds = 7_300_000_000_000_000_000n

  const issue = (handle: string, scopes: string, firstIssuedAt: number) => {
    const b = deps.behaviorOf(handle)
    const n = ++counter
    const expiresIn = Math.min(b.tokenTtlS, 7200)
    access.set(`act.${handle}.${n}`, { handle, scopes, expiresAt: Date.now() + expiresIn * 1000 })
    refreshTokens.set(`rft.${handle}.${n}`, { handle, scopes, firstIssuedAt, used: false })

    return Response.json({
      access_token: `act.${handle}.${n}`, expires_in: expiresIn, open_id: externalIdOf(handle), refresh_token: `rft.${handle}.${n}`,
      refresh_expires_in: Math.max(0, Math.floor((firstIssuedAt + b.refreshTtlS * 1000 - Date.now()) / 1000)), scope: scopes, token_type: "Bearer",
    })
  }

  const token = async (req: Request, url: URL) => {
    if (!req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return oauthError("invalid_request", "Send a form.")
    const params = new URLSearchParams(await req.text())

    if (params.get("client_key") !== CLIENT_KEY || params.get("client_secret") !== CLIENT_SECRET) return oauthError("invalid_client", "Client key or secret is incorrect.")
    const grant = params.get("grant_type")

    if (grant === "authorization_code") {
      const redirect = new URL(params.get("redirect_uri") ?? "http://x")

      if (!redirect.pathname.endsWith("/v1/channels/oauth/tiktok/callback") || redirect.search || redirect.hash) return oauthError("invalid_request", "redirect_uri does not match.")
      const handle = pages.take(params.get("code"))?.handle

      if (handle === undefined) return oauthError("invalid_grant", "Authorization code is expired.")

      return issue(handle, scopesOf(handle), Date.now())
    }

    if (grant === "refresh_token") {
      const sent = params.get("refresh_token") ?? ""
      const saved = refreshTokens.get(sent)
      const alive = saved && !saved.used && saved.firstIssuedAt + deps.behaviorOf(saved.handle).refreshTtlS * 1000 > Date.now()
      deps.receipt({ method: req.method, path: url.pathname, grant, handle: saved?.handle ?? null, refreshToken: sent, status: alive ? 200 : 400 })

      if (!saved || !alive) return oauthError("invalid_grant", "Refresh token is invalid or expired.")
      // The old refresh token stops working once a new one is issued.
      saved.used = true

      return issue(saved.handle, saved.scopes, saved.firstIssuedAt)
    }

    return oauthError("unsupported_grant_type", "Unknown grant_type.")
  }

  /** The handle a bearer token belongs to, or TikTok's 401. */
  const who = (req: Request): { handle: string; scopes: string } | Response => {
    const saved = access.get(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")

    if (!saved || saved.expiresAt < Date.now()) return apiError("access_token_invalid", "The access token is invalid or not found in the request.", 401)

    if (deps.behaviorOf(saved.handle).publish === "unauthorized") return apiError("access_token_invalid", "The user revoked access.", 401)

    return saved
  }

  /** TikTok's refusal when the token lacks the scope an endpoint needs. */
  const lacks = (scopes: string, scope: "video.publish" | "video.upload" | "video.list" | "user.info.stats") =>
    scopes.split(",").includes(scope) ? null : apiError("scope_not_authorized", "The user did not authorize the scope required for completing this request.", 401)

  const creator = async (handle: string, b: TikTokBehavior) => {
    await deps.holdRead(b.readsHold)

    if (b.creatorError) return Response.json({ data: {}, error: { code: b.creatorError, message: `Fake ${b.creatorError}`, log_id: "fake" } })
    const isPrivate = b.account === "private"

    return ok({
      creator_avatar_url: `http://127.0.0.1:${deps.port}/tiktok/avatar.jpg?expires=2h`,
      creator_username: handle,
      creator_nickname: `Fake ${handle}`,
      privacy_level_options: isPrivate ? PRIVATE_OPTIONS : PUBLIC_OPTIONS,
      comment_disabled: false,
      duet_disabled: isPrivate,
      stitch_disabled: isPrivate,
      max_video_post_duration_sec: b.maxDurationSec,
    })
  }

  /**
   * The three init endpoints (video, inbox video, photo) share their faults and rules. `inbox` is a draft for the
   * creator's TikTok inbox: no privacy and none of the account's posting choices apply, and it needs video.upload.
   */
  const init = async (req: Request, caller: { handle: string; scopes: string }, b: TikTokBehavior, kind: "video" | "photo", inboxPath: boolean) => {
    const { handle } = caller
    const body = Schema.decodeUnknownSync(InitBody)(await req.json())
    const info = body.post_info ?? {}
    const source = body.source_info ?? {}
    const photo = kind === "photo"
    const inbox = photo ? body.post_mode === "MEDIA_UPLOAD" : inboxPath

    const refuse = (code: string, message: string, status: number) => {
      deps.receipt({ method: req.method, path: "/tiktok/init", handle, code, status })

      return apiError(code, message, status)
    }

    const options = b.account === "private" ? PRIVATE_OPTIONS : PUBLIC_OPTIONS

    if (b.publish === "timeout-before") return deps.hang(req)

    if (b.publish === "rate-limit") return refuse("rate_limit_exceeded", "Too many requests.", 429)

    if (b.publish === "error") return refuse("internal_error", "Something went wrong.", 500)

    if (b.publish === "reject") return refuse("spam_risk_user_banned_from_posting", "The user is banned from making new posts.", 403)
    const scopeless = lacks(caller.scopes, inbox ? "video.upload" : "video.publish")

    if (scopeless) return (deps.receipt({ method: req.method, path: "/tiktok/init", handle, code: "scope_not_authorized", status: 401 }), scopeless)

    if (photo && (body.media_type !== "PHOTO" || (body.post_mode !== "DIRECT_POST" && body.post_mode !== "MEDIA_UPLOAD"))) return refuse("invalid_param", "media_type must be PHOTO and post_mode DIRECT_POST or MEDIA_UPLOAD.", 400)

    if (!photo && (info.title ?? "").length > 2200) return refuse("invalid_param", "The title is too long.", 400)

    if (photo && (info.title ?? "").length > MAX_PHOTO_TITLE) return refuse("invalid_param", `The photo title is at most ${MAX_PHOTO_TITLE} characters.`, 400)

    if (photo && (info.description ?? "").length > MAX_PHOTO_DESCRIPTION) return refuse("invalid_param", `The photo description is at most ${MAX_PHOTO_DESCRIPTION} characters.`, 400)

    if (!inbox) {
      if (!b.audited && b.account === "public") return refuse("unaudited_client_can_only_post_to_private_accounts", "Unaudited clients can only post to a private account.", 403)

      if (!options.includes(info.privacy_level ?? "")) return refuse("privacy_level_option_mismatch", "privacy_level is not among the creator's options.", 403)

      if (info.brand_content_toggle && info.privacy_level === "SELF_ONLY") return refuse("invalid_param", "Branded content cannot be private.", 400)

      if (posts.filter((p) => p.handle === handle && p.mode === "direct" && p.createdAt > Date.now() - DAY).length >= b.dailyCap) return refuse("spam_risk_too_many_posts", "The daily post cap is reached.", 403)
    } else if (posts.filter((p) => p.handle === handle && p.mode === "inbox" && p.createdAt > Date.now() - DAY).length >= MAX_PENDING_SHARES) {
      return refuse("spam_risk_too_many_pending_share", "Too many drafts from apps are waiting in the creator's inbox.", 403)
    }

    const id = `v_${inbox ? "inbox" : "pub"}_url~v2-1.${++counter}`

    if (source.source !== "PULL_FROM_URL") return refuse("invalid_param", "Media is sent as PULL_FROM_URL.", 400)
    const urls = photo ? source.photo_images ?? [] : source.video_url === undefined ? [] : [source.video_url]

    if (photo && (urls.length < 1 || urls.length > MAX_PHOTOS)) return refuse("invalid_param", `A photo post takes 1 to ${MAX_PHOTOS} photos.`, 400)

    if (!photo && urls.length !== 1) return refuse("invalid_param", "A video post needs a video_url.", 400)

    if (photo && (!Number.isInteger(source.photo_cover_index ?? 0) || (source.photo_cover_index ?? 0) < 0 || (source.photo_cover_index ?? 0) >= urls.length)) return refuse("invalid_param", "photo_cover_index is outside the photos.", 400)

    // TikTok checks the domain or URL prefix against the app's verified URL properties before it pulls anything.
    if (b.urlOwnership === "unverified" || !urls.every((u) => URL.canParse(u) && new URL(u).pathname.startsWith(PUBLIC_MEDIA_PATH))) {
      return refuse("url_ownership_unverified", "Please review our URL properties guideline to verify the ownership of the URL.", 403)
    }

    const fetchMedia = mediaFetcher(deps.receipt, "/tiktok/fetch")
    const pulled = await Promise.all(urls.map((u) => fetchMedia(photo ? "image" : "video", u, "")))
    const task: Task = { id, handle, postInfo: info, behavior: b, inbox, photo, pulled, completedAt: Date.now(), postId: null }
    tasks.set(id, task)
    deps.receipt({ method: req.method, path: "/tiktok/init", handle, publishId: id, postInfo: info, sourceInfo: source, postMode: body.post_mode, ...(photo ? { photoUrls: urls, isAigc: body.is_aigc === true } : { videoUrl: urls[0] }), status: 200 })

    // TikTok accepts a post that it can pull, and says nothing about it until status/fetch.
    if (pulled.every(pullable) && b.processResult === "finished") leave(task)

    if (b.publish === "timeout-after") return deps.hang(req)

    return ok({ publish_id: id })
  }

  /** TikTok pulls videos, and JPEG and WebP of at most 20 MB, from a link that answers 200. */
  const pullable = (f: Fetched) => f.status === 200 && (f.kind === "video" ? f.mime.startsWith("video/") : f.bytes <= MAX_PHOTO_BYTES && (f.mime === "image/jpeg" || f.mime === "image/webp"))

  /** What a finished task leaves on the network: a post, or a draft in the creator's inbox. */
  const leave = (task: Task) => {
    const isPublic = !task.inbox && task.postInfo.privacy_level === "PUBLIC_TO_EVERYONE"
    task.postId = isPublic ? String(++postIds) : null

    posts.push({
      id: task.id, url: `https://www.tiktok.com/@${task.handle}`, key: null, handle: task.handle, text: task.postInfo.description ?? task.postInfo.title ?? "", images: [],
      postInfo: task.postInfo, photos: task.photo ? task.pulled : [], mode: task.inbox ? "inbox" : "direct", postId: task.postId, createdAt: Date.now(),
      video: task.photo ? null : { bytes: task.pulled[0]!.bytes, sha256: task.pulled[0]!.sha256 },
    })
  }

  const status = async (req: Request, handle: string) => {
    const b = deps.behaviorOf(handle)
    const { publish_id: id } = Schema.decodeUnknownSync(StatusBody)(await req.json())
    deps.receipt({ method: req.method, path: "/tiktok/status", handle, publishId: id, status: b.readback === "down" ? 500 : 200 })

    if (b.readback === "down") return apiError("internal_error", "Something went wrong.", 500)
    const task = tasks.get(id ?? "")

    if (!task) return apiError("invalid_publish_id", "No such publish_id.", 400)

    if (task.handle !== handle) return apiError("token_not_authorized_for_specified_publish_id", "Not this user's publish_id.", 400)
    const processing = Date.now() < task.completedAt + task.behavior.processMs
    // What TikTok could not pull fails as a pull failure, whatever the handle's failReason says.
    const pulled = task.pulled.every(pullable)
    const failed = task.behavior.processResult === "error" || !pulled

    const state = processing
      ? "PROCESSING_DOWNLOAD"
      : failed ? "FAILED" : task.inbox ? "SEND_TO_USER_INBOX" : "PUBLISH_COMPLETE"

    const reason = pulled ? task.behavior.failReason : task.photo ? "photo_pull_failed" : "video_pull_failed"

    const fields = [
      `"status":"${state}"`,
      ...(state === "FAILED" ? [`"fail_reason":"${reason}"`] : []),
      // Written as a raw JSON number past 2^53, as TikTok does.
      `"publicaly_available_post_id":[${state === "PUBLISH_COMPLETE" && task.postId ? task.postId : ""}]`,
    ]

    return new Response(`{"data":{${fields.join(",")}},"error":{"code":"ok","message":"","log_id":"fake"}}`, { headers: { "content-type": "application/json" } })
  }

  /** The refusal every read endpoint shares: a missing or taken-back scope, or TikTok being down. */
  const readRefusal = (caller: { scopes: string }, b: TikTokBehavior, scope: "video.list" | "user.info.stats") =>
    b.readback === "down" ? apiError("internal_error", "Something went wrong.", 500) : b.readsRefused ? lacks("", scope) : lacks(caller.scopes, scope)

  const VideoQuery = Schema.Struct({ filters: Schema.Struct({ video_ids: Schema.Array(Schema.String) }) })

  const videoQuery = async (req: Request, caller: { handle: string; scopes: string }, b: TikTokBehavior) => {
    const { handle } = caller
    const { video_ids: ids } = Schema.decodeUnknownSync(VideoQuery)(await req.json()).filters
    const refused = readRefusal(caller, b, "video.list")
    const receipt = (status: number) => deps.receipt({ method: req.method, path: "/tiktok/video/query", handle, postIds: ids, status })

    await deps.holdRead(b.readsHold)

    if (refused) return (receipt(refused.status), refused)

    if (ids.length < 1 || ids.length > 20) return (receipt(400), apiError("invalid_params", "video_ids takes 1 to 20 ids.", 400))
    const found = posts.filter((p) => p.handle === handle && p.postId !== null && ids.includes(p.postId) && !deps.vanished(p.postId))
    receipt(200)

    // Written as text so each id stays a string and each count a number.
    const videos = found.map((p) => {
      const n = deps.countsOf(p.postId!)

      return `{"id":"${p.postId}","view_count":${n.views ?? 0},"like_count":${n.likes ?? 0},"comment_count":${n.replies ?? 0},"share_count":${n.reposts ?? 0}}`
    })

    return new Response(`{"data":{"videos":[${videos.join(",")}]},"error":{"code":"ok","message":"","log_id":"fake"}}`, { headers: { "content-type": "application/json" } })
  }

  const userInfo = (url: URL, caller: { handle: string; scopes: string }, b: TikTokBehavior) => {
    const fields = (url.searchParams.get("fields") ?? "").split(",")
    const refused = fields.includes("follower_count") ? readRefusal(caller, b, "user.info.stats") : null

    deps.receipt({ method: "GET", path: "/tiktok/user/info", handle: caller.handle, fields, status: refused?.status ?? 200 })

    return refused ?? ok({ user: { open_id: externalIdOf(caller.handle), ...(fields.includes("follower_count") && { follower_count: deps.followersOf(caller.handle) }) } })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const route = `${req.method} ${url.pathname.slice("/tiktok".length)}`

    if (route === "GET /v2/auth/authorize/") {
      const q = url.searchParams
      const scopes = (q.get("scope") ?? "").split(",")

      if (q.get("client_key") !== CLIENT_KEY || q.get("response_type") !== "code" || !scopes.includes("user.info.basic") || !scopes.includes("video.publish")) {
        return new Response("Unknown client_key, or missing response_type=code or scopes", { status: 400 })
      }

      return pages.authorize(url)
    }

    if (route === "GET /v2/auth/decide") return pages.decide(url)

    if (route === "POST /v2/oauth/token/") return token(req, url)

    // PostJr sends TikTok no file. A PUT is recorded, so a spec can show there was none.
    if (req.method === "PUT") deps.receipt({ method: req.method, path: "/tiktok/put", status: 404 })

    const caller = who(req)

    if (caller instanceof Response) return caller
    const b = deps.behaviorOf(caller.handle)

    if (route === "POST /v2/post/publish/creator_info/query/") return lacks(caller.scopes, "video.publish") ?? creator(caller.handle, b)

    if (route === "POST /v2/post/publish/video/init/") return init(req, caller, b, "video", false)

    if (route === "POST /v2/post/publish/inbox/video/init/") return init(req, caller, b, "video", true)

    if (route === "POST /v2/post/publish/content/init/") return init(req, caller, b, "photo", false)

    if (route === "POST /v2/post/publish/status/fetch/") return status(req, caller.handle)

    if (route === "POST /v2/video/query/") return videoQuery(req, caller, b)

    if (route === "GET /v2/user/info/") return userInfo(url, caller, b)

    return apiError("invalid_params", `Unknown TikTok route ${route}`, 404)
  }

  return {
    handle,
    posts: () => posts,
    setExternalId: (handle: string, externalId: string) => {
      externalIds.set(handle, externalId)

      // A developer-app switch invalidates the grant issued by the previous app.
      for (const [token, saved] of access) {
        if (saved.handle === handle) access.delete(token)
      }
    },
    /** The newest refresh token of a handle, so a test can use it up as a lost answer would. */
    refreshTokenOf: (handle: string) => [...refreshTokens].findLast(([, t]) => t.handle === handle && !t.used)?.[0] ?? null,
    reset: () => {
      posts = []
      tasks.clear()
      pages.clear()
      access.clear()
      refreshTokens.clear()
      externalIds.clear()
    },
  }
}
