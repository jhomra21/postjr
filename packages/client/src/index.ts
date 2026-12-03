import { Api } from "@postjr/domain/api"
import { Context, Effect, Predicate } from "effect"
import { FetchHttpClient, HttpClient, type HttpClientError, HttpClientRequest } from "effect/http"
import { type HttpApi, HttpApiClient } from "effect/http-api"
import { describe, download, upload } from "./media.ts"

export { type Problem, toProblem } from "./errors.ts"

/**
 * The PostJr client: every call is derived from the API contract in
 * @postjr/domain/api, so a change there reaches web, CLI and MCP at once. It
 * holds no business rules; those live in the domain package or on the server.
 * The raw media endpoints are not derived: upload and describe send raw
 * bodies, and download answers one, so each has its own call below.
 */

/** Per-call credentials, as a whole Authorization value. Overrides the client's API key: the MCP adapter forwards each request's own bearer token. */
export const CallerAuthorization = Context.Reference<string | undefined>("@postjr/client/CallerAuthorization", { defaultValue: () => undefined })

/** What a call needs of fetch: the function alone, without Bun's `preconnect`. */
export type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export interface ClientOptions {
  /** The instance's origin, such as https://postjr.example.workers.dev. In the browser, the page's own origin. */
  readonly baseUrl: string
  /**
   * Sent as a bearer token. Leave it out in the browser, where the session
   * cookie signs requests in, and in the MCP adapter, which must send only each
   * request's own token (CallerAuthorization), never a key of its own.
   */
  readonly apiKey?: string | undefined
  /** Replaces fetch for every call, as the MCP adapter does to reach the API handler in process. */
  readonly fetch?: Fetch | undefined
}

type Groups = typeof Api extends HttpApi.HttpApi<string, infer G> ? G : never

/** The client's typed shape, as HttpApiClient derives it from the contract. */
type Derived = HttpApiClient.Client<Groups, HttpClientError.HttpClientError>

type GroupName = Exclude<keyof Derived, "media">

export const makeClient = (options: ClientOptions) =>
  Effect.gen(function* () {
    const base = yield* HttpClient.HttpClient
    // FetchHttpClient reads Fetch from the calling fiber when a request runs, so a replacement is provided around each request, not once here.
    // SAFETY: FetchHttpClient only calls the function; Bun's `fetch.preconnect`, the one thing a Fetch lacks, is never used.
    const fetched = options.fetch ? HttpClient.transformResponse(base, Effect.provideService(FetchHttpClient.Fetch, options.fetch as typeof globalThis.fetch)) : base

    const httpClient = HttpClient.mapRequestEffect(fetched, (request) =>
      Effect.map(Effect.service(CallerAuthorization), (caller) => {
        const authorization = caller ?? (options.apiKey ? `Bearer ${options.apiKey}` : undefined)

        return authorization ? HttpClientRequest.setHeader(request, "authorization", authorization) : request
      }),
    )

    const baseUrl = options.baseUrl
    const context = yield* Effect.context<never>()

    // Each call is built on first access, then kept: building them all cost a
    // cold Worker about 6 ms, and an MCP call needs one. Building does no I/O,
    // so a server can access the calls it will need at startup.
    /** A built call: one of the contract's derived endpoint methods, held by name. */
    type Call = { [G in keyof Derived]: Derived[G][keyof Derived[G]] }[keyof Derived]

    const built = new Map<string, Call>()

    const endpoint = (group: GroupName | "media", name: string): Call | undefined => {
      const key = `${group}.${name}`
      const ready = built.get(key)

      if (ready) return ready
      // Undefined for a name the contract does not have, such as `then` when a group is awaited.
      // SAFETY: `name` is whatever property was read off the group; HttpApiClient.endpoint answers undefined for a name the contract lacks, and Derived[G] restores the call's precise type.
      const fn = Effect.runSyncWith(context)(HttpApiClient.endpoint(Api, { group, endpoint: name as never, httpClient, baseUrl })) as Call | undefined

      if (fn) built.set(key, fn)

      return fn
    }

    // SAFETY: the Proxy answers each endpoint name of the group with its derived call, which is what Derived[G] describes.
    const group = <G extends GroupName>(name: G) => new Proxy({}, { get: (_, key) => (Predicate.isString(key) ? endpoint(name, key) : undefined) }) as Derived[G]

    return {
      system: group("system"),
      account: group("account"),
      support: group("support"),
      billing: group("billing"),
      channels: group("channels"),
      groups: group("groups"),
      feeds: group("feeds"),
      webhooks: group("webhooks"),
      posts: group("posts"),
      reviews: group("reviews"),
      reviewPublic: group("reviewPublic"),
      publications: group("publications"),
      analytics: group("analytics"),
      series: group("series"),
      media: {
        get fromUrl() {
          // SAFETY: "fromUrl" is the media group's JSON endpoint, with Derived's request and response types.
          return endpoint("media", "fromUrl") as Derived["media"]["fromUrl"]
        },
        get fromUrls() {
          // SAFETY: "fromUrls" is the media group's JSON endpoint, with Derived's request and response types.
          return endpoint("media", "fromUrls") as Derived["media"]["fromUrls"]
        },
        get generate() {
          // SAFETY: "generate" is the media group's JSON endpoint, with Derived's request and response types.
          return endpoint("media", "generate") as Derived["media"]["generate"]
        },
        get models() {
          // SAFETY: "models" is the media group's JSON endpoint, with Derived's request and response types.
          return endpoint("media", "models") as Derived["media"]["models"]
        },
        get createUpload() {
          // SAFETY: "createUpload" is the media group's JSON endpoint, with Derived's request and response types.
          return endpoint("media", "createUpload") as Derived["media"]["createUpload"]
        },
        get get() {
          // SAFETY: "get" is an endpoint of the media group, so the built call has Derived's type for it.
          return endpoint("media", "get") as Derived["media"]["get"]
        },
        upload: upload(httpClient, baseUrl),
        describe: describe(httpClient, baseUrl),
        download: download(httpClient, baseUrl),
      },
    }
  }).pipe(Effect.provide(FetchHttpClient.layer))

export type Client = Effect.Success<ReturnType<typeof makeClient>>
