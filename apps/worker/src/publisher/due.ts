import type { Publication } from "@postjr/domain/api"
import { LEASE_MS, RECONCILE_EVERY_MS, RECONCILE_SETTLE_MS, UNCONFIRMED_PATIENCE_MS } from "@postjr/domain/publication"
import { Array as Arr, Effect } from "effect"
import { ulid } from "ulid"
import { stmt } from "../db.ts"
import { env } from "../env.ts"
import { advanceSeries } from "../series.ts"
import { WEBHOOK_ATTEMPT_LEASE_MS, WEBHOOK_MAX_ATTEMPTS } from "@postjr/domain/webhook"
import { type Message, QUEUE_BATCH } from "./messages.ts"
import { transition } from "./transitions.ts"

/**
 * What is due and when. Every publication deadline lives in D1; the
 * workspace's Durable Object alarm wakes at the earliest one (events.ts), and
 * the cron runs the same work for every workspace as a backstop (cron.ts).
 */

const CLAIM_LIMIT = 25

/** Webhook deliveries one sweep sends; a workspace with more drains 50 a second, as the alarm re-arms. */
const WEBHOOK_SWEEP_LIMIT = 50

/** A check or look this overdue lost its queue message; the sweep sends it again. */
export const CHECK_GRACE_MS = 60_000

/** Production always uses RECONCILE_SETTLE_MS and RECONCILE_EVERY_MS; only an instance wired to the fake network can shorten both. */
const fakeReconcileMs = () => (env.FAKE_PROVIDER_URL && env.FAKE_RECONCILE_MS ? Number(env.FAKE_RECONCILE_MS) : null)

/** How long after an answer was lost the first look waits. */
export const settleMs = () => fakeReconcileMs() ?? RECONCILE_SETTLE_MS

/** How long an unconfirmed copy is looked at before it ends as failed. */
export const patienceMs = () => (env.FAKE_PROVIDER_URL && env.FAKE_UNCONFIRMED_PATIENCE_MS ? Number(env.FAKE_UNCONFIRMED_PATIENCE_MS) : UNCONFIRMED_PATIENCE_MS)

/** How long after a look that learned nothing the next one waits. */
export const lookEveryMs = () => fakeReconcileMs() ?? RECONCILE_EVERY_MS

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

  const { set, from } = transition("claim")

  return stmt(
    `${set}, claim_token = ?1, lease_until = ?2, updated_at = ?3
     WHERE id IN (SELECT id FROM publication WHERE ${from} AND due_at <= ?3 AND NOT ${HELD_SQL} ${where} ORDER BY due_at LIMIT ${CLAIM_LIMIT})
     RETURNING ${RETURNED}`,
    ...params,
  )
}

/** The message that tells an unconfirmed copy's owner what happened to a post nobody could find. */
const EXPIRED_MESSAGE = "PostJr could not confirm for 2 days whether this post went out. It may be live on the network: check there before posting it again."

/**
 * Recovery, in these statements:
 * - a claim whose lease ran out never started an attempt, so it goes back to scheduled;
 * - a publish whose lease ran out may have reached the provider, so it becomes
 *   unconfirmed, to be looked at after the settle wait, never retried blindly;
 * - an unconfirmed copy nobody could confirm in UNCONFIRMED_PATIENCE_MS fails, saying the post may be live;
 * - a stalled deletion fails;
 * - a parked publication whose check is overdue, or an unconfirmed one whose look is, gets its message again,
 *   and its next_check_at moves to now so the next sweep waits another grace period.
 *
 * Their deadlines are what publicationDeadlines and deadlineOf read: change the three together.
 * The lease sweeps repeat the publication_lease index's own predicate, which
 * SQLite needs before it uses a partial index; without it they scan the table.
 */
const sweepStatements = (now: number, workspaceId?: string) => {
  /** Binds the statement's own parameters, then the workspace as the next one when scoped. */
  const scoped = (sql: string, ...params: Array<unknown>) =>
    workspaceId ? stmt(sql.replace("{scope}", `AND workspace_id = ?${params.length + 1}`), ...params, workspaceId) : stmt(sql.replace("{scope}", ""), ...params)

  const release = transition("release")
  const unconfirm = transition("unconfirm")
  const expire = transition("expire")

  return {
    /** Closes the attempts of the rows `unconfirm` is about to take, so none is left open on a copy nobody works on. */
    abandon: scoped(
      `UPDATE publish_attempt SET finished_at = ?1, outcome = 'ambiguous', detail = 'The publisher stopped before recording a result.'
       WHERE finished_at IS NULL AND id IN (SELECT attempt_id FROM publication WHERE state IN ('claimed', 'publishing') AND state = 'publishing' AND lease_until < ?1 {scope})`,
      now,
    ),
    release: scoped(`${release.set}, updated_at = ?1 WHERE state IN ('claimed', 'publishing') AND ${release.from} AND lease_until < ?1 {scope} RETURNING ${RETURNED}`, now),
    stuck: scoped(
      `${unconfirm.set}, updated_at = ?1, error_message = 'The publisher stopped before recording a result.', next_check_at = ?2, unconfirmed_since = ?1
       WHERE state IN ('claimed', 'publishing') AND ${unconfirm.from} AND lease_until < ?1 {scope} RETURNING ${RETURNED}`,
      now, now + settleMs(),
    ),
    expired: scoped(
      `${expire.set}, updated_at = ?1, error_code = 'unconfirmed_expired', error_message = ?3, content_rejected = 0
       WHERE ${expire.from} AND unconfirmed_since <= ?2 {scope} RETURNING ${RETURNED}`,
      now, now - patienceMs(), EXPIRED_MESSAGE,
    ),
    stalled: scoped(
      `UPDATE publication SET deletion = 'failed', error_code = 'deletion_stalled', error_message = 'Deleting did not finish. Try again.', updated_at = ?1
       WHERE deletion = 'pending' AND deletion_requested_at < ?2 {scope} RETURNING ${RETURNED}`,
      now, now - DELETION_GRACE_MS,
    ),
    overdue: scoped(
      `UPDATE publication SET next_check_at = ?1
       WHERE id IN (SELECT id FROM publication WHERE state IN ('processing', 'unconfirmed') AND next_check_at <= ?2 {scope} ORDER BY next_check_at LIMIT 50)
       RETURNING ${RETURNED}, check_count, attempt_id`,
      now, now - CHECK_GRACE_MS,
    ),
  }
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

/**
 * The earliest time each workspace's publications need the sweep, as `workspace_id, t` rows: the one rule that the alarm
 * (nextDeadlineStatement), the cron's re-arming (cron.ts) and deadlineOf below all follow. `scope` limits it to the workspace bound as ?1.
 * Four SELECTs, so the caller may add one: D1 allows five in a compound query.
 */
export const publicationDeadlines = (scope: boolean) => {
  const only = scope ? "AND workspace_id = ?1" : ""

  return `SELECT workspace_id, MIN(due_at) AS t FROM publication WHERE state = 'scheduled' AND NOT ${HELD_SQL} ${only} GROUP BY workspace_id
    UNION ALL SELECT workspace_id, MIN(lease_until) FROM publication WHERE state IN ('claimed', 'publishing') ${only} GROUP BY workspace_id
    UNION ALL SELECT workspace_id, MIN(next_check_at) + ${CHECK_GRACE_MS} FROM publication WHERE state IN ('processing', 'unconfirmed') ${only} GROUP BY workspace_id
    UNION ALL SELECT workspace_id, MIN(deletion_requested_at) + ${DELETION_GRACE_MS} FROM publication WHERE deletion = 'pending' ${only} GROUP BY workspace_id`
}

/** The workspace's earliest deadline, or null when nothing waits on time. */
const nextDeadlineStatement = (workspaceId: string) =>
  stmt(
    `SELECT MIN(t) AS at FROM (
       ${publicationDeadlines(true)}
       UNION ALL SELECT workspace_id, MIN(next_attempt_at) FROM webhook_delivery WHERE workspace_id = ?1 AND state = 'pending' AND attempt_count < ${WEBHOOK_MAX_ATTEMPTS} GROUP BY workspace_id)`,
    workspaceId,
  )

/** One publication's next deadline, by the same rules as publicationDeadlines. */
export const deadlineOf = (row: DeadlineRow): number | null => {
  const times = [
    row.state === "scheduled" && row.held === 0 ? row.due_at : null,
    (row.state === "claimed" || row.state === "publishing") ? row.lease_until : null,
    (row.state === "processing" || row.state === "unconfirmed") && row.next_check_at !== null ? row.next_check_at + CHECK_GRACE_MS : null,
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

    // The order is the statements' meaning: the attempts are closed before their rows move, and expiry runs before the overdue looks.
    const results = yield* Effect.promise(() =>
      env.DB.batch<ChangedRow & { channel_id: string; check_count?: number; attempt_id?: string | null; attempt_count?: number; at?: number | null }>([
        sweep.abandon,
        sweep.release,
        sweep.stuck,
        sweep.expired,
        sweep.stalled,
        sweep.overdue,
        claimStatement(token, now, workspaceId ? { workspaceId } : {}),
        ...(workspaceId ? [nextDeadlineStatement(workspaceId)] : []),
        // Last, so the results above keep their places.
        webhookSweepStatement(now, workspaceId),
      ]),
    )

    const [, released, stuck, expired, stalled, overdue, claimed] = results.map((r) => r.results)
    yield* send([
      ...overdue!.map((r): Message => r.state === "unconfirmed" ? { kind: "reconcile", channelId: r.channel_id, publicationId: r.id, attemptId: r.attempt_id!, at: now } : { kind: "check", channelId: r.channel_id, publicationId: r.id, checkCount: r.check_count! }),
      ...claimed!.map((r): Message => ({ kind: "publish", channelId: r.channel_id, publicationId: r.id, claimToken: token })),
      ...results.at(-1)!.results.map((r): Message => ({ kind: "webhook", deliveryId: r.id, attempt: r.attempt_count! })),
    ])
    // What was just claimed (or cancelled, or finished) may have been a series' last scheduled occurrence.
    const advanced = yield* advanceSeries(now, workspaceId)
    const at = workspaceId ? (results[7]?.results[0]?.at ?? null) : null
    const soonest = Math.min(at ?? Infinity, ...advanced.map((r) => r.due_at))

    return {
      changed: [...released!, ...stuck!, ...expired!, ...stalled!, ...claimed!, ...advanced],
      next: claimed!.length === CLAIM_LIMIT ? now : Number.isFinite(soonest) ? soonest : null,
    }
  })
