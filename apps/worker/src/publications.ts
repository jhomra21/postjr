import { Conflict, Invalid, NotFound, type Publication, PUBLICATIONS_PAGE } from "@j-post/domain/api"
import { CANNOT_DELETE, cannotDeleteMessage, type Network, type PostSettings } from "@j-post/domain/networks"
import { type DeletionState, InFlightStates } from "@j-post/domain/publication"
import { Array as Arr, Effect } from "effect"
import { decodeCursor, pageOf } from "./cursor.ts"
import { all, first, run } from "./db.ts"
import { env } from "./env.ts"
import { announce, armBefore } from "./events.ts"
import { DELETION_GRACE_MS } from "./publisher/due.ts"
import type { SnapshotImage, SnapshotVideo } from "./media.ts"

export interface PublicationRow {
  readonly id: string
  readonly workspace_id: string
  readonly post_id: string
  readonly channel_id: string
  readonly network: Publication["network"]
  readonly handle: string
  readonly revision: number
  readonly snapshot_json: string
  readonly due_at: number
  readonly state: Publication["state"]
  readonly claim_token: string | null
  readonly lease_until: number | null
  readonly attempt_count: number
  readonly check_count: number
  readonly give_up_at: number | null
  readonly processing_phase: "media" | "post" | null
  readonly external_id: string | null
  readonly external_url: string | null
  readonly deletion: DeletionState | null
  readonly error_code: string | null
  readonly error_message: string | null
  readonly updated_at: number
}

export interface Snapshot {
  readonly text: string
  readonly images: ReadonlyArray<SnapshotImage>
  /** Absent in snapshots written before video support. */
  readonly video?: SnapshotVideo
  /** Absent in snapshots written before per-network settings. */
  readonly settings?: PostSettings
}

// SAFETY: snapshot_json is written only by the scheduler (posts.ts) with JSON.stringify of a Snapshot.
export const snapshotOf = (row: Pick<PublicationRow, "snapshot_json">) => JSON.parse(row.snapshot_json) as Snapshot

export const PUBLICATION_SELECT =
  "SELECT p.*, c.network, c.handle FROM publication p JOIN channel c ON c.id = p.channel_id"

export const toPublication = (r: PublicationRow): Publication => ({
  id: r.id,
  postId: r.post_id,
  channelId: r.channel_id,
  network: r.network,
  handle: r.handle,
  revision: r.revision,
  text: snapshotOf(r).text,
  dueAt: r.due_at,
  state: r.state,
  deletion: r.deletion,
  attemptCount: r.attempt_count,
  externalId: r.external_id,
  externalUrl: r.external_url,
  errorCode: r.error_code,
  errorMessage: r.error_message,
  updatedAt: r.updated_at,
})

/** One page of a workspace's publications, newest due time first. `state` is one state or several separated by commas. */
export const listPublications = (
  workspaceId: string,
  q: { readonly state?: string | undefined; readonly channelId?: string | undefined; readonly from?: number | undefined; readonly to?: number | undefined; readonly limit?: number | undefined; readonly offset?: number | undefined; readonly cursor?: string | undefined },
) =>
  Effect.gen(function* () {
    const after = yield* decodeCursor(q.cursor)
    // SQLite reads a negative LIMIT as no limit.
    const limit = Math.max(1, Math.min(q.limit ?? PUBLICATIONS_PAGE.default, PUBLICATIONS_PAGE.max))

    // One row more than the page shows whether another follows.
    const rows = yield* all<PublicationRow>(
      `${PUBLICATION_SELECT} WHERE p.workspace_id = ?1
         AND (?2 IS NULL OR p.state IN (SELECT value FROM json_each(?2)))
         AND (?3 IS NULL OR p.channel_id = ?3)
         AND (?4 IS NULL OR p.due_at >= ?4)
         AND (?5 IS NULL OR p.due_at < ?5)
         ${after ? "AND (p.due_at, p.id) < (?8, ?9)" : ""}
       ORDER BY p.due_at DESC, p.id DESC LIMIT ?6 OFFSET ?7`,
      workspaceId, q.state ? JSON.stringify(q.state.split(",")) : null, q.channelId ?? null, q.from ?? null, q.to ?? null,
      limit + 1, Math.max(0, q.offset ?? 0), ...(after ? [after.time, after.id] : []),
    )

    const { page, announce } = pageOf(rows, limit, (row) => row.due_at)
    yield* announce

    return page.map(toPublication)
  })

const getPublication = (workspaceId: string, id: string) =>
  first<PublicationRow>(`${PUBLICATION_SELECT} WHERE p.workspace_id = ?1 AND p.id = ?2`, workspaceId, id).pipe(
    Effect.flatMap((row) => row ? Effect.succeed(toPublication(row)) : Effect.fail(new NotFound({ message: "Publication not found." }))),
  )

export const getPublicationDetail = (workspaceId: string, id: string) =>
  Effect.gen(function* () {
    const publication = yield* getPublication(workspaceId, id)

    const attempts = yield* all<{
      id: string
      started_at: number
      finished_at: number | null
      outcome: string | null
      http_status: number | null
      provider_code: string | null
      detail: string | null
    }>("SELECT * FROM publish_attempt WHERE publication_id = ?1 ORDER BY started_at", id)

    return {
      ...publication,
      attempts: attempts.map((a) => ({
        id: a.id,
        startedAt: a.started_at,
        finishedAt: a.finished_at,
        outcome: a.outcome,
        httpStatus: a.http_status,
        providerCode: a.provider_code,
        detail: a.detail,
      })),
    }
  })

/** On a network whose API cannot delete posts (CANNOT_DELETE). */
const ON_UNDELETABLE = `channel_id IN (SELECT id FROM channel WHERE network IN (${[...CANNOT_DELETE].map((n) => `'${n}'`).join(",")}))`

/** A publication J-Post can ask its network to delete: live there, not already deleted or being deleted, and on a network that can delete. */
const DELETABLE = `state = 'published' AND external_id IS NOT NULL AND (deletion IS NULL OR deletion = 'failed') AND NOT ${ON_UNDELETABLE}`

/** InFlightStates as the list inside `state IN (...)`. */
export const IN_FLIGHT_SQL = [...InFlightStates].map((s) => `'${s}'`).join(", ")

/** The networks of these publications, to explain why one cannot be deleted. */
const networksOf = (workspaceId: string, ids: ReadonlyArray<string>) =>
  Effect.map(
    all<{ id: string; network: Network }>(
      "SELECT p.id, c.network FROM publication p JOIN channel c ON c.id = p.channel_id WHERE p.workspace_id = ?1 AND p.id IN (SELECT value FROM json_each(?2))",
      workspaceId, JSON.stringify(ids),
    ),
    (rows) => new Map(rows.map((r) => [r.id, r.network])),
  )

/** Most ids one request may name: a queue sendBatch takes 100 messages. */
export const MAX_BATCH = 100

/**
 * Asks the networks to delete these publications, however many: one guarded
 * UPDATE, then queue batches of MAX_BATCH. Returns the ids now pending; the rest were not
 * deletable (not found, not published, or already deleted or being deleted).
 */
export const requestDeletions = (workspaceId: string, publicationIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (publicationIds.length === 0) return new Set<string>()
    const now = Date.now()
    // A deletion whose message is lost fails after the grace period; arm that wake-up before committing.
    yield* armBefore(workspaceId, now + DELETION_GRACE_MS)

    const rows = yield* all<{ id: string; channel_id: string }>(
      `UPDATE publication SET deletion = 'pending', deletion_requested_at = ?3, error_code = NULL, error_message = NULL, updated_at = ?3
       WHERE id IN (SELECT value FROM json_each(?2)) AND workspace_id = ?1 AND ${DELETABLE}
       RETURNING id, channel_id`,
      workspaceId, JSON.stringify(publicationIds), now,
    )

    if (rows.length > 0) {
      const messages = rows.map((r) => ({ body: { kind: "delete" as const, channelId: r.channel_id, publicationId: r.id } }))
      yield* Effect.forEach(
        Arr.chunksOf(messages, MAX_BATCH),
        (chunk) => Effect.promise(() => env.PUBLISH_QUEUE.sendBatch(chunk)),
        { discard: true },
      )
      yield* announce(rows.map((r) => r.id))
    }

    return new Set(rows.map((r) => r.id))
  })

export const requestDeletion = (workspaceId: string, publicationId: string) =>
  Effect.gen(function* () {
    if ((yield* requestDeletions(workspaceId, [publicationId])).size === 1) return
    const network = (yield* networksOf(workspaceId, [publicationId])).get(publicationId)

    if (!network) return yield* new NotFound({ message: "Publication not found." })

    return yield* new Conflict({ message: CANNOT_DELETE.has(network) ? cannotDeleteMessage(network) : "Only a published post that is not already deleted can be deleted." })
  })

/**
 * Records that the owner deleted a copy by hand, on a network whose API
 * cannot delete posts. The copy then no longer keeps its J-Post post.
 */
export const markDeleted = (workspaceId: string, publicationId: string) =>
  Effect.gen(function* () {
    const now = Date.now()

    const changed = yield* run(
      `UPDATE publication SET deletion = 'deleted', error_code = NULL, error_message = NULL, updated_at = ?3
       WHERE id = ?1 AND workspace_id = ?2 AND state = 'published' AND (deletion IS NULL OR deletion = 'failed') AND ${ON_UNDELETABLE}`,
      publicationId, workspaceId, now,
    )

    if (changed === 0) {
      yield* getPublication(workspaceId, publicationId)

      return yield* new Conflict({ message: "Only a published copy on a network that cannot delete posts, and not marked deleted yet, can be marked deleted." })
    }

    yield* announce([publicationId])

    return yield* getPublicationDetail(workspaceId, publicationId)
  })

/**
 * Deletes from the networks every publication named, plus every live copy of
 * every post named. The J-Post posts stay; DELETE them separately, or use
 * POST /v1/posts/delete with fromNetworks.
 */
export const deleteFromNetworks = (workspaceId: string, input: { readonly publicationIds?: ReadonlyArray<string> | undefined; readonly postIds?: ReadonlyArray<string> | undefined }) =>
  Effect.gen(function* () {
    const named = [...new Set(input.publicationIds ?? [])]

    const ofPosts = (input.postIds ?? []).length === 0 ? [] : (yield* all<{ id: string }>(
      `SELECT id FROM publication WHERE workspace_id = ?1 AND post_id IN (SELECT value FROM json_each(?2)) AND ${DELETABLE} ORDER BY due_at`,
      workspaceId, JSON.stringify(input.postIds),
    )).map((r) => r.id)

    const ids = [...new Set([...named, ...ofPosts])]

    if (ids.length > MAX_BATCH) return yield* new Invalid({ message: `Name at most ${MAX_BATCH} publications at once.` })
    const pending = yield* requestDeletions(workspaceId, ids)
    const skipped = ids.filter((id) => !pending.has(id))
    const networks = skipped.length === 0 ? new Map<string, Network>() : yield* networksOf(workspaceId, skipped)

    const why = (id: string) => {
      const network = networks.get(id)

      return network && CANNOT_DELETE.has(network) ? cannotDeleteMessage(network) : "Not found, not published, or already deleted or being deleted."
    }

    return {
      results: ids.map((id) =>
        pending.has(id) ? { publicationId: id, status: "pending" as const } : { publicationId: id, status: "skipped" as const, message: why(id) },
      ),
    }
  })
