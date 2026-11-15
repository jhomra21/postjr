import { type CreateFeedInput, DEFAULT_FEED_TEMPLATE, type Feed, FEED_INTERVAL_MS, type FeedItem, Conflict, Invalid, MAX_FEEDS, NotFound, type UpdateFeedInput } from "@postjr/domain/api"
import { Effect } from "effect"
import { ulid } from "ulid"
import { all, first, run } from "./db.ts"
import { arm, armBefore } from "./events.ts"
import { checkFeed, claimFeed, type FeedRow, fetchFeed, record, toFeedItem } from "./feed-check.ts"
import { checkedUrl, refused } from "./outbound.ts"

type Listed = FeedRow & { readonly drafts: number }

const DRAFTS = "(SELECT COUNT(*) FROM feed_item i WHERE i.feed_id = feed.id AND i.post_id IS NOT NULL) AS drafts"

// SAFETY: channel_ids_json and latest_json are what this module and the feed check wrote with JSON.stringify of schema-checked values.
const toFeed = (row: Listed): Feed => ({
  id: row.id,
  url: row.url,
  name: row.name,
  template: row.template,
  channelIds: JSON.parse(row.channel_ids_json),
  groupId: row.group_id,
  firstFetch: row.first_fetch,
  status: row.status,
  lastCheckedAt: row.last_checked_at,
  lastSuccessAt: row.last_success_at,
  nextCheckAt: row.next_check_at,
  failures: row.failures,
  lastError: row.last_error,
  latest: JSON.parse(row.latest_json) satisfies Array<typeof FeedItem.Type>,
  drafts: row.drafts,
  revision: row.revision,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

const feedRow = (workspaceId: string, id: string) =>
  first<Listed>(`SELECT feed.*, ${DRAFTS} FROM feed WHERE workspace_id = ?1 AND id = ?2`, workspaceId, id).pipe(
    Effect.filterOrFail((row): row is Listed => row !== null, () => new NotFound({ message: "Feed not found." })),
  )

const getFeed = (workspaceId: string, id: string) => Effect.map(feedRow(workspaceId, id), toFeed)

export const listFeeds = (workspaceId: string) =>
  Effect.map(all<Listed>(`SELECT feed.*, ${DRAFTS} FROM feed WHERE workspace_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ${MAX_FEEDS}`, workspaceId), (rows) => rows.map(toFeed))

/** Refuses a destination that is not the workspace's: unknown or disconnected channels, or a group that is not its own. */
const checkDestination = (workspaceId: string, channelIds: ReadonlyArray<string>, groupId: string | null | undefined) =>
  Effect.gen(function* () {
    if (channelIds.length > 0 && groupId) return yield* new Invalid({ message: "Choose accounts or a group, not both." })
    const ids = [...new Set(channelIds)]

    const found = new Set((yield* all<{ id: string }>(
      "SELECT id FROM channel WHERE workspace_id = ?1 AND status != 'disconnected' AND id IN (SELECT value FROM json_each(?2))", workspaceId, JSON.stringify(ids),
    )).map((r) => r.id))

    const missing = ids.filter((id) => !found.has(id))

    if (missing.length > 0) {
      return yield* new Invalid({
        message: "Some channels are not connected in this workspace.",
        problems: { channelIds: missing.map((id) => `${id} is not a connected channel of this workspace.`) },
      })
    }

    if (groupId && !(yield* first("SELECT 1 FROM channel_group WHERE id = ?1 AND workspace_id = ?2", groupId, workspaceId))) {
      return yield* new Invalid({ message: "Unknown group.", problems: { groupId: ["Not a group of this workspace."] } })
    }

    return ids
  })

export const previewFeed = (url: string) =>
  Effect.gen(function* () {
    const fetched = yield* fetchFeed(url)

    return fetched.kind === "ok" ? { title: fetched.feed.title, items: fetched.feed.items.slice(0, 10).map(toFeedItem) } : { title: "", items: [] }
  })

export const createFeed = (workspaceId: string, input: typeof CreateFeedInput.Type) =>
  Effect.gen(function* () {
    const url = yield* Effect.try({ try: () => checkedUrl(input.url, "feed").href, catch: () => refused("feed") })
    const existing = yield* first<{ id: string }>("SELECT id FROM feed WHERE workspace_id = ?1 AND url = ?2", workspaceId, url)

    // Following a URL again is a retry, whatever the settings sent now.
    if (existing) return yield* getFeed(workspaceId, existing.id)
    const channelIds = yield* checkDestination(workspaceId, input.channelIds ?? [], input.groupId)
    const fetched = yield* fetchFeed(url)
    const now = Date.now()
    const id = ulid()
    const title = fetched.kind === "ok" ? fetched.feed.title : ""
    // Before the commit, like a publication's deadline: a feed is never left without the wake-up for its check.
    yield* armBefore(workspaceId, now + FEED_INTERVAL_MS)

    // The count is checked in the insert itself, so two requests at the limit cannot both pass.
    const inserted = yield* run(
      `INSERT OR IGNORE INTO feed (id, workspace_id, url, name, template, channel_ids_json, group_id, first_fetch, status, next_check_at, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'active', ?9 + ${FEED_INTERVAL_MS}, ?9, ?9 WHERE (SELECT COUNT(*) FROM feed WHERE workspace_id = ?2) < ${MAX_FEEDS}`,
      id, workspaceId, url, input.name ?? (title || new URL(url).hostname), input.template ?? DEFAULT_FEED_TEMPLATE,
      JSON.stringify(channelIds), input.groupId ?? null, input.firstFetch ?? "latest", now,
    )

    if (inserted === 0) {
      const raced = yield* first<{ id: string }>("SELECT id FROM feed WHERE workspace_id = ?1 AND url = ?2", workspaceId, url)

      if (raced) return yield* getFeed(workspaceId, raced.id)

      return yield* new Invalid({ message: `A workspace follows up to ${MAX_FEEDS} feeds. Remove one first.` })
    }

    const row = yield* feedRow(workspaceId, id)
    yield* record(row, now, fetched)

    return yield* getFeed(workspaceId, id)
  }).pipe(Effect.catchTag("NotFound", Effect.die))

export const updateFeed = (workspaceId: string, id: string, input: typeof UpdateFeedInput.Type) =>
  Effect.gen(function* () {
    const row = yield* feedRow(workspaceId, id)
    const stale = new Conflict({ message: "The feed was edited since you read it. Reload it and try again." })

    if (input.expectedRevision !== undefined && input.expectedRevision !== row.revision) return yield* stale
    // Setting accounts clears the group and setting a group clears the accounts; null clears the group alone.
    const groupId = input.groupId !== undefined ? input.groupId : input.channelIds !== undefined ? null : row.group_id
    const requested = input.channelIds ?? (input.groupId ? [] : undefined)
    const channelIds = yield* checkDestination(workspaceId, input.channelIds ?? [], input.groupId)
    const now = Date.now()
    const resumed = input.status === "active" && row.status === "paused"

    // Resuming is the one edit that moves the next check, to now, and starts the failures again. Any other edit leaves both to
    // the checks: a schedule written from this read would undo a check that claimed or backed off the feed since.
    if (resumed) yield* armBefore(workspaceId, now)

    const changed = yield* run(
      `UPDATE feed SET name = ?3, template = ?4, channel_ids_json = ?5, group_id = ?6, status = ?7, revision = revision + 1, updated_at = ?9,
         next_check_at = CASE WHEN ?8 = 1 THEN ?9 ELSE next_check_at END, failures = CASE WHEN ?8 = 1 THEN 0 ELSE failures END
       WHERE id = ?1 AND workspace_id = ?2 AND revision = ?10`,
      id, workspaceId, input.name ?? row.name, input.template ?? row.template,
      requested === undefined ? row.channel_ids_json : JSON.stringify(channelIds), groupId, input.status ?? row.status,
      resumed ? 1 : 0, now, row.revision,
    )

    if (changed === 0) return yield* stale

    return yield* getFeed(workspaceId, id)
  })

/** Checks the feed now. A feed that fails is not an error here: its `lastError` says why. */
export const checkFeedNow = (workspaceId: string, id: string) =>
  Effect.gen(function* () {
    yield* feedRow(workspaceId, id)
    const now = Date.now()
    const claimed = yield* claimFeed(workspaceId, id, now)

    if (!claimed) return yield* new Conflict({ message: "The feed is paused or was checked less than a minute ago." })
    yield* checkFeed(claimed, now)
    const feed = yield* getFeed(workspaceId, id)
    // The check moved the next one out (an interval, or the backoff); the alarm armed for the old time wakes for nothing and re-arms.
    yield* arm(workspaceId, feed.nextCheckAt)

    return feed
  })

export const removeFeed = (workspaceId: string, id: string) =>
  Effect.gen(function* () {
    if ((yield* run("DELETE FROM feed WHERE id = ?1 AND workspace_id = ?2", id, workspaceId)) === 0) return yield* new NotFound({ message: "Feed not found." })
  })
