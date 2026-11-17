import type { Network, PostSettings, RedditOptions, TikTokCreator } from "@postjr/domain/networks"
import { Data, Effect } from "effect"

/** A JSON value as JSON.stringify writes it: `undefined` fields are dropped. */
export type JsonValue = string | number | boolean | null | undefined | ReadonlyArray<JsonValue> | { readonly [key: string]: JsonValue }

/** Per-network credential data, JSON the worker encrypts and hands back unchanged; each adapter reads its own shape out of it. */
export type Credentials = Readonly<Record<string, JsonValue>>

export interface StoredCredentials {
  readonly data: Credentials
  /** When the access token expires, if it does. The publisher refreshes ahead of this. */
  readonly accessExpiresAt: number | null
}

export interface Profile {
  readonly externalId: string
  readonly handle: string
  readonly displayName: string | null
  readonly avatarUrl: string | null
  /** How many people follow the account, when the call that read the profile also returned it. */
  readonly followers?: number
  /** The id Meta's callbacks name the person by, when it is not `externalId` (Instagram: the system user's app-scoped id). */
  readonly metaUserId?: string
}

/**
 * An image, read on demand. Networks PostJr uploads to (Bluesky, Mastodon)
 * read the bytes, with location stripped; networks that fetch media
 * themselves (Threads, Instagram, TikTok) take `publicUrl`, an expiring link
 * that must never be stored or logged.
 */
export interface Image {
  readonly read: Effect.Effect<Uint8Array<ArrayBuffer>>
  readonly publicUrl: Effect.Effect<string>
  /** Like `publicUrl`, but the link serves a JPEG scaled down to fit `fit` (either way round, never enlarged) when the image is larger. */
  readonly fittedUrl: (fit: { readonly long: number; readonly short: number }) => Effect.Effect<string>
  readonly mime: string
  readonly alt: string
  readonly width: number
  readonly height: number
}

/** One item of a post that mixes images and videos (an Instagram carousel), in the order the person set. */
export type MixedItem = { readonly kind: "image"; readonly image: Image } | { readonly kind: "video"; readonly video: Video }

/**
 * A video, read from storage on demand. Each run of `open` is a fresh stream, so a
 * retry reads the file again. Never buffer it: a video can be close to the
 * Worker's 128 MB memory limit, and copying bytes in JavaScript costs CPU the
 * Free plan does not have. Pass the stream on as a request body.
 */
export interface Video {
  readonly mime: string
  readonly alt: string
  readonly width: number
  readonly height: number
  readonly durationMs: number
  readonly bytes: number
  readonly open: Effect.Effect<ReadableStream<Uint8Array>>
  /** A fresh stream of `length` bytes from `offset`, for networks that take a video in chunks (TikTok). */
  readonly openRange: (offset: number, length: number) => Effect.Effect<ReadableStream<Uint8Array>>
  /** An expiring link to the file, for networks that fetch it themselves. Never store or log it. */
  readonly publicUrl: Effect.Effect<string>
}

/**
 * What a thread part answers, as Published.externalId values: the thread's first part, and the part right before this one.
 * Null for a post and for the first part. Only the adapters of networks in THREADS read it, and Instagram's (COMMENTS) reads
 * `rootId` as the post to comment on.
 */
export interface ReplyTo {
  readonly rootId: string
  readonly parentId: string
}

export interface PublishInput {
  readonly text: string
  readonly replyTo: ReplyTo | null
  readonly images: ReadonlyArray<Image>
  /** A post carries images or one video, unless a network takes both (`mixed`). */
  readonly video: Video | null
  /** The post's media in order when it mixes images and videos, which only networks with `mixedMedia` accept; then `images` is empty and `video` null. */
  readonly mixed?: ReadonlyArray<MixedItem> | undefined
  /** The post's per-network settings, as scheduled. */
  readonly settings: PostSettings
  readonly credentials: Credentials
  /** Unique per attempt. Sent to providers that support idempotency keys. */
  readonly idempotencyKey: string
  /**
   * Persists a provider reference (Bluesky rkey, uploaded media ids) on the
   * attempt row before the risky call, so reconciliation can find the post.
   */
  readonly saveProviderRef: (ref: string) => Effect.Effect<void>
}

export interface ReconcileInput {
  readonly text: string
  readonly replyTo: ReplyTo | null
  readonly credentials: Credentials
  readonly idempotencyKey: string
  readonly providerRef: string | null
  readonly startedAt: number
  /** When this publication's first attempt started: posts before it cannot be any attempt's. */
  readonly firstStartedAt: number
  readonly now: number
}

export interface DeleteInput {
  readonly credentials: Credentials
  /** Published.externalId of the post to delete. */
  readonly externalId: string
}

export interface Published {
  readonly externalId: string
  readonly url: string
  /** The network holds the post as a draft for its owner to finish (TikTok's inbox); nothing is public. */
  readonly inbox?: boolean
}

/** What a published post has so far. A number the network does not report is absent, never 0. */
export interface Counts {
  readonly views?: number
  readonly likes?: number
  readonly replies?: number
  readonly reposts?: number
  readonly quotes?: number
  readonly saves?: number
}

export interface CountsManyInput {
  readonly credentials: Credentials
  /** At most the adapter's `countsManyLimit` ids; a post the network no longer has is missing from the answer. */
  readonly externalIds: ReadonlyArray<string>
}

export interface CountsInput {
  readonly credentials: Credentials
  /** Published.externalId of the post to read. */
  readonly externalId: string
}

/**
 * The provider accepted the work but finishes it later (Meta containers,
 * Mastodon media processing, video jobs). The publisher stores `ref`, frees
 * the worker, and calls `resume` after `checkAfterMs`. No adapter sleeps.
 */
export type Step = Data.TaggedEnum<{
  Done: { readonly published: Published }
  Wait: {
    readonly ref: string
    /** "media": nothing is public yet. "post": the provider has committed the post. */
    readonly phase: "media" | "post"
    readonly checkAfterMs: number
    /** Absolute time after which the publisher stops checking. Only the first Wait of an attempt sets it. */
    readonly giveUpAt: number
  }
}>

export const Step = Data.taggedEnum<Step>()

export type Wait = Data.TaggedEnum.Value<Step, "Wait">

export const done = (published: Published): Step => Step.Done({ published })
export const wait = (w: Omit<Wait, "_tag">): Step => Step.Wait(w)

/** Waits before the first checks of a processing container; later checks use the network's own cap. */
const EARLY_CHECKS_MS = [3_000, 5_000, 10_000, 20_000, 40_000] as const

/**
 * How long to wait after `checks` status checks have already run (0 for the Wait that `publish` returns).
 * Each check is one read of the container's status, and publishing is gated on its answer, so asking early
 * costs a call, not a premature publish. Meta advises a check about once a minute, which the cap keeps for slow media.
 */
export const checkDelayMs = (checks: number, capMs: number) => Math.min(capMs, EARLY_CHECKS_MS[checks] ?? capMs)

export interface ResumeInput {
  /** Checks already made on this attempt: 1 for the first resume. */
  readonly checkCount: number
  readonly text: string
  readonly replyTo: ReplyTo | null
  readonly video: Video | null
  readonly credentials: Credentials
  readonly idempotencyKey: string
  /** The ref from the last Wait. */
  readonly ref: string
}

/** The provider refused the post; retrying the same request will not help. */
export class Rejected extends Data.TaggedError("Rejected")<{ readonly code: string; readonly message: string; readonly status?: number }> {}

/** The provider asked us to slow down. Nothing was published. */
export class RateLimited extends Data.TaggedError("RateLimited")<{ readonly retryAt: number | null; readonly message: string }> {}

/** The token is revoked or expired beyond refresh. The channel needs reconnecting. */
export class Unauthorized extends Data.TaggedError("Unauthorized")<{ readonly message: string }> {}

/** The request may have been applied: timeout, dropped connection, 5xx. Reconcile before retrying. */
export class Ambiguous extends Data.TaggedError("Ambiguous")<{ readonly message: string; readonly status?: number }> {}

export type PublishError = Rejected | RateLimited | Unauthorized | Ambiguous

export type Reconciled = Data.TaggedEnum<{
  Found: { readonly published: Published }
  Absent: {}
  Unknown: { readonly reason: string }
}>

export const Reconciled = Data.taggedEnum<Reconciled>()

/** `auth`: the provider refused the credentials, so the owner must connect again. `unreachable`: it could not answer (down, slow, rate-limiting), which says nothing about them. */
export type HealthResult = { readonly ok: true; readonly profile: Profile } | { readonly ok: false; readonly kind: "auth" | "unreachable"; readonly reason: string }

export const found = (published: Published): Reconciled => Reconciled.Found({ published })
export const ABSENT: Reconciled = Reconciled.Absent()
export const unknown = (reason: string): Reconciled => Reconciled.Unknown({ reason })
export const healthy = (profile: Profile): HealthResult => ({ ok: true, profile })
export const unhealthy = (reason: string): HealthResult => ({ ok: false, kind: "auth", reason })
export const unreachable = (reason: string): HealthResult => ({ ok: false, kind: "unreachable", reason })

/** The health answer for an error from the provider's account call: a refusal of the credentials is `auth`; a server error, a timeout or anything unclassified is `unreachable`. */
export const unhealthyBy = (e: { readonly message: string }): HealthResult => (e instanceof Unauthorized || e instanceof Rejected ? unhealthy(e.message) : unreachable(e.message))

/** One place a sign-in can post to: a Slack channel. */
export interface Destination {
  readonly id: string
  readonly name: string
  readonly isPrivate: boolean
}

/**
 * A network whose accounts connect by redirecting to the network's consent
 * page and back with a code (Threads, Instagram, TikTok, X). The worker keeps
 * the state, the redirect URI and a PKCE verifier; the adapter builds the URL
 * and trades the code for long-lived credentials and the account's profile.
 * Networks that use PKCE (X) send `codeChallenge` (S256) and `verifier`; the
 * others leave them out.
 */
export interface OAuthConnect {
  /**
   * A sign-in that reaches several places to post (a Slack workspace's channels): `exchange` answers the sign-in itself, and the
   * person picks which destinations become accounts. `account` is that destination's credentials and profile, from the sign-in's.
   */
  readonly destinations?: {
    readonly list: (signedIn: Credentials) => Effect.Effect<ReadonlyArray<Destination>, Rejected | RateLimited | Unauthorized | Ambiguous>
    readonly account: (signedIn: Credentials, destination: Destination) => { readonly stored: StoredCredentials; readonly profile: Profile }
  }
  readonly authorizeUrl: (o: { readonly state: string; readonly redirectUri: string; readonly codeChallenge: string }) => string
  readonly exchange: (o: { readonly code: string; readonly redirectUri: string; readonly verifier: string }) => Effect.Effect<
    { readonly stored: StoredCredentials; readonly profile: Profile },
    Rejected | RateLimited | Unauthorized | Ambiguous
  >
}

/** A server (Discord's guild) the person added PostJr's bot to, and one of its channels. */
export interface Server {
  readonly id: string
  readonly name: string
  readonly icon: string | null
}

export interface ServerChannel {
  readonly id: string
  readonly name: string
}

/**
 * A network whose accounts are the channels of a server the person added a bot to (Discord). The consent page adds the
 * bot and sends the browser back with a code that names the server; the owner then chooses channels, and each one
 * becomes an account. The person's own token is never kept.
 */
export interface ServerConnect {
  readonly authorizeUrl: (o: { readonly state: string; readonly redirectUri: string }) => string
  readonly join: (o: { readonly code: string; readonly redirectUri: string }) => Effect.Effect<Server, Rejected | RateLimited | Unauthorized | Ambiguous>
  /** The channels the bot can post in. */
  readonly channels: (serverId: string) => Effect.Effect<ReadonlyArray<ServerChannel>, Rejected | RateLimited | Unauthorized | Ambiguous>
  readonly account: (server: Server, channel: ServerChannel) => { readonly stored: StoredCredentials; readonly profile: Profile }
}

export interface Adapter {
  readonly network: Network
  readonly oauth?: OAuthConnect
  readonly server?: ServerConnect
  readonly publish: (input: PublishInput) => Effect.Effect<Step, PublishError>
  /** Asks the provider once whether the waiting work finished, and makes the final call if it did. Required when publish can Wait. */
  readonly resume?: (input: ResumeInput) => Effect.Effect<Step, PublishError>
  readonly reconcile: (input: ReconcileInput) => Effect.Effect<Reconciled>
  /** Deletes a published post. A post that is already gone counts as deleted, so a repeat is harmless. */
  readonly delete: (input: DeleteInput) => Effect.Effect<void, PublishError>
  /** Reads a published post's numbers. Only networks in ANALYTICS have it, and only for the metrics listed there. */
  readonly counts?: (input: CountsInput) => Effect.Effect<Counts, PublishError>
  /** Reads many posts in one request, for a network that bills each request or post read (X). Takes the place of `counts`. */
  readonly countsMany?: (input: CountsManyInput) => Effect.Effect<ReadonlyMap<string, Counts>, PublishError>
  /** How many ids one `countsMany` request takes; 100 when absent. */
  readonly countsManyLimit?: number
  /** Whether the credentials were granted what reading needs (TikTok's video.list and user.info.stats). Absent: they always were. */
  readonly canRead?: (credentials: Credentials) => boolean
  /** The id `countsMany` takes for a copy when it is not `externalId`; null for a copy with nothing to read (TikTok: no public video yet). */
  readonly readId?: (post: { readonly externalId: string; readonly externalUrl: string | null }) => string | null
  /** Ends the owner's grant at the network when they disconnect the account (YouTube). Best effort: it never fails the disconnect. */
  readonly revoke?: (credentials: Credentials) => Effect.Effect<void>
  readonly refresh?: (credentials: Credentials) => Effect.Effect<StoredCredentials, Unauthorized | Ambiguous | RateLimited>
  readonly health: (credentials: Credentials) => Effect.Effect<HealthResult>
  /** TikTok only: the account's posting options, which the composer shows before each post. */
  readonly creatorInfo?: (credentials: Credentials) => Effect.Effect<TikTokCreator, PublishError>
  /** Pinterest only: the account's boards, and the sections of `boardId` when given, read now for the composer's choice. */
  readonly boards?: (credentials: Credentials, boardId?: string) => Effect.Effect<PinterestBoards, PublishError>
  /** Reddit only: the subreddits the account follows and, for `subreddit`, its flair rules, which the composer shows before each post. */
  readonly redditOptions?: (credentials: Credentials, subreddit: string | undefined) => Effect.Effect<RedditOptions, PublishError>
}

export interface PinterestBoards {
  readonly boards: ReadonlyArray<{ readonly id: string; readonly name: string; readonly privacy: string }>
  readonly sections: ReadonlyArray<{ readonly id: string; readonly name: string }>
}
