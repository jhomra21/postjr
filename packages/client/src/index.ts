import { Api } from "@j-post/domain/api"
import { Context, Effect } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { upload } from "./media.ts"

export { type Problem, toProblem } from "./errors.ts"
export type { UploadFacts } from "./media.ts"

/**
 * The J-Post client: every call is derived from the API contract in
 * @j-post/domain/api, so a change there reaches web, CLI and MCP at once. It
 * holds no business rules; those live in the domain package or on the server.
 * The raw media endpoints are left out (upload has its own call below;
 * describe and file take or answer raw bodies that only the web uses).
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
  readonly fetch?: typeof globalThis.fetch | undefined
}

export const makeClient = (options: ClientOptions) =>
  Effect.gen(function* () {
    const base = yield* HttpClient.HttpClient
    // FetchHttpClient reads Fetch from the calling fiber when a request runs, so a replacement is provided around each request, not once here.
    const fetched = options.fetch ? HttpClient.transformResponse(base, Effect.provideService(FetchHttpClient.Fetch, options.fetch)) : base
    const httpClient = HttpClient.mapRequestEffect(fetched, (request) =>
      Effect.map(Effect.service(CallerAuthorization), (caller) => {
        const authorization = caller ?? (options.apiKey ? `Bearer ${options.apiKey}` : undefined)
        return authorization ? HttpClientRequest.setHeader(request, "authorization", authorization) : request
      }),
    )
    const baseUrl = options.baseUrl
    return {
      system: yield* HttpApiClient.group(Api, { group: "system", httpClient, baseUrl }),
      account: yield* HttpApiClient.group(Api, { group: "account", httpClient, baseUrl }),
      channels: yield* HttpApiClient.group(Api, { group: "channels", httpClient, baseUrl }),
      posts: yield* HttpApiClient.group(Api, { group: "posts", httpClient, baseUrl }),
      publications: yield* HttpApiClient.group(Api, { group: "publications", httpClient, baseUrl }),
      media: {
        get: yield* HttpApiClient.endpoint(Api, { group: "media", endpoint: "get", httpClient, baseUrl }),
        upload: upload(httpClient, baseUrl),
      },
    }
  }).pipe(Effect.provide(FetchHttpClient.layer))

export type Client = Effect.Success<ReturnType<typeof makeClient>>
