import { Conflict, Invalid, type MediaRef, NotFound, type Post, type Publication } from "@j-post/domain/api"
import { rulesFor, validateVariant } from "@j-post/domain/networks"
import { type DeletionState, LiveStates } from "@j-post/domain/publication"
import { Effect } from "effect"
import { ulid } from "ulid"
import { type ChannelRow, limitsOf } from "./channels.ts"
import { all, batch, first, stmt } from "./db.ts"
import { env } from "./env.ts"
import { announce } from "./events.ts"
import { describeAsset, factsOf, findAssets, snapshotMedia, type SnapshotImage, type SnapshotVideo } from "./media.ts"
import { claim } from "./publisher/cron.ts"

interface PostRow {
  readonly id: string
  readonly workspace_id: string
  readonly body: string
  readonly media_json: string
  readonly revision: number
  readonly created_at: number
  readonly updated_at: number
}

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
}

export const PUBLICATION_SELECT =
  "SELECT p.*, c.network, c.handle FROM publication p JOIN channel c ON c.id = p.channel_id"

export const toPublication = (r: PublicationRow): Publication => ({
  id: r.id,
  postId: r.post_id,
  channelId: r.channel_id,
  network: r.network,
  handle: r.handle,
  revision: r.revision,
  text: (JSON.parse(r.snapshot_json) as Snapshot).text,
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

export interface PostContent {
  readonly body: string
  readonly media?: ReadonlyArray<MediaRef> | undefined
  readonly variants?: ReadonlyArray<{ readonly channelId: string; readonly body: string | null }> | undefined
}

const inList = (ids: ReadonlyArray<string>) => JSON.stringify(ids)

/** Loads posts with their variants and their current revision's publications. */
const hydrate = (rows: ReadonlyArray<PostRow>) =>
  Effect.gen(function* () {
    const ids = inList(rows.map((r) => r.id))
    const variants = yield* all<{ post_id: string; channel_id: string; body: string | null }>(
      "SELECT post_id, channel_id, body FROM post_variant WHERE post_id IN (SELECT value FROM json_each(?1))",
      ids,
    )
    const pubs = yield* all<PublicationRow>(
      `${PUBLICATION_SELECT} JOIN post ON post.id = p.post_id AND post.revision = p.revision
       WHERE p.post_id IN (SELECT value FROM json_each(?1)) ORDER BY p.due_at`,
      ids,
    )
    const group = <T extends { post_id: string }>(xs: ReadonlyArray<T>) => {
      const m = new Map<string, Array<T>>()
      for (const x of xs) m.set(x.post_id, [...(m.get(x.post_id) ?? []), x])
      return m
    }
    const v = group(variants)
    const p = group(pubs)
    return rows.map(
      (r): Post => ({
        id: r.id,
        body: r.body,
        media: JSON.parse(r.media_json) as Array<MediaRef>,
        revision: r.revision,
        variants: (v.get(r.id) ?? []).map((x) => ({ channelId: x.channel_id, body: x.body })),
        publications: (p.get(r.id) ?? []).map(toPublication),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }),
    )
  })

const postRow = (workspaceId: string, id: string) =>
  first<PostRow>("SELECT * FROM post WHERE workspace_id = ?1 AND id = ?2", workspaceId, id).pipe(
    Effect.flatMap((row) => (row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: "Post not found." })))),
  )

export const getPost = (workspaceId: string, id: string) =>
  postRow(workspaceId, id).pipe(
    Effect.flatMap((row) => hydrate([row])),
    Effect.map((posts) => posts[0]!),
  )

export const listPosts = (workspaceId: string, limit = 50, offset = 0) =>
  all<PostRow>("SELECT * FROM post WHERE workspace_id = ?1 ORDER BY updated_at DESC LIMIT ?2 OFFSET ?3", workspaceId, Math.min(limit, 200), offset).pipe(
    Effect.flatMap(hydrate),
  )

const checkMedia = (workspaceId: string, media: ReadonlyArray<MediaRef>) =>
  Effect.gen(function* () {
    const assets = yield* findAssets(workspaceId, media.map((m) => m.assetId))
    const problems: Array<string> = []
    const resolved: Array<MediaRef> = []
    for (const m of media) {
      const asset = assets.get(m.assetId)
      if (!asset) {
        problems.push(`Unknown media ${m.assetId}.`)
        continue
      }
      const alt = m.alt?.trim() || asset.description?.trim() || (yield* describeAsset(asset).pipe(
        Effect.catch(() => Effect.succeed("")),
      ))
      if (!alt) problems.push("Every image and video needs alt text.")
      else resolved.push({ assetId: m.assetId, alt })
    }
    if (problems.length > 0) return yield* new Invalid({ message: [...new Set(problems)].join(" "), problems: { media: [...new Set(problems)] } })
    return { resolved, assets }
  })

const variantStatements = (postId: string, variants: PostContent["variants"]) => [
  stmt("DELETE FROM post_variant WHERE post_id = ?1", postId),
  ...(variants ?? [])
    .filter((v) => v.body !== null)
    .map((v) => stmt("INSERT INTO post_variant (post_id, channel_id, body) VALUES (?1, ?2, ?3)", postId, v.channelId, v.body)),
]

const checkVariants = (workspaceId: string, variants: PostContent["variants"]) =>
  Effect.gen(function* () {
    const ids = new Set((variants ?? []).map((v) => v.channelId))
    if (ids.size === 0) return
    const rows = yield* all<{ id: string }>(
      "SELECT id FROM channel WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))",
      workspaceId, inList([...ids]),
    )
    if (rows.length !== ids.size) return yield* new Invalid({ message: "Unknown variant channel." })
  })

export const createPost = (workspaceId: string, content: PostContent) =>
  Effect.gen(function* () {
    const media = content.media ?? []
    const { resolved: savedMedia } = yield* checkMedia(workspaceId, media)
    yield* checkVariants(workspaceId, content.variants)
    const id = ulid()
    const now = Date.now()
    yield* batch([
        stmt("INSERT INTO post (id, workspace_id, body, media_json, revision, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)",
        id, workspaceId, content.body, JSON.stringify(savedMedia), now),
      ...variantStatements(id, content.variants),
    ])
    return yield* getPost(workspaceId, id).pipe(Effect.catchTag("NotFound", Effect.die))
  })

/** Channels for a schedule request, all owned by the workspace and connected. */
const loadTargets = (workspaceId: string, channelIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const rows = yield* all<ChannelRow>(
      `SELECT c.*, m.config_json FROM channel c LEFT JOIN mastodon_instance m ON m.domain = c.instance_domain
       WHERE c.workspace_id = ?1 AND c.id IN (SELECT value FROM json_each(?2))`,
      workspaceId, inList(channelIds),
    )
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
  targets: ReadonlyArray<ChannelRow>
  dueAt: number
}) =>
  Effect.gen(function* () {
    const media = o.content.media ?? []
    const { resolved, assets } = yield* checkMedia(o.workspaceId, media)
    const facts = media.map((m) => factsOf(assets.get(m.assetId)!))
    const variants = new Map((o.content.variants ?? []).map((v) => [v.channelId, v.body]))
    const problems: Record<string, Array<string>> = {}
    for (const target of o.targets) {
      const text = variants.get(target.id) ?? o.content.body
      const found = validateVariant(rulesFor(target.network, limitsOf(target)), text, facts)
      if (found.length > 0) problems[target.id] = [...found]
    }
    if (Object.keys(problems).length > 0) return yield* new Invalid({ message: "Fix the highlighted channels before scheduling.", problems })
    const files = snapshotMedia(assets, resolved)
    const now = Date.now()
    const ids: Array<string> = []
    const statements: Array<D1PreparedStatement> = []
    for (const target of o.targets) {
      const snapshot: Snapshot = { text: variants.get(target.id) ?? o.content.body, ...files }
      const id = ulid()
      ids.push(id)
      statements.push(
        stmt("UPDATE publication SET state = 'cancelled', updated_at = ?3 WHERE post_id = ?1 AND channel_id = ?2 AND state = 'scheduled'",
          o.postId, target.id, now),
        stmt(
          `INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'scheduled', ?8, ?8)`,
          id, o.workspaceId, o.postId, target.id, o.revision, JSON.stringify(snapshot), o.dueAt, now,
        ),
      )
    }
    return { ids, statements }
  })

const busy = (pubs: ReadonlyArray<Publication>, channelIds?: ReadonlySet<string>) =>
  pubs.find((p) => (!channelIds || channelIds.has(p.channelId)) && LiveStates.has(p.state) && p.state !== "scheduled")

/** Publications due now are claimed and queued at once instead of waiting for the next cron run. */
const publishDueNow = (ids: ReadonlyArray<string>, dueAt: number, now: number) => (dueAt <= now ? claim(now, ids) : Effect.void)

export const schedulePost = (workspaceId: string, postId: string, channelIds: ReadonlyArray<string>, dueAt?: number) =>
  Effect.gen(function* () {
    const now = Date.now()
    const post = yield* getPost(workspaceId, postId)
    const unique = [...new Set(channelIds)]
    const inFlight = busy(post.publications, new Set(unique))
    if (inFlight) return yield* new Invalid({ message: `${inFlight.handle} is already publishing this post.` })
    const targets = yield* loadTargets(workspaceId, unique)
    const due = Math.max(dueAt ?? now, now)
    const { ids, statements } = yield* planPublications({ workspaceId, postId, revision: post.revision, content: post, targets, dueAt: due })
    yield* batch(statements)
    yield* publishDueNow(ids, due, now)
    return yield* getPost(workspaceId, postId)
  })

/**
 * Editing bumps the revision. Scheduled publications are replaced by new ones
 * built from the new content, at the same times, in the same batch.
 */
export const updatePost = (workspaceId: string, postId: string, content: PostContent) =>
  Effect.gen(function* () {
    const post = yield* getPost(workspaceId, postId)
    const inFlight = busy(post.publications)
    if (inFlight) return yield* new Invalid({ message: `Wait for ${inFlight.handle} to finish publishing, or resolve it, before editing.` })
    const media = content.media ?? []
    const { resolved: savedMedia } = yield* checkMedia(workspaceId, media)
    yield* checkVariants(workspaceId, content.variants)
    const scheduled = post.publications.filter((p) => p.state === "scheduled")
    const revision = post.revision + 1
    const byDue = new Map<number, Array<string>>()
    for (const p of scheduled) byDue.set(p.dueAt, [...(byDue.get(p.dueAt) ?? []), p.channelId])
    const plans = yield* Effect.forEach([...byDue], ([dueAt, ids]) =>
      Effect.flatMap(loadTargets(workspaceId, ids), (targets) => planPublications({ workspaceId, postId, revision, content, targets, dueAt })),
    )
    yield* batch([
      stmt("UPDATE post SET body = ?1, media_json = ?2, revision = ?3, updated_at = ?4 WHERE id = ?5",
        content.body, JSON.stringify(savedMedia), revision, Date.now(), postId),
      ...variantStatements(postId, content.variants),
      ...plans.flatMap((p) => p.statements),
    ])
    return yield* getPost(workspaceId, postId)
  })

export const cancelPost = (workspaceId: string, postId: string) =>
  Effect.gen(function* () {
    yield* postRow(workspaceId, postId)
    yield* batch([stmt("UPDATE publication SET state = 'cancelled', updated_at = ?2 WHERE post_id = ?1 AND state = 'scheduled'", postId, Date.now())])
    return yield* getPost(workspaceId, postId)
  })

/**
 * Queues deleting a published post from its network. Only a post with a
 * network id can be deleted, and a failed deletion can be asked for again.
 */
export const requestDeletion = (workspaceId: string, publicationId: string) =>
  Effect.gen(function* () {
    const now = Date.now()
    const row = yield* first<{ channel_id: string }>(
      `UPDATE publication SET deletion = 'pending', deletion_requested_at = ?3, error_code = NULL, error_message = NULL, updated_at = ?3
       WHERE id = ?1 AND workspace_id = ?2 AND state = 'published' AND external_id IS NOT NULL AND (deletion IS NULL OR deletion = 'failed')
       RETURNING channel_id`,
      publicationId, workspaceId, now,
    )
    if (!row) {
      const exists = yield* first<{ id: string }>("SELECT id FROM publication WHERE id = ?1 AND workspace_id = ?2", publicationId, workspaceId)
      return yield* exists
        ? new Conflict({ message: "Only a published post that is not already deleted can be deleted." })
        : new NotFound({ message: "Publication not found." })
    }
    yield* Effect.promise(() => env.PUBLISH_QUEUE.send({ kind: "delete", channelId: row.channel_id, publicationId }))
    yield* announce([publicationId])
  })
