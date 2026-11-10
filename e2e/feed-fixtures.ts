import { Post } from "../packages/domain/src/api.ts"
import { FEEDS_CRON } from "../packages/domain/src/publication.ts"
import { Schema } from "effect"
import { expect, FAKE, json, type APIRequestContext } from "./support.ts"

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
}

export const setFeed = async (request: APIRequestContext, name: string, setting: Setting) =>
  expect((await request.post(feedUrl(name), { data: setting })).ok()).toBe(true)

/** What the fake origin saw of one feed: each request's validators. */
export const feedHits = async (request: APIRequestContext, name: string) =>
  json(
    await request.get(`${FAKE()}/__feed-hits/${name}`),
    Schema.Struct({ hits: Schema.Array(Schema.Struct({ ifNoneMatch: Schema.NullOr(Schema.String), ifModifiedSince: Schema.NullOr(Schema.String), at: Schema.Finite })) }),
  ).then((r) => r.hits)

/** A scheduled run of the feed cron as if the clock read `time`. */
export const feedsCron = async (request: APIRequestContext, time: number) =>
  expect((await request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(FEEDS_CRON)}&time=${time}`)).ok()).toBe(true)

/** The drafts feeds made in this workspace: posts carrying a "Feed: ..." note. */
export const feedDrafts = async (request: APIRequestContext) =>
  (await json(await request.get("/v1/posts?limit=200"), Schema.Array(Post))).filter((p) => p.notes.some((n) => n.name.startsWith("Feed:")))
