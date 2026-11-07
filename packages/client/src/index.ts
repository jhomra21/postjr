import { Api } from "@j-post/domain/api"
import { Context, Effect } from "effect"
import { FetchHttpClient, HttpClient, type HttpClientError, HttpClientRequest } from "effect/http"
import { type HttpApi, HttpApiClient } from "effect/http-api"
import { describe, download, upload } from "./media.ts"

export { type Problem, toProblem } from "./errors.ts"
export type { UploadFacts } from "./media.ts"

/**
 * The J-Post client: every call is derived from the API contract in
 * @j-post/domain/api, so a change there reaches web, CLI and MCP at once. It
 * holds no business rules; those live in the domain package or on the server.
 * The raw media endpoints are not derived: upload and describe send raw
 * bodies, and download answers one, so each has its own call below.
 */

/** Per-call credentials, as a whole Authorization value. Overrides the client's API key: the MCP adapter forwards each request's own bearer token. */
export const CallerAuthorization = Context.Reference<string | undefined>("@j-post/client/CallerAuthorization", { defaultValue: () => undefined })

export interface ClientOptions {
  /** The instance's origin, such as https://j-post.example.workers.dev. In the browser, the page's own origin. */
  readonly baseUrl: string
  /**
   * Sent as a bearer token. Leave it out in the browser, where the session
   * cookie signs requests in, and in the MCP adapter, which must send only each
   * request's own token (CallerAuthorization), never a key of its own.
   */
  readonly apiKey?: string | undefined
  /** Replaces fetch for every call, as the MCP adapter does to reach the API handler in process. */
  readonly fetch?: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | undefined
}

type Groups = typeof Api extends HttpApi.HttpApi<string, infer G> ? G : never
/** The client's typed shape, as HttpApiClient derives it from the contract. */
type Derived = HttpApiClient.Client<Groups, HttpClientError.HttpClientError>
type GroupName = Exclude<keyof Derived, "media">

export const makeClient = (options: ClientOptions) =>
  Effect.gen(function* () {
    const base = yield* HttpClient.HttpClient
    // FetchHttpClient reads Fetch from the calling fiber when a request runs, so a replacement is provided around each request, not once here.
    const fetched = options.fetch ? HttpClient.transformResponse(base, Effect.provideService(FetchHttpClient.Fetch, options.fetch as typeof globalThis.fetch)) : base
    const httpClient = HttpClient.mapRequestEffect(fetched, (request) =>
      Effect.map(Effect.service(CallerAuthorization), (caller) => {
        const authorization = caller ?? (options.apiKey ? `Bearer ${options.apiKey}` : undefined)
        return authorization ? HttpClientRequest.setHeader(request, "authorization", authorization) : request
      }),
    )
    const baseUrl = options.baseUrl
    // Each call is built when it is first used, then kept: building them all
    // cost a cold Worker about 6 ms, and an MCP call needs one.
    type Call = (request?: unknown) => Effect.Effect<unknown, HttpClientError.HttpClientError>
    const built = new Map<string, Call>()
    const call = (group: GroupName | "media", endpoint: string, request?: unknown) =>
      Effect.flatMap(
        Effect.suspend(() => {
          const key = `${group}.${endpoint}`
          const ready = built.get(key)
          return ready
            ? Effect.succeed(ready)
            : Effect.map(HttpApiClient.endpoint(Api, { group, endpoint: endpoint as never, httpClient, baseUrl }), (fn) => {
                built.set(key, fn as unknown as Call)
                return fn as unknown as Call
              })
        }),
        (fn) => fn(request),
      )
    const group = <G extends GroupName>(name: G) =>
      new Proxy({}, { get: (_, endpoint) => (typeof endpoint === "string" ? (request?: unknown) => call(name, endpoint, request) : undefined) }) as Derived[G]
    return {
      system: group("system"),
      account: group("account"),
      channels: group("channels"),
      posts: group("posts"),
      publications: group("publications"),
      media: {
        get: ((request: unknown) => call("media", "get", request)) as Derived["media"]["get"],
        upload: upload(httpClient, baseUrl),
        describe: describe(httpClient, baseUrl),
        download: download(httpClient, baseUrl),
      },
    }
  }).pipe(Effect.provide(FetchHttpClient.layer))

export type Client = Effect.Success<ReturnType<typeof makeClient>>
