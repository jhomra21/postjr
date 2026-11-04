import { LEASE_MS } from "@j-post/domain/publication"
import { Effect } from "effect"
import { ulid } from "ulid"
import { all, run } from "../db.ts"
import { env } from "../env.ts"
import type { Message } from "./messages.ts"

const CLAIM_LIMIT = 25
const HOUR = 60 * 60 * 1000

const send = (messages: ReadonlyArray<Message>) =>
  messages.length === 0 ? Effect.void : Effect.promise(() => env.PUBLISH_QUEUE.sendBatch(messages.map((body) => ({ body }))))

/**
 * Claims due publications and queues them. One statement, so two overlapping
 * runs cannot claim the same row. `ids` limits the claim to specific rows,
 * which is how "post now" skips waiting for the next minute.
 */
export const claim = (now: number, ids?: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const token = ulid()
    const rows = yield* all<{ id: string }>(
      `UPDATE publication SET state = 'claimed', claim_token = ?1, lease_until = ?2, updated_at = ?3
       WHERE id IN (SELECT id FROM publication WHERE state = 'scheduled' AND due_at <= ?3
                    ${ids ? "AND id IN (SELECT value FROM json_each(?4))" : ""}
                    ORDER BY due_at LIMIT ${CLAIM_LIMIT})
       RETURNING id`,
      token, now + LEASE_MS, now, ...(ids ? [JSON.stringify(ids)] : []),
    )
    yield* send(rows.map((r) => ({ kind: "publish", publicationId: r.id, claimToken: token })))
  })

/**
 * A claim whose lease ran out never started an attempt, so it goes back to
 * scheduled. A publish whose lease ran out may have reached the provider, so
 * it becomes unconfirmed and is reconciled, never retried blindly.
 */
const sweep = (now: number) =>
  Effect.gen(function* () {
    yield* run(
      "UPDATE publication SET state = 'scheduled', claim_token = NULL, lease_until = NULL, updated_at = ?1 WHERE state = 'claimed' AND lease_until < ?1",
      now,
    )
    const stuck = yield* all<{ id: string }>(
      `UPDATE publication SET state = 'unconfirmed', claim_token = NULL, lease_until = NULL, updated_at = ?1,
         error_message = 'The publisher stopped before recording a result.'
       WHERE state = 'publishing' AND lease_until < ?1 RETURNING id`,
      now,
    )
    yield* send(stuck.map((r) => ({ kind: "reconcile", publicationId: r.id })))
  })

/** Hourly: refresh tokens that expire soon, check stale channels, retry open reconciliations, drop expired OAuth states. */
const maintenance = (now: number) =>
  Effect.gen(function* () {
    yield* run("DELETE FROM oauth_state WHERE expires_at < ?1", now)
    const expiring = yield* all<{ id: string }>(
      "SELECT id FROM channel WHERE status = 'active' AND access_expires_at IS NOT NULL AND access_expires_at < ?1",
      now + 75 * 60 * 1000,
    )
    const stale = yield* all<{ id: string }>(
      "SELECT id FROM channel WHERE status = 'active' AND (last_checked_at IS NULL OR last_checked_at < ?1)",
      now - 24 * HOUR,
    )
    const open = yield* all<{ id: string }>("SELECT id FROM publication WHERE state = 'unconfirmed' ORDER BY updated_at LIMIT 25")
    yield* send([
      ...expiring.map((r): Message => ({ kind: "refresh", channelId: r.id })),
      ...stale.map((r): Message => ({ kind: "health", channelId: r.id })),
      ...open.map((r): Message => ({ kind: "reconcile", publicationId: r.id })),
    ])
  })

/** The every-minute Cron Trigger. `now` is the trigger's scheduled time. */
export const tick = (now: number) =>
  Effect.gen(function* () {
    yield* sweep(now)
    yield* claim(now)
    if (new Date(now).getUTCMinutes() === 0) yield* maintenance(now)
  })
