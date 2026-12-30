import { YOUTUBE_STATS_KEEP_MS } from "@postjr/domain/networks"
import { Array as Arr, Effect } from "effect"
import { ulid } from "ulid"
import { staleSubscriptions } from "../billing-reconcile.ts"
import { purgeStaleChannels } from "../channels.ts"
import { all, run } from "../db.ts"
import { announce } from "../events.ts"
import { sweepableWorkspaces } from "../media.ts"
import { sweepMetrics } from "../metrics.ts"
import { deadTokensSql, deleteTokensSql, TOKEN_CLEANUP_LIMIT, type TokenCleanup, tokenCleanups } from "../oauth-token-cleanup.ts"
import { reseal } from "../rotation.ts"
import { advanceSeries } from "../series.ts"
import { ensureTelegramWebhook } from "../telegram.ts"
import { catchUp, claimStatement, feedDeadlines, publicationDeadlines, send, webhookDeadlines } from "./due.ts"
import type { Message } from "./messages.ts"

const HOUR = 60 * 60 * 1000

const WEBHOOK_KEEP_MS = 7 * 24 * HOUR

/** Workspaces one message re-arms: each is a Durable Object call, and one consumer invocation takes a few messages. At about 45 bytes each, a full sendBatch (QUEUE_BATCH) stays under the 256 KB Queues accepts. */
const REARM_CHUNK = 40

/** Workspaces one message sweeps or compares with Stripe, and how many such messages are delivered a second: 10 workspaces a second, which leaves D1 and Stripe free for everything else. */
const WORKSPACE_CHUNK = 5
const CHUNKS_PER_SECOND = 2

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
 * Queues arming the alarm of every workspace with a deadline, and of every workspace
 * with an active feed already due, so a lost alarm delays a feed a day at
 * most. Deadlines are armed before they are committed, so this is a last
 * resort, and it arms posts scheduled before the alarms existed after the
 * first deploy that has them.
 */
const rearm = () =>
  Effect.gen(function* () {
    // D1 allows five SELECTs in one compound query, so the publications' four are read apart from the rest.
    const [posts, others] = yield* Effect.all([
      all<{ workspace_id: string; at: number }>(`SELECT workspace_id, MIN(t) AS at FROM (${publicationDeadlines(false)}) GROUP BY workspace_id`),
      all<{ workspace_id: string; at: number }>(`SELECT workspace_id, MIN(t) AS at FROM (${feedDeadlines(false)} UNION ALL ${webhookDeadlines(false)}) GROUP BY workspace_id`),
    ])

    const soonest = new Map<string, number>()

    for (const r of [...posts, ...others]) soonest.set(r.workspace_id, Math.min(r.at, soonest.get(r.workspace_id) ?? r.at))

    // The earliest deadlines first.
    yield* send(Arr.chunksOf([...soonest].sort((a, b) => a[1] - b[1]), REARM_CHUNK).map((alarms): Message => ({ kind: "rearm", alarms })))
  })

const sendByWorkspace = (kind: "reconcile_billing" | "sweep_media", ids: ReadonlyArray<string>, at: number) =>
  send(Arr.chunksOf(ids, WORKSPACE_CHUNK).map((workspaceIds): Message => ({ kind, workspaceIds, at })), CHUNKS_PER_SECOND)

const SWEEP_EVERY_MS = 7 * 24 * HOUR

/**
 * The orphan media sweep reads every post and publication, so it runs weekly: the first daily run at least a
 * week after the last. The claim moves the recorded time forward in one statement, so a repeated or concurrent
 * run finds the task not due and the sweep is never queued twice in a week. A run that could not queue it puts
 * the record back to never, so tomorrow's run tries again instead of the week passing without one; once queued,
 * the queue retries what fails.
 */
const sweepIfDue = (now: number) =>
  Effect.gen(function* () {
    const claimed = yield* all<{ name: string }>(
      `INSERT INTO maintenance_task (name, last_run_at) VALUES ('media_sweep', ?1)
       ON CONFLICT (name) DO UPDATE SET last_run_at = ?1 WHERE last_run_at <= ?1 - ${SWEEP_EVERY_MS} RETURNING name`,
      now,
    )

    if (claimed.length === 0) return
    yield* Effect.flatMap(sweepableWorkspaces(now), (ids) => sendByWorkspace("sweep_media", ids, now)).pipe(Effect.onError(() => run("UPDATE maintenance_task SET last_run_at = 0 WHERE name = 'media_sweep'").pipe(Effect.ignore)))
  })

/** Every token renewal leaves a dead access and refresh token behind; see oauth-token-cleanup.ts for which of them may go. */
const deleteDeadTokens = (cleanup: TokenCleanup) =>
  Effect.gen(function* () {
    const chunks = yield* all<{ pairs: string; n: number }>(deadTokensSql(cleanup), ...cleanup.cutoffs)

    // One statement at a time, so requests get their turn on D1 between chunks.
    yield* Effect.forEach(chunks, ({ pairs }) => run(deleteTokensSql(cleanup), ...cleanup.cutoffs, pairs), { discard: true })

    if (chunks.reduce((sum, { n }) => sum + n, 0) === TOKEN_CLEANUP_LIMIT) console.warn(`deleted only the ${TOKEN_CLEANUP_LIMIT} oldest dead rows of ${cleanup.table}`)
  })

/** Runs one step of a scheduled run on its own: a failure is logged and the steps after it still run. */
const step = <A, E, R>(name: string, work: Effect.Effect<A, E, R>) =>
  work.pipe(Effect.catchCause((cause) => Effect.sync(() => console.error(`Scheduled step failed: ${name}`, cause))))

const maintenance = (now: number) =>
  Effect.gen(function* () {
    // The queue-sending step first, so nothing below costs the day's refreshes and checks.
    yield* step(
      "queue token refreshes and health checks",
      Effect.gen(function* () {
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

        yield* send([
          ...expiring.map((r): Message => ({ kind: "refresh", channelId: r.id })),
          ...stale.map((r): Message => ({ kind: "health", channelId: r.id })),
        ])
      }),
    )

    // YouTube's developer policies give 30 days to erase a channel's data once Google refuses its grant; posts stay.
    yield* step("erase YouTube accounts not reconnected in 30 days", Effect.flatMap(purgeStaleChannels(now), (ended) => announce(ended)))
    // YouTube's developer policies allow a YouTube statistic to be kept 30 days; both deletes walk the primary keys of YouTube's rows only.
    yield* step(
      "delete YouTube numbers older than 30 days",
      Effect.gen(function* () {
        yield* run(
          "DELETE FROM publication_metric WHERE read_at < ?1 AND publication_id IN (SELECT p.id FROM publication p JOIN channel c ON c.id = p.channel_id WHERE c.network = 'youtube')",
          now - YOUTUBE_STATS_KEEP_MS,
        )

        yield* run(
          "DELETE FROM channel_daily WHERE day < ?1 AND channel_id IN (SELECT id FROM channel WHERE network = 'youtube')",
          new Date(now - YOUTUBE_STATS_KEEP_MS).toISOString().slice(0, 10),
        )
      }),
    )
    yield* step("delete expired OAuth states", run("DELETE FROM oauth_state WHERE expires_at < ?1", now))
    yield* step("delete old review rate-limit slots", run("DELETE FROM review_hit WHERE slot < ?1", now - HOUR))
    // A delivery's last answer is shown on its endpoint; the row itself is only kept long enough to dedupe a repeated announcement.
    yield* step("delete old webhook deliveries", run("DELETE FROM webhook_delivery WHERE created_at < ?1", now - WEBHOOK_KEEP_MS))
    // The webhook's messages are only for finding a post whose answer was lost, minutes to hours later; a week is plenty.
    yield* step("delete old Telegram messages", run("DELETE FROM telegram_post WHERE posted_at < ?1", now - 7 * 24 * HOUR))
    yield* step("point Telegram's webhook at this instance", ensureTelegramWebhook)
    yield* step("orphan media sweep", sweepIfDue(now))
    yield* step("billing reconcile", Effect.flatMap(staleSubscriptions(now), (rows) => sendByWorkspace("reconcile_billing", rows.map((r) => r.workspace_id), now)))

    // Near the end, since a backlog is the run's largest number of writes.
    for (const cleanup of tokenCleanups(now)) yield* step(`delete dead rows of ${cleanup.table}`, deleteDeadTokens(cleanup))

    // Last, so a failed re-seal never costs the rest.
    yield* step("master key rotation", reseal)
  })

/**
 * A scheduled run. `now` is its scheduled time, which e2e runs set to travel
 * in time; those runs only catch up. The daily Cron Trigger also re-arms
 * every workspace and does maintenance. Each step runs on its own: one that fails is logged and the next still runs.
 */
export const tick = (now: number, { maintain, metrics = false }: { readonly maintain: boolean; readonly metrics?: boolean }) =>
  Effect.gen(function* () {
    yield* step("catch up", Effect.flatMap(catchUp(now), ({ changed }) => announce(changed.map((r) => r.id))))

    // The hourly run only queues reads of posts' numbers; they never wait on, or hold up, publishing.
    if (metrics) yield* step("queue due metric reads", sweepMetrics(now))

    if (!maintain) return
    yield* step("re-arm workspaces", rearm())
    yield* maintenance(now)
  })
