import { CreatePostInput, DeleteFromNetworksInput, DeletePostsInput, MAX_BULK } from "@j-post/domain/api"
import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server"
import { createMcpHandler } from "agents/mcp/server"
import { Effect, Schema } from "effect"
import { API_KEY_PREFIX, type Caller, resolveCaller } from "./caller.ts"
import { listChannels, tiktokCreator, toChannel } from "./channels.ts"
import { all } from "./db.ts"
import { env } from "./env.ts"
import { cancelPost, createPost, createPosts, deletePosts, schedulePost } from "./posts.ts"
import { deleteFromNetworks, getPublication, markDeleted, PUBLICATION_SELECT, type PublicationRow, requestDeletion, toPublication } from "./publications.ts"

/**
 * MCP over Streamable HTTP through Cloudflare's stateless handler. It serves
 * both the 2026-07-28 per-request protocol and 2025-era `initialize` clients,
 * with no Durable Object. Tools call the same functions as the REST API.
 */

/** Effect Schema as a Standard Schema with JSON Schema, which the MCP SDK validates and lists. */
const input = <S extends Schema.Codec<any, any, never, never>>(schema: S) =>
  Schema.toStandardJSONSchemaV1(Schema.toStandardSchemaV1(schema))

const result = <A>(effect: Effect.Effect<A, { readonly message: string }>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.match({
        onSuccess: (value) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] }),
        onFailure: (error) => ({ content: [{ type: "text" as const, text: JSON.stringify({ error: error.message, ...error }) }], isError: true }),
      }),
    ),
  )

const createServer = ({ authInfo }: McpRequestContext) => {
  const c = authInfo?.extra?.caller as Caller
  const server = new McpServer(
    { name: "j-post", version: "0.1.0" },
    { instructions: "Draft posts, schedule them to connected channels, and check whether they published." },
  )
  server.registerTool(
    "list_channels",
    { description: "List connected social channels with their network, handle, status and text limits." },
    () => result(Effect.map(listChannels(c.workspaceId), (rows) => rows.map(toChannel))),
  )
  server.registerTool(
    "get_tiktok_options",
    {
      description:
        "Read a TikTok channel's posting options from TikTok: the account's nickname, the privacy levels it offers, interactions it turned off, and its longest video in seconds. Show them to the person and let them choose before scheduling a TikTok post, as TikTok requires.",
      inputSchema: input(Schema.Struct({ channelId: Schema.String })),
    },
    (args) => result(tiktokCreator(c.workspaceId, args.channelId)),
  )
  server.registerTool(
    "create_post",
    {
      description:
        "Create a post. Optional `schedule` saves and schedules atomically; it takes channelIds and optional dueAt in UTC milliseconds, omitted to publish now. Supply an optional ULID `id` for safe retries of identical content and schedule. `body` is the shared text; `variants` overrides it per channel id; `media` lists uploaded media ids and optional alt text: up to 4 images, or one video on its own. A TikTok channel takes one video, and its variant needs `tiktok` settings with a privacy the person chose from get_tiktok_options (there is no default); scheduling records their agreement to TikTok's Music Usage Confirmation. Each X post spends the instance's X API credits (about 1.5 cents, 20 with a link). J-Post uses the photo caption or generates missing image alt text. Upload with POST /v1/media; J-Post does not resize, crop or trim, so send files that already fit the networks.",
      inputSchema: input(CreatePostInput),
    },
    (args) => result(createPost(c.workspaceId, args)),
  )
  server.registerTool(
    "create_posts",
    {
      description: `Create and optionally schedule up to ${MAX_BULK} posts in one call, each exactly like create_post. Each item succeeds or fails on its own; the result lists every item by index with its post or its error. Give each item an \`id\` (ULID) so a retry of the whole call never duplicates a post. Call again for more posts.`,
      inputSchema: input(Schema.Struct({ posts: Schema.Array(CreatePostInput) })),
    },
    (args) => result(createPosts(c.workspaceId, args.posts)),
  )
  server.registerTool(
    "schedule_post",
    {
      description: "Schedule a post to channels. Missing image alt text is filled from its caption or Workers AI before publishing. `at` is an ISO 8601 time; omit it to publish now.",
      inputSchema: input(Schema.Struct({ postId: Schema.String, channelIds: Schema.NonEmptyArray(Schema.String), at: Schema.optional(Schema.String) })),
    },
    (args) =>
      result(
        Effect.gen(function* () {
          const dueAt = args.at === undefined ? undefined : Date.parse(args.at)
          if (dueAt !== undefined && Number.isNaN(dueAt)) return yield* Effect.fail({ message: `Cannot read the time "${args.at}".` })
          return yield* schedulePost(c.workspaceId, args.postId, args.channelIds, dueAt)
        }),
      ),
  )
  server.registerTool(
    "list_publications",
    {
      description:
        "List publications, newest due time first. Filter by state: scheduled, claimed, publishing, processing (waiting on the network), published, failed, unconfirmed (needs review), cancelled.",
      inputSchema: input(Schema.Struct({ state: Schema.optional(Schema.String), limit: Schema.optional(Schema.Finite) })),
    },
    (args) =>
      result(
        Effect.map(
          all<PublicationRow>(
            `${PUBLICATION_SELECT} WHERE p.workspace_id = ?1 AND (?2 IS NULL OR p.state = ?2) ORDER BY p.due_at DESC LIMIT ?3`,
            c.workspaceId, args.state ?? null, Math.min(args.limit ?? 20, 100),
          ),
          (rows) => rows.map(toPublication),
        ),
      ),
  )
  server.registerTool(
    "get_publication",
    {
      description:
        "Get one publication: its state, live URL once published, and last error. Each publication finishes on its own; poll this to follow one.",
      inputSchema: input(Schema.Struct({ id: Schema.String })),
    },
    (args) => result(getPublication(c.workspaceId, args.id).pipe(Effect.mapError(({ message }) => ({ message })))),
  )
  server.registerTool(
    "cancel_post",
    { description: "Cancel every scheduled publication of a post that has not started publishing.", inputSchema: input(Schema.Struct({ postId: Schema.String })) },
    (args) => result(cancelPost(c.workspaceId, args.postId)),
  )
  server.registerTool(
    "delete_posts",
    {
      description:
        "Delete up to 100 J-Post posts and their scheduled publications. A post still live on a network is refused unless `fromNetworks` is true: then J-Post cancels its scheduled copies, deletes its live copies from every network and deletes the post once the last is gone (status \"deleting\"). A post still publishing is always refused, and so is one with a TikTok copy until it is marked deleted (TikTok cannot delete through its API). Without fromNetworks this never touches the networks.",
      inputSchema: input(DeletePostsInput),
    },
    (args) => result(deletePosts(c.workspaceId, args.postIds, args.fromNetworks ?? false)),
  )
  server.registerTool(
    "delete_from_networks",
    {
      description:
        "Delete posts from the social networks themselves, keeping them in J-Post: publications by id, and every live copy of the posts named (up to 100 in all). Runs in the background; follow each with get_publication until `deletion` is deleted or failed. TikTok copies are skipped: TikTok cannot delete through its API.",
      inputSchema: input(DeleteFromNetworksInput),
    },
    (args) => result(deleteFromNetworks(c.workspaceId, args)),
  )
  server.registerTool(
    "delete_publication",
    {
      description:
        "Delete a published post from its network. Runs in the background: `deletion` goes from pending to deleted, or to failed with the reason in errorMessage. A failed deletion can be requested again. Refused for TikTok, which cannot delete through its API: see mark_publication_deleted.",
      inputSchema: input(Schema.Struct({ id: Schema.String })),
    },
    (args) => result(Effect.andThen(requestDeletion(c.workspaceId, args.id), getPublication(c.workspaceId, args.id).pipe(Effect.mapError(({ message }) => ({ message }))))),
  )
  server.registerTool(
    "mark_publication_deleted",
    {
      description:
        "Record that a published TikTok copy was deleted in TikTok. TikTok cannot delete posts through its API, so the owner deletes it in TikTok first; only then may its J-Post post be deleted. Refused for any other copy.",
      inputSchema: input(Schema.Struct({ id: Schema.String })),
    },
    (args) => result(markDeleted(c.workspaceId, args.id)),
  )
  return server
}

const host = new URL(env.APP_URL).hostname
/** Module scope: one handler per isolate. Same-origin only; MCP clients send no Origin. */
const handler = createMcpHandler(createServer, { allowedHostnames: [host], allowedOriginHostnames: [host], corsOptions: false })

/** API keys only: a session cookie on /mcp would let any page the owner visits act as them. */
export const handleMcp = async (request: Request): Promise<Response> => {
  const bearer = request.headers.get("authorization")?.startsWith(`Bearer ${API_KEY_PREFIX}`)
  const caller = bearer ? await Effect.runPromise(resolveCaller(request.headers)) : null
  if (!caller) return new Response("Send an API key as a bearer token.", { status: 401, headers: { "www-authenticate": 'Bearer realm="j-post"' } })
  return handler.fetch(request, { authInfo: { token: "", clientId: caller.userId, scopes: [], extra: { caller } } })
}
