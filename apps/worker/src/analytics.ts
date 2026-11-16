import { type Analytics, Invalid } from "@postjr/domain/api"
import { Effect } from "effect"
import { listChannels } from "./channels.ts"
import { all } from "./db.ts"

const DAY_MS = 24 * 60 * 60 * 1000
const TOP_POSTS = 10
const SUM = "SUM(m.views) AS views, SUM(m.likes) AS likes, SUM(m.replies) AS replies, SUM(m.reposts) AS reposts, SUM(m.quotes) AS quotes, SUM(m.saves) AS saves"

/**
 * The posts of the workspace's chosen accounts published in the range, each joined to its latest read. A copy deleted from its
 * network is left out. Always one row per copy, so sums and rankings never count a post twice.
 */
const LATEST = `
  FROM publication p
  JOIN publication_metric m ON m.publication_id = p.id AND m.read_at = (SELECT MAX(read_at) FROM publication_metric WHERE publication_id = p.id)
  WHERE p.workspace_id = ?1 AND p.state = 'published' AND p.published_at >= ?2 AND p.published_at < ?3
    AND p.channel_id IN (SELECT value FROM json_each(?4)) AND (p.deletion IS NULL OR p.deletion != 'deleted')`

interface MetricColumns {
  readonly views: number | null
  readonly likes: number | null
  readonly replies: number | null
  readonly reposts: number | null
  readonly quotes: number | null
  readonly saves: number | null
}

interface TopRow {
  readonly id: string
  readonly post_id: string
  readonly channel_id: string
  readonly external_url: string | null
  readonly published_at: number
  readonly text: string
  readonly metrics_due_at: number | null
  readonly read_at: number
}

/**
 * Totals per account, the best posts and the follower series, all from stored rows: no network is called. `channelIds`
 * is a comma-separated list; it defaults to every connected account.
 */
export const getAnalytics = (workspaceId: string, q: { readonly from?: number | undefined; readonly to?: number | undefined; readonly channelIds?: string | undefined }) =>
  Effect.gen(function* () {
    const to = q.to ?? Date.now()
    const from = q.from ?? to - 30 * DAY_MS
    const channels = yield* listChannels(workspaceId)
    const asked = q.channelIds?.split(",").map((id) => id.trim()).filter(Boolean)
    const known = new Set(channels.map((c) => c.id))
    const unknown = asked?.filter((id) => !known.has(id)) ?? []

    if (unknown.length > 0) return yield* new Invalid({ message: "Every channel id must be a connected account of this workspace.", problems: { channelIds: unknown } })
    const chosen = asked ? channels.filter((c) => asked.includes(c.id)) : channels
    const ids = JSON.stringify(chosen.map((c) => c.id))

    const top = (metric: "likes" | "views") =>
      all<TopRow & MetricColumns>(
        `SELECT p.id, p.post_id, p.channel_id, p.external_url, p.published_at, p.metrics_due_at, m.read_at, json_extract(p.snapshot_json, '$.text') AS text,
           m.views, m.likes, m.replies, m.reposts, m.quotes, m.saves ${LATEST} AND m.${metric} IS NOT NULL ORDER BY m.${metric} DESC, p.published_at DESC, p.id LIMIT ${TOP_POSTS}`,
        workspaceId, from, to, ids,
      )

    const [posts, totals, byLikes, byViews, followers] = yield* Effect.all([
      all<{ channel_id: string; posts: number }>(
        `SELECT channel_id, COUNT(*) AS posts FROM publication p WHERE p.workspace_id = ?1 AND p.state = 'published' AND p.published_at >= ?2 AND p.published_at < ?3
           AND p.channel_id IN (SELECT value FROM json_each(?4)) AND (p.deletion IS NULL OR p.deletion != 'deleted') GROUP BY channel_id`,
        workspaceId, from, to, ids,
      ),
      all<MetricColumns & { channel_id: string; read: number }>(`SELECT p.channel_id, COUNT(*) AS read, ${SUM} ${LATEST} GROUP BY p.channel_id`, workspaceId, from, to, ids),
      top("likes"),
      top("views"),
      all<{ channel_id: string; day: string; followers: number }>(
        "SELECT channel_id, day, followers FROM channel_daily WHERE channel_id IN (SELECT value FROM json_each(?1)) AND day >= ?2 AND day <= ?3 ORDER BY channel_id, day",
        ids, new Date(from).toISOString().slice(0, 10), new Date(to).toISOString().slice(0, 10),
      ),
    ])

    const postsBy = new Map(posts.map((r) => [r.channel_id, r.posts]))
    const totalsBy = new Map(totals.map((r) => [r.channel_id, r]))
    const byId = new Map(chosen.map((c) => [c.id, c]))
    const followersBy = Map.groupBy(followers, (f) => f.channel_id)

    const topPosts = (rows: ReadonlyArray<TopRow & MetricColumns>) =>
      rows.map((r) => {
        const channel = byId.get(r.channel_id)!

        return {
          publicationId: r.id, postId: r.post_id, channelId: r.channel_id, network: channel.network, handle: channel.handle, text: r.text, externalUrl: r.external_url, publishedAt: r.published_at,
          readAt: r.read_at, nextReadAt: r.metrics_due_at, views: r.views, likes: r.likes, replies: r.replies, reposts: r.reposts, quotes: r.quotes, saves: r.saves,
        }
      })

    return {
      from,
      to,
      accounts: chosen.map((c) => {
        const t = totalsBy.get(c.id)

        return {
          channelId: c.id, network: c.network, handle: c.handle, posts: postsBy.get(c.id) ?? 0, read: t?.read ?? 0,
          views: t?.views ?? null, likes: t?.likes ?? null, replies: t?.replies ?? null, reposts: t?.reposts ?? null, quotes: t?.quotes ?? null, saves: t?.saves ?? null,
        }
      }),
      topByLikes: topPosts(byLikes),
      topByViews: topPosts(byViews),
      followers: chosen.map((c) => ({ channelId: c.id, points: (followersBy.get(c.id) ?? []).map((f) => ({ day: f.day, followers: f.followers })) })),
    } satisfies typeof Analytics.Type
  })
