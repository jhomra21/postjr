/**
 * One API, many clients (docs/one-api-many-clients.md, section 8): the same
 * flow through the shared client (REST) and the MCP tools gives the same
 * results, and every endpoint has an explicit decision about each surface.
 * The CLI joins in step 7.
 *
 * Failure modes guarded against:
 * - a surface sends a different request (another default, a missing field) and the result differs
 * - a surface masks an error (an MCP text versus a typed API error, or a 4xx answered as success)
 * - a surface skips auth: a revoked key still works on one of them
 * - schedule time parsing differs between surfaces (`at`)
 * - list filters differ between surfaces
 * - a retry with the same `id` duplicates a post on one surface only
 * - an endpoint is added to the contract with no decision about MCP, or a tool calls an endpoint it should not
 */
import { makeClient, toProblem } from "@j-post/client"
import { Api } from "@j-post/domain/api"
import { Client as McpClient, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Effect } from "effect"
import { HttpApi } from "effect/http-api"
import { clientId, connectFake, expect, fakePosts, test, unique, untilState, type APIRequestContext } from "../support.ts"

/** The same operations on each surface; failures come back as `{ error: tag }`. */
interface Surface {
  readonly createPost: (input: { id: string; body: string }) => Promise<any>
  readonly schedule: (postId: string, channelIds: Array<string>, at: string) => Promise<any>
  readonly listPublications: (query: { state: string; channelId: string }) => Promise<any>
  readonly getPublication: (id: string) => Promise<any>
  readonly updatePost: (postId: string, body: string, expectedRevision: number) => Promise<any>
  readonly deleteFromNetworks: (postIds: Array<string>) => Promise<any>
  readonly deletePosts: (postIds: Array<string>) => Promise<any>
  readonly listChannels: () => Promise<any>
  readonly close: () => Promise<void>
}

const rest = async (baseURL: string, key: string): Promise<Surface> => {
  const client = await Effect.runPromise(makeClient({ baseUrl: baseURL, apiKey: key }))
  const run = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.matchEffect(effect, { onSuccess: (value) => Effect.succeed(value as any), onFailure: (e) => Effect.map(toProblem(e), (p) => ({ error: p.kind === "api" ? p.tag : p.kind })) }))
  return {
    createPost: (payload) => run(client.posts.create({ payload })),
    schedule: (id, channelIds, at) => run(client.posts.schedule({ params: { id }, payload: { channelIds: channelIds as [string, ...Array<string>], at } })),
    listPublications: (query) => run(client.publications.list({ query })),
    getPublication: (id) => run(client.publications.get({ params: { id } })),
    updatePost: (id, body, expectedRevision) => run(client.posts.update({ params: { id }, payload: { body, expectedRevision } })),
    deleteFromNetworks: (postIds) => run(client.publications.deleteMany({ payload: { postIds } })),
    deletePosts: (postIds) => run(client.posts.deleteMany({ payload: { postIds } })),
    listChannels: () => run(client.channels.list()),
    close: async () => {},
  }
}

const mcp = async (baseURL: string, key: string): Promise<Surface> => {
  const client = new McpClient({ name: "parity", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key}` } } }))
  const call = async (name: string, args: Record<string, unknown>) => {
    // A refused key fails the HTTP request itself (the client throws an error with status 401); anything else must surface.
    const result = await client.callTool({ name, arguments: args }).catch((error: unknown) => {
      if ((error as { status?: number }).status === 401) return { isError: true, content: [{ text: JSON.stringify({ _tag: "Unauthorized" }) }] }
      throw error
    })
    const text = (result as { content: Array<{ text: string }> }).content[0]!.text
    const value = JSON.parse(text) as { _tag?: string }
    return (result as { isError?: boolean }).isError ? { error: value._tag ?? "unexpected" } : value
  }
  return {
    createPost: (input) => call("create_post", input),
    schedule: (postId, channelIds, at) => call("schedule_post", { postId, channelIds, at }),
    listPublications: (query) => call("list_publications", query),
    getPublication: (id) => call("get_publication", { id }),
    updatePost: (postId, body, expectedRevision) => call("update_post", { postId, body, expectedRevision }),
    deleteFromNetworks: (postIds) => call("delete_from_networks", { postIds }),
    deletePosts: (postIds) => call("delete_posts", { postIds }),
    listChannels: () => call("list_channels", {}),
    close: () => client.close(),
  }
}

/** Runs the flow on one surface and answers what it saw, without ids, times or names. */
const flow = async (request: APIRequestContext, surface: Surface, keyId: string, label: string) => {
  const handle = unique(`parity-${label}`)
  const channel = await connectFake(request, handle)
  const id = clientId()
  const seen: Array<unknown> = []
  const post = await surface.createPost({ id, body: `Parity ${label}` })
  const replay = await surface.createPost({ id, body: `Parity ${label}` })
  seen.push({ created: post.revision, replayed: replay.id === post.id && replay.revision })
  // A time already past publishes now, on every surface the same way.
  const scheduled = await surface.schedule(post.id, [channel.id], new Date(Date.now() - 60_000).toISOString())
  const publicationId = scheduled.publications[0].id as string
  seen.push({ scheduled: scheduled.publications.map((p: { channelId: string }) => p.channelId === channel.id) })
  await untilState(request, publicationId, ["published"])
  const listed = await surface.listPublications({ state: "published,failed", channelId: channel.id })
  seen.push({ listed: listed.map((p: { id: string; state: string }) => [p.id === publicationId, p.state]) })
  const detail = await surface.getPublication(publicationId)
  seen.push({ detail: { state: detail.state, attempts: detail.attempts.map((a: { outcome: string }) => a.outcome), live: Boolean(detail.externalUrl) } })
  seen.push({ channels: (await surface.listChannels()).some((c: { id: string }) => c.id === channel.id) })
  seen.push({ stale: await surface.updatePost(post.id, "Too late", 99) })
  const pending = await surface.deleteFromNetworks([post.id])
  seen.push({ fromNetworks: pending.results.map((r: { status: string }) => r.status) })
  await expect.poll(async () => (await fakePosts(request, handle)).length, { timeout: 20_000 }).toBe(0)
  await expect.poll(async () => (await surface.getPublication(publicationId)).deletion, { timeout: 20_000 }).toBe("deleted")
  seen.push({ deleted: (await surface.deletePosts([post.id])).results.map((r: { status: string }) => r.status) })
  expect((await request.delete(`/v1/api-keys/${keyId}`)).ok()).toBe(true)
  seen.push({ revoked: await surface.listChannels() })
  return seen
}

test("the same flow through REST and MCP gives the same results", async ({ request, baseURL }) => {
  const transcripts: Record<string, Array<unknown>> = {}
  for (const [label, open] of [["rest", rest], ["mcp", mcp]] as const) {
    const key = (await (await request.post("/v1/api-keys", { data: { name: unique(`parity ${label}`) } })).json()) as { id: string; key: string }
    const surface = await open(baseURL, key.key)
    try {
      transcripts[label] = await flow(request, surface, key.id, label)
    } finally {
      await surface.close().catch(() => {})
    }
    await test.info().attach(`parity-${label}.json`, { body: JSON.stringify(transcripts[label], null, 2), contentType: "application/json" })
  }
  expect(transcripts.mcp).toEqual(transcripts.rest)
  expect(transcripts.rest).toEqual([
    { created: 1, replayed: 1 },
    { scheduled: [true] },
    { listed: [[true, "published"]] },
    { detail: { state: "published", attempts: ["published"], live: true } },
    { channels: true },
    { stale: { error: "Conflict" } },
    { fromNetworks: ["pending"] },
    { deleted: ["deleted"] },
    { revoked: { error: "Unauthorized" } },
  ])
})

/**
 * Each endpoint, and the surfaces that present it. A new endpoint fails this
 * test until someone decides; the MCP column must match what the tools call.
 */
const SURFACES: Record<string, ReadonlyArray<"web" | "mcp" | "cli">> = {
  "system.health": ["web", "cli"],
  "account.me": ["web", "cli"],
  "account.listKeys": ["web"],
  "account.createKey": ["web"],
  "account.revokeKey": ["web"],
  "channels.list": ["web", "mcp", "cli"],
  "channels.connectFake": ["web"],
  "channels.connectBluesky": ["web", "cli"],
  "channels.startMastodon": ["web", "cli"],
  "channels.finishMastodon": [],
  "channels.startOAuth": ["web", "cli"],
  "channels.finishOAuth": [],
  "channels.reconnect": ["web", "cli"],
  "channels.check": ["web", "mcp", "cli"],
  "channels.tiktok": ["web", "mcp", "cli"],
  "channels.disconnect": ["web", "cli"],
  "media.upload": ["web", "cli"],
  "media.get": ["web", "mcp", "cli"],
  "media.file": ["web", "cli"],
  "media.describe": ["web"],
  "posts.list": ["web", "mcp", "cli"],
  "posts.create": ["web", "mcp", "cli"],
  "posts.bulk": ["mcp", "cli"],
  "posts.deleteMany": ["web", "mcp", "cli"],
  "posts.get": ["web", "mcp", "cli"],
  "posts.update": ["web", "mcp", "cli"],
  "posts.schedule": ["web", "mcp", "cli"],
  "posts.cancel": ["web", "mcp", "cli"],
  "posts.delete": ["web", "cli"],
  "publications.list": ["web", "mcp", "cli"],
  "publications.get": ["mcp", "cli"],
  "publications.resolve": ["web", "mcp", "cli"],
  "publications.delete": ["web", "mcp", "cli"],
  "publications.markDeleted": ["web", "mcp", "cli"],
  "publications.deleteMany": ["web", "mcp", "cli"],
}

test("every endpoint has a decision about each surface, and the MCP tools call exactly the endpoints marked for MCP", async ({ request, baseURL }) => {
  const endpoints: Array<string> = []
  HttpApi.reflect(Api, { onGroup: () => {}, onEndpoint: ({ group, endpoint }) => void endpoints.push(`${group.identifier}.${endpoint.identifier}`) })
  const byName = (a: string, b: string) => a.localeCompare(b)
  expect(endpoints.sort(byName)).toEqual(Object.keys(SURFACES).sort(byName))

  const key = (await (await request.post("/v1/api-keys", { data: { name: unique("parity tools") } })).json()) as { id: string; key: string }
  const client = new McpClient({ name: "parity", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))
  try {
    const { tools } = await client.listTools()
    const called = tools.map((t) => (t._meta as Record<string, string> | undefined)?.["j-post/endpoint"])
    expect(called.every((e) => typeof e === "string")).toBe(true)
    expect([...new Set(called as Array<string>)].sort(byName)).toEqual(Object.entries(SURFACES).filter(([, s]) => s.includes("mcp")).map(([e]) => e).sort(byName))
    // Each tool's description is its endpoint's, from the contract.
    for (const t of tools) expect(t.description?.length ?? 0).toBeGreaterThan(20)
  } finally {
    await client.close()
    await request.delete(`/v1/api-keys/${key.id}`)
  }
})
