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

/** Rows per request of the lists that load more on demand (the API's cap for posts; publications allow more). */
const LIST_PAGE = 200

/** One page of copies, newest due time first, from `offset`; more are read a page at a time (see usePages). */
export const getPublications = query(
  (states: string, offset = 0): Promise<ReadonlyArray<Publication>> => run((c) => c.publications.list({ query: { state: states, limit: LIST_PAGE, offset } })),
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
const PAGE = 500

/** Every row of a list, read a page at a time past the API's 500 cap. */
const everyPage = async (read: (offset: number, limit: number) => Promise<ReadonlyArray<Publication>>) => {
  const all: Array<Publication> = []

  for (;;) {
    const page = await read(all.length, PAGE)
    all.push(...page)

    if (page.length < PAGE) return all
  }
}

/**
 * Every copy due in [from, to) that a calendar draws. Cancelled copies are left
 * out: each move cancels the old ones. The same key as the other publication
 * queries, so live events refetch it too.
 */
export const getPublicationsBetween = query(
  (from: number, to: number): Promise<ReadonlyArray<Publication>> =>
    everyPage((offset, limit) => run((c) => c.publications.list({ query: { from, to, state: CALENDAR_STATES, limit, offset } }))),
  "publications",
)

/**
 * Every copy still to go. The list answers newest due first, so a cut at the
 * first page would drop the nearest departures: the Agenda reads them all.
 */
export const getUpcoming = query(
  (): Promise<ReadonlyArray<Publication>> => everyPage((offset, limit) => run((c) => c.publications.list({ query: { state: UPCOMING_STATES, limit, offset } }))),
  "publications",
)

export const getGroups = query((): Promise<ReadonlyArray<Group>> => run((c) => c.groups.list()), "groups")

/** A TikTok channel's posting options, read from TikTok each time the composer shows them, as TikTok requires. */
export const getTikTokCreator = query((channelId: string) => run((c) => c.channels.tiktok({ params: { id: channelId } })), "tiktok-creator")
export const getApiKeys = query((): Promise<ReadonlyArray<ApiKey>> => run((c) => c.account.listKeys()), "api-keys")

/** One page of posts, most recently edited first, from `offset`. */
export const getPosts = query((offset: number): Promise<ReadonlyArray<Post>> => run((c) => c.posts.list({ query: { limit: LIST_PAGE, offset } })), "posts")

export interface Pages<T> {
  readonly items: () => ReadonlyArray<T>
  /** The last page was full, so there may be more. */
  readonly more: () => boolean
  readonly loadMore: () => void
}

/**
 * A list that grows by a page on request. Every page loaded refetches with its
 * key, so the list stays whole. Read `items` and `more` under a Loading boundary.
 */
export const usePages = <T extends { readonly id: string }>(page: (offset: number) => Promise<ReadonlyArray<T>>): Pages<T> => {
  const [pages, setPages] = createSignal(1)

  const loaded = createMemo(async () => {
    const lists = await Promise.all(Array.from({ length: pages() }, (_, i) => page(i * LIST_PAGE)))

    // A post edited between two page reads moves up the list and can arrive twice.
    return { items: [...new Map(lists.flat().map((item) => [item.id, item] as const)).values()], more: lists.at(-1)!.length === LIST_PAGE }
  })

  return { items: () => loaded().items, more: () => loaded().more, loadMore: () => setPages((n) => n + 1) }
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
