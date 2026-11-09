import type { Network, PostSettings, TikTokCreator } from "@j-post/domain/networks"
import { Data, Effect } from "effect"

/** Opaque per-network credential data. The worker encrypts it; adapters read and return it. */
export type Credentials = Readonly<Record<string, unknown>>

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
}

/**
 * An image, read on demand. Networks J-Post uploads to (Bluesky, Mastodon)
 * read the bytes, with location stripped; networks that fetch media
 * themselves (Threads, Instagram, TikTok) take `publicUrl`, an expiring link
 * that must never be stored or logged.
 */
export interface Image {
  readonly read: Effect.Effect<Uint8Array<ArrayBuffer>>
  readonly publicUrl: Effect.Effect<string>
  readonly mime: string
  readonly alt: string
  readonly width: number
  readonly height: number
}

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

export interface PublishInput {
  readonly text: string
  readonly images: ReadonlyArray<Image>
  /** A post carries images or one video, never both. */
  readonly video: Video | null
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
}

/**
 * The provider accepted the work but finishes it later (Meta containers,
 * Mastodon media processing, video jobs). The publisher stores `ref`, frees
 * the worker, and calls `resume` after `checkAfterMs`. No adapter sleeps.
 */
export interface Wait {
  readonly _tag: "Wait"
  readonly ref: string
  /** "media": nothing is public yet. "post": the provider has committed the post. */
  readonly phase: "media" | "post"
  readonly checkAfterMs: number
  /** Absolute time after which the publisher stops checking. Only the first Wait of an attempt sets it. */
  readonly giveUpAt: number
}

export type Step = { readonly _tag: "Done"; readonly published: Published } | Wait

export const done = (published: Published): Step => ({ _tag: "Done", published })
export const wait = (w: Omit<Wait, "_tag">): Step => ({ _tag: "Wait", ...w })

export interface ResumeInput {
  readonly text: string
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

export type Reconciled =
  | { readonly _tag: "Found"; readonly published: Published }
  | { readonly _tag: "Absent" }
  | { readonly _tag: "Unknown"; readonly reason: string }

export type HealthResult = { readonly ok: true; readonly profile: Profile } | { readonly ok: false; readonly reason: string }

export const found = (published: Published): Reconciled => ({ _tag: "Found", published })
export const ABSENT: Reconciled = { _tag: "Absent" }
export const unknown = (reason: string): Reconciled => ({ _tag: "Unknown", reason })
export const healthy = (profile: Profile): HealthResult => ({ ok: true, profile })
export const unhealthy = (reason: string): HealthResult => ({ ok: false, reason })

/**
 * A network whose accounts connect by redirecting to the network's consent
 * page and back with a code (Threads, Instagram, TikTok, X). The worker keeps
 * the state, the redirect URI and a PKCE verifier; the adapter builds the URL
 * and trades the code for long-lived credentials and the account's profile.
 * Networks that use PKCE (X) send `codeChallenge` (S256) and `verifier`; the
 * others leave them out.
 */
export interface OAuthConnect {
  readonly authorizeUrl: (o: { readonly state: string; readonly redirectUri: string; readonly codeChallenge: string }) => string
  readonly exchange: (o: { readonly code: string; readonly redirectUri: string; readonly verifier: string }) => Effect.Effect<
    { readonly stored: StoredCredentials; readonly profile: Profile },
    Rejected | RateLimited | Unauthorized | Ambiguous
  >
}

export interface Adapter {
  readonly network: Network
  readonly oauth?: OAuthConnect
  readonly publish: (input: PublishInput) => Effect.Effect<Step, PublishError>
  /** Asks the provider once whether the waiting work finished, and makes the final call if it did. Required when publish can Wait. */
  readonly resume?: (input: ResumeInput) => Effect.Effect<Step, PublishError>
  readonly reconcile: (input: ReconcileInput) => Effect.Effect<Reconciled>
  /** Deletes a published post. A post that is already gone counts as deleted, so a repeat is harmless. */
  readonly delete: (input: DeleteInput) => Effect.Effect<void, PublishError>
  readonly refresh?: (credentials: Credentials) => Effect.Effect<StoredCredentials, Unauthorized | Ambiguous | RateLimited>
  readonly health: (credentials: Credentials) => Effect.Effect<HealthResult>
  /** TikTok only: the account's posting options, which the composer shows before each post. */
  readonly creatorInfo?: (credentials: Credentials) => Effect.Effect<TikTokCreator, PublishError>
}
