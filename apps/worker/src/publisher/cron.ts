import { Effect } from "effect"
import { ulid } from "ulid"
import { all, run } from "../db.ts"
import { announce, arm } from "../events.ts"
import { catchUp, CHECK_GRACE_MS, claimStatement, DELETION_GRACE_MS, send } from "./due.ts"
import type { Message } from "./messages.ts"

const HOUR = 60 * 60 * 1000
/** Workspaces whose next deadline is this close get their alarm armed by the cron; longer than the cron interval. */
const REARM_HORIZON_MS = 2 * HOUR

/**
 * Claims due publications and queues one message each. `ids` limits the
 * claim to specific rows, which is how "post now" skips waiting for the
 * workspace alarm. Announcing them also arms the alarm at their lease.
 */
export const claim = (now: number, ids?: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const token = ulid()
    const { results: rows } = yield* Effect.promise(() => claimStatement(token, now, ids ? { ids } : {}).all<{ id: string; channel_id: string }>())
    yield* send(rows.map((r) => ({ kind: "publish", channelId: r.channel_id, publicationId: r.id, claimToken: token })))
    yield* announce(rows.map((r) => r.id))
  })

/**
 * Arms the alarm of every workspace with a deadline before the next cron run,
 * so a wake-up lost after a commit (a failed announce, an isolate killed
 * between the two) costs at most one cron interval.
 */
const rearm = (now: number) =>
  Effect.gen(function* () {
    const rows = yield* all<{ workspace_id: string; at: number }>(
      `SELECT workspace_id, MIN(t) AS at FROM (
         SELECT workspace_id, due_at AS t FROM publication WHERE state = 'scheduled' AND due_at < ?1
         UNION ALL SELECT workspace_id, lease_until FROM publication WHERE state IN ('claimed', 'publishing')
         UNION ALL SELECT workspace_id, next_check_at + ?2 FROM publication WHERE state = 'processing'
         UNION ALL SELECT workspace_id, deletion_requested_at + ?3 FROM publication WHERE deletion = 'pending')
       GROUP BY workspace_id`,
      now + REARM_HORIZON_MS, CHECK_GRACE_MS, DELETION_GRACE_MS,
    )
    yield* Effect.forEach(rows, (r) => arm(r.workspace_id, r.at), { concurrency: 10, discard: true })
  })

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
    const open = yield* all<{ id: string; channel_id: string }>(
      `SELECT p.id, p.channel_id FROM publication p JOIN channel c ON c.id = p.channel_id AND c.status = 'active'
       WHERE p.state = 'unconfirmed' ORDER BY p.updated_at LIMIT 25`,
    )
    yield* send([
      ...expiring.map((r): Message => ({ kind: "refresh", channelId: r.id })),
      ...stale.map((r): Message => ({ kind: "health", channelId: r.id })),
      ...open.map((r): Message => ({ kind: "reconcile", channelId: r.channel_id, publicationId: r.id })),
    ])
  })

/**
 * The Cron Trigger: the backstop behind the workspace alarms. It sweeps and
 * claims for every workspace, re-arms their alarms, and runs maintenance on
 * the hour. `now` is the trigger's scheduled time, which e2e runs set to
 * travel in time.
 */
export const tick = (now: number) =>
  Effect.gen(function* () {
    const { changed } = yield* catchUp(now)
    yield* announce(changed.map((r) => r.id))
    yield* rearm(now)
    if (new Date(now).getUTCMinutes() === 0) yield* maintenance(now)
  })
