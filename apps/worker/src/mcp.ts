import { CallerAuthorization, type Client, makeClient, toProblem } from "@j-post/client"
import { Api, type Conflict, type ConnectFailed, CreateGroupInput, CreatePostInput, DeleteFromNetworksInput, DeletePostsInput, type Forbidden, Invalid, MAX_BULK, MediaFromUrlInput, type NotFound, PostInput, ScheduleInput, type TooLarge, type Unauthorized, UpdateGroupInput, UpdatePostInput, WaitForPublicationsInput } from "@j-post/domain/api"
import { InMemoryTransport, type JSONRPCMessage, McpServer, type McpRequestContext } from "@modelcontextprotocol/server"
import { createMcpHandler } from "agents/mcp/server"
import { Context, Effect, Schema } from "effect"
import type { HttpClientError, HttpClientResponse } from "effect/http"
import { HttpApi, OpenApi } from "effect/http-api"
import { API_KEY_PREFIX, resolveCaller } from "./caller.ts"
import { env } from "./env.ts"
import { apiHandler } from "./http.ts"

/**
 * MCP over Streamable HTTP through Cloudflare's stateless handler. It serves
 * both the 2026-07-28 per-request protocol and 2025-era `initialize` clients,
 * with no Durable Object.
 *
 * Every tool is a presentation of one API endpoint (docs/one-api-many-clients.md):
 * it calls the endpoint through the shared client, in process, with the
 * caller's own API key, and answers the API's own body. No tool reaches a
 * service or the database; the tool's description comes from the contract.
 */

/**
 * Effect Schema as a Standard Schema with JSON Schema, which the MCP SDK
 * validates and lists. Each JSON Schema is converted once and kept. The SDK
 * converts every tool's schema on each tools/list, and the called tool's before
 * each modern-era tools/call, keeping it only on that request's server, which
 * the stateless handler builds per request. The SDK copies what it gets and
 * does not change it.
 */
const input = <S extends Schema.Codec<any, any, never, never>>(schema: S) => {
  const standard = Schema.toStandardJSONSchemaV1(Schema.toStandardSchemaV1(schema))["~standard"]
  const converted = new Map<string, ReturnType<typeof standard.jsonSchema.input>>()

  const once = (io: "input" | "output") => (options: Parameters<typeof standard.jsonSchema.input>[0]) => {
    const key = `${io} ${options.target}`
    let json = converted.get(key)

    if (!json) converted.set(key, (json = standard.jsonSchema[io](options)))

    return json
  }

  return { "~standard": { ...standard, jsonSchema: { input: once("input"), output: once("output") } } }
}

/** Each endpoint's description from the contract, read once at startup (no I/O). */
const descriptions = new Map<string, string>()

HttpApi.reflect(Api, {
  onGroup: () => {},
  onEndpoint: ({ group, endpoint, mergedAnnotations }) => {
    const description = Context.getOrUndefined(mergedAnnotations, OpenApi.Description)

    if (description) descriptions.set(`${group.identifier}.${endpoint.identifier}`, description)
  },
})

/**
 * The client, built at startup with each tool's call and input decoder (in
 * `tool` below), so the first tools/call does not build them; none of it does
 * I/O. It has no key of its own; each call carries the caller's
 * (CallerAuthorization), and its fetch is the API handler.
 */
const client = Effect.runSync(makeClient({ baseUrl: env.APP_URL, fetch: (input, init) => apiHandler.handler(new Request(input, init)) }))

/** What a call can fail with: the contract's errors (typed, though response-only mode answers them as responses), a request that got no answer, or arguments the contract refuses. */
type CallError = HttpClientError.HttpClientError | Schema.SchemaError | Unauthorized | Forbidden | NotFound | Conflict | Invalid | TooLarge | ConnectFailed

type Call = Effect.Effect<HttpClientResponse.HttpClientResponse, CallError>

type Group = keyof Client

/** The derived endpoints of a group. Media's hand-written download takes one argument like them, so it is left out by name; upload and describe take two. */
type Endpoint<G extends Group> = Exclude<{ [K in keyof Client[G]]: Client[G][K] extends (request: any) => any ? K : never }[keyof Client[G]], "download">

type RequestOf<G extends Group, K extends Endpoint<G>> = Client[G][K] extends (request: infer R) => any ? Omit<NonNullable<R>, "responseMode"> : never

interface Tool {
  readonly name: string
  /** `group.endpoint` in the contract; listed as `_meta["j-post/endpoint"]` so a client can see what each tool calls. */
  readonly endpoint: string
  readonly input?: ReturnType<typeof input>
  /** Where this tool differs from the endpoint it calls, or names the tools an agent uses where the contract names endpoints. */
  readonly note?: string
  /** The call, derived from the label, so the label and the call cannot disagree; or a refusal before any call. */
  readonly run: (args: any) => Call | { readonly refused: string }
}

const tool = <S extends Schema.Codec<any, any, never, never>, G extends Group, K extends Endpoint<G>>(o: {
  readonly name: string
  readonly group: G
  readonly endpoint: K
  readonly schema?: S
  readonly request: (args: S["Type"]) => RequestOf<G, K>
  readonly note?: string
  /** A problem with the arguments the contract cannot express, answered as Invalid without calling. */
  readonly refuse?: (args: S["Type"]) => string | undefined
}): Tool => {
  // SAFETY: Endpoint<G> names only the group's one-argument calls, and RequestOf<G, K> is that call's request without the response mode set here.
  const call = client[o.group][o.endpoint] as (request: RequestOf<G, K> & { readonly responseMode: "response-only" }) => Call
  const schema = o.schema && input(o.schema)
  // The SDK checks arguments with this decoder, which Effect builds on first use: build it now. The result is discarded.
  void schema?.["~standard"].validate({})

  return {
    name: o.name,
    endpoint: `${o.group}.${String(o.endpoint)}`,
    input: schema,
    note: o.note,
    run: (args) => {
      const refused = o.refuse?.(args)

      return refused ? { refused } : call({ ...o.request(args), responseMode: "response-only" })
    },
  }
}

const Id = Schema.Struct({ id: Schema.String })
const ChannelId = Schema.Struct({ channelId: Schema.String })
const PostId = Schema.Struct({ postId: Schema.String })
const byId = (a: { readonly id: string }) => ({ params: { id: a.id } })

/** The tools: names and argument names are what agents already use. */
const TOOLS: ReadonlyArray<Tool> = [
  tool({ name: "list_channels", group: "channels", endpoint: "list", request: () => ({}) }),
  tool({ name: "check_channel", group: "channels", endpoint: "check", schema: ChannelId, request: (a) => ({ params: { id: a.channelId } }) }),
  tool({ name: "get_tiktok_options", group: "channels", endpoint: "tiktok", schema: ChannelId, request: (a) => ({ params: { id: a.channelId } }) }),
  tool({ name: "list_groups", group: "groups", endpoint: "list", request: () => ({}) }),
  tool({ name: "create_group", group: "groups", endpoint: "create", schema: CreateGroupInput, request: (a) => ({ payload: a }) }),
  tool({
    name: "update_group", group: "groups", endpoint: "update", schema: Schema.Struct({ id: Schema.String, ...UpdateGroupInput.fields }),
    request: ({ id, ...payload }) => ({ params: { id }, payload }),
  }),
  tool({ name: "get_media", group: "media", endpoint: "get", schema: Id, request: byId }),
  tool({ name: "upload_media_from_url", group: "media", endpoint: "fromUrl", schema: MediaFromUrlInput, request: (a) => ({ payload: a }) }),
  tool({
    name: "list_posts", group: "posts", endpoint: "list", schema: Schema.Struct({ limit: Schema.optional(Schema.Finite), offset: Schema.optional(Schema.Finite) }),
    request: (a) => ({ query: a }),
  }),
  tool({ name: "get_post", group: "posts", endpoint: "get", schema: Id, request: byId }),
  tool({
    name: "create_post", group: "posts", endpoint: "create", schema: CreatePostInput, request: (a) => ({ payload: a }),
    note: "For a TikTok channel, read its options with get_tiktok_options first.",
  }),
  tool({ name: "check_post", group: "posts", endpoint: "check", schema: PostInput, request: (a) => ({ payload: a }) }),
  tool({
    name: "create_posts", group: "posts", endpoint: "bulk", schema: Schema.Struct({ posts: Schema.Array(CreatePostInput) }), request: (a) => ({ payload: a }),
    note: `At most ${MAX_BULK} posts per call; call again for more.`,
  }),
  tool({
    name: "update_post", group: "posts", endpoint: "update", schema: Schema.Struct({ postId: Schema.String, ...UpdatePostInput.fields }),
    request: ({ postId, ...payload }) => ({ params: { id: postId }, payload }),
  }),
  tool({
    name: "schedule_post", group: "posts", endpoint: "schedule", schema: Schema.Struct({ postId: Schema.String, ...ScheduleInput.fields }),
    request: ({ postId, ...payload }) => ({ params: { id: postId }, payload }),
  }),
  tool({ name: "cancel_post", group: "posts", endpoint: "cancel", schema: PostId, request: (a) => ({ params: { id: a.postId } }) }),
  tool({ name: "delete_posts", group: "posts", endpoint: "deleteMany", schema: DeletePostsInput, request: (a) => ({ payload: a }) }),
  tool({
    name: "list_publications", group: "publications", endpoint: "list",
    schema: Schema.Struct({
      state: Schema.optional(Schema.String),
      channelId: Schema.optional(Schema.String),
      from: Schema.optional(Schema.Finite),
      to: Schema.optional(Schema.Finite),
      limit: Schema.optional(Schema.Finite),
      offset: Schema.optional(Schema.Finite),
    }),
    request: (a) => ({ query: { limit: 20, ...a } }),
    note: "This tool answers 20 by default.",
  }),
  tool({ name: "get_publication", group: "publications", endpoint: "get", schema: Id, request: byId }),
  tool({ name: "wait_for_publications", group: "publications", endpoint: "wait", schema: WaitForPublicationsInput, request: (a) => ({ payload: a }) }),
  tool({
    name: "resolve_publication", group: "publications", endpoint: "resolve",
    schema: Schema.Struct({ id: Schema.String, url: Schema.optional(Schema.String), retry: Schema.optional(Schema.Literal(true)), cancel: Schema.optional(Schema.Literal(true)) }),
    refuse: (a) => ([a.url !== undefined, a.retry === true, a.cancel === true].filter(Boolean).length === 1 ? undefined : "Send exactly one of url, retry or cancel."),
    request: ({ id, url, retry, cancel }) => ({ params: { id }, payload: url !== undefined ? { url } : retry ? { retry } : { cancel: cancel! } }),
  }),
  tool({ name: "delete_publication", group: "publications", endpoint: "delete", schema: Id, request: byId, note: "For TikTok, use mark_publication_deleted." }),
  tool({ name: "mark_publication_deleted", group: "publications", endpoint: "markDeleted", schema: Id, request: byId }),
  tool({
    name: "delete_from_networks", group: "publications", endpoint: "deleteMany", schema: DeleteFromNetworksInput, request: (a) => ({ payload: a }),
    note: "Follow each with get_publication.",
  }),
]

/** Runs one tool call as the caller and answers the API's body; a status of 400 or more is an error result. */
const answer = (authorization: string, call: Call | { readonly refused: string }) =>
  "refused" in call
    ? Promise.resolve({ content: [{ type: "text" as const, text: JSON.stringify(new Invalid({ message: call.refused })) }], isError: true })
    : Effect.runPromise(
    call.pipe(
      Effect.flatMap((response) => Effect.map(response.text, (text) => ({ content: [{ type: "text" as const, text }], isError: response.status >= 400 }))),
      // Arguments the contract refuses before sending, or no answer from the handler.
      Effect.catch((error) => Effect.map(toProblem(error), (problem) => ({ content: [{ type: "text" as const, text: JSON.stringify({ error: problem.message, ...problem }) }], isError: true }))),
      Effect.provideService(CallerAuthorization, authorization),
    ),
  )

/** One server per request (the stateless handler): its tools carry that request's own API key. */
const createServer = ({ authInfo }: McpRequestContext) => {
  const authorization = `Bearer ${authInfo?.token ?? ""}`

  const server = new McpServer(
    { name: "j-post", version: "0.1.0" },
    { instructions: "Draft posts, schedule them to connected channels, and check whether they published." },
  )

  for (const t of TOOLS) {
    const description = [descriptions.get(t.endpoint), t.note].filter(Boolean).join(" ")
    // The SDK reads every key it is given, so a tool without arguments gets no inputSchema key at all.
    const config = { description, _meta: { "j-post/endpoint": t.endpoint }, ...(t.input && { inputSchema: t.input }) }
    server.registerTool(t.name, config, (args) => answer(authorization, t.run(args ?? {})))
  }

  return server
}

/**
 * Startup: code that runs only inside a request is compiled on its first run,
 * which made the first tools/call of an isolate cost about 26 ms more than a
 * warm one locally (docs/one-api-many-clients.md, section 10). Startup has its
 * own budget, so the parts that need no I/O run here instead:
 * - the hot calls through a second client whose fetch answers 204 itself, for
 *   the client's request path and each call's encoders;
 * - the SDK over an in-memory transport: an initialize, a tools/list (which
 *   also converts every tool's JSON Schema, kept by `input`) and a
 *   resolve_publication that `refuse` answers before the client.
 * Neither can send anything: workerd refuses I/O, and reading a request body,
 * during startup. An error is logged and the Worker starts anyway. A step that
 * never finishes fails startup (`bun run e2e` catches it), so no step here may
 * reach the client or wait on the network.
 */
const warmUp = async () => {
  const schedule = { channelIds: ["startup"], at: "2026-01-01T00:00:00Z" } as const
  await Effect.runPromise(
    Effect.flatMap(makeClient({ baseUrl: env.APP_URL, fetch: async () => new Response(null, { status: 204 }) }), (warm) =>
      Effect.all([
        warm.posts.create({ payload: { body: "", schedule }, responseMode: "response-only" }),
        warm.posts.schedule({ params: { id: "startup" }, payload: schedule, responseMode: "response-only" }),
        warm.posts.update({ params: { id: "startup" }, payload: { body: "", expectedRevision: 1 }, responseMode: "response-only" }),
        warm.posts.list({ query: { limit: 20 }, responseMode: "response-only" }),
        warm.publications.list({ query: { limit: 20, state: "published" }, responseMode: "response-only" }),
        warm.publications.get({ params: { id: "startup" }, responseMode: "response-only" }),
      ]),
    ),
  )
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  const waiting = new Map<unknown, () => void>()
  ours.onmessage = (message: JSONRPCMessage) => void ("id" in message && waiting.get(message.id)?.())
  const server = createServer({ era: "legacy" })
  await server.connect(theirs)

  const ask = (id: number, method: string, params: Readonly<Record<string, string | Readonly<Record<string, string>>>>) =>
    new Promise<void>((resolve) => {
      waiting.set(id, resolve)
      void ours.send({ jsonrpc: "2.0", id, method, params })
    })

  await ask(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "j-post startup", version: "0" } })
  await ours.send({ jsonrpc: "2.0", method: "notifications/initialized" })
  await ask(2, "tools/list", {})
  await ask(3, "tools/call", { name: "resolve_publication", arguments: { id: "startup" } })
  await server.close()
}

await warmUp().catch((cause: unknown) => console.error("MCP warm-up failed; the first tools/call will be slower.", cause))

const host = new URL(env.APP_URL).hostname

/** Module scope: one handler per isolate. Same-origin only; MCP clients send no Origin. */
const handler = createMcpHandler(createServer, { allowedHostnames: [host], allowedOriginHostnames: [host], corsOptions: false })

/**
 * API keys only: a session cookie on /mcp would let any page the owner visits
 * act as them. The key is checked here, then forwarded alone to the API, which
 * checks it again; cookies never reach the tools.
 */
export const handleMcp = async (request: Request): Promise<Response> => {
  const authorization = request.headers.get("authorization")
  const bearer = authorization?.startsWith(`Bearer ${API_KEY_PREFIX}`)
  const caller = bearer ? await Effect.runPromise(resolveCaller(new Headers({ authorization: authorization! }))) : null

  if (!caller) return new Response("Send an API key as a bearer token.", { status: 401, headers: { "www-authenticate": 'Bearer realm="j-post"' } })

  return handler.fetch(request, { authInfo: { token: authorization!.slice("Bearer ".length), clientId: caller.userId, scopes: [] } })
}
