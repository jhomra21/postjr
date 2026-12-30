import { mcp } from "@better-auth/mcp"
import { APIError } from "better-auth/api"
import { sha256Hex } from "./crypto.ts"

/** No custom schemes, fragments, credentials, or non-loopback cleartext callbacks. */
export const safeAgentRedirect = (value: string) => {
  try {
    const url = new URL(value)

    return !url.username && !url.password && !value.includes("#") &&
      (url.protocol === "https:" || (url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")))
  } catch {
    return false
  }
}

/** Both are advertised to MCP clients: ChatGPT requests exactly what the resource names, and gets no refresh token without offline_access. */
export const MCP_SCOPES = ["mcp", "offline_access"]

/**
 * An authorization request for "mcp" alone also gets offline_access. A client that kept the scope it saw before the
 * challenge named offline_access (OpenAI's plugin scanner, registered 2026-11-15) otherwise gets a one-hour token
 * and no refresh token, and loses access a day later.
 */
export const withOfflineAccess = (request: Request) => {
  const url = new URL(request.url)
  const scopes = url.searchParams.get("scope")?.split(" ") ?? []

  if (url.pathname !== "/api/auth/oauth2/authorize" || !scopes.includes("mcp") || scopes.includes("offline_access")) return request
  url.searchParams.set("scope", [...scopes, "offline_access"].join(" "))

  return new Request(url, request)
}

/**
 * The issuer is /api/auth, so Better Auth serves its metadata at /.well-known/oauth-authorization-server/api/auth
 * (RFC 8414). A directory that probes the domain root asks for the bare path; it gets the same document.
 */
export const withIssuerPath = (request: Request) => {
  const url = new URL(request.url)

  if (url.pathname !== "/.well-known/oauth-authorization-server") return request
  url.pathname += "/api/auth"

  return new Request(url, request)
}

export const mcpAuthPlugin = (appUrl: string, db?: D1Database) => mcp({
  loginPage: "/agent-sign-in",
  consentPage: "/agent-consent",
  resource: `${appUrl}/mcp`,
  // Opaque tokens let D1 revoke every call immediately, without a signing-key
  // service or an HTTP request to our own JWKS. The provider owns the protocol.
  disableJwtPlugin: true,
  scopes: MCP_SCOPES,
  grantTypes: ["authorization_code", "refresh_token"],
  // Every renewal writes an access and a refresh row, so a short life costs writes for each connected agent; revoking takes effect on the next call at any life.
  accessTokenExpiresIn: 60 * 60,
  refreshTokenExpiresIn: 30 * 24 * 60 * 60,
  codeExpiresIn: 120,
  refreshTokenReuseInterval: 0,
  storeTokens: { hash: (token) => sha256Hex(token) },
  allowDynamicClientRegistration: true,
  allowUnauthenticatedClientRegistration: true,
  clientRegistrationDefaultApplicationType: "infer",
  clientRegistrationDefaultScopes: MCP_SCOPES,
  clientRegistrationAllowedScopes: MCP_SCOPES,
  clientRegistrationAllowedResources: [`${appUrl}/mcp`],
  clientRegistrationRequirePKCE: true,
  validateRedirectUri: (uri, registered) => safeAgentRedirect(uri) && registered.includes(uri),
  // Clients cannot create trusted apps or resources through the management API.
  clientPrivileges: () => false,
  resourcePrivileges: () => false,
  postLogin: {
    page: "/agent-consent",
    shouldRedirect: () => false,
    consentReferenceId: async ({ user }) => {
      const member = await db?.prepare("SELECT workspace_id FROM workspace_member WHERE user_id = ?1 AND role = 'owner'").bind(user.id).first<{ workspace_id: string }>()

      if (!member) throw new APIError("FORBIDDEN", { message: "No workspace is available." })

      return member.workspace_id
    },
  },
})
