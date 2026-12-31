import { NotFound, type Series } from "@postjr/domain/api"
import { Effect } from "effect"
import { ulid } from "ulid"
import { all, first, stmt } from "./db.ts"
import { env } from "./env.ts"
import { announce } from "./events.ts"
import { CANCEL_SQL, NOT_STARTED_SQL } from "./publisher/held.ts"
import { ruleOf, type SeriesRow, WAITING_POSTS } from "./series.ts"

const SERIES_SELECT = `SELECT s.*,
    (SELECT MIN(due_at) FROM publication WHERE post_id = s.last_post_id AND state = 'scheduled') AS next_at,
    coalesce(s.channel_ids_json, (SELECT json_group_array(DISTINCT channel_id) FROM publication WHERE post_id = s.last_post_id)) AS channel_ids
  FROM series s`

type SeriesView = SeriesRow & { readonly next_at: number | null; readonly channel_ids: string }

const toSeries = (r: SeriesView): Series => ({
  id: r.id,
  state: r.state,
  rule: ruleOf(r.rule_json),
  postId: r.last_post_id,
  createdCount: r.created_count,
  nextAt: r.state === "active" ? r.next_at : null,
  // SAFETY: channel_ids_json and json_group_array both hold a JSON array of channel ids.
  channelIds: JSON.parse(r.channel_ids) as Array<string>,
  stopReason: r.stop_reason,
  createdAt: r.created_at,
})

export const listSeries = (workspaceId: string) =>
  Effect.map(
    all<SeriesView>(`${SERIES_SELECT} WHERE s.workspace_id = ?1 ORDER BY (s.state = 'active') DESC, s.created_at DESC, s.id DESC LIMIT 200`, workspaceId),
    (rows) => rows.map(toSeries),
  )

const getSeries = (workspaceId: string, id: string) =>
  first<SeriesView>(`${SERIES_SELECT} WHERE s.workspace_id = ?1 AND s.id = ?2`, workspaceId, id).pipe(
    Effect.flatMap((row) => (row ? Effect.succeed(toSeries(row)) : Effect.fail(new NotFound({ message: "Series not found." })))),
  )

/** Ends the series and its occurrences that have not started. A save of one of those posts already under way must not undo it, so their tokens change too. */
export const cancelSeries = (workspaceId: string, id: string) =>
  Effect.gen(function* () {
    yield* getSeries(workspaceId, id)
    const now = Date.now()

    const [, cancelled] = yield* Effect.promise(() =>
      env.DB.batch<{ id: string }>([
        // First, while the series is still active.
        stmt(`UPDATE post SET mutation_key = NULL, mutation_token = ?2 WHERE id IN (SELECT last_post_id FROM series WHERE id = ?1 AND state = 'active' UNION ALL ${WAITING_POSTS})`, id, ulid()),
        stmt(`${CANCEL_SQL}, updated_at = ?2 WHERE ${NOT_STARTED_SQL} AND post_id IN (SELECT id FROM post WHERE series_id = ?1) RETURNING id`, id, now),
        stmt("UPDATE series SET state = 'cancelled', updated_at = ?2 WHERE id = ?1 AND state = 'active'", id, now),
      ]),
    )

    yield* announce(cancelled!.results.map((r) => r.id))

    return yield* getSeries(workspaceId, id)
  })
