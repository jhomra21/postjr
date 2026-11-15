import { FEED_INTERVAL_MS, FEED_MAX_BACKOFF_MS, FEED_PAUSE_AFTER, type FeedItem, Invalid, MAX_NOTE_NAME } from "@postjr/domain/api"
import { Effect } from "effect"
import { ulid } from "ulid"
import { all, batch, first, stmt } from "./db.ts"
import { type ParsedFeed, type ParsedItem, parseFeed, renderTemplate } from "./feed-parse.ts"
import { checkedUrl, fetchPublic, outboundSignal, refused } from "./outbound.ts"
import { postsLeft } from "./post-limits.ts"
import { feedDeadlines } from "./publisher/due.ts"

export interface FeedRow {
  readonly id: string
  readonly workspace_id: string
  readonly url: string
  readonly name: string
  readonly template: string
  readonly channel_ids_json: string
  readonly group_id: string | null
  readonly first_fetch: "latest" | "none"
  readonly status: "active" | "paused"
  readonly etag: string | null
  readonly last_modified: string | null
  readonly initialized: number
  readonly next_check_at: number
  readonly last_checked_at: number | null
  readonly last_success_at: number | null
  readonly failures: number
  readonly last_error: string | null
  readonly latest_json: string
  readonly revision: number
  readonly created_at: number
  readonly updated_at: number
}

const FEED_BYTES = 1024 * 1024

/** Drafts one check may create. Items beyond it are marked seen: a feed that published a hundred posts overnight does not flood the drafts. */
const MAX_NEW_DRAFTS = 10

/** Items kept for the Feeds page's preview. */
const LATEST_ITEMS = 5

/** Feeds one alarm wake checks: each costs a fetch and a few D1 queries, and a Free invocation may make 50 of them. The rest follow at the next wake, oldest due first. */
const FEEDS_PER_WAKE = 10

/** Items of a feed that is not in its feed any more are forgotten after this; ones still listed are kept for as long as they are. */
const SEEN_KEPT_MS = 90 * 24 * 60 * 60 * 1000

/** Draft notes sit at the canvas origin at the size a composer gives a new note. */
const NOTE_BOX = { x: 0, y: 0, w: 300, h: 220, z: 0 } as const

export type Fetched = { readonly kind: "unchanged" } | { readonly kind: "ok"; readonly feed: ParsedFeed; readonly etag: string | null; readonly lastModified: string | null }

const readCapped = async (response: Response) => {
  const reader = response.body?.getReader()
  const chunks: Array<Uint8Array<ArrayBuffer>> = []
  let size = 0

  for (; reader;) {
    const { done, value } = await reader.read()

    if (done) break
    size += value.byteLength

    if (size > FEED_BYTES) {
      await reader.cancel()
      throw new Invalid({ message: "The feed is over 1 MiB." })
    }

    chunks.push(value)
  }

  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
  const charset = /charset=["']?([\w-]+)/i.exec(response.headers.get("content-type") ?? "")?.[1]

  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

/** Reads and parses a feed, sending the validators of the last good read so an unchanged feed answers 304. */
export const fetchFeed = (url: string, cached?: Pick<FeedRow, "etag" | "last_modified">) =>
  Effect.gen(function* () {
    const start = yield* Effect.try({ try: () => checkedUrl(url, "feed"), catch: () => refused("feed") })
    const signal = outboundSignal()

    return yield* Effect.tryPromise({
      try: async (): Promise<Fetched> => {
        const { response } = await fetchPublic(start, "feed", signal, {
          accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5",
          "accept-encoding": "identity",
          ...(cached?.etag && { "if-none-match": cached.etag }),
          ...(cached?.last_modified && { "if-modified-since": cached.last_modified }),
        })

        if (response.status === 304) {
          await response.body?.cancel()

          return { kind: "unchanged" }
        }

        if (!response.ok) {
          await response.body?.cancel()
          throw new Invalid({ message: `The feed answered ${response.status}.` })
        }

        const feed = parseFeed(await readCapped(response))

        if (!feed) throw new Invalid({ message: "That URL is not an RSS or Atom feed." })

        return { kind: "ok", feed, etag: response.headers.get("etag"), lastModified: response.headers.get("last-modified") }
      },
      catch: (cause) => cause instanceof Invalid ? cause : new Invalid({ message: `Could not fetch the feed from ${start.hostname}.` }),
    })
  })

export const toFeedItem = (item: ParsedItem): typeof FeedItem.Type => ({ title: item.title, link: item.link, publishedAt: item.publishedAt })

/** The accounts a feed's drafts go to now: its group's connected members, or its chosen accounts that are still connected, in the order chosen. */
const targetsOf = (row: FeedRow) =>
  Effect.gen(function* () {
    if (row.group_id) {
      const members = yield* all<{ id: string }>(
        `SELECT m.channel_id AS id FROM channel_group_member m JOIN channel_group g ON g.id = m.group_id JOIN channel c ON c.id = m.channel_id
         WHERE g.id = ?1 AND g.workspace_id = ?2 AND c.status != 'disconnected' ORDER BY m.position`,
        row.group_id, row.workspace_id,
      )

      return members.map((m) => m.id)
    }

    // SAFETY: channel_ids_json is what createFeed and updateFeed wrote with JSON.stringify of schema-checked channel ids.
    const chosen: Array<string> = JSON.parse(row.channel_ids_json)

    const live = new Set((yield* all<{ id: string }>(
      "SELECT id FROM channel WHERE workspace_id = ?1 AND status != 'disconnected' AND id IN (SELECT value FROM json_each(?2))",
      row.workspace_id, JSON.stringify(chosen),
    )).map((c) => c.id))

    return chosen.filter((id) => live.has(id))
  })

/**
 * Writes one good read: the new feed state, every item it listed marked seen, and a draft for each
 * of the items chosen. One batch, so a draft never exists without its seen mark or the reverse; the
 * mark is the primary key (feed_id, item_key), so two checks at once, or a retry, cannot make a
 * second draft for an item. A feed deleted meanwhile makes every statement here do nothing.
 */
export const record = (row: FeedRow, now: number, fetched: Fetched) =>
  Effect.gen(function* () {
    const ok = fetched.kind === "ok"
    const items = ok ? fetched.feed.items : []
    const listed = JSON.stringify(items.map((i) => i.key))

    const known = new Set((yield* all<{ item_key: string }>(
      "SELECT item_key FROM feed_item WHERE feed_id = ?1 AND item_key IN (SELECT value FROM json_each(?2))", row.id, listed,
    )).map((r) => r.item_key))

    // Newest first, so the ones kept are the newest. The first read marks the backlog seen and imports at most the newest.
    const fresh = items.filter((i) => !known.has(i.key))
    const wanted = fresh.slice(0, row.initialized ? MAX_NEW_DRAFTS : row.first_fetch === "latest" ? 1 : 0)
    // A workspace past its day's posts gets no draft, and the item stays unseen so the next check tries it again.
    const chosen = wanted.length > 0 ? wanted.slice(0, yield* postsLeft(row.workspace_id)) : wanted
    const deferred = new Set(wanted.slice(chosen.length).map((i) => i.key))
    const targets = chosen.length > 0 ? yield* targetsOf(row) : []

    const drafts = chosen.toReversed().flatMap((item) => {
      const postId = ulid()
      const noteId = ulid()

      return [
        stmt("INSERT OR IGNORE INTO feed_item (feed_id, item_key, post_id, created_at) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM feed WHERE id = ?1)", row.id, item.key, postId, now),
        stmt(
          `INSERT INTO post (id, workspace_id, body, canvas_json, notes_json, channel_ids_json, revision, created_at, updated_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7 WHERE EXISTS (SELECT 1 FROM feed_item WHERE feed_id = ?8 AND item_key = ?9 AND post_id = ?1)`,
          postId, row.workspace_id, renderTemplate(row.template, item, row.name),
          JSON.stringify([{ noteId, ...NOTE_BOX }]),
          JSON.stringify([{ id: noteId, name: `Feed: ${row.name}`.slice(0, MAX_NOTE_NAME), text: item.link ?? "No link in the feed." }]),
          JSON.stringify(targets), now, row.id, item.key,
        ),
      ]
    })

    yield* batch([
      ...drafts,
      stmt(
        "INSERT OR IGNORE INTO feed_item (feed_id, item_key, post_id, created_at) SELECT ?1, value, NULL, ?2 FROM json_each(?3) WHERE EXISTS (SELECT 1 FROM feed WHERE id = ?1)",
        row.id, now, JSON.stringify(items.map((i) => i.key).filter((key) => !deferred.has(key))),
      ),
      ...(ok ? [stmt("DELETE FROM feed_item WHERE feed_id = ?1 AND created_at < ?2 AND item_key NOT IN (SELECT value FROM json_each(?3))", row.id, now - SEEN_KEPT_MS, listed)] : []),
      stmt(
        `UPDATE feed SET initialized = 1, etag = ?2, last_modified = ?3, last_checked_at = ?4, last_success_at = ?4, failures = 0, last_error = NULL,
           latest_json = ?5, next_check_at = ?6 WHERE id = ?1 AND last_checked_at IS ?7`,
        row.id, ok ? fetched.etag : row.etag, ok ? fetched.lastModified : row.last_modified, now,
        ok ? JSON.stringify(items.slice(0, LATEST_ITEMS).map(toFeedItem)) : row.latest_json, now + FEED_INTERVAL_MS, row.last_checked_at,
      ),
    ])
  })

/**
 * A failed read keeps what the last good one wrote; the wait doubles from one interval to a day. The FEED_PAUSE_AFTER-th failure in
 * a row pauses the feed, and only its owner resumes it. Like a good read, it is written only by the check that claimed the feed.
 */
const fail = (row: FeedRow, now: number, message: string) => {
  const failures = row.failures + 1

  return batch([stmt(
    `UPDATE feed SET failures = ?2, last_error = ?3, last_checked_at = ?4, next_check_at = ?5, status = CASE WHEN ?2 >= ${FEED_PAUSE_AFTER} THEN 'paused' ELSE status END
     WHERE id = ?1 AND last_checked_at IS ?6`,
    row.id, failures, message, now, now + Math.min(FEED_INTERVAL_MS * 2 ** (failures - 1), FEED_MAX_BACKOFF_MS), row.last_checked_at,
  )])
}

/** Reads a claimed feed and records the outcome. Answers nothing: a failure is the feed's `lastError`, not an error of the caller. */
export const checkFeed = (row: FeedRow, now: number) =>
  fetchFeed(row.url, row).pipe(
    Effect.matchEffect({ onFailure: (error) => fail(row, now, error.message), onSuccess: (fetched) => record(row, now, fetched) }),
    // A failure of our own (D1) must not stop the other feeds of the run.
    Effect.catchCause((cause) => Effect.sync(() => console.error("feed check failed", row.id, cause))),
  )

/** Moves the feeds' next check out by one interval and answers the ones it moved, so a second run at once finds nothing due. */
const CLAIM = `UPDATE feed SET next_check_at = ?1 + ${FEED_INTERVAL_MS}, last_checked_at = ?1`

const claimDueFeeds = (workspaceId: string, now: number) =>
  all<FeedRow>(
    `${CLAIM} WHERE id IN (SELECT id FROM feed WHERE workspace_id = ?2 AND status = 'active' AND next_check_at <= ?1 ORDER BY next_check_at LIMIT ${FEEDS_PER_WAKE}) RETURNING *`,
    now, workspaceId,
  )

/** A manual check: one a minute per feed, whatever the schedule says. */
export const claimFeed = (workspaceId: string, id: string, now: number) =>
  all<FeedRow>(
    `${CLAIM} WHERE id = ?2 AND workspace_id = ?3 AND status = 'active' AND (last_checked_at IS NULL OR last_checked_at <= ?1 - 60000) RETURNING *`,
    now, id, workspaceId,
  ).pipe(Effect.map((rows) => rows[0]))

/**
 * The workspace alarm's feed work: checks the workspace's due feeds, then answers when its next
 * check falls (null with no active feed). A feed claimed here is already moved out by an interval, so
 * the answer is never the feed just read; one still due (more than FEEDS_PER_WAKE were) answers a time
 * in the past, which wakes the alarm again at once.
 */
export const checkDueFeeds = (workspaceId: string, now: number) =>
  Effect.gen(function* () {
    const rows = yield* claimDueFeeds(workspaceId, now)
    yield* Effect.forEach(rows, (row) => checkFeed(row, now), { concurrency: 3, discard: true })

    return (yield* first<{ at: number | null }>(`SELECT MIN(t) AS at FROM (${feedDeadlines(true)})`, workspaceId))?.at ?? null
  })
