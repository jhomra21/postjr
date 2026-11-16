/**
 * The fake network's Mastodon servers, under /mastodon/<domain>. Every domain
 * is a server of its own (PostJr's real Mastodon adapter reaches it through
 * `useFakeMastodon`), so a spec picks a fresh domain and keeps its apps, codes
 * and tokens apart from the others.
 *
 * - POST /api/v1/apps registers PostJr once per call and answers a new client
 *   id and secret; each call is a receipt whose `handle` is the domain.
 * - GET /oauth/authorize shows a consent page (a handle field, Approve and
 *   Deny). With `__handle=` it approves at once, for API tests.
 * - POST /oauth/token checks the app, the redirect URI and the PKCE verifier,
 *   and spends the code. Tokens are `masto-<handle>-<n>`; client secrets `secret-<n>`.
 * - GET /api/v2/instance answers the limits, or 503 after POST /__mastodon/down.
 * - POST /api/v2/media takes an attachment (always ready); POST /api/v1/statuses
 *   creates a status, once per Idempotency-Key. `in_reply_to_id` must name a
 *   status of the server (else 422). DELETE /api/v1/statuses/:id removes the
 *   account's status, then answers 404. GET /api/v1/accounts/:id/statuses lists
 *   them, newest first. `rejectNth` refuses one numbered status of an account
 *   with 422.
 */
import { Schema } from "effect"
import { createHash } from "node:crypto"
import { consent, type Counts, type ReceiptEntry } from "./meta.ts"

interface Deps {
  readonly behaviorOf: (handle: string) => { readonly rejectNth: number }
  readonly receipt: (entry: ReceiptEntry) => void
  readonly countsOf: (id: string) => Counts
  readonly followersOf: (handle: string) => number
  readonly port: number
}

/** A status as GET /__posts lists it. */
interface MastodonFakePost {
  readonly id: string
  readonly url: string
  readonly key: string | null
  /** The account that posted, as the person typed it at the consent page. */
  readonly handle: string
  readonly domain: string
  readonly text: string
  readonly images: ReadonlyArray<never>
  /** The status this one answers, or null. */
  readonly replyTo: string | null
  readonly mediaIds: ReadonlyArray<string>
  readonly createdAt: number
}

interface Server {
  readonly pages: ReturnType<typeof consent>
  readonly apps: Map<string, { readonly secret: string; readonly redirectUri: string }>
  readonly tokens: Map<string, string>
  statuses: Array<MastodonFakePost>
  readonly sends: Map<string, number>
  down: boolean
}

const Status = Schema.Struct({
  status: Schema.String,
  media_ids: Schema.optional(Schema.Array(Schema.String)),
  in_reply_to_id: Schema.optional(Schema.NullOr(Schema.String)),
})

const oauthError = (status: number, error: string, description: string) => Response.json({ error, error_description: description }, { status })

export const mastodonFake = (deps: Deps) => {
  const servers = new Map<string, Server>()
  let counter = 0

  const serverOf = (domain: string): Server => {
    const known = servers.get(domain)

    if (known) return known

    const created: Server = {
      pages: consent({ label: "Mastodon", decide: `http://127.0.0.1:${deps.port}/mastodon/${domain}/oauth/decide`, fragment: "" }),
      apps: new Map(),
      tokens: new Map(),
      statuses: [],
      sends: new Map(),
      down: false,
    }

    servers.set(domain, created)

    return created
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const [, domain = "", ...rest] = url.pathname.slice("/mastodon".length).split("/")
    const path = `/${rest.join("/")}`
    const route = `${req.method} ${path}`
    const server = serverOf(domain)
    const record = (status: number) => deps.receipt({ method: req.method, path: url.pathname, handle: domain, status })

    if (server.down) {
      record(503)

      return new Response("Service Unavailable", { status: 503 })
    }

    if (route === "GET /api/v2/instance") {
      record(200)

      return Response.json({ configuration: { statuses: { max_characters: 777, max_media_attachments: 3, characters_reserved_per_url: 23 } } })
    }

    if (route === "POST /api/v1/apps") {
      const { redirect_uris } = Schema.decodeUnknownSync(Schema.Struct({ redirect_uris: Schema.String }))(await req.json())
      const clientId = `app-${++counter}`
      server.apps.set(clientId, { secret: `secret-${counter}`, redirectUri: redirect_uris })
      record(200)

      return Response.json({ client_id: clientId, client_secret: `secret-${counter}` })
    }

    if (route === "GET /oauth/authorize") {
      const app = server.apps.get(url.searchParams.get("client_id") ?? "")

      if (!app || app.redirectUri !== url.searchParams.get("redirect_uri")) return new Response("Unknown app", { status: 400 })

      return server.pages.authorize(url)
    }

    if (route === "GET /oauth/decide") return server.pages.decide(url)

    if (route === "POST /oauth/token") {
      const form = new URLSearchParams(await req.text())
      const app = server.apps.get(form.get("client_id") ?? "")

      if (!app || app.secret !== form.get("client_secret")) return oauthError(401, "invalid_client", "Client authentication failed.")
      const issued = server.pages.take(form.get("code"))
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url")

      if (!issued || app.redirectUri !== form.get("redirect_uri") || issued.request.get("code_challenge") !== challenge) {
        record(400)

        return oauthError(400, "invalid_grant", "The provided authorization grant is invalid, expired, revoked, or does not match the redirect URI.")
      }

      const token = `masto-${issued.handle}-${++counter}`
      server.tokens.set(token, issued.handle)
      record(200)

      return Response.json({ access_token: token, token_type: "Bearer", scope: "read write", created_at: Math.floor(Date.now() / 1000) })
    }

    if (route === "GET /api/v1/accounts/verify_credentials") {
      const owner = server.tokens.get(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")

      if (!owner) return oauthError(401, "invalid_token", "The access token is invalid")

      return Response.json({ id: `id-${owner}`, acct: owner, display_name: `Fake ${owner}`, avatar: "", followers_count: deps.followersOf(owner) })
    }

    const owner = server.tokens.get(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")
    const deletion = /^DELETE \/api\/v1\/statuses\/([^/]+)$/.exec(route)

    if (owner && route === "POST /api/v2/media") {
      record(200)

      return Response.json({ id: `media-${++counter}` })
    }

    if (owner && route.startsWith("GET /api/v1/media/")) return Response.json({ id: path.split("/").at(-1) })

    if (owner && route === "POST /api/v1/statuses") {
      const sent = Schema.decodeUnknownSync(Status)(await req.json())
      const key = req.headers.get("idempotency-key")
      const replyTo = sent.in_reply_to_id ?? null
      const refuse = (status: number, error: string) => (deps.receipt({ method: req.method, path: url.pathname, handle: domain, owner, status, body: { text: sent.status, replyTo } }), Response.json({ error }, { status }))
      const again = key ? server.statuses.find((s) => s.handle === owner && s.key === key) : undefined

      // The same Idempotency-Key answers the status the first request made.
      if (again) return Response.json({ id: again.id, url: again.url })
      server.sends.set(owner, (server.sends.get(owner) ?? 0) + 1)

      if (deps.behaviorOf(owner).rejectNth === server.sends.get(owner)) return refuse(422, "Validation failed: the fake Mastodon rejected this status")

      if (replyTo !== null && !server.statuses.some((s) => s.id === replyTo)) return refuse(422, "Validation failed: Reply to a status that does not exist")
      const id = String(++counter)
      const status = `https://${domain}/@${owner}/${id}`
      server.statuses.push({ id, url: status, key, handle: owner, domain, text: sent.status, images: [], replyTo, mediaIds: sent.media_ids ?? [], createdAt: Date.now() })
      deps.receipt({ method: req.method, path: url.pathname, handle: domain, owner, idempotencyKey: key, status: 200, postId: id, body: { text: sent.status, replyTo } })

      return Response.json({ id, url: status })
    }

    if (owner && deletion) {
      const index = server.statuses.findIndex((s) => s.id === deletion[1] && s.handle === owner)
      deps.receipt({ method: req.method, path: url.pathname, handle: domain, owner, postId: deletion[1], status: index === -1 ? 404 : 200 })

      if (index === -1) return Response.json({ error: "Record not found" }, { status: 404 })
      server.statuses.splice(index, 1)

      return Response.json({ id: deletion[1] })
    }

    const read = /^GET \/api\/v1\/statuses\/([^/]+)$/.exec(route)

    if (owner && read) {
      const found = server.statuses.find((s) => s.id === read[1])
      record(found ? 200 : 404)

      return found ? Response.json({ id: found.id, url: found.url, favourites_count: deps.countsOf(found.id).likes, replies_count: deps.countsOf(found.id).replies, reblogs_count: deps.countsOf(found.id).reposts ?? 0 }) : Response.json({ error: "Record not found" }, { status: 404 })
    }

    if (owner && route.startsWith("GET /api/v1/accounts/")) {
      const mine = server.statuses.filter((s) => s.handle === owner).toReversed()

      return Response.json(mine.map((s) => ({ id: s.id, url: s.url, content: `<p>${s.text}</p>`, created_at: new Date(s.createdAt).toISOString() })))
    }

    return Response.json({ error: `Unknown Mastodon route ${route}` }, { status: 404 })
  }

  return {
    handle,
    posts: () => [...servers.values()].flatMap((s) => s.statuses),
    /** Makes a server answer 503 to everything, as an instance that is down does. */
    down: (domain: string) => {
      serverOf(domain).down = true
    },
    reset: () => servers.clear(),
  }
}
