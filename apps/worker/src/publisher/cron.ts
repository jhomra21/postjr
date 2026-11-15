import { WEBHOOK_MAX_ATTEMPTS } from "@postjr/domain/webhook"
import { Effect } from "effect"
import { ulid } from "ulid"
import { reconcileBilling } from "../billing-reconcile.ts"
import { all, run } from "../db.ts"
import { announce, arm } from "../events.ts"
import { sweepOrphanMedia } from "../media.ts"
import { reseal } from "../rotation.ts"
import { advanceSeries } from "../series.ts"
import { catchUp, CHECK_GRACE_MS, claimStatement, DELETION_GRACE_MS, HELD_SQL, send } from "./due.ts"
import type { Message } from "./messages.ts"

const HOUR = 60 * 60 * 1000

const WEBHOOK_KEEP_MS = 7 * 24 * HOUR

/** Most workspaces one maintenance run re-arms: each is a Durable Object call, and a Free invocation may make 1,000. */
const REARM_LIMIT = 500

/**
 * Claims due publications and queues one message each. `ids` limits the
 * claim to specific rows, which is how "post now" skips waiting for the
 * workspace alarm. Announcing them also arms the alarm at their lease.
 */
export const claim = (now: number, ids?: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const token = ulid()
    const { results: rows } = yield* Effect.promise(() => claimStatement(token, now, ids ? { ids } : {}).all<{ id: string; channel_id: string; workspace_id: string }>())
    yield* send(rows.map((r) => ({ kind: "publish", channelId: r.channel_id, publicationId: r.id, claimToken: token })))
    // A claimed occurrence is the cue to create the series' next one; announcing arms its alarm.
    const advanced = yield* Effect.forEach([...new Set(rows.map((r) => r.workspace_id))], (workspaceId) => advanceSeries(now, workspaceId))
    yield* announce([...rows.map((r) => r.id), ...advanced.flat().map((r) => r.id)])
  })

/**
 * Arms the alarm of every workspace with a deadline, and of every workspace
 * with an active feed already due, so a lost alarm delays a feed a day at
 * most. Deadlines are armed before they are committed, so this is a last
 * resort, and it arms posts scheduled before the alarms existed after the
 * first deploy that has them.
 */
const rearm = (now: number) =>
  Effect.gen(function* () {
    // D1 allows five SELECTs in one compound query, so webhook retries are read on their own.
    const [posts, webhooks] = yield* Effect.all([
      all<{ workspace_id: string; at: number }>(
        `SELECT workspace_id, MIN(t) AS at FROM (
           SELECT workspace_id, due_at AS t FROM publication WHERE state = 'scheduled' AND NOT ${HELD_SQL}
           UNION ALL SELECT workspace_id, lease_until FROM publication WHERE state IN ('claimed', 'publishing')
           UNION ALL SELECT workspace_id, next_check_at + ?1 FROM publication WHERE state = 'processing'
           UNION ALL SELECT workspace_id, deletion_requested_at + ?2 FROM publication WHERE deletion = 'pending'
           UNION ALL SELECT workspace_id, next_check_at FROM feed WHERE status = 'active' AND next_check_at <= ?3)
         GROUP BY workspace_id ORDER BY at LIMIT ${REARM_LIMIT}`,
        CHECK_GRACE_MS, DELETION_GRACE_MS, now,
      ),
      all<{ workspace_id: string; at: number }>(
        `SELECT workspace_id, MIN(next_attempt_at) AS at FROM webhook_delivery WHERE state = 'pending' AND attempt_count < ${WEBHOOK_MAX_ATTEMPTS}
         GROUP BY workspace_id ORDER BY at LIMIT ${REARM_LIMIT}`,
      ),
    ])

    const earliest = new Map<string, number>()

    for (const r of [...posts, ...webhooks]) earliest.set(r.workspace_id, Math.min(r.at, earliest.get(r.workspace_id) ?? r.at))

    if (posts.length === REARM_LIMIT || webhooks.length === REARM_LIMIT) console.warn(`re-armed only the ${REARM_LIMIT} workspaces with the earliest deadlines`)
    yield* Effect.forEach(earliest, ([workspaceId, at]) => arm(workspaceId, at), { concurrency: 10, discard: true })
  })

const SWEEP_EVERY_MS = 7 * 24 * HOUR

/**
 * The orphan media sweep reads every post and publication, so it runs weekly: the first daily run at least a
 * week after the last. The claim moves the recorded time forward in one statement, so a repeated or concurrent
 * run finds the task not due and the sweep never runs twice in a week. A failed sweep puts the record back to
 * never, so tomorrow's run tries again instead of the week passing without one.
 */
const sweepIfDue = (now: number) =>
  Effect.gen(function* () {
    const claimed = yield* all<{ name: string }>(
      `INSERT INTO maintenance_task (name, last_run_at) VALUES ('media_sweep', ?1)
       ON CONFLICT (name) DO UPDATE SET last_run_at = ?1 WHERE last_run_at <= ?1 - ${SWEEP_EVERY_MS} RETURNING name`,
      now,
    )

    if (claimed.length === 0) return
    yield* sweepOrphanMedia(now).pipe(Effect.onError(() => run("UPDATE maintenance_task SET last_run_at = 0 WHERE name = 'media_sweep'").pipe(Effect.ignore)))
  })

const maintenance = (now: number) =>
  Effect.gen(function* () {
    yield* run("DELETE FROM oauth_state WHERE expires_at < ?1", now)
    yield* run("DELETE FROM review_hit WHERE slot < ?1", now - HOUR)
    // A delivery's last answer is shown on its endpoint; the row itself is only kept long enough to dedupe a repeated announcement.
    yield* run("DELETE FROM webhook_delivery WHERE created_at < ?1", now - WEBHOOK_KEEP_MS)

    const expiring = yield* all<{ id: string }>(
      "SELECT id FROM channel WHERE status = 'active' AND access_expires_at IS NOT NULL AND access_expires_at < ?1",
      // Runs daily. A week ahead gives a 60-day Meta token seven daily chances to
      // refresh before it dies, while short-lived ones (Bluesky's hours) are
      // refreshed every day; Meta refuses to refresh a token less than a day old,
      // and a just-connected one has 60 days left, so it is not tried.
      now + 7 * 24 * HOUR,
    )

    const stale = yield* all<{ id: string }>(
      "SELECT id FROM channel WHERE status = 'active' AND (last_checked_at IS NULL OR last_checked_at < ?1)",
      // A little under a day, so a channel checked by yesterday's run is checked again today.
      now - 23 * HOUR,
    )

    const open = yield* all<{ id: string; channel_id: string }>(
      `SELECT p.id, p.channel_id FROM publication p JOIN channel c ON c.id = p.channel_id AND c.status = 'active'
       WHERE p.state = 'unconfirmed' ORDER BY p.updated_at LIMIT 100`,
    )

    yield* send([
      ...expiring.map((r): Message => ({ kind: "refresh", channelId: r.id })),
      ...stale.map((r): Message => ({ kind: "health", channelId: r.id })),
      ...open.map((r): Message => ({ kind: "reconcile", channelId: r.channel_id, publicationId: r.id })),
    ])

    yield* sweepIfDue(now).pipe(Effect.catchCause((cause) => Effect.sync(() => console.error("Orphan media sweep failed", cause))))

    yield* reconcileBilling(now).pipe(Effect.catchCause((cause) => Effect.sync(() => console.error("Billing reconcile failed", cause))))

    // Last, so a failed re-seal never costs the day's refreshes and checks.
    yield* reseal.pipe(Effect.catchCause((cause) => Effect.sync(() => console.error("Master key rotation failed", cause))))
  })

/**
 * A scheduled run. `now` is its scheduled time, which e2e runs set to travel
 * in time; those runs only catch up. The daily Cron Trigger also re-arms
 * every workspace and does maintenance.
 */
export const tick = (now: number, { maintain }: { readonly maintain: boolean }) =>
  Effect.gen(function* () {
    const { changed } = yield* catchUp(now)
    yield* announce(changed.map((r) => r.id))

    if (!maintain) return
    yield* rearm(now)
    yield* maintenance(now)
  })
