import { verifyOAuthQueryParams } from "@better-auth/oauth-provider"
import { auth } from "./caller.ts"
import { env } from "./env.ts"

/** Display only verified authorization details, never unsigned URL labels. */
export const agentConsentDetails = async (request: Request) => {
  const params = new URL(request.url).searchParams
  const names = new Set(["sig", "ba_param", ...params.getAll("ba_param")])
  const signed = new URLSearchParams([...params].filter(([key]) => names.has(key))).toString()
  const { secret } = await auth.$context

  if (!await verifyOAuthQueryParams(signed, secret)) return Response.json({ error: "This connection request changed or expired. Start again from your agent." }, { status: 400 })
  const session = await auth.api.getSession({ headers: request.headers })

  if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 })
  const client = await auth.api.getOAuthClientPublic({ headers: request.headers, query: { client_id: params.get("client_id") ?? "" } })
  const workspace = await env.DB.prepare(`SELECT w.id, w.name FROM workspace w JOIN workspace_member m ON m.workspace_id = w.id WHERE m.user_id = ?1 AND m.role = 'owner'`).bind(session.user.id).first<{ id: string; name: string }>()

  if (!workspace) return Response.json({ error: "No workspace is available." }, { status: 403 })

  return Response.json({ clientName: client.client_name || "Unnamed agent", redirectHost: new URL(params.get("redirect_uri")!).host, workspaceName: workspace.name, workspaceId: workspace.id }, { headers: { "cache-control": "no-store" } })
}
