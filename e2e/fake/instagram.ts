/**
 * The fake network's copy of the Instagram API with Unified Login, under
 * /instagram (the login dialog and the Graph API share the prefix; the Graph
 * calls live under /v27.0).
 * PostJr's real Instagram adapter talks to it in e2e runs.
 *
 * - GET dialog/oauth needs the app id and the login configuration's id, and
 *   refuses `scope`: the configuration holds the permissions.
 * - GET oauth/access_token trades the code for a system-user token with no
 *   expiry; there is no refresh.
 * - /me is the system user `su-<handle>`, which Meta's callbacks sign. The
 *   Instagram accounts it was given are listed by /me/assigned_instagram_accounts
 *   (`igAccounts` of them, the first is `ig-<handle>`), and Graph calls name
 *   the account in the path.
 * - Containers check what Instagram checks (JPEG only, caption length, no
 *   caption on carousel items, REELS for video, no alt text on Reels) and
 *   fetch their media when created.
 * - media_publish refuses a container that is not FINISHED with 2207027,
 *   and follows the handle's `publish` mode with Instagram's own codes.
 * - There is no delete: Meta offers it to Facebook Login only.
 */
import { consent, type Counts, type Fetched, graphError, mediaFetcher, type MetaPost, type ReceiptEntry, tokenStore } from "./meta.ts"

export interface InstagramBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  readonly readback: "ok" | "down"
  readonly processMs: number
  readonly processResult: "finished" | "error"
  readonly tokenTtlS: number
  readonly quotaTotal: number
  readonly igAccounts: number
  readonly commentsRefused: boolean
}

interface Container {
  readonly id: string
  readonly handle: string
  readonly type: "IMAGE" | "CAROUSEL" | "REELS"
  readonly carouselItem: boolean
  readonly caption: string
  readonly media: ReadonlyArray<Fetched>
  readonly children: ReadonlyArray<string>
  readonly readyAt: number
  readonly result: "finished" | "error"
  postId: string | null
}

interface Deps {
  readonly behaviorOf: (handle: string) => InstagramBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
  readonly countsOf: (id: string) => Counts
}

const APP_ID = "fake-instagram-app"
const APP_SECRET = "fake-instagram-secret"
const CONFIG_ID = "fake-instagram-config"

/** The Instagram professional account's id, as it appears in Graph paths. */
const igOf = (handle: string) => `ig-${handle}`

const DAY = 24 * 60 * 60 * 1000

export const instagramFake = (deps: Deps) => {
  let posts: Array<MetaPost> = []
  /** Comments on posts, as /__posts lists them (replyTo is the post). They are not posts: the quota and the read-back never count them. */
  let comments: Array<MetaPost> = []
  const containers = new Map<string, Container>()

  const pages = consent({
    label: "Instagram", decide: `http://127.0.0.1:${deps.port}/instagram/dialog/decide`, fragment: "#_=_",
    denied: { error_code: "200", error_description: "Permissions error", error_reason: "user_denied" },
  })

  const tokens = tokenStore(deps.behaviorOf)
  const fetchMedia = mediaFetcher(deps.receipt, "/instagram/fetch")
  let counter = 0

  const statusOf = (c: Container) => {
    if (c.postId) return "PUBLISHED"

    if (Date.now() < c.readyAt) return "IN_PROGRESS"

    return c.result === "error" || c.media.some((m) => m.status !== 200) ? "ERROR" : "FINISHED"
  }

  const permalinkOf = (id: string) => `http://127.0.0.1:${deps.port}/instagram/p/${id}/`

  const createContainer = async (owner: string, params: URLSearchParams, b: InstagramBehavior) => {
    const type = params.get("media_type")
    const caption = params.get("caption") ?? ""
    const carouselItem = params.get("is_carousel_item") === "true"

    if (caption.length > 2200) return graphError(36004, "The caption is too long.", 400, 2207010)

    if (carouselItem && params.has("caption")) return graphError(100, "Carousel items take no caption.")

    // A feed image has no media_type; feed video is posted as REELS, and VIDEO only names a carousel item.
    if (!(type === null || type === "CAROUSEL" || type === "REELS" || (type === "VIDEO" && carouselItem))) {
      return graphError(100, `The media type ${type} is not supported.`, 400, 2207023)
    }

    if (type === "REELS" && params.has("alt_text")) return graphError(100, "alt_text is not supported for Reels.")
    const children = (params.get("children") ?? "").split(",").filter(Boolean)

    if (type === "CAROUSEL" && (children.length < 2 || children.length > 20 || children.some((id) => !containers.get(id)?.carouselItem))) {
      return graphError(100, "A carousel needs 2 to 20 carousel items.", 400, 2207028)
    }

    // Meta makes a carousel only from items it has finished; a video takes time, an image does not.
    if (type === "CAROUSEL" && children.some((id) => containers.get(id)!.media.some((m) => m.kind === "video") && statusOf(containers.get(id)!) !== "FINISHED")) {
      return graphError(9007, "Media ID is not available", 400, 2207027)
    }

    const media: Array<Fetched> = []
    const imageUrl = params.get("image_url")
    const videoUrl = params.get("video_url")

    if (type !== "CAROUSEL" && !(imageUrl ?? videoUrl)) return graphError(100, "image_url or video_url is required.")

    if (imageUrl) {
      const image = await fetchMedia("image", imageUrl, params.get("alt_text") ?? "")

      if (image.mime !== "image/jpeg") return graphError(36001, "Only JPEG images are supported.", 400, 2207005)
      media.push(image)
    }

    if (videoUrl) media.push(await fetchMedia("video", videoUrl, ""))
    const id = `igc-${++counter}`
    const kind = type === "CAROUSEL" || type === "REELS" ? type : "IMAGE"
    containers.set(id, { id, handle: owner, type: kind, carouselItem, caption, media, children, readyAt: Date.now() + b.processMs, result: b.processResult, postId: null })
    deps.receipt({
      method: "POST", path: `/instagram/v27.0/${igOf(owner)}/media`, handle: owner, mediaType: type, carouselItem, caption: params.has("caption"),
      altText: params.get("alt_text"), shareToFeed: params.get("share_to_feed"), status: 200,
    })

    return Response.json({ id })
  }

  const publish = (req: Request, owner: string, params: URLSearchParams, b: InstagramBehavior) => {
    const c = containers.get(params.get("creation_id") ?? "")

    if (!c || c.handle !== owner || c.carouselItem) return graphError(100, "Unknown container.")
    const status = statusOf(c)
    deps.receipt({ method: "POST", path: `/instagram/v27.0/${igOf(owner)}/media_publish`, handle: owner, mode: b.publish, container: status, status: status === "FINISHED" ? 200 : 400 })

    if (status !== "FINISHED") return graphError(9007, "The media is not ready for publishing, please wait for a moment.", 400, 2207027)

    if (b.publish === "timeout-before") return deps.hang(req)

    if (b.publish === "rate-limit") return graphError(9, "The maximum number of posts that is allowed to be published by Content Publishing API has been reached.", 400, 2207042)

    if (b.publish === "reject") return graphError(4, "We restrict certain activity to protect our community.", 400, 2207051)

    if (b.publish === "error") return graphError(-1, "An unexpected error has occurred. Please retry your request later.", 400, 2207001)
    const id = `igm-${++counter}`
    c.postId = id
    const media = [...c.media, ...c.children.flatMap((child) => containers.get(child)?.media ?? [])]
    posts.push({
      id, url: permalinkOf(id), key: null, handle: owner, text: c.caption, media, createdAt: Date.now(), replyTo: null,
      images: media.flatMap((m) => (m.kind === "image" ? [{ alt: m.alt, mime: m.mime, width: 0, height: 0, bytes: m.bytes }] : [])),
    })

    if (b.publish === "timeout-after") return deps.hang(req)

    return Response.json({ id })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const path = url.pathname.slice("/instagram".length)
    const route = `${req.method} ${path}`
    const params = req.method === "POST" ? new URLSearchParams(await req.text()) : url.searchParams
    const token = params.get("access_token")

    if (route === "GET /dialog/oauth") {
      const q = url.searchParams

      if (q.get("client_id") !== APP_ID || q.get("config_id") !== CONFIG_ID) return new Response("Unknown app or login configuration", { status: 400 })

      if (q.has("scope") || q.get("response_type") !== "code") return new Response("Unified Login takes config_id and response_type=code, not scope", { status: 400 })

      return pages.authorize(url)
    }

    if (route === "GET /dialog/decide") return pages.decide(url)

    if (route === "GET /v27.0/oauth/access_token") {
      if (params.get("client_id") !== APP_ID || params.get("client_secret") !== APP_SECRET) return graphError(101, "Error validating application.")
      const owner = pages.take(params.get("code"))?.handle

      if (!owner || !params.get("redirect_uri")?.endsWith("/v1/channels/oauth/instagram/callback")) return graphError(100, "Invalid code or redirect URI.")

      // A system-user token, which the configuration lets live without an expiry.
      // SAFETY: tokenStore.issue answers { access_token, token_type, expires_in }.
      const { access_token } = (await tokens.issue(owner).json()) as { access_token: string }

      return Response.json({ access_token, token_type: "bearer" })
    }

    const owner = tokens.who(token)

    if (owner instanceof Response) return owner
    const b = deps.behaviorOf(owner)
    const ig = igOf(owner)

    // The system user of the portfolio, not the Instagram account: Meta's callbacks sign this id.
    if (route === "GET /v27.0/me") return Response.json({ id: `su-${owner}` })

    if (route === "GET /v27.0/me/assigned_instagram_accounts") {
      const shared = Array.from({ length: b.igAccounts }, (_, i) => ({ id: i === 0 ? ig : `${ig}-${i + 1}`, username: i === 0 ? owner : `${owner}-${i + 1}`, name: `Fake ${owner}` }))

      return Response.json({ data: shared })
    }

    if (route === `GET /v27.0/${ig}`) return Response.json({ id: ig, username: owner, name: `Fake ${owner}` })

    if (route === `GET /v27.0/${ig}/content_publishing_limit`) {
      const used = posts.filter((p) => p.handle === owner && p.createdAt > Date.now() - DAY).length

      return Response.json({ data: [{ quota_usage: used, config: { quota_total: b.quotaTotal, quota_duration: 86400 } }] })
    }

    if (route === `POST /v27.0/${ig}/media`) return createContainer(owner, params, b)

    if (route === `POST /v27.0/${ig}/media_publish`) return publish(req, owner, params, b)

    if (route === `GET /v27.0/${ig}/media`) {
      if (b.readback === "down") return graphError(2, "Service temporarily unavailable", 500)
      const since = Number(params.get("since") ?? 0) * 1000

      return Response.json({ data: posts.filter((p) => p.handle === owner && p.createdAt >= since).map((p) => ({ id: p.id, caption: p.text, permalink: p.url, timestamp: new Date(p.createdAt).toISOString() })) })
    }

    const commented = path.match(/^\/v27\.0\/([^/]+)\/comments$/)?.[1]
    const target = posts.find((p) => p.id === commented && p.handle === owner)

    if (commented && !target) return graphError(100, "Object does not exist.", 400, 33)

    if (commented && req.method === "POST") {
      if (b.commentsRefused) {
        deps.receipt({ method: "POST", path: `/instagram/v27.0/${commented}/comments`, handle: owner, status: 400 })

        return graphError(10, "Application does not have permission for this action", 400)
      }

      const message = params.get("message") ?? ""
      const id = `igcm-${++counter}`
      comments.push({ id, url: target!.url, key: null, handle: owner, text: message, media: [], images: [], createdAt: Date.now(), replyTo: target!.id })
      deps.receipt({ method: "POST", path: `/instagram/v27.0/${commented}/comments`, handle: owner, postId: id, status: 200, body: { text: message, replyTo: commented } })

      return Response.json({ id })
    }

    if (commented) return Response.json({ data: comments.filter((m) => m.replyTo === commented).map((m) => ({ id: m.id, text: m.text })) })

    const object = path.match(/^\/v27\.0\/([^/]+)$/)?.[1]

    if (object && req.method === "GET") {
      const c = containers.get(object)

      if (c?.handle === owner) {
        const status = statusOf(c)

        // Meta's status text can quote the media link; PostJr must not store it.
        return Response.json({ id: c.id, status_code: status, status: status === "ERROR" ? `Error: 2207026 The video format is not supported (fake). See ${permalinkOf("help")}` : undefined })
      }

      const post = posts.find((p) => p.id === object && p.handle === owner)

      if (post) return Response.json({ id: post.id, permalink: post.url, like_count: deps.countsOf(post.id).likes, comments_count: deps.countsOf(post.id).replies })

      return graphError(100, "Object does not exist.", 400, 33)
    }

    return graphError(100, `Unknown Instagram route ${route}`)
  }

  return {
    handle,
    posts: () => [...posts, ...comments],
    reset: () => {
      posts = []
      comments = []
      containers.clear()
      pages.clear()
      tokens.clear()
    },
  }
}
