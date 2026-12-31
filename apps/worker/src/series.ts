import type { Series } from "@postjr/domain/api"
import { nextOccurrence, type RepeatRule } from "@postjr/domain/recurrence"
import { Effect } from "effect"
import { ulid } from "ulid"
import { TRIAL_POSTS_MESSAGE, TRIAL_POSTS_PER_DAY } from "@postjr/domain/billing"
import { lapsedWorkspaces, postCaps, trialOf } from "./billing.ts"
import { trialDayCopies } from "./post-limits.ts"
import { all, stmt } from "./db.ts"
import { env } from "./env.ts"
import type { ChangedRow } from "./publisher/due.ts"
import { CANCEL_SQL, HELD_SQL, NOT_STARTED_SQL } from "./publisher/held.ts"

export interface SeriesRow {
  readonly id: string
  readonly workspace_id: string
  readonly rule_json: string
  readonly state: Series["state"]
  readonly created_count: number
  readonly last_at: number
  readonly last_post_id: string
  /** The accounts the next occurrence goes to; NULL on a row from before the column (migration 0067). */
  readonly channel_ids_json: string | null
  readonly stop_reason: string | null
  readonly created_at: number
}

// SAFETY: rule_json is written only by posts.ts with JSON.stringify of a schema-checked RepeatRule.
export const ruleOf = (json: string) => JSON.parse(json) as RepeatRule

/** Most series one pass advances; the rest wait for the next alarm or cron run. */
const ADVANCE_LIMIT = 50

/** A publication created by an advance, with the columns an alarm needs to announce it and read its deadline. */
type Created = ChangedRow & { readonly due_at: number; readonly channel_id: string }

const stop = (row: SeriesRow, state: "ended" | "stopped", reason: string | null) =>
  stmt("UPDATE series SET state = ?3, stop_reason = ?4, updated_at = ?5 WHERE id = ?1 AND created_count = ?2 AND state = 'active'", row.id, row.created_count, state, reason, Date.now())

/**
 * An active series with nothing waiting, `s` being its row. A scheduled copy keeps the series waiting, except one that is held for approval
 * and past its time: it is not going out on its own, so the series goes on, and one overdue held copy at most is left behind each time.
 */
const readyAt = (now: number) => `s.state = 'active' AND NOT EXISTS (
  SELECT 1 FROM publication WHERE post_id = s.last_post_id AND state = 'scheduled' AND NOT (due_at <= ${Math.trunc(now)} AND ${HELD_SQL}))`

/**
 * The statements that create occurrence `row.created_count` of a series: a copy of
 * the newest occurrence's post, variants and each account's latest snapshot, due at
 * `due`. Every one after the post insert is fenced on that insert having won the
 * unique (series_id, series_index), so two advances that race create one occurrence.
 * The snapshots are read here, with the post: an edit may have changed both since the accounts were read, and a disconnect the accounts.
 * With no account left nothing is made, and the next pass stops the series. Nor is anything made when a save has since put the newest
 * occurrence back to waiting, or changed the series' accounts: `ready` is asked again, and a later pass starts from what the save left.
 */
const occurrence = (row: SeriesRow, due: number, channelIds: ReadonlyArray<string>, ready: string) => {
  const postId = ulid()
  const now = Date.now()
  const created = "EXISTS (SELECT 1 FROM post WHERE id = ?1)"

  return [
    stmt(
      // The approval gate and the decision carry over: an approved series stays approved until it is edited.
      `INSERT INTO post (id, workspace_id, body, media_json, canvas_json, channel_ids_json, revision, created_at, updated_at, mutation_key, mutation_token, notes_json, attached_notes_json, thread_json, needs_approval, review_state, series_id, series_index, shorten_links)
       SELECT ?1, workspace_id, body, media_json, canvas_json, channel_ids_json, 1, ?2, ?2, NULL, ?3, notes_json, attached_notes_json, thread_json, needs_approval, review_state, ?4, ?5, shorten_links FROM post
       WHERE id = ?6 AND EXISTS (SELECT 1 FROM series s WHERE s.id = ?4 AND s.created_count = ?5 AND s.channel_ids_json IS ?8 AND ${ready})
         AND EXISTS (SELECT 1 FROM channel WHERE id IN (SELECT value FROM json_each(?7)) AND status <> 'disconnected') ON CONFLICT DO NOTHING`,
      postId, now, ulid(), row.id, row.created_count, row.last_post_id, JSON.stringify(channelIds), row.channel_ids_json,
    ),
    stmt(`INSERT INTO post_variant (post_id, channel_id, body, media_json, settings_json) SELECT ?1, channel_id, body, media_json, settings_json FROM post_variant WHERE post_id = ?2 AND ${created}`, postId, row.last_post_id),
    ...channelIds.map((channelId) =>
      stmt(
        `INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, created_at, updated_at)
         SELECT ?2, workspace_id, ?1, channel_id, 1, snapshot_json, ?4, 'scheduled', ?5, ?5 FROM publication
         WHERE post_id = ?3 AND channel_id = ?6 AND ${created} AND EXISTS (SELECT 1 FROM channel WHERE id = ?6 AND status <> 'disconnected')
         ORDER BY created_at DESC, id DESC LIMIT 1
         RETURNING id, workspace_id, channel_id, post_id, state, updated_at, due_at`,
        postId, ulid(), row.last_post_id, due, now, channelId,
      )),
    stmt(
      // The accounts that got a copy are the series' from here on: one that was disconnected does not return by itself.
      `UPDATE series SET created_count = created_count + 1, last_at = ?2, last_post_id = ?3, updated_at = ?4, channel_ids_json = (SELECT json_group_array(channel_id) FROM publication WHERE post_id = ?3)
       WHERE id = ?1 AND created_count = ?5 AND state = 'active' AND EXISTS (SELECT 1 FROM post WHERE id = ?3)`,
      row.id, due, postId, now, row.created_count,
    ),
  ]
}

/** The accounts of the series that its newest occurrence has a copy to repeat for, without those disconnected since. */
const accountsOf = (row: SeriesRow) =>
  Effect.map(
    all<{ channel_id: string }>(
      `SELECT DISTINCT p.channel_id FROM publication p JOIN channel c ON c.id = p.channel_id AND c.status <> 'disconnected'
       WHERE p.post_id = ?1 AND (?2 IS NULL OR p.channel_id IN (SELECT value FROM json_each(?2)))`,
      row.last_post_id, row.channel_ids_json,
    ),
    (rows) => rows.map((r) => r.channel_id),
  )

/**
 * Keeps the accounts of the series whose newest occurrence a save has just scheduled in step with it, in the save's batch; a no-op for any
 * other post. An edit names every account the post is for (`replace`). A schedule names only the copies it plans and leaves the others
 * waiting, so it adds accounts and takes none out.
 */
export const setSeriesAccounts = (save: { readonly seriesId: string | null; readonly postId: string; readonly token: string; readonly channelIds: ReadonlyArray<string>; readonly replace: boolean }) => {
  if (save.seriesId === null) return []

  const [list, changes] = save.replace
    ? ["?4", "channel_ids_json IS NOT ?4"]
    : [
        "(SELECT json_group_array(value) FROM (SELECT value FROM json_each(channel_ids_json) UNION SELECT value FROM json_each(?4)))",
        // A row without the list already goes to every account the post has a copy for.
        "channel_ids_json IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(?4) WHERE value NOT IN (SELECT value FROM json_each(channel_ids_json)))",
      ]

  return [stmt(
    `UPDATE series SET channel_ids_json = ${list} WHERE id = ?1 AND last_post_id = ?2 AND state = 'active' AND ${changes} AND EXISTS (SELECT 1 FROM post WHERE id = ?2 AND mutation_token = ?3)`,
    save.seriesId, save.postId, save.token, JSON.stringify(save.channelIds),
  )]
}

/**
 * Keeps every active series one occurrence ahead: a series whose newest
 * occurrence has no scheduled copy (it was claimed, finished or cancelled) gets
 * the next one, due at the first match of its rule after the later of that
 * occurrence's nominal time and now, so downtime skips missed departures instead of
 * publishing them in a burst. A workspace whose plan does not allow scheduling
 * gets no new occurrence; its series wait, and the first pass after the plan
 * returns creates the next one. Safe to run any number of times at once.
 * Returns the publications it created.
 */
export const advanceSeries = (now: number, workspaceId?: string) =>
  Effect.gen(function* () {
    const ready = readyAt(now)
    const found = `${ready} ${workspaceId ? "AND s.workspace_id = ?1" : ""}`
    const scope = workspaceId ? [workspaceId] : []
    const candidates = yield* all<{ workspace_id: string }>(`SELECT DISTINCT s.workspace_id FROM series s WHERE ${found}`, ...scope)
    // Left out in SQL rather than skipped after the fetch, so lapsed workspaces cannot fill the limit and starve the others.
    const lapsed = yield* lapsedWorkspaces(candidates.map((c) => c.workspace_id))

    const due = yield* all<SeriesRow>(
      `SELECT * FROM series s WHERE ${found} AND s.workspace_id NOT IN (SELECT value FROM json_each(?${scope.length + 1}))
       ORDER BY s.last_at LIMIT ${ADVANCE_LIMIT}`,
      ...scope, JSON.stringify(lapsed),
    )

    const created: Array<Created> = []
    const caps = yield* postCaps(due.map((row) => row.workspace_id))

    for (const row of due) {
      const rule = ruleOf(row.rule_json)
      const next = rule.count !== undefined && row.created_count >= rule.count ? null : nextOccurrence(rule, Math.max(row.last_at, now))

      if (next === null) {
        yield* Effect.promise(() => stop(row, "ended", null).run())
        continue
      }

      const accounts = yield* accountsOf(row)

      if (accounts.length === 0) {
        yield* Effect.promise(() => stop(row, "stopped", "The post has no connected account left.").run())
        continue
      }

      // A plan that was lowered sends a post to fewer accounts than this series has: it stops instead of posting to some of them.
      const cap = caps.get(row.workspace_id)!

      if (accounts.length > cap) {
        yield* Effect.promise(() => stop(row, "stopped", `Your plan sends a post to up to ${cap} accounts and this one goes to ${accounts.length}. Repeat it again with fewer accounts, or upgrade.`).run())
        continue
      }

      // The trial's daily cap holds for occurrences too. Scheduling refuses a full day; a series has nobody to refuse to, so it stops and says why.
      const trial = yield* trialOf(row.workspace_id)

      if (trial && next < trial.end && (yield* trialDayCopies(row.workspace_id, next, trial.end, "")) + accounts.length > TRIAL_POSTS_PER_DAY) {
        yield* Effect.promise(() => stop(row, "stopped", `${TRIAL_POSTS_MESSAGE} The day of the next occurrence is full, so this series stopped. Repeat it again.`).run())
        continue
      }

      const results = yield* Effect.promise(() => env.DB.batch<Created>([...occurrence(row, next, accounts, ready)]))
      created.push(...results.flatMap((r) => r.results))
    }

    return created
  })

/** The posts of the series bound as ?1 that have a copy to cancel: its next occurrence, any before it still held for approval, and one whose claim went unused. */
export const WAITING_POSTS = `SELECT post_id FROM publication WHERE ${NOT_STARTED_SQL} AND post_id IN (SELECT id FROM post WHERE series_id = ?1)`

/**
 * Ends a series and cancels its copies that have not started, in a post's save: a no-op unless the save still holds its token and the
 * series belongs to that workspace. It spares the copies in `keep`, which the save updates in place.
 */
export const endSeries = (seriesId: string, now: number, save: { readonly postId: string; readonly token: string; readonly workspaceId: string; readonly keep: ReadonlyArray<string> }) => {
  const fence = "EXISTS (SELECT 1 FROM post WHERE id = ?3 AND mutation_token = ?4) AND EXISTS (SELECT 1 FROM series WHERE id = ?1 AND workspace_id = ?5)"
  const args = [save.postId, save.token, save.workspaceId]

  return [
    // A save of another of the series' posts that read the copies cancelled below must lose.
    stmt(`UPDATE post SET mutation_token = ?2 WHERE id <> ?3 AND id IN (${WAITING_POSTS}) AND ${fence}`, seriesId, ulid(), ...args),
    stmt(`${CANCEL_SQL}, updated_at = ?2 WHERE ${NOT_STARTED_SQL} AND post_id IN (SELECT id FROM post WHERE series_id = ?1) AND ${fence} AND +id NOT IN (SELECT value FROM json_each(?6))`, seriesId, now, ...args, JSON.stringify(save.keep)),
    stmt(`UPDATE series SET state = 'cancelled', updated_at = ?2 WHERE id = ?1 AND state = 'active' AND ${fence}`, seriesId, now, ...args),
  ]
}

