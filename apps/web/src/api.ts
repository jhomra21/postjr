import { type Client, makeClient, toProblem } from "@postjr/client"
import { type ApiKey, type BillingStatus, type Channel, type ConnectedAgent, type CreateFeedInput, type CreateGroupInput, type CreatePostInput, type CreateReviewLinkInput, type DeleteFromNetworksInput, type Feed, Feed as FeedSchema, type FeedBrief, type GenerateImageInput, type Group, type ImageModels, type Health as HealthSchema, type Me, type Media, NEXT_CURSOR, type OAuthNetwork, Post as PostSchema, PostBrief, Publication as PublicationSchema, PublicationBrief, PublicationDetail, type Post, type Publication, type PublicReview, Review as ReviewSchema, type ReviewBrief, type ReviewCommentInput, type ReviewDecisionInput, SEARCH_CHARS, type SupportRequestInput, type UpdateFeedInput, type UpdateGroupInput, type UpdatePostInput, type WebhookEndpoint } from "@postjr/domain/api"
import type { PlanChoice } from "@postjr/domain/billing"
import { query } from "@solidjs/router"
import { Array as Arr, Effect, Schema } from "effect"
import { createMemo } from "solid-js"
import { FetchHttpClient, type HttpClientResponse } from "effect/http"
import { trackedFetch } from "./build.ts"
import { keyOf, mark, refresh, remember, seed } from "./freshness.ts"
import { type Page, usePages } from "./paging.ts"

export type { Pages } from "./paging.ts"

type Review = typeof ReviewSchema.Type

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Per-field or per-channel problems from a 422. */
    readonly problems: Record<string, ReadonlyArray<string>> = {},
    /** On a 429: seconds until a retry can succeed. */
    readonly retryAfter?: number,
  ) {
    super(message)
  }
}

/** No answer came back (the request may still have reached the server); Compose resends a save that carries its own id or revision. */
export class NetworkError extends Error {}

export const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

/** A 422 names the channel's problem under problems; the message alone only says that some channel has one. */
export const messageWithProblems = (cause: unknown): string =>
  cause instanceof ApiError ? [cause.message, ...Object.values(cause.problems).flat()].join(" ") : messageOf(cause)

/**
 * The shared client (packages/client): every call is derived from the API
 * contract, so the web app sends what the CLI and the MCP tools send. Built on
 * first use; the session cookie signs requests in (same origin).
 */
let client: Client | undefined
const getClient = () => (client ??= Effect.runSync(makeClient({ baseUrl: window.location.origin, fetch: trackedFetch })))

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
  throw new ApiError(problem.kind === "api" ? problem.status : 500, problem.message, problem.kind === "api" ? { ...problem.problems } : {}, problem.kind === "api" ? problem.retryAfter : undefined)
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

/** A query whose answer is kept until freshness.ts says it may have changed, not only for the router's five seconds. */
const kept = <Args extends ReadonlyArray<unknown>, T>(read: (...args: Args) => Promise<T>, name: string) =>
  query((...args: Args) => remember(keyOf(name, args), () => read(...args)), name)

export const getHealth = kept((): Promise<Health> => run((c) => c.system.health()), "health")
export const getMe = kept((): Promise<Me> => run((c) => c.account.me()), "me")

/** The plan's state and what it allows. A "billing" live event refetches it. */
export const getBilling = kept((): Promise<BillingStatus> => run((c) => c.billing.status()), "billing")

export const getChannels = kept((): Promise<ReadonlyArray<Channel>> => run((c) => c.channels.list()), "channels")

const fullPost = <E>(effect: Effect.Effect<Post | typeof PostBrief.Type, E>) =>
  Effect.map(effect, (post) => Schema.decodeUnknownSync(PostSchema)(post))

const fullPublication = <E>(effect: Effect.Effect<Publication | typeof PublicationBrief.Type | typeof PublicationDetail.Type, E>) =>
  Effect.map(effect, (publication) => Schema.decodeUnknownSync(PublicationDetail)(publication))

const fullReview = <E>(effect: Effect.Effect<Review | typeof ReviewBrief.Type, E>) =>
  Effect.map(effect, (review) => Schema.decodeUnknownSync(ReviewSchema)(review))

/** One post's review: its state, links, comments and decisions. Live events refetch it under the key "review". */
export const getReview = kept((id: string): Promise<Review> => run((c) => fullReview(c.reviews.get({ params: { id }, query: {} }))), "review")

/** What the review page shows for a link's token. No session is involved; a 404 means the link is unknown, revoked or expired. */
export const getPublicReview = query((token: string): Promise<typeof PublicReview.Type> => run((c) => c.reviewPublic.page({ params: { token } })), "public-review")

/** A post's detail is the same row a posts list holds, and fetchPosts seeds it from there. */
export const getPost = kept((id: string): Promise<Post> => run((c) => fullPost(c.posts.get({ params: { id }, query: {} }))), "post")

/** The image models this workspace can run and the day's count; kept until a generation from this client refreshes it. */
export const getImageModels = kept((): Promise<typeof ImageModels.Type> => run((c) => c.media.models()), "image-models")

export const getMedia = query((id: string): Promise<Media> => run((c) => c.media.get({ params: { id } })), "media")

/** Rows per request of the lists that load more on demand (the API's cap for posts), and per request of the lists read to their end (the cap for publications). */
const LIST_PAGE = 200
const PAGE = 500

/** The most rows a list read to its end takes: twenty requests of PAGE. Lists run newest due first, so a longer one loses its nearest rows. */
const MAX_ROWS = 10_000

/** The palette opens on this many recent posts and shows this many matches. */
const RECENT_POSTS = 5
const SEARCH_RESULTS = 8

const toPage = <T>([rows, response]: readonly [ReadonlyArray<T>, HttpClientResponse.HttpClientResponse]): Page<T> => ({ rows, next: response.headers[NEXT_CURSOR] ?? null })

const fetchPosts = (query: { readonly limit: number; readonly cursor?: string | undefined; readonly q?: string | undefined }, signal?: AbortSignal) => {
  const since = mark()

  return run((c) => Effect.map(c.posts.list({ query: { ...query, view: undefined }, responseMode: "decoded-and-response" }), ([rows, response]) =>
    [rows.map((post) => Schema.decodeUnknownSync(PostSchema)(post)), response] as const,
  ), false, signal).then(([rows, response]) => {
    for (const post of rows) seed(since, keyOf("post", [post.id]), post)

    return toPage([rows, response])
  })
}

const fetchPublications = (query: { readonly limit: number; readonly state?: string; readonly from?: number; readonly to?: number; readonly cursor?: string | undefined }) =>
  run((c) => Effect.map(c.publications.list({ query: { ...query, view: undefined }, responseMode: "decoded-and-response" }), ([rows, response]) =>
    [rows.map((publication) => Schema.decodeUnknownSync(PublicationSchema)(publication)), response] as const,
  )).then(toPage)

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

/** The two lists that draw copies still in flight; the rest only list copies that are waiting or done. Live events name them apart, since an in-flight change reaches no other list. */
const UPCOMING = `${PUBLICATIONS}-upcoming`
const RANGE = `${PUBLICATIONS}-range`
export const IN_FLIGHT_LISTS = [UPCOMING, RANGE]

/** The first page of copies in these states, newest due time first. */
export const getPublications = kept((states: string): Promise<ReadonlyArray<Publication>> => fetchPublications({ state: states, limit: LIST_PAGE }).then((page) => page.rows), PUBLICATIONS)

/** Every copy in these states. */
export const getAllPublications = kept((states: string): Promise<ReadonlyArray<Publication>> => readAll((cursor) => fetchPublications({ state: states, cursor, limit: PAGE })), "publications-all")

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
 * out: each move cancels the old ones. Its key starts with the publication
 * prefix, so live events refetch it too.
 */
export const getPublicationsBetween = kept(
  (from: number, to: number): Promise<ReadonlyArray<Publication>> => readAll((cursor) => fetchPublications({ from, to, state: CALENDAR_STATES, cursor, limit: PAGE })),
  RANGE,
)

/**
 * Every copy still to go. The list answers newest due first, so a cut at the
 * first page would drop the nearest departures: the Agenda reads them all.
 */
export const getUpcoming = kept(
  (): Promise<ReadonlyArray<Publication>> => readAll((cursor) => fetchPublications({ state: UPCOMING_STATES, cursor, limit: PAGE })),
  UPCOMING,
)

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The stored numbers for the posts published in the last `days` days, every account. The range is cut from the clock when the
 * read starts, so the cache key is the period alone; a post that publishes meanwhile refetches it (events.ts).
 */
export const getAnalytics = kept((days: number) => {
  const now = Date.now()

  // `to` is exclusive: a minute past now keeps a post that went out this second.
  return run((c) => c.analytics.get({ query: { from: now - days * DAY_MS, to: now + 60_000 } }))
}, "analytics")

export const getGroups = kept((): Promise<ReadonlyArray<Group>> => run((c) => c.groups.list()), "groups")

/** A TikTok channel's posting options, read from TikTok each time the composer shows them, as TikTok requires. */
export const getTikTokCreator = query((channelId: string) => run((c) => c.channels.tiktok({ params: { id: channelId } })), "tiktok-creator")

/** A Pinterest account's boards, and the sections of `boardId` when it is not empty, read from Pinterest each time the composer shows them: Pinterest's guidelines forbid keeping them. */
export const getPinterestBoards = query(
  (channelId: string, boardId: string) => run((c) => c.channels.pinterestBoards({ params: { id: channelId }, query: boardId ? { boardId } : {} })),
  "pinterest-boards",
)


export const getApiKeys = kept((): Promise<ReadonlyArray<ApiKey>> => run((c) => c.account.listKeys()), "api-keys")
export const getConnectedAgents = kept((): Promise<ReadonlyArray<ConnectedAgent>> => run((c) => c.account.listConnectedAgents()), "connected-agents")
export const getWebhooks = kept((): Promise<ReadonlyArray<WebhookEndpoint>> => run((c) => c.webhooks.list()), "webhooks")

const fullFeed = <E>(effect: Effect.Effect<Feed | typeof FeedBrief.Type, E>) => Effect.map(effect, (feed) => Schema.decodeUnknownSync(FeedSchema)(feed))

export const getFeeds = kept(
  (): Promise<ReadonlyArray<Feed>> => run((c) => Effect.map(c.feeds.list({ query: {} }), (feeds) => feeds.map((feed) => Schema.decodeUnknownSync(FeedSchema)(feed)))),
  "feeds",
)

/** The post edited last, or null when there is none: what the first-run card needs, without a page of posts. The key keeps the posts prefix, so live events refetch it. */
export const getLatestPost = kept((): Promise<Post | null> => fetchPosts({ limit: 1 }).then((page) => page.rows[0] ?? null), "posts-latest")

/** Whether any copy exists, in any state a calendar draws; one row is enough to say so. */
export const getHasCopies = kept((): Promise<boolean> => fetchPublications({ state: CALENDAR_STATES, limit: 1 }).then((page) => page.rows.length > 0), `${PUBLICATIONS}-any`)

/** What the palette lists: the few newest posts when `text` is empty, else the newest ones whose text holds it, found by the server in one request that `signal` cancels. */
export const findPosts = (text: string, signal: AbortSignal): Promise<ReadonlyArray<Post>> =>
  fetchPosts(text ? { q: text.slice(0, SEARCH_CHARS), limit: SEARCH_RESULTS } : { limit: RECENT_POSTS }, signal).then((page) => page.rows)

export const getPostsPage = kept((): Promise<Page<Post>> => fetchPosts({ limit: LIST_PAGE }), "posts-page")

/** The states History lists. */
export const HISTORY_STATES = "published,failed,cancelled"
export const getPublicationsPage = kept((states: string): Promise<Page<Publication>> => fetchPublications({ state: states, limit: LIST_PAGE }), "publications-page")

export const usePostPages = () => usePages(getPostsPage, (cursor) => fetchPosts({ cursor, limit: LIST_PAGE }))

export const usePublicationPages = (states: string) => usePages(() => getPublicationsPage(states), (cursor) => fetchPublications({ state: states, cursor, limit: LIST_PAGE }))

const mutate = async <T>(keys: ReadonlyArray<string>, run: () => Promise<T>) => {
  const result = await run()
  // revalidate starts the refetches and returns at once.
  refresh(keys)

  return result
}

/**
 * A save that carries the revision it was made from. When the thing was edited elsewhere since (409), its list is read
 * again, so the form shows the latest and the next save carries the new revision, and the refusal says so in words.
 */
const mutateRevised = <T>(keys: ReadonlyArray<string>, what: string, run: () => Promise<T>) =>
  mutate(keys, run).catch((cause) => {
    if (!(cause instanceof ApiError && cause.status === 409)) throw cause
    refresh(keys)

    throw new ApiError(409, `This ${what} was edited elsewhere. It is reloaded with the latest settings; check them and save again.`)
  })

const CONTENT = ["publications", "post", "posts"]
const LISTS = ["publications", "posts"]

/** A review change moves the post's state and badge, and may release or hold its copies. */
const REVIEW_CHANGED = ["review", ...CONTENT]

/**
 * What an autosave revalidates: the drafts rail lists posts. The open composer
 * holds its own copy of the post, and an autosave writes no publication.
 */
export const POST_LIST = ["posts"]

export const api = {
  /** One copy as it stands now; read when a live event names it, so not cached. */
  publication: (id: string) => run((c) => fullPublication(c.publications.get({ params: { id }, query: {} }))),
  /** One post as it stands now; read by Duplicate, which must copy what is saved, not a cached earlier version. */
  post: (id: string) => run((c) => fullPost(c.posts.get({ params: { id }, query: {} }))),
  createPost: (input: typeof CreatePostInput.Type, revalidates = CONTENT, keepalive = !!input.schedule) =>
    mutate(revalidates, () => run((c) => fullPost(c.posts.create({ payload: input })), keepalive && fitsKeepalive(input))),
  updatePost: (id: string, input: typeof UpdatePostInput.Type, revalidates = CONTENT, keepalive = !!input.schedule) =>
    mutate(revalidates, () => run((c) => c.posts.update({ params: { id }, payload: input }), keepalive && fitsKeepalive(input))),
  // The send control enables Post now and Schedule only with a channel chosen; an empty list is refused here, in words, before any call.
  schedule: (id: string, channelIds: ReadonlyArray<string>, dueAt?: number) =>
    Arr.isReadonlyArrayNonEmpty(channelIds)
      ? mutate(CONTENT, () => run((c) => fullPost(c.posts.schedule({ params: { id }, payload: { channelIds, dueAt } }))))
      : Promise.reject(new ApiError(422, "Choose an account to publish to.", {})),
  /** With `dueAt`, only the copies due then: the post's other departures stay scheduled. */
  cancel: (id: string, dueAt?: number) => mutate(CONTENT, () => run((c) => c.posts.cancel({ params: { id }, query: { dueAt } }))),
  /** Ends a repeating post and its next departure; published occurrences stay. */
  cancelSeries: (id: string) => mutate(CONTENT, () => run((c) => c.series.cancel({ params: { id } }))),
  /**
   * Returns once the server has deleted the post, without waiting for lists to
   * refresh: the editor that deleted it navigates away first, and refetching
   * the deleted post under it would hang on its 404.
   */
  deletePost: async (id: string) => {
    await run((c) => c.posts.delete({ params: { id } }))
    refresh(LISTS)
  },
  resolve: (id: string, resolution: { url: string } | { retry: true } | { cancel: true }) =>
    mutate(CONTENT, () => run((c) => c.publications.resolve({ params: { id }, payload: resolution }))),
  /** Reads the copy's numbers from its network now. A 429 carries `retryAfter`; the lists that draw numbers refetch on success. */
  refreshMetrics: (id: string) => mutate([...CONTENT, "analytics"], () => run((c) => c.publications.refreshMetrics({ params: { id } }))),
  deletePublication: (id: string) => mutate(CONTENT, () => run((c) => c.publications.delete({ params: { id } }))),
  markDeleted: (id: string) => mutate(CONTENT, () => run((c) => c.publications.markDeleted({ params: { id } }))),
  deleteFromNetworks: (input: typeof DeleteFromNetworksInput.Type) =>
    mutate(CONTENT, () => run((c) => c.publications.deleteMany({ payload: input }))),
  /** Like deletePost, does not wait for lists to refresh, so an editor can leave first. */
  deletePosts: async (postIds: ReadonlyArray<string>, fromNetworks = false, thenRemove = false) => {
    const result = await run((c) => c.posts.deleteMany({ payload: { postIds, fromNetworks, thenRemove } }))
    refresh(LISTS)

    return result
  },
  createReviewLink: (id: string, input: typeof CreateReviewLinkInput.Type) => mutate(REVIEW_CHANGED, () => run((c) => c.reviews.createLink({ params: { id }, payload: input }))),
  setNeedsApproval: (id: string, needsApproval: boolean) => mutate(REVIEW_CHANGED, () => run((c) => c.reviews.settings({ params: { id }, payload: { needsApproval } }))),
  revokeReviewLink: (id: string) => mutate(REVIEW_CHANGED, () => run((c) => c.reviews.revokeLink({ params: { id } }))),
  resolveComment: (id: string, resolved: boolean) => mutate(REVIEW_CHANGED, () => run((c) => c.reviews.resolveComment({ params: { id }, payload: { resolved } }))),
  /** A reviewer's comment; the id makes a resend add nothing. */
  comment: (token: string, input: typeof ReviewCommentInput.Type) => mutate(["public-review"], () => run((c) => c.reviewPublic.comment({ params: { token }, payload: input }))),
  /** A refused decision (the post changed meanwhile) refreshes the page too, so the reviewer reads what changed. */
  decide: (token: string, input: typeof ReviewDecisionInput.Type) =>
    run((c) => c.reviewPublic.decide({ params: { token }, payload: input })).finally(() => refresh(["public-review"])),
  upload: (file: Blob, video?: VideoFacts) =>
    run((c) => c.media.upload(file, { contentType: file.type || "application/octet-stream", ...video })),
  generate: (input: typeof GenerateImageInput.Type) => mutate(["image-models"], () => run((c) => c.media.generate({ payload: input }))),
  describe: (id: string, frame: Blob | undefined, language: string) => run((c) => c.media.describe(id, { frame, language })),
  /** Where to send the browser to pay (Stripe Checkout) or to manage the plan (the customer portal). */
  startCheckout: (choice: PlanChoice) => run((c) => c.billing.checkout({ payload: choice })),
  changePlan: (choice: PlanChoice) => run((c) => c.billing.changePlan({ payload: choice })),
  endTrial: () => run((c) => c.billing.endTrial()),
  openPortal: () => run((c) => c.billing.portal()),
  sendSupport: (input: typeof SupportRequestInput.Type) => run((c) => c.support.send({ payload: input })),
  connectFake: (handle: string) => mutate(["channels"], () => run((c) => c.channels.connectFake({ payload: { handle } }))),
  connectBluesky: (identifier: string, appPassword: string, service?: string, channelId?: string) =>
    mutate(["channels"], () => run((c) => c.channels.connectBluesky({ payload: { identifier, appPassword, service: service || undefined, channelId } }))),
  startTelegram: (channelId?: string) => run((c) => c.channels.startTelegram({ payload: { channelId } })),
  startMastodon: (instance: string) => run((c) => c.channels.startMastodon({ payload: { instance } })),
  startOAuth: (network: typeof OAuthNetwork.Type) => run((c) => c.channels.startOAuth({ params: { network } })),
  /** The channels a signed-in workspace offers, waiting to be chosen (the `choose` state Accounts is sent back with). */
  pendingChoice: (network: typeof OAuthNetwork.Type, state: string) => run((c) => c.channels.pendingChoice({ params: { network, state } })),
  chooseChannels: (network: typeof OAuthNetwork.Type, state: string, channelIds: readonly [string, ...string[]]) =>
    mutate(["channels"], () => run((c) => c.channels.choose({ params: { network, state }, payload: { channelIds } }))),
  /** Where to send the browser to sign the channel's account in again. */
  reconnect: (id: string) => run((c) => c.channels.reconnect({ params: { id } })),
  /** The channels of the Discord server a person just added the bot to, named by the callback's `discordPick`. */
  discordChannels: (pick: string) => run((c) => c.channels.discordChannels({ params: { pick } })),
  connectDiscord: (pick: string, channelIds: Arr.NonEmptyReadonlyArray<string>) =>
    mutate(["channels"], () => run((c) => c.channels.connectDiscord({ params: { pick }, payload: { channelIds } }))),
  checkChannel: (id: string) => mutate(["channels"], () => run((c) => c.channels.check({ params: { id } }))),
  disconnect: (id: string) => mutate(["channels", "groups", ...CONTENT], () => run((c) => c.channels.disconnect({ params: { id } }))),
  createGroup: (input: typeof CreateGroupInput.Type) => mutate(["groups"], () => run((c) => c.groups.create({ payload: input }))),
  updateGroup: (id: string, input: typeof UpdateGroupInput.Type) => mutateRevised(["groups"], "group", () => run((c) => c.groups.update({ params: { id }, payload: input }))),
  deleteGroup: (id: string) => mutate(["groups"], () => run((c) => c.groups.delete({ params: { id } }))),
  createKey: (name: string) => mutate(["api-keys"], () => run((c) => c.account.createKey({ payload: { name } }))),
  revokeKey: (id: string) => mutate(["api-keys"], () => run((c) => c.account.revokeKey({ params: { id } }))),
  createWebhook: (url: string) => mutate(["webhooks"], () => run((c) => c.webhooks.create({ payload: { url } }))),
  testWebhook: (id: string) => mutate(["webhooks"], () => run((c) => c.webhooks.test({ params: { id } }))),
  deleteWebhook: (id: string) => mutate(["webhooks"], () => run((c) => c.webhooks.delete({ params: { id } }))),
  previewFeed: (url: string) => run((c) => c.feeds.preview({ payload: { url } })),
  // A new feed's first item and a manual check make drafts, which the drafts rail lists.
  createFeed: (input: Omit<typeof CreateFeedInput.Type, "view">) => mutate(["feeds", ...LISTS], () => run((c) => fullFeed(c.feeds.create({ payload: input })))),
  updateFeed: (id: string, input: typeof UpdateFeedInput.Type) => mutateRevised(["feeds"], "feed", () => run((c) => c.feeds.update({ params: { id }, payload: input }))),
  checkFeed: (id: string) => mutate(["feeds", ...LISTS], () => run((c) => c.feeds.check({ params: { id } }))),
  removeFeed: (id: string) => mutate(["feeds"], () => run((c) => c.feeds.remove({ params: { id } }))),
}
