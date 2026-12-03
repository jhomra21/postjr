import { BUILD_HEADER } from "@postjr/domain/api"
import { Effect, Predicate, Schema } from "effect"
import { TestTimings } from "./test-timings.ts"
import { handleWebhook } from "./billing-webhook.ts"
import { auth, resolveCaller } from "./caller.ts"
import { env } from "./env.ts"
import { apiHandler } from "./http.ts"
import { sendMail } from "./mail.ts"
import { DELETION_STATUS_PATH, deletionStatus, handleMetaCallback, metaCallbackAt } from "./meta-callbacks.ts"
import { meterHandlers } from "./meter.ts"
import { handleMcp, protectedResourceMetadata } from "./mcp.ts"
import { withIssuerPath, withOfflineAccess } from "./mcp-auth-options.ts"
import { agentConsentDetails } from "./mcp-consent.ts"
import { PUBLIC_MEDIA_PATH, servePublicMedia } from "./public-media.ts"
import { receiveUpload, UPLOAD_LINK_PATH } from "./upload-link.ts"
import { consumeBatch } from "./publisher/consume.ts"
import { followShortLink, SHORT_LINK_PATH } from "./short-links.ts"
import { legalRedirect } from "./site.ts"
import { handleTelegramWebhook } from "./telegram.ts"
import { handleTikTokWebhook } from "./tiktok-webhook.ts"
import { ANALYTICS_CRON, MAINTENANCE_CRON } from "@postjr/domain/publication"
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

/** Names this deploy's web build on an API answer; a tab running another build reloads itself at a safe moment (apps/web/src/build.ts). */
const withBuild = async (answer: Promise<Response>) => {
  const response = await answer

  if (!env.BUILD_ID) return response
  const named = new Response(response.body, response)
  named.headers.set(BUILD_HEADER, env.BUILD_ID)

  return named
}

/**
 * A 429 also names its wait in the Retry-After header. The API's error body carries it as `retryAfter` (HttpApi cannot
 * set a header from an error class); Better Auth's own limiter sends it as X-Retry-After.
 */
const withRetryAfter = async (answer: Promise<Response>) => {
  const response = await answer

  if (response.status !== 429) return response
  const body: unknown = await response.clone().json().catch(() => null)
  const seconds = Predicate.hasProperty(body, "retryAfter") && Predicate.isNumber(body.retryAfter) ? String(body.retryAfter) : response.headers.get("x-retry-after")

  if (seconds === null) return response
  const named = new Response(response.body, response)
  named.headers.set("retry-after", seconds)

  return named
}

const TestMail = Schema.Struct({ to: Schema.String, subject: Schema.String, text: Schema.String })

/** Sends the words it is given. Mail sent by a sign-in flow is fixed English, so this is the only way a run can send non-ASCII text or a line that starts with ".". */
const testMail = async (request: Request) => {
  await Effect.runPromise(sendMail(Schema.decodeUnknownSync(TestMail)(await request.json())))

  return Response.json({ sent: true })
}

const TestReconcile = Schema.Struct({ publicationId: Schema.String })

/** Queues a look at a publication's latest attempt now, whatever its deadline: the delivery of an early or duplicate message. */
const testReconcile = async (request: Request) => {
  const { publicationId } = Schema.decodeUnknownSync(TestReconcile)(await request.json())

  const row = await env.DB.prepare(
    "SELECT p.channel_id AS channelId, a.id AS attemptId FROM publication p JOIN publish_attempt a ON a.publication_id = p.id WHERE p.id = ?1 ORDER BY a.started_at DESC LIMIT 1",
  ).bind(publicationId).first<{ channelId: string; attemptId: string }>()

  if (!row) return new Response("No such publication", { status: 404 })
  await env.PUBLISH_QUEUE.send({ kind: "reconcile", channelId: row.channelId, publicationId, attemptId: row.attemptId })

  return Response.json({ sent: true })
}

/** Queues a duplicate of a parked publication's check, as the queue delivers one twice, with no time of its own. */
const testCheck = async (request: Request) => {
  const { publicationId } = Schema.decodeUnknownSync(TestReconcile)(await request.json())

  const row = await env.DB.prepare("SELECT channel_id AS channelId, check_count AS checkCount FROM publication WHERE id = ?1").bind(publicationId).first<{ channelId: string; checkCount: number }>()

  if (!row) return new Response("No such publication", { status: 404 })
  await env.PUBLISH_QUEUE.send({ kind: "check", channelId: row.channelId, publicationId, checkCount: row.checkCount })

  return Response.json({ sent: true })
}

const TestAlarm = Schema.Struct({ time: Schema.optional(Schema.Finite) })

/**
 * The caller's workspace alarm. GET answers when it is armed; POST runs its work as if the clock read `time` (default: the armed time),
 * so a spec moves to a deadline at once. The same idea as the scheduled handler's `time`, for what the alarm owns: feeds, retries, leases.
 */
const testAlarm = async (request: Request) => {
  const caller = await Effect.runPromise(resolveCaller(request.headers))

  if (!caller) return new Response("Sign in first.", { status: 401 })
  const events = env.EVENTS.getByName(caller.workspaceId)

  if (request.method === "GET") return Response.json({ armed: await events.armedAlarm() })

  return Response.json(await events.testAlarm(Schema.decodeUnknownSync(TestAlarm)(await request.json()).time))
}

/** POST sets the caller's workspace's waits (test-timings.ts), replacing any set before; GET says whether nothing the workspace owns can still run. */
const testTimingsRoute = async (request: Request) => {
  const caller = await Effect.runPromise(resolveCaller(request.headers))

  if (!caller) return new Response("Sign in first.", { status: 401 })
  const events = env.EVENTS.getByName(caller.workspaceId)

  if (request.method === "GET") return Response.json({ idle: await events.idle() })
  await events.setTestTimings(Schema.decodeUnknownSync(TestTimings)(await request.json()))

  return Response.json({ set: true })
}

/**
 * A build file, or a 404 nobody keeps. Files are named by content, so a missing one belongs to another version: a deploy
 * still reaching this location, or a page from an older release. The single-page fallback would answer with the app's
 * page, and /assets/*'s year-long cache would keep that browser from ever loading the real file.
 */
const builtFile = (response: Response) =>
  response.headers.get("content-type")?.startsWith("text/html") ? new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } }) : response

const handlers = {
  /** API, auth discovery, and MCP reach the Worker; static assets serve the SPA. */
  fetch(request: Request): Promise<Response> | Response {
    const url = new URL(request.url)
    const { pathname } = url
    const moved = legalRedirect(url)

    if (moved) return moved

    if (pathname === "/data-deletion") return env.ASSETS.fetch(request)

    if (pathname.startsWith("/assets/")) return env.ASSETS.fetch(request).then(builtFile)

    if (pathname.startsWith("/api/auth/")) return withRetryAfter(auth.handler(withOfflineAccess(request)))

    if (pathname === "/.well-known/openai-apps-challenge") {
      return env.OPENAI_APPS_CHALLENGE ? new Response(env.OPENAI_APPS_CHALLENGE, { headers: { "content-type": "text/plain" } }) : new Response("Not found", { status: 404 })
    }

    if (pathname.startsWith("/.well-known/oauth-protected-resource")) return auth.handler(request).then(protectedResourceMetadata)

    if (pathname.startsWith("/.well-known/")) return auth.handler(withIssuerPath(request))

    if (pathname === "/api/agent-consent" && request.method === "GET") return agentConsentDetails(request)

    if (pathname === "/v1/events") return events(request)

    // The sealed link is the authorization: networks fetch these without a session.
    if (pathname.startsWith(PUBLIC_MEDIA_PATH)) return Effect.runPromise(servePublicMedia(request))

    // The sealed link is the authorization for one workspace's uploads.
    if (pathname.startsWith(UPLOAD_LINK_PATH)) return Effect.runPromise(receiveUpload(request))

    // Short links are public: the code is the whole address, and following one needs no session.
    if (pathname.startsWith(SHORT_LINK_PATH)) return Effect.runPromise(followShortLink(request))

    // Stripe's signature is the authorization; the raw body must reach it untouched, so this is not part of the API contract.
    if (pathname === "/v1/billing/webhook" && request.method === "POST") return Effect.runPromise(handleWebhook(request))

    // TikTok's signed publish events; the signature is the authorization, and they only ask the publisher to look again.
    if (pathname === "/v1/tiktok/webhook" && request.method === "POST") return Effect.runPromise(handleTikTokWebhook(request))

    // Telegram's updates; the secret_token header is the authorization (docs/networks/telegram.md).
    if (pathname === "/v1/channels/telegram/webhook" && request.method === "POST") return Effect.runPromise(handleTelegramWebhook(request))

    // Meta's signed callbacks and the public status of a deletion request; the signature is the authorization, so these are not part of the API contract either.
    const metaCallback = request.method === "POST" ? metaCallbackAt(pathname) : undefined

    if (metaCallback) return Effect.runPromise(handleMetaCallback(request, metaCallback))

    if (pathname.startsWith(DELETION_STATUS_PATH) && request.method === "GET") return Effect.runPromise(deletionStatus(pathname.slice(DELETION_STATUS_PATH.length)))

    // Local end-to-end runs only: alchemy refuses FAKE_PROVIDER_URL on a deploy (prod-guard.spec.ts).
    if (env.FAKE_PROVIDER_URL && pathname === "/v1/__test/mail" && request.method === "POST") return testMail(request)

    if (env.FAKE_PROVIDER_URL && pathname === "/v1/__test/reconcile" && request.method === "POST") return testReconcile(request)

    if (env.FAKE_PROVIDER_URL && pathname === "/v1/__test/check" && request.method === "POST") return testCheck(request)

    if (env.FAKE_PROVIDER_URL && pathname === "/v1/__test/alarm" && (request.method === "GET" || request.method === "POST")) return testAlarm(request)

    if (env.FAKE_PROVIDER_URL && pathname === "/v1/__test/timings" && (request.method === "GET" || request.method === "POST")) return testTimingsRoute(request)

    if (pathname.startsWith("/v1/")) return withBuild(withRetryAfter(apiHandler.handler(request)))

    if (pathname === "/mcp") return handleMcp(request)

    return new Response("Not found", { status: 404 })
  },

  async scheduled(controller: ScheduledController): Promise<void> {
    await Effect.runPromise(tick(controller.scheduledTime, { maintain: controller.cron === MAINTENANCE_CRON, metrics: controller.cron === ANALYTICS_CRON }))
  },

  async queue(batch: MessageBatch<Message>): Promise<void> {
    await Effect.runPromise(consumeBatch(batch.messages))
  },
}

export default meterHandlers(handlers)
