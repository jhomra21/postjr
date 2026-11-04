import { PostInput } from "@j-post/domain/api"
import { Effect, Schema } from "effect"
import { type Caller, resolveCaller } from "./caller.ts"
import { listChannels, toChannel } from "./channels.ts"
import { all, first } from "./db.ts"
import { cancelPost, createPost, PUBLICATION_SELECT, type PublicationRow, schedulePost, toPublication } from "./posts.ts"

/**
 * MCP over Streamable HTTP, stateless: every POST carries one JSON-RPC
 * message and gets a JSON response. Tools call the same functions as the
 * REST API. Written by hand because the official SDK pulls in validators that
 * compile code at runtime, which Workers do not allow.
 */

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"]

interface Tool<S extends Schema.Top> {
  readonly description: string
  readonly input: S
  readonly run: (caller: Caller, input: S["Type"]) => Effect.Effect<unknown, { readonly message: string }>
}

/** Checks `run` against its own schema, then erases the type so tools fit one record. */
const tool = <S extends Schema.Top>(t: Tool<S>) => t as unknown as Tool<Schema.Top>

const tools: Record<string, Tool<Schema.Top>> = {
  list_channels: tool({
    description: "List connected social channels with their network, handle, status and text limits.",
    input: Schema.Struct({}),
    run: (c) => Effect.map(listChannels(c.workspaceId), (rows) => rows.map(toChannel)),
  }),
  create_post: tool({
    description:
      "Create a draft post. `body` is the shared text; `variants` overrides it per channel id; `media` lists uploaded image ids with alt text (upload with POST /v1/media).",
    input: PostInput,
    run: (c, input) => createPost(c.workspaceId, input),
  }),
  schedule_post: tool({
    description: "Schedule a post to channels. `at` is an ISO 8601 time; omit it to publish now.",
    input: Schema.Struct({ postId: Schema.String, channelIds: Schema.NonEmptyArray(Schema.String), at: Schema.optional(Schema.String) }),
    run: (c, input) =>
      Effect.gen(function* () {
        const dueAt = input.at === undefined ? undefined : Date.parse(input.at)
        if (dueAt !== undefined && Number.isNaN(dueAt)) return yield* Effect.fail({ message: `Cannot read the time "${input.at}".` })
        return yield* schedulePost(c.workspaceId, input.postId, input.channelIds, dueAt)
      }),
  }),
  list_publications: tool({
    description: "List publications, newest due time first. Filter by state: scheduled, publishing, published, failed, unconfirmed, cancelled.",
    input: Schema.Struct({ state: Schema.optional(Schema.String), limit: Schema.optional(Schema.Number) }),
    run: (c, input) =>
      Effect.map(
        all<PublicationRow>(
          `${PUBLICATION_SELECT} WHERE p.workspace_id = ?1 AND (?2 IS NULL OR p.state = ?2) ORDER BY p.due_at DESC LIMIT ?3`,
          c.workspaceId, input.state ?? null, Math.min(input.limit ?? 20, 100),
        ),
        (rows) => rows.map(toPublication),
      ),
  }),
  get_publication: tool({
    description: "Get one publication: its state, live URL once published, and last error.",
    input: Schema.Struct({ id: Schema.String }),
    run: (c, input) =>
      first<PublicationRow>(`${PUBLICATION_SELECT} WHERE p.workspace_id = ?1 AND p.id = ?2`, c.workspaceId, input.id).pipe(
        Effect.flatMap((row) => (row ? Effect.succeed(toPublication(row)) : Effect.fail({ message: "Publication not found." }))),
      ),
  }),
  cancel_post: tool({
    description: "Cancel every scheduled publication of a post that has not started publishing.",
    input: Schema.Struct({ postId: Schema.String }),
    run: (c, input) => cancelPost(c.workspaceId, input.postId),
  }),
}

const jsonSchema = (schema: Schema.Top) => {
  const doc = Schema.toJsonSchemaDocument(schema)
  return Object.keys(doc.definitions).length > 0 ? { ...doc.schema, $defs: doc.definitions } : doc.schema
}

const toolList = Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: jsonSchema(t.input) }))

type Id = string | number | null
const reply = (id: Id, result: unknown) => Response.json({ jsonrpc: "2.0", id, result })
const rpcError = (id: Id, code: number, message: string, status = 200) => Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status })
const toolResult = (value: unknown, isError: boolean) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }], isError })

const callTool = (caller: Caller, params: { name?: string; arguments?: unknown }) =>
  Effect.gen(function* () {
    const t = params.name ? tools[params.name] : undefined
    if (!t) return toolResult({ error: `Unknown tool ${params.name}` }, true)
    const input = yield* Schema.decodeUnknownEffect(t.input as Schema.Codec<unknown, unknown>)(params.arguments ?? {}).pipe(Effect.result)
    if (input._tag === "Failure") return toolResult({ error: `Invalid arguments: ${input.failure.message}` }, true)
    const output = yield* t.run(caller, input.success).pipe(Effect.result)
    return output._tag === "Success" ? toolResult(output.success, false) : toolResult({ error: output.failure.message, ...output.failure }, true)
  })

export const handleMcp = (request: Request): Promise<Response> =>
  Effect.runPromise(
    Effect.gen(function* () {
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } })
      const caller = yield* resolveCaller(request.headers)
      if (!caller) return new Response("Send an API key as a bearer token.", { status: 401, headers: { "www-authenticate": 'Bearer realm="j-post"' } })
      const message = yield* Effect.promise(() => request.json().catch(() => null) as Promise<{ id?: Id; method?: string; params?: Record<string, unknown> } | null>)
      if (!message || typeof message.method !== "string") return rpcError(null, -32700, "Expected one JSON-RPC message.", 400)
      const id = message.id ?? null
      // Notifications get no response body.
      if (message.id === undefined) return new Response(null, { status: 202 })
      switch (message.method) {
        case "initialize": {
          const requested = String(message.params?.protocolVersion ?? "")
          return reply(id, {
            protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "j-post", version: "0.1.0" },
            instructions: "Draft posts, schedule them to connected channels, and check whether they published.",
          })
        }
        case "ping":
          return reply(id, {})
        case "tools/list":
          return reply(id, { tools: toolList })
        case "tools/call":
          return reply(id, yield* callTool(caller, (message.params ?? {}) as { name?: string; arguments?: unknown }))
        default:
          return rpcError(id, -32601, `Method ${message.method} is not supported.`)
      }
    }),
  )
