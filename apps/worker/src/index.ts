import { Effect } from "effect"
import { auth } from "./caller.ts"
import { apiHandler } from "./http.ts"
import { handleMcp } from "./mcp.ts"
import { consume } from "./publisher/consume.ts"
import { tick } from "./publisher/cron.ts"
import type { Message } from "./publisher/messages.ts"

export default {
  /** Only /api/auth/*, /v1/* and /mcp reach the Worker; static assets serve everything else. */
  fetch(request: Request): Promise<Response> | Response {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith("/api/auth/")) return auth.handler(request)
    if (pathname.startsWith("/v1/")) return apiHandler.handler(request)
    if (pathname === "/mcp") return handleMcp(request)
    return new Response("Not found", { status: 404 })
  },

  async scheduled(controller: ScheduledController): Promise<void> {
    await Effect.runPromise(tick(controller.scheduledTime))
  },

  /** One message at a time (max_concurrency 1), so provider calls and token refreshes never overlap. */
  async queue(batch: MessageBatch<Message>): Promise<void> {
    for (const message of batch.messages) {
      try {
        await Effect.runPromise(consume(message.body))
        message.ack()
      } catch (error) {
        console.error("queue message failed", message.body, error)
        message.retry()
      }
    }
  },
}
