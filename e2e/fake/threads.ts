/**
 * The fake network's copy of Meta's Threads API, under /threads. J-Post's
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
import { createHash } from "node:crypto"
import { hasLocation } from "@j-post/image/metadata"

export interface ThreadsBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  readonly readback: "ok" | "down"
  readonly processMs: number
  readonly processResult: "finished" | "error"
  readonly tokenTtlS: number
  readonly quotaTotal: number
}

export interface Fetched {
  readonly kind: "image" | "video"
  readonly status: number
  readonly bytes: number
  readonly sha256: string
  readonly mime: string
  readonly hasLocation: boolean
  readonly alt: string
}

export interface ThreadsPost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  readonly text: string
  readonly images: ReadonlyArray<{ alt: string; mime: string; width: number; height: number; bytes: number }>
  readonly media: ReadonlyArray<Fetched>
  readonly createdAt: number
}

interface ThreadsContainer {
  readonly id: string
  readonly handle: string
  readonly type: string
  readonly text: string
  readonly media: ReadonlyArray<Fetched>
  readonly children: ReadonlyArray<string>
  readonly readyAt: number
  readonly result: "finished" | "error"
  postId: string | null
}

interface Deps {
  readonly behaviorOf: (handle: string) => ThreadsBehavior
  readonly receipt: (entry: Record<string, unknown>) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
}

const APP_ID = "fake-threads-app"
const APP_SECRET = "fake-threads-secret"
const DAY = 24 * 60 * 60 * 1000

export const threadsFake = (deps: Deps) => {
  let posts: Array<ThreadsPost> = []
  const containers = new Map<string, ThreadsContainer>()
  /** code -> handle; short token -> handle; token -> { handle, expiresAt }. */
  const codes = new Map<string, string>()
  const shortTokens = new Map<string, string>()
  const tokens = new Map<string, { handle: string; expiresAt: number }>()
  let counter = 0

  const graphError = (code: number, message: string, status = 400, subcode?: number) =>
    Response.json({ error: { message, type: code === 190 ? "OAuthException" : "GraphMethodException", code, ...(subcode ? { error_subcode: subcode } : {}), fbtrace_id: "fake" } }, { status })

  const issue = (handle: string) => {
    const token = `tok-${handle}-${++counter}`
    const ttl = deps.behaviorOf(handle).tokenTtlS
    tokens.set(token, { handle, expiresAt: Date.now() + ttl * 1000 })
    return Response.json({ access_token: token, token_type: "bearer", expires_in: ttl })
  }

  /** The handle a token belongs to, or a Graph 190 error. */
  const who = (token: string | null): string | Response => {
    const saved = token ? tokens.get(token) : undefined
    if (!saved || saved.expiresAt < Date.now()) return graphError(190, "Error validating access token: Session has expired.")
    if (deps.behaviorOf(saved.handle).publish === "unauthorized") return graphError(190, "Error validating access token: The user has not authorized application.")
    return saved.handle
  }

  const fetchMedia = async (kind: "image" | "video", url: string, alt: string): Promise<Fetched> => {
    const response = await fetch(url)
    const bytes = new Uint8Array(await response.arrayBuffer())
    const mime = response.headers.get("content-type") ?? ""
    const fetched = {
      kind, status: response.status, bytes: bytes.length, mime, alt,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      hasLocation: response.ok && kind === "image" ? hasLocation(bytes, mime) : false,
    }
    deps.receipt({ method: "GET", path: "/threads/fetch", kind, status: response.status, bytes: bytes.length, sha256: fetched.sha256, hasLocation: fetched.hasLocation })
    return fetched
  }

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
      const redirect = new URL(url.searchParams.get("redirect_uri")!)
      const state = url.searchParams.get("state") ?? ""
      const quick = url.searchParams.get("__handle")
      if (quick) {
        const code = `code-${++counter}`
        codes.set(code, quick)
        redirect.searchParams.set("code", code)
        redirect.searchParams.set("state", state)
        return Response.redirect(`${redirect}#_`, 302)
      }
      const approve = new URL(`http://127.0.0.1:${deps.port}/threads/oauth/decide`)
      approve.searchParams.set("redirect_uri", redirect.toString())
      approve.searchParams.set("state", state)
      return new Response(
        `<!doctype html><title>Threads (fake)</title><form action="${approve.origin}${approve.pathname}">` +
          `<input type="hidden" name="redirect_uri" value="${redirect}"><input type="hidden" name="state" value="${state}">` +
          `<label>Threads handle <input name="handle"></label><button name="decision" value="approve">Approve</button><button name="decision" value="deny">Deny</button></form>`,
        { headers: { "content-type": "text/html" } },
      )
    }
    if (route === "GET /oauth/decide") {
      const redirect = new URL(url.searchParams.get("redirect_uri")!)
      redirect.searchParams.set("state", url.searchParams.get("state") ?? "")
      if (url.searchParams.get("decision") !== "approve") {
        redirect.searchParams.set("error", "access_denied")
        return Response.redirect(redirect.toString(), 302)
      }
      const code = `code-${++counter}`
      codes.set(code, url.searchParams.get("handle") ?? "")
      redirect.searchParams.set("code", code)
      return Response.redirect(`${redirect}#_`, 302)
    }
    if (route === "POST /oauth/access_token") {
      if (params.get("client_id") !== APP_ID || params.get("client_secret") !== APP_SECRET) return graphError(101, "Error validating application.")
      const owner = codes.get(params.get("code") ?? "")
      if (!owner || !params.get("redirect_uri")?.endsWith("/v1/channels/oauth/threads/callback")) return graphError(100, "Invalid code or redirect URI.")
      codes.delete(params.get("code")!)
      const short = `short-${++counter}`
      shortTokens.set(short, owner)
      return Response.json({ access_token: short, user_id: `th-${owner}` })
    }
    if (route === "GET /access_token") {
      const owner = shortTokens.get(token ?? "")
      if (params.get("client_secret") !== APP_SECRET || params.get("grant_type") !== "th_exchange_token" || !owner) return graphError(190, "Invalid short-lived token.")
      shortTokens.delete(token!)
      return issue(owner)
    }
    if (route === "GET /refresh_access_token") {
      deps.receipt({ method: req.method, path: url.pathname, status: 200 })
      const owner = who(token)
      if (typeof owner !== "string") return owner
      return issue(owner)
    }

    const api = path.replace(/^\/v1\.0/, "")
    const owner = who(token)
    if (typeof owner !== "string") return owner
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
      const id = `ctr-${++counter}`
      containers.set(id, { id, handle: owner, type, text, media, children, readyAt: Date.now() + (type === "TEXT" ? 0 : b.processMs), result: b.processResult, postId: null })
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
      const id = `tp-${++counter}`
      c.postId = id
      const media = [...c.media, ...c.children.flatMap((child) => containers.get(child)?.media ?? [])]
      posts.push({
        id, url: permalinkOf(owner, id), key: null, handle: owner, text: c.text, media, createdAt: Date.now(),
        images: media.filter((m) => m.kind === "image").map((m) => ({ alt: m.alt, mime: m.mime, width: 0, height: 0, bytes: m.bytes })),
      })
      if (b.publish === "timeout-after") return deps.hang(req)
      return Response.json({ id })
    }
    if (req.method === "GET" && api === "/me/threads") {
      if (b.readback === "down") return graphError(2, "Service temporarily unavailable", 500)
      const since = Number(params.get("since") ?? 0) * 1000
      return Response.json({ data: posts.filter((p) => p.handle === owner && p.createdAt >= since).map((p) => ({ id: p.id, permalink: p.url, text: p.text, timestamp: new Date(p.createdAt).toISOString() })) })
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
      if (c) return Response.json({ id: c.id, status: statusOf(c), ...(statusOf(c) === "ERROR" ? { error_message: "Media could not be processed (fake)." } : {}) })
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
      codes.clear()
      shortTokens.clear()
      tokens.clear()
    },
  }
}
