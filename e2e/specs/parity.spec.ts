/**
 * One API, many clients (docs/one-api-many-clients.md, section 8): the same
 * flow through the shared client (REST) and the MCP tools gives the same
 * results, and every endpoint has an explicit decision about each surface.
 * The CLI runs as a real child process with its config from the environment.
 *
 * Failure modes guarded against:
 * - a surface sends a different request (another default, a missing field) and the result differs
 * - a surface masks an error (an MCP text versus a typed API error, or a 4xx answered as success)
 * - a surface skips auth: a revoked key still works on one of them
 * - the CLI reports a failure on stdout or exits 0, so a script cannot tell
 * - `postjr login` keeps a key the server refused, or leaves its config readable by others, even one that was before
 * - JPOST_URL sends the saved key to another instance
 * - `postjr posts update` drops the post's media, canvas, notes, attached notes, variants or chosen channels, which the API replaces with what it is sent
 * - a surface drops or reshapes the canvas, notes, attached note order, thread parts, or the chosen channels a post is created with
 * - `postjr posts update` drops the thread, which the API replaces with what it is sent
 * - a file goes up or comes down changed, or a failed download leaves a file behind
 * - schedule time parsing differs between surfaces (`at`)
 * - list filters differ between surfaces
 * - shortenLinks is dropped by a surface, a read differs in shortLinks or clicks, or a CLI edit turns the option off
 * - a retry with the same `id` duplicates a post on one surface only
 * - an endpoint is added to the contract with no decision about MCP, or a tool calls an endpoint it should not
 * - an MCP tool added for parity (delete_group, preview/update/check_feed, set_review_requirement, revoke_review_link, disconnect_channel, describe_media, generate_image, list_image_models, whoami) sends another request than the web app, or answers an empty delete as an error
 * - `postjr posts create/update --file` drops a field of the file (variants, plannedAt), mixes the file with flags silently, or sends the flags' text instead
 */
import { makeClient, toProblem } from "@postjr/client"
import { Api, type CanvasItem, Media, Post, PostBrief } from "@postjr/domain/api"
import { Client as McpClient, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Effect, Predicate, Schema } from "effect"
import { HttpApi } from "effect/http-api"
import { execFile } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { entries, feedUrl, rss, setFeed } from "../feed-fixtures.ts"
import { clientId, connectFake, createPost, CreatedKey, expect, FAKE, fakePosts, json, jsonLine, schedule, test, unique, untilState, type APIRequestContext } from "../support.ts"
import { SQUARE_JPG as JPG } from "../fixtures.ts"

type PostInput = {
  readonly id: string
  readonly body: string
  readonly canvas: Array<CanvasItem>
  readonly notes: Array<{ id: string; name: string; text: string }>
  readonly attachedNotes: Array<string>
  readonly thread: Array<{ body: string }>
  readonly channelIds: Array<string>
}

/** The same operations on each surface; failures come back as `{ error: tag }`. */
interface Surface {
  readonly uploadUrl: (url: string, alt: string) => Promise<any>
  readonly createPost: (input: PostInput) => Promise<any>
  readonly checkPost: (input: Omit<PostInput, "id">) => Promise<any>
  readonly schedule: (postId: string, channelIds: readonly [string, ...Array<string>], at: string) => Promise<any>
  readonly listPublications: (query: { state: string; channelId: string }) => Promise<any>
  readonly getPublication: (id: string) => Promise<any>
  readonly waitPublications: (ids: Array<string>, timeoutMs?: number) => Promise<any>
  readonly updatePost: (postId: string, body: string, expectedRevision: number) => Promise<any>
  readonly deleteFromNetworks: (postIds: Array<string>) => Promise<any>
  readonly deletePosts: (postIds: Array<string>) => Promise<any>
  readonly listChannels: () => Promise<any>
  readonly close: () => Promise<void>
}

const rest = async (baseURL: string, key: string): Promise<Surface> => {
  const client = await Effect.runPromise(makeClient({ baseUrl: baseURL, apiKey: key }))

  const run = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.matchEffect(effect, { onSuccess: (value) => Effect.succeed(value), onFailure: (e) => Effect.map(toProblem(e), (p) => ({ error: p.kind === "api" ? p.tag : p.kind })) }))

  return {
    uploadUrl: (url, alt) => run(client.media.fromUrl({ payload: { url, alt } })),
    createPost: (payload) => run(client.posts.create({ payload })),
    checkPost: (payload) => run(client.posts.check({ payload })),
    schedule: (id, channelIds, at) => run(client.posts.schedule({ params: { id }, payload: { channelIds, at } })),
    listPublications: (query) => run(client.publications.list({ query })),
    getPublication: (id) => run(client.publications.get({ params: { id }, query: {} })),
    waitPublications: (ids, timeoutMs) => {
      const [first, ...rest] = ids

      return first ? run(client.publications.wait({ payload: { ids: [first, ...rest], timeoutMs } })) : Promise.resolve({ error: "usage" })
    },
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

  const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })
  const Tagged = Schema.Struct({ _tag: Schema.optional(Schema.String) })

  const call = async (name: string, args: PostInput | Omit<PostInput, "id"> | Record<string, string | number | ReadonlyArray<string>>) => {
    // A refused key fails the HTTP request itself (the client throws an error with status 401); anything else must surface.
    const answer = await client.callTool({ name, arguments: args }).catch((cause: unknown) => {
      if (Predicate.hasProperty(cause, "status") && cause.status === 401) return null
      throw cause
    })

    if (answer === null) return { error: "Unauthorized" }
    const result = Schema.decodeUnknownSync(ToolResult)(answer)
    const value = JSON.parse(result.content[0]!.text)

    return result.isError ? { error: Schema.decodeUnknownSync(Tagged)(value)._tag ?? "unexpected" } : value
  }

  return {
    uploadUrl: (url, alt) => call("upload_media_from_url", { url, alt }),
    createPost: (input) => call("create_post", input),
    checkPost: (input) => call("check_post", input),
    schedule: (postId, channelIds, at) => call("schedule_post", { postId, channelIds, at }),
    listPublications: (query) => call("list_publications", query),
    getPublication: (id) => call("get_publication", { id }),
    waitPublications: (ids, timeoutMs) => call("wait_for_publications", { ids, timeoutMs: timeoutMs ?? 20_000 }),
    updatePost: (postId, body, expectedRevision) => call("update_post", { postId, body, expectedRevision }),
    deleteFromNetworks: (postIds) => call("delete_from_networks", { postIds }),
    deletePosts: (postIds) => call("delete_posts", { postIds }),
    listChannels: () => call("list_channels", {}),
    close: () => client.close(),
  }
}

const CLI = fileURLToPath(new URL("../../apps/cli/src/main.ts", import.meta.url))

/** Runs `postjr` as a script would; failures come back as `{ error: tag }` from the JSON on stderr, with a non-zero exit. */
const runCli = (args: ReadonlyArray<string>, env: Record<string, string>, input?: string) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = execFile("bun", [CLI, ...args], { env: { ...process.env, ...env } }, (error, stdout, stderr) =>
      resolve({ code: error ? (Predicate.isNumber(error.code) ? error.code : 1) : 0, stdout, stderr }),
    )

    child.stdin?.end(input ?? "")
  })

const cli = async (baseURL: string, key: string, configDir: string): Promise<Surface> => {
  mkdirSync(configDir, { recursive: true })
  const env = { JPOST_URL: baseURL, JPOST_API_KEY: key, JPOST_CONFIG: `${configDir}/absent.json` }

  const run = async (...args: Array<string>) => {
    const { code, stdout, stderr } = await runCli(args, env)

    if (code === 0) return JSON.parse(stdout)
    expect(code).toBe(1)
    expect(stdout).toBe("")
    const problem = jsonLine(Schema.Struct({ kind: Schema.String, tag: Schema.optional(Schema.String) }))(stderr)

    return { error: problem.kind === "api" ? problem.tag : problem.kind }
  }

  /** `posts create` takes text and media; the whole input, canvas included, goes through `create-many` as a JSON file, one post at a time. */
  const createOne = async (input: PostInput) => {
    const file = `${configDir}/post-${unique("input")}.json`
    writeFileSync(file, JSON.stringify([input]))
    const result = await run("posts", "create-many", file)

    if (result.error) return result
    const [first] = result.results

    return first.post ?? { error: first.error.code }
  }

  return {
    uploadUrl: (url, alt) => run("media", "upload-url", url, "--alt", alt),
    createPost: createOne,
    checkPost: async (input) => {
      const file = `${configDir}/check-${unique("input")}.json`
      writeFileSync(file, JSON.stringify(input))

      return run("posts", "check", file)
    },
    schedule: (postId, channelIds, at) => run("posts", "schedule", postId, ...channelIds.flatMap((c) => ["--channel", c]), "--at", at),
    listPublications: ({ state, channelId }) => run("publications", "list", "--state", state, "--channel", channelId),
    getPublication: (id) => run("publications", "get", id),
    waitPublications: (ids, timeoutMs) => run("publications", "wait", ...ids, ...(timeoutMs === undefined ? [] : ["--timeout", String(timeoutMs)])),
    updatePost: (postId, body, expectedRevision) => run("posts", "update", postId, body, "--expected-revision", String(expectedRevision)),
    deleteFromNetworks: (postIds) => run("publications", "delete-from-networks", ...postIds.flatMap((p) => ["--post", p])),
    deletePosts: (postIds) => run("posts", "delete", ...postIds),
    listChannels: () => run("channels", "list"),
    close: async () => {},
  }
}

/** Runs the flow on one surface and answers what it saw, without ids, times or names. */
const flow = async (request: APIRequestContext, surface: Surface, keyId: string, label: string) => {
  const handle = unique(`parity-${label}`)
  const channel = await connectFake(request, handle)
  const id = clientId()
  const seen: Array<unknown> = []
  const media = await surface.uploadUrl(`${FAKE()}/__url/jpeg`, "Parity image")
  const raw = await json(await request.post("/v1/media", { data: JPG, headers: { "content-type": "image/jpeg" } }), Media)
  expect(media).toEqual(raw)
  const canvas = [{ assetId: media.id, x: 12, y: 34, w: 200, h: 200, z: 0 }]
  const notes = [{ id: "parity-note", name: "parity.md", text: "A parity note." }]
  const thread = [{ body: "Parity follow-up" }]
  const input = { id, body: `Parity ${label}`, canvas, notes, attachedNotes: [notes[0]!.id], thread, channelIds: [channel.id] }
  const checked = await surface.checkPost({ body: "Parity check", canvas, notes, attachedNotes: input.attachedNotes, thread, channelIds: input.channelIds })
  seen.push({ checked: checked.channels.map((c: { channelId: string; text: string; problems: Array<string>; parts: Array<unknown>; notes: Array<string> }) => [c.channelId === channel.id, c.text, c.problems, c.parts.length, c.notes]) })
  const post = await surface.createPost(input)
  const replay = await surface.createPost(input)
  seen.push({
    created: post.revision, replayed: replay.id === post.id && replay.revision,
    canvas: post.canvas.map((c: CanvasItem) => "assetId" in c && c.assetId === media.id && [c.x, c.y, c.w, c.h, c.z]),
    notes: post.notes.map((note: { name: string; text: string }) => [note.name, note.text]),
    attachedNotes: post.attachedNotes.length,
    thread: post.thread.map((part: { body: string }) => part.body),
    channels: post.channelIds.map((c: string) => c === channel.id),
  })
  const scheduled = await surface.schedule(post.id, [channel.id], new Date(Date.now() + 1000).toISOString())
  const publicationId: string = scheduled.publications[0].id
  seen.push({ scheduled: scheduled.publications.map((p: { channelId: string }) => p.channelId === channel.id) })
  const waited = await surface.waitPublications([publicationId])
  seen.push({ waited: { done: waited.done, publications: waited.publications.map((p: { state: string; externalUrl: string | null; error: string | null }) => [p.state, Boolean(p.externalUrl), p.error]) } })
  seen.push({ postedNote: (await fakePosts(request, handle))[0]?.text?.split("\n\n").at(-1) })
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

test("the same flow through REST, MCP and the CLI gives the same results", async ({ request, baseURL }) => {
  const transcripts: Record<string, Array<unknown>> = {}
  const surfaces = [["rest", rest], ["mcp", mcp], ["cli", (url: string, key: string) => cli(url, key, test.info().outputDir)]] as const

  for (const [label, open] of surfaces) {
    const key = await json(await request.post("/v1/api-keys", { data: { name: unique(`parity ${label}`) } }), CreatedKey)
    const surface = await open(baseURL, key.key)

    try {
      transcripts[label] = await flow(request, surface, key.id, label)
    } finally {
      await surface.close().catch(() => {})
    }

    await test.info().attach(`parity-${label}.json`, { body: JSON.stringify(transcripts[label], null, 2), contentType: "application/json" })
  }

  expect(transcripts.mcp).toEqual(transcripts.rest)
  expect(transcripts.cli).toEqual(transcripts.rest)
  expect(transcripts.rest).toEqual([
    { checked: [[true, "Parity check\n\nA parity note.", [], 1, ["Test network does not send threads, so only part 1 is posted and the other part is left out."]]] },
    { created: 1, replayed: 1, canvas: [[12, 34, 200, 200, 0]], notes: [["parity.md", "A parity note."]], attachedNotes: 1, thread: ["Parity follow-up"], channels: [true] },
    { scheduled: [true] },
    { waited: { done: true, publications: [["published", true, null]] } },
    { postedNote: "A parity note." },
    { listed: [[true, "published"]] },
    { detail: { state: "published", attempts: ["published"], live: true } },
    { channels: true },
    { stale: { error: "Conflict" } },
    { fromNetworks: ["pending"] },
    { deleted: ["removed"] },
    { revoked: { error: "Unauthorized" } },
  ])
})

test("REST, MCP and CLI return the identical wait body for a finished publication", async ({ request, baseURL }) => {
  const handle = unique("wait-parity")
  const channel = await connectFake(request, handle)
  const created = await json(await request.post("/v1/api-keys", { data: { name: "wait parity" } }), CreatedKey)
  const post = await createPost(request, "Finished publication parity")
  const scheduled = await schedule(request, post.id, [channel.id])
  const publicationId = scheduled.publications[0]!.id
  const restSurface = await rest(baseURL!, created.key)
  const mcpSurface = await mcp(baseURL!, created.key)
  const cliSurface = await cli(baseURL!, created.key, test.info().outputDir)

  try {
    const restBody = await restSurface.waitPublications([publicationId])
    const mcpBody = await mcpSurface.waitPublications([publicationId])
    const cliBody = await cliSurface.waitPublications([publicationId])

    expect(restBody.done).toBe(true)
    expect(restBody.publications[0]?.state).toBe("published")
    expect(mcpBody).toEqual(restBody)
    expect(cliBody).toEqual(restBody)
  } finally {
    await mcpSurface.close()
  }
})

test("REST, MCP and CLI return the same brief bodies", async ({ baseURL, request }) => {
  const channel = await connectFake(request, unique("brief-parity"))
  const key = await json(await request.post("/v1/api-keys", { data: { name: "brief parity" } }), CreatedKey)
  const id = clientId()
  const body = `Brief parity ${id}`
  const restClient = await Effect.runPromise(makeClient({ baseUrl: baseURL, apiKey: key.key }))
  const mcpClient = new McpClient({ name: "brief-parity", version: "1" })
  await mcpClient.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  // MCP accepts arbitrary JSON argument objects; each call is validated by its declared tool schema.
  const mcpCall = async (name: string, args: Schema.JsonObject) => {
    const result = Schema.decodeUnknownSync(Schema.Struct({ content: Schema.Array(Schema.Struct({ text: Schema.String })) }))(await mcpClient.callTool({ name, arguments: args }))

    return JSON.parse(result.content[0]!.text)
  }

  const cliEnv = { JPOST_URL: baseURL, JPOST_API_KEY: key.key, JPOST_CONFIG: `${test.info().outputDir}/absent-brief.json` }

  const cliCall = async (...args: Array<string>) => {
    const { code, stdout, stderr } = await runCli(args, cliEnv)
    expect(code, stderr).toBe(0)

    return JSON.parse(stdout)
  }

  try {
    const restCreated = await Effect.runPromise(restClient.posts.create({ payload: { id, body, view: "brief" } }))
    const mcpCreated = await mcpCall("create_post", { id, body, view: "brief" })
    const cliCreated = await cliCall("posts", "create", body, "--id", id, "--brief")
    expect(mcpCreated).toEqual(restCreated)
    expect(cliCreated).toEqual(restCreated)
    expect(restCreated).not.toHaveProperty("body")

    const restPost = await Effect.runPromise(restClient.posts.get({ params: { id }, query: { view: "brief" } }))
    const mcpPost = await mcpCall("get_post", { id, view: "brief" })
    const cliPost = await cliCall("posts", "get", id, "--brief")
    expect(mcpPost).toEqual(restPost)
    expect(cliPost).toEqual(restPost)

    const restList = await Effect.runPromise(restClient.posts.list({ query: { limit: 10, view: "brief" } }))
    const mcpList = await mcpCall("list_posts", { limit: 10, view: "brief" })
    const cliList = await cliCall("posts", "list", "--limit", "10", "--brief")
    expect(mcpList).toEqual(restList)
    expect(cliList).toEqual(restList)

    const bulkId = clientId()
    const bulkInput = [{ id: bulkId, body: `Bulk brief ${bulkId}` }]
    const restBulk = await Effect.runPromise(restClient.posts.bulk({ payload: { posts: bulkInput, view: "brief" } }))
    const mcpBulk = await mcpCall("create_posts", { posts: bulkInput, view: "brief" })
    const bulkFile = `${test.info().outputDir}/brief-bulk.json`
    mkdirSync(test.info().outputDir, { recursive: true })
    writeFileSync(bulkFile, JSON.stringify(bulkInput))
    const cliBulk = await cliCall("posts", "create-many", bulkFile, "--brief")
    expect(mcpBulk).toEqual(restBulk)
    expect(cliBulk).toEqual(restBulk)

    const scheduleChannels: [string, ...Array<string>] = [channel.id]
    const scheduleInput = { channelIds: scheduleChannels, at: new Date(Date.now() + 3_600_000).toISOString(), view: "brief" as const }
    const scheduleIds = [clientId(), clientId(), clientId()]
    await Effect.runPromise(restClient.posts.create({ payload: { id: scheduleIds[0]!, body: "Scheduled brief parity" } }))
    await mcpCall("create_post", { id: scheduleIds[1]!, body: "Scheduled brief parity" })
    await cliCall("posts", "create", "Scheduled brief parity", "--id", scheduleIds[2]!)
    const restScheduled = await Effect.runPromise(restClient.posts.schedule({ params: { id: scheduleIds[0]! }, payload: scheduleInput }))
    const mcpScheduled = await mcpCall("schedule_post", { postId: scheduleIds[1]!, ...scheduleInput })
    const cliScheduled = await cliCall("posts", "schedule", scheduleIds[2]!, "--channel", channel.id, "--at", scheduleInput.at, "--brief")

    const normalizePublicationIds = (post: typeof PostBrief.Type) => ({
      ...post,
      id: "post",
      publications: post.publications.map((publication) => ({ ...publication, id: "publication", postId: "post" })),
    })

    const normalizeRestSchedule = normalizePublicationIds(Schema.decodeUnknownSync(PostBrief)(restScheduled))
    expect(normalizePublicationIds(Schema.decodeUnknownSync(PostBrief)(mcpScheduled))).toEqual(normalizeRestSchedule)
    expect(normalizePublicationIds(Schema.decodeUnknownSync(PostBrief)(cliScheduled))).toEqual(normalizeRestSchedule)
    const publicationId = cliScheduled.publications[0]!.id
    const restPubList = await Effect.runPromise(restClient.publications.list({ query: { state: "scheduled", view: "brief" } }))
    const mcpPubList = await mcpCall("list_publications", { state: "scheduled", view: "brief" })
    const cliPubList = await cliCall("publications", "list", "--state", "scheduled", "--brief")
    expect(mcpPubList).toEqual(restPubList)
    expect(cliPubList).toEqual(restPubList)

    const restPub = await Effect.runPromise(restClient.publications.get({ params: { id: publicationId }, query: { view: "brief" } }))
    const mcpPub = await mcpCall("get_publication", { id: publicationId, view: "brief" })
    const cliPub = await cliCall("publications", "get", publicationId, "--brief")
    expect(mcpPub).toEqual(restPub)
    expect(cliPub).toEqual(restPub)

    const restWait = await Effect.runPromise(restClient.publications.wait({ payload: { ids: [publicationId], timeoutMs: 1, view: "brief" } }))
    const mcpWait = await mcpCall("wait_for_publications", { ids: [publicationId], timeoutMs: 1, view: "brief" })
    const cliWait = await cliCall("publications", "wait", publicationId, "--timeout", "1", "--brief")
    expect(mcpWait).toEqual(restWait)
    expect(cliWait).toEqual(restWait)
    expect(restWait.publications[0]?.state).toBe("scheduled")
    expect(restPub).not.toHaveProperty("attempts")
  } finally {
    await mcpClient.close()
  }
})

/**
 * Each endpoint, and the surfaces that present it. A new endpoint fails this
 * test until someone decides; the MCP column must match what the tools call.
 */
const SURFACES = {
  "system.health": ["web", "cli"],
  "account.me": ["web", "mcp", "cli"],
  "account.listKeys": ["web"],
  "account.listConnectedAgents": ["web"],
  "account.createKey": ["web"],
  "account.revokeKey": ["web"],
  "support.send": ["web", "mcp", "cli"],
  // Read-only status for every surface. Starting or changing a plan moves money, which the app directories' rules keep out of MCP tools; the CLI and web do both. The portal is a page a browser opens.
  "billing.status": ["web", "mcp", "cli"],
  "billing.checkout": ["web", "cli"],
  "billing.changePlan": ["web", "cli"],
  "billing.endTrial": ["web", "cli"],
  "billing.portal": ["web"],
  "channels.list": ["web", "mcp", "cli"],
  "channels.connectFake": ["web"],
  "channels.connectBluesky": ["web", "cli"],
  "channels.startMastodon": ["web", "cli"],
  "channels.finishMastodon": [],
  "channels.startOAuth": ["web", "cli"],
  "channels.finishOAuth": [],
  "channels.pendingChoice": ["web"],
  "channels.choose": ["web"],
  "channels.discordChannels": ["web"],
  "channels.connectDiscord": ["web"],
  "channels.startTelegram": ["web"],
  "channels.reconnect": ["web", "cli"],
  "channels.check": ["web", "mcp", "cli"],
  "channels.tiktok": ["web", "mcp", "cli"],
  "channels.pinterestBoards": ["web", "mcp", "cli"],
  "channels.disconnect": ["web", "mcp", "cli"],
  "groups.list": ["web", "mcp", "cli"],
  "groups.create": ["web", "mcp", "cli"],
  "groups.update": ["web", "mcp", "cli"],
  "groups.delete": ["web", "mcp", "cli"],
  "feeds.list": ["web", "mcp", "cli"],
  "feeds.create": ["web", "mcp", "cli"],
  "feeds.preview": ["web", "mcp", "cli"],
  "feeds.update": ["web", "mcp", "cli"],
  "feeds.check": ["web", "mcp", "cli"],
  "feeds.remove": ["web", "mcp", "cli"],
  "webhooks.list": ["web", "mcp", "cli"],
  "webhooks.create": ["web", "mcp", "cli"],
  "webhooks.test": ["web", "mcp", "cli"],
  "webhooks.delete": ["web", "mcp", "cli"],
  "media.upload": ["web", "cli"],
  "media.fromUrl": ["mcp", "cli"],
  "media.fromUrls": ["mcp"],
  // An agent's own shell takes the file to the link; the web and the CLI send it with their own sign-in.
  "media.createUpload": ["mcp"],
  "media.get": ["web", "mcp", "cli"],
  "media.file": ["web", "cli"],
  "media.describe": ["web", "mcp", "cli"],
  "media.generate": ["web", "mcp", "cli"],
  "media.models": ["web", "mcp", "cli"],
  "posts.list": ["web", "mcp", "cli"],
  "posts.check": ["mcp", "cli"],
  "posts.create": ["web", "mcp", "cli"],
  "posts.bulk": ["mcp", "cli"],
  "posts.deleteMany": ["web", "mcp", "cli"],
  "posts.get": ["web", "mcp", "cli"],
  "posts.update": ["web", "mcp", "cli"],
  // The web and the CLI send whole posts (update); only an agent edits one field at a time.
  "posts.patch": ["mcp"],
  "posts.schedule": ["web", "mcp", "cli"],
  "posts.cancel": ["web", "mcp", "cli"],
  "posts.delete": ["web"],
  "publications.list": ["web", "mcp", "cli"],
  "publications.get": ["mcp", "cli"],
  "publications.wait": ["mcp", "cli"],
  "publications.resolve": ["web", "mcp", "cli"],
  "publications.delete": ["web", "mcp", "cli"],
  "publications.refreshMetrics": ["web", "mcp", "cli"],
  "publications.markDeleted": ["web", "mcp", "cli"],
  "publications.deleteMany": ["web", "mcp", "cli"],
  "reviews.createLink": ["web", "mcp", "cli"],
  "reviews.get": ["web", "mcp", "cli"],
  "reviews.settings": ["web", "mcp", "cli"],
  "reviews.revokeLink": ["web", "mcp", "cli"],
  "reviews.resolveComment": ["web", "mcp", "cli"],
  // The reviewer's page: open to anyone with a link, so no agent or terminal acts as a reviewer.
  "reviewPublic.page": ["web"],
  "reviewPublic.comment": ["web"],
  "reviewPublic.decide": ["web"],
  "analytics.get": ["web", "mcp", "cli"],
  "series.list": ["mcp", "cli"],
  "series.cancel": ["web", "mcp", "cli"],
} satisfies Record<string, ReadonlyArray<"web" | "mcp" | "cli">>

test("a post made with shortenLinks on any surface reads the same, short links and clicks included, on all three", async ({ request, baseURL }) => {
  const channel = await connectFake(request, unique("short-parity"))
  const key = await json(await request.post("/v1/api-keys", { data: { name: "short link parity" } }), CreatedKey)
  const restClient = await Effect.runPromise(makeClient({ baseUrl: baseURL, apiKey: key.key }))
  const mcpClient = new McpClient({ name: "short-link-parity", version: "1" })
  await mcpClient.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))
  const cliEnv = { JPOST_URL: baseURL, JPOST_API_KEY: key.key, JPOST_CONFIG: `${test.info().outputDir}/absent-short.json` }

  const mcpCall = async (name: string, args: Schema.JsonObject) => {
    const result = Schema.decodeUnknownSync(Schema.Struct({ content: Schema.Array(Schema.Struct({ text: Schema.String })) }))(await mcpClient.callTool({ name, arguments: args }))

    return JSON.parse(result.content[0]!.text)
  }

  const cliCall = async (...args: Array<string>) => {
    const { code, stdout, stderr } = await runCli(args, cliEnv)
    expect(code, stderr).toBe(0)

    return JSON.parse(stdout)
  }

  try {
    const url = "https://example.com/parity?surface=1"
    const body = `Short link parity ${url}`
    const [restId, mcpId, cliId] = [clientId(), clientId(), clientId()]
    const channelIds: [string, ...Array<string>] = [channel.id]

    const created = [
      await Effect.runPromise(restClient.posts.create({ payload: { id: restId, body, shortenLinks: true, schedule: { channelIds } } })),
      await mcpCall("create_post", { id: mcpId, body, shortenLinks: true, schedule: { channelIds } }),
      await cliCall("posts", "create", body, "--id", cliId, "--shorten-links", "--channel", channel.id),
    ]

    for (const post of created) await untilState(request, post.publications[0].id, ["published"])
    const readPost = async (id: string) => Schema.decodeUnknownSync(Post)(await Effect.runPromise(restClient.posts.get({ params: { id }, query: {} })))

    for (const [index, id] of [restId, mcpId, cliId].entries()) {
      const read = await readPost(id)
      expect(read.shortenLinks).toBe(true)
      expect(read.shortLinks).toEqual([{ url, short: expect.stringMatching(/\/l\/[0-9A-Za-z]{7}$/), clicks: 0 }])
      expect((await request.get(new URL(read.shortLinks[0]!.short).pathname, { maxRedirects: 0 })).status(), `visit ${index}`).toBe(302)
      const reread = await readPost(id)
      expect(reread.shortLinks[0]!.clicks).toBe(1)
      expect(await mcpCall("get_post", { id })).toEqual(JSON.parse(JSON.stringify(reread)))
      expect(await cliCall("posts", "get", id)).toEqual(JSON.parse(JSON.stringify(reread)))
    }

    // A CLI edit keeps the option: update sends back what it does not change.
    const edit = await cliCall("posts", "update", cliId, `${body} edited`)
    expect(edit.shortenLinks).toBe(true)
    expect(edit.shortLinks).toHaveLength(1)
  } finally {
    await mcpClient.close()
  }
})

test("the tools and commands an agent was missing do what the web app does: groups, feeds, review, channels, alt text, whoami, and whole posts from a file", async ({ request, baseURL }) => {
  const dir = test.info().outputDir
  mkdirSync(dir, { recursive: true })
  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("parity more") } }), CreatedKey)
  const mcpClient = new McpClient({ name: "parity-more", version: "1" })
  await mcpClient.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))
  const cliEnv = { JPOST_URL: baseURL, JPOST_API_KEY: key.key, JPOST_CONFIG: `${dir}/absent-more.json` }

  // An empty answer (a delete) is null.
  const mcpCall = async (name: string, args: Schema.JsonObject) => {
    const result = Schema.decodeUnknownSync(Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) }))(await mcpClient.callTool({ name, arguments: args }))
    expect(result.isError ?? false, result.content[0]?.text).toBe(false)

    return result.content[0]?.text ? JSON.parse(result.content[0].text) : null
  }

  const cliCall = async (...args: Array<string>) => {
    const { code, stdout, stderr } = await runCli(args, cliEnv)
    expect(code, stderr).toBe(0)

    return JSON.parse(stdout)
  }

  const ids = async (path: string) => (await (await request.get(path)).json()).map((x: { id: string }) => x.id)

  try {
    expect(await mcpCall("whoami", {})).toEqual(await cliCall("whoami"))

    // A request to support from the tool and the command, each stored and mailed to the support inbox.
    const supportMarker = unique("support-parity")
    const asked = await mcpCall("contact_support", { kind: "question", message: `${supportMarker} from the tool` })
    const typed = await cliCall("support", `${supportMarker} from the command`, "--kind", "bug")
    expect(asked).toMatchObject({ id: expect.stringMatching(/^[0-9A-Z]{26}$/), receivedAt: expect.any(Number) })
    expect(typed).toMatchObject({ id: expect.stringMatching(/^[0-9A-Z]{26}$/), receivedAt: expect.any(Number) })

    const supportMail = async () =>
      (await json(await request.get(`${FAKE()}/__emails?to=support%40postjr.com`), Schema.Struct({ emails: Schema.Array(Schema.Struct({ subject: Schema.String, text: Schema.String })) }))).emails.filter((m) => m.text.includes(supportMarker))

    await expect.poll(async () => (await supportMail()).length).toBe(2)
    expect((await supportMail()).map((m) => m.subject).sort()).toEqual([`[PostJr bug] ${supportMarker} from the command`, `[PostJr question] ${supportMarker} from the tool`])
    expect((await runCli(["support", "x", "--kind", "rant"], cliEnv)).code).toBe(1)

    // Delete a group.
    const channel = await connectFake(request, unique("parity-more"))
    const group = await (await request.post("/v1/groups", { data: { name: unique("group"), channelIds: [channel.id] } })).json()
    expect(await ids("/v1/groups")).toContain(group.id)
    await mcpCall("delete_group", { id: group.id })
    expect(await ids("/v1/groups")).not.toContain(group.id)

    // Preview, pause, check and remove a feed.
    const feed = unique("parity-feed")
    await setFeed(request, feed, { body: rss("Parity feed", entries("parity", 2, 2)) })
    const preview = await mcpCall("preview_feed", { url: feedUrl(feed) })
    expect(preview).toEqual(await cliCall("feeds", "preview", feedUrl(feed)))
    expect(preview.title).toBe("Parity feed")
    const followed = await (await request.post("/v1/feeds", { data: { url: feedUrl(feed), firstFetch: "none" } })).json()
    expect((await mcpCall("update_feed", { id: followed.id, status: "paused" })).status).toBe("paused")
    expect((await mcpCall("update_feed", { id: followed.id, status: "active", name: "Renamed" })).name).toBe("Renamed")
    // Following read the feed a moment ago, and one read a minute is the rule: the tool answers the API's 409 as an error.
    const tooSoon = await mcpClient.callTool({ name: "check_feed", arguments: { id: followed.id } })
    expect(tooSoon).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Conflict") }] })
    await mcpCall("remove_feed", { id: followed.id })

    // The approval hold and a review link.
    const post = await createPost(request, unique("review parity"))
    const link = await mcpCall("create_review_link", { postId: post.id })
    expect((await mcpCall("set_review_requirement", { postId: post.id, needsApproval: true })).needsApproval).toBe(true)
    expect((await mcpCall("list_review", { postId: post.id })).needsApproval).toBe(true)
    expect((await mcpCall("set_review_requirement", { postId: post.id, needsApproval: false })).needsApproval).toBe(false)
    await mcpCall("revoke_review_link", { id: link.id })
    expect((await request.get(new URL(link.url).pathname.replace("/review/", "/v1/review/"))).status()).toBe(404)

    // Alt text for an uploaded image, from the CLI and the tool.
    const media: Media = await cliCall("media", "upload", fileURLToPath(new URL("../fixtures/square.jpg", import.meta.url)))
    const alt = await mcpCall("describe_media", { id: media.id })
    expect(alt.alt.length).toBeGreaterThan(0)
    expect(await cliCall("media", "describe", media.id)).toEqual(alt)

    // An image made from a prompt, and the models that may make it, from the CLI and the tools.
    expect(await cliCall("media", "models")).toEqual(await mcpCall("list_image_models", {}))
    const prompt = "A paper boat on a pond"
    const viaCli = await cliCall("media", "generate", prompt, "--model", "flux-schnell")
    const viaTool = await mcpCall("generate_image", { prompt, model: "flux-schnell" })
    expect(viaCli).toMatchObject({ kind: "image", mime: "image/jpeg", generated: { model: "flux-schnell", prompt } })
    expect(viaTool).toMatchObject({ kind: "image", mime: "image/jpeg", generated: { model: "flux-schnell", prompt } })

    // A whole post from a file: variants and a planned time, which the flags cannot say; then replaced whole by update.
    const input = { body: "From a file", plannedAt: Date.now() + 86_400_000, channelIds: [channel.id], variants: [{ channelId: channel.id, body: "Its own words" }] }
    writeFileSync(`${dir}/post.json`, JSON.stringify(input))
    const made = await cliCall("posts", "create", "--file", `${dir}/post.json`)
    expect(made).toMatchObject({ body: "From a file", plannedAt: input.plannedAt, channelIds: [channel.id], variants: [{ channelId: channel.id, body: "Its own words" }] })
    writeFileSync(`${dir}/post-2.json`, JSON.stringify({ ...input, body: "Replaced from a file", variants: [], expectedRevision: made.revision }))
    expect(await cliCall("posts", "update", made.id, "--file", `${dir}/post-2.json`)).toMatchObject({ body: "Replaced from a file", variants: [], channelIds: [channel.id] })
    const mixed = await runCli(["posts", "create", "Text too", "--file", `${dir}/post.json`], cliEnv)
    expect(mixed.code).toBe(1)
    expect(JSON.parse(mixed.stderr)).toMatchObject({ kind: "usage" })

    // Disconnect.
    await mcpCall("disconnect_channel", { channelId: channel.id })
    expect(await ids("/v1/channels")).not.toContain(channel.id)
  } finally {
    await mcpClient.close()
    await request.delete(`/v1/api-keys/${key.id}`)
  }
})

test("every endpoint has a decision about each surface, and the MCP tools call exactly the endpoints marked for MCP", async ({ request, baseURL }) => {
  const endpoints: Array<string> = []
  HttpApi.reflect(Api, { onGroup: () => {}, onEndpoint: ({ group, endpoint }) => void endpoints.push(`${group.identifier}.${endpoint.identifier}`) })
  const byName = (a: string, b: string) => a.localeCompare(b)
  expect(endpoints.sort(byName)).toEqual(Object.keys(SURFACES).sort(byName))

  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("parity tools") } }), CreatedKey)
  const client = new McpClient({ name: "parity", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  try {
    const { tools } = await client.listTools()
    const called = tools.map((t) => Schema.decodeUnknownSync(Schema.Struct({ "postjr/endpoint": Schema.String }))(t._meta)["postjr/endpoint"])
    expect([...new Set(called)].sort(byName)).toEqual(Object.entries<ReadonlyArray<string>>(SURFACES).filter(([, s]) => s.includes("mcp")).map(([e]) => e).sort(byName))

    // Each tool's description is its endpoint's, from the contract.
    for (const t of tools) expect(t.description?.length ?? 0).toBeGreaterThan(20)
  } finally {
    await client.close()
    await request.delete(`/v1/api-keys/${key.id}`)
  }
})

test("postjr login keeps only a key the server accepts, in a file only its owner can read", async ({ request, baseURL }) => {
  const config = `${test.info().outputDir}/config.json`
  const env = { JPOST_CONFIG: config, JPOST_URL: "", JPOST_API_KEY: "" }
  const refused = await runCli(["login", "--url", baseURL], env, "jp_not-a-key\n")
  expect(refused.code).not.toBe(0)
  expect(JSON.parse(refused.stderr)).toMatchObject({ kind: "api", status: 401 })
  expect(existsSync(config)).toBe(false)

  // A file left from before, readable by others.
  mkdirSync(test.info().outputDir, { recursive: true })
  writeFileSync(config, "{}\n")
  chmodSync(config, 0o644)
  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("cli login") } }), CreatedKey)

  try {
    const login = await runCli(["login", "--url", baseURL], env, `${key.key}\n`)
    expect(login.code, login.stderr).toBe(0)
    expect(JSON.parse(login.stdout)).toMatchObject({ workspaceId: expect.any(String) })
    expect(JSON.parse(readFileSync(config, "utf8"))).toEqual({ url: baseURL, apiKey: key.key })

    // Windows has no POSIX mode bits (Node reports 0o666); there the file is guarded by the per-user %APPDATA% ACL.
    if (process.platform !== "win32") expect(statSync(config).mode & 0o777).toBe(0o600)
    // Later commands read the file alone.
    const whoami = await runCli(["whoami"], env)
    expect(whoami.code, whoami.stderr).toBe(0)
    expect(JSON.parse(whoami.stdout).workspaceId).toBe(JSON.parse(login.stdout).workspaceId)
    // Another instance in JPOST_URL gets no key from the file: a usage problem, where sending would have been a network one.
    const elsewhere = await runCli(["whoami"], { ...env, JPOST_URL: "http://127.0.0.1:9" })
    expect(elsewhere.code).toBe(1)
    expect(JSON.parse(elsewhere.stderr)).toMatchObject({ kind: "usage", message: expect.stringContaining("JPOST_API_KEY") })
  } finally {
    await request.delete(`/v1/api-keys/${key.id}`)
  }
})

test("the CLI moves files unchanged, and posts update keeps the media, canvas, notes, variants and chosen channels it does not change", async ({ request, baseURL }) => {
  const dir = test.info().outputDir
  mkdirSync(dir, { recursive: true })
  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("cli files") } }), CreatedKey)
  const env = { JPOST_URL: baseURL, JPOST_API_KEY: key.key, JPOST_CONFIG: `${dir}/absent.json` }

  const ok = async (...args: Array<string>) => {
    const { code, stdout, stderr } = await runCli(args, env)
    expect(code, stderr).toBe(0)

    return JSON.parse(stdout)
  }

  try {
    const fixture = fileURLToPath(new URL("../fixtures/square.jpg", import.meta.url))
    const media: Media = await ok("media", "upload", fixture)
    await ok("media", "download", media.id, `${dir}/copy.jpg`)
    expect(readFileSync(`${dir}/copy.jpg`).equals(readFileSync(fixture))).toBe(true)
    const missing = await runCli(["media", "download", "no-such-media", `${dir}/missing.jpg`], env)
    expect(missing.code).toBe(1)
    expect(JSON.parse(missing.stderr)).toMatchObject({ kind: "api", status: 404 })
    expect(existsSync(`${dir}/missing.jpg`)).toBe(false)

    const channel = await connectFake(request, unique("parity-update"))
    const post = await ok("posts", "create", "First text", "--media", media.id)
    const variants = [{ channelId: channel.id, body: "Its own text" }]
    const canvas = [{ assetId: media.id, x: 1, y: 2, w: 30, h: 30, z: 0 }]
    const notes = [{ id: "cli-note", name: "cli.md", text: "Kept by the CLI" }]
    const thread = [{ body: "Second part", media: [{ assetId: media.id, alt: "" }] }]
    const edited = await request.patch(`/v1/posts/${post.id}`, { data: { body: "First text", media: post.media, canvas, notes, attachedNotes: [notes[0]!.id], thread, channelIds: [channel.id], variants, expectedRevision: post.revision } })
    expect(edited.ok(), await edited.text()).toBe(true)
    expect(await ok("posts", "update", post.id, "Second text")).toMatchObject({ body: "Second text", media: [{ assetId: media.id }], canvas, notes, attachedNotes: [notes[0]!.id], thread: [{ body: "Second part", media: [{ assetId: media.id }] }], channelIds: [channel.id], variants })
    expect(await ok("posts", "create", "Threaded", "--thread", "Two", "--thread", "Three")).toMatchObject({ thread: [{ body: "Two" }, { body: "Three" }] })
  } finally {
    await request.delete(`/v1/api-keys/${key.id}`)
  }
})
