import { type Client, makeClient, toProblem } from "@j-post/client"
import { type ApiKey, type Channel, type CreateGroupInput, type CreatePostInput, type DeleteFromNetworksInput, type Group, type Health as HealthSchema, type Me, type Media, NEXT_CURSOR, type OAuthNetwork, type Post, type Publication, SEARCH_CHARS, type UpdateGroupInput, type UpdatePostInput } from "@j-post/domain/api"
import { query, revalidate } from "@solidjs/router"
import { Array as Arr, Effect } from "effect"
import { createEffect, createMemo, createSignal, untrack } from "solid-js"
import { FetchHttpClient, type HttpClientResponse } from "effect/http"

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
 * bodies at 64 kB). `signal` cancels the request.
 */
const run = async <A, E>(call: (client: Client) => Effect.Effect<A, E>, keepalive = false, signal?: AbortSignal): Promise<A> => {
  const outcome = await Effect.runPromise(
    call(getClient()).pipe(
      keepalive ? Effect.provideService(FetchHttpClient.RequestInit, { keepalive: true }) : (effect) => effect,
      Effect.matchEffect({ onSuccess: (value) => Effect.succeed({ value }), onFailure: (error) => Effect.map(toProblem(error), (problem) => ({ problem })) }),
    ),
    { signal },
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

/** Rows per request of the lists that load more on demand (the API's cap for posts), and per request of the lists read to their end (the cap for publications). */
const LIST_PAGE = 200
const PAGE = 500

/** The most rows a list read to its end takes: twenty requests of PAGE. Lists run newest due first, so a longer one loses its nearest rows. */
const MAX_ROWS = 10_000

/** The palette opens on this many recent posts and shows this many matches. */
const RECENT_POSTS = 5
const SEARCH_RESULTS = 8

/** One page of a list, and where the next starts; null on the last page. */
export interface Page<T> {
  readonly rows: ReadonlyArray<T>
  readonly next: string | null
}

const toPage = <T>([rows, response]: readonly [ReadonlyArray<T>, HttpClientResponse.HttpClientResponse]): Page<T> => ({ rows, next: response.headers[NEXT_CURSOR] ?? null })

const fetchPosts = (query: { readonly limit: number; readonly cursor?: string | undefined; readonly q?: string | undefined }, signal?: AbortSignal) =>
  run((c) => c.posts.list({ query, responseMode: "decoded-and-response" }), false, signal).then(toPage)

const fetchPublications = (query: { readonly limit: number; readonly state?: string; readonly from?: number; readonly to?: number; readonly cursor?: string | undefined }) =>
  run((c) => c.publications.list({ query, responseMode: "decoded-and-response" })).then(toPage)

/**
 * Every row of a list, up to MAX_ROWS, a cursor at a time. A row that moves
 * ahead of the cursor mid-read is missed by this read, and the revalidation
 * that its edit starts reads it. A cursor that comes back unchanged ends it.
 */
const readAll = async <T extends { readonly id: string }>(read: (cursor: string | undefined) => Promise<Page<T>>) => {
  const rows = new Map<string, T>()
  let cursor: string | undefined

  while (rows.size < MAX_ROWS) {
    const page = await read(cursor)

    for (const row of page.rows) rows.set(row.id, row)

    if (page.next === null || page.next === cursor) break
    cursor = page.next
  }

  return [...rows.values()]
}

/**
 * A query's cache key is its name plus its arguments, so two shapes under one
 * name share an entry. Each shape has its own name, and each keeps its list's
 * prefix, so revalidating "posts" or "publications" refreshes all of them.
 */
const PUBLICATIONS = "publications"

/** The first page of copies in these states, newest due time first. */
export const getPublications = query((states: string): Promise<ReadonlyArray<Publication>> => fetchPublications({ state: states, limit: LIST_PAGE }).then((page) => page.rows), PUBLICATIONS)

/** Every copy in these states. */
export const getAllPublications = query((states: string): Promise<ReadonlyArray<Publication>> => readAll((cursor) => fetchPublications({ state: states, cursor, limit: PAGE })), "publications-all")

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
  (from: number, to: number): Promise<ReadonlyArray<Publication>> => readAll((cursor) => fetchPublications({ from, to, state: CALENDAR_STATES, cursor, limit: PAGE })),
  PUBLICATIONS,
)

/**
 * Every copy still to go. The list answers newest due first, so a cut at the
 * first page would drop the nearest departures: the Agenda reads them all.
 */
export const getUpcoming = query(
  (): Promise<ReadonlyArray<Publication>> => readAll((cursor) => fetchPublications({ state: UPCOMING_STATES, cursor, limit: PAGE })),
  PUBLICATIONS,
)

export const getGroups = query((): Promise<ReadonlyArray<Group>> => run((c) => c.groups.list()), "groups")

/** A TikTok channel's posting options, read from TikTok each time the composer shows them, as TikTok requires. */
export const getTikTokCreator = query((channelId: string) => run((c) => c.channels.tiktok({ params: { id: channelId } })), "tiktok-creator")
export const getApiKeys = query((): Promise<ReadonlyArray<ApiKey>> => run((c) => c.account.listKeys()), "api-keys")

/** The first page of posts, most recently edited first. */
export const getPosts = query((): Promise<ReadonlyArray<Post>> => fetchPosts({ limit: LIST_PAGE }).then((page) => page.rows), "posts")

/** What the palette lists: the few newest posts when `text` is empty, else the newest ones whose text holds it, found by the server in one request that `signal` cancels. */
export const findPosts = (text: string, signal: AbortSignal): Promise<ReadonlyArray<Post>> =>
  fetchPosts(text ? { q: text.slice(0, SEARCH_CHARS), limit: SEARCH_RESULTS } : { limit: RECENT_POSTS }, signal).then((page) => page.rows)

const getPostsPage = query((): Promise<Page<Post>> => fetchPosts({ limit: LIST_PAGE }), "posts-page")
const getPublicationsPage = query((states: string): Promise<Page<Publication>> => fetchPublications({ state: states, limit: LIST_PAGE }), "publications-page")

export interface Pages<T> {
  readonly items: () => ReadonlyArray<T>
  /** Rows follow the ones loaded. */
  readonly more: () => boolean
  readonly loadMore: () => void
}

/**
 * A list that grows by a page on request. `first` is a cached query, so a
 * revalidation refreshes it; `next` reads the page after a cursor. "Load more"
 * reads one page and appends it. When the first page is refreshed, the loaded
 * pages are read again from its new end, so an edited row shows once, at its
 * new place, and a deleted one is gone. A "Load more" read still in flight when the first page is refreshed is dropped. Read `items` and `more` under a Loading boundary.
 */
const usePages = <T extends { readonly id: string }>(first: () => Promise<Page<T>>, next: (cursor: string) => Promise<Page<T>>): Pages<T> => {
  // Called without the memo's previous value, which would become part of the cache key.
  const head = createMemo(() => first())
  const [tail, setTail] = createSignal<ReadonlyArray<Page<T>>>([])
  // A read that finishes after a head refresh started is dropped. Every refresh starts one, even with no pages loaded.
  let generation = 0
  let loading = false

  const readAfter = async (start: string | null, pages: number) => {
    const read: Array<Page<T>> = []
    let cursor = start

    while (cursor !== null && read.length < pages) {
      const page = await next(cursor)

      read.push(page)
      cursor = page.next === cursor ? null : page.next
    }

    return read
  }

  createEffect(head, (page) => {
    const pages = untrack(tail).length
    const mine = ++generation
    // A Load more read in flight came from the list before this refresh: it is dropped, and the next click reads from the new end.
    loading = pages > 0

    if (pages === 0) return

    // On failure the pages already loaded stay until the next revalidation.
    void readAfter(page.next, pages)
      .then((read) => {
        if (mine === generation) setTail(read)
      }, () => undefined)
      .finally(() => {
        if (mine === generation) loading = false
      })
  })

  const items = createMemo(() => {
    const rows = new Map<string, T>()

    for (const row of [head(), ...tail()].flatMap((page) => page.rows)) if (!rows.has(row.id)) rows.set(row.id, row)

    return [...rows.values()]
  })

  const cursor = () => {
    const last = tail().at(-1)

    return last ? last.next : head().next
  }

  const loadMore = () => {
    const from = cursor()

    if (from === null || loading) return
    const mine = generation
    loading = true

    // A failed read leaves the button, so a click tries again.
    void next(from)
      .then((page) => mine === generation && setTail((pages) => [...pages, page]))
      .catch(() => undefined)
      .finally(() => {
        if (mine === generation) loading = false
      })
  }

  return { items, more: () => cursor() !== null, loadMore }
}

export const usePostPages = () => usePages(getPostsPage, (cursor) => fetchPosts({ cursor, limit: LIST_PAGE }))

export const usePublicationPages = (states: string) => usePages(() => getPublicationsPage(states), (cursor) => fetchPublications({ state: states, cursor, limit: LIST_PAGE }))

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
