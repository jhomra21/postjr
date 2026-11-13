import type { ShortLink } from "@postjr/domain/api"
import { linksIn, mapLinks, SHORT_CODE_LENGTH, shortUrl } from "@postjr/domain/text"
import { Effect } from "effect"
import { all, batch, first, stmt } from "./db.ts"
import { env } from "./env.ts"
import type { Snapshot, SnapshotPart, PublicationRow } from "./publications.ts"

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

/** A random base62 code. Bytes of 248 and over are skipped, so every character is equally likely. */
const newCode = () => {
  let code = ""

  while (code.length < SHORT_CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(SHORT_CODE_LENGTH))) {
      if (byte < 248 && code.length < SHORT_CODE_LENGTH) code += ALPHABET[byte % 62]
    }
  }

  return code
}

interface LinkRow {
  readonly post_id: string
  readonly code: string
  readonly url: string
  readonly clicks: number
}

/** The short links of the posts, grouped by post, each post's in the order they were first sent. */
export const shortLinksOf = (postIds: ReadonlyArray<string>) =>
  Effect.map(
    all<LinkRow>(
      "SELECT post_id, code, url, clicks FROM short_link WHERE post_id IN (SELECT value FROM json_each(?1)) ORDER BY created_at, rowid",
      JSON.stringify(postIds),
    ),
    (rows) => Map.groupBy(rows, (r) => r.post_id),
  )

export const toShortLink = (r: LinkRow): typeof ShortLink.Type => ({ url: r.url, short: shortUrl(env.APP_URL, r.code), clicks: r.clicks })

const codesFor = (postId: string, urls: ReadonlyArray<string>) =>
  Effect.map(
    all<{ code: string; url: string }>("SELECT code, url FROM short_link WHERE post_id = ?1 AND url IN (SELECT value FROM json_each(?2))", postId, JSON.stringify(urls)),
    (rows) => new Map(rows.map((r) => [r.url, r.code])),
  )

/**
 * The text with each of its links replaced by the post's short link for it, made on first use. A copy that publishes at
 * the same moment may insert first: the unique index ignores the second insert and both read the same code. An insert
 * that lost on a code collision is read back as missing and tried again with a new code.
 */
const shorten = (workspaceId: string, postId: string, text: string) =>
  Effect.gen(function* () {
    const urls = linksIn(text)

    if (urls.length === 0) return text
    let codes = yield* codesFor(postId, urls)

    for (let attempt = 0; attempt < 3 && urls.some((u) => !codes.has(u)); attempt++) {
      const now = Date.now()

      yield* batch(urls.filter((u) => !codes.has(u)).map((u) =>
        stmt("INSERT OR IGNORE INTO short_link (code, workspace_id, post_id, url, created_at) VALUES (?1, ?2, ?3, ?4, ?5)", newCode(), workspaceId, postId, u, now),
      ))
      codes = yield* codesFor(postId, urls)
    }

    if (urls.some((u) => !codes.has(u))) return yield* Effect.die(new Error(`could not make short links for post ${postId}`))

    return mapLinks(text, (url) => shortUrl(env.APP_URL, codes.get(url)!))
  })

/** What a copy's network receives for one part of it: the part's text, with its links shortened when the post asked for it. Every part of a post shares its codes. */
export const sentText = (row: Pick<PublicationRow, "workspace_id" | "post_id">, snapshot: Snapshot, part: SnapshotPart) =>
  snapshot.shorten ? shorten(row.workspace_id, row.post_id, part.text) : Effect.succeed(part.text)

const page = (status: number, title: string, text: string) =>
  new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:16px/1.5 system-ui;max-width:32rem;margin:20vh auto;padding:0 1rem"><h1>${title}</h1><p>${text}</p>`, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  })

export const SHORT_LINK_PATH = "/l/"

/**
 * GET /l/<code>: counts the visit and answers 302 to the original URL. The count and the lookup are one statement, so a visit
 * is one indexed write and one round trip. Nothing about the visitor is kept.
 */
export const followShortLink = (request: Request) =>
  Effect.gen(function* () {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { allow: "GET" } })
    const code = new URL(request.url).pathname.slice(SHORT_LINK_PATH.length)
    const row = yield* first<{ url: string }>("UPDATE short_link SET clicks = clicks + 1 WHERE code = ?1 RETURNING url", code)
    const target = row && URL.parse(row.url)

    if (!target) return page(404, "Link not found", "This short link does not exist.")

    // no-store: a cached redirect would not reach the server again, so its visits would not count.
    return new Response(null, { status: 302, headers: { location: target.href, "cache-control": "no-store", "referrer-policy": "no-referrer" } })
  })
