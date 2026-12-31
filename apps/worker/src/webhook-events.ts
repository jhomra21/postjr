import type { Publication } from "@postjr/domain/api"
import { Effect } from "effect"
import { decodeTime, ulid } from "ulid"
import { isEntitled } from "./billing.ts"
import { all } from "./db.ts"
import { env } from "./env.ts"
import type { Message } from "./publisher/messages.ts"

/**
 * Where webhook events are made (docs/webhooks.md). Each is a state change PostJr already computed: the
 * publisher's verdict on a publication, a schedule that committed, a post that was deleted. Making one reads D1 for
 * the workspace's endpoints (one indexed read, and nothing more when it has none), writes one delivery row per
 * endpoint and queues a message for it. The `data` of each event is an explicit list of fields: no credentials, no
 * post text, nothing the owner did not already see in the API.
 *
 * It never fails its caller: a lost event costs one missing delivery, never a publication.
 */

/** Publication states that become an event. */
export const EVENT_STATES: ReadonlySet<Publication["state"]> = new Set(["published", "failed", "unconfirmed"])

/** A new delivery's message goes out at once; the sweep sends it again only if it is this overdue, so a lost message is the only thing it repeats. */
const SEND_GRACE_MS = 60_000

/**
 * A publication is announced again whenever its post is read after an edit. Only one that changed this recently is
 * an event, so an old one is not sent again once its delivery rows are gone (they are kept 7 days).
 */
const FRESH_MS = 60 * 60_000

/** A provider's own words are cut here, so one verbose error cannot make a large event. */
const MESSAGE_CHARS = 500

interface PublicationFacts {
  readonly id: string
  readonly workspace_id: string
  readonly post_id: string
  readonly channel_id: string
  readonly state: "published" | "failed" | "unconfirmed"
  readonly external_url: string | null
  readonly inbox: number
  readonly error_code: string | null
  readonly error_message: string | null
  readonly attempt_count: number
  /** The attempt this ending belongs to; null on a copy that failed before any attempt. */
  readonly attempt_id: string | null
  readonly network: string
  readonly handle: string
}

const FACTS = `p.id, p.workspace_id, p.post_id, p.channel_id, p.state, p.inbox, p.external_url, p.error_code, p.error_message, p.attempt_count, p.attempt_id, c.network, c.handle`

/**
 * Writes the event for each of the workspace's endpoints, once: `dedupe` names it, and the same name again
 * (the publisher announces after every message) changes nothing. `at` is when it happened: `created` and the event's id sort by it.
 * A workspace that may not schedule gets no new events.
 */
const emit = (workspaceId: string, type: string, dedupe: string, data: Effect.Effect<unknown>, at = Date.now()) =>
  Effect.gen(function* () {
    const endpoints = yield* all<{ id: string; status: "active" | "disabled" }>("SELECT id, status FROM webhook_endpoint WHERE workspace_id = ?1", workspaceId)

    if (endpoints.length === 0 || !(yield* isEntitled(workspaceId))) return
    const now = Date.now()
    const payload = yield* data

    // A disabled endpoint still gets its row, already failed: the endpoint counts them, so turning it back on shows what it missed.
    const results = yield* Effect.promise(() =>
      env.DB.batch<{ id: string }>(
        endpoints.map((endpoint) =>
          env.DB.prepare(
            `INSERT OR IGNORE INTO webhook_delivery (id, endpoint_id, workspace_id, type, dedupe_key, body, state, fail_reason, last_error, next_attempt_at, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?9, ?10, ?11, ?7, ?8) RETURNING id`,
          ).bind(
            ulid(), endpoint.id, workspaceId, type, dedupe, JSON.stringify({ id: `evt_${ulid(at)}`, type, created: Math.floor(at / 1000), data: payload }), now + SEND_GRACE_MS, now,
            ...(endpoint.status === "active" ? ["pending", null, null] : ["failed", "endpoint_disabled", "The endpoint is disabled."]),
          ),
        ),
      ),
    )

    const queued = results.flatMap((r, i) => (endpoints[i]!.status === "active" ? r.results.map((row): Message => ({ kind: "webhook", deliveryId: row.id, attempt: 0 })) : []))

    if (queued.length > 0) yield* Effect.promise(() => env.PUBLISH_QUEUE.sendBatch(queued.map((body) => ({ body }))))
  }).pipe(Effect.catchCause((cause) => Effect.sync(() => console.warn("webhook event failed", cause))))

/** publication.published, .failed or .unconfirmed for each of these publications that has reached that state. */
export const emitPublications = (ids: ReadonlyArray<string>) =>
  ids.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        const rows = yield* all<PublicationFacts>(
          `SELECT ${FACTS} FROM publication p JOIN channel c ON c.id = p.channel_id
           WHERE p.id IN (SELECT value FROM json_each(?1)) AND p.state IN ('published', 'failed', 'unconfirmed') AND p.updated_at > ?2
             AND EXISTS (SELECT 1 FROM webhook_endpoint e WHERE e.workspace_id = p.workspace_id)`,
          JSON.stringify([...new Set(ids)]),
          Date.now() - FRESH_MS,
        )

        yield* Effect.forEach(
          rows,
          (r) =>
            emit(
              r.workspace_id,
              `publication.${r.state}`,
              // A failed or unconfirmed publication that is retried, or a thread that goes on to its next part, can end that way again.
              // Its attempt tells the endings apart: the attempt count starts again with each part, so it repeats within a thread.
              r.state === "published" ? `published:${r.id}` : `${r.state}:${r.id}:${r.attempt_id ?? r.attempt_count}`,
              Effect.succeed({
                publicationId: r.id,
                postId: r.post_id,
                channelId: r.channel_id,
                network: r.network,
                handle: r.handle,
                state: r.state,
                // A TikTok draft in the creator's inbox is "published" here but not posted: subscribers must not announce it as live.
                inbox: r.inbox === 1,
                url: r.external_url,
                error: r.state === "published" ? null : { code: r.error_code, message: r.error_message?.slice(0, MESSAGE_CHARS) ?? null },
                attempts: r.attempt_count,
              }),
            ),
          { discard: true },
        )
      }).pipe(Effect.catchCause((cause) => Effect.sync(() => console.warn("webhook events failed", cause))))

/**
 * post.scheduled, after a save, schedule or create committed `copies`. Their times come from that commit, not from the rows, which the
 * next one may already have moved. `token` names the commit: each is made after the one before it committed, so its time orders them.
 */
export const emitScheduled = (workspaceId: string, postId: string, copies: ReadonlyArray<{ readonly id: string; readonly dueAt: number }>, token: string) =>
  emit(
    workspaceId,
    "post.scheduled",
    `scheduled:${token}`,
    Effect.map(
      all<{ id: string; channel_id: string; due_at: number; network: string; handle: string }>(
        `SELECT p.id, p.channel_id, t.value ->> 'dueAt' AS due_at, c.network, c.handle FROM json_each(?1) t JOIN publication p ON p.id = t.value ->> 'id' JOIN channel c ON c.id = p.channel_id
         ORDER BY due_at, p.id`,
        JSON.stringify(copies),
      ),
      (rows) => ({ postId, publications: rows.map((r) => ({ id: r.id, channelId: r.channel_id, network: r.network, handle: r.handle, dueAt: r.due_at })) }),
    ),
    decodeTime(token),
  )

/** post.deleted, once for each post that is gone. */
export const emitDeleted = (workspaceId: string, postIds: ReadonlyArray<string>) =>
  Effect.forEach(postIds, (postId) => emit(workspaceId, "post.deleted", `deleted:${postId}`, Effect.succeed({ postId })), { discard: true })
