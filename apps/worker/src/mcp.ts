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

type Group = keyof Client
/** The derived endpoints of a group (media's hand-written upload and download are not). */
type Endpoint<G extends Group> = Exclude<{ [K in keyof Client[G]]: Client[G][K] extends (request: any) => any ? K : never }[keyof Client[G]], "upload" | "download">
type RequestOf<G extends Group, K extends Endpoint<G>> = Client[G][K] extends (request: infer R) => any ? Omit<NonNullable<R>, "responseMode"> : never

interface Tool {
  readonly name: string
  /** `group.endpoint` in the contract; listed as `_meta["j-post/endpoint"]` so a client can see what each tool calls. */
  readonly endpoint: string
  readonly input?: ReturnType<typeof input>
  /** Where this tool differs from the endpoint it calls, or names the tools an agent uses where the contract names endpoints. */
  readonly note?: string
  /** The call, derived from the label, so the label and the call cannot disagree; or a refusal before any call. */
  readonly run: (client: Client, args: any) => Call | { readonly refused: string }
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
}): Tool => ({
  name: o.name,
  endpoint: `${o.group}.${String(o.endpoint)}`,
  ...(o.schema ? { input: input(o.schema) } : {}),
  ...(o.note ? { note: o.note } : {}),
  run: (client, args) => {
    const refused = o.refuse?.(args)
    if (refused) return { refused }
    const call = (client[o.group] as unknown as Record<PropertyKey, (request: unknown) => Call>)[o.endpoint as PropertyKey]!
    return call({ ...o.request(args), responseMode: "response-only" })
  },
})

const Id = Schema.Struct({ id: Schema.String })
const ChannelId = Schema.Struct({ channelId: Schema.String })
const PostId = Schema.Struct({ postId: Schema.String })
const byId = (a: { readonly id: string }) => ({ params: { id: a.id } })

/** The tools: names and argument names are what agents already use. */
const TOOLS: ReadonlyArray<Tool> = [
  tool({ name: "list_channels", group: "channels", endpoint: "list", request: () => ({}) }),
  tool({ name: "check_channel", group: "channels", endpoint: "check", schema: ChannelId, request: (a) => ({ params: { id: a.channelId } }) }),
  tool({ name: "get_tiktok_options", group: "channels", endpoint: "tiktok", schema: ChannelId, request: (a) => ({ params: { id: a.channelId } }) }),
  tool({ name: "get_media", group: "media", endpoint: "get", schema: Id, request: byId }),
  tool({
    name: "list_posts", group: "posts", endpoint: "list", schema: Schema.Struct({ limit: Schema.optional(Schema.Finite), offset: Schema.optional(Schema.Finite) }),
    request: (a) => ({ query: a }),
  }),
  tool({ name: "get_post", group: "posts", endpoint: "get", schema: Id, request: byId }),
  tool({
    name: "create_post", group: "posts", endpoint: "create", schema: CreatePostInput, request: (a) => ({ payload: a }),
    note: "For a TikTok channel, read its options with get_tiktok_options first. Media is uploaded outside MCP for now.",
  }),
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
    ? Promise.resolve({ content: [{ type: "text" as const, text: JSON.stringify({ _tag: "Invalid", message: call.refused }) }], isError: true })
    : Effect.runPromise(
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
      (args: unknown) => answer(authorization, t.run(getClient(), args ?? {})),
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
  return handler.fetch(request, { authInfo: { token: authorization!.slice("Bearer ".length), clientId: caller.userId, scopes: [] } })
}
