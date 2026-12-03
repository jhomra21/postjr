/**
 * A brief view carries the first words of a post's or copy's text, so an agent can tell posts apart without the full view.
 * Receipts go to e2e/results/tiktok-fixes/.
 *
 * Failure modes guarded against:
 * - a brief (post or publication, over MCP or REST) has no excerpt
 * - a long text is not cut at 80 characters, is cut in the middle of a word, or ends in stray punctuation before the ellipsis
 * - a copy with its own text shows the post's text, not the copy's
 * - a post with no words answers a placeholder ("Untitled post") instead of ""
 * - whitespace and new lines come through, so a multi-line post is not one line
 * - the full view changes shape (it has no excerpt field)
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { connectFake, CreatedKey, expect, json, test, unique } from "../support.ts"
import { Post } from "../../packages/domain/src/api.ts"

const PROOF = fileURLToPath(new URL("../results/tiktok-fixes/", import.meta.url))
const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })
const Brief = Schema.Struct({ id: Schema.String, excerpt: Schema.String, publications: Schema.Array(Schema.Struct({ id: Schema.String, excerpt: Schema.String })) })

test("brief views carry an excerpt of at most 80 characters, the copy's own text, and \"\" for no text", async ({ request, baseURL }) => {
  const channel = await connectFake(request, unique("excerpt"))
  const key = await json(await request.post("/v1/api-keys", { data: { name: "excerpt" } }), CreatedKey)
  const client = new Client({ name: "e2e", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  const call = async (name: string, args: NonNullable<Parameters<Client["callTool"]>[0]["arguments"]>) => {
    const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name, arguments: args }))

    expect(result.isError, result.content[0]!.text).toBeFalsy()

    // SAFETY: the tool answers JSON text; each use below decodes it with a schema before reading it.
    return JSON.parse(result.content[0]!.text) as unknown
  }

  const long = "Harbour walk at dawn, the mast lights still on and the gulls arguing over chips.\nSecond line that should never show up in the excerpt at all."
  const later = Date.now() + 3 * 60 * 60_000
  const plain = Schema.decodeUnknownSync(Brief)(await call("create_post", { body: long, schedule: { channelIds: [channel.id], dueAt: later }, view: "brief" }))
  const worded = Schema.decodeUnknownSync(Brief)(await call("create_post", { body: "Shared words", variants: [{ channelId: channel.id, body: "Words only this account sees" }], schedule: { channelIds: [channel.id], dueAt: later }, view: "brief" }))
  const empty = Schema.decodeUnknownSync(Brief)(await call("create_post", { body: "   ", view: "brief" }))
  const listed = await call("list_publications", { view: "brief", channelId: channel.id })
  const got = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ id: Schema.String, excerpt: Schema.String })))(listed)

  expect(plain.excerpt.length).toBeLessThanOrEqual(80)
  expect(plain.excerpt).toMatch(/…$/)
  expect(plain.excerpt).not.toContain("Second line")
  expect(plain.excerpt).not.toMatch(/[\s.,;:!?-]…$/)
  expect(long.replace(/\s+/g, " ").startsWith(plain.excerpt.slice(0, -1))).toBe(true)
  expect(plain.publications[0]!.excerpt).toBe(plain.excerpt)
  expect(worded.excerpt).toBe("Shared words")
  expect(worded.publications[0]!.excerpt).toBe("Words only this account sees")
  expect(empty.excerpt).toBe("")
  expect(got.map((p) => p.excerpt).sort()).toEqual([plain.excerpt, "Words only this account sees"].sort())

  const rest = Schema.decodeUnknownSync(Brief)(await json(await request.get(`/v1/posts/${plain.id}?view=brief`), Schema.Unknown))

  expect(rest.excerpt).toBe(plain.excerpt)
  // The full view is the same as before: no excerpt field.
  expect(Object.keys(await json(await request.get(`/v1/posts/${plain.id}`), Schema.Struct({ ...Post.fields, excerpt: Schema.optional(Schema.String) })))).not.toContain("excerpt")

  mkdirSync(PROOF, { recursive: true })
  writeFileSync(`${PROOF}brief-excerpt.json`, JSON.stringify({ createPostBrief: plain, variantCopyBrief: worded, noTextBrief: empty, listPublicationsBrief: listed }, null, 2))
  await client.close()
})
