/* oxlint-disable anti-slop/no-unsafe-dictionary-type, anti-slop/no-runtime-typeof, anti-slop/no-unknown-parameters, anti-slop/require-safety-comment-for-type-assertion -- parses JSON from joinmastodon.org and from each server; every field is checked before use */
/**
 * Rewrites src/mastodon-servers.json, the snapshot behind /tools/mastodon-instances: the 100 largest servers on joinmastodon.org's
 * server list, each with the post length its own instance document reports. The site is built from the snapshot, so a build makes no network calls.
 * Run it, read the diff, and commit the file: `bun apps/site/refresh-mastodon-servers.ts`.
 */
import { writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"

const LISTED = 100
const SOURCE = "https://api.joinmastodon.org/servers"

interface Listed {
  readonly domain: string
  readonly total_users: number
  readonly approval_required: boolean
  readonly language: string
  readonly category: string
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)

/** The limits in a server's instance document: v2's configuration block, or v1's max_toot_chars. Null when the server does not answer. */
const limits = async (domain: string) => {
  for (const path of ["/api/v2/instance", "/api/v1/instance"]) {
    try {
      const response = await fetch(`https://${domain}${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) })

      if (!response.ok) continue
      const body: unknown = await response.json()

      if (!isRecord(body)) continue
      const config = isRecord(body.configuration) ? body.configuration : {}
      const statuses = isRecord(config.statuses) ? config.statuses : {}
      const maxChars = num(statuses.max_characters) ?? num(body.max_toot_chars)

      if (maxChars !== null) return { maxChars, maxMedia: num(statuses.max_media_attachments) ?? num(body.max_media_attachments) }
    } catch {
      // An unreachable server is kept with no limit.
    }
  }

  return { maxChars: null, maxMedia: null }
}

const all = (await (await fetch(SOURCE)).json()) as ReadonlyArray<Listed>
const listed = all.toSorted((a, b) => b.total_users - a.total_users).slice(0, LISTED)
const servers: Array<object> = []

for (let i = 0; i < listed.length; i += 10) {
  const batch = await Promise.all(
    listed.slice(i, i + 10).map(async (s) => ({
      domain: s.domain,
      users: s.total_users,
      approval: s.approval_required,
      language: s.language,
      category: s.category,
      ...(await limits(s.domain)),
    })),
  )

  servers.push(...batch)
}

const readAt = new Date().toISOString().slice(0, 10)

await writeFile(fileURLToPath(new URL("./src/mastodon-servers.json", import.meta.url)), `${JSON.stringify({ readAt, source: SOURCE, listed: all.length, servers }, null, 1)}\n`)

console.log(`${servers.length} servers read on ${readAt}`)
