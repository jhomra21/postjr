import { Conflict, Invalid, NotFound, type Publication, PUBLICATIONS_PAGE, type Series, type WaitForPublicationsInput } from "@postjr/domain/api"
import { CANNOT_DELETE, cannotDeleteMessage, type Network, type PostSettings } from "@postjr/domain/networks"
import { type DeletionState, InFlightStates } from "@postjr/domain/publication"
import { mapLinks, shortUrl } from "@postjr/domain/text"
import { Effect } from "effect"
import { decodeCursor, pageOf } from "./cursor.ts"
import { all, run } from "./db.ts"
import { announce, armBefore } from "./events.ts"
import { env } from "./env.ts"
import { ruleOf } from "./series.ts"
import { type DeadlineRow, DELETION_GRACE_MS } from "@postjr/domain/deadline"
import { type ChangedRow, send } from "./publisher/due.ts"
import { BY_STATE_SQL } from "./publisher/held.ts"
import { QUEUE_BATCH } from "./publisher/messages.ts"
import type { SnapshotImage, SnapshotItem, SnapshotVideo } from "./media.ts"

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
  /** The attempt that holds the row, or held it last: every write after the claim is fenced on it. */
  readonly attempt_id: string | null
  readonly attempt_count: number
  /** When the copy became unconfirmed; its looks stop UNCONFIRMED_PATIENCE_MS after. */
  readonly unconfirmed_since: number | null
  readonly check_count: number
  /** Attempts that ended in a rate limit (not spent from the attempt budget), and the total wait those set. */
  readonly rate_limit_attempts: number
  readonly rate_limit_wait_ms: number
  readonly give_up_at: number | null
  /** The next check of a parked copy, or the next look at an unconfirmed one. */
  readonly next_check_at: number | null
  readonly processing_phase: "media" | "post" | null
  /** A part waiting for the first post's counts: when the wait began (null otherwise), and how many looks it has had. */
  readonly gate_since: number | null
  readonly gate_checks: number
  readonly gate_likes: number | null
  readonly gate_replies: number | null
  readonly gate_look_at: number | null
  /** Why the rest of the thread was not sent, on a copy that is published all the same. */
  readonly parts_note: string | null
  readonly external_id: string | null
  readonly external_url: string | null
  /** 1 on a published TikTok copy that went to the creator's inbox as a draft. */
  readonly inbox: number
  readonly deletion: DeletionState | null
  readonly error_code: string | null
  readonly error_message: string | null
  readonly content_rejected: number
  readonly updated_at: number
  /** When the copy went out; NULL until it has. */
  readonly published_at: number | null
  /** Parts already on the network: the index of the part to send next. */
  readonly part: number
  /** When the copy's numbers are next read; null once reads have ended or before the first is scheduled. */
  readonly metrics_due_at: number | null
}

/** One part of a thread as the publisher sends it. */
export interface SnapshotPart {
  readonly text: string
  readonly images: ReadonlyArray<SnapshotImage>
  readonly video?: SnapshotVideo
  /** Images and videos together, in order (Instagram's carousel with videos); then `images` is empty and `video` absent. */
  readonly items?: ReadonlyArray<SnapshotItem>
  /** Minutes to wait after the part before it is on the network. Absent for part 1 and for a part sent right after. */
  readonly delayMinutes?: number
  /** Wait for the first post to have this many likes (or `minReplies` replies) before sending this part. */
  readonly minLikes?: number
  readonly minReplies?: number
}

export interface Snapshot extends SnapshotPart {
  /** Absent in snapshots written before per-network settings. */
  readonly settings?: PostSettings
  /** The parts after the first, on a network that sends threads. Absent for a plain post. */
  readonly thread?: ReadonlyArray<SnapshotPart>
  /** The parts in `thread` are comments on the post (Instagram), not replies in a chain: one that fails ends the thread and leaves the post published. */
  readonly comments?: true
  /** The post's links are sent as short links (short-links.ts); `text` stays the original. Absent when off, so older snapshots read the same. */
  readonly shorten?: true
}

// SAFETY: snapshot_json is written only by the scheduler (posts.ts) with JSON.stringify of a Snapshot.
export const snapshotOf = (row: Pick<PublicationRow, "snapshot_json">) => JSON.parse(row.snapshot_json) as Snapshot

/** Every part the copy sends, the first included. */
export const partsOf = (snapshot: Snapshot): ReadonlyArray<SnapshotPart> => [snapshot, ...(snapshot.thread ?? [])]

/** InFlightStates as the list inside `state IN (...)`. */
export const IN_FLIGHT_SQL = [...InFlightStates].map((s) => `'${s}'`).join(", ")

/** A copy with its account and how many of its parts are out: what the publisher works from. */
export const PUBLICATION_SELECT =
  `SELECT p.*, c.network, c.handle, (SELECT COUNT(*) FROM publication_part t WHERE t.publication_id = p.id) AS part
   FROM publication p JOIN channel c ON c.id = p.channel_id`

/** A copy with everything its answer needs: its account, its post's approval, series and first media, its parts and its latest numbers. */
interface AnswerRow extends Omit<PublicationRow, "part"> {
  readonly created_at: number
  readonly deletion_requested_at: number | null
  readonly needs_approval: number
  readonly review_state: Publication["review"]
  /** The series of the publication's post, when it is an occurrence of one. */
  readonly series_id: string | null
  readonly series_state: Series["state"] | null
  readonly series_rule_json: string | null
  /** The post's first media asset; NULL when it has none. */
  readonly media_id: string | null
  readonly media_kind: "image" | "video" | null
  /** The first newer copy of this draft's post and account that is published or on its way; NULL for any copy but a TikTok inbox draft. */
  readonly replaced_by: string | null
  /** The post's short links as `[{url, code}]`, read only for a copy that shortens links and goes to TikTok's inbox; NULL for any other. */
  readonly short_json: string | null
  /** The sent parts as JSON: `[{index, externalId, externalUrl}]`, index from 1. */
  readonly parts_json: string
  /** The latest read as JSON, or null when the copy was never read. */
  readonly metrics_json: string | null
}

const ANSWER_COLUMNS =
  `p.*, c.network, c.handle, o.needs_approval, o.review_state, s.id AS series_id, s.state AS series_state, s.rule_json AS series_rule_json,
     m.id AS media_id, m.kind AS media_kind,
     (SELECT n.id FROM publication n WHERE p.state = 'published' AND p.inbox = 1 AND n.post_id = p.post_id AND n.channel_id = p.channel_id
        AND (n.created_at, n.id) > (p.created_at, p.id) AND n.state IN ('published', ${IN_FLIGHT_SQL}) ORDER BY n.created_at, n.id LIMIT 1) AS replaced_by,
     CASE WHEN json_extract(p.snapshot_json, '$.shorten') IS NOT NULL AND json_extract(p.snapshot_json, '$.settings.tiktok.mode') = 'inbox'
       THEN (SELECT json_group_array(json_object('url', k.url, 'code', k.code)) FROM short_link k WHERE k.post_id = p.post_id) END AS short_json,
     (SELECT json_group_array(json_object('index', t.idx + 1, 'externalId', t.external_id, 'externalUrl', t.external_url)) FROM publication_part t WHERE t.publication_id = p.id) AS parts_json,
     (SELECT json_object('readAt', r.read_at, 'views', r.views, 'likes', r.likes, 'replies', r.replies, 'reposts', r.reposts, 'quotes', r.quotes, 'saves', r.saves)
        FROM publication_metric r WHERE r.publication_id = p.id ORDER BY r.read_at DESC LIMIT 1) AS metrics_json`

/** What a copy's answer takes from its post `o` beside the post's own columns. */
const POST_FACTS =
  `LEFT JOIN series s ON s.id = o.series_id
   LEFT JOIN media_asset m ON m.id = json_extract(o.media_json, '$[0].assetId') AND m.workspace_id = o.workspace_id`

/**
 * TikTok takes no text with a video sent to the inbox, so the person pastes it from here: the copy's words as the network would have received
 * them, with the post's short links when it shortens links (a link not shortened yet stays as written). Null for any other copy.
 */
const captionToPaste = (r: AnswerRow, snapshot: Snapshot) => {
  const video = snapshot.video !== undefined || snapshot.items?.some((item) => item.kind === "video") === true

  if (r.network !== "tiktok" || snapshot.settings?.tiktok?.mode !== "inbox" || !video || snapshot.text.trim() === "") return null
  // SAFETY: short_json is ANSWER_COLUMNS' json_group_array of the short_link columns.
  const codes = new Map((JSON.parse(r.short_json ?? "[]") as ReadonlyArray<{ url: string; code: string }>).map((l) => [l.url, l.code]))

  return mapLinks(snapshot.text, (url) => (codes.has(url) ? shortUrl(env.APP_URL, codes.get(url)!) : url))
}

const metricsOf = (r: AnswerRow): Publication["metrics"] =>
  // SAFETY: metrics_json is ANSWER_COLUMNS' json_object of the publication_metric columns.
  r.metrics_json === null ? null : { ...(JSON.parse(r.metrics_json) as Omit<NonNullable<Publication["metrics"]>, "nextReadAt">), nextReadAt: r.metrics_due_at }

/** Whether the post asks for approval and has none, which holds its scheduled copies back (HELD_SQL is the same rule in SQL). */
const unapproved = (r: AnswerRow) => r.needs_approval === 1 && r.review_state !== "approved"

/** `returnsToDrafts`: whether cancelling the copies due at this copy's time leaves its post nothing sent, scheduled or repeating. */
const toPublication = (r: AnswerRow, returnsToDrafts: boolean): Publication => {
  const snapshot = snapshotOf(r)
  // SAFETY: parts_json is ANSWER_COLUMNS' json_object of the publication_part columns.
  const parts = (JSON.parse(r.parts_json) as ReadonlyArray<Publication["parts"][number]>).toSorted((a, b) => a.index - b.index)

  return {
    id: r.id,
    postId: r.post_id,
    series: r.series_id === null ? null : { id: r.series_id, state: r.series_state!, rule: ruleOf(r.series_rule_json!) },
    channelId: r.channel_id,
    network: r.network,
    handle: r.handle,
    revision: r.revision,
    text: snapshot.text,
    partCount: partsOf(snapshot).length,
    parts,
    partPlan: partsOf(snapshot).map((p) => ({ delayMinutes: p.delayMinutes ?? 0, minLikes: p.minLikes ?? null, minReplies: p.minReplies ?? null })),
    comments: snapshot.comments === true,
    gateChecks: r.gate_checks,
    partsNote: r.parts_note,
    dueAt: r.due_at,
    state: r.state,
    inbox: r.inbox === 1,
    betweenParts: r.state === "scheduled" && parts.length > 0,
    deletion: r.deletion,
    attemptCount: r.attempt_count,
    externalId: r.external_id,
    externalUrl: r.external_url,
    errorCode: r.error_code,
    errorMessage: r.error_message,
    contentRejected: r.content_rejected === 1,
    held: r.state === "scheduled" && unapproved(r),
    review: r.review_state,
    sendsAsDraft: snapshot.settings?.tiktok?.mode === "inbox" || snapshot.settings?.youtube?.privacy === "private",
    captionToPaste: captionToPaste(r, snapshot),
    returnsToDrafts,
    replacedBy: r.replaced_by,
    media: r.media_id === null ? null : { id: r.media_id, kind: r.media_kind! },
    metrics: metricsOf(r),
    publishedAt: r.published_at,
    updatedAt: r.updated_at,
  }
}

/** A failed or cancelled copy nobody asked to delete: nothing of it is waiting or on its way. `t` is the row's alias with its dot. */
const ended = (t: string) => `(${t}state IN ('failed', 'cancelled') AND ${t}deletion IS NULL)`

/** Whether a copy leaves nothing sent or on its way once its time is cancelled. */
const leavesNothing = (t: string) => `(${t}state = 'scheduled' OR ${ended(t)})`

const SCHEDULED_DUE = "CASE WHEN state = 'scheduled' THEN due_at END"

/**
 * The copies `page` selects (whole `publication` rows), as the API answers them, in no order. Whether a copy returns to drafts depends on
 * every copy of its post. Asked by each copy that costs the square of a post's copies, so `drafts` works it out once per post. It sits
 * inside the CASE because SQLite fills it only when a row gets there: a published copy never does, nor does the only copy of its post.
 */
const readPublications = (page: string, ...params: ReadonlyArray<unknown>) =>
  all<AnswerRow & { readonly to_drafts: number }>(
    `WITH page AS MATERIALIZED (${page}) SELECT ${ANSWER_COLUMNS},
       CASE WHEN o.series_id IS NULL AND ${leavesNothing("p.")} THEN NOT EXISTS (SELECT 1 FROM publication n WHERE n.post_id = p.post_id AND n.id <> p.id) OR EXISTS (
         WITH drafts AS MATERIALIZED (SELECT post_id, MIN(${SCHEDULED_DUE}) AS due_at FROM publication WHERE post_id IN (SELECT post_id FROM page WHERE ${leavesNothing("")})
           GROUP BY post_id HAVING MIN(${leavesNothing("")}) AND MIN(${SCHEDULED_DUE}) IS MAX(${SCHEDULED_DUE}))
         SELECT 1 FROM drafts d WHERE d.post_id = p.post_id AND IFNULL(d.due_at, p.due_at) = p.due_at) ELSE 0 END AS to_drafts
     FROM page p CROSS JOIN channel c ON c.id = p.channel_id CROSS JOIN post o ON o.id = p.post_id ${POST_FACTS}`,
    ...params,
  ).pipe(Effect.map((rows) => rows.map((r) => toPublication(r, r.to_drafts === 1))))

/** SQLite's order of two ids: they are ASCII, so comparing them as text is the same. */
const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** The order a post lists its copies in. */
const byDueTime = (a: AnswerRow, b: AnswerRow) => a.due_at - b.due_at || compareIds(a.channel_id, b.channel_id) || a.created_at - b.created_at || compareIds(a.id, b.id)

/** A copy as its post answers it, and as `announceRows` tells of it. */
interface PostCopy {
  readonly publication: Publication
  readonly changed: ChangedRow & DeadlineRow
}

/**
 * The copies of each post's current revision, by post. The posts lead the join, so a post, its series and its media are read once, not once per
 * copy. Whether a copy returns to drafts depends on every copy of the post (`readPublications` asks the same in SQL), so copies of earlier
 * revisions are read too, but only those that can change the answer come back: the ended ones, which pile up, cannot. An account the caller
 * has just read (`accounts`) is not read again for a waiting copy. A copy in any other state may have ended with its account since that
 * read, which can erase the account's name, so its row is read again.
 */
export const readCopiesOfPosts = (postIds: ReadonlyArray<string>, accounts: ReadonlyMap<string, Pick<PublicationRow, "network" | "handle">> = new Map()) =>
  Effect.map(
    all<AnswerRow & { readonly is_current: number }>(
      `SELECT ${ANSWER_COLUMNS}, p.revision = o.revision AS is_current
       FROM json_each(?1) j CROSS JOIN post o ON o.id = j.value ${POST_FACTS}
       CROSS JOIN publication p ON p.post_id = o.id LEFT JOIN channel c ON c.id = CASE WHEN p.state <> 'scheduled' OR instr(?2, p.channel_id) = 0 THEN p.channel_id END
       WHERE p.revision = o.revision OR NOT ${ended("p.")}`,
      JSON.stringify(postIds), JSON.stringify([...accounts.keys()]),
    ),
    (rows) => new Map([...Map.groupBy(rows.map((r) => {
      // A row that was joined is newer than the one the caller read.
      const { network, handle } = r.network === null ? accounts.get(r.channel_id)! : r

      return { ...r, network, handle }
    }), (r) => r.post_id)].map(([postId, copies]): [string, ReadonlyArray<PostCopy>] => {
      const times = new Set(copies.flatMap((r) => (r.state === "scheduled" ? [r.due_at] : [])))
      const leavesDraft = times.size <= 1 && copies.every((r) => r.series_id === null && (r.state === "scheduled" || ((r.state === "failed" || r.state === "cancelled") && r.deletion === null)))

      return [postId, copies.filter((r) => r.is_current === 1).toSorted(byDueTime).map((r) => ({
        publication: toPublication(r, leavesDraft && (times.size === 0 || times.has(r.due_at))),
        changed: { ...r, held: Number(unapproved(r)) },
      }))]
    })),
  )

/**
 * A copy cancelled before it was ever tried, with a newer copy of the same post and account: it never reached a network and is not
 * the post's last word there. A save now changes a waiting copy in place, so these are the copies saves cancelled before it did, and
 * ones the person cancelled and then scheduled again. A copy cancelled with nothing after it, and a failed copy that Retry
 * cancelled (it was attempted and keeps its reason), are not superseded.
 */
const SUPERSEDED = `(p.state = 'cancelled' AND p.attempt_count = 0 AND p.error_message IS NULL AND p.deletion IS NULL
  AND EXISTS (SELECT 1 FROM publication n WHERE n.post_id = p.post_id AND n.channel_id = p.channel_id AND (n.created_at, n.id) > (p.created_at, p.id)))`

/** One page of a workspace's publications, newest due time first, without the copies a newer one replaced (SUPERSEDED). */
export const listPublications = (
  workspaceId: string,
  q: { readonly state?: string | undefined; readonly channelId?: string | undefined; readonly from?: number | undefined; readonly to?: number | undefined; readonly limit?: number | undefined; readonly offset?: number | undefined; readonly cursor?: string | undefined },
) =>
  Effect.gen(function* () {
    const after = yield* decodeCursor(q.cursor)
    // SQLite reads a negative LIMIT as no limit.
    const limit = Math.max(1, Math.min(q.limit ?? PUBLICATIONS_PAGE.default, PUBLICATIONS_PAGE.max))

    const params: Array<string | number> = [workspaceId]
    const bind = (value: string | number) => `?${params.push(value)}`
    const states = q.state ? q.state.split(",") : undefined

    // Only the filters that are set: an `?n IS NULL OR` around one keeps SQLite from seeking by it.
    const filters = [
      ...(states ? [`p.state IN (SELECT value FROM json_each(${bind(JSON.stringify(states))}))`] : []),
      ...(q.channelId === undefined ? [] : [`p.channel_id = ${bind(q.channelId)}`]),
      ...(q.from === undefined ? [] : [`p.due_at >= ${bind(q.from)}`]),
      ...(q.to === undefined ? [] : [`p.due_at < ${bind(q.to)}`]),
      ...(after ? [`(p.due_at, p.id) < (${bind(after.time)}, ${bind(after.id)})`] : []),
      `NOT ${SUPERSEDED}`,
    ].join(" AND ")

    // One row more than the page shows whether another follows.
    const slice = `LIMIT ${bind(limit + 1)} OFFSET ${bind(Math.max(0, q.offset ?? 0))}`
    const few = (rows: string) => `SELECT p.id, +p.due_at AS due FROM publication p WHERE ${rows} = ?1 AND ${filters}`

    // Walking the due order fills a page of published copies at once, but would read a whole history for the few in any other state. Those
    // come from the partial indexes that hold only them (the `+` keeps SQLite on each), and only the page's rows are then read in full.
    const picked = !states || states.includes("published")
      ? `SELECT p.* FROM publication p WHERE p.workspace_id = ?1 AND ${filters} ORDER BY p.due_at DESC, p.id DESC ${slice}`
      : `SELECT p.* FROM (SELECT id FROM (${few(`${BY_STATE_SQL} AND p.workspace_id`)}
           ${states.includes("claimed") || states.includes("publishing") ? `UNION ALL ${few("state IN ('claimed', 'publishing') AND +p.workspace_id")}` : ""}
         ) ORDER BY due DESC, id DESC ${slice}) i CROSS JOIN publication p ON p.id = i.id`

    const rows = (yield* readPublications(picked, ...params)).toSorted((a, b) => b.dueAt - a.dueAt || compareIds(b.id, a.id))

    const { page, announce } = pageOf(rows, limit, (row) => row.dueAt)
    yield* announce

    return page
  })

const getPublication = (workspaceId: string, id: string) =>
  readPublications("SELECT * FROM publication WHERE workspace_id = ?1 AND id = ?2", workspaceId, id).pipe(
    Effect.flatMap(([publication]) => publication ? Effect.succeed(publication) : Effect.fail(new NotFound({ message: "Publication not found." }))),
  )

const FINAL_STATES = new Set<Publication["state"]>(["published", "failed", "unconfirmed", "cancelled"])

/** Waits on workspace event notifications and only rereads the explicitly named publications. */
export const waitForPublications = (workspaceId: string, input: typeof WaitForPublicationsInput.Type) =>
  Effect.gen(function* () {
    if (new Set(input.ids).size !== input.ids.length) return yield* new Invalid({ message: "Publication ids must be unique." })

    const ids = [...new Set(input.ids)]
    const timeoutMs = input.timeoutMs ?? 20_000
    const deadline = Date.now() + timeoutMs
    const object = env.EVENTS.getByName(workspaceId)

    const read = () => all<Pick<PublicationRow, "id" | "post_id" | "channel_id" | "state" | "inbox" | "external_url" | "error_message">>(
      `SELECT p.id, p.post_id, p.channel_id, p.state, p.inbox, p.external_url, p.error_message
       FROM json_each(?2) j CROSS JOIN publication p ON p.id = j.value WHERE p.workspace_id = ?1`,
      workspaceId, JSON.stringify(ids),
    )

    const current = (rows: Effect.Success<ReturnType<typeof read>>) => {
      const byId = new Map(rows.map((row) => [row.id, row]))

      return ids.map((id) => {
        const row = byId.get(id)!

        return { id: row.id, postId: row.post_id, channelId: row.channel_id, state: row.state, inbox: row.inbox === 1, externalUrl: row.external_url, error: row.error_message }
      })
    }

    while (true) {
      // Keep the DO RPC open while reading D1; this installs the subscription before the read
      // and prevents the object from hibernating between separate subscribe/wait RPCs.
      const waitId = crypto.randomUUID()

      const waiting = object.waitForEvent(waitId, ids, Math.max(1, deadline - Date.now()))
        .then((changed) => ({ changed }), (cause: unknown) => ({ cause }))

      /** Ends this round's subscription and lets its RPC settle. */
      const release = Effect.promise(async () => {
        await object.cancelWait(waitId)
        await waiting
      })

      const rows = yield* read().pipe(Effect.tapError(() => release))

      if (rows.length !== ids.length) {
        yield* release

        return yield* new NotFound({ message: "One or more publications were not found." })
      }

      const done = rows.every((row) => FINAL_STATES.has(row.state))

      if (done) {
        yield* release

        return { done: true, publications: current(rows) }
      }

      const remaining = deadline - Date.now()

      if (remaining <= 0) {
        yield* release

        return { done: false, publications: current(rows) }
      }

      const result = yield* Effect.promise(() => waiting)

      if ("cause" in result) return yield* Effect.die(result.cause)
      const changed = result.changed

      if (!changed) {
        const latest = yield* read()

        if (latest.length !== ids.length) return yield* new NotFound({ message: "One or more publications were not found." })

        return { done: latest.every((row) => FINAL_STATES.has(row.state)), publications: current(latest) }
      }
    }
  })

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

/** Written for queries that read `publication` unaliased. */
export const HAS_SENT_PARTS = "EXISTS (SELECT 1 FROM publication_part WHERE publication_id = publication.id)"

/**
 * What a publication has live on its network: a published post, or the sent parts of a thread that stopped part way
 * (failed, cancelled, or waiting to send its next part). Those parts stay until the thread is deleted, so its post is
 * not forgotten while they are out there.
 */
export const LIVE_ON_NETWORK = `((state = 'published' AND external_id IS NOT NULL) OR (state IN ('failed', 'cancelled', 'scheduled') AND ${HAS_SENT_PARTS}))`

/** A publication PostJr can ask its network to delete: live there, not already deleted or being deleted, and on a network that can delete. */
const DELETABLE = `${LIVE_ON_NETWORK} AND (deletion IS NULL OR deletion = 'failed') AND NOT ${ON_UNDELETABLE}`

/** The networks of these publications, to explain why one cannot be deleted. */
const networksOf = (workspaceId: string, ids: ReadonlyArray<string>) =>
  Effect.map(
    all<{ id: string; network: Network }>(
      "SELECT p.id, c.network FROM publication p JOIN channel c ON c.id = p.channel_id WHERE +p.workspace_id = ?1 AND p.id IN (SELECT value FROM json_each(?2))",
      workspaceId, JSON.stringify(ids),
    ),
    (rows) => new Map(rows.map((r) => [r.id, r.network])),
  )

/** Most ids one request may name: one queue batch. */
export const MAX_BATCH = QUEUE_BATCH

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

    // A thread waiting to send its next part sends no more: only the parts already out are deleted. On a network that cannot delete
    // nothing would be, so the thread is left to go on.
    yield* run(
      `UPDATE publication SET state = 'cancelled', error_message = 'Cancelled before every part was sent.', updated_at = ?3
       WHERE id IN (SELECT value FROM json_each(?2)) AND +workspace_id = ?1 AND state = 'scheduled' AND ${HAS_SENT_PARTS} AND (deletion IS NULL OR deletion = 'failed') AND NOT ${ON_UNDELETABLE}`,
      workspaceId, JSON.stringify(publicationIds), now,
    )

    const rows = yield* all<{ id: string; channel_id: string }>(
      `UPDATE publication SET deletion = 'pending', deletion_requested_at = ?3, error_code = NULL, error_message = NULL, updated_at = ?3
       WHERE id IN (SELECT value FROM json_each(?2)) AND +workspace_id = ?1 AND ${DELETABLE}
       RETURNING id, channel_id`,
      workspaceId, JSON.stringify(publicationIds), now,
    )

    if (rows.length > 0) {
      yield* send(rows.map((r) => ({ kind: "delete" as const, channelId: r.channel_id, publicationId: r.id })))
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
 * cannot delete posts. The copy then no longer keeps its PostJr post.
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
 * every post named. The PostJr posts stay; DELETE them separately, or use
 * POST /v1/posts/delete with fromNetworks.
 */
export const deleteFromNetworks = (workspaceId: string, input: { readonly publicationIds?: ReadonlyArray<string> | undefined; readonly postIds?: ReadonlyArray<string> | undefined }) =>
  Effect.gen(function* () {
    const named = [...new Set(input.publicationIds ?? [])]

    const ofPosts = (input.postIds ?? []).length === 0 ? [] : (yield* all<{ id: string }>(
      `SELECT id FROM publication WHERE +workspace_id = ?1 AND post_id IN (SELECT value FROM json_each(?2)) AND ${DELETABLE} ORDER BY due_at`,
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
