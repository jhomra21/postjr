import { type Client, makeClient, toProblem } from "@j-post/client"
import type { ApiKey, Channel, CreateGroupInput, CreatePostInput, DeleteFromNetworksInput, Group, Health as HealthSchema, Me, Media, OAuthNetwork, Post, Publication, UpdateGroupInput, UpdatePostInput } from "@j-post/domain/api"
import { query, revalidate } from "@solidjs/router"
import { Array as Arr, Effect } from "effect"
import { createMemo, createSignal } from "solid-js"
import { FetchHttpClient } from "effect/http"

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Per-field or per-channel problems from a 422. */
    readonly problems: Record<string, ReadonlyArray<string>> = {},
  ) {
    super(message)
  }
}

/** No answer came back (the request may still have reached the server); Compose resends a save that carries its own id or revision. */
export class NetworkError extends Error {}

/**
 * The shared client (packages/client): every call is derived from the API
 * contract, so the web app sends what the CLI and the MCP tools send. Built on
 * first use; the session cookie signs requests in (same origin).
 */
let client: Client | undefined
const getClient = () => (client ??= Effect.runSync(makeClient({ baseUrl: window.location.origin })))

/**
 * Runs a call and answers its value, or throws the errors the pages handle:
 * ApiError with the status and problems, NetworkError when no answer came
 * back. `keepalive` lets a save finish if the page closes (browsers cap such
 * bodies at 64 kB).
 */
const run = async <A, E>(call: (client: Client) => Effect.Effect<A, E>, keepalive = false): Promise<A> => {
  const outcome = await Effect.runPromise(
    call(getClient()).pipe(
      keepalive ? Effect.provideService(FetchHttpClient.RequestInit, { keepalive: true }) : (effect) => effect,
      Effect.matchEffect({ onSuccess: (value) => Effect.succeed({ value }), onFailure: (error) => Effect.map(toProblem(error), (problem) => ({ problem })) }),
    ),
  )

  if ("value" in outcome) return outcome.value
  const { problem } = outcome

  if (problem.kind === "network") throw new NetworkError(problem.message)
  throw new ApiError(problem.kind === "api" ? problem.status : 500, problem.message, problem.kind === "api" ? { ...problem.problems } : {})
}

/** A save is sent with keepalive when its body fits the browser's limit. */
const fitsKeepalive = <A>(payload: A) => new TextEncoder().encode(JSON.stringify(payload)).byteLength < 60_000

type Health = typeof HealthSchema.Type

/** Display size after rotation, and duration: the API stores video without decoding it. */
export interface VideoFacts {
  readonly width: number
  readonly height: number
  readonly durationMs: number
}

export const getHealth = query((): Promise<Health> => run((c) => c.system.health()), "health")
export const getMe = query((): Promise<Me> => run((c) => c.account.me()), "me")
export const getChannels = query((): Promise<ReadonlyArray<Channel>> => run((c) => c.channels.list()), "channels")
export const getPost = query((id: string): Promise<Post> => run((c) => c.posts.get({ params: { id } })), "post")
export const getMedia = query((id: string): Promise<Media> => run((c) => c.media.get({ params: { id } })), "media")

/** Rows per request of the lists that load more on demand (the API's cap for posts; publications allow more), and how many each "Load more" adds. */
const LIST_PAGE = 200
const PAGE = 500

/** How many rows back from the end of what is held the next request starts, to find where the list moved. */
const OVERLAP = 20

/**
 * The first `want` rows of a list (all of them by default), read `size` at a
 * time. A row edited between two requests moves, and a plain offset would then
 * skip the row that slid into its place. Each request starts a few rows back
 * and continues after the last row already held, wherever it now sits; if that
 * row is gone from the window, the read starts over.
 */
const readPrefix = async <T extends { readonly id: string }>(read: (offset: number, limit: number) => Promise<ReadonlyArray<T>>, size: number, want = Infinity) => {
  for (let attempt = 0; ; attempt += 1) {
    const rows: Array<T> = []
    const seen = new Set<string>()
    let lost = false

    while (rows.length < want) {
      const back = Math.min(rows.length, OVERLAP)
      const limit = Math.min(size, back + want - rows.length)
      const page = await read(rows.length - back, limit)
      const last = rows.at(-1)
      const found = last ? page.findIndex((row) => row.id === last.id) : -1

      // After three starts the list is moving too fast to follow; take what each request gives, as a plain offset would.
      if (last && found < 0 && attempt < 3) {
        lost = true
        break
      }

      for (const row of page.slice(found + 1)) {
        if (!seen.has(row.id)) {
          seen.add(row.id)
          rows.push(row)
        }
      }

      if (page.length < limit) return rows
    }

    if (!lost) return rows
  }
}

/** The first `want` copies in these states, newest due time first; more are read as the list grows (see usePages). */
export const getPublications = query(
  (states: string, want = LIST_PAGE): Promise<ReadonlyArray<Publication>> =>
    readPrefix((offset, limit) => run((c) => c.publications.list({ query: { state: states, limit, offset } })), PAGE, want),
  "publications",
)

/** Copies that did not go out or need a look: what the Agenda lists under "Needs attention". Call inside a component, under a Loading boundary. */
export const useAttentionCount = () => {
  const failed = createMemo(() => getPublications("failed"))
  const unconfirmed = createMemo(() => getPublications("unconfirmed"))

  return () => failed().length + unconfirmed().length
}

const CALENDAR_STATES = "scheduled,claimed,publishing,processing,published,failed,unconfirmed"
const UPCOMING_STATES = "scheduled,claimed,publishing,processing"

/**
 * Every copy due in [from, to) that a calendar draws. Cancelled copies are left
 * out: each move cancels the old ones. The same key as the other publication
 * queries, so live events refetch it too.
 */
export const getPublicationsBetween = query(
  (from: number, to: number): Promise<ReadonlyArray<Publication>> =>
    readPrefix((offset, limit) => run((c) => c.publications.list({ query: { from, to, state: CALENDAR_STATES, limit, offset } })), PAGE),
  "publications",
)

/**
 * Every copy still to go. The list answers newest due first, so a cut at the
 * first page would drop the nearest departures: the Agenda reads them all.
 */
export const getUpcoming = query(
  (): Promise<ReadonlyArray<Publication>> => readPrefix((offset, limit) => run((c) => c.publications.list({ query: { state: UPCOMING_STATES, limit, offset } })), PAGE),
  "publications",
)

export const getGroups = query((): Promise<ReadonlyArray<Group>> => run((c) => c.groups.list()), "groups")

/** A TikTok channel's posting options, read from TikTok each time the composer shows them, as TikTok requires. */
export const getTikTokCreator = query((channelId: string) => run((c) => c.channels.tiktok({ params: { id: channelId } })), "tiktok-creator")
export const getApiKeys = query((): Promise<ReadonlyArray<ApiKey>> => run((c) => c.account.listKeys()), "api-keys")

/** The first `want` posts, most recently edited first. */
export const getPosts = query((want = LIST_PAGE): Promise<ReadonlyArray<Post>> => readPrefix((offset, limit) => run((c) => c.posts.list({ query: { limit, offset } })), LIST_PAGE, want), "posts")

export interface Pages<T> {
  readonly items: () => ReadonlyArray<T>
  /** Everything asked for arrived, so there may be more. */
  readonly more: () => boolean
  readonly loadMore: () => void
}

/**
 * A list that grows by a page on request. Each growth reads the whole list
 * again from the top, so rows that moved in the meantime are not lost. Read
 * `items` and `more` under a Loading boundary.
 */
export const usePages = <T extends { readonly id: string }>(read: (want: number) => Promise<ReadonlyArray<T>>): Pages<T> => {
  const [want, setWant] = createSignal(LIST_PAGE)
  const items = createMemo(() => read(want()))

  return { items, more: () => items().length >= want(), loadMore: () => setWant((n) => n + LIST_PAGE) }
}

const mutate = async <T>(keys: ReadonlyArray<string>, run: () => Promise<T>) => {
  const result = await run()
  // revalidate starts the refetches and returns at once.
  revalidate([...keys])

  return result
}

const CONTENT = ["publications", "post", "posts"]

/**
 * What an autosave revalidates: the drafts rail lists posts. The open composer
 * holds its own copy of the post, and an autosave writes no publication.
 */
export const POST_LIST = ["posts"]

export const api = {
  /** One copy as it stands now; read when a live event names it, so not cached. */
  publication: (id: string) => run((c) => c.publications.get({ params: { id } })),
  /** One post as it stands now; read by Duplicate, which must copy what is saved, not a cached earlier version. */
  post: (id: string) => run((c) => c.posts.get({ params: { id } })),
  createPost: (input: typeof CreatePostInput.Type, revalidates = CONTENT) =>
    mutate(revalidates, () => run((c) => c.posts.create({ payload: input }), !!input.schedule && fitsKeepalive(input))),
  updatePost: (id: string, input: typeof UpdatePostInput.Type, revalidates = CONTENT) =>
    mutate(revalidates, () => run((c) => c.posts.update({ params: { id }, payload: input }), !!input.schedule && fitsKeepalive(input))),
  // Queue enables Schedule only with a channel chosen; an empty list is refused here, in words, before any call.
  schedule: (id: string, channelIds: ReadonlyArray<string>, dueAt?: number) =>
    Arr.isReadonlyArrayNonEmpty(channelIds)
      ? mutate(CONTENT, () => run((c) => c.posts.schedule({ params: { id }, payload: { channelIds, dueAt } })))
      : Promise.reject(new ApiError(422, "Choose an account to publish to.", {})),
  cancel: (id: string) => mutate(CONTENT, () => run((c) => c.posts.cancel({ params: { id } }))),
  /**
   * Returns once the server has deleted the post, without waiting for lists to
   * refresh: the editor that deleted it navigates away first, and refetching
   * the deleted post under it would hang on its 404.
   */
  deletePost: async (id: string) => {
    await run((c) => c.posts.delete({ params: { id } }))
    revalidate(["publications", "posts"])
  },
  resolve: (id: string, resolution: { url: string } | { retry: true } | { cancel: true }) =>
    mutate(CONTENT, () => run((c) => c.publications.resolve({ params: { id }, payload: resolution }))),
  deletePublication: (id: string) => mutate(CONTENT, () => run((c) => c.publications.delete({ params: { id } }))),
  markDeleted: (id: string) => mutate(CONTENT, () => run((c) => c.publications.markDeleted({ params: { id } }))),
  deleteFromNetworks: (input: typeof DeleteFromNetworksInput.Type) =>
    mutate(CONTENT, () => run((c) => c.publications.deleteMany({ payload: input }))),
  /** Like deletePost, does not wait for lists to refresh, so an editor can leave first. */
  deletePosts: async (postIds: ReadonlyArray<string>, fromNetworks = false) => {
    const result = await run((c) => c.posts.deleteMany({ payload: { postIds, fromNetworks } }))
    revalidate(["publications", "posts"])

    return result
  },
  upload: (file: Blob, video?: VideoFacts) =>
    run((c) => c.media.upload(file, { contentType: file.type || "application/octet-stream", ...video })),
  describe: (id: string, frame: Blob | undefined, language: string) => run((c) => c.media.describe(id, { frame, language })),
  connectFake: (handle: string) => mutate(["channels"], () => run((c) => c.channels.connectFake({ payload: { handle } }))),
  connectBluesky: (identifier: string, appPassword: string, service?: string, channelId?: string) =>
    mutate(["channels"], () => run((c) => c.channels.connectBluesky({ payload: { identifier, appPassword, service: service || undefined, channelId } }))),
  startMastodon: (instance: string) => run((c) => c.channels.startMastodon({ payload: { instance } })),
  startOAuth: (network: typeof OAuthNetwork.Type) => run((c) => c.channels.startOAuth({ params: { network } })),
  /** Where to send the browser to sign the channel's account in again. */
  reconnect: (id: string) => run((c) => c.channels.reconnect({ params: { id } })),
  checkChannel: (id: string) => mutate(["channels"], () => run((c) => c.channels.check({ params: { id } }))),
  disconnect: (id: string) => mutate(["channels", "groups", ...CONTENT], () => run((c) => c.channels.disconnect({ params: { id } }))),
  createGroup: (input: typeof CreateGroupInput.Type) => mutate(["groups"], () => run((c) => c.groups.create({ payload: input }))),
  updateGroup: (id: string, input: typeof UpdateGroupInput.Type) => mutate(["groups"], () => run((c) => c.groups.update({ params: { id }, payload: input }))),
  deleteGroup: (id: string) => mutate(["groups"], () => run((c) => c.groups.delete({ params: { id } }))),
  createKey: (name: string) => mutate(["api-keys"], () => run((c) => c.account.createKey({ payload: { name } }))),
  revokeKey: (id: string) => mutate(["api-keys"], () => run((c) => c.account.revokeKey({ params: { id } }))),
}
