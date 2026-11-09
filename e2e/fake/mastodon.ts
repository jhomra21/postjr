/**
 * The fake network's Mastodon servers, under /mastodon/<domain>. Every domain
 * is a server of its own (J-Post's real Mastodon adapter reaches it through
 * `useFakeMastodon`), so a spec picks a fresh domain and keeps its apps, codes
 * and tokens apart from the others.
 *
 * - POST /api/v1/apps registers J-Post once per call and answers a new client
 *   id and secret; each call is a receipt whose `handle` is the domain.
 * - GET /oauth/authorize shows a consent page (a handle field, Approve and
 *   Deny). With `__handle=` it approves at once, for API tests.
 * - POST /oauth/token checks the app, the redirect URI and the PKCE verifier,
 *   and spends the code. Tokens are `masto-<handle>-<n>`; client secrets `secret-<n>`.
 * - GET /api/v2/instance answers the limits, or 503 after POST /__mastodon/down.
 */
import { Schema } from "effect"
import { createHash } from "node:crypto"
import { consent, type ReceiptEntry } from "./meta.ts"

interface Deps {
  readonly receipt: (entry: ReceiptEntry) => void
  readonly port: number
}

interface Server {
  readonly pages: ReturnType<typeof consent>
  readonly apps: Map<string, { readonly secret: string; readonly redirectUri: string }>
  readonly tokens: Map<string, string>
  down: boolean
}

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

      return Response.json({ id: `id-${owner}`, acct: owner, display_name: `Fake ${owner}`, avatar: "" })
    }

    return Response.json({ error: `Unknown Mastodon route ${route}` }, { status: 404 })
  }

  return {
    handle,
    /** Makes a server answer 503 to everything, as an instance that is down does. */
    down: (domain: string) => {
      serverOf(domain).down = true
    },
    reset: () => servers.clear(),
  }
}
