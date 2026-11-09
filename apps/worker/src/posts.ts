import { type CanvasItem, Conflict, type CreatePostInput, dueAtOf, Invalid, MAX_BULK, MAX_CANVAS_ITEMS, type MediaRef, NotFound, type Post, type PostInput, type Publication, type ScheduleInput, type UpdatePostInput } from "@j-post/domain/api"
import { CANNOT_DELETE, cannotDeleteMessage, type Network, type PostSettings, rulesFor, tiktokProblems, validateVariant } from "@j-post/domain/networks"
import { LiveStates } from "@j-post/domain/publication"
import { Effect, Predicate, Result } from "effect"
import { ulid } from "ulid"
import { channelsByIds, type ChannelRow, limitsOf } from "./channels.ts"
import { sha256Hex } from "./crypto.ts"
import { decodeCursor, pageOf } from "./cursor.ts"
import { all, batch, first, stmt } from "./db.ts"
import { env } from "./env.ts"
import { announce, announceRemoved, armBefore } from "./events.ts"
import { describeAsset, factsOf, findAssets, snapshotMedia } from "./media.ts"
import { claim } from "./publisher/cron.ts"
import { MAX_BATCH, PUBLICATION_SELECT, requestDeletions, toPublication, type PublicationRow, type Snapshot } from "./publications.ts"

interface PostRow {
  readonly id: string
  readonly workspace_id: string
  readonly body: string
  readonly media_json: string
  readonly canvas_json: string
  readonly channel_ids_json: string
  readonly revision: number
  readonly created_at: number
  readonly updated_at: number
  readonly mutation_key: string | null
  /** Changes with every save, schedule and cancel; a change that read an older one loses its commit. */
  readonly mutation_token: string | null
  readonly delete_requested_at: number | null
}

type PostContent = typeof PostInput.Type

// SAFETY: the three JSON columns hold what the post's saves wrote with JSON.stringify of the schema-checked media, canvas and channelIds.
const storedJson = (r: PostRow) => ({
  media: JSON.parse(r.media_json) as Array<MediaRef>,
  canvas: JSON.parse(r.canvas_json) as Array<CanvasItem>,
  channelIds: JSON.parse(r.channel_ids_json) as Array<string>,
})

const hydrate = (rows: ReadonlyArray<PostRow>) =>
  Effect.gen(function* () {
    const ids = JSON.stringify(rows.map((r) => r.id))

    const variants = yield* all<{ post_id: string; channel_id: string; body: string | null; settings_json: string }>(
      "SELECT post_id, channel_id, body, settings_json FROM post_variant WHERE post_id IN (SELECT value FROM json_each(?1))",
      ids,
    )

    const pubs = yield* all<PublicationRow>(
      `${PUBLICATION_SELECT} JOIN post ON post.id = p.post_id AND post.revision = p.revision
       WHERE p.post_id IN (SELECT value FROM json_each(?1)) ORDER BY p.due_at`,
      ids,
    )

    const v = Map.groupBy(variants, (v) => v.post_id)
    const p = Map.groupBy(pubs, (p) => p.post_id)

    return rows.map(
      (r): Post => ({
        id: r.id,
        body: r.body,
        ...storedJson(r),
        revision: r.revision,
        // SAFETY: settings_json holds what savePost wrote with JSON.stringify of a variant's schema-checked PostSettings.
        variants: (v.get(r.id) ?? []).map((x) => ({ channelId: x.channel_id, body: x.body, ...(JSON.parse(x.settings_json) as PostSettings) })),
        publications: (p.get(r.id) ?? []).map(toPublication),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deleteRequestedAt: r.delete_requested_at,
      }),
    )
  })

const postRow = (workspaceId: string, id: string) =>
  first<PostRow>("SELECT * FROM post WHERE workspace_id = ?1 AND id = ?2", workspaceId, id).pipe(
    Effect.filterOrFail((row): row is PostRow => row !== null, () => new NotFound({ message: "Post not found." })),
  )

export const getPost = (workspaceId: string, id: string) =>
  postRow(workspaceId, id).pipe(
    Effect.flatMap((row) => hydrate([row])),
    Effect.map((posts) => posts[0]!),
  )

const changedPost = (workspaceId: string, id: string) =>
  getPost(workspaceId, id).pipe(Effect.tap((post) => announce(post.publications.map((p) => p.id))))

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

    return yield* hydrate(page)
  })

/**
 * Checks the post's media and its canvas against the workspace's assets in
 * one query. Media gets its alt text resolved when `publishing` (what is
 * published needs it, and a missing one is described by the model); a draft
 * keeps the alt text as sent, or the asset's own caption, and calls no model.
 * Canvas items only need to exist, and may repeat media: the canvas is the
 * draft's scratch space, the post is the selection.
 */
const checkMedia = (workspaceId: string, media: ReadonlyArray<MediaRef>, canvas: ReadonlyArray<CanvasItem>, publishing: boolean) =>
  Effect.gen(function* () {
    const assets = yield* findAssets(workspaceId, [...new Set([...media, ...canvas].map((m) => m.assetId))])
    const problems: Record<string, Array<string>> = {}

    const problem = (field: "media" | "canvas", message: string) => {
      const list = (problems[field] ??= [])

      if (!list.includes(message)) list.push(message)
    }

    const resolved: Array<MediaRef> = []

    for (const m of media) {
      const asset = assets.get(m.assetId)

      if (!asset) {
        problem("media", `Unknown media ${m.assetId}.`)
        continue
      }

      const known = m.alt?.trim() || asset.description?.trim()
      const alt = known || (publishing ? yield* describeAsset(asset).pipe(Effect.orElseSucceed(() => "")) : "")

      if (!alt && publishing) problem("media", "Every image and video needs alt text.")
      else resolved.push({ assetId: m.assetId, alt })
    }

    for (const item of canvas) if (!assets.has(item.assetId)) problem("canvas", `Unknown media ${item.assetId}.`)
    const messages = Object.values(problems).flat()

    if (messages.length > 0) return yield* new Invalid({ message: [...new Set(messages)].join(" "), problems })

    return { resolved, assets }
  })

/** Refuses a canvas over its bound (422) before a save copies, hashes or looks up any of it. */
const checkCanvasSize = (content: PostContent) => {
  const message = `The canvas holds ${MAX_CANVAS_ITEMS} items.`

  return (content.canvas?.length ?? 0) > MAX_CANVAS_ITEMS ? Effect.fail(new Invalid({ message, problems: { canvas: [message] } })) : Effect.void
}

/** Variants that change anything: their own text, or settings. */
const kept = (variants: PostContent["variants"]) => (variants ?? []).filter((v) => v.body !== null || v.tiktok)

const variantStatements = (postId: string, variants: PostContent["variants"], token: string) => [
  stmt("DELETE FROM post_variant WHERE post_id = ?1 AND EXISTS (SELECT 1 FROM post WHERE id = ?1 AND mutation_token = ?2)", postId, token),
  ...kept(variants).map((v) =>
    stmt(
      "INSERT INTO post_variant (post_id, channel_id, body, settings_json) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM post WHERE id = ?1 AND mutation_token = ?5)",
      postId, v.channelId, v.body, JSON.stringify(v.tiktok ? { tiktok: v.tiktok } satisfies PostSettings : {}), token,
    )),
]

/** The ids among `ids` that are not channels of the workspace, whatever their status. */
const unknownChannels = (workspaceId: string, ids: ReadonlyArray<string>) =>
  ids.length === 0
    ? Effect.succeed([])
    : all<{ id: string }>("SELECT id FROM channel WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))", workspaceId, JSON.stringify(ids)).pipe(
        Effect.map((rows) => {
          const known = new Set(rows.map((r) => r.id))

          return ids.filter((id) => !known.has(id))
        }),
      )

/**
 * Variants and the chosen channels must name the workspace's channels. A
 * channel that needs reconnecting may stay chosen on a draft, so the choice
 * survives the reconnect; loadTargets refuses it when the post is scheduled.
 */
const checkChannels = (workspaceId: string, content: PostContent) =>
  Effect.gen(function* () {
    if ((yield* unknownChannels(workspaceId, [...new Set((content.variants ?? []).map((v) => v.channelId))])).length > 0) {
      return yield* new Invalid({ message: "Unknown variant channel." })
    }

    const unknown = yield* unknownChannels(workspaceId, channelIdsOf(content))

    if (unknown.length > 0) return yield* new Invalid({ message: "Unknown channel.", problems: { channelIds: unknown.map((id) => `Unknown channel ${id}.`) } })
  })

/** The canvas as saved: the fields of the contract, in the order sent. */
const canvasOf = (content: PostContent) => (content.canvas ?? []).map(({ assetId, x, y, w, h, z }) => ({ assetId, x, y, w, h, z }))

/** The chosen channels as saved: each once, in the order sent. */
const channelIdsOf = (content: PostContent) => [...new Set(content.channelIds ?? [])]

// Persist the caller's intent, not resolved alt text or a clamped due time:
// replaying "publish now" must still match after publication finishes.
const mutationKey = (content: PostContent, expectedRevision?: number) =>
  Effect.promise(() => sha256Hex(JSON.stringify({
    body: content.body,
    media: (content.media ?? []).map(({ assetId, alt }) => ({ assetId, alt })),
    // A moved item is an edit, so positions are part of the key; the order is not, so the same set replays however it was sent.
    canvas: canvasOf(content).sort((a, b) => a.assetId.localeCompare(b.assetId) || a.z - b.z || a.x - b.x || a.y - b.y),
    variants: kept(content.variants).map(({ channelId, body, tiktok }) => ({ channelId, body, tiktok }))
      .sort((a, b) => a.channelId.localeCompare(b.channelId)),
    channelIds: channelIdsOf(content).sort(),
    schedule: content.schedule && { channelIds: [...new Set(content.schedule.channelIds)].sort(), dueAt: content.schedule.dueAt ?? null },
    expectedRevision,
  })))

/** A schedule's time in UTC milliseconds (undefined: now), or Invalid when it names both `dueAt` and `at` or `at` is not a time. */
const scheduleDueAt = (schedule: typeof ScheduleInput.Type) => {
  const due = dueAtOf(schedule)

  return Predicate.hasProperty(due, "problem") ? Effect.fail(new Invalid({ message: due.problem })) : Effect.succeed(due)
}

/** The content with its schedule's time read into `dueAt`, so replay compares the time and not how it was written. */
const withDueAt = <C extends { readonly schedule?: typeof ScheduleInput.Type | undefined }>(content: C) =>
  content.schedule
    ? Effect.map(scheduleDueAt(content.schedule), (dueAt) => ({ ...content, schedule: { channelIds: content.schedule!.channelIds, dueAt } }))
    : Effect.succeed(content)

const conflict = () => new Conflict({ message: "The post changed or this request cannot be replayed. Reload it before editing." })

export const createPost = (workspaceId: string, input: typeof CreatePostInput.Type) =>
  Effect.gen(function* () {
    yield* checkCanvasSize(input)
    const content = yield* withDueAt(input)

    if (content.id !== undefined && !/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(content.id)) {
      return yield* new Invalid({ message: "Post id must be a canonical uppercase ULID." })
    }

    const id = content.id ?? ulid()
    const key = yield* mutationKey(content)
    const existing = yield* first<PostRow>("SELECT * FROM post WHERE id = ?1", id)

    if (existing) {
      if (existing.workspace_id !== workspaceId || existing.mutation_key !== key) return yield* conflict()

      return yield* getPost(workspaceId, id)
    }

    const media = yield* checkMedia(workspaceId, content.media ?? [], content.canvas ?? [], content.schedule !== undefined)
    yield* checkChannels(workspaceId, content)
    const now = Date.now()
    const token = ulid()
    const dueAt = Math.max(content.schedule?.dueAt ?? now, now)

    const plan = content.schedule
      ? yield* planPublications({ workspaceId, postId: id, revision: 1, content, media,
          targets: yield* loadTargets(workspaceId, [...new Set(content.schedule.channelIds)]), dueAt, token })
      : { ids: [], statements: [] }

    if (content.schedule) yield* armBefore(workspaceId, dueAt)
    yield* batch([
      stmt(`INSERT INTO post (id, workspace_id, body, media_json, canvas_json, channel_ids_json, revision, created_at, updated_at, mutation_key, mutation_token)
            VALUES (?1, ?2, ?3, ?4, ?8, ?9, 1, ?5, ?5, ?6, ?7) ON CONFLICT (id) DO NOTHING`,
        id, workspaceId, content.body, JSON.stringify(media.resolved), now, key, token, JSON.stringify(canvasOf(content)), JSON.stringify(channelIdsOf(content))),
      ...variantStatements(id, content.variants, token),
      ...plan.statements,
    ])
    const saved = yield* first<PostRow>("SELECT * FROM post WHERE id = ?1", id)

    if (saved?.workspace_id !== workspaceId || saved.mutation_key !== key) return yield* conflict()

    if (content.schedule && dueAt <= now) yield* claim(now, plan.ids)

    return yield* changedPost(workspaceId, id)
  }).pipe(Effect.catchTag("NotFound", Effect.die))

const loadTargets = (workspaceId: string, channelIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const rows = yield* channelsByIds(workspaceId, channelIds)
    const byId = new Map(rows.map((r) => [r.id, r]))
    const problems: Record<string, Array<string>> = {}

    for (const id of channelIds) {
      const row = byId.get(id)

      if (!row) problems[id] = ["Unknown channel."]
      else if (row.status !== "active") problems[id] = [`${row.handle} needs reconnecting before it can publish.`]
    }

    if (Object.keys(problems).length > 0) return yield* new Invalid({ message: "Some channels cannot publish.", problems })

    return channelIds.map((id) => byId.get(id)!)
  })

type CheckedMedia = Effect.Success<ReturnType<typeof checkMedia>>

/** What each channel's copy publishes: its text after variants, the media as stored, and its network's settings. */
const snapshotter = (content: PostContent, media: CheckedMedia) => {
  const variants = new Map((content.variants ?? []).map((v) => [v.channelId, v]))
  const files = snapshotMedia(media.assets, media.resolved)

  return (target: Pick<ChannelRow, "id" | "network">): Snapshot => {
    const variant = variants.get(target.id)

    // The snapshot of a TikTok post is also the record of the owner's consent to TikTok's terms, given by scheduling it.
    return { text: variant?.body ?? content.body, ...files, settings: target.network === "tiktok" ? { tiktok: variant?.tiktok } : undefined }
  }
}

/**
 * Validates the content for each target and returns the statements that
 * replace the targets' scheduled publications with new ones. Media is checked
 * against each network's limits as stored: J-Post never resizes it.
 */
const planPublications = (o: {
  workspaceId: string
  postId: string
  revision: number
  content: PostContent
  media: CheckedMedia
  targets: ReadonlyArray<ChannelRow>
  dueAt: number
  token?: string
}) =>
  Effect.gen(function* () {
    const { resolved, assets } = o.media
    const facts = resolved.map((m) => factsOf(assets.get(m.assetId)!))
    const snapshotOf = snapshotter(o.content, o.media)
    const problems: Record<string, Array<string>> = {}

    for (const target of o.targets) {
      const { text, settings } = snapshotOf(target)

      const found = [
        ...validateVariant(rulesFor(target.network, limitsOf(target)), text, facts),
        ...(target.network === "tiktok" ? tiktokProblems(settings?.tiktok) : []),
      ]

      if (found.length > 0) problems[target.id] = found
    }

    if (Object.keys(problems).length > 0) return yield* new Invalid({ message: "Fix the highlighted channels before scheduling.", problems })
    const now = Date.now()
    const ids: Array<string> = []
    const statements: Array<D1PreparedStatement> = []

    for (const target of o.targets) {
      const snapshot = snapshotOf(target)
      const id = ulid()
      ids.push(id)
      statements.push(
        stmt(`UPDATE publication SET state = 'cancelled', updated_at = ?3 WHERE post_id = ?1 AND channel_id = ?2 AND state = 'scheduled'
              AND (?4 IS NULL OR EXISTS (SELECT 1 FROM post WHERE id = ?1 AND mutation_token = ?4))`,
          o.postId, target.id, now, o.token ?? null),
        stmt(
          `INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, created_at, updated_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, 'scheduled', ?8, ?8
           WHERE ?9 IS NULL OR EXISTS (SELECT 1 FROM post WHERE id = ?3 AND mutation_token = ?9)`,
          id, o.workspaceId, o.postId, target.id, o.revision, JSON.stringify(snapshot), o.dueAt, now, o.token ?? null,
        ),
      )
    }

    return { ids, statements }
  })

const busy = (pubs: ReadonlyArray<Publication>, channelIds?: ReadonlySet<string>) =>
  pubs.find((p) => (!channelIds || channelIds.has(p.channelId)) && LiveStates.has(p.state) && p.state !== "scheduled")

export const schedulePost = (workspaceId: string, postId: string, schedule: typeof ScheduleInput.Type) =>
  Effect.gen(function* () {
    const dueAt = yield* scheduleDueAt(schedule)
    const channelIds = schedule.channelIds
    const now = Date.now()
    const row = yield* postRow(workspaceId, postId)
    const post = (yield* hydrate([row]))[0]!
    const unique = [...new Set(channelIds)]
    const inFlight = busy(post.publications, new Set(unique))

    if (inFlight) return yield* new Invalid({ message: `${inFlight.handle} is already publishing this post.` })
    const targets = yield* loadTargets(workspaceId, unique)
    const due = Math.max(dueAt ?? now, now)
    const media = yield* checkMedia(workspaceId, post.media, [], true)
    // Validation took time: a save, schedule or cancel may have committed since the read. The copies are
    // planned for the post as read, so they must be no-ops unless this batch's update still wins its token.
    const token = ulid()
    const { ids, statements } = yield* planPublications({ workspaceId, postId, revision: post.revision, content: post, media, targets, dueAt: due, token })
    yield* armBefore(workspaceId, due)

    const [won] = yield* batch([
      // Scheduling again means the owner no longer wants a pending "delete everywhere". Alt text found on the way is kept with the post.
      stmt(
        "UPDATE post SET media_json = ?4, mutation_key = NULL, mutation_token = ?5, delete_requested_at = NULL WHERE id = ?1 AND workspace_id = ?2 AND revision = ?3 AND mutation_token IS ?6",
        postId, workspaceId, post.revision, JSON.stringify(media.resolved), token, row.mutation_token,
      ),
      ...statements,
    ])

    if (won === 0) return yield* conflict()

    if (due <= now) yield* claim(now, ids)

    return yield* changedPost(workspaceId, postId)
  })

export const updatePost = (workspaceId: string, postId: string, input: typeof UpdatePostInput.Type) =>
  Effect.gen(function* () {
    yield* checkCanvasSize(input)
    const content = yield* withDueAt(input)

    if (content.schedule && content.expectedRevision === undefined) {
      return yield* new Invalid({ message: "expectedRevision is required when saving and scheduling an existing post." })
    }

    const key = yield* mutationKey(content, content.expectedRevision)
    const row = yield* postRow(workspaceId, postId)

    if (content.expectedRevision !== undefined && row.revision !== content.expectedRevision) {
      if (content.schedule && row.mutation_key === key) return yield* getPost(workspaceId, postId)

      return yield* conflict()
    }

    const post = (yield* hydrate([row]))[0]!
    const inFlight = busy(post.publications)

    if (inFlight) return yield* new Invalid({ message: `Wait for ${inFlight.handle} to finish publishing, or resolve it, before editing.` })
    const scheduled = yield* all<PublicationRow>(`${PUBLICATION_SELECT} WHERE p.post_id = ?1 AND p.state = 'scheduled'`, postId)
    // Scheduled copies are replanned from this save's media, so they need alt text like a schedule does.
    const media = yield* checkMedia(workspaceId, content.media ?? [], content.canvas ?? [], content.schedule !== undefined || scheduled.length > 0)
    yield* checkChannels(workspaceId, content)
    const revision = post.revision + 1
    const now = Date.now()
    const token = ulid()
    const snapshotOf = snapshotter(content, media)

    // A save without a schedule keeps each copy that would publish exactly what it already holds: a new
    // copy would change its id and re-arm the alarm for nothing, and a channel that needs reconnecting
    // could not take one. A kept copy only moves to the post's new revision, which getPost shows.
    const unchanged = content.schedule ? [] : scheduled.filter((p) => JSON.stringify(snapshotOf({ id: p.channel_id, network: p.network })) === p.snapshot_json)
    const keptIds = new Set(unchanged.map((p) => p.id))

    // Child statements must be no-ops if a concurrent save wins the revision
    // check. The unique token is written only by this batch's winning update.
    const byDue = content.schedule
      ? new Map([[Math.max(content.schedule.dueAt ?? now, now), [...new Set(content.schedule.channelIds)].map((channel_id) => ({ channel_id }))]])
      : Map.groupBy(scheduled.filter((p) => !keptIds.has(p.id)), (p) => p.due_at)

    const plans = yield* Effect.forEach(byDue, ([dueAt, pubs]) =>
      Effect.flatMap(loadTargets(workspaceId, pubs.map((p) => p.channel_id)), (targets) => planPublications({ workspaceId, postId, revision, content, media, targets, dueAt, token })),
    )

    if (byDue.size > 0) yield* armBefore(workspaceId, Math.min(...byDue.keys()))
    yield* batch([
      stmt(`UPDATE post SET body = ?1, media_json = ?2, canvas_json = ?10, channel_ids_json = ?11, revision = ?3, updated_at = ?4, mutation_key = ?7, mutation_token = ?8, delete_requested_at = NULL
            WHERE id = ?5 AND workspace_id = ?6 AND revision = ?9 AND mutation_token IS ?12
            AND NOT EXISTS (SELECT 1 FROM publication WHERE post_id = ?5 AND state IN ('claimed', 'publishing', 'processing', 'unconfirmed'))`,
        content.body, JSON.stringify(media.resolved), revision, now, postId, workspaceId, key, token, row.revision, JSON.stringify(canvasOf(content)), JSON.stringify(channelIdsOf(content)), row.mutation_token),
      ...variantStatements(postId, content.variants, token),
      // Replacing a schedule also cancels targets removed by the edit.
      ...(content.schedule ? [stmt(`UPDATE publication SET state = 'cancelled', updated_at = ?2 WHERE post_id = ?1 AND state = 'scheduled'
        AND EXISTS (SELECT 1 FROM post WHERE id = ?1 AND mutation_token = ?3)`, postId, now, token)] : []),
      ...plans.flatMap((p) => p.statements),
      ...(unchanged.length > 0
        ? [stmt(`UPDATE publication SET revision = ?2 WHERE state = 'scheduled' AND id IN (SELECT value FROM json_each(?1))
            AND EXISTS (SELECT 1 FROM post WHERE id = ?3 AND mutation_token = ?4)`, JSON.stringify([...keptIds]), revision, postId, token)]
        : []),
    ])
    const saved = yield* postRow(workspaceId, postId)

    if (saved.mutation_key !== key) return yield* conflict()

    if (content.schedule && (content.schedule.dueAt ?? now) <= now) yield* claim(now, plans.flatMap((p) => p.ids))

    return yield* changedPost(workspaceId, postId)
  })

export const cancelPost = (workspaceId: string, postId: string) =>
  Effect.gen(function* () {
    yield* postRow(workspaceId, postId)
    yield* batch([
      // A new token makes a save or schedule that read the post before this cancel lose its commit.
      stmt("UPDATE post SET mutation_key = NULL, mutation_token = ?3 WHERE id = ?1 AND workspace_id = ?2", postId, workspaceId, ulid()),
      stmt("UPDATE publication SET state = 'cancelled', updated_at = ?2 WHERE post_id = ?1 AND state = 'scheduled'", postId, Date.now()),
    ])

    return yield* changedPost(workspaceId, postId)
  })

/**
 * A publication keeps its post while the post is live on a network (deleting
 * it there is POST /v1/publications/:id/delete, or by hand and then
 * POST /v1/publications/:id/mark-deleted where the network cannot delete) or
 * on its way to one. A copy marked published by its link alone has no network
 * id J-Post could delete, so it does not hold the post.
 */
const KEEPS_POST = `(state IN ('claimed', 'publishing', 'processing', 'unconfirmed') OR (state = 'published' AND external_id IS NOT NULL AND (deletion IS NULL OR deletion <> 'deleted')))`
const IN_FLIGHT = ["claimed", "publishing", "processing", "unconfirmed"]

const publishing = () => new Conflict({ message: "This post is publishing. Delete it once it has finished." })

/** The publications that keep these posts, with their networks. */
const keepers = (postIds: ReadonlyArray<string>) =>
  all<{ id: string; post_id: string; state: string; deletion: string | null; network: Network }>(
    `SELECT id, post_id, state, deletion, (SELECT network FROM channel WHERE channel.id = channel_id) AS network FROM publication
     WHERE post_id IN (SELECT value FROM json_each(?1)) AND ${KEEPS_POST}`,
    JSON.stringify(postIds),
  )

/**
 * Why a post cannot be deleted now, or undefined. `fromNetworks` deletes its
 * live copies first, except on networks that cannot delete (CANNOT_DELETE):
 * the owner deletes those by hand and marks them deleted.
 */
const refusal = (pubs: ReadonlyArray<{ readonly state: string; readonly network: Network }>, fromNetworks: boolean) => {
  if (pubs.some((p) => IN_FLIGHT.includes(p.state))) return publishing().message
  const undeletable = pubs.find((p) => CANNOT_DELETE.has(p.network))

  if (undeletable) return cannotDeleteMessage(undeletable.network)

  if (pubs.length > 0 && !fromNetworks) return "This post is still on a network. Delete it there first, then delete the post."

  return undefined
}

/** What D1 throws when a batch deletes a post a publication still references. Any other failure is not that conflict. */
const isForeignKeyFailure = (e: Error) => e.message.includes("FOREIGN KEY constraint failed")

/**
 * Deletes the posts with their variants and their scheduled, failed,
 * cancelled and network-deleted publications, in one batch. If the publisher
 * claims a publication meanwhile, that row still references its post, so the
 * post's delete fails its foreign key and the whole batch rolls back.
 * `onlyRequested` skips posts whose "delete everywhere" was withdrawn by
 * scheduling or editing them again, checked inside the same batch.
 */
const removePosts = (workspaceId: string, postIds: ReadonlyArray<string>, onlyRequested = false) =>
  Effect.gen(function* () {
    const posts = `SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))${onlyRequested ? " AND delete_requested_at IS NOT NULL" : ""}`
    const list = JSON.stringify(postIds)
    yield* Effect.promise(() =>
      env.DB.batch([
        stmt(`DELETE FROM publish_attempt WHERE publication_id IN (SELECT id FROM publication WHERE post_id IN (${posts}) AND NOT ${KEEPS_POST})`, workspaceId, list),
        stmt(`DELETE FROM publication WHERE post_id IN (${posts}) AND NOT ${KEEPS_POST}`, workspaceId, list),
        stmt(`DELETE FROM post_variant WHERE post_id IN (${posts})`, workspaceId, list),
        stmt(`DELETE FROM post WHERE id IN (${posts})`, workspaceId, list),
      ]),
    ).pipe(Effect.catchDefect((defect) => (defect instanceof Error && isForeignKeyFailure(defect) ? Effect.fail(publishing()) : Effect.die(defect))))
    yield* announceRemoved(workspaceId, postIds)
  })

/** Deletes a post that nothing ties to a network; 409 otherwise. */
export const deletePost = (workspaceId: string, postId: string) =>
  Effect.gen(function* () {
    yield* postRow(workspaceId, postId)
    const why = refusal(yield* keepers([postId]), false)

    if (why) return yield* new Conflict({ message: why })
    yield* removePosts(workspaceId, [postId])
  })

type DeletePostResult =
  | { readonly postId: string; readonly status: "deleted" | "deleting" }
  | { readonly postId: string; readonly status: "refused"; readonly message: string }

/**
 * Deletes many posts. A post with nothing on a network goes at once. With
 * `fromNetworks`, a post still live somewhere has its scheduled copies
 * cancelled and its live ones deleted from the networks, and the publisher
 * deletes the post when the last one is gone (status "deleting"); without it,
 * such a post is refused. A post still publishing is always refused, so
 * nothing is deleted from under the publisher, and so is one with a copy on a
 * network that cannot delete until that copy is marked deleted.
 */
export const deletePosts = (workspaceId: string, postIds: ReadonlyArray<string>, fromNetworks: boolean) =>
  Effect.gen(function* () {
    const ids = [...new Set(postIds)]

    if (ids.length === 0 || ids.length > MAX_BATCH) return yield* new Invalid({ message: `Name between 1 and ${MAX_BATCH} posts.` })
    const list = JSON.stringify(ids)
    const found = new Set((yield* all<{ id: string }>("SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))", workspaceId, list)).map((r) => r.id))
    const keeping = Map.groupBy(yield* keepers(ids), (p) => p.post_id)
    const refused = new Map<string, string>()
    const toNetworks: Array<string> = []
    const waiting: Array<string> = []
    const removable: Array<string> = []

    for (const id of ids) {
      const pubs = keeping.get(id) ?? []
      const why = refusal(pubs, fromNetworks)

      if (!found.has(id)) refused.set(id, "Post not found.")
      else if (why) refused.set(id, why)
      else if (pubs.length > 0) {
        toNetworks.push(...pubs.filter((p) => p.deletion !== "pending").map((p) => p.id))
        waiting.push(id)
      } else removable.push(id)
    }

    if (waiting.length > 0) {
      const now = Date.now()
      const waitingList = JSON.stringify(waiting)

      const [, cancelled] = yield* Effect.promise(() =>
        env.DB.batch<{ id: string }>([
          stmt("UPDATE post SET mutation_key = NULL, mutation_token = ?3, delete_requested_at = ?2 WHERE id IN (SELECT value FROM json_each(?1))", waitingList, now, ulid()),
          stmt("UPDATE publication SET state = 'cancelled', updated_at = ?2 WHERE post_id IN (SELECT value FROM json_each(?1)) AND state = 'scheduled' RETURNING id", waitingList, now),
        ]),
      )

      yield* announce((cancelled?.results ?? []).map((r) => r.id))
      yield* requestDeletions(workspaceId, toNetworks)

      // A deletion already pending may have finished before delete_requested_at
      // was set, when the publisher saw nothing to finish; such posts go now.
      const held = new Set((yield* all<{ post_id: string }>(
        `SELECT DISTINCT post_id FROM publication WHERE post_id IN (SELECT value FROM json_each(?1)) AND ${KEEPS_POST}`,
        waitingList,
      )).map((r) => r.post_id))

      removable.push(...waiting.filter((id) => !held.has(id)))
    }

    const deleted = new Set<string>()

    if (removable.length > 0) {
      // One batch for all; if a publication was claimed meanwhile it rolls back, so retry one by one.
      const together = yield* Effect.result(removePosts(workspaceId, removable))

      for (const id of removable) {
        if (Result.isSuccess(together) || Result.isSuccess(yield* Effect.result(removePosts(workspaceId, [id])))) deleted.add(id)
        else refused.set(id, publishing().message)
      }
    }

    const results = ids.map((postId): DeletePostResult => {
      const message = refused.get(postId)

      if (message !== undefined) return { postId, status: "refused", message }

      return { postId, status: deleted.has(postId) ? "deleted" : "deleting" }
    })

    return { results }
  })

/**
 * Called by the publisher after a network deletion: deletes a post that was
 * asked to be deleted everywhere once none of its copies is left.
 */
export const finishRequestedDelete = (postId: string) =>
  Effect.gen(function* () {
    const post = yield* first<{ workspace_id: string; delete_requested_at: number | null }>("SELECT workspace_id, delete_requested_at FROM post WHERE id = ?1", postId)

    if (!post?.delete_requested_at) return

    if (yield* first(`SELECT 1 FROM publication WHERE post_id = ?1 AND ${KEEPS_POST} LIMIT 1`, postId)) return
    yield* Effect.ignore(removePosts(post.workspace_id, [postId], true))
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
            : { index, error: { code: r.failure._tag, message: r.failure.message, ...("problems" in r.failure && r.failure.problems && { problems: r.failure.problems }) } },
        ),
      ),
    )

    return { results }
  })
