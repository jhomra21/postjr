# One API, many clients

Goal: every PostJr client is a presentation of one server API. Web, CLI, MCP and later mobile or desktop apps call the same endpoints. A change to the API reaches all of them at once. No client re-implements server logic.

This document studies two projects that do this, states where PostJr stands, and plans the change.

Status: all nine steps done on 2026-11-07. Step 4 went over both local CPU limits; the owner chose to ship it and read production CPU after the deploy (section 10). Those readings are recorded there, with the startup work that takes about a third off a cold `tools/call`. The plan was written by a research agent, reviewed (9 findings applied), then reviewed against `a9cebe1` (multi-account) with the fixes marked "Review" below. The client factory, the `HttpApi.reflect` description lookup, the endpoint annotation and the CLI flag definitions were compiled against this checkout (Effect 4.1.2) in a scratch file, then removed. The rest of each snippet is a sketch. The size numbers come from real builds.

## 1. How two projects do it

### OpenCode v2 (`anomalyco/opencode`, branch `v2`)

One `HttpApi` defines the server. A generator turns it into the clients. Every UI imports only the client package.

- The contract lives in `packages/protocol`. Groups are in `packages/protocol/src/groups/*.ts`. `makeDefaultApi` in `packages/protocol/src/api.ts` assembles them. The server gives it its own middleware: `packages/server/src/api.ts:6-12`.
- Handlers live in `packages/server/src/handlers/*.ts`. Each one is `HttpApiBuilder.group(Api, "server.message", ...)`, for example `handlers/message.ts:28`.
- The OpenAPI file is generated and checked in: `packages/protocol/script/generate-openapi.ts:7-21`. A `--check` flag fails CI when it is stale.
- The SDK is generated from the Effect `HttpApi`, not hand-written and not from OpenAPI. `packages/httpapi-codegen` reads the `HttpApi` and emits two clients (`README.md:9-14`):
  - a rich Effect client built on `HttpApiClient`, with decoded values;
  - a zero-Effect Promise client that calls `fetch` directly and does not validate structure at run time.
- The generator flattens path, query, header and struct payload into one input object (`README.md:17`). It unwraps `{ data: A }` and maps no-content to `void` (`README.md:22-23`). It folds transport and decode failures into one `ClientError` (`README.md:28`).
- Generated files are committed. `bun run check:generated` regenerates and fails on a diff: `packages/client/package.json:31`.
- The client package exports `.` (Promise), `./effect`, and `./solid` helpers: `packages/client/package.json:18-27`. Its README states the Promise root has no Effect dependency and `/effect` is browser-safe, with bundle-boundary tests enforcing it (`packages/client/README.md:14`).
- The client layer adds only transport-level conveniences on top of the generated code, such as shared event subscription: `packages/client/src/promise/client.ts:10-18`.
- Consumers: `packages/app`, `packages/desktop`, `packages/tui` and `packages/cli` all list `@opencode/client` in their `package.json`. The app and TUI import types and connection helpers from it (`packages/app/src/runtime/server/client.tsx:1-2`, `packages/tui/src/context/client.tsx:1-2`).
- Caveat: the TUI and CLI also depend on `@opencode/core` or `@opencode/server` to run an embedded server. Even then, the embedded host uses the same generated Effect client over an in-memory `HttpClient` (`packages/httpapi-codegen/README.md:34`).
- Rule they state: "Codegen generates every endpoint in the `HttpApi` it receives. OpenCode owns the product decision by composing the exact remote API before invoking the generator" (`README.md:36`). Hiding an endpoint is done by composing the API, not by editing clients. Endpoints that cannot be plain HTTP (PTY WebSocket) are omitted by name: `packages/protocol/src/client.ts:69-70`.

What to copy: one contract package, committed generated artifacts with a CI drift check, and a client that adds no business logic. What not to copy: a code generator. PostJr has about 35 endpoints. Effect already derives a typed client from the `HttpApi` at run time.

### T3 Code (`C:\src\t3code`, branch `droid`)

T3 does the same with Effect RPC over one WebSocket instead of REST.

- `packages/contracts/src/rpc.ts` declares each call once, with payload, success and error schemas: `Rpc.make(WS_METHODS.serverGetConfig, { payload, success, error })` at lines 636-640. All calls join one group at line 2002: `WsRpcGroup = RpcGroup.make(...)`.
- The server implements the group in one place: `ServerWsRpcGroup = WsRpcGroup.middleware(...)` at `apps/server/src/ws.ts:664`, handlers at `ws.ts:2042`.
- The client runtime derives its client from the same group: `makeWsRpcProtocolClient = RpcClient.make(WsRpcGroup)` at `packages/client-runtime/src/rpc/protocol.ts:5`. Its method names and types come from the contract (`WsRpcProtocolClient`, same file, lines 7-8). `rpc/session.ts:284` instantiates it.
- Web, desktop and mobile import `@t3tools/client-runtime` and `@t3tools/contracts`. Tag types such as `EnvironmentUnaryRpcTag` are computed from the client type: `packages/client-runtime/src/rpc/client.ts:48-86`.
- Authorization is part of the contract. `clientRpcRequiredScopes` (`packages/contracts/src/clientRpcPermissions.ts:79`) maps each call to the scopes it needs.
- T3's own MCP server is not a presentation of the RPC. `apps/server/src/mcp/McpHttpServer.ts:14-80` builds its own toolkits that call server services (`ThreadManagementService`, `WorktreeMcpService`, and others). So T3 has the same MCP gap PostJr has. Do not copy that part.

What to copy: the contract is the only place a call is described, and the client type is computed from it.

### Common shape

| | OpenCode v2 | T3 Code | PostJr target |
| --- | --- | --- | --- |
| Contract | `HttpApi` in `packages/protocol` | `RpcGroup` in `packages/contracts` | `HttpApi` in `packages/domain/src/api.ts` (exists) |
| Server | `HttpApiBuilder` handlers | `RpcServer` handlers | `HttpApiBuilder` handlers in `apps/worker/src/http.ts` (exists) |
| Client | generated from the `HttpApi` | `RpcClient.make(group)` | `HttpApiClient.make(Api)` in `packages/client` (new) |
| Drift check | `check:generated` in CI | one source, no copy | one source, no copy |
| MCP | n/a | separate toolkits (the gap) | thin adapter over the client (new) |

## 2. PostJr today (verified at `a9cebe1`)

- Contract: `packages/domain/src/api.ts`. Groups `System`, `Account`, `Channels`, `MediaGroup`, `Posts`, `Publications` (lines 254-449), prefix `/v1` (line 450). One `Authenticated` middleware (line 237).
- Server: `apps/worker/src/http.ts`. `HttpApiBuilder.layer(Api, { openapiPath: "/v1/openapi.json" })` and `HttpRouter.toWebHandler` at lines 453-459. `AuthenticatedLive` (lines 49-56) calls `resolveCaller`, which accepts a bearer API key or the Better Auth cookie (`apps/worker/src/caller.ts:66-70`).
- Dispatch: `apps/worker/src/index.ts:31-40`. `/v1/events` is a WebSocket and `/v1/public-media/*` serves sealed media links, both before `/v1/*` goes to `apiHandler.handler(request)`; `/mcp` goes to `handleMcp`, `/api/auth/*` to Better Auth.
- Web: `apps/web/src/api.ts` hand-writes `fetch`. It borrows types only (`import type`). It repeats paths and methods, and wraps errors in its own `ApiError` and `NetworkError`.
- MCP: `apps/worker/src/mcp.ts` registers 12 tools. They call `createPost`, `schedulePost`, `deletePosts`, and others straight from the service files (lines 5-10). `list_publications` runs its own SQL (lines 91-101). `schedule_post` parses its own time format (lines 76-83). Auth is bearer API key only (lines 159-165); the handler already resolves the caller and passes `token: ""` (line 164).
- CLI: none.
- Web bundle: the main chunk is 252.1 kB, 88.6 kB gzip at `a9cebe1` (step 1). It has no Effect code; the API schemas are not in it either, because `api.ts` is imported as types.

### Divergences already present

These are the drift the plan removes.

| Behavior | REST | MCP |
| --- | --- | --- |
| List publications, `state` | comma list (`http.ts:409`) | one string (`mcp.ts:89`) |
| List publications, limit | default 100, max 500 (`http.ts:418`) | default 20, max 100 (`mcp.ts:96`) |
| List publications, filters | `channelId`, `from`, `to`, `offset` | none |
| Schedule time | `dueAt` in ms (`api.ts:167`) | `at` as ISO text, parsed in `mcp.ts:78` |
| Get publication | `PublicationDetail` with attempts (`http.ts:423`) | `Publication` only (`mcp.ts:109`, `getPublication`) |
| Errors | typed body with status | text with `isError` (`mcp.ts:22-30`) |
| Bulk cap | 20 in the doc comment (`api.ts:187`) | `MAX_BULK` from `posts.ts:469` |

## 3. Effect 4.1.2 ships an HttpApi client

Yes. Read from `node_modules/.bun/effect@4.1.2/node_modules/effect/src/http-api/HttpApiClient.ts`:

- `HttpApiClient.make(api, { baseUrl, transformClient, transformResponse })` at line 614. It needs an `HttpClient` and returns a client typed from the groups: `client.posts.create({ payload })`.
- `makeWith` (line 643) takes an explicit `HttpClient`. `group` (line 682) and `endpoint` (line 733) build one group or one call.
- `urlBuilder(api)` (line 903) returns URLs without sending anything.
- A call can ask for the raw response with `responseMode: "response-only"` (lines 586-588). The client then returns the response before any status check or error decoding, so a 4xx looks like a success. `responseMode: "decoded-and-response"` (line 595) returns `[value, response]` on success only: an error fails before it, so it cannot supply an error's status (Review).
- Request parts are encoded from the endpoint schemas' decoded types (`encodeUnknownEffect`, lines 475-552). A caller passes the decoded type: `limit: Schema.FiniteFromString` takes a number. A schema that transforms a field away at decode time therefore cannot be sent by a typed client (Review: see `at` in step 2).
- Server errors decode into the declared error classes (`NotFound`, `Invalid` with `problems`, and so on), which carry their status as `httpApiStatus` (`api.ts:8-16`). Transport failures arrive as `HttpClientError`.
- Middleware only requires a client layer when it sets `requiredForClient`. The default is `false` (`HttpApiMiddleware.ts:396`). PostJr's `Authenticated` does not set it, so no client-side middleware layer is needed.
- The transport is whatever `HttpClient` you give it. `FetchHttpClient.layer` uses `globalThis.fetch`. The `FetchHttpClient.Fetch` reference (`http/FetchHttpClient.ts:35`) swaps in any function with fetch's signature. That is how the MCP adapter calls the handler in process.
- Runtimes: the module uses only `fetch`, `Request`, `Response` and Effect core. It runs in browsers, Bun and Workers. The package exports it as `effect/http-api` (and the transport as `effect/http`). Both are already in `allowedUnstableApis` in both tsconfigs.

Typechecked scratch code (Effect 4.1.2, root `tsc` passed). Step 3 found it wrong in one place: `FetchHttpClient` reads `Fetch` from the calling fiber each time a request runs (`fiber.getRef(Fetch)`, `http/FetchHttpClient.ts:118`), so providing it once around `make` has no effect on later calls, and the MCP adapter would have sent `http://internal` to the network. `packages/client` provides it around each request with `HttpClient.transformResponse`:

```ts
import { Context, Effect } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Api } from "@postjr/domain/api"

export const Authorization = Context.Reference<string | undefined>("postjr/Authorization", { defaultValue: () => undefined })

export const make = (baseUrl: string, fetch?: typeof globalThis.fetch) =>
  HttpApiClient.make(Api, {
    baseUrl,
    transformClient: HttpClient.mapRequestEffect((request) =>
      Effect.map(Effect.service(Authorization), (value) => (value ? HttpClientRequest.setHeader(request, "authorization", value) : request)),
    ),
  }).pipe(Effect.provide(FetchHttpClient.layer), fetch ? Effect.provideService(FetchHttpClient.Fetch, fetch) : (effect) => effect)

// client.posts.create({ payload: { body: "hi" } })
// client.publications.list({ query: { state: "failed", limit: 5 } })
// client.posts.get({ params: { id }, responseMode: "response-only" })
```

### Bundle cost for the web app

Measured with `bun build --minify --target browser` on a scratch entry inside `apps/web` (tree-shaken):

| Entry | Raw | Gzip |
| --- | --- | --- |
| `import { Api } from "@postjr/domain/api"` only | 112.7 kB | 37.0 kB |
| `Api` + `HttpApiClient.make` + `FetchHttpClient` | 198.3 kB | 65.1 kB |

The web main chunk is 88.6 kB gzip today with no Effect in it. The full Effect client adds about 65 kB gzip, about 74% more initial JavaScript. The owner accepted this. Web, CLI, MCP and tests all use it. Vite's tree-shaking may differ, so step 6 records the real `vite build` size.

## 4. Gap table

Legend: yes = used or exposed today. "add" = exists on the server, should be exposed. "no" = intentionally not exposed. Callbacks (`GET .../callback`) are browser redirects, not client calls.

| Endpoint | Web | MCP tool today | MCP target | CLI target |
| --- | --- | --- | --- | --- |
| `GET /health` | yes | none | none | `status` |
| `GET /me` | yes | none | none | `whoami` |
| `GET /api-keys` | yes | none | no | no (session only, owner's rule: an API key gets 403) |
| `POST /api-keys` | yes | none | no | no (session only; the first key is made in the web Settings page) |
| `DELETE /api-keys/:id` | yes | none | no | no (session only) |
| `GET /channels` | yes | `list_channels` | same | `channels list` |
| `POST /channels/fake` | yes (test only) | none | no | no |
| `POST /channels/bluesky` | yes, also to reconnect (`channelId`) | none | no (carries an app password) | `channels add bluesky`, `channels reconnect` (password from stdin) |
| `POST /channels/mastodon/connect` | yes | none | no (needs a browser) | prints the consent URL |
| `POST /channels/oauth/:network/connect` | yes | none | no | prints the consent URL |
| `POST /channels/:id/reconnect` | yes | none | no (needs a browser) | `channels reconnect` prints the consent URL |
| `GET /channels/mastodon/callback`, `GET /channels/oauth/:network/callback` | redirect target | none | no | no |
| `POST /channels/:id/check` | yes | none | add `check_channel` | `channels check` |
| `GET /channels/:id/tiktok` | yes | `get_tiktok_options` | same | `channels tiktok` |
| `DELETE /channels/:id` | yes | none | no (destructive, keep a human in the loop) | `channels remove` |
| `POST /media` | yes | none | add `upload_media` (see risks) | `media upload` |
| `GET /media/:id` | yes | none | add `get_media` | `media get` |
| `GET /media/:id/file` | yes (as `<img>` URL) | none | no | `media download` (via `urlBuilder`) |
| `POST /media/:id/describe` | yes | none | no (server fills alt text on schedule) | no |
| `GET /posts` | yes | none | add `list_posts` | `posts list` |
| `POST /posts` | yes | `create_post` | same | `posts create` |
| `POST /posts/bulk` | no | `create_posts` | same | `posts create --file` |
| `POST /posts/delete` | yes | `delete_posts` | same | `posts delete` |
| `GET /posts/:id` | yes | none | add `get_post` | `posts get` |
| `PATCH /posts/:id` | yes | none | add `update_post` | `posts update` |
| `POST /posts/:id/schedule` | yes | `schedule_post` (own time format) | same, `dueAt` or `at` from the API | `posts schedule` |
| `POST /posts/:id/cancel` | yes | `cancel_post` | same | `posts cancel` |
| `DELETE /posts/:id` | yes | none | no (`delete_posts` covers it) | `posts delete` |
| `GET /publications` | yes | `list_publications` (own SQL) | same, through the API | `publications list` |
| `GET /publications/:id` | no (uses list) | `get_publication` (no attempts) | same, with attempts | `publications get` |
| `POST /publications/:id/resolve` | yes | none | add `resolve_publication` | `publications resolve` |
| `POST /publications/:id/delete` | yes | `delete_publication` | same | `publications delete` |
| `POST /publications/:id/mark-deleted` | yes | `mark_publication_deleted` | same | `publications mark-deleted` |
| `POST /publications/delete` | yes | `delete_from_networks` | same | `publications delete --many` |
| `WS /v1/events` (outside `Api`) | yes | none | none | `--wait` may use it |

Answers to the questions in the brief:

- MCP tools with no REST endpoint: none. Every tool has a REST twin. The two real gaps are behavioral: `list_publications` has its own SQL and caps, and `schedule_post` has its own time parsing. Move both into `Api` first.
- REST endpoints with no MCP tool: the ones marked "add" (check channel, media, list/get/update post, resolve) and the ones marked "no" (keys, connect, reconnect, disconnect, describe). The "no" rows are policy. Keys are enforced on the server: managing them needs a signed-in session, and an API key gets 403 Forbidden. The others are enforced by what the adapter lists.
- REST endpoints the web does not use: `POST /posts/bulk`, `GET /publications/:id`, and the two callbacks (which the browser follows).
- Outside `Api`: `/v1/events`, `/v1/public-media/*` (the sealed link is its authorization; networks fetch it, no client calls it) and `/api/auth/*`. Events carry no payload (the web only refetches, `apps/web/src/events.ts:41-43`), so no contract is needed. Auth stays Better Auth.

## 5. Recommended design

### Packages

```
packages/domain/src/api.ts        contract (exists, gains annotations and fixes)
packages/client/                  new: typed client, error mapping, media upload helper
apps/web/src/api.ts               thin: Solid `query`/`revalidate` over the client
apps/worker/src/mcp.ts            thin: tool table over an in-process client
apps/cli/                         new: Bun CLI over the client
```

`packages/client` depends on `effect` and `@postjr/domain`. It never imports from `apps/*`. It exports:

- `makeClient({ baseUrl, apiKey?, fetch? })`: each derived call is built with `HttpApiClient.endpoint` on first access and kept (section 10). `media.upload`, `media.describe` and `media.download` (the contract's `media.file`) are hand-built, not derived (Review): they take or answer raw bodies, and a derived `media.upload()` would only invite a call with no body.
- `CallerAuthorization`, a `Context.Reference` for per-call credentials (MCP).
- `client.media.upload(body, facts)`: builds the contract's own `media.upload` call over an `HttpClient` that attaches the raw body (`HttpBody.raw`) and sends the media headers, so its success and errors still decode as the contract declares (`Media`, `Invalid`, `TooLarge`). Nothing about it is decoded by hand.
- `toProblem(error)`, one mapping from a failed call to a `Problem`: `api` (status, tag, message, Invalid's problems), `network` (only a `TransportError`: the request got no answer), or `unexpected`. A declared error's status is read from its own class's `httpApiStatus` annotation (`SchemaAST.resolveAt`), since the client decodes declared errors into those classes; `HttpApi.reflect` hands back wrapped schemas, not the classes, so no table is built. A status no endpoint declares arrives as a `DecodeError` with the response, and keeps that status and the body's message.

Nothing in the client knows about posts, channels or schedules. If a client needs a rule (time parsing, validation of TikTok settings), the rule lives in `@postjr/domain` or on the server.

### Make the contract carry the docs

Today endpoint docs are JSDoc comments (for example `api.ts:375-400`). They are not in the OpenAPI file or at run time. Move them into annotations:

```ts
HttpApiEndpoint.post("deleteMany", "/posts/delete", { payload: DeletePostsInput, success: DeletePostsResult, error: Invalid })
  .annotateMerge(OpenApi.annotations({
    summary: "Delete posts",
    description: "Deletes up to 100 posts. Without `fromNetworks`, a post still live on a network is refused. ...",
  }))
```

`OpenApi.Description` and `OpenApi.Summary` exist (`http-api/OpenApi.ts:69,118`). Both the OpenAPI file and the MCP adapter read the same text. `HttpApi.reflect(Api, { onGroup, onEndpoint })` (`HttpApi.ts:254`) walks every endpoint (typechecked) and each endpoint exposes `annotations`.

### One MCP tool

The tool names and argument names stay (agents already use them). Only the body changes: no service import, no SQL. Registration is one data table and one loop. Each row is `{ tool, endpoint, input, toRequest }`: the tool name, the client call, the tool's own input schema, and a function from the tool arguments to that call's request.

Review: the input schema is per tool, not derived from the endpoint. Agents use names such as `postId` where the endpoint has the path parameter `:id` plus a payload, so a tool's schema merges params and payload fields under the tool's names, built with the existing `input()` helper (`mcp.ts:19`). Only the description comes from the contract (`HttpApi.reflect` and `OpenApi.Description`). Rule: payload and query decoded types stay plain JSON (no `Date`, `Option`, `Redacted`), because `toRequest` passes JSON arguments as decoded values. That holds today; the only transforms are `FiniteFromString` on query strings.

Do not use `HttpApiTest`'s in-memory client. It builds a second router.

```ts
// apps/worker/src/mcp.ts (sketch; the reflect and annotation calls typecheck)
// No I/O at module scope: Workers forbid it, and authenticated endpoints read D1 in resolveCaller.
// Build the client lazily on the first request. Construction is synchronous work only.
const getClient = once(() => Effect.runSync(makeClient({ baseUrl: "http://internal", fetch: (input, init) => apiHandler.handler(new Request(input, init)) })))

const descriptions = new Map<string, string | undefined>()
HttpApi.reflect(Api, {
  onGroup: () => {},
  onEndpoint: ({ group, endpoint, mergedAnnotations }) =>
    descriptions.set(`${group.identifier}.${endpoint.name}`, Context.getOrUndefined(mergedAnnotations, OpenApi.Description)),
})

const tools = [
  { tool: "create_post", endpoint: "posts.create", input: input(CreatePostInput), toRequest: (args) => ({ payload: args }) },
  { tool: "schedule_post", endpoint: "posts.schedule", input: input(SchedulePostTool), toRequest: ({ postId, ...rest }) => ({ params: { id: postId }, payload: rest }) },
  { tool: "list_publications", endpoint: "publications.list", input: input(ListPublicationsTool), toRequest: (args) => ({ query: { limit: 20, ...args } }) },
  // ...one row per tool
] as const

for (const { tool, endpoint, input, toRequest } of tools) {
  server.registerTool(tool, { description: descriptions.get(endpoint), inputSchema: input }, (args, { authInfo }) =>
    runTool(authInfo.token, endpoint, toRequest(args)))
}
```

`runTool` calls the endpoint with `responseMode: "response-only"` and returns the response body. That mode returns the raw response before any error decoding (`HttpApiClient.ts:586-588`), so the adapter must set `isError` itself: `isError: response.status >= 400`, with `response.text()` as the content. `onFailure` handles transport failures only. The error text an agent sees becomes the API's error body instead of today's message text; `agents.spec.ts` is updated in step 4.

The bearer token is the per-request `authInfo.token`. `handleMcp` sets it after the API key prefix check that stays there (today it passes `token: ""`, `mcp.ts:164`). Tool callbacks read it from their own `authInfo`, never from a closure over shared state. Only that header is forwarded. Cookies are never copied, so the rule in `mcp.ts:159` (a session cookie must not work on `/mcp`) still holds.

`list_publications` passes `limit: 20` explicitly, so existing agents keep today's default whatever default the API picks in step 2.

Two ways to call the handler, and why the in-process fetch is the default:

| Option | Cost per tool call | Notes |
| --- | --- | --- |
| A. Client with in-process `fetch` (above) | Encode request, build `Request`, route, auth, handle, encode response | Same code path as CLI and web. `responseMode: "response-only"` skips the response decode and forwards the body text. |
| B. `urlBuilder` plus a hand-built `Request` | Same minus the client's request encode | The tool already validated its input with the same schema. Slightly more code per tool. |
| C. Network hop to the Worker's own URL | A real subrequest | Adds latency, counts against subrequest limits. Not recommended. |
| D. Call services directly (today) | Lowest | Breaks the goal. |

Workers Free gives 10 ms of CPU per invocation, with per-isolate leeway for infrequent overruns. Existing production measurements: schedule requests 10-32 ms, first session request 27-39 ms, no `exceededCpu` outcomes (`docs/local-verification.md`, round 2). The in-process call adds a second `resolveCaller` (SHA-256 plus one D1 read, mostly wall time), a `Request` and `Response`, a router pass, and schema work on both sides. Step 1 recorded the local workerd baseline; step 4 measures the change.

Cold-start cost is the larger risk. The client builds its endpoint encoders on first use, as `http.ts:461-462` does for the `Post` parser. Workers forbid I/O in global scope, and every authenticated endpoint reads D1 in `resolveCaller`. Review: warm-up stays synchronous only, pre-encoding the hot payload schemas the way `http.ts` already does for `Post`. No in-process request (not even `GET /v1/health`) runs at module scope, and nothing awaits a client there. (Revised after the deploy, section 10: still no request into the API at module scope, which workerd would not let finish anyway. A client whose `fetch` answers by itself and an in-memory MCP server are now awaited there, because neither can reach a binding.)

Decision rules for step 4, using `$workers.cpuTimeMs` in production and the step 1 local baseline:

- Warm: compare the same `create_post` before and after. If MCP p50 grows by more than 3 ms, switch the hot tools to option B. If it still grows, say so to the owner before shipping.
- Cold: the first MCP call on a fresh isolate after deploy must not exceed today's first-call CPU by more than 5 ms.

### One CLI command

`apps/cli` is a Bun program using `effect/cli` (Effect 4.1.2 exports `./cli`; `ai-docs/src/70_cli/10_basics.ts` shows the pattern) and `@effect/platform-bun` (already in the catalog).

```ts
// apps/cli (sketch; the flag definitions typecheck; the commands live in src/main.ts)
const create = Command.make(
  "create",
  {
    body: Argument.String("body"),
    channel: Flag.String("channel").pipe(Flag.atLeast(0)),
    at: Flag.String("at").pipe(Flag.optional),
  },
  Effect.fn(function* ({ body, channel, at }) {
    const client = yield* Client
    const post = yield* client.posts.create({
      payload: { body, schedule: channel.length ? { channelIds: channel as [string, ...string[]], at: Option.getOrUndefined(at) } : undefined },
    })
    yield* Console.log(JSON.stringify(post))
  }),
)
```

Rules:

- Output is JSON on stdout. Errors go to stderr with a non-zero exit code. A `--pretty` flag may format for people. Scripts and agents get the default.
- Each command builds its client from the config below when it runs (`client` in `apps/cli/src/main.ts`); `login` builds one from its `--url` flag and the key it reads.
- Config location: `$JPOST_CONFIG`, else `$XDG_CONFIG_HOME/j-post/config.json`, else `~/.config/j-post/config.json` (`%APPDATA%\j-post\config.json` on Windows). It holds `{ "url": "...", "apiKey": "jp_..." }`. Create it with mode `0600`. Environment variables `JPOST_URL` and `JPOST_API_KEY` override the file. Never accept the key as a command-line flag, because process lists expose it.
- `postjr login --url <instance>` reads the key (from a prompt or stdin), calls `GET /v1/me` to check them, then writes the file. Keys are made, listed and revoked only in the web Settings page: the key endpoints need a signed-in session, so the CLI has no `keys` commands. A device-style login is a later API addition, not part of this plan.
- `--wait` on a publication must not poll in a loop, because AGENTS.md bans polling when an event source exists. Use `/v1/events` as a hint and refetch with `GET /v1/publications/:id`, as the web does. Leave `--wait` out of the first cut if that WebSocket client is not ready. Callers can run `publications get` themselves meanwhile.

### Web

`apps/web/src/api.ts` keeps its Solid `query` and `revalidate` wrapper and its public names (`api.createPost`, `getPosts`, ...). Only `request()` changes: each function calls the client and runs the effect with `Effect.runPromise`. A single adapter maps client errors back to the existing `ApiError(status, message, problems)` and `NetworkError`, so the pages do not change in the first step. Web uses the full Effect client (`HttpApiClient`); the cost is in section 3.

Review: the adapter keeps three behaviours of today's `request()`:

- Status comes from the error class's `httpApiStatus` annotation (read by `toProblem` in `packages/client`), not from `decoded-and-response`.
- `NetworkError` means only a transport failure (an `HttpClientError` from a rejected `fetch`), never a decode or status error. Compose resends a Publish after a network failure once the page is visible again, up to 3 times (`atomic-publish.spec.ts`); a decode error mapped to `NetworkError` would resend a save the server already refused.
- `keepalive` for schedule requests under 60 kB: provide `FetchHttpClient.RequestInit` with `{ keepalive: true }` for those calls, deciding from the JSON size of the save input (`fitsKeepalive` in `apps/web/src/api.ts`).

204 responses: the client returns `void` for `Schema.Void` success, so nothing to do.

## 6. Migration steps

Each step lands alone and keeps `bun run typecheck`, `bun run lint` and `bun run e2e` green. A separate branch is making the e2e harness run in parallel (`playwright.config.ts`, `support.ts`, `start-worker.ts`, `setup.ts`, `fake-provider.ts`); these steps add specs but do not edit those files.

1. **Baselines.** Done on 2026-11-07; numbers in section 9.
2. **Fix the contract first.** Done on 2026-11-07 (`e2e/specs/contract.spec.ts`): every endpoint has an OpenAPI summary and description (the endpoint JSDoc moved into them, merged with the MCP tool texts); `GET /publications` keeps REST's default 100 and max 500 as `PUBLICATIONS_PAGE` in the contract, with its query in `listPublications`; `ScheduleInput.at` and `dueAtOf`; `MAX_BULK` in the contract; the three media headers declared as optional text. Files: `packages/domain/src/api.ts`, `packages/domain/src/publication.ts` (or a new domain module), `apps/worker/src/http.ts`, `apps/worker/src/posts.ts`, `apps/worker/src/publications.ts`.
   - Add `OpenApi` summary and description annotations; move the JSDoc text into them.
   - Make `GET /publications` the one list. Keep its comma `state` list, the `channelId`, `from`, `to`, `offset` filters. Pick one default and one max limit.
   - Review: add `at` (ISO 8601 text) to `ScheduleInput` as an optional field of the decoded type, beside the optional `dueAt`, with no schema transform, so typed clients can send either. One shared `dueAtOf(schedule)` in `@postjr/domain` turns it into milliseconds; the server calls it, and the save intent that replay compares is computed from its result. Both are optional, since omitting both means publish now: the handler checks that at most one is present and that `at` parses, and refuses otherwise with `Invalid` (422), as today's checks do (owner's call). This removes the parsing in `mcp.ts:76-83`.
   - Move `MAX_BULK` (`posts.ts:469`) to `@postjr/domain`. The count check stays in the handler and keeps returning `Invalid` (422) with today's message (owner's call: a schema `maxItems` would answer HttpApi's 400 decode error instead). `posts.ts` imports the constant, so the step 5 ban on `./posts.ts` holds.
   - Declare the `x-media-width`, `x-media-height` and `x-media-duration-ms` headers on `upload` so they are part of the contract. The body stays raw (see risks).
3. **Create `packages/client`.** Done on 2026-11-07 (`e2e/specs/client.spec.ts`; `e2e/package.json` gains `effect` and `@postjr/client`). With it, the owner's API-key rule: `Forbidden` (403) in the contract on the three key endpoints, enforced in the handlers (`e2e/specs/api-keys.spec.ts`; `tenants.spec.ts` now expects 403 there for a key). A `network` problem means no answer came back, not that nothing happened: resend only idempotent calls or calls with their own `id`. Files: `packages/client/package.json`, `src/index.ts`, `src/errors.ts`, `src/media.ts`; add to the root workspace (already `packages/*`). Typecheck is covered by the root `tsconfig.json` `include` (`packages/*/src`).
4. **Move MCP to the client.** Done on 2026-11-07; the owner chose to ship it over the local CPU limits (section 10). Each tool's call is derived from its `group`/`endpoint` label, so the label `parity.spec.ts` checks is the endpoint it calls. `mcp.ts` is one table of tools over the shared client: each row names the tool, its endpoint (listed to clients as `_meta["postjr/endpoint"]`), the tool's own input schema and the call; descriptions come from the contract. New tools: `check_channel`, `get_media`, `list_posts`, `get_post`, `update_post`, `resolve_publication`. `upload_media` waits for its own design (a URL to fetch or capped base64; see risks). `e2e/specs/parity.spec.ts` runs the same flow through REST and MCP and compares the transcripts, and fails when an endpoint has no surface decision or the tools call other endpoints than those marked for MCP. Files: `apps/worker/src/mcp.ts`, `apps/worker/package.json` (add `@postjr/client`), `e2e/specs/agents.spec.ts`. Delete the service imports and the SQL. Add the new tools from the gap table. Update `agents.spec.ts` for the new tool list and the API error bodies. Measure warm and cold CPU against the step 1 baseline and apply the decision rules. Land the REST-vs-MCP parity spec (section 8) in this step. It proves the move changed no behavior.
5. **Lock it in.** Done on 2026-11-07: `bun run lint` fails when `apps/worker/src/mcp.ts` imports `./posts.ts`, `./publications.ts`, `./channels.ts`, `./media.ts`, `./db.ts`, `./accounts.ts` or anything under `./publisher/` (checked by adding such an import). Files: `.oxlintrc.json`. Add a `no-restricted-imports` override for `apps/worker/src/mcp.ts` that bans `./posts.ts`, `./publications.ts`, `./channels.ts`, `./media.ts` and `./db.ts`, with a reason in the comment. A tool can no longer reach a service.
6. **Move web to the client.** Done on 2026-11-07. `apps/web/src/api.ts` keeps its public names and Solid queries; every call runs through the shared client (describe included: `client.media.describe` is built like upload), and one adapter maps a `Problem` to `ApiError` or `NetworkError` (transport failures only). Saves under 60 kB go with `keepalive` through `FetchHttpClient.RequestInit`. Main chunk: 252.09 kB, 88.64 kB gzip before; 455.16 kB, 155.64 kB gzip after (+67 kB gzip, the plan's estimate +65). Specs that watch the page's `fetch` now match the URL's path (the client sends whole URLs) and install their wrapper before the page loads (Effect keeps the `fetch` it finds first). Files: `apps/web/src/api.ts`, `apps/web/package.json` (adds `@postjr/client`; `effect` was already listed). Run `bun run --cwd apps/web build` and record the real size next to the step 1 baseline. Map errors to `ApiError` as described in section 5.
7. **Add the CLI.** Done on 2026-11-07. `apps/cli` (`bun run cli`), on `effect/cli` and `@effect/platform-bun` (both added to `allowedUnstableApis`). Commands follow the gap table's CLI column: `status`, `whoami`, `login`; `channels list|check|tiktok|add-bluesky|connect|reconnect|remove`; `media upload|get|download` (download is the client's `media.download`, a GET to the contract's URL); `posts list|get|create|create-many|update|schedule|cancel|delete` (`delete` uses `POST /posts/delete`, so `DELETE /posts/:id` is web only); `publications list|get|resolve|delete|mark-deleted|delete-from-networks`. Secrets (the API key at `login`, a Bluesky app password) come from a prompt on stderr that echoes nothing, or from stdin, never a flag. Output is one JSON line written straight to stdout or stderr: Bun colors `console.log` and `console.error` when `FORCE_COLOR` is set, as in CI. Every failure, a mistyped command included, is a JSON problem on stderr with exit 1; only `--help` and `--version` print text. `posts update` reads the post first and sends its media and variants back unchanged, since the API replaces them, with the read revision as `expectedRevision` unless one is given. The config is written to a temporary 0600 file renamed into place; a saved key goes only to its saved URL, so `JPOST_URL` needs `JPOST_API_KEY`. Files: `apps/cli/package.json`, `src/main.ts`, `src/config.ts`, `packages/client/src/media.ts` (`download`), root `package.json` (script `cli`), root `tsconfig.json` `include` (`apps/cli/src`).
8. **Extend parity e2e with the CLI.** Done on 2026-11-07: the parity flow runs the CLI as a child process with its config from the environment and compares its transcript with REST's and MCP's; a second test checks that `login` refuses a bad key without writing a file and saves a good one with mode 0600. Files: `e2e/specs/parity.spec.ts` (helpers inside the spec, not in `support.ts`). See section 8.
9. **Remove dead code.** Done with steps 4 and 6: `request()` and its helpers are gone from `apps/web/src/api.ts`, and the `result` helper and `schedule_post` time parsing from `mcp.ts`. A sweep after the deploys of section 10 removed what was left: exports no other file uses (`scheduleDueAt`, `Caller`, the `PublicationDetail` type, the client's `UploadFacts` re-export, web's `PostInput` and `Health`, the CLI's `configPath`), web's never-used `describe` language default and a redundant `"upload"` in `mcp.ts`; this doc, `docs/implementation-plan.md` and `docs/handoff.md` were brought in line with the code.

## 7. Risks

- **Web bundle.** About +65 kB gzip on an 88.6 kB initial chunk; accepted. Step 6 records the real size.
- **Workers CPU.** The Free plan allows 10 ms per invocation and the repo already runs past it routinely without kills. The in-process call adds work to every MCP call. Mitigation as built: the client and each tool's call and input decoder are built at startup, and startup warm-ups with no I/O take the first call's compile cost (section 10). Act only if an `exceededCpu` outcome appears, then ask the owner.
- **Double auth lookup.** MCP resolves the key once for its own gate and again inside the API. That is correct (one source of truth for credentials) and cheap. Keep it. Do not skip it with a trusted header: a forged header would then bypass auth. Do not cache the caller either, because a revoked key must stop working at once.
- **Raw media bodies.** `upload`, `describe` and `file` use raw bodies (`MediaLive` in `http.ts`) and declare no payload. The generated client cannot send a `Blob`, so they are left out of the derived client. `StreamUint8Array` payloads exist (`HttpApiSchema.ts:633`), but browsers cannot stream a request body, so the client would need `StreamBodyFallback = "buffer"` and would hold a 95 MB video in memory. As built, `media.upload` and `media.describe` (`packages/client/src/media.ts`) build the contract's own endpoint over the same `HttpClient`, base URL and auth with the raw body attached, so answers and errors decode as the contract declares, and `media.download` is a plain GET to the contract's URL. These three are the only calls outside the derived client. Before step 4 adds `upload_media` for MCP, decide how an agent supplies bytes (a URL to fetch, or base64 with a size cap). Base64 costs CPU on the Free plan, so a URL is likely better. This needs its own design.
- **Strict decoding across a deploy.** The client decodes every answer with the contract. A tab still running the previous bundle cannot read a value the new server adds to a literal (a new network or publication state) and shows that page's call as failed until it reloads. Answers from the current server decode as before. Mitigation if it bites: reload the app when its bundle is older than the server's.
- **Error shape for web.** Pages depend on `ApiError.status` and `.problems`, and Compose's resend depends on `NetworkError` meaning a transport failure. The adapter keeps both. Removing `ApiError` later is a separate change.
- **Tool descriptions are long.** Moving them to annotations makes OpenAPI longer. Check the file size.
- **Callbacks in the derived client** (`finishMastodon`, `finishOAuth`) are harmless. If they bother reviewers, compose them out as well.
- **Unstable Effect modules.** `effect/http-api` and `effect/http` are marked unstable. They are already allowed in both tsconfigs, and the versions are pinned (`package.json` catalog). Review upgrades as AGENTS.md says.
- **MCP auth policy stays in `mcp.ts`.** Bearer API key only, host and origin checks (`mcp.ts:155-165`). That is presentation policy for one surface, not API logic, so it does not move.

### Decided: API keys are managed by a signed-in session only

Owner's decision on 2026-11-07. `GET` and `POST /v1/api-keys` and `DELETE /v1/api-keys/:id` need a signed-in session; an API key caller gets `403 Forbidden` (a new error class in the contract, declared on the three endpoints and stated in their descriptions). A leaked key therefore cannot mint further keys or keep itself alive. Consequences: the CLI has no `keys` commands (the first key is made in the web Settings page, and `postjr login` checks it with `GET /v1/me`), and MCP never lists the key endpoints. `e2e/specs/api-keys.spec.ts` checks all three refusals.

## 8. E2E parity plan

One spec drives the same flow through three surfaces against the same fake network. It lands in two parts: REST versus MCP together with step 4 (the MCP move), then the CLI added in step 7. AGENTS.md asks for full end-to-end checks with machine-readable receipts. The fake provider already writes `results/receipts.jsonl`.

Failure modes to list before writing it:

1. A surface sends a different request (different default, missing field) and the result differs.
2. A surface masks an error (an MCP `isError` text versus a typed API error, or a 4xx forwarded as success under `response-only`).
3. A surface skips auth or leaks a cookie.
4. Schedule time parsing differs (`dueAt` versus `at`).
5. List filters or limits differ (the divergences in section 2).
6. A retry with the same `id` duplicates a post on one surface only.
7. A client drifts from the contract and the compiler does not notice (an endpoint renamed in `Api`).

Flow, run once per surface (REST client, CLI, MCP):

1. Create an API key through the API (as `agents.spec.ts` does).
2. Connect a fake channel (`connectFake` in `e2e/support.ts`).
3. `create_post` with a ULID `id`, then repeat it and expect the same post with no duplicate (failure mode 6).
4. Schedule it to the channel with `at`.
5. Wait for `published` with `untilState`.
6. `list_publications` with `state=published,failed` and the channel filter; `get_publication` with attempts.
7. Update the post and expect a 409 on a stale `expectedRevision`.
8. Delete from the network, then delete the post.
9. Send a request with a revoked key and expect `Unauthorized`.

Assertions:

- Each surface returns the same JSON for the same read, field for field. Compare after removing ids and times.
- As built: each surface's transcript is attached as `parity-<surface>.json`, and the spec expects the MCP and CLI transcripts to equal REST's.
- The CLI runs as a real child process (`bun apps/cli/src/main.ts`) with `JPOST_URL`, `JPOST_API_KEY` in its environment, so the config path and exit codes are exercised.
- MCP uses the official client (as `agents.spec.ts` does).
- A contract-coverage check: read `Api` with `HttpApi.reflect` and fail if an endpoint has no entry in a table `{ endpoint: "web" | "cli" | "mcp" | "none" }` kept in the spec. A new endpoint then forces an explicit decision about each surface. This is the guard for failure mode 7.

Keep the existing MCP spec (`agents.spec.ts`). Update its expected tool list when step 4 adds tools. Keep its guard test unchanged: it proves the adapter still refuses cookies and other origins.

## 9. Step 1 baselines (2026-11-07, `a9cebe1`)

Web: `bun run --cwd apps/web build`, main chunk `index-*.js` 252.09 kB, 88.64 kB gzip (CSS 23.88 kB, 5.57 kB gzip).

Workers CPU, local: `e2e/profile/profile.ts` gained scenario D (`POST /v1/posts` with a session cookie) and E (MCP `tools/call create_post` with an API key). Run with `PROFILE_SPLIT=1` (the Durable Object in its own isolate, as in production) on the Linux cloud container, 8 cold starts and 24 warm requests each. Compare later runs of the same harness on the same machine, not these numbers with Cloudflare's meter.

| Scenario | Cold median (range) | Warm median (range) | Largest sources, cold |
| --- | ---: | ---: | --- |
| D: `POST /v1/posts`, session | 28.69 ms (25.58-38.54) | 11.15 ms (9.34-14.04) | Better Auth 8.7, Web APIs and native 8.4, Effect 5.8, PostJr 2.2, schema 1.9 |
| E: MCP `create_post`, API key | 29.49 ms (21.44-38.32) | 9.93 ms (7.12-11.69) | other 13.7 (zod, the `agents` stateless MCP handler and `@modelcontextprotocol/server`, by top self time), Web APIs and native 8.0, PostJr 3.2, Effect 2.5 |

The MCP request skips Better Auth's session lookup (an API key is one D1 read), but spends about as much on the MCP SDK's first use. Step 4 adds the client's request encoding and a second pass through the API router to E; compare its new medians with these.

Reproduce: `bun e2e/profile/profile.ts prep 3`, then `PROFILE_SPLIT=1 bun e2e/profile/profile.ts run <label> D 8 3` and `... E 8 3`, then `bun e2e/profile/profile.ts report <label>`.

Production, recorded by the owner on 2026-11-07 around 17:22 UTC on `71e78a3` (Workers Logs, `$workers.cpuTimeMs` and wall time, API key caller, draft posts). Not a fresh isolate: the deploy's health check and a browser session reached the new version first, so "first" is the first call of that route on a warm isolate.

| Call | First | Second |
| --- | ---: | ---: |
| `POST /v1/posts` | 15 ms (wall 175) | 5 ms (wall 127) |
| MCP `tools/call create_post` | 8 ms (wall 123) | 7 ms (wall 122) |
| MCP `initialize`, `notifications/initialized`, `GET /mcp` | 10, 3, 1 ms | |

In the same window: `GET /api/auth/get-session` 18-29 ms, `GET /v1/publications?limit=200` 20-23 ms, `GET /v1/channels` 25 ms then 6 ms.

## 10. Step 4 CPU, and the owner's call

Same harness and machine as section 9 (`PROFILE_SPLIT=1`, 8 cold starts, 24 warm requests).

| MCP `create_post` | Step 1 baseline | Step 4, client built whole | Step 4, endpoints built on first use |
| --- | ---: | ---: | ---: |
| Cold median | 29.49 ms | 49.29 ms | 43.44 ms |
| Warm median | 9.93 ms | 12.50 ms | 12.97 ms |

`POST /v1/posts` (D) did not move: 28.48 ms cold, 11.31 ms warm.

- Building every endpoint's encoder at once cost a cold isolate about 6 ms (Bun: 11.7 ms for all groups, 2.3 ms for one endpoint), so `packages/client` now builds each call on its first use and keeps it.
- What remains is the in-process pass through the API, the price of option A: the router's and middleware's first use, a second key lookup (one D1 read), a `Request` and `Response`, and the server's decode. Warm, it is +1.5 ms in Web APIs (the extra request and the D1 read) and +1.3 ms in Effect internals; schema work is 0.2 ms, so option B (skipping the client's encode) would recover almost nothing.
- Against the rules in section 5: warm grows about 3 ms (2.6 and 3.0 in two runs; the limit is 3), and cold grows 14 ms (the limit is 5). The cold case is the first request of a fresh isolate being an MCP call; when web or REST traffic warmed the isolate first, as in the owner's production check, the router is already built.
- Scaled by the production-to-local ratio of today's MCP call (7-8 ms against 9.9 ms locally), the expected production cost is about +2 ms warm and up to about +10 ms on a truly cold isolate. Production has run past 10 ms routinely without an `exceededCpu` outcome (handoff item 5).
- Options: ship step 4 and read `$workers.cpuTimeMs` for `tools/call` after the deploy (recommended: the cost buys one code path for every client, and the leeway has held so far); or keep the hot tools (`create_post`, `schedule_post`) on direct service calls, which breaks the plan's goal for those two.
- Owner's decision (2026-11-07): ship it. After the deploy the owner reads `$workers.cpuTimeMs` for MCP `tools/call`, cold and warm, and any `exceededCpu` outcome; record them here.


### Production after the deploy (0faadb1)

Recorded by the owner on 2026-11-07, `$workers.cpuTimeMs` with wall time in brackets. The API key was made before the deploy, so MCP was the first traffic the new version saw. Every outcome was `ok`, with no `exceededCpu`.

| Call | CPU (wall) |
| --- | ---: |
| `initialize` POST | 16 ms (71) |
| `notifications/initialized` | 6 ms |
| `GET /mcp` stream | 1 ms |
| `create_post` #1 | 69 ms (249) |
| `create_post` #2 | 42 ms (209) |
| `create_post` #3 | 10 ms (149) |
| `list_publications` (`state=published`) | 10 ms (51) |

Warm is 10 ms against 7-8 ms on `71e78a3`: about +2-3 ms, as section 10 predicted. The first two calls are far over the local cold estimate. Workers does not send a client's requests to the same isolate ("there is no guarantee that any two user requests will be routed to the same or a different instance", [How Workers works](https://developers.cloudflare.com/workers/reference/how-workers-works/)). After a deploy every isolate is new, so #1 most likely ran on a fresh isolate that `initialize` had not touched. #2 then ran on `initialize`'s isolate, or on a second fresh one. Workers Logs carries no isolate id, so the logs cannot say which. The design has to assume that any `tools/call` can be the first request of its isolate.

### What the first tools/call builds, and what moved to startup

Measured with `e2e/profile/profile.ts` on the Linux container, `PROFILE_SPLIT=1`, 8 fresh workerd starts each. Scenario E sends `tools/call create_post` as the isolate's first request. The new scenario F sends an unprofiled `initialize` first, which is production's order when both land on one isolate. Each sample was split by the first frame up its stack that names a stage, with a throwaway script.

| Median CPU, ms | E cold | F cold | Warm |
| --- | ---: | ---: | ---: |
| `0faadb1` | 38.78 | 30.44 | 12.22 |
| Client, its calls and the tool decoders built at startup | | 28.32 | 11.98 |
| ...and a stub-client `create_post` at startup | 31.32 | 21.40 | 12.45 |
| ...and the SDK's `tools/call` path at startup (this change) | 25.14 | 18.75 | 11.85 |

The first `tools/call` cost about 26 ms more than a warm one (E). Of that, about 12 ms was the MCP SDK's first run (zod's first parses, the stateless handler, the transport, Protocol dispatch), about 5 ms the client (each endpoint's build, the request path and the payload encoder) and about 2 ms each for `mcp.ts`, the router and `createPost`. The rest was Effect's fiber and native code. Almost none of it is building objects. It is V8 compiling and first running code that only a request reaches. Better Auth is not on the path: an API key never reaches it, and its context is built at startup (`caller.ts`).

What moved to startup (`apps/worker/src/mcp.ts`, `packages/client/src/index.ts`):

- The client is built at module scope. Each tool resolves its endpoint call when it is defined: the client now builds a call when it is first accessed, not when it first runs. Each tool also builds its input decoder by validating `{}` once.
- The hot calls run through a second client whose `fetch` answers 204 itself: `posts.create` (with a schedule), `posts.schedule`, `posts.update`, `posts.list`, `publications.list` and `publications.get`. This compiles the request path and each call's encoders. Compiled code and Effect's schema caches are shared between clients. (`cf46c3d` ran only `posts.create`; the others came with the follow-ups below.)
- One `initialize`, one `tools/list` and one `resolve_publication` (which `refuse` answers before the client) run through a server built by `createServer`, over the SDK's `InMemoryTransport`. (`tools/list` came with the follow-ups.)
- None of it can do I/O: workerd refuses it at startup ("Disallowed operation called within global scope"). It also refuses reading a request or response body, which is why the HTTP transport cannot be warmed. A warm-up error is logged and the Worker starts anyway. A warm-up that never settles fails startup ("Top-level await in module is unsettled"), so `bun run e2e`, which starts the real Worker, catches it.
- Startup grew about 14 ms (median 185 to 199 ms locally, 8 starts each, `profile.ts startup 8`), against Cloudflare's 1 s startup limit.

What cannot move, found by trying each in workerd's startup:

- The router's request path. `apiHandler.handler` never settles during startup, not even for `GET /v1/health`, while its layer build does. So the layer is already off the request path, and the per-request pipeline (about 2 ms on a first call) is not.
- The HTTP transport and `agents`' request classification, which read the body. These are most of the SDK's remaining first-call cost.
- `createPost`, the two caller lookups and their D1 reads, which need bindings.
- `preloadSchemas()` from the SDK is not needed: the SDK's workerd shim already calls it at import, and both wrangler's and Alchemy's bundles pick that shim.

### Is 10 ms at risk?

Cloudflare's [limits page](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) says: "Each isolate has some built-in flexibility to allow for cases where your Worker infrequently runs over the configured limit. If your Worker starts hitting the limit consistently, its execution will be terminated." The page gives no number and no window. Over the limit, the client gets error 1102 and the log shows `exceededCpu`.

- **A burst of first calls:** a burst spreads over many fresh isolates, each with one cold overrun and its own leeway. Every first request measured so far has gone over 10 ms (first session request 27-39 ms, schedule 10-32 ms, this `create_post` 69 ms) and none has been refused. Locally this change takes 12-14 ms off a cold call, about a third (38.78 to 25.14 ms in E, 30.44 to 18.75 ms in F). Cold calls in production run slower than local ones relative to warm, so production should save more. A first call still goes over 10 ms, and nothing that needs I/O can go below that.
- **Warm calls are the larger risk:** a warm `create_post` and `list_publications` now read 10 ms, at the limit on every call, and the leeway is for infrequent overruns. If warm calls start reading 11 ms or more, or any `exceededCpu` appears, the choices are Workers Paid (30 s default CPU) or cutting per-request work. That work is mostly the SDK's per-request server and transport (about 2.6 ms warm locally) and the in-process pass through the API (about 2.5 ms).
- **Next reading:** after deploying this change, read `tools/call` CPU in the first minutes and an hour later. To tell isolates apart, a lazy per-isolate id in the log would do (`isolate ??= crypto.randomUUID()` inside the handler; random values are refused at startup).

Reproduce: `PROFILE_SPLIT=1 bun e2e/profile/profile.ts run <label> E 8 1`, the same with `F`, then `bun e2e/profile/profile.ts report <label>`. For startup, `bun e2e/profile/profile.ts startup 8`.

### Production after the deploy (cf46c3d)

Recorded by the owner on 2026-11-07 the same way as for `0faadb1`: the key was made before the deploy and MCP came first. Every outcome was `ok`, with no `exceededCpu`.

| Call | `0faadb1` | `cf46c3d` (wall) |
| --- | ---: | ---: |
| `initialize` POST | 16 ms | 18 ms (64) |
| `notifications/initialized` | 6 ms | 3 ms |
| `GET /mcp` stream | 1 ms | 1 ms |
| `create_post` #1 | 69 ms | 26 ms (162) |
| `create_post` #2 | 42 ms | 14 ms (141) |
| `create_post` #3 | 10 ms | 8 ms (138) |
| `list_publications` | 10 ms | 7 ms (49) |

The first two calls fell by 43 and 28 ms, more than the 12-14 ms measured locally, as expected from cold isolates running slower in production. Warm calls are now under 10 ms. Owner's decision (2026-11-07): keep the startup warm-ups and the revised rule; remove them if a later deploy shows no gain. If warm calls read 11 ms or more, or any `exceededCpu` appears, ask the owner before cutting work or changing plans.

### Follow-ups after cf46c3d

Built on the owner's decision of 2026-11-07:

- **Each tool's JSON Schema is converted once** (`input` in `mcp.ts`). The SDK converted every tool's input schema on each `tools/list`. It also converted the called tool's schema before each modern-era (2026-07-28) `tools/call`, and kept the result only on that request's server, which the stateless handler builds per request. The in-memory pass at startup now includes a `tools/list`, so all 17 input schemas (`list_channels` takes none) are converted before any caller arrives.
- **The other hot calls run through the 204 stub client at startup**, beside `create_post`: `schedule`, `update`, `posts.list`, `publications.list` and `publications.get`.
- **The `Post` warm-up in `http.ts` now builds the parsers the router uses.** The router encodes a post with `Schema.toCodecJson(Post)`, a different AST from `Post`, and the old line encoded an empty array, which builds no field. It now encodes one full post (media, a TikTok variant, a publication) through that codec with `Schema.encodeExit`. The sample is type-checked against `Post`, and a failed encode cannot stop startup.
- **Full-sample validation per tool was skipped,** as the owner allowed.

New profile scenarios: G sends `tools/list` and H sends `tools/call list_publications`, each as the isolate's first request. Same harness and machine: 8 fresh starts, 24 warm requests, medians.

| Scenario | `cf46c3d` cold | Now cold | `cf46c3d` warm | Now warm |
| --- | ---: | ---: | ---: | ---: |
| E: `create_post` | 26.28 | 24.89, 23.43 | 12.38 | 13.36, 12.50 |
| G: `tools/list` | 18.02 | 10.56 | 6.12 | 3.97 |
| H: `list_publications` | 18.54 | 16.97 | 7.09 | 7.38 |
| Startup (module evaluation) | 200 | 213 | | |

- **`tools/list`:** 7.5 ms off the first call and 2 ms off every later one.
- **`list_publications`:** the stub-client calls take about 1.5 ms off the first call. That is inside the run-to-run spread (15-25 ms cold ranges), so production has to show whether it holds; drop them if it does not.
- **`create_post`:** unchanged within noise. Two runs of identical code read 13.36 and 12.50 ms warm, so differences under about 1 ms between runs mean nothing. A run without the extra stub calls read 12.35 ms warm, so they add no warm cost.
- **Startup:** grows about 13 ms, to about 0.2 s of the 1 s limit.

Reproduce: `PROFILE_SPLIT=1 bun e2e/profile/profile.ts run <label> G 8 3`, and the same with `H`.

### Production after the deploy (7052d12)

Recorded by the owner on 2026-11-07 the same way (key made before the deploy, MCP first). Every outcome was `ok`, with no `exceededCpu`. In call order, `$workers.cpuTimeMs` with wall time in brackets:

| Call | `cf46c3d` | `7052d12` (wall) |
| --- | ---: | ---: |
| `initialize` | 18 ms | 12 ms (56) |
| `notifications/initialized` | 3 ms | 3 ms |
| `GET /mcp` stream | 1 ms | 1 ms |
| `tools/list` #1 | | 11 ms (26) |
| `create_post` #1 | 26 ms | 17 ms (157) |
| `create_post` #2 | 14 ms | 9 ms (144) |
| `create_post` #3 | 8 ms | 12 ms (136) |
| `list_publications` #1 | 7 ms | 7 ms (63) |
| `list_publications` #2 | | 9 ms (46) |
| `tools/list` #2 | | 5 ms (24) |

The first `create_post` fell from 26 to 17 ms. A warm `create_post` (#3) read 12 ms, which trips the owner's 11 ms rule. That is one sample; #2 read 9 ms. Locally, warm `create_post` did not change within noise (section above). Owner's decision (2026-11-07): ignore warm readings around 10-12 ms and act only if an `exceededCpu` outcome appears, then ask the owner. 7052d12 stays as it is, extra stub calls included. This replaces the 11 ms rule recorded for `cf46c3d` above.
