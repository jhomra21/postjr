/**
 * The fake network's copy of the Instagram API with Facebook Login, under
 * /instagram/v27.0 (the consent dialog and the Graph API share the prefix).
 * PostJr's real Instagram adapter talks to it in e2e runs.
 *
 * - GET dialog/oauth needs the app id and the login configuration's id, and
 *   refuses `scope`, which Facebook Login for Business does not take.
 * - The code is traded for a short-lived token, then fb_exchange_token gives
 *   a long-lived one; sending a long-lived token again is the refresh.
 * - /me/accounts lists one Page without Instagram and `igAccounts` Pages
 *   with one; the first account belongs to the handle.
 * - Containers check what Instagram checks (JPEG only, caption length, no
 *   caption on carousel items, REELS for video, no alt text on Reels) and
 *   fetch their media when created.
 * - media_publish refuses a container that is not FINISHED with 2207027,
 *   and follows the handle's `publish` mode with Instagram's own codes.
 * - `canDelete: false` answers deletes with code 10, as when the
 *   instagram_manage_contents permission was not granted.
 */
import { consent, type Fetched, graphError, mediaFetcher, type MetaPost, type ReceiptEntry, tokenStore } from "./meta.ts"

export interface InstagramBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  readonly readback: "ok" | "down"
  readonly processMs: number
  readonly processResult: "finished" | "error"
  readonly tokenTtlS: number
  readonly quotaTotal: number
  readonly igAccounts: number
  readonly canDelete: boolean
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
}

const APP_ID = "fake-instagram-app"
const APP_SECRET = "fake-instagram-secret"
const CONFIG_ID = "fake-instagram-config"
const DAY = 24 * 60 * 60 * 1000

/** The Instagram user id of a handle's account. */
const igUserOf = (handle: string) => `ig-${handle}`

export const instagramFake = (deps: Deps) => {
  let posts: Array<MetaPost> = []
  const containers = new Map<string, Container>()

  // Facebook appends #_=_ to its redirects and explains a refusal in extra parameters.
  const pages = consent({
    label: "Instagram", decide: `http://127.0.0.1:${deps.port}/instagram/v27.0/dialog/decide`, fragment: "#_=_",
    denied: { error_code: "200", error_description: "Permissions error", error_reason: "user_denied" },
  })

  /** short token -> handle. */
  const shortTokens = new Map<string, string>()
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
      method: "POST", path: `/instagram/v27.0/${igUserOf(owner)}/media`, handle: owner, mediaType: type, carouselItem, caption: params.has("caption"),
      altText: params.get("alt_text"), shareToFeed: params.get("share_to_feed"), status: 200,
    })

    return Response.json({ id })
  }

  const publish = (req: Request, owner: string, params: URLSearchParams, b: InstagramBehavior) => {
    const c = containers.get(params.get("creation_id") ?? "")

    if (!c || c.handle !== owner || c.carouselItem) return graphError(100, "Unknown container.")
    const status = statusOf(c)
    const path = `/instagram/v27.0/${igUserOf(owner)}/media_publish`
    deps.receipt({ method: "POST", path, handle: owner, mode: b.publish, container: status, status: status === "FINISHED" ? 200 : 400 })

    if (status !== "FINISHED") return graphError(9007, "The media is not ready for publishing, please wait for a moment.", 400, 2207027)

    if (b.publish === "timeout-before") return deps.hang(req)

    if (b.publish === "rate-limit") return graphError(9, "The maximum number of posts that is allowed to be published by Content Publishing API has been reached.", 400, 2207042)

    if (b.publish === "reject") return graphError(4, "We restrict certain activity to protect our community.", 400, 2207051)

    if (b.publish === "error") return graphError(-1, "An unexpected error has occurred. Please retry your request later.", 400, 2207001)
    const id = `igm-${++counter}`
    c.postId = id
    const media = [...c.media, ...c.children.flatMap((child) => containers.get(child)?.media ?? [])]
    posts.push({
      id, url: permalinkOf(id), key: null, handle: owner, text: c.caption, media, createdAt: Date.now(),
      images: media.flatMap((m) => (m.kind === "image" ? [{ alt: m.alt, mime: m.mime, width: 0, height: 0, bytes: m.bytes }] : [])),
    })

    if (b.publish === "timeout-after") return deps.hang(req)

    return Response.json({ id })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const path = url.pathname.slice("/instagram/v27.0".length)
    const route = `${req.method} ${path}`
    const params = req.method === "POST" ? new URLSearchParams(await req.text()) : url.searchParams
    const token = params.get("access_token")

    if (route === "GET /dialog/oauth") {
      const q = url.searchParams

      if (q.get("client_id") !== APP_ID || q.get("config_id") !== CONFIG_ID) return new Response("Unknown app or login configuration", { status: 400 })

      if (q.has("scope") || q.get("response_type") !== "code") return new Response("Facebook Login for Business takes config_id and response_type=code, not scope", { status: 400 })

      return pages.authorize(url)
    }

    if (route === "GET /dialog/decide") return pages.decide(url)

    if (route === "GET /oauth/access_token") {
      if (params.get("client_id") !== APP_ID || params.get("client_secret") !== APP_SECRET) return graphError(101, "Error validating application.")

      if (params.get("grant_type") === "fb_exchange_token") {
        const sent = params.get("fb_exchange_token")
        const short = shortTokens.get(sent ?? "")

        if (short) {
          shortTokens.delete(sent!)

          return tokens.issue(short)
        }

        const owner = tokens.who(sent)
        const refused = owner instanceof Response
        deps.receipt({ method: req.method, path: url.pathname, grant: "fb_exchange_token", from: "long-lived", handle: refused ? null : owner, status: refused ? 400 : 200 })

        return refused ? owner : tokens.issue(owner)
      }

      const owner = pages.take(params.get("code"))?.handle

      if (!owner || !params.get("redirect_uri")?.endsWith("/v1/channels/oauth/instagram/callback")) return graphError(100, "Invalid code or redirect URI.")
      const short = `short-${++counter}`
      shortTokens.set(short, owner)

      return Response.json({ access_token: short, token_type: "bearer", expires_in: 3600 })
    }

    const owner = tokens.who(token)

    if (owner instanceof Response) return owner
    const b = deps.behaviorOf(owner)
    const ig = igUserOf(owner)

    // The Facebook user's app-scoped id, which Meta's callbacks use: `fb-<handle>`.
    if (route === "GET /me") return Response.json({ id: `fb-${owner}` })

    if (route === "GET /me/accounts") {
      const linked = Array.from({ length: b.igAccounts }, (_, i) => ({
        id: `page-${i + 1}-${owner}`, name: `Fake page ${i + 1}`, instagram_business_account: { id: i === 0 ? ig : `${ig}-${i + 1}` },
      }))

      return Response.json({ data: [{ id: `page-0-${owner}`, name: "Page without Instagram" }, ...linked] })
    }

    if (route === `GET /${ig}`) return Response.json({ id: ig, username: owner, name: `Fake ${owner}` })

    if (route === `GET /${ig}/content_publishing_limit`) {
      const used = posts.filter((p) => p.handle === owner && p.createdAt > Date.now() - DAY).length

      return Response.json({ data: [{ quota_usage: used, config: { quota_total: b.quotaTotal, quota_duration: 86400 } }] })
    }

    if (route === `POST /${ig}/media`) return createContainer(owner, params, b)

    if (route === `POST /${ig}/media_publish`) return publish(req, owner, params, b)

    if (route === `GET /${ig}/media`) {
      if (b.readback === "down") return graphError(2, "Service temporarily unavailable", 500)
      const since = Number(params.get("since") ?? 0) * 1000

      return Response.json({ data: posts.filter((p) => p.handle === owner && p.createdAt >= since).map((p) => ({ id: p.id, caption: p.text, permalink: p.url, timestamp: new Date(p.createdAt).toISOString() })) })
    }

    const object = path.match(/^\/([^/]+)$/)?.[1]

    if (object && req.method === "DELETE") {
      const index = posts.findIndex((p) => p.id === object && p.handle === owner)
      const status = !b.canDelete ? 403 : index === -1 ? 400 : 200
      deps.receipt({ method: req.method, path: url.pathname, handle: owner, status })

      if (!b.canDelete) return graphError(10, "Application does not have permission for this action.", 403)

      if (index === -1) return graphError(100, "Unsupported delete request. Object does not exist.", 400, 33)
      posts.splice(index, 1)

      return Response.json({ success: true, deleted_id: object })
    }

    if (object && req.method === "GET") {
      const c = containers.get(object)

      if (c?.handle === owner) {
        const status = statusOf(c)

        // Meta's status text can quote the media link; PostJr must not store it.
        return Response.json({ id: c.id, status_code: status, status: status === "ERROR" ? `Error: 2207026 The video format is not supported (fake). See ${permalinkOf("help")}` : undefined })
      }

      const post = posts.find((p) => p.id === object && p.handle === owner)

      if (post) return Response.json({ id: post.id, permalink: post.url })

      return graphError(100, "Object does not exist.", 400, 33)
    }

    return graphError(100, `Unknown Instagram route ${route}`)
  }

  return {
    handle,
    posts: () => posts,
    reset: () => {
      posts = []
      containers.clear()
      pages.clear()
      shortTokens.clear()
      tokens.clear()
    },
  }
}
