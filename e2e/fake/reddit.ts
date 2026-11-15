/**
 * The fake network's copy of Reddit's OAuth 2 flow and the Data API calls PostJr's Reddit adapter makes, under /reddit.
 * PostJr's real adapter talks to it in e2e runs.
 *
 * - GET /reddit/api/v1/authorize needs client_id, response_type=code, duration=permanent, a state and every scope PostJr
 *   asks for. POST /reddit/api/v1/access_token takes HTTP Basic client credentials and a one-use code (or a refresh
 *   token). It answers an access token (lasting `tokenTtlS`) and a refresh token; a refresh answers no refresh token, as
 *   Reddit does, and a revoked grant (POST /__reddit/revoke) is answered 200 with `error: invalid_grant`, as Reddit does.
 * - Every other call needs `Authorization: bearer` and Reddit's User-Agent format `<platform>:<app ID>:<version> (by /u/<name>)`;
 *   without it the answer is 429, as Reddit's is.
 * - The account is the handle. Its subscribed subreddits are postjr_test, flair_needed (a flair is required: News or Ask),
 *   no_text (refuses text posts) and no_images (refuses image posts). Any other name that is not `missing_sub` is a plain
 *   subreddit (typed by the person); `missing_sub` does not exist (404) and `private_club` answers 403.
 * - POST /api/submit answers HTTP 200 with reasons in `json.errors`, as Reddit does. `publish` modes: rate-limit answers
 *   RATELIMIT ("try again in 2 minutes"), reject answers SUBREDDIT_NOTALLOWED, error is 503 with nothing created,
 *   timeout-before hangs with nothing created, timeout-after creates the post and hangs (a lost answer); with `lateMs` the
 *   post is created that long after the request. A text post answers its id; an image post answers only a websocket
 *   address, and its post is in the listing once `lagMs` has passed.
 * - POST /api/media/asset.json leases an S3 address; POST /reddit/s3/<id> (multipart, no bearer token) stores the file and
 *   answers the XML with its Location.
 * - POST /api/comment, POST /api/del (always 200 for what is already gone), GET /user/<name>/submitted and /comments
 *   (newest first; `readback` "down" answers 503, `lagMs` keeps new things out of the listing).
 */
import { createHash } from "node:crypto"
import { consent, type ReceiptEntry } from "./meta.ts"

export interface RedditBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  /** timeout-after: how long after the request the post is created (0: at once). */
  readonly lateMs: number
  readonly readback: "ok" | "down"
  readonly tokenTtlS: number
  readonly scopes: string | null
  /** How long a new post or comment stays out of the person's listing. */
  readonly lagMs: number
  readonly health: "ok" | "unavailable"
}

interface Deps {
  readonly behaviorOf: (handle: string) => RedditBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
}

const CLIENT_ID = "fake-reddit-client"
const CLIENT_SECRET = "fake-reddit-secret"
const SCOPES = ["identity", "submit", "read", "edit", "flair", "mysubreddits", "history"]
const CODE_TTL_MS = 30_000
const TITLE_MAX = 300
const BODY_MAX = 40_000
const AGENT = /^[\w-]+:[\w.-]+:v?[\w.]+ \(by \/u\/[\w-]+\)$/
const SUBSCRIBED = ["postjr_test", "flair_needed", "no_text", "no_images"]
const REQUIREMENT_STATUS = new Map([["missing_sub", 404], ["private_club", 403]])
const FLAIRS = [{ id: "flair-news", text: "News" }, { id: "flair-ask", text: "Ask" }]

/** A post or a comment as GET /__posts lists it. */
export interface RedditFakePost {
  readonly id: string
  /** The fullname, t3_ for a post and t1_ for a comment. */
  readonly name: string
  readonly url: string
  readonly key: null
  readonly handle: string
  readonly kind: "post" | "comment"
  readonly subreddit: string
  readonly title: string
  /** The body of a post, or the text of a comment. */
  readonly body: string
  /** Title and body as the person wrote them. */
  readonly text: string
  readonly flairId: string | null
  readonly nsfw: boolean
  readonly spoiler: boolean
  readonly images: ReadonlyArray<{ alt: string; mime: string; width: number; height: number; bytes: number }>
  readonly sha256: string | null
  /** The post a comment answers (its fullname). */
  readonly replyTo: string | null
  readonly createdAt: number
}

interface Upload {
  readonly handle: string
  readonly mime: string
  bytes: number
  sha256: string | null
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const failed = (status: number, error: string, message: string) => Response.json({ message, error }, { status })
const refused = (code: string, message: string, field: string) => Response.json({ json: { errors: [[code, message, field]] } })
const slug = (title: string) => title.toLowerCase().replace(/\W+/g, "_").replace(/^_|_$/g, "").slice(0, 40)

export const redditFake = (deps: Deps) => {
  let things: Array<RedditFakePost> = []
  const uploads = new Map<string, Upload>()
  const pages = consent({ label: "Reddit", decide: `http://127.0.0.1:${deps.port}/reddit/api/v1/decide`, fragment: "" })
  const access = new Map<string, { handle: string; expiresAt: number }>()
  const refresh = new Map<string, string>()
  const revoked = new Set<string>()
  const base = `http://127.0.0.1:${deps.port}/reddit`
  let counter = 0
  let ids = 0

  const issueAccess = (handle: string) => {
    const accessToken = `rat-${handle}-${++counter}`
    const ttl = deps.behaviorOf(handle).tokenTtlS
    access.set(accessToken, { handle, expiresAt: Date.now() + ttl * 1000 })

    return { accessToken, ttl }
  }

  const token = async (req: Request, url: URL) => {
    const params = new URLSearchParams(await req.text())
    const grant = params.get("grant_type")
    const record = (handle: string | null, status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: url.pathname, handle, grant, status, userAgent: req.headers.get("user-agent"), ...extra })

    if (req.headers.get("authorization") !== `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`) {
      record(null, 401)

      return failed(401, "invalid_client", "Unauthorized")
    }

    if (grant === "refresh_token") {
      const handle = refresh.get(params.get("refresh_token") ?? "")

      if (!handle || revoked.has(handle) || deps.behaviorOf(handle).publish === "unauthorized") {
        record(handle ?? null, 200, { error: "invalid_grant", refreshToken: params.get("refresh_token") })

        // Reddit answers a refused refresh token with an error in a 200 as often as with a 4xx.
        return Response.json({ error: "invalid_grant" })
      }

      const { accessToken, ttl } = issueAccess(handle)
      record(handle, 200, { refreshToken: params.get("refresh_token") })

      return Response.json({ access_token: accessToken, token_type: "bearer", expires_in: ttl, scope: deps.behaviorOf(handle).scopes ?? SCOPES.join(" ") })
    }

    if (grant !== "authorization_code") return failed(400, "unsupported_grant_type", "Only authorization_code and refresh_token are offered.")
    const issued = pages.take(params.get("code"))

    if (!issued || issued.issuedAt + CODE_TTL_MS < Date.now()) {
      record(issued?.handle ?? null, 400, { error: "invalid_grant" })

      return failed(400, "invalid_grant", "Bad Request")
    }

    if (params.get("redirect_uri") !== issued.request.get("redirect_uri")) {
      record(issued.handle, 400, { error: "redirect_uri_mismatch" })

      return failed(400, "redirect_uri_mismatch", "Bad Request")
    }

    const scope = deps.behaviorOf(issued.handle).scopes ?? issued.request.get("scope") ?? ""
    const { accessToken, ttl } = issueAccess(issued.handle)
    const refreshToken = `rrt-${issued.handle}`
    refresh.set(refreshToken, issued.handle)
    revoked.delete(issued.handle)
    record(issued.handle, 200)

    return Response.json({ access_token: accessToken, token_type: "bearer", expires_in: ttl, refresh_token: refreshToken, scope })
  }

  const listing = (children: ReadonlyArray<unknown>) => Response.json({ kind: "Listing", data: { children } })

  const create = (post: Omit<RedditFakePost, "id" | "name" | "url" | "key" | "text" | "createdAt">) => {
    const id = `${post.kind === "post" ? "p" : "c"}${(++ids).toString(36).padStart(5, "0")}`
    const permalink = `/r/${post.subreddit}/comments/${id}/${slug(post.title) || "comment"}/`
    const text = post.kind === "post" && post.body ? `${post.title}\n${post.body}` : post.kind === "post" ? post.title : post.body
    const made: RedditFakePost = { ...post, id, name: `${post.kind === "post" ? "t3" : "t1"}_${id}`, url: `${base}${permalink}`, key: null, text, createdAt: Date.now() }
    things.push(made)

    return made
  }

  const permalinkOf = (thing: RedditFakePost) => thing.url.slice(base.length)

  const thingData = (thing: RedditFakePost) => ({
    name: thing.name,
    subreddit: thing.subreddit,
    created_utc: thing.createdAt / 1000,
    permalink: permalinkOf(thing),
    ...(thing.kind === "post" ? { title: thing.title } : { link_id: thing.replyTo, body: thing.body }),
  })

  const submit = async (req: Request, handle: string, log: (status: number, extra?: ReceiptEntry) => void) => {
    const b = deps.behaviorOf(handle)
    const p = new URLSearchParams(await req.text())
    const sr = p.get("sr") ?? ""
    const title = p.get("title") ?? ""
    const kind = p.get("kind") ?? ""
    const body = p.get("text") ?? ""
    const fact = { subreddit: sr, title, kindSent: kind, flairId: p.get("flair_id"), nsfw: p.get("nsfw") === "true", spoiler: p.get("spoiler") === "true", apiType: p.get("api_type") }
    const stop = (code: string, message: string, field: string) => (log(200, { ...fact, error: code }), refused(code, message, field))

    if (b.publish === "rate-limit") {
      log(200, { ...fact, error: "RATELIMIT" })

      return refused("RATELIMIT", "you are doing that too much. try again in 2 minutes.", "ratelimit")
    }

    if (b.publish === "reject") return stop("SUBREDDIT_NOTALLOWED", "you aren't allowed to post there.", "sr")

    if (b.publish === "error") {
      log(503, fact)

      return new Response("Service Unavailable", { status: 503 })
    }

    if (b.publish === "timeout-before") {
      log(0, fact)

      return deps.hang(req)
    }

    if (p.get("api_type") !== "json") return failed(400, "bad_request", "api_type=json is required.")

    if (title === "" || title.length > TITLE_MAX) return stop("TITLE_TOO_LONG", "this is too long (max: 300)", "title")

    if (body.length > BODY_MAX) return stop("TOO_LONG", "this is too long (max: 40000)", "text")

    if (sr === "missing_sub") return stop("SUBREDDIT_NOEXIST", "that subreddit doesn't exist", "sr")

    if (sr === "no_text" && kind === "self") return stop("NO_SELFS", "that subreddit doesn't allow text posts", "sr")

    if (sr === "no_images" && kind === "image") return stop("NO_IMAGES", "that subreddit doesn't allow image posts", "sr")
    const flairId = p.get("flair_id")

    if (sr === "flair_needed" && !flairId) return stop("FLAIR_REQUIRED", "a flair is required", "flair")

    if (flairId && (sr !== "flair_needed" || !FLAIRS.some((f) => f.id === flairId))) return stop("BAD_FLAIR", "that flair does not exist here", "flair_id")
    let image: Upload | undefined

    if (kind === "image") {
      const lease = uploads.get((p.get("url") ?? "").replace(`${base}/s3/media/`, ""))
      image = lease?.handle === handle ? lease : undefined

      if (!image || image.sha256 === null) return stop("BAD_URL", "that image was not uploaded", "url")
    } else if (kind !== "self") return stop("BAD_KIND", "only self and image posts are made here", "kind")

    const make = () =>
      create({
        handle, kind: "post", subreddit: sr, title, body: kind === "self" ? body : "", flairId, nsfw: fact.nsfw, spoiler: fact.spoiler,
        images: image ? [{ alt: "", mime: image.mime, width: 0, height: 0, bytes: image.bytes }] : [], sha256: image?.sha256 ?? null, replyTo: null,
      })

    const answer = (post: RedditFakePost) =>
      Response.json({ json: { errors: [], data: kind === "image" ? { websocket_url: `wss://ws.fake.reddit/${post.id}` } : { id: post.id, name: post.name, url: post.url } } })

    if (b.publish === "timeout-after" && b.lateMs > 0) {
      // A late commit has to happen after this request is abandoned, so it needs a timer; it fires once and holds nothing.
      setTimeout(() => log(200, { ...fact, postId: make().name }), b.lateMs)

      return deps.hang(req)
    }

    const post = make()
    log(200, { ...fact, postId: post.name, sha256: post.sha256 })

    if (b.publish === "timeout-after") return deps.hang(req)

    return answer(post)
  }

  const comment = async (req: Request, handle: string, log: (status: number, extra?: ReceiptEntry) => void) => {
    const b = deps.behaviorOf(handle)
    const p = new URLSearchParams(await req.text())
    const target = things.find((t) => t.name === p.get("thing_id") && t.handle === handle)
    const text = p.get("text") ?? ""
    const fact = { thingId: p.get("thing_id"), text }

    if (b.publish === "rate-limit") {
      log(200, { ...fact, error: "RATELIMIT" })

      return refused("RATELIMIT", "you are doing that too much. try again in 2 minutes.", "ratelimit")
    }

    if (b.publish === "error") {
      log(503, fact)

      return new Response("Service Unavailable", { status: 503 })
    }

    if (b.publish === "timeout-before") {
      log(0, fact)

      return deps.hang(req)
    }

    if (!target) {
      log(200, { ...fact, error: "DELETED_LINK" })

      return refused("DELETED_LINK", "the link you are commenting on has been deleted", "parent")
    }

    const made = () => create({ handle, kind: "comment", subreddit: target.subreddit, title: target.title, body: text, flairId: null, nsfw: false, spoiler: false, images: [], sha256: null, replyTo: target.name })

    const answer = (c: RedditFakePost) => Response.json({ json: { errors: [], data: { things: [{ kind: "t1", data: { name: c.name, id: c.id, permalink: permalinkOf(c) } }] } } })

    if (b.publish === "timeout-after" && b.lateMs > 0) {
      setTimeout(() => log(200, { ...fact, commentId: made().name }), b.lateMs)

      return deps.hang(req)
    }

    const c = made()
    log(200, { ...fact, commentId: c.name })

    if (b.publish === "timeout-after") return deps.hang(req)

    return answer(c)
  }

  const storeUpload = async (req: Request, url: URL) => {
    const id = url.pathname.slice("/reddit/s3/".length)
    const lease = uploads.get(id)
    const log = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: "/reddit/s3", handle: lease?.handle ?? null, status, ...extra })

    if (!lease) {
      log(403)

      return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403, headers: { "content-type": "application/xml" } })
    }

    const data = await req.formData()
    const file = data.get("file")

    if (!(file instanceof Blob) || data.get("key") !== `key-${id}`) {
      log(400, { detail: "The lease's fields and a file are required." })

      return new Response("<Error><Code>InvalidArgument</Code></Error>", { status: 400, headers: { "content-type": "application/xml" } })
    }

    const bytes = new Uint8Array(await file.arrayBuffer())
    lease.bytes = bytes.length
    lease.sha256 = sha256(bytes)
    log(201, { bytes: bytes.length, sha256: lease.sha256 })

    return new Response(`<PostResponse><Location>${encodeURIComponent(`${base}/s3/media/${id}`)}</Location><Key>key-${id}</Key></PostResponse>`, { status: 201, headers: { "content-type": "application/xml" } })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const route = `${req.method} ${url.pathname.slice("/reddit".length)}`

    if (route === "GET /api/v1/authorize") {
      const q = url.searchParams

      if (q.get("client_id") !== CLIENT_ID || q.get("response_type") !== "code" || q.get("duration") !== "permanent" || !q.get("state") || !q.get("redirect_uri") || !SCOPES.every((s) => (q.get("scope") ?? "").split(" ").includes(s))) {
        return new Response("invalid_request (client_id, response_type=code, a state, duration=permanent and every scope PostJr needs are required)", { status: 400 })
      }

      return pages.authorize(url)
    }

    if (route === "GET /api/v1/decide") return pages.decide(url)

    if (route === "POST /api/v1/access_token") return token(req, url)

    // S3 takes the lease's own fields, not a bearer token or a User-Agent.
    if (req.method === "POST" && url.pathname.startsWith("/reddit/s3/")) return storeUpload(req, url)

    const saved = access.get(req.headers.get("authorization")?.replace(/^bearer /i, "") ?? "")
    const userAgent = req.headers.get("user-agent") ?? ""

    if (!saved || saved.expiresAt < Date.now() || revoked.has(saved.handle) || deps.behaviorOf(saved.handle).publish === "unauthorized") {
      deps.receipt({ method: req.method, path: url.pathname, handle: saved?.handle ?? null, status: 401, userAgent })

      return failed(401, "invalid_token", "Unauthorized")
    }

    const caller = saved.handle
    const b = deps.behaviorOf(caller)
    const log = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: url.pathname, handle: caller, mode: b.publish, status, userAgent, ...extra })

    // Reddit answers a call without its User-Agent format with 429.
    if (!AGENT.test(userAgent)) {
      log(429, { detail: "User-Agent is not in Reddit's format." })

      return failed(429, "Too Many Requests", "Too Many Requests")
    }

    if (route === "GET /api/v1/me") {
      if (b.health === "unavailable") {
        log(503)

        return new Response("Service Unavailable", { status: 503 })
      }

      log(200)

      return Response.json({ name: caller, id: sha256(new TextEncoder().encode(`reddit-${caller}`)).slice(0, 8), icon_img: "" })
    }

    if (route === "GET /subreddits/mine/subscriber") {
      log(200)

      return listing(SUBSCRIBED.map((display_name) => ({ kind: "t5", data: { display_name } })))
    }

    const requirements = /^GET \/api\/v1\/([\w-]+)\/post_requirements$/.exec(route)

    if (requirements) {
      const sr = requirements[1]!
      const status = REQUIREMENT_STATUS.get(sr) ?? 200
      log(status, { subreddit: sr })

      return status === 200 ? Response.json({ is_flair_required: sr === "flair_needed", title_text_max_length: TITLE_MAX }) : failed(status, status === 404 ? "NOT_FOUND" : "forbidden", status === 404 ? "Not Found" : "Forbidden")
    }

    const flairs = /^GET \/r\/([\w-]+)\/api\/link_flair_v2$/.exec(route)

    if (flairs) {
      log(200, { subreddit: flairs[1] })

      return Response.json(flairs[1] === "flair_needed" ? FLAIRS : [])
    }

    if (route === "POST /api/media/asset.json") {
      const p = new URLSearchParams(await req.text())
      const id = `m${++ids}`
      uploads.set(id, { handle: caller, mime: p.get("mimetype") ?? "", bytes: 0, sha256: null })
      log(200, { mime: p.get("mimetype"), filepath: p.get("filepath") })

      return Response.json({ args: { action: `${base}/s3/${id}`, fields: [{ name: "key", value: `key-${id}` }, { name: "Content-Type", value: p.get("mimetype") ?? "" }] }, asset: { asset_id: id } })
    }

    if (route === "POST /api/submit") return submit(req, caller, log)

    if (route === "POST /api/comment") return comment(req, caller, log)

    if (route === "POST /api/del") {
      const id = new URLSearchParams(await req.text()).get("id") ?? ""
      const index = things.findIndex((t) => t.name === id && t.handle === caller)

      if (b.publish === "reject") {
        log(403, { thingId: id })

        return failed(403, "forbidden", "Forbidden")
      }

      if (index !== -1) things = things.filter((_, i) => i !== index && things[i]!.replyTo !== id)
      log(200, { thingId: id, found: index !== -1 })

      return Response.json({})
    }

    const mine = /^GET \/user\/([\w-]+)\/(submitted|comments)$/.exec(route)

    if (mine) {
      const kind = mine[2] === "submitted" ? "post" : "comment"
      const visible = things.filter((t) => t.handle === caller && t.kind === kind && t.createdAt + b.lagMs <= Date.now()).toReversed()
      log(b.readback === "down" ? 503 : 200, { items: visible.length, listing: mine[2] })

      if (b.readback === "down") return new Response("Service Unavailable", { status: 503 })

      if (mine[1] !== caller) return failed(403, "forbidden", "Forbidden")

      return listing(visible.map((t) => ({ kind: t.kind === "post" ? "t3" : "t1", data: thingData(t) })))
    }

    log(404, { detail: route })

    return failed(404, "not_found", `Unknown Reddit route ${route}`)
  }

  return {
    handle,
    posts: () => things,
    /** Reddit ends every token of a revoked grant: the next use of the access or refresh token is refused. */
    revoke: (name: string) => revoked.add(name),
    reset: () => {
      things = []
      uploads.clear()
      pages.clear()
      access.clear()
      refresh.clear()
      revoked.clear()
    },
  }
}
