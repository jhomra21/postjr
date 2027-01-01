import { type CanvasItem, Conflict, type CreatePostInput, dueAtOf, Invalid, MAX_BULK, MAX_CANVAS_ITEMS, MAX_NOTE_CHARS, MAX_NOTE_NAME, MAX_NOTES, type MediaRef, NO_ALT_TEXT, NotFound, type Note, type PatchPostInput, type Post, type PostInput, type ScheduleInput, type UpdatePostInput } from "@postjr/domain/api"
import { charLimit, COMMENTS, hasGate, PART_COUNTS, type PartTiming, pinterestProblems, type PostSettings, rulesFor, sendsParts, TIKTOK_PUBLIC_UNAUDITED, tiktokProblems, type TikTokSettings, validateVariant, X_COMMUNITY_PROBLEM, xCommunityIdOf, youtubeProblems } from "@postjr/domain/networks"
import { TRIAL_UNREAD_NETWORKS } from "@postjr/domain/billing"
import { nextOccurrence, type RepeatRule } from "@postjr/domain/recurrence"
import { withNotes, withShortLinks } from "@postjr/domain/text"
import { InFlightStates, partDelayMs } from "@postjr/domain/publication"
import { Effect, Predicate, Result } from "effect"
import { ulid } from "ulid"
import { requireEntitled, requirePostAccounts } from "./billing.ts"
import { channelsByIds, type ChannelRow, getChannel, limitsOf, tiktokAppAudited, tiktokCreatorFor } from "./channels.ts"
import { sha256Hex } from "./crypto.ts"
import { decodeCursor, pageOf } from "./cursor.ts"
import { all, batch, first, stmt } from "./db.ts"
import { describeAsset } from "./describe.ts"
import { env } from "./env.ts"
import { announce, announceRows, armBefore } from "./events.ts"
import { emitScheduled } from "./webhook-events.ts"
import { type AssetRow, factsOf, findAssets, snapshotMedia } from "./media.ts"
import { requirePostRoom, scheduleLimits } from "./post-limits.ts"
import { claim } from "./publisher/cron.ts"
import { CANCEL_SQL, LIVE_SQL, NOT_STARTED_SQL } from "./publisher/held.ts"
import { HAS_SENT_PARTS, partsOf, readCopiesOfPosts, snapshotOf as readSnapshot, type PublicationRow, type Snapshot, type SnapshotPart } from "./publications.ts"
import { advanceSeries, endSeries, setSeriesAccounts } from "./series.ts"
import { shortLinksOf, toShortLink } from "./short-links.ts"

interface PostRow {
  readonly id: string
  readonly workspace_id: string
  readonly body: string
  readonly media_json: string
  readonly canvas_json: string
  readonly notes_json: string
  readonly attached_notes_json: string
  readonly thread_json: string
  readonly channel_ids_json: string
  readonly planned_at: number | null
  readonly revision: number
  readonly created_at: number
  readonly updated_at: number
  readonly mutation_key: string | null
  /** Changes with every save, schedule and cancel; a change that read an older one loses its commit. */
  readonly mutation_token: string | null
  readonly needs_approval: number
  readonly review_state: Post["review"]["state"]
  readonly series_id: string | null
  readonly shorten_links: number
}

type PostContent = typeof PostInput.Type

/** A thread as saved: every follow-up part with its media list, whether or not the request sent one. */
const threadOf = (content: PostContent) =>
  (content.thread ?? []).map((part) => ({
    body: part.body,
    media: part.media ?? [],
    delayMinutes: part.delayMinutes ?? 0,
    ...(part.minLikes && { minLikes: part.minLikes }),
    ...(part.minReplies && { minReplies: part.minReplies }),
  }))

// SAFETY: the JSON columns hold what the post's saves wrote with JSON.stringify of the schema-checked media, thread, canvas and channelIds.
const storedJson = (r: PostRow) => ({
  media: JSON.parse(r.media_json) as Array<MediaRef>,
  // A part saved before delays existed has none.
  thread: (JSON.parse(r.thread_json) as Array<{ body: string; media: Array<MediaRef>; delayMinutes?: number; minLikes?: number; minReplies?: number }>).map((part) => ({ ...part, delayMinutes: part.delayMinutes ?? 0 })),
  canvas: JSON.parse(r.canvas_json) as Array<CanvasItem>,
  notes: JSON.parse(r.notes_json) as Array<typeof Note.Type>,
  attachedNotes: JSON.parse(r.attached_notes_json) as Array<string>,
  channelIds: JSON.parse(r.channel_ids_json) as Array<string>,
})

/** Each post's variants, as its content names them. */
const variantsOf = (postIds: ReadonlyArray<string>) =>
  Effect.map(
    all<{ post_id: string; channel_id: string; body: string | null; media_json: string | null; settings_json: string }>(
      "SELECT post_id, channel_id, body, media_json, settings_json FROM post_variant WHERE post_id IN (SELECT value FROM json_each(?1))",
      JSON.stringify(postIds),
    ),
    // SAFETY: settings_json holds what createPost and updatePost wrote with JSON.stringify of a variant's schema-checked PostSettings.
    // media_json holds the account's own media as checked, and is NULL while the account uses the post's.
    (rows) => new Map([...Map.groupBy(rows, (r) => r.post_id)].map(([postId, variants]) => [
      postId, variants.map((x) => ({ channelId: x.channel_id, body: x.body, ...(x.media_json !== null && { media: JSON.parse(x.media_json) as Array<MediaRef> }), ...(JSON.parse(x.settings_json) as PostSettings) })),
    ])),
  )

/** What a post says, without its copies: all that an edit or a schedule starts from. */
const savedContent = (r: PostRow) =>
  Effect.map(variantsOf([r.id]), (variants) => ({
    body: r.body,
    ...storedJson(r),
    plannedAt: r.planned_at,
    shortenLinks: r.shorten_links === 1,
    variants: variants.get(r.id) ?? [],
  }))

/** The posts as the API answers them, with their copies as read: the copies come last, so what is announced from them is as fresh as it can be. */
const hydrate = (rows: ReadonlyArray<PostRow>, accounts?: ReadonlyMap<string, ChannelRow>) =>
  Effect.gen(function* () {
    const ids = rows.map((r) => r.id)
    const variants = yield* variantsOf(ids)

    const open = yield* all<{ post_id: string; n: number }>(
      "SELECT post_id, COUNT(*) AS n FROM review_comment WHERE kind = 'comment' AND resolved_at IS NULL AND post_id IN (SELECT value FROM json_each(?1)) GROUP BY post_id",
      JSON.stringify(ids),
    )

    const links = yield* shortLinksOf(ids)
    const openComments = new Map(open.map((o) => [o.post_id, o.n]))
    const copies = yield* readCopiesOfPosts(ids, accounts)

    const posts = rows.map(
      (r): Post => ({
        id: r.id,
        body: r.body,
        ...storedJson(r),
        plannedAt: r.planned_at,
        revision: r.revision,
        seriesId: r.series_id,
        shortenLinks: r.shorten_links === 1,
        shortLinks: (links.get(r.id) ?? []).map(toShortLink),
        variants: variants.get(r.id) ?? [],
        publications: (copies.get(r.id) ?? []).map((copy) => copy.publication),
        review: { state: r.review_state, needsApproval: r.needs_approval === 1, openComments: openComments.get(r.id) ?? 0 },
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }),
    )

    return { posts, copies }
  })

const postRow = (workspaceId: string, id: string) =>
  first<PostRow>("SELECT * FROM post WHERE workspace_id = ?1 AND id = ?2", workspaceId, id).pipe(
    Effect.filterOrFail((row): row is PostRow => row !== null, () => new NotFound({ message: "Post not found." })),
  )

export const getPost = (workspaceId: string, id: string) =>
  postRow(workspaceId, id).pipe(
    Effect.flatMap((row) => hydrate([row])),
    Effect.map(({ posts }) => posts[0]!),
  )

/** The post after a change to it, with its copies announced from the same read. `accounts` are those the change has already read. */
const changedPost = (workspaceId: string, id: string, accounts?: ReadonlyMap<string, ChannelRow>) =>
  Effect.gen(function* () {
    const row = yield* postRow(workspaceId, id)
    const { posts, copies } = yield* hydrate([row], accounts)
    yield* announceRows((copies.get(id) ?? []).map((copy) => copy.changed))

    return posts[0]!
  })

/** One page of a workspace's posts, most recently edited first; `q` keeps posts whose body holds it, ignoring ASCII case (SQLite's lower() folds A to Z only). */
export const listPosts = (workspaceId: string, q: { readonly limit?: number | undefined; readonly offset?: number | undefined; readonly cursor?: string | undefined; readonly q?: string | undefined }) =>
  Effect.gen(function* () {
    const after = yield* decodeCursor(q.cursor)
    // SQLite reads a negative LIMIT as no limit.
    const limit = Math.max(1, Math.min(q.limit ?? 50, 200))

    // One row more than the page shows whether another follows.
    const rows = yield* all<PostRow>(
      `SELECT * FROM post WHERE workspace_id = ?1 AND (?4 IS NULL OR instr(lower(body), lower(?4)) > 0)
         ${after ? "AND (updated_at, id) < (?5, ?6)" : ""}
       ORDER BY updated_at DESC, id DESC LIMIT ?2 OFFSET ?3`,
      workspaceId, limit + 1, Math.max(0, q.offset ?? 0), q.q || null, ...(after ? [after.time, after.id] : []),
    )

    const { page, announce } = pageOf(rows, limit, (row) => row.updated_at)
    yield* announce

    return (yield* hydrate(page)).posts
  })

/**
 * Checks the post's media and its canvas against the workspace's assets in
 * one query. Media gets its alt text resolved when `publishing` (what is
 * published needs it, and a missing one is described by the model); a draft
 * keeps the alt text as sent, or the asset's own caption, and calls no model.
 * Canvas items only need to exist, and may repeat media: the canvas is the
 * draft's scratch space, the post is the selection. The media of a thread's
 * parts is checked the same way, and answered per part in `thread`.
 */
const checkMedia = (workspaceId: string, media: ReadonlyArray<MediaRef>, canvas: ReadonlyArray<CanvasItem>, publishing: boolean, parts: ReadonlyArray<ReadonlyArray<MediaRef>> = [], variants: PostContent["variants"] = []) =>
  Effect.gen(function* () {
    // An account's own media list, checked like the post's; a variant without one uses the shared media.
    const own = variants.flatMap((v) => (v.media ? [{ channelId: v.channelId, media: v.media }] : []))
    const every = [...media, ...parts.flat(), ...own.flatMap((v) => v.media)]
    const assets = yield* findAssets(workspaceId, [...new Set([...every.map((m) => m.assetId), ...canvas.flatMap((item) => "assetId" in item ? [item.assetId] : [])])])
    const problems: Record<string, Array<string>> = {}

    const problem = (field: "media" | "canvas", message: string) => {
      const list = (problems[field] ??= [])

      if (!list.includes(message)) list.push(message)
    }

    const resolved: Array<MediaRef> = []

    for (const m of every) {
      const asset = assets.get(m.assetId)

      if (!asset) {
        problem("media", `Unknown media ${m.assetId}.`)
        continue
      }

      const known = m.alt?.trim() || asset.description?.trim()
      // A description that could not be written says why (the trial's daily number, say) beside the plain "needs alt text".
      const alt = known || (publishing ? yield* describeAsset(asset).pipe(Effect.catch((e) => Effect.sync(() => (problem("media", e.message), "")))) : "")

      if (!alt && publishing) problem("media", NO_ALT_TEXT)
      else resolved.push({ assetId: m.assetId, alt })
    }

    for (const item of canvas) if ("assetId" in item && !assets.has(item.assetId)) problem("canvas", `Unknown media ${item.assetId}.`)
    const messages = Object.values(problems).flat()

    if (messages.length > 0) return yield* new Invalid({ message: [...new Set(messages)].join(" "), problems })

    // Nothing was refused, so `resolved` holds every reference in order and splits back into the parts.
    const starts = parts.map((_, i) => media.length + parts.slice(0, i).reduce((n, part) => n + part.length, 0))
    let next = media.length + parts.reduce((n, part) => n + part.length, 0)

    const ownResolved = new Map(own.map((v) => {
      const refs = resolved.slice(next, next + v.media.length)
      next += v.media.length

      return [v.channelId, refs] as const
    }))

    return {
      resolved: resolved.slice(0, media.length),
      thread: parts.map((part, i) => resolved.slice(starts[i], starts[i]! + part.length)),
      /** Each account's own media with alt text resolved; an account not here uses `resolved`. */
      variants: ownResolved,
      assets,
    }
  })

/** Refuses a canvas over its bound (422) before a save copies, hashes or looks up any of it. */
const checkCanvasSize = (content: PostContent) => {
  const message = `The canvas holds ${MAX_CANVAS_ITEMS} items.`

  return (content.canvas?.length ?? 0) > MAX_CANVAS_ITEMS ? Effect.fail(new Invalid({ message, problems: { canvas: [message] } })) : Effect.void
}

const checkNotes = (content: PostContent) => {
  const notes = content.notes ?? []
  const attached = content.attachedNotes ?? []
  const ids = new Set<string>()
  const problems: Record<string, Array<string>> = {}
  const problem = (field: string, message: string) => (problems[field] ??= []).push(message)

  if (notes.length > MAX_NOTES) problem("notes", `A post can keep up to ${MAX_NOTES} notes.`)

  for (const note of notes) {
    if (ids.has(note.id)) problem("notes", `Duplicate note id ${note.id}.`)
    ids.add(note.id)

    if (note.name.length > MAX_NOTE_NAME) problem("notes", `${note.name} has a name over ${MAX_NOTE_NAME} characters.`)

    if (note.text.length > MAX_NOTE_CHARS) problem("notes", `${note.name} is over ${MAX_NOTE_CHARS} characters.`)
  }

  for (const id of attached) if (!ids.has(id)) problem("attachedNotes", `Attached note ${id} does not exist.`)

  for (const item of content.canvas ?? []) {
    if ("noteId" in item && !ids.has(item.noteId)) problem("canvas", `Canvas note ${item.noteId} does not exist.`)
  }

  return Object.keys(problems).length
    ? Effect.fail(new Invalid({ message: Object.values(problems).flat().join(" "), problems }))
    : Effect.void
}

/** Variants that change anything: their own text, or settings. */
const kept = (variants: PostContent["variants"]) => (variants ?? []).filter((v) => v.body !== null || v.tiktok || v.youtube || v.pinterest || v.media || v.xCommunityId || v.later)

/** The settings a variant stores. A community link is saved as its number; text that is neither stays as typed, so validation can name it. */
const settingsOf = (v: NonNullable<PostContent["variants"]>[number]): PostSettings => ({
  ...(v.tiktok && { tiktok: v.tiktok }),
  ...(v.youtube && { youtube: v.youtube }),
  ...(v.pinterest && { pinterest: v.pinterest }),
  ...(v.xCommunityId && { xCommunityId: xCommunityIdOf(v.xCommunityId) ?? v.xCommunityId.trim() }),
  ...(v.later && { later: v.later }),
})

/** `media` holds each account's own media as checked, so the alt text saved is the resolved one. */
const variantStatements = (postId: string, variants: PostContent["variants"], media: CheckedMedia) => [
  stmt("DELETE FROM post_variant WHERE post_id = ?1", postId),
  ...kept(variants).map((v) =>
    stmt(
      "INSERT INTO post_variant (post_id, channel_id, body, media_json, settings_json) VALUES (?1, ?2, ?3, ?4, ?5)",
      postId, v.channelId, v.body, media.variants.has(v.channelId) ? JSON.stringify(media.variants.get(v.channelId)) : null, JSON.stringify(settingsOf(v)),
    )),
]

/** The workspace's channels among `ids`, by id, whatever their status. */
const channelsNamed = (workspaceId: string, ids: ReadonlyArray<string>) =>
  ids.length === 0 ? Effect.succeed(new Map<string, ChannelRow>()) : Effect.map(channelsByIds(workspaceId, [...new Set(ids)]), (rows) => new Map(rows.map((r) => [r.id, r])))

const variantChannelIds = (content: PostContent) => (content.variants ?? []).map((v) => v.channelId)

/**
 * Variants and the chosen channels must be among the workspace's `channels`. A
 * channel that needs reconnecting may stay chosen on a draft, so the choice
 * survives the reconnect; targetsOf refuses it when the post is scheduled.
 */
const checkChannels = (content: PostContent, channels: ReadonlyMap<string, ChannelRow>) => {
  if (variantChannelIds(content).some((id) => !channels.has(id))) return Effect.fail(new Invalid({ message: "Unknown variant channel." }))
  const unknown = channelIdsOf(content).filter((id) => !channels.has(id))

  return unknown.length > 0
    ? Effect.fail(new Invalid({ message: "Unknown channel.", problems: { channelIds: unknown.map((id) => `Unknown channel ${id}.`) } }))
    : Effect.void
}

/** The canvas as saved: the fields of the contract, in the order sent. */
const canvasOf = (content: PostContent) => (content.canvas ?? []).map((item) => "assetId" in item
  ? { assetId: item.assetId, x: item.x, y: item.y, w: item.w, h: item.h, z: item.z }
  : { noteId: item.noteId, x: item.x, y: item.y, w: item.w, h: item.h, z: item.z })

/** The chosen channels as saved: each once, in the order sent. */
const channelIdsOf = (content: PostContent) => [...new Set(content.channelIds ?? [])]

// Persist the caller's intent, not resolved alt text or a clamped due time:
// replaying "publish now" must still match after publication finishes.
const mutationKey = (content: PostContent & { readonly needsApproval?: boolean | undefined }, expectedRevision?: number) =>
  Effect.promise(() => sha256Hex(JSON.stringify({
    body: content.body,
    media: (content.media ?? []).map(({ assetId, alt }) => ({ assetId, alt })),
    notes: content.notes ?? [],
    attachedNotes: content.attachedNotes ?? [],
    // A moved item is an edit, so positions are part of the key; the order is not, so the same set replays however it was sent.
    canvas: canvasOf(content).sort((a, b) => (("assetId" in a ? a.assetId : a.noteId) ?? "").localeCompare(("assetId" in b ? b.assetId : b.noteId) ?? "") || a.z - b.z || a.x - b.x || a.y - b.y),
    variants: kept(content.variants).map(({ channelId, body, tiktok, youtube, pinterest, media, xCommunityId, later }) => ({ channelId, body, tiktok, ...(youtube && { youtube }), ...(pinterest && { pinterest }), media: media?.map(({ assetId, alt }) => ({ assetId, alt })), ...(xCommunityId && { xCommunityId }), ...(later && { later }) }))
      .sort((a, b) => a.channelId.localeCompare(b.channelId)),
    channelIds: channelIdsOf(content).sort(),
    // Only a planned time joins the key, so a save made before this field existed still replays.
    ...(content.plannedAt != null && { plannedAt: content.plannedAt }),
    // Likewise a thread, in the order sent.
    ...((content.thread?.length ?? 0) > 0 && { thread: threadOf(content).map((part) => ({ body: part.body, media: part.media.map(({ assetId, alt }) => ({ assetId, alt })), ...(part.delayMinutes > 0 && { delayMinutes: part.delayMinutes }), ...(part.minLikes && { minLikes: part.minLikes }), ...(part.minReplies && { minReplies: part.minReplies }) })) }),
    // Likewise only when on, so a replay of a save made before approval existed still matches.
    ...(content.needsApproval && { needsApproval: true }),
    // And this one, for saves made before short links existed.
    ...(content.shortenLinks && { shortenLinks: true }),
    // Only when named, so a replay of a schedule made before it existed still matches.
    schedule: content.schedule && { channelIds: [...new Set(content.schedule.channelIds)].sort(), dueAt: content.schedule.dueAt ?? null, repeat: content.schedule.repeat, ...(content.schedule.endSeries && { endSeries: content.schedule.endSeries }) },
    expectedRevision,
  })))

/** The checked schedule time and its user-facing validation result. */
interface CheckedScheduleTime {
  readonly dueAt?: number
  readonly problem?: string
}

/** One schedule-time check shared by dry runs and writes; omitted times mean now. */
const checkedScheduleTime = (schedule: typeof ScheduleInput.Type, now: number): CheckedScheduleTime => {
  const due = dueAtOf(schedule)

  if (Predicate.hasProperty(due, "problem")) return { problem: due.problem }

  if (due !== undefined && due < now) return { dueAt: due, problem: "Schedule time must be in the future." }

  return due === undefined ? {} : { dueAt: due }
}

/**
 * A schedule's time in UTC milliseconds (undefined: now), or Invalid when it cannot be read. `refusePast` is Invalid for a time
 * already gone: a save runs it only after it has answered a replay, which may arrive after the time it names.
 */
const readScheduleTime = (schedule: typeof ScheduleInput.Type) => {
  const { dueAt, problem } = checkedScheduleTime(schedule, Date.now())
  const refused = problem === undefined ? undefined : new Invalid({ message: problem, problems: { schedule: [problem] } })

  return refused && dueAt === undefined
    ? Effect.fail(refused)
    : Effect.succeed({ dueAt, refusePast: refused ? Effect.fail(refused) : Effect.void })
}

/** The content with its schedule's time read into `dueAt`, so replay compares the time and not how it was written. */
const withDueAt = <C extends { readonly schedule?: typeof ScheduleInput.Type | undefined }>(input: C) =>
  input.schedule
    ? Effect.map(readScheduleTime(input.schedule), ({ dueAt, refusePast }) => ({ content: { ...input, schedule: { channelIds: input.schedule!.channelIds, dueAt, repeat: input.schedule!.repeat, endSeries: input.schedule!.endSeries } }, refusePast }))
    : Effect.succeed({ content: input, refusePast: Effect.void })

/** When a schedule's first copy departs: its time, never before now; with a repeat, the first match of the rule at or after it. */
const firstDue = (schedule: { readonly dueAt?: number | undefined; readonly repeat?: RepeatRule | undefined }, now: number) => {
  const start = Math.max(schedule.dueAt ?? now, now)

  if (!schedule.repeat) return Effect.succeed(start)
  const at = nextOccurrence(schedule.repeat, start - 1)

  if (at !== null) return Effect.succeed(at)
  const message = "The repeat has no occurrence from that time on. Check its end date."

  return Effect.fail(new Invalid({ message, problems: { repeat: [message] } }))
}

/** The series row for a post that has just taken `series_id`. */
const insertSeries = (o: { readonly id: string; readonly workspaceId: string; readonly postId: string; readonly rule: RepeatRule; readonly channelIds: ReadonlyArray<string>; readonly at: number; readonly now: number }) =>
  stmt(
    `INSERT INTO series (id, workspace_id, rule_json, state, created_count, last_at, last_post_id, created_at, updated_at, channel_ids_json)
     VALUES (?1, ?2, ?3, 'active', 1, ?4, ?5, ?6, ?6, ?7)`,
    o.id, o.workspaceId, JSON.stringify(o.rule), o.at, o.postId, o.now, JSON.stringify(o.channelIds),
  )

/**
 * Makes an existing post the first occurrence of a new series and ends the series it was in. Run right
 * after the post's own update: the old series' cancel must not reach this post's copies, kept or new.
 */
const restartSeries = (o: { readonly id: string; readonly workspaceId: string; readonly post: PostRow; readonly rule: RepeatRule; readonly channelIds: ReadonlyArray<string>; readonly at: number; readonly now: number }) => [
  stmt("UPDATE post SET series_id = ?1, series_index = 0 WHERE id = ?2", o.id, o.post.id),
  insertSeries({ id: o.id, workspaceId: o.workspaceId, postId: o.post.id, rule: o.rule, channelIds: o.channelIds, at: o.at, now: o.now }),
  ...(o.post.series_id ? endSeries(o.post.series_id, o.now, { postId: o.post.id, workspaceId: o.workspaceId, keep: [] }) : []),
]

/**
 * Ends the series the schedule names in the post's own write: it is a no-op unless the series is this workspace's and still active. Run
 * before the new copies go in, so the cancel cannot reach them; the series is often the post's own, so the copies the write keeps are
 * named in `keep`.
 */
const endNamedSeries = (o: { readonly workspaceId: string; readonly postId: string; readonly endSeries?: string | undefined; readonly keep: ReadonlyArray<string>; readonly now: number }) =>
  o.endSeries ? endSeries(o.endSeries, o.now, o) : []

const conflict = () => new Conflict({ message: "The post changed or this request cannot be replayed. Reload it before editing." })

const LOST_SAVE = "a save lost its post"

/**
 * Commits a save whole or not at all, and answers whether it won the post. `update` is the post's own write, and the only one that gives the
 * post `token`: it finds no row when the post changed since the save read it. The next statement then fails, which makes D1 undo the whole
 * batch, so the statements in `rest` need not ask whether the save won. SQL raises an error of its own only inside a trigger, so the error is
 * a JSON path that cannot be read, which D1's message quotes.
 */
const commitSave = (o: { readonly postId: string; readonly token: string; readonly update: D1PreparedStatement; readonly rest: ReadonlyArray<D1PreparedStatement> }) =>
  batch([
    o.update,
    stmt("SELECT CASE WHEN EXISTS (SELECT 1 FROM post WHERE id = ?1 AND mutation_token = ?2) THEN 1 ELSE json_extract('{}', ?3) END", o.postId, o.token, LOST_SAVE),
    ...o.rest,
  ]).pipe(
    Effect.as(true),
    Effect.catchDefect((defect) => (defect instanceof Error && defect.message.includes(LOST_SAVE) ? Effect.succeed(false) : Effect.die(defect))),
  )

export const createPost = (workspaceId: string, input: typeof CreatePostInput.Type) =>
  Effect.gen(function* () {
    if (input.schedule || input.shortenLinks) yield* requireEntitled(workspaceId)

    if (input.schedule) yield* requirePostAccounts(workspaceId, input.schedule.channelIds)
    yield* checkCanvasSize(input)
    yield* checkNotes(input)
    const { content, refusePast } = yield* withDueAt(input)

    if (content.schedule?.endSeries) return yield* new Invalid({ message: "A new post has no series to end. Send endSeries when scheduling an existing post.", problems: { schedule: ["endSeries needs an existing post."] } })

    if (content.id !== undefined && !/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(content.id)) {
      return yield* new Invalid({ message: "Post id must be a canonical uppercase ULID." })
    }

    const id = content.id ?? ulid()
    const key = yield* mutationKey(content)
    const existing = yield* first<PostRow>("SELECT * FROM post WHERE id = ?1", id)

    if (existing?.workspace_id === workspaceId && existing.mutation_key === key) return yield* getPost(workspaceId, id)
    yield* refusePast

    if (existing) return yield* conflict()

    // After the replay above: a retry of a post that exists is not a new post.
    yield* requirePostRoom(workspaceId, 1)
    const media = yield* checkMedia(workspaceId, content.media ?? [], content.canvas ?? [], content.schedule !== undefined, threadOf(content).map((part) => part.media), content.variants)
    const channels = yield* channelsNamed(workspaceId, [...variantChannelIds(content), ...channelIdsOf(content), ...(content.schedule?.channelIds ?? [])])
    yield* checkChannels(content, channels)
    const now = Date.now()
    const token = ulid()
    const dueAt = content.schedule ? yield* firstDue(content.schedule, now) : now
    const repeat = content.schedule?.repeat
    const seriesId = repeat ? ulid() : null

    const plan = content.schedule
      ? yield* planPublications({ workspaceId, postId: id, revision: 1, content, media,
          targets: yield* targetsOf(channels, [...new Set(content.schedule.channelIds)]), open: [], stopped: Effect.succeed([]), dueAt })
      : { copies: [], statements: [] }

    if (content.schedule) yield* armBefore(workspaceId, dueAt)

    const won = yield* commitSave({
      postId: id,
      token,
      update: stmt(`INSERT INTO post (id, workspace_id, body, media_json, canvas_json, channel_ids_json, revision, created_at, updated_at, mutation_key, mutation_token, notes_json, attached_notes_json, planned_at, needs_approval, series_id, series_index, thread_json, shorten_links)
            SELECT ?1, ?2, ?3, ?4, ?8, ?9, 1, ?5, ?5, ?6, ?7, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17 WHERE ${allConnected("?2", "?18")} ON CONFLICT (id) DO NOTHING`,
        id, workspaceId, content.body, JSON.stringify(media.resolved), now, key, token, JSON.stringify(canvasOf(content)), JSON.stringify(channelIdsOf(content)), JSON.stringify(content.notes ?? []), JSON.stringify(content.attachedNotes ?? []), content.plannedAt ?? null, content.needsApproval ? 1 : 0, seriesId, seriesId === null ? null : 0, JSON.stringify(resolvedThread(content, media)), content.shortenLinks ? 1 : 0, JSON.stringify(content.schedule?.channelIds ?? [])),
      rest: [
        ...(repeat && seriesId ? [insertSeries({ id: seriesId, workspaceId, postId: id, rule: repeat, channelIds: [...new Set(content.schedule!.channelIds)], at: dueAt, now })] : []),
        ...variantStatements(id, content.variants, media),
        ...plan.statements,
      ],
    })

    // Another request made this id first, and the same one sent twice gets the post it made; or an account was disconnected, and nothing was made.
    if (!won) {
      const saved = yield* first<PostRow>("SELECT * FROM post WHERE id = ?1", id)

      return yield* saved?.workspace_id === workspaceId && saved.mutation_key === key ? getPost(workspaceId, id) : conflict()
    }

    if (content.schedule) yield* emitScheduled(workspaceId, id, plan.copies, token)

    if (content.schedule && dueAt <= now) yield* claim(now, plan.copies.map((copy) => copy.id))

    return yield* changedPost(workspaceId, id, channels)
  }).pipe(Effect.catchTag("NotFound", Effect.die))

/** The channels to publish to, or why some cannot. */
const targetsOf = (channels: ReadonlyMap<string, ChannelRow>, channelIds: ReadonlyArray<string>) => {
  const problems: Record<string, Array<string>> = {}

  for (const id of channelIds) {
    const row = channels.get(id)

    if (!row) problems[id] = ["Unknown channel."]
    else if (row.status !== "active") problems[id] = [`${row.handle} needs reconnecting before it can publish.`]
  }

  return Object.keys(problems).length > 0
    ? Effect.fail(new Invalid({ message: "Some channels cannot publish.", problems }))
    : Effect.succeed(channelIds.map((id) => channels.get(id)!))
}

type CheckedMedia = Effect.Success<ReturnType<typeof checkMedia>>

/** The thread to store: each part's text with its media's alt text resolved. */
const resolvedThread = (content: PostContent, media: CheckedMedia) => threadOf(content).map(({ body, delayMinutes, minLikes, minReplies }, i) => ({ body, media: media.thread[i]!, delayMinutes, ...(minLikes && { minLikes }), ...(minReplies && { minReplies }) }))

/** The timing of one follow-up part on one network: the account's own when it names one, else the part's, minus a count the network's scopes cannot read. */
const timingOn = (network: ChannelRow["network"], part: PartTiming, later: PartTiming | undefined): PartTiming => {
  const wanted = later ?? part
  const counts = PART_COUNTS[network] ?? []

  return {
    ...(wanted.delayMinutes && { delayMinutes: wanted.delayMinutes }),
    ...(wanted.minLikes && counts.includes("likes") && { minLikes: wanted.minLikes }),
    ...(wanted.minReplies && counts.includes("replies") && { minReplies: wanted.minReplies }),
  }
}

/** The targets on a network PostJr does not read during the trial whose copy would wait for likes or replies. */
const gatedTargets = (targets: ReadonlyArray<Pick<ChannelRow, "id" | "network">>, content: PostContent) => {
  const variants = new Map((content.variants ?? []).map((v) => [v.channelId, v]))

  return targets.flatMap((t) =>
    TRIAL_UNREAD_NETWORKS.includes(t.network) && threadOf(content).some((part) => hasGate(timingOn(t.network, part, variants.get(t.id)?.later ?? undefined))) ? [t.id] : [])
}

/** The TikTok targets whose copy goes to the creator's inbox as a draft. */
const inboxTargets = (targets: ReadonlyArray<Pick<ChannelRow, "id" | "network">>, content: PostContent) => {
  const variants = new Map((content.variants ?? []).map((v) => [v.channelId, v]))

  return targets.flatMap((t) => (t.network === "tiktok" && variants.get(t.id)?.tiktok?.mode === "inbox" ? [t.id] : []))
}

/**
 * Until TikTok audits the app it refuses every direct post to a public account, so scheduling one is refused now rather than failing at publish time.
 * A TikTok read that fails adds no problem: the publish-time check still decides.
 */
const tiktokDirectProblems = (targets: ReadonlyArray<ChannelRow>, content: PostContent) => {
  const variants = new Map((content.variants ?? []).map((v) => [v.channelId, v]))
  const direct = tiktokAppAudited ? [] : targets.filter((t) => t.network === "tiktok" && variants.get(t.id)?.tiktok?.mode !== "inbox")

  return Effect.forEach(direct, (target) =>
    tiktokCreatorFor(target).pipe(
      Effect.map((creator) => (creator.canPostDirect ? [] : [[target.id, [TIKTOK_PUBLIC_UNAUDITED]] as const])),
      Effect.catchCause(() => Effect.succeed([])),
    ), { concurrency: "unbounded" }).pipe(Effect.map((found) => Object.fromEntries(found.flat())))
}

/** The one per-target validation used by both dry runs and publication planning. */
const validateTarget = (
  target: Pick<ChannelRow, "id" | "network" | "handle" | "status" | "config_json">,
  content: PostContent,
  media: CheckedMedia,
  publishing: boolean,
  variants: ReadonlyMap<string, NonNullable<PostContent["variants"]>[number]>,
) => {
  const variant = variants.get(target.id)
  const text = withNotes(variant?.body ?? content.body, content.notes ?? [], content.attachedNotes ?? [])
  const rules = rulesFor(target.network, limitsOf(target))
  const factsOfRefs = (refs: ReadonlyArray<MediaRef>) => refs.map((m) => factsOf(media.assets.get(m.assetId)!))
  const followUps = threadOf(content)
  // A network that sends no threads posts part 1 alone.
  const sent = sendsParts(target.network) ? followUps : []
  const comments = COMMENTS.has(target.network)

  // The network counts the text it receives: the short links, whose length is the same whatever the codes are.
  const received = (part: string) => (content.shortenLinks ? withShortLinks(part, env.APP_URL) : part)

  // Limits apply to the media this account will actually get. A comment is text only, so it needs no media and takes none.
  const mainFacts = factsOfRefs(media.variants.get(target.id) ?? media.resolved)

  const parts = [{ text, facts: mainFacts, comment: false }, ...sent.map((part, i) => ({ text: part.body, facts: factsOfRefs(media.thread[i]!), comment: comments }))].map((part, i) => ({
    index: i + 1,
    text: part.text,
    length: rules.length(received(part.text)),
    limit: charLimit(rules, part.facts.some((m) => m.kind === "image")),
    problems: part.comment
      ? [
          ...(part.text.trim() === "" ? ["Write the comment."] : []),
          ...(part.facts.length > 0 ? [`${rules.label} comments are text only.`] : []),
          ...(rules.length(received(part.text)) > rules.maxChars ? [`${rules.length(received(part.text))} of ${rules.maxChars} characters.`] : []),
        ]
      : validateVariant(rules, received(part.text), part.facts),
  }))

  // Each part is judged on its own, and a thread names the part so the fix is easy to find.
  const named = (part: (typeof parts)[number]) => (parts.length > 1 ? part.problems.map((p) => `Part ${part.index}: ${p}`) : part.problems)

  const problems = [
    ...parts.flatMap(named),
    ...(target.network === "tiktok" ? tiktokProblems(variant?.tiktok, mainFacts.some((m) => m.kind === "image")) : []),
    ...(target.network === "youtube" ? youtubeProblems(variant?.youtube, text) : []),
    ...(target.network === "pinterest" ? pinterestProblems(variant?.pinterest) : []),
    ...(variant?.xCommunityId
      ? target.network !== "x" ? ["X Communities are only for X accounts."] : xCommunityIdOf(variant.xCommunityId) === null ? [X_COMMUNITY_PROBLEM] : []
      : []),
  ]

  if (publishing && target.status !== "active") problems.push(`${target.handle} needs reconnecting before it can publish.`)
  const left = followUps.length - sent.length

  // A part that waits for a count the network's scopes cannot read goes right away, and the person is told.
  const unread = sent.filter((part) => hasGate(variant?.later ?? part) && !hasGate(timingOn(target.network, part, variant?.later ?? undefined))).length

  const notes = [
    ...(left > 0 ? [`${rules.label} does not send threads, so only part 1 is posted and the other ${left === 1 ? "part is" : `${left} parts are`} left out.`] : []),
    ...(comments && sent.length > 0 ? [`${rules.label} sends parts 2 to ${sent.length + 1} as comments on the post, in order.`] : []),
    ...(unread > 0 ? [`${rules.label} does not let PostJr read this post's counts, so ${unread === 1 ? "the part that waits for them goes" : `the ${unread} parts that wait for them go`} right away.`] : []),
  ]

  return { channelId: target.id, network: target.network, text, length: parts[0]!.length, limit: parts[0]!.limit, problems, parts, notes }
}

/** TikTok asks for its AI-generated label on realistic AI content: a copy with a generated image carries it unless the person chose otherwise. */
const labelledGenerated = (settings: TikTokSettings | undefined, assets: ReadonlyMap<string, AssetRow>, refs: ReadonlyArray<MediaRef>) =>
  settings && settings.aiGenerated === undefined && refs.some((ref) => assets.get(ref.assetId)?.generated_model) ? { ...settings, aiGenerated: true } : settings

/** What each channel's copy publishes: its text after variants, the media as stored, and its network's settings. */
const snapshotter = (content: PostContent, media: CheckedMedia) => {
  const variants = new Map((content.variants ?? []).map((v) => [v.channelId, v]))
  const shared = snapshotMedia(media.assets, media.resolved)
  const followUps = threadOf(content)

  return (target: Pick<ChannelRow, "id" | "network">): Snapshot => {
    const variant = variants.get(target.id)
    const own = media.variants.get(target.id)
    const files = own ? snapshotMedia(media.assets, own) : shared

    const thread = followUps.map((part, i) => {
      const timing = timingOn(target.network, part, variant?.later ?? undefined)

      return {
        text: part.body,
        ...snapshotMedia(media.assets, media.thread[i]!),
        ...(timing.delayMinutes && { delayMinutes: timing.delayMinutes }),
        ...(timing.minLikes && { minLikes: timing.minLikes }),
        ...(timing.minReplies && { minReplies: timing.minReplies }),
      }
    })

    // The snapshot of a TikTok post is also the record of the owner's consent to TikTok's terms, given by scheduling it.
    return {
      text: withNotes(variant?.body ?? content.body, content.notes ?? [], content.attachedNotes ?? []),
      ...files,
      settings: target.network === "tiktok"
        ? { tiktok: labelledGenerated(variant?.tiktok, media.assets, own ?? media.resolved) }
        : target.network === "youtube"
          ? { youtube: variant?.youtube }
          : target.network === "pinterest"
            ? { pinterest: variant?.pinterest }
            : target.network === "x" && variant?.xCommunityId ? { xCommunityId: xCommunityIdOf(variant.xCommunityId) ?? undefined } : undefined,
      ...(sendsParts(target.network) && thread.length > 0 && { thread }),
      ...(COMMENTS.has(target.network) && thread.length > 0 && { comments: true as const }),
      ...(content.shortenLinks && { shorten: true as const }),
    }
  }
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** A read-only validation pass. It deliberately never calls planPublications, which creates D1 statements. */
export const checkPost = (workspaceId: string, input: PostContent) =>
  Effect.gen(function* () {
    const problems: Record<string, Array<string>> = {}

    const add = (field: string, messages: ReadonlyArray<string>) => {
      if (messages.length) problems[field] = [...(problems[field] ?? []), ...messages]
    }

    const notes = yield* Effect.result(checkNotes(input))

    if (Result.isFailure(notes)) add("notes", notes.failure.problems ? Object.values(notes.failure.problems).flat() : [notes.failure.message])

    const canvas = yield* Effect.result(checkCanvasSize(input))

    if (Result.isFailure(canvas)) add("canvas", canvas.failure.problems ? Object.values(canvas.failure.problems).flat() : [canvas.failure.message])

    const checkedSchedule = input.schedule ? checkedScheduleTime(input.schedule, Date.now()) : undefined
    const invalidTime = checkedSchedule?.problem !== undefined

    if (checkedSchedule?.problem) add("schedule", [checkedSchedule.problem])

    const publishing = input.schedule !== undefined
    const mediaResult = yield* Effect.result(checkMedia(workspaceId, input.media ?? [], input.canvas ?? [], publishing, threadOf(input).map((part) => part.media), input.variants))
    const media = Result.isSuccess(mediaResult) ? mediaResult.success : undefined

    if (Result.isFailure(mediaResult)) {
      for (const [field, messages] of Object.entries(mediaResult.failure.problems ?? { media: [mediaResult.failure.message] })) add(field, messages)
    }

    const channelIds = [...new Set(input.schedule?.channelIds ?? input.channelIds ?? [])]

    const channelContent = input.schedule ? { ...input, channelIds: input.schedule.channelIds } : input
    const channels = yield* channelsNamed(workspaceId, [...variantChannelIds(input), ...channelIds])
    const channelCheck = yield* Effect.result(checkChannels(channelContent, channels))

    if (Result.isFailure(channelCheck)) {
      for (const [field, messages] of Object.entries(channelCheck.failure.problems ?? { channels: [channelCheck.failure.message] })) add(field, messages)
    }

    let targets: ReadonlyArray<ChannelRow> = []

    if (publishing && input.schedule && !invalidTime) {
      const loaded = yield* Effect.result(targetsOf(channels, channelIds))

      if (Result.isSuccess(loaded)) targets = loaded.success
      else for (const [field, messages] of Object.entries(loaded.failure.problems ?? { channels: [loaded.failure.message] })) add(field, messages)
    } else {
      // The order the answer has always listed them in: the (workspace, network, external id) index's.
      targets = channelIds.flatMap((id) => channels.get(id) ?? []).toSorted((a, b) => compareText(a.network, b.network) || compareText(a.external_id, b.external_id))
    }

    const variants = new Map((input.variants ?? []).map((variant) => [variant.channelId, variant]))
    const channelResults = media ? targets.map((target) => validateTarget(target, input, media, publishing, variants)) : []

    for (const channel of channelResults) add(channel.channelId, channel.problems)

    // A dry run has no post id, so a post already scheduled counts its own copies here; the schedule itself does not.
    const limited = publishing && input.schedule && !invalidTime && targets.length > 0
      ? yield* scheduleLimits({ workspaceId, targets, dueAt: Math.max(checkedSchedule?.dueAt ?? Date.now(), Date.now()), threadParts: threadOf(input).length, gated: gatedTargets(targets, input), inbox: inboxTargets(targets, input) })
      : undefined

    for (const [id, messages] of Object.entries(limited?.channels ?? {})) add(id, messages)

    if (publishing && input.schedule && !invalidTime) {
      for (const [id, messages] of Object.entries(yield* tiktokDirectProblems(targets, channelContent))) add(id, messages)
    }

    if (limited?.schedule) add("schedule", [limited.schedule])

    return { channels: channelResults.map((c) => ({ ...c, notes: [...c.notes, ...(limited?.notes[c.channelId] ?? [])] })), problems }
  })

const sameContent = (a: SnapshotPart | undefined, b: SnapshotPart | undefined) =>
  a !== undefined && b !== undefined && JSON.stringify([a.text, a.images, a.video, a.items]) === JSON.stringify([b.text, b.images, b.video, b.items])

/** What a copy must still hold, at the moment its parts are taken, for a retry to resume from it (publication unaliased). */
const RESUMABLE = "deletion IS NULL"

/** The post's copies a retry may resume from, oldest first. */
const stoppedCopies = (postId: string) =>
  all<{ id: string; channel_id: string; snapshot_json: string }>(
    `SELECT id, channel_id, snapshot_json FROM publication WHERE post_id = ?1 AND state IN ('failed', 'cancelled', 'scheduled') AND ${RESUMABLE}
       AND ${HAS_SENT_PARTS} ORDER BY created_at, id`,
    postId,
  )

/**
 * Where a retry of a thread that stopped part way picks up, per channel: the latest failed, cancelled or waiting (scheduled) copy of
 * this post on the channel that has parts on the network, and how many of them (from the first) the new copy sends unchanged. An edited
 * part and everything after it is sent again, so the parts before it are never. `readyAt` is the earliest the next part
 * may go: the last kept part's sent time plus that part's delay. A copy anyone has asked to delete is never resumed, whether the
 * deletion is under way, done, or failed part way: some of its parts may already be gone from the network.
 */
const sentBefore = (stopped: ReturnType<typeof stoppedCopies>, snapshots: ReadonlyMap<string, Snapshot>) =>
  Effect.gen(function* () {
    const resumes = new Map<string, { readonly from: string; readonly count: number; readonly readyAt: number }>()

    if (![...snapshots.values()].some((snapshot) => snapshot.thread)) return resumes

    const copies = yield* stopped

    // The latest copy of each channel is the last one set.
    for (const [channelId, copy] of new Map(copies.map((c) => [c.channel_id, c]))) {
      const snapshot = snapshots.get(channelId)

      if (!snapshot?.thread) continue
      const earlier = partsOf(readSnapshot(copy))
      const parts = partsOf(snapshot)
      const sent = yield* all<{ idx: number; created_at: number }>("SELECT idx, created_at FROM publication_part WHERE publication_id = ?1 ORDER BY idx", copy.id)
      // The last part always stays to send: a copy with nothing left to send would never finish.
      const unchanged = sent.findIndex((row, i) => row.idx !== i || i >= parts.length - 1 || !sameContent(earlier[i], parts[i]))
      const count = unchanged === -1 ? sent.length : unchanged

      if (count > 0) resumes.set(channelId, { from: copy.id, count, readyAt: sent[count - 1]!.created_at + partDelayMs(parts[count]?.delayMinutes) })
    }

    return resumes
  })

/**
 * A waiting copy nothing was ever sent for, so a save may change what it holds and when it goes (publication unaliased). Every attempt
 * names itself in `attempt_id`, which nothing clears: the attempt count, the error and the wait for a rate limit start again with each
 * part, and none of them is written before an attempt. A copy that resumes an earlier one has parts and no attempt of its own yet.
 */
const UNTRIED = `state = 'scheduled' AND attempt_id IS NULL AND deletion IS NULL AND NOT ${HAS_SENT_PARTS}`

/** A copy that is waiting, on its way or failed: what a save or a schedule of its post looks at before it updates or replaces any. */
type OpenCopy = Pick<PublicationRow, "id" | "channel_id" | "revision" | "state" | "due_at" | "snapshot_json"> & { readonly untried: 0 | 1 }

const openCopies = (postId: string) =>
  all<OpenCopy>(`SELECT id, channel_id, revision, state, due_at, snapshot_json, (${UNTRIED}) AS untried FROM publication WHERE post_id = ?1 AND state NOT IN ('published', 'cancelled')`, postId)

/**
 * For the post's own write: no account in the JSON list was disconnected since the save read it. The post's token says that no copy the
 * save read has changed, but an account may have no copy yet. It leads with the workspace's disconnected accounts, which are few.
 */
const allConnected = (workspace: string, list: string) => `NOT EXISTS (SELECT 1 FROM channel WHERE workspace_id = ${workspace} AND status = 'disconnected' AND id IN (SELECT value FROM json_each(${list})))`

/**
 * The waiting copies of post ?1 in the JSON list ?2, of the `open` copies the save read. An UPDATE that names no other table writes as it
 * reads, so walking the post's live copies costs a row for each of them, and finding each by its id four. The walk is for a list that holds
 * over a quarter of them: with a text for each account, one walk for each text would read the square of the copies.
 */
const waitingCopies = (ids: ReadonlyArray<string>, open: ReadonlyArray<OpenCopy>) =>
  ids.length * 4 > open.length
    ? `WHERE post_id = ?1 AND ${LIVE_SQL} AND state = 'scheduled' AND instr(?2, id) > 0`
    : "FROM json_each(?2) kept WHERE publication.id = kept.value AND +post_id = ?1 AND state = 'scheduled'"

/**
 * Gives waiting copies that send the same thing their new content, and their new time when it changed: only then are the indexes on it
 * written. The post's token is the whole fence: whatever takes a waiting copy away from a save changes the token in the same batch (a
 * claim, a cancel, the end of its series, its account's disconnect), so the copies are still as the save read them.
 */
const updateInPlace = (o: { readonly postId: string; readonly ids: ReadonlyArray<string>; readonly open: ReadonlyArray<OpenCopy>; readonly revision: number; readonly snapshot: string; readonly dueAt: number | undefined; readonly now: number }) =>
  stmt(`UPDATE publication SET revision = ?3, snapshot_json = ?4, updated_at = ?5${o.dueAt === undefined ? "" : ", due_at = ?6"} ${waitingCopies(o.ids, o.open)}`,
    o.postId, JSON.stringify(o.ids), o.revision, o.snapshot, o.now, ...(o.dueAt === undefined ? [] : [o.dueAt]))

/** Cancels the waiting and failed copies a save replaces or drops, in one statement before any new copy goes in. The save read them, and winning the post says none was claimed since. */
const cancelReplaced = (copies: ReadonlyArray<OpenCopy>, now: number) =>
  copies.length === 0
    ? []
    : [stmt("UPDATE publication SET state = 'cancelled', updated_at = ?2 WHERE id IN (SELECT value FROM json_each(?1)) AND state IN ('scheduled', 'failed')", JSON.stringify(copies.map((copy) => copy.id)), now)]

/** The failed copies among those a save replaced, for its caller to announce: they leave Needs attention. */
const failuresIn = (replaced: ReadonlyArray<OpenCopy>) => replaced.flatMap((copy) => (copy.state === "failed" ? [copy.id] : []))

/**
 * Validates the content for each target and returns the statements that plan its copy (`copies`): a waiting copy that was never tried is
 * updated in place (`inPlace`), and any other target gets a new one. The caller's post update requires allConnected of the targets, and
 * it cancels the targets' other waiting and failed copies (`replaced`) first. Media is checked against each network's limits as stored:
 * PostJr never resizes it.
 */
const planPublications = (o: {
  workspaceId: string
  postId: string
  revision: number
  content: PostContent
  media: CheckedMedia
  targets: ReadonlyArray<ChannelRow>
  open: ReadonlyArray<OpenCopy>
  stopped: ReturnType<typeof stoppedCopies>
  dueAt: number
  /** Waiting copies the save cancels for accounts that are not among `targets`. */
  removed?: ReadonlyArray<OpenCopy>
}) =>
  Effect.gen(function* () {
    const snapshotOf = snapshotter(o.content, o.media)
    const variants = new Map((o.content.variants ?? []).map((variant) => [variant.channelId, variant]))
    const problems: Record<string, Array<string>> = {}

    for (const target of o.targets) {
      const { problems: found } = validateTarget(target, o.content, o.media, true, variants)

      if (found.length > 0) problems[target.id] = found
    }

    const targetIds = new Set(o.targets.map((target) => target.id))
    const leaving = [...o.open.filter((copy) => copy.state === "scheduled" && targetIds.has(copy.channel_id)), ...(o.removed ?? [])]

    const limited = yield* scheduleLimits({ workspaceId: o.workspaceId, except: leaving.map((copy) => copy.id), targets: o.targets, dueAt: o.dueAt, threadParts: threadOf(o.content).length, gated: gatedTargets(o.targets, o.content),
      waiting: new Map(o.open.flatMap((copy) => (copy.state === "scheduled" ? [[copy.channel_id, { dueAt: copy.due_at, parts: partsOf(readSnapshot(copy)).length }] as const] : []))) })

    if (limited.schedule) return yield* new Invalid({ message: limited.schedule, problems: { schedule: [limited.schedule] } })

    const tiktok = yield* tiktokDirectProblems(o.targets, o.content)

    for (const [id, messages] of [...Object.entries(limited.channels), ...Object.entries(tiktok)]) problems[id] = [...(problems[id] ?? []), ...messages]

    if (Object.keys(problems).length > 0) return yield* new Invalid({ message: "Fix the highlighted channels before scheduling.", problems })
    const now = Date.now()
    const snapshots = new Map(o.targets.map((target) => [target.id, snapshotOf(target)]))
    const resumes = yield* sentBefore(o.stopped, snapshots)
    const waiting = new Map(o.open.flatMap((copy) => (copy.untried ? [[copy.channel_id, copy] as const] : [])))
    const inPlace: Array<{ readonly id: string; readonly snapshot: string; readonly dueAt: number | undefined }> = []
    const copies: Array<{ readonly id: string; readonly dueAt: number }> = []
    const statements: Array<D1PreparedStatement> = []

    for (const [channelId, snapshot] of snapshots) {
      const resume = resumes.get(channelId)
      const kept = waiting.get(channelId)

      // With parts of an older copy to resume from, only a new copy can take them over: sent in place, part 1 would go out again.
      if (kept && !resume) {
        copies.push({ id: kept.id, dueAt: o.dueAt })
        inPlace.push({ id: kept.id, snapshot: JSON.stringify(snapshot), dueAt: kept.due_at === o.dueAt ? undefined : o.dueAt })
        continue
      }

      const id = ulid()
      // A retry waits out the delay of the part it resumes at, counted from when the part before it went out.
      const dueAt = Math.max(o.dueAt, resume?.readyAt ?? 0)
      copies.push({ id, dueAt })
      statements.push(
        stmt(
          `INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6,
                   CASE WHEN ?9 IS NOT NULL AND EXISTS (SELECT 1 FROM publication WHERE id = ?9 AND ${RESUMABLE}) THEN ?7 ELSE ?10 END,
                   'scheduled', ?8, ?8)`,
          // One whose source was asked to be deleted since the read resumes nothing (below) and so starts at the time the owner chose.
          id, o.workspaceId, o.postId, channelId, o.revision, JSON.stringify(snapshot), dueAt, now, resume?.from ?? null, o.dueAt,
        ),
      )

      // The earlier copy's parts move to this one, but only while nobody has asked to delete the earlier copy: otherwise the new copy
      // starts again from its first part.
      if (resume) {
        statements.push(stmt(
          `UPDATE publication_part SET publication_id = ?1 WHERE publication_id = ?2 AND idx < ?3 AND EXISTS (SELECT 1 FROM publication WHERE id = ?2 AND ${RESUMABLE})`,
          id, resume.from, resume.count,
        ))
      }
    }

    // Most accounts send the same thing, so this is usually one statement; each holds one snapshot, as an insert does.
    for (const same of Map.groupBy(inPlace, (copy) => `${copy.dueAt}:${copy.snapshot}`).values()) {
      const { snapshot, dueAt } = same[0]!
      statements.push(updateInPlace({ postId: o.postId, ids: same.map((copy) => copy.id), open: o.open, revision: o.revision, snapshot, dueAt, now }))
    }

    const kept = new Set(inPlace.map((copy) => copy.id))
    const replaced = o.open.filter((copy) => (copy.state === "scheduled" || copy.state === "failed") && snapshots.has(copy.channel_id) && !kept.has(copy.id))

    return { copies, inPlace: [...kept], replaced, statements }
  })

/** The handle of a copy that is on its way, the first in the order the post lists them, or undefined. Only copies of the post's current `revision` count. */
const busyHandle = (workspaceId: string, revision: number, open: ReadonlyArray<OpenCopy>, channelIds?: ReadonlySet<string>) => {
  const [first] = open
    .filter((copy) => copy.revision === revision && InFlightStates.has(copy.state) && (!channelIds || channelIds.has(copy.channel_id)))
    .toSorted((a, b) => a.due_at - b.due_at || compareText(a.channel_id, b.channel_id))

  return first ? Effect.map(getChannel(workspaceId, first.channel_id), (channel) => channel!.handle) : Effect.undefined
}

export const schedulePost = (workspaceId: string, postId: string, schedule: typeof ScheduleInput.Type) =>
  Effect.gen(function* () {
    yield* requireEntitled(workspaceId)
    yield* requirePostAccounts(workspaceId, schedule.channelIds)
    const { dueAt, refusePast } = yield* readScheduleTime(schedule)
    yield* refusePast
    const channelIds = schedule.channelIds
    const now = Date.now()
    const row = yield* postRow(workspaceId, postId)
    const post = yield* savedContent(row)
    const open = yield* openCopies(postId)
    const unique = [...new Set(channelIds)]
    const busy = yield* busyHandle(workspaceId, row.revision, open, new Set(unique))

    if (busy !== undefined) return yield* new Invalid({ message: `${busy} is already publishing this post.` })
    const channels = yield* channelsNamed(workspaceId, unique)
    const targets = yield* targetsOf(channels, unique)
    const due = yield* firstDue({ dueAt, repeat: schedule.repeat }, now)
    const media = yield* checkMedia(workspaceId, post.media, [], true, post.thread.map((part) => part.media), post.variants)
    // Validation took time: a save, schedule or cancel may have committed since the read. The copies are
    // planned for the post as read, so nothing is written unless this batch's update still wins the post.
    const token = ulid()
    // Ending the post's own series cancels its copies not started yet (NOT_STARTED_SQL) for the accounts this schedule does not name; a new repeat moves the post out of that series first.
    const removed = !schedule.repeat && row.series_id !== null && schedule.endSeries === row.series_id ? open.filter((copy) => copy.state === "scheduled" || copy.state === "claimed") : []
    const { copies, inPlace, replaced, statements } = yield* planPublications({ workspaceId, postId, revision: row.revision, content: post, media, targets, open, stopped: stoppedCopies(postId), dueAt: due, removed })
    yield* armBefore(workspaceId, due)

    const won = yield* commitSave({
      postId,
      token,
      // Scheduling again means the owner no longer wants a pending "delete everywhere". Alt text found on the way is kept with the post.
      update: stmt(
        `UPDATE post SET media_json = ?4, thread_json = ?7, mutation_key = NULL, mutation_token = ?5 WHERE id = ?1 AND workspace_id = ?2 AND revision = ?3 AND mutation_token IS ?6 AND ${allConnected("?2", "?8")}`,
        postId, workspaceId, row.revision, JSON.stringify(media.resolved), token, row.mutation_token, JSON.stringify(resolvedThread(post, media)), JSON.stringify(unique),
      ),
      rest: [
        ...(schedule.repeat ? restartSeries({ id: ulid(), workspaceId, post: row, rule: schedule.repeat, channelIds: unique, at: due, now }) : setSeriesAccounts({ seriesId: row.series_id, postId, channelIds: unique, replace: false })),
        ...endNamedSeries({ workspaceId, postId, endSeries: schedule.endSeries, keep: inPlace, now }),
        ...cancelReplaced(replaced, now),
        ...statements,
      ],
    })

    if (!won) return yield* conflict()
    yield* announce(failuresIn(replaced))
    yield* emitScheduled(workspaceId, postId, copies, token)

    if (due <= now) yield* claim(now, copies.map((copy) => copy.id))

    return yield* changedPost(workspaceId, postId, channels)
  })

export const updatePost = (workspaceId: string, postId: string, input: typeof UpdatePostInput.Type) =>
  Effect.gen(function* () {
    if (input.schedule || input.shortenLinks) yield* requireEntitled(workspaceId)

    if (input.schedule) yield* requirePostAccounts(workspaceId, input.schedule.channelIds)
    yield* checkCanvasSize(input)
    yield* checkNotes(input)
    const { content, refusePast } = yield* withDueAt(input)

    if (content.schedule && content.expectedRevision === undefined) {
      return yield* new Invalid({ message: "expectedRevision is required when saving and scheduling an existing post." })
    }

    const key = yield* mutationKey(content, content.expectedRevision)
    const row = yield* postRow(workspaceId, postId)

    const stale = content.expectedRevision !== undefined && row.revision !== content.expectedRevision

    if (stale && content.schedule && row.mutation_key === key) return yield* getPost(workspaceId, postId)
    yield* refusePast

    if (stale) return yield* conflict()

    const open = yield* openCopies(postId)
    const busy = yield* busyHandle(workspaceId, row.revision, open)

    if (busy !== undefined) return yield* new Invalid({ message: `Wait for ${busy} to finish publishing, or resolve it, before editing.` })
    const scheduled = open.filter((copy) => copy.state === "scheduled")
    // Scheduled copies take this save's media, so they need alt text like a schedule does.
    const media = yield* checkMedia(workspaceId, content.media ?? [], content.canvas ?? [], content.schedule !== undefined || scheduled.length > 0, threadOf(content).map((part) => part.media), content.variants)
    const channels = yield* channelsNamed(workspaceId, [...variantChannelIds(content), ...channelIdsOf(content), ...(content.schedule?.channelIds ?? scheduled.map((copy) => copy.channel_id))])
    yield* checkChannels(content, channels)
    const revision = row.revision + 1
    const now = Date.now()
    const token = ulid()
    const snapshotOf = snapshotter(content, media)

    // A save without a schedule leaves alone each copy that would publish exactly what it already holds: a copy that was
    // tried would be replaced for nothing, and a channel that needs reconnecting could not take the change. Such a copy
    // only moves to the post's new revision, which getPost shows.
    const unchanged = content.schedule ? [] : scheduled.filter((p) => JSON.stringify(snapshotOf(channels.get(p.channel_id)!)) === p.snapshot_json)
    const keptIds = new Set(unchanged.map((p) => p.id))

    const scheduledDue = content.schedule ? yield* firstDue(content.schedule, now) : undefined

    const byDue = content.schedule
      ? new Map([[scheduledDue!, [...new Set(content.schedule.channelIds)].map((channel_id) => ({ channel_id }))]])
      : Map.groupBy(scheduled.filter((p) => !keptIds.has(p.id)), (p) => p.due_at)

    const stopped = yield* Effect.cached(stoppedCopies(postId))
    // Replacing a schedule also cancels targets removed by the edit.
    const chosen = new Set(content.schedule?.channelIds)
    const removed = content.schedule ? scheduled.filter((copy) => !chosen.has(copy.channel_id)) : []

    const plans = yield* Effect.forEach(byDue, ([dueAt, pubs]) =>
      Effect.flatMap(targetsOf(channels, pubs.map((p) => p.channel_id)), (targets) => planPublications({ workspaceId, postId, revision, content, media, targets, open, stopped, dueAt, removed })),
    )

    const inPlace = plans.flatMap((plan) => plan.inPlace)
    const replaced = [...plans.flatMap((plan) => plan.replaced), ...removed]

    if (byDue.size > 0) yield* armBefore(workspaceId, Math.min(...byDue.keys()))

    // A copy on its way with an older revision has no handle to name above, but it stops the edit too. One that leaves after the read changes the token.
    const won = !open.some((copy) => InFlightStates.has(copy.state)) && (yield* commitSave({
      postId,
      token,
      update: stmt(`UPDATE post SET body = ?1, media_json = ?2, canvas_json = ?10, channel_ids_json = ?11, revision = ?3, updated_at = ?4, mutation_key = ?7, mutation_token = ?8, notes_json = ?13, attached_notes_json = ?14, planned_at = ?15, thread_json = ?16, shorten_links = ?17,
              review_state = CASE WHEN review_state IN ('approved', 'changes_requested') THEN 'waiting' ELSE review_state END
            WHERE id = ?5 AND workspace_id = ?6 AND revision = ?9 AND mutation_token IS ?12
              AND ${allConnected("?6", "?18")}`,
        content.body, JSON.stringify(media.resolved), revision, now, postId, workspaceId, key, token, row.revision, JSON.stringify(canvasOf(content)), JSON.stringify(channelIdsOf(content)), row.mutation_token, JSON.stringify(content.notes ?? []), JSON.stringify(content.attachedNotes ?? []), content.plannedAt ?? null, JSON.stringify(resolvedThread(content, media)), content.shortenLinks ? 1 : 0, JSON.stringify([...chosen])),
      rest: [
        ...variantStatements(postId, content.variants, media),
        ...(content.schedule?.repeat ? restartSeries({ id: ulid(), workspaceId, post: row, rule: content.schedule.repeat, channelIds: [...chosen], at: scheduledDue!, now }) : []),
        ...(content.schedule && !content.schedule.repeat ? setSeriesAccounts({ seriesId: row.series_id, postId, channelIds: [...chosen], replace: true }) : []),
        ...endNamedSeries({ workspaceId, postId, endSeries: content.schedule?.endSeries, keep: inPlace, now }),
        ...cancelReplaced(replaced, now),
        ...plans.flatMap((p) => p.statements),
        ...(unchanged.length > 0 ? [stmt(`UPDATE publication SET revision = ?3 ${waitingCopies([...keptIds], open)}`, postId, JSON.stringify([...keptIds]), revision)] : []),
      ],
    }))

    // The same save sent twice at once: the one that lost answers what the other saved.
    if (!won) return yield* (yield* postRow(workspaceId, postId)).mutation_key === key ? getPost(workspaceId, postId) : conflict()

    yield* announce(failuresIn(replaced))
    const copies = plans.flatMap((p) => p.copies)

    if (content.schedule) yield* emitScheduled(workspaceId, postId, copies, token)

    if (content.schedule && scheduledDue! <= now) yield* claim(now, copies.map((copy) => copy.id))

    return yield* changedPost(workspaceId, postId, channels)
  })

/** The fields sent replace those fields of the post; the rest are read from the post itself, and the save is an edit at `expectedRevision`, so a change that lands in between answers 409. */
export const patchPost = (workspaceId: string, postId: string, input: typeof PatchPostInput.Type) =>
  Effect.gen(function* () {
    const row = yield* postRow(workspaceId, postId)

    return yield* updatePost(workspaceId, postId, { ...(yield* savedContent(row)), ...input })
  })

export const cancelPost = (workspaceId: string, postId: string, dueAt?: number) =>
  Effect.gen(function* () {
    yield* postRow(workspaceId, postId)

    const [, cancelled] = yield* batch([
      // A new token makes a save or schedule that read the post before this cancel lose its commit.
      stmt("UPDATE post SET mutation_key = NULL, mutation_token = ?3 WHERE id = ?1 AND workspace_id = ?2", postId, workspaceId, ulid()),
      stmt(`${CANCEL_SQL}, updated_at = ?2 WHERE post_id = ?1 AND ${LIVE_SQL} AND ${NOT_STARTED_SQL} AND (?3 IS NULL OR due_at = ?3)`, postId, Date.now(), dueAt ?? null),
    ])

    if (cancelled === 0) {
      const active = yield* first<{ id: string }>(
        `SELECT id FROM publication WHERE post_id = ?1 AND (?2 IS NULL OR due_at = ?2)
         AND state IN ('claimed', 'publishing', 'processing', 'unconfirmed', 'published', 'failed') LIMIT 1`,
        postId, dueAt ?? null,
      )

      if (active) return yield* new Conflict({ message: "Nothing was left to cancel: it is already being published or has gone out." })
    }

    // Skipping a series' next occurrence leaves it with none scheduled, so the one after it is created now.
    yield* announce((yield* advanceSeries(Date.now(), workspaceId)).map((r) => r.id))

    return yield* changedPost(workspaceId, postId)
  })

/** Creates each post on its own: a bad item fails alone, and a retry with the same ids changes nothing. */
export const createPosts = (workspaceId: string, items: ReadonlyArray<typeof CreatePostInput.Type>) =>
  Effect.gen(function* () {
    if (items.length === 0 || items.length > MAX_BULK) return yield* new Invalid({ message: `Send between 1 and ${MAX_BULK} posts per request.` })

    const results = yield* Effect.forEach(items, (item, index) =>
      Effect.result(createPost(workspaceId, item)).pipe(
        Effect.map((r) =>
          Result.isSuccess(r)
            ? { index, post: r.success }
            // The JSON codec writes an explicit undefined as null, so a missing problems list is left out of the object.
            : { index, error: { code: r.failure._tag, message: r.failure.message, ...("problems" in r.failure && r.failure.problems && { problems: r.failure.problems }), ...("retryAfter" in r.failure && { retryAfter: r.failure.retryAfter }) } },
        ),
      ),
    )

    return { results }
  })
