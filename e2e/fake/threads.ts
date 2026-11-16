/**
 * The fake network's copy of Meta's Threads API, under /threads. PostJr's
 * real Threads adapter talks to it in e2e runs (THREADS_APP_ID is set, and
 * the adapter's hosts point here).
 *
 * - GET /threads/oauth/authorize shows a consent page (a handle field,
 *   Approve and Deny). With `__handle=` it approves at once, for API tests.
 * - Tokens are `tok-<handle>-<n>`; `tokenTtlS` (per handle) sets how long a
 *   new one lasts. Refresh refuses expired tokens with code 190.
 * - Containers fetch their image_url or video_url when created, as Threads
 *   does, and record what arrived (sha256, bytes, whether it carried GPS).
 * - threads_publish follows the handle's `publish` mode at the risky moment.
 * - Errors use Graph's envelope with HTTP 400, as Meta does.
 */
import { consent, type Counts, type Fetched, graphError, mediaFetcher, type MetaPost, type ReceiptEntry, tokenStore } from "./meta.ts"

export interface ThreadsBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  readonly readback: "ok" | "down"
  readonly processMs: number
  readonly processResult: "finished" | "error"
  readonly tokenTtlS: number
  readonly quotaTotal: number
  /** Refuses the Nth post a handle publishes, so a thread fails at one part; 0 refuses none. */
  readonly rejectNth: number
}

interface ThreadsContainer {
  readonly id: string
  readonly handle: string
  readonly type: string
  readonly text: string
  readonly media: ReadonlyArray<Fetched>
  readonly children: ReadonlyArray<string>
  readonly replyTo: string | null
  readonly readyAt: number
  readonly result: "finished" | "error"
  postId: string | null
}

interface Deps {
  readonly behaviorOf: (handle: string) => ThreadsBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
  readonly countsOf: (id: string) => Counts
}

const APP_ID = "fake-threads-app"
const APP_SECRET = "fake-threads-secret"
const DAY = 24 * 60 * 60 * 1000

export const threadsFake = (deps: Deps) => {
  let posts: Array<MetaPost> = []
  const containers = new Map<string, ThreadsContainer>()
  const pages = consent({ label: "Threads", decide: `http://127.0.0.1:${deps.port}/threads/oauth/decide`, fragment: "#_" })
  /** short token -> handle. */
  const shortTokens = new Map<string, string>()
  const tokens = tokenStore(deps.behaviorOf)
  const fetchMedia = mediaFetcher(deps.receipt, "/threads/fetch")
  let counter = 0
  /** Posts each handle has published, for `rejectNth`. */
  const sends = new Map<string, number>()

  const statusOf = (c: ThreadsContainer) => {
    if (c.postId) return "PUBLISHED"

    if (Date.now() < c.readyAt) return "IN_PROGRESS"

    return c.result === "error" || c.media.some((m) => m.status !== 200) ? "ERROR" : "FINISHED"
  }

  const permalinkOf = (handle: string, id: string) => `http://127.0.0.1:${deps.port}/threads/@${handle}/post/${id}`

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const path = url.pathname.slice("/threads".length)
    const route = `${req.method} ${path}`
    const params = req.method === "POST" ? new URLSearchParams(await req.text()) : url.searchParams
    const token = params.get("access_token") ?? url.searchParams.get("access_token")

    if (route === "GET /oauth/authorize") {
      if (url.searchParams.get("client_id") !== APP_ID) return new Response("Unknown app", { status: 400 })

      return pages.authorize(url)
    }

    if (route === "GET /oauth/decide") return pages.decide(url)

    if (route === "POST /oauth/access_token") {
      if (params.get("client_id") !== APP_ID || params.get("client_secret") !== APP_SECRET) return graphError(101, "Error validating application.")
      const owner = pages.take(params.get("code"))?.handle

      if (!owner || !params.get("redirect_uri")?.endsWith("/v1/channels/oauth/threads/callback")) return graphError(100, "Invalid code or redirect URI.")
      const short = `short-${++counter}`
      shortTokens.set(short, owner)

      return Response.json({ access_token: short, user_id: `th-${owner}` })
    }

    if (route === "GET /access_token") {
      const owner = shortTokens.get(token ?? "")

      if (params.get("client_secret") !== APP_SECRET || params.get("grant_type") !== "th_exchange_token" || !owner) return graphError(190, "Invalid short-lived token.")
      shortTokens.delete(token!)

      return tokens.issue(owner)
    }

    if (route === "GET /refresh_access_token") {
      deps.receipt({ method: req.method, path: url.pathname, status: 200 })
      const owner = tokens.who(token)

      return owner instanceof Response ? owner : tokens.issue(owner)
    }

    const api = path.replace(/^\/v1\.0/, "")
    const owner = tokens.who(token)

    if (owner instanceof Response) return owner
    const b = deps.behaviorOf(owner)

    if (req.method === "GET" && api === "/me") return Response.json({ id: `th-${owner}`, username: owner, name: `Fake ${owner}` })

    if (req.method === "GET" && api === "/me/threads_publishing_limit") {
      const used = posts.filter((p) => p.handle === owner && p.createdAt > Date.now() - DAY).length

      return Response.json({ data: [{ quota_usage: used, config: { quota_total: b.quotaTotal, quota_duration: 86400 } }] })
    }

    if (req.method === "POST" && api === "/me/threads") {
      const type = params.get("media_type") ?? "TEXT"
      const text = params.get("text") ?? ""

      if ([...new Intl.Segmenter().segment(text)].length > 500) return graphError(100, "The text is too long.")
      const media: Array<Fetched> = []

      if (params.get("image_url")) media.push(await fetchMedia("image", params.get("image_url")!, params.get("alt_text") ?? ""))

      if (params.get("video_url")) media.push(await fetchMedia("video", params.get("video_url")!, params.get("alt_text") ?? ""))
      const children = (params.get("children") ?? "").split(",").filter(Boolean)

      if (type === "CAROUSEL" && (children.length < 2 || children.length > 20)) return graphError(100, "A carousel needs 2 to 20 items.")
      const replyTo = params.get("reply_to_id") ?? null

      if (replyTo !== null && !posts.some((p) => p.id === replyTo && p.handle === owner)) return graphError(100, "Invalid parameter: reply_to_id does not name one of your posts.", 400, 4279009)
      const id = `ctr-${++counter}`
      containers.set(id, { id, handle: owner, type, text, media, children, replyTo, readyAt: Date.now() + (type === "TEXT" ? 0 : b.processMs), result: b.processResult, postId: null })
      deps.receipt({ method: req.method, path: url.pathname, handle: owner, type, status: 200 })

      return Response.json({ id })
    }

    if (req.method === "POST" && api === "/me/threads_publish") {
      const c = containers.get(params.get("creation_id") ?? "")

      if (!c || c.handle !== owner) return graphError(100, "Unknown container.")
      const status = statusOf(c)

      if (status !== "FINISHED") return graphError(100, `The container is ${status}.`, 400, 4279009)
      deps.receipt({ method: req.method, path: url.pathname, handle: owner, mode: b.publish, status: 200 })

      if (b.publish === "timeout-before") return deps.hang(req)

      if (b.publish === "rate-limit") return graphError(4, "Application request limit reached")

      if (b.publish === "reject") return graphError(100, "The post was rejected.", 400, 2207001)

      if (b.publish === "error") return graphError(2, "Service temporarily unavailable", 500)
      const nth = (sends.get(owner) ?? 0) + 1
      sends.set(owner, nth)

      if (b.rejectNth === nth) return graphError(100, "The post was rejected.", 400, 2207001)
      const id = `tp-${++counter}`
      c.postId = id
      const media = [...c.media, ...c.children.flatMap((child) => containers.get(child)?.media ?? [])]
      posts.push({
        id, url: permalinkOf(owner, id), key: null, handle: owner, text: c.text, media, createdAt: Date.now(), replyTo: c.replyTo,
        images: media.flatMap((m) => (m.kind === "image" ? [{ alt: m.alt, mime: m.mime, width: 0, height: 0, bytes: m.bytes }] : [])),
      })

      if (b.publish === "timeout-after") return deps.hang(req)

      return Response.json({ id })
    }

    if (req.method === "GET" && api === "/me/threads") {
      if (b.readback === "down") return graphError(2, "Service temporarily unavailable", 500)
      const since = Number(params.get("since") ?? 0) * 1000

      return Response.json({ data: posts.filter((p) => p.handle === owner && p.createdAt >= since).map((p) => ({ id: p.id, permalink: p.url, text: p.text, timestamp: new Date(p.createdAt).toISOString() })) })
    }

    const insights = api.match(/^\/([^/]+)\/insights$/)?.[1]

    if (insights && req.method === "GET") {
      const post = posts.find((p) => p.id === insights && p.handle === owner)

      if (!post) return graphError(100, "Object does not exist.", 400, 33)
      const counts = deps.countsOf(post.id)
      const asked = (params.get("metric") ?? "").split(",")

      const values = new Map(Object.entries({ views: counts.views ?? 0, likes: counts.likes, replies: counts.replies, reposts: counts.reposts ?? 0, quotes: counts.quotes ?? 0 }))

      deps.receipt({ method: "GET", path: "/threads/insights", handle: owner, postIds: [post.id], status: 200 })

      return Response.json({ data: asked.filter((m) => values.has(m)).map((name) => ({ name, period: "lifetime", values: [{ value: values.get(name) }], id: `${post.id}/insights/${name}/lifetime` })) })
    }

    const object = api.match(/^\/([^/]+)$/)?.[1]

    if (object && req.method === "DELETE") {
      const index = posts.findIndex((p) => p.id === object && p.handle === owner)
      deps.receipt({ method: req.method, path: url.pathname, handle: owner, status: index === -1 ? 400 : 200 })

      if (index === -1) return graphError(100, "Unsupported delete request. Object does not exist.", 400, 33)
      posts.splice(index, 1)

      return Response.json({ success: true, deleted_id: object })
    }

    if (object && req.method === "GET") {
      const c = containers.get(object)

      if (c) return Response.json({ id: c.id, status: statusOf(c), error_message: statusOf(c) === "ERROR" ? "Media could not be processed (fake)." : undefined })
      const post = posts.find((p) => p.id === object && p.handle === owner)

      if (post) return Response.json({ id: post.id, permalink: post.url })

      return graphError(100, "Object does not exist.", 400, 33)
    }

    return graphError(100, `Unknown Threads route ${route}`)
  }

  return {
    handle,
    posts: () => posts,
    reset: () => {
      posts = []
      containers.clear()
      sends.clear()
      pages.clear()
      shortTokens.clear()
      tokens.clear()
    },
  }
}
