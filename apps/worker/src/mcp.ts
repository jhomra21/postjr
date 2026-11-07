import { CallerAuthorization, type Client, makeClient, toProblem } from "@j-post/client"
import { Api, type Conflict, type ConnectFailed, CreatePostInput, DeleteFromNetworksInput, DeletePostsInput, type Forbidden, type Invalid, MAX_BULK, type NotFound, ScheduleInput, type TooLarge, type Unauthorized, UpdatePostInput } from "@j-post/domain/api"
import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server"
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

/** Effect Schema as a Standard Schema with JSON Schema, which the MCP SDK validates and lists. */
const input = <S extends Schema.Codec<any, any, never, never>>(schema: S) =>
  Schema.toStandardJSONSchemaV1(Schema.toStandardSchemaV1(schema))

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
 * The client, built on the first tool call: building it does no I/O, but it
 * need not cost every isolate at startup. It has no key of its own; each call
 * carries the caller's (CallerAuthorization), and its fetch is the API handler.
 */
let client: Client | undefined
const getClient = () =>
  (client ??= Effect.runSync(makeClient({ baseUrl: env.APP_URL, fetch: (input, init) => apiHandler.handler(new Request(input, init)) })))

/** What a call can fail with: the contract's errors (typed, though response-only mode answers them as responses), a request that got no answer, or arguments the contract refuses. */
type CallError = HttpClientError.HttpClientError | Schema.SchemaError | Unauthorized | Forbidden | NotFound | Conflict | Invalid | TooLarge | ConnectFailed
type Call = Effect.Effect<HttpClientResponse.HttpClientResponse, CallError>

interface Tool {
  readonly name: string
  /** `group.endpoint` in the contract; listed as `_meta["j-post/endpoint"]` so a client can see what each tool calls. */
  readonly endpoint: string
  readonly input?: ReturnType<typeof input>
  /** Where this tool differs from the endpoint it calls. */
  readonly note?: string
  readonly call: (client: Client, args: any) => Call
}

const tool = <S extends Schema.Codec<any, any, never, never>>(
  name: string,
  endpoint: string,
  schema: S | null,
  call: (client: Client, args: S["Type"]) => Call,
  note?: string,
): Tool => ({ name, endpoint, call, ...(schema ? { input: input(schema) } : {}), ...(note ? { note } : {}) })

const Id = Schema.Struct({ id: Schema.String })
const raw = { responseMode: "response-only" } as const

/** The tools: names and argument names are what agents already use. */
const TOOLS: ReadonlyArray<Tool> = [
  tool("list_channels", "channels.list", null, (c) => c.channels.list(raw)),
  tool("check_channel", "channels.check", Schema.Struct({ channelId: Schema.String }), (c, a) => c.channels.check({ params: { id: a.channelId }, ...raw })),
  tool("get_tiktok_options", "channels.tiktok", Schema.Struct({ channelId: Schema.String }), (c, a) => c.channels.tiktok({ params: { id: a.channelId }, ...raw })),
  tool("get_media", "media.get", Id, (c, a) => c.media.get({ params: { id: a.id }, ...raw })),
  tool(
    "list_posts", "posts.list", Schema.Struct({ limit: Schema.optional(Schema.Finite), offset: Schema.optional(Schema.Finite) }),
    (c, a) => c.posts.list({ query: a, ...raw }),
  ),
  tool("get_post", "posts.get", Id, (c, a) => c.posts.get({ params: { id: a.id }, ...raw })),
  tool("create_post", "posts.create", CreatePostInput, (c, a) => c.posts.create({ payload: a, ...raw })),
  tool(
    "create_posts", "posts.bulk", Schema.Struct({ posts: Schema.Array(CreatePostInput) }), (c, a) => c.posts.bulk({ payload: a, ...raw }),
    `At most ${MAX_BULK} posts per call; call again for more.`,
  ),
  tool(
    "update_post", "posts.update", Schema.Struct({ postId: Schema.String, ...UpdatePostInput.fields }),
    (c, { postId, ...payload }) => c.posts.update({ params: { id: postId }, payload, ...raw }),
  ),
  tool(
    "schedule_post", "posts.schedule", Schema.Struct({ postId: Schema.String, ...ScheduleInput.fields }),
    (c, { postId, ...payload }) => c.posts.schedule({ params: { id: postId }, payload, ...raw }),
  ),
  tool("cancel_post", "posts.cancel", Schema.Struct({ postId: Schema.String }), (c, a) => c.posts.cancel({ params: { id: a.postId }, ...raw })),
  tool("delete_posts", "posts.deleteMany", DeletePostsInput, (c, a) => c.posts.deleteMany({ payload: a, ...raw })),
  tool(
    "list_publications", "publications.list",
    Schema.Struct({
      state: Schema.optional(Schema.String),
      channelId: Schema.optional(Schema.String),
      from: Schema.optional(Schema.Finite),
      to: Schema.optional(Schema.Finite),
      limit: Schema.optional(Schema.Finite),
      offset: Schema.optional(Schema.Finite),
    }),
    (c, a) => c.publications.list({ query: { limit: 20, ...a }, ...raw }),
    "This tool answers 20 by default.",
  ),
  tool("get_publication", "publications.get", Id, (c, a) => c.publications.get({ params: { id: a.id }, ...raw })),
  tool(
    "resolve_publication", "publications.resolve",
    Schema.Struct({ id: Schema.String, url: Schema.optional(Schema.String), retry: Schema.optional(Schema.Literal(true)), cancel: Schema.optional(Schema.Literal(true)) }),
    (c, { id, url, retry, cancel }) =>
      c.publications.resolve({ params: { id }, payload: url !== undefined ? { url } : retry ? { retry } : cancel ? { cancel } : (undefined as never), ...raw }),
    "Send exactly one of `url`, `retry` or `cancel`.",
  ),
  tool("delete_publication", "publications.delete", Id, (c, a) => c.publications.delete({ params: { id: a.id }, ...raw })),
  tool("mark_publication_deleted", "publications.markDeleted", Id, (c, a) => c.publications.markDeleted({ params: { id: a.id }, ...raw })),
  tool("delete_from_networks", "publications.deleteMany", DeleteFromNetworksInput, (c, a) => c.publications.deleteMany({ payload: a, ...raw })),
]

/** Runs one tool call as the caller and answers the API's body; a status of 400 or more is an error result. */
const answer = (authorization: string, call: Call) =>
  Effect.runPromise(
    call.pipe(
      Effect.flatMap((response) =>
        Effect.map(response.text, (text) => ({ content: [{ type: "text" as const, text }], ...(response.status >= 400 ? { isError: true } : {}) })),
      ),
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
    server.registerTool(
      t.name,
      { description, ...(t.input ? { inputSchema: t.input } : {}), _meta: { "j-post/endpoint": t.endpoint } },
      (args: unknown) => answer(authorization, t.call(getClient(), args ?? {})),
    )
  }
  return server
}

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
  return handler.fetch(request, { authInfo: { token: authorization!.slice("Bearer ".length), clientId: caller.userId, scopes: [], extra: { caller } } })
}
