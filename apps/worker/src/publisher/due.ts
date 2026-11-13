import type { Publication } from "@postjr/domain/api"
import { LEASE_MS } from "@postjr/domain/publication"
import { Array as Arr, Effect } from "effect"
import { ulid } from "ulid"
import { stmt } from "../db.ts"
import { env } from "../env.ts"
import { advanceSeries } from "../series.ts"
import { WEBHOOK_ATTEMPT_LEASE_MS, WEBHOOK_MAX_ATTEMPTS } from "@postjr/domain/webhook"
import { type Message, QUEUE_BATCH } from "./messages.ts"

/**
 * What is due and when. Every publication deadline lives in D1; the
 * workspace's Durable Object alarm wakes at the earliest one (events.ts), and
 * the cron runs the same work for every workspace as a backstop (cron.ts).
 */

const CLAIM_LIMIT = 25

/** Webhook deliveries one sweep sends; a workspace with more drains 50 a second, as the alarm re-arms. */
const WEBHOOK_SWEEP_LIMIT = 50

/** A check this overdue lost its queue message; the sweep sends it again. */
export const CHECK_GRACE_MS = 60_000

/**
 * A deletion still pending after this long lost its message or ran out of
 * busy-channel retries (2.5 minutes in all). It fails so the owner can retry.
 */
export const DELETION_GRACE_MS = 10 * 60_000

/**
 * Soonest an alarm re-arms after running: a workspace with more than
 * CLAIM_LIMIT due rows drains 25 a second, and a deadline that is due right
 * now (a lease ending this millisecond, or clock skew) cannot spin the alarm.
 */
export const MIN_GAP_MS = 1000

/**
 * A scheduled copy whose post needs approval and has none is held: it is never
 * claimed and has no deadline, so neither the alarm nor the cron wakes for it.
 * Approving (or turning the gate off) announces the post's copies, which arms
 * their deadlines again. Written for queries that read `publication` unaliased.
 */
export const HELD_SQL = "EXISTS (SELECT 1 FROM post WHERE post.id = publication.post_id AND post.needs_approval = 1 AND post.review_state != 'approved')"

/** The columns a changed publication is announced with. */
export interface ChangedRow {
  readonly id: string
  readonly workspace_id: string
  readonly post_id: string
  readonly state: Publication["state"]
  readonly updated_at: number
}

/** The columns a publication's next deadline is read from. */
export interface DeadlineRow {
  readonly state: Publication["state"]
  readonly due_at: number
  readonly lease_until: number | null
  readonly next_check_at: number | null
  readonly deletion: string | null
  readonly deletion_requested_at: number | null
  /** 1 while the copy waits for its post's approval (HELD_SQL). */
  readonly held: number
}

const RETURNED = "id, workspace_id, channel_id, post_id, state, updated_at"

export const send = (messages: ReadonlyArray<Message>) =>
  Effect.forEach(
    Arr.chunksOf(messages, QUEUE_BATCH),
    (chunk) => Effect.promise(() => env.PUBLISH_QUEUE.sendBatch(chunk.map((body) => ({ body })))),
    { discard: true },
  )

/**
 * Claims due publications, at most CLAIM_LIMIT, in one statement, so two
 * claimers (an alarm, its retry, the cron, "post now") never claim the same row.
 */
export const claimStatement = (token: string, now: number, scope: { readonly ids?: ReadonlyArray<string>; readonly workspaceId?: string }) => {
  const params: Array<unknown> = [token, now + LEASE_MS, now]

  const where = [
    ...(scope.ids ? [`AND id IN (SELECT value FROM json_each(?${params.push(JSON.stringify(scope.ids))}))`] : []),
    ...(scope.workspaceId ? [`AND workspace_id = ?${params.push(scope.workspaceId)}`] : []),
  ].join(" ")

  return stmt(
    `UPDATE publication SET state = 'claimed', claim_token = ?1, lease_until = ?2, updated_at = ?3
     WHERE id IN (SELECT id FROM publication WHERE state = 'scheduled' AND due_at <= ?3 AND NOT ${HELD_SQL} ${where} ORDER BY due_at LIMIT ${CLAIM_LIMIT})
     RETURNING ${RETURNED}`,
    ...params,
  )
}

/**
 * Recovery, in four statements:
 * - a claim whose lease ran out never started an attempt, so it goes back to scheduled;
 * - a publish whose lease ran out may have reached the provider, so it becomes
 *   unconfirmed and is reconciled, never retried blindly;
 * - a stalled deletion fails;
 * - a parked publication whose check is overdue gets its check message again,
 *   and its next_check_at moves to now so the next sweep waits another grace period.
 *
 * Their deadlines are what nextDeadlineStatement and deadlineOf read: change the three together.
 * The lease sweeps repeat the publication_lease index's own predicate, which
 * SQLite needs before it uses a partial index; without it they scan the table.
 */
const sweepStatements = (now: number, workspaceId?: string) => {
  /** Binds the statement's own parameters, then the workspace as the next one when scoped. */
  const scoped = (sql: string, ...params: Array<unknown>) =>
    workspaceId ? stmt(sql.replace("{scope}", `AND workspace_id = ?${params.length + 1}`), ...params, workspaceId) : stmt(sql.replace("{scope}", ""), ...params)

  return [
    scoped(
      `UPDATE publication SET state = 'scheduled', claim_token = NULL, lease_until = NULL, updated_at = ?1
       WHERE state IN ('claimed', 'publishing') AND state = 'claimed' AND lease_until < ?1 {scope} RETURNING ${RETURNED}`,
      now,
    ),
    scoped(
      `UPDATE publication SET state = 'unconfirmed', claim_token = NULL, lease_until = NULL, updated_at = ?1,
         error_message = 'The publisher stopped before recording a result.'
       WHERE state IN ('claimed', 'publishing') AND state = 'publishing' AND lease_until < ?1 {scope} RETURNING ${RETURNED}`,
      now,
    ),
    scoped(
      `UPDATE publication SET deletion = 'failed', error_code = 'deletion_stalled', error_message = 'Deleting did not finish. Try again.', updated_at = ?1
       WHERE deletion = 'pending' AND deletion_requested_at < ?2 {scope} RETURNING ${RETURNED}`,
      now, now - DELETION_GRACE_MS,
    ),
    scoped(
      `UPDATE publication SET next_check_at = ?1
       WHERE id IN (SELECT id FROM publication WHERE state = 'processing' AND next_check_at <= ?2 {scope} ORDER BY next_check_at LIMIT 50)
       RETURNING ${RETURNED}, check_count`,
      now, now - CHECK_GRACE_MS,
    ),
  ] as const
}

/**
 * Webhook deliveries whose attempt is due: a retry that has waited out its backoff, or a first attempt whose
 * queue message was lost. Moving next_attempt_at forward is what claims them, so two sweeps never both send one.
 */
const webhookSweepStatement = (now: number, workspaceId?: string) => {
  const params: Array<unknown> = [now, now + WEBHOOK_ATTEMPT_LEASE_MS]
  const scope = workspaceId ? `AND workspace_id = ?${params.push(workspaceId)}` : ""

  return stmt(
    `UPDATE webhook_delivery SET next_attempt_at = ?2
     WHERE id IN (SELECT id FROM webhook_delivery WHERE state = 'pending' AND next_attempt_at <= ?1 AND attempt_count < ${WEBHOOK_MAX_ATTEMPTS} ${scope} ORDER BY next_attempt_at LIMIT ${WEBHOOK_SWEEP_LIMIT})
     RETURNING id, attempt_count`,
    ...params,
  )
}

/** The workspace's earliest deadline, or null when nothing waits on time. */
const nextDeadlineStatement = (workspaceId: string) =>
  stmt(
    `SELECT MIN(t) AS at FROM (
       SELECT MIN(due_at) AS t FROM publication WHERE workspace_id = ?1 AND state = 'scheduled' AND NOT ${HELD_SQL}
       UNION ALL SELECT MIN(lease_until) FROM publication WHERE workspace_id = ?1 AND state IN ('claimed', 'publishing')
       UNION ALL SELECT MIN(next_check_at) + ?2 FROM publication WHERE workspace_id = ?1 AND state = 'processing'
       UNION ALL SELECT MIN(deletion_requested_at) + ?3 FROM publication WHERE workspace_id = ?1 AND deletion = 'pending'
       UNION ALL SELECT MIN(next_attempt_at) FROM webhook_delivery WHERE workspace_id = ?1 AND state = 'pending' AND attempt_count < ${WEBHOOK_MAX_ATTEMPTS})`,
    workspaceId, CHECK_GRACE_MS, DELETION_GRACE_MS,
  )

/** One publication's next deadline, by the same rules as nextDeadlineStatement. */
export const deadlineOf = (row: DeadlineRow): number | null => {
  const times = [
    row.state === "scheduled" && row.held === 0 ? row.due_at : null,
    (row.state === "claimed" || row.state === "publishing") ? row.lease_until : null,
    row.state === "processing" && row.next_check_at !== null ? row.next_check_at + CHECK_GRACE_MS : null,
    row.deletion === "pending" && row.deletion_requested_at !== null ? row.deletion_requested_at + DELETION_GRACE_MS : null,
  ].filter((t): t is number => t !== null)

  return times.length === 0 ? null : Math.min(...times)
}

/**
 * Sweeps and claims what is due, for one workspace or for all, in one D1
 * batch, and queues the work. For one workspace it also returns when to wake
 * next: now again when the claim hit its limit, so the rest drains.
 */
export const catchUp = (now: number, workspaceId?: string) =>
  Effect.gen(function* () {
    const token = ulid()
    const sweep = sweepStatements(now, workspaceId)

    const results = yield* Effect.promise(() =>
      env.DB.batch<ChangedRow & { channel_id: string; check_count?: number; attempt_count?: number; at?: number | null }>([
        ...sweep,
        claimStatement(token, now, workspaceId ? { workspaceId } : {}),
        ...(workspaceId ? [nextDeadlineStatement(workspaceId)] : []),
        // Last, so the results above keep their places.
        webhookSweepStatement(now, workspaceId),
      ]),
    )

    const [released, stuck, stalled, overdue, claimed] = results.map((r) => r.results)
    yield* send([
      ...stuck!.map((r): Message => ({ kind: "reconcile", channelId: r.channel_id, publicationId: r.id })),
      ...overdue!.map((r): Message => ({ kind: "check", channelId: r.channel_id, publicationId: r.id, checkCount: r.check_count! })),
      ...claimed!.map((r): Message => ({ kind: "publish", channelId: r.channel_id, publicationId: r.id, claimToken: token })),
      ...results.at(-1)!.results.map((r): Message => ({ kind: "webhook", deliveryId: r.id, attempt: r.attempt_count! })),
    ])
    // What was just claimed (or cancelled, or finished) may have been a series' last scheduled occurrence.
    const advanced = yield* advanceSeries(now, workspaceId)
    const at = workspaceId ? (results[5]?.results[0]?.at ?? null) : null
    const soonest = Math.min(at ?? Infinity, ...advanced.map((r) => r.due_at))

    return {
      changed: [...released!, ...stuck!, ...stalled!, ...claimed!, ...advanced],
      next: claimed!.length === CLAIM_LIMIT ? now : Number.isFinite(soonest) ? soonest : null,
    }
  })
