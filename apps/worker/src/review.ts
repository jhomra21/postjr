import { Conflict, type CreateReviewLinkInput, Invalid, NotFound, type PublicReview, type Review, REVIEW, type ReviewComment, type ReviewDecision, type ReviewStatus, TooManyRequests } from "@postjr/domain/api"
import { withNotes } from "@postjr/domain/text"
import { Effect, Predicate } from "effect"
import { ulid } from "ulid"
import { channelsByIds, limitsOf } from "./channels.ts"
import { randomToken, sha256Hex } from "./crypto.ts"
import { all, batch, first, run, stmt } from "./db.ts"
import { env } from "./env.ts"
import { announce, announceReview, armBefore } from "./events.ts"
import { findAssets } from "./media.ts"
import { getPost } from "./posts.ts"
import { publicMediaUrl } from "./public-media.ts"
import { claim } from "./publisher/cron.ts"

/**
 * Client review. A workspace member shares a post through a link whose secret
 * token is stored only as a SHA-256 hash. Whoever holds the link, signed in or
 * not, reads that one post and leaves comments and a decision. The decision
 * moves post.review_state; while post.needs_approval is on and the state is
 * not approved, the post's scheduled copies are held (publisher/due.ts,
 * HELD_SQL). docs/design/round-3/review-links.md has the whole design.
 */

const DAY_MS = 24 * 60 * 60 * 1000
const WINDOW_MS = 60_000

/** Public requests per caller per window, and comments plus decisions per link per window. */
const CALLER_LIMIT = 60
const LINK_WRITE_LIMIT = 20

/** Longest token the public API looks up; a real one is 47 characters. */
const MAX_TOKEN_CHARS = 100

const ULID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/

const TOKEN_PREFIX = "jpr_"

type Decision = typeof ReviewDecision.Type

interface PostFlags {
  readonly revision: number
  readonly needs_approval: number
  readonly review_state: typeof ReviewStatus.Type["state"]
}

interface EntryRow {
  readonly id: string
  readonly kind: "comment" | Decision
  readonly author: string
  readonly body: string
  readonly revision: number
  readonly created_at: number
  readonly resolved_at: number | null
}

const postFlags = (workspaceId: string, postId: string) =>
  first<PostFlags>("SELECT revision, needs_approval, review_state FROM post WHERE workspace_id = ?1 AND id = ?2", workspaceId, postId).pipe(
    Effect.filterOrFail(Predicate.isNotNull, () => new NotFound({ message: "Post not found." })),
  )

const entriesOf = (postId: string) =>
  all<EntryRow>("SELECT id, kind, author, body, revision, created_at, resolved_at FROM review_comment WHERE post_id = ?1 ORDER BY created_at, id", postId)

const commentsOf = (entries: ReadonlyArray<EntryRow>) => entries.filter((e) => e.kind === "comment")

const toComment = (e: EntryRow): typeof ReviewComment.Type => ({ id: e.id, author: e.author, body: e.body, revision: e.revision, createdAt: e.created_at, resolvedAt: e.resolved_at })

const statusOf = (flags: PostFlags, entries: ReadonlyArray<EntryRow>): typeof ReviewStatus.Type => ({
  state: flags.review_state,
  needsApproval: flags.needs_approval === 1,
  openComments: commentsOf(entries).filter((e) => e.resolved_at === null).length,
})

/**
 * Claims the post's scheduled copies that are due and have no gate in the way,
 * and arms the alarm for the rest. Run after a commit that can lift a hold
 * (an approval, or turning the gate off); on a copy still held it does nothing.
 */
const release = (postId: string) =>
  Effect.gen(function* () {
    const ids = (yield* all<{ id: string }>("SELECT id FROM publication WHERE post_id = ?1 AND state = 'scheduled'", postId)).map((r) => r.id)

    if (ids.length === 0) return
    yield* claim(Date.now(), ids)
    yield* announce(ids)
  })

// ---------------------------------------------------------------- workspace side

export const createReviewLink = (workspaceId: string, postId: string, input: typeof CreateReviewLinkInput.Type) =>
  Effect.gen(function* () {
    yield* postFlags(workspaceId, postId)
    const token = `${TOKEN_PREFIX}${randomToken(32)}`
    const id = ulid()
    const now = Date.now()
    const expiresAt = now + (input.expiresInDays ?? REVIEW.defaultDays) * DAY_MS
    const lifting = input.needsApproval === false

    if (lifting) yield* armBefore(workspaceId, now)

    // The cap and the state change ride on the insert, so two requests cannot both pass a count read first. Only live links count: a revoked or expired one opens nothing.
    const [inserted] = yield* batch([
      stmt(
        `INSERT INTO review_link (id, workspace_id, post_id, token_hash, created_at, expires_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT COUNT(*) FROM review_link WHERE post_id = ?3 AND revoked_at IS NULL AND expires_at > ?5) < ?7`,
        id, workspaceId, postId, yield* Effect.promise(() => sha256Hex(token)), now, expiresAt, REVIEW.linksPerPost,
      ),
      stmt("UPDATE post SET review_state = 'waiting' WHERE id = ?1 AND review_state = 'none' AND EXISTS (SELECT 1 FROM review_link WHERE id = ?2)", postId, id),
      stmt("UPDATE post SET needs_approval = ?3 WHERE id = ?1 AND ?3 IS NOT NULL AND EXISTS (SELECT 1 FROM review_link WHERE id = ?2)", postId, id, input.needsApproval === undefined ? null : Number(input.needsApproval)),
    ])

    if (inserted === 0) return yield* new Invalid({ message: `A post has at most ${REVIEW.linksPerPost} live review links. Revoke one first.` })

    if (lifting) yield* release(postId)
    const review = yield* reviewStatus(workspaceId, postId)

    return { id, createdAt: now, expiresAt, revokedAt: null, url: `${env.APP_URL}/review/${token}`, review }
  })

const reviewStatus = (workspaceId: string, postId: string) =>
  Effect.gen(function* () {
    const flags = yield* postFlags(workspaceId, postId)

    return statusOf(flags, yield* entriesOf(postId))
  })

export const getReview = (workspaceId: string, postId: string): Effect.Effect<typeof Review.Type, NotFound> =>
  Effect.gen(function* () {
    const flags = yield* postFlags(workspaceId, postId)
    const entries = yield* entriesOf(postId)

    const links = yield* all<{ id: string; created_at: number; expires_at: number; revoked_at: number | null }>(
      "SELECT id, created_at, expires_at, revoked_at FROM review_link WHERE post_id = ?1 ORDER BY created_at, id", postId,
    )

    return {
      ...statusOf(flags, entries),
      revision: flags.revision,
      links: links.map((l) => ({ id: l.id, createdAt: l.created_at, expiresAt: l.expires_at, revokedAt: l.revoked_at })),
      comments: commentsOf(entries).map(toComment),
      decisions: entries.flatMap((e) => e.kind === "comment" ? [] : [{ id: e.id, decision: e.kind, author: e.author, revision: e.revision, createdAt: e.created_at }]),
    }
  })

export const toBriefReview = (review: typeof Review.Type) => ({
  state: review.state,
  needsApproval: review.needsApproval,
  openComments: review.openComments,
  revision: review.revision,
  comments: review.comments.filter((c) => c.resolvedAt === null).map(({ id, author, body }) => ({ id, author, body })),
})

export const setNeedsApproval = (workspaceId: string, postId: string, needsApproval: boolean) =>
  Effect.gen(function* () {
    yield* postFlags(workspaceId, postId)

    if (!needsApproval) yield* armBefore(workspaceId, Date.now())
    yield* run("UPDATE post SET needs_approval = ?3 WHERE id = ?1 AND workspace_id = ?2", postId, workspaceId, Number(needsApproval))
    yield* release(postId)

    return yield* reviewStatus(workspaceId, postId)
  })

export const revokeReviewLink = (workspaceId: string, id: string) =>
  Effect.gen(function* () {
    const [changed] = yield* batch([stmt("UPDATE review_link SET revoked_at = ?3 WHERE id = ?1 AND workspace_id = ?2 AND revoked_at IS NULL", id, workspaceId, Date.now())])

    if (changed === 0) return yield* new NotFound({ message: "Review link not found." })
  })

export const resolveComment = (workspaceId: string, id: string, resolved: boolean) =>
  Effect.gen(function* () {
    const [changed] = yield* batch([
      stmt("UPDATE review_comment SET resolved_at = ?3 WHERE id = ?1 AND workspace_id = ?2 AND kind = 'comment'", id, workspaceId, resolved ? Date.now() : null),
    ])

    if (changed === 0) return yield* new NotFound({ message: "Comment not found." })

    return toComment((yield* first<EntryRow>("SELECT id, kind, author, body, revision, created_at, resolved_at FROM review_comment WHERE id = ?1", id))!)
  })

// ---------------------------------------------------------------- public side

/** Counts one request against a bucket in the current window, and fails once the bucket is over its limit. */
const spend = (bucket: string, max: number) =>
  Effect.gen(function* () {
    const now = Date.now()
    const slot = now - (now % WINDOW_MS)

    const row = yield* first<{ hits: number }>(
      "INSERT INTO review_hit (bucket, slot, hits) VALUES (?1, ?2, 1) ON CONFLICT (bucket, slot) DO UPDATE SET hits = hits + 1 RETURNING hits",
      bucket, slot,
    )

    if (row!.hits > max) {
      const retryAfter = Math.ceil((slot + WINDOW_MS - now) / 1000)

      return yield* new TooManyRequests({ message: `Too many requests. Try again in ${retryAfter} seconds.`, retryAfter })
    }
  })

interface LinkRow {
  readonly id: string
  readonly workspace_id: string
  readonly post_id: string
  readonly expires_at: number
}

/** The link a token opens, or NotFound for a token that is unknown, expired or revoked. Counts the caller (an address, kept only as a hash) and, for writes, the link. */
const openLink = (token: string, ip: string, writes: boolean) =>
  Effect.gen(function* () {
    yield* spend(`caller:${yield* Effect.promise(() => sha256Hex(ip))}`, CALLER_LIMIT)

    const link = token.length > MAX_TOKEN_CHARS
      ? null
      : yield* first<LinkRow>(
        "SELECT id, workspace_id, post_id, expires_at FROM review_link WHERE token_hash = ?1 AND revoked_at IS NULL AND expires_at > ?2",
        yield* Effect.promise(() => sha256Hex(token)), Date.now(),
      )

    if (!link) return yield* new NotFound({ message: "This review link is not valid. It may have expired or been revoked." })

    if (writes) yield* spend(`link:${link.id}`, LINK_WRITE_LIMIT)

    return link
  })

/** What the page shows of the post, and nothing else of the workspace: no ids, no emails, no credentials. */
const pageOf = (link: LinkRow): Effect.Effect<typeof PublicReview.Type, NotFound> =>
  Effect.gen(function* () {
    const post = yield* getPost(link.workspace_id, link.post_id)
    const ids = [...new Set([...post.channelIds, ...post.publications.map((p) => p.channelId)])]
    const rows = new Map((ids.length === 0 ? [] : yield* channelsByIds(link.workspace_id, ids)).map((r) => [r.id, r]))
    const variants = new Map(post.variants.map((v) => [v.channelId, v]))

    const targets = ids.flatMap((id) => {
      const row = rows.get(id)

      return !row || row.status === "disconnected"
        ? []
        : [{
            network: row.network,
            handle: row.handle,
            displayName: row.display_name,
            avatarUrl: row.avatar_url,
            instanceDomain: row.instance_domain,
            limits: limitsOf(row),
            text: withNotes(variants.get(id)?.body ?? post.body, post.notes, post.attachedNotes),
            custom: (variants.get(id)?.body ?? null) !== null,
          }]
    })

    const assets = yield* findAssets(link.workspace_id, post.media.map((m) => m.assetId))

    const media = yield* Effect.forEach(post.media.filter((m) => assets.has(m.assetId)), (ref) => {
      const a = assets.get(ref.assetId)!

      return Effect.map(publicMediaUrl({ key: a.r2_key, mime: a.mime, kind: a.kind, bytes: a.bytes }), (url) => ({
        url, kind: a.kind, mime: a.mime, bytes: a.bytes, width: a.width, height: a.height, durationMs: a.duration_ms, alt: ref.alt ?? "",
      }))
    })

    const entries = yield* entriesOf(post.id)

    const owner = yield* first<{ name: string }>(
      "SELECT COALESCE(NULLIF(TRIM(u.name), ''), w.name) AS name FROM workspace w LEFT JOIN workspace_member m ON m.workspace_id = w.id LEFT JOIN user u ON u.id = m.user_id WHERE w.id = ?1 LIMIT 1",
      link.workspace_id,
    )

    const due = post.publications.filter((p) => p.state === "scheduled").map((p) => p.dueAt)

    return {
      state: post.review.state,
      revision: post.revision,
      expiresAt: link.expires_at,
      sender: owner?.name ?? "",
      plannedAt: due.length === 0 ? null : Math.min(...due),
      body: post.body,
      targets,
      media,
      comments: commentsOf(entries).map((e) => ({ id: e.id, author: e.author, body: e.body, createdAt: e.created_at, resolved: e.resolved_at !== null })),
      decisions: entries.flatMap((e) => e.kind === "comment" ? [] : [{ decision: e.kind, author: e.author, revision: e.revision, createdAt: e.created_at }]),
    }
  })

export const openReview = (token: string, ip: string) => Effect.flatMap(openLink(token, ip, false), pageOf)

/** A display name or comment with something in it. */
const required = (field: string, value: string) => {
  const text = value.trim()

  return text === "" ? Effect.fail(new Invalid({ message: `${field} cannot be empty.`, problems: { [field]: [`${field} cannot be empty.`] } })) : Effect.succeed(text)
}

export const addComment = (token: string, ip: string, input: { readonly id?: string | undefined; readonly author: string; readonly body: string }) =>
  Effect.gen(function* () {
    const link = yield* openLink(token, ip, true)
    const author = yield* required("author", input.author)
    const body = yield* required("body", input.body)

    if (input.id !== undefined && !ULID.test(input.id)) return yield* new Invalid({ message: "Comment id must be a canonical uppercase ULID." })
    const id = input.id ?? ulid()

    const [inserted] = yield* batch([
      stmt(
        `INSERT INTO review_comment (id, workspace_id, post_id, link_id, kind, author, body, revision, created_at)
         SELECT ?1, ?2, ?3, ?4, 'comment', ?5, ?6, (SELECT revision FROM post WHERE id = ?3), ?7
         WHERE (SELECT COUNT(*) FROM review_comment WHERE post_id = ?3 AND kind = 'comment') < ?8
         ON CONFLICT (id) DO NOTHING`,
        id, link.workspace_id, link.post_id, link.id, author, body, Date.now(), REVIEW.commentsPerPost,
      ),
    ])

    if (inserted === 1) {
      yield* announceReview(link.workspace_id, { postId: link.post_id, kind: "comment", author })

      return { id }
    }

    // Nothing was inserted: the same comment sent again, an id that is someone else's, or a post at its limit.
    const existing = yield* first<{ link_id: string; author: string; body: string }>("SELECT link_id, author, body FROM review_comment WHERE id = ?1", id)

    if (!existing) return yield* new Invalid({ message: `This post has reached its limit of ${REVIEW.commentsPerPost} comments.` })

    if (existing.link_id !== link.id || existing.author !== author || existing.body !== body) return yield* new Conflict({ message: "That comment id is already used. Send a new one." })

    return { id }
  })

export const decide = (token: string, ip: string, input: { readonly decision: Decision; readonly author: string; readonly revision: number }) =>
  Effect.gen(function* () {
    const link = yield* openLink(token, ip, true)
    const author = yield* required("author", input.author)
    const approving = input.decision === "approved"

    if (approving) yield* armBefore(link.workspace_id, Date.now())
    const decisionId = ulid()

    // The decision, and the state it sets, are inserted only for the revision the reviewer saw and only when the state is not already this
    // one (a retry adds nothing). The state follows the decision row, so a refused decision leaves it alone.
    const [inserted] = yield* batch([
      stmt(
        `INSERT INTO review_comment (id, workspace_id, post_id, link_id, kind, author, body, revision, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, '', ?7, ?8
         WHERE EXISTS (SELECT 1 FROM post WHERE id = ?3 AND revision = ?7 AND review_state != ?5)
           AND (SELECT COUNT(*) FROM review_comment WHERE post_id = ?3 AND kind != 'comment' AND revision = ?7) < ?9`,
        decisionId, link.workspace_id, link.post_id, link.id, input.decision, author, input.revision, Date.now(), REVIEW.decisionsPerPost,
      ),
      stmt("UPDATE post SET review_state = ?2 WHERE id = ?1 AND EXISTS (SELECT 1 FROM review_comment WHERE id = ?3)", link.post_id, input.decision, decisionId),
    ])

    if (inserted === 0) {
      const flags = yield* postFlags(link.workspace_id, link.post_id)

      if (flags.revision !== input.revision) return yield* new Conflict({ message: "The post changed while you were reading it. Reload to see the new version." })

      // The cap is per version of the post: a flood of flips is bounded, and the sender's next edit gives reviewers a fresh count.
      if (flags.review_state !== input.decision) return yield* new Invalid({ message: `This version of the post has reached its limit of ${REVIEW.decisionsPerPost} decisions. Ask the sender to change the post, then decide again.` })
    } else {
      yield* announceReview(link.workspace_id, { postId: link.post_id, kind: input.decision, author })

      if (approving) yield* release(link.post_id)
    }

    return yield* pageOf(link)
  })
