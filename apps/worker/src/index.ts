import { Effect } from "effect"
import { auth, resolveCaller } from "./caller.ts"
import { env } from "./env.ts"
import { apiHandler } from "./http.ts"
import { handleMcp } from "./mcp.ts"
import { agentConsentDetails } from "./mcp-consent.ts"
import { sweepOrphanMedia } from "./media.ts"
import { PUBLIC_MEDIA_PATH, servePublicMedia } from "./public-media.ts"
import { consumeBatch } from "./publisher/consume.ts"
import { CLEANUP_CRON, FEEDS_CRON, MAINTENANCE_CRON } from "@j-post/domain/publication"
import { checkDueFeeds } from "./feed-check.ts"
import { tick } from "./publisher/cron.ts"
import type { Message } from "./publisher/messages.ts"

export { WorkspaceEvents } from "./events.ts"

/**
 * Live publication updates. The Worker checks the caller, then hands the
 * WebSocket to the workspace's events object. Browsers always send Origin;
 * requiring our own stops another site from opening a socket with the
 * owner's cookie.
 */
const events = async (request: Request) => {
  if (request.headers.get("upgrade") !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 })
  const origin = request.headers.get("origin")

  if (origin && origin !== new URL(env.APP_URL).origin) return new Response("Forbidden origin", { status: 403 })
  const caller = await Effect.runPromise(resolveCaller(request.headers))

  if (!caller) return new Response("Sign in first.", { status: 401 })

  return env.EVENTS.getByName(caller.workspaceId).fetch(request)
}

export default {
  /** API, auth discovery, and MCP reach the Worker; static assets serve the SPA. */
  fetch(request: Request): Promise<Response> | Response {
    const { pathname } = new URL(request.url)

    if (pathname.startsWith("/api/auth/")) return auth.handler(request)

    if (pathname.startsWith("/.well-known/")) return auth.handler(request)

    if (pathname === "/api/agent-consent" && request.method === "GET") return agentConsentDetails(request)

    if (pathname === "/v1/events") return events(request)

    // The sealed link is the authorization: networks fetch these without a session.
    if (pathname.startsWith(PUBLIC_MEDIA_PATH)) return Effect.runPromise(servePublicMedia(request))

    if (pathname.startsWith("/v1/")) return apiHandler.handler(request)

    if (pathname === "/mcp") return handleMcp(request)

    return new Response("Not found", { status: 404 })
  },

  async scheduled(controller: ScheduledController): Promise<void> {
    if (controller.cron === CLEANUP_CRON) await Effect.runPromise(sweepOrphanMedia(controller.scheduledTime))
    else if (controller.cron === FEEDS_CRON) await Effect.runPromise(checkDueFeeds(controller.scheduledTime))
    else await Effect.runPromise(tick(controller.scheduledTime, { maintain: controller.cron === MAINTENANCE_CRON }))
  },

  async queue(batch: MessageBatch<Message>): Promise<void> {
    await Effect.runPromise(consumeBatch(batch.messages))
  },
}
