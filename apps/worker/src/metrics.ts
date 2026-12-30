import { BadGateway, Invalid, NotFound, type Publication, TooManyRequests } from "@postjr/domain/api"
import { PLANS, TRIAL_UNREAD_NETWORKS, trialReadsMessage } from "@postjr/domain/billing"
import { ANALYTICS, nextRead, rulesFor } from "@postjr/domain/networks"
import { type Counts, type PublishError, Rejected } from "@postjr/providers/adapter"
import { Effect, Result } from "effect"
import { lapsedWorkspaces, onTrial, planOf } from "./billing.ts"
import { channelById, freshCredentials, registry } from "./channels.ts"
import { all, batch, first, run, stmt } from "./db.ts"
import { PUBLICATION_SELECT, type PublicationRow } from "./publications.ts"
import { send } from "./publisher/due.ts"
import { withChannelLease } from "./publisher/lease.ts"
import { bounded, withTokenRetry } from "./publisher/provider-call.ts"

const COLUMNS = ["views", "likes", "replies", "reposts", "quotes", "saves"] as const

/** Requests one metrics message makes before it queues itself again for what is left: each is a subrequest of the invocation. */
const MAX_REQUESTS = 20

/** Stop retrying a network read after a week of repeated failures. */
const READ_GIVE_UP_MS = 7 * 24 * 60 * 60_000

/** One stored read. A number the network did not report is null. */
export const metricRow = (publicationId: string, readAt: number, counts: Counts) =>
  stmt(
    "INSERT INTO publication_metric (publication_id, read_at, views, likes, replies, reposts, quotes, saves) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT DO NOTHING",
    publicationId, readAt, ...COLUMNS.map((c) => counts[c] ?? null),
  )

/** The reads of these copies end for good. */
const endReads = (ids: ReadonlyArray<string>) =>
  run("UPDATE publication SET metrics_due_at = NULL WHERE metrics_due_at IS NOT NULL AND id IN (SELECT value FROM json_each(?1))", JSON.stringify(ids))

/** The network said the account never gave (or took back) the permission to read: it is marked so its reads wait for a reconnect. Any other failure changes nothing. */
const markUnreadable = (channelId: string, credentialVersion: number, failure: PublishError) =>
  failure instanceof Rejected && failure.code === "read_scope_missing"
    ? run("UPDATE channel SET reads_numbers = 0 WHERE id = ?1 AND credential_version = ?2", channelId, credentialVersion)
    : Effect.void

/** A successful request that did not return a post ends its stored history and future reads. */
const endMissingPost = (id: string) => [
  stmt("DELETE FROM publication_metric WHERE publication_id = ?1", id),
  stmt("UPDATE publication SET metrics_due_at = NULL WHERE id = ?1", id),
]

/**
 * The hourly sweep: one message per channel with a copy whose read is due, found by one index lookup each. A channel that needs
 * reconnecting is left out, so its posts stay due until it is connected again; so is one that lacks the permission to read
 * (`reads_numbers`), which a reconnect gives it. D1 holds the schedule, so a lost message
 * only means the next sweep finds the same rows.
 */
export const sweepMetrics = (now: number) =>
  Effect.gen(function* () {
    const channels = yield* all<{ channel_id: string }>(
      `SELECT c.id AS channel_id FROM channel c
       WHERE EXISTS (SELECT 1 FROM publication p WHERE p.channel_id = c.id AND p.metrics_due_at <= ?1) AND c.status != 'needs_reconnect' AND c.reads_numbers = 1
         AND NOT (c.network IN (SELECT value FROM json_each(?2)) AND c.workspace_id IN (SELECT workspace_id FROM subscription WHERE status = 'trialing'))`,
      now, JSON.stringify(TRIAL_UNREAD_NETWORKS),
    )

    yield* send(channels.map((c) => ({ kind: "metrics", channelId: c.channel_id, at: now })))
  })

interface DueRow {
  readonly id: string
  readonly external_id: string | null
  readonly external_url: string | null
  readonly published_at: number | null
  readonly metrics_step: number
  readonly metrics_due_at: number
  readonly deletion: string | null
}

/**
 * Reads one channel's due posts, in the adapter's batch size, and writes what came back in one D1 batch with each post's next
 * step. A read never touches a publication's state. A failed read leaves its posts due for the next sweep. A post the network no
 * longer returns, a deleted copy, a disconnected channel and a workspace without an active plan end the reads.
 */
export const readDueMetrics = (channelId: string, at: number, lease: string) =>
  Effect.gen(function* () {
    const channel = yield* channelById(channelId)

    if (!channel || channel.status === "needs_reconnect") return

    if (channel.status === "disconnected" || (yield* lapsedWorkspaces([channel.workspace_id])).length > 0) {
      yield* run("UPDATE publication SET metrics_due_at = NULL WHERE channel_id = ?1 AND metrics_due_at <= ?2", channelId, at)

      return
    }

    // A message queued before the trial's turn: its posts stay due, and the sweep after the plan starts reads them.
    if (TRIAL_UNREAD_NETWORKS.includes(channel.network) && (yield* onTrial(channel.workspace_id))) return
    const adapter = registry.get(channel.network)
    const countsMany = adapter?.countsMany
    const countsOne = adapter?.counts

    // A network without a reader cannot answer later, so end its reads instead of retrying every sweep.
    if (!adapter || !(countsMany || countsOne)) {
      yield* run("UPDATE publication SET metrics_due_at = NULL WHERE channel_id = ?1 AND metrics_due_at <= ?2", channelId, at)

      return
    }

    // The account lacks the permission to read (a message queued before it was found out): it is not asked, and its posts stay due.
    if (channel.reads_numbers !== 1) return
    const perRequest = countsMany ? (adapter.countsManyLimit ?? 100) : 1
    const credentials = yield* freshCredentials(adapter, channel, lease)

    // A refresh that failed says nothing about the posts: they stay due.
    if (Result.isFailure(credentials)) return

    for (let request = 0; request < MAX_REQUESTS; request++) {
      const rows = yield* all<DueRow>(
        "SELECT id, external_id, external_url, published_at, metrics_step, metrics_due_at, deletion FROM publication WHERE channel_id = ?1 AND metrics_due_at <= ?2 ORDER BY metrics_due_at LIMIT ?3",
        channelId, at, perRequest,
      )

      if (rows.length === 0) return
      // What the network knows the copy by; null for a copy with nothing to read (no id, or TikTok's no public video).
      const keyOf = (r: DueRow) => (r.external_id === null ? null : adapter.readId ? adapter.readId({ externalId: r.external_id, externalUrl: r.external_url }) : r.external_id)
      const gone = rows.filter((r) => keyOf(r) === null || r.deletion === "pending" || r.deletion === "deleted")
      const readable = rows.filter((r) => !gone.includes(r))
      const ids = readable.map((r) => keyOf(r)!)

      const answer = readable.length === 0
        ? undefined
        : yield* withTokenRetry(adapter, channel.id, lease, credentials.success, (c) =>
            countsMany ? bounded(countsMany({ credentials: c, externalIds: ids })) : Effect.map(bounded(countsOne!({ credentials: c, externalId: ids[0]! })), (counts) => new Map([[ids[0]!, counts]])),
          )

      // The whole request failed: nothing is written, and the next sweep asks again.
      if (answer && Result.isFailure(answer.result)) {
        yield* markUnreadable(channel.id, channel.credential_version, answer.result.failure)

        const expired = rows.filter((row) => row.metrics_due_at <= at - READ_GIVE_UP_MS)

        if (expired.length > 0) yield* endReads(expired.map((row) => row.id))

        return
      }

      const found = answer && Result.isSuccess(answer.result) ? answer.result.success : new Map<string, Counts>()
      const readAt = Date.now()

      yield* batch([
        ...gone.map((r) => stmt("UPDATE publication SET metrics_due_at = NULL WHERE id = ?1", r.id)),
        ...readable.flatMap((r) => {
          const counts = found.get(keyOf(r)!)

          // The network does not return the post any more (deleted there, or made private): there is nothing to read again.
          if (!counts) return endMissingPost(r.id)
          const next = nextRead(channel.network, r.published_at ?? at, r.metrics_step + 1, at)

          return [
            metricRow(r.id, readAt, counts),
            stmt("UPDATE publication SET metrics_step = ?2, metrics_due_at = ?3 WHERE id = ?1 AND metrics_step = ?4", r.id, next?.step ?? r.metrics_step + 1, next?.at ?? null, r.metrics_step),
          ]
        }),
      ])
    }

    // The cap ended this message with posts still due: the next message, not a timer, carries on.
    yield* send([{ kind: "metrics", channelId, at }])
  })

const values = (counts: Counts) => ({ views: counts.views ?? null, likes: counts.likes ?? null, replies: counts.replies ?? null, reposts: counts.reposts ?? null, quotes: counts.quotes ?? null, saves: counts.saves ?? null })

/**
 * Reads one published copy now and stores it. Limited to one read per the plan's metricsRefreshMinutes, scheduled reads counted, and
 * checked under the channel lease so two requests cannot both pass. The schedule of later reads is left as it was.
 */
export const refreshMetrics = (workspaceId: string, publicationId: string) =>
  Effect.gen(function* () {
    const row = yield* first<PublicationRow>(`${PUBLICATION_SELECT} WHERE p.workspace_id = ?1 AND p.id = ?2`, workspaceId, publicationId)

    if (!row) return yield* new NotFound({ message: "Publication not found." })
    const label = rulesFor(row.network).label

    const adapter = registry.get(row.network)
    const countsMany = adapter?.countsMany
    const countsOne = adapter?.counts

    // An adapter that reads nothing here (TikTok with TIKTOK_READS off) is a network PostJr does not read.
    if (!ANALYTICS[row.network] || (adapter && !(countsMany || countsOne))) return yield* new Invalid({ message: `PostJr does not read ${label} numbers yet.` })

    if (TRIAL_UNREAD_NETWORKS.includes(row.network) && (yield* onTrial(workspaceId))) return yield* new Invalid({ message: trialReadsMessage(label) })

    if (row.state !== "published" || row.external_id === null) return yield* new Invalid({ message: "Only a published post has numbers to read." })

    if (row.deletion === "pending" || row.deletion === "deleted") return yield* new Invalid({ message: "This post was deleted from its network, so there is nothing to read." })
    const channel = (yield* channelById(row.channel_id))!

    if (channel.status !== "active") return yield* new Invalid({ message: `Reconnect ${channel.handle} to read this post's numbers.` })

    if (!adapter) return yield* new Invalid({ message: `${label} is not set up on this PostJr, so its numbers cannot be read.` })

    if (channel.reads_numbers !== 1) return yield* new Invalid({ message: `Reconnect ${label} to let PostJr read its numbers.` })
    const externalId = adapter.readId ? adapter.readId({ externalId: row.external_id, externalUrl: row.external_url }) : row.external_id

    if (externalId === null) return yield* new Invalid({ message: `${label} has no public video for this post, so there is nothing to read.` })

    return yield* withChannelLease(channel.id, (lease) =>
      Effect.gen(function* () {
        const now = Date.now()
        const last = yield* first<{ read_at: number | null }>("SELECT MAX(read_at) AS read_at FROM publication_metric WHERE publication_id = ?1", publicationId)
        const minutes = PLANS[(yield* planOf(workspaceId)).plan].metricsRefreshMinutes
        const waitMs = (last?.read_at ?? -Infinity) + minutes * 60_000 - now

        if (waitMs > 0) {
          return yield* new TooManyRequests({ message: `This post was read less than ${minutes} minutes ago. Try again later.`, retryAfter: Math.ceil(waitMs / 1000) })
        }

        const credentials = yield* freshCredentials(adapter, channel, lease)

        if (Result.isFailure(credentials)) return yield* new BadGateway({ message: `${label} refused PostJr's sign-in: ${credentials.failure.message}` })

        const answer = yield* withTokenRetry(adapter, channel.id, lease, credentials.success, (c) =>
          countsMany ? bounded(countsMany({ credentials: c, externalIds: [externalId] })) : Effect.map(bounded(countsOne!({ credentials: c, externalId })), (counts) => new Map([[externalId, counts]])),
        )

        if (Result.isFailure(answer.result)) {
          yield* markUnreadable(channel.id, channel.credential_version, answer.result.failure)

          return yield* new BadGateway({ message: `${label} did not give the numbers: ${answer.result.failure.message}` })
        }

        const counts = answer.result.success.get(externalId)

        if (!counts) {
          yield* batch(endMissingPost(publicationId))

          return yield* new Invalid({ message: `${label} no longer returns this post, so PostJr stops reading it.` })
        }

        yield* batch([metricRow(publicationId, now, counts)])

        return { readAt: now, nextReadAt: row.metrics_due_at, ...values(counts) } satisfies NonNullable<Publication["metrics"]>
      }),
    )
  }).pipe(Effect.catchTag("ChannelBusy", () => Effect.fail(new TooManyRequests({ message: "PostJr is reading this account right now. Try again in a few seconds.", retryAfter: 10 }))))
