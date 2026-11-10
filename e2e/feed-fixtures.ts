import { Feed, Post } from "../packages/domain/src/api.ts"
import { MAINTENANCE_CRON } from "../packages/domain/src/publication.ts"
import { Schema } from "effect"
import { execFileSync } from "node:child_process"
import { expect, FAKE, json, stateDir, type APIRequestContext } from "./support.ts"

export interface Entry {
  readonly title: string
  readonly link?: string
  readonly guid?: string
  /** UTC milliseconds. */
  readonly at?: number
}

/** `count` entries, newest first, one hour apart, numbered from `first` down. */
export const entries = (prefix: string, first: number, count: number, newest = Date.now()): Array<Entry> =>
  Array.from({ length: count }, (_, i) => ({ title: `${prefix} ${first - i}`, link: `https://example.com/${prefix}/${first - i}`, guid: `${prefix}-${first - i}`, at: newest - i * 3_600_000 }))

export const rss = (title: string, items: ReadonlyArray<Entry>) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${title}</title>${items
    .map((i) => `<item><title>${i.title}</title>${i.link ? `<link>${i.link}</link>` : ""}${i.guid ? `<guid>${i.guid}</guid>` : ""}${i.at ? `<pubDate>${new Date(i.at).toUTCString()}</pubDate>` : ""}</item>`)
    .join("")}</channel></rss>`

export const feedUrl = (name: string) => `${FAKE()}/__feed/${name}`

interface Setting {
  readonly body?: string
  readonly status?: number
  readonly contentType?: string
  readonly etag?: string
  readonly lastModified?: string
  readonly redirect?: string
  readonly padBytes?: number
  /** Waits this long before answering, so a read takes time. */
  readonly delayMs?: number
}

export const setFeed = async (request: APIRequestContext, name: string, setting: Setting) =>
  expect((await request.post(feedUrl(name), { data: setting })).ok()).toBe(true)

/** What the fake origin saw of one feed: each request's validators. */
export const feedHits = async (request: APIRequestContext, name: string) =>
  json(
    await request.get(`${FAKE()}/__feed-hits/${name}`),
    Schema.Struct({ hits: Schema.Array(Schema.Struct({ ifNoneMatch: Schema.NullOr(Schema.String), ifModifiedSince: Schema.NullOr(Schema.String), at: Schema.Finite })) }),
  ).then((r) => r.hits)

/** The daily maintenance run as if the clock read `time`: it re-arms the alarm of every workspace with a due feed. */
export const maintenance = async (request: APIRequestContext, time = Date.now()) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(MAINTENANCE_CRON)}&time=${time}`)).ok()).toBe(true)

/**
 * Moves feeds' next check to `at` (default: just passed) in D1 with no alarm armed for it, as if the alarm had
 * been lost. Nothing reads them until something arms the workspace: the maintenance run, or a change to a feed.
 * With no ids, every feed of the caller's workspace.
 */
export const backdate = async (request: APIRequestContext, ids?: ReadonlyArray<string>, at = Date.now() - 1000) => {
  const feeds = ids ?? (await json(await request.get("/v1/feeds"), Schema.Array(Feed))).map((f) => f.id)

  execFileSync("bun", ["--no-env-file", "local-state.ts", "feed-due", String(at), ...feeds], {
    cwd: import.meta.dirname,
    env: { ...process.env, E2E_STATE_DIR: stateDir() },
  })
}

/** Makes feeds due and lets the maintenance run re-arm their workspaces: the alarm that fires is what reads them. */
export const runDue = async (request: APIRequestContext, ids?: ReadonlyArray<string>) => {
  await backdate(request, ids)
  await maintenance(request)
}

/** The drafts feeds made in this workspace: posts carrying a "Feed: ..." note. */
export const feedDrafts = async (request: APIRequestContext) =>
  (await json(await request.get("/v1/posts?limit=200"), Schema.Array(Post))).filter((p) => p.notes.some((n) => n.name.startsWith("Feed:")))
