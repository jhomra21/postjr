import { Effect, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  type Credentials,
  done,
  found,
  healthy,
  type Profile,
  type PublishError,
  RateLimited,
  Rejected,
  type Step,
  type StoredCredentials,
  unhealthy,
  unknown,
  wait,
} from "./adapter.ts"
import { UPLOAD_TIMEOUT_MS } from "./http.ts"
import { cannotDeleteMessage } from "@postjr/domain/networks"
import { form, graph, PublishingLimit, quotaUsedUp, withoutLinks, withQuery } from "./meta.ts"

/**
 * Instagram, through the Instagram API with Instagram Login (Business Login
 * for Instagram, developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login).
 * The owner signs in with Instagram, with no Facebook Page involved, and
 * PostJr keeps the long-lived Instagram user token. Meta's delete call exists
 * only for Facebook Login, so Instagram copies are deleted in Instagram.
 * Posting is two calls, as on Threads: create a media container, which
 * Instagram fills from PostJr's expiring public links, then publish it once
 * it is FINISHED.
 */
export interface InstagramConfig {
  /** The Instagram app's id and secret (App Dashboard > Instagram > API setup with Instagram login > Business login settings). */
  readonly appId: string
  readonly appSecret: string
  /** https://graph.instagram.com, or the fake network's /instagram in e2e. */
  readonly graphHost: string
  /** https://api.instagram.com, where the authorization code is traded. */
  readonly apiHost: string
  /** https://www.instagram.com, where the consent page lives. */
  readonly authHost: string
  /** How often to check a processing container; e2e runs shorten it. */
  readonly checkMs?: number
  /** One timeout for every call, instead of the per-call defaults; e2e runs shorten it. */
  readonly timeoutMs?: number
}

const VERSION = "v27.0"

const SCOPES = "instagram_business_basic,instagram_business_content_publish"

/** Containers are checked about once a minute, as Meta advises. */
const CHECK_MS = 60_000
const IMAGE_GIVE_UP_MS = 10 * 60_000
const VIDEO_GIVE_UP_MS = 30 * 60_000

/** A post is looked up in the account's recent posts this far back from the attempt. */
const RECONCILE_SLACK_MS = 60_000

/** media_publish's "the media is not ready for publishing" (code 9007): check again later. */
const NOT_READY = "2207027"

type InstagramCredentials = {
  readonly token: string
  readonly username: string
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as InstagramCredentials

/** What the publisher keeps between calls: the container to publish. */
interface Ref {
  readonly container: string
}

/** What Instagram answers, as far as this adapter reads it. */
const IgUser = Schema.Struct({ id: Schema.String, username: Schema.String, name: Schema.optional(Schema.String), profile_picture_url: Schema.optional(Schema.String) })
const Id = Schema.Struct({ id: Schema.String })
const AccessToken = Schema.Struct({ access_token: Schema.String })
const LongToken = Schema.Struct({ access_token: Schema.String, expires_in: Schema.Finite })

/** The app-scoped id is the channel's external id: it is the user id Meta's deauthorize and data-deletion callbacks sign. */
const profileOf = (user: typeof IgUser.Type): Profile => ({
  externalId: user.id,
  handle: `@${user.username}`,
  displayName: user.name ?? null,
  avatarUrl: user.profile_picture_url ?? null,
})

const profileUrl = (username: string) => `https://www.instagram.com/${username}/`

export const instagramAdapter = (config: InstagramConfig): Adapter => {
  const api = `${config.graphHost}/${VERSION}`
  const checkMs = config.checkMs ?? CHECK_MS

  const call = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init?: RequestInit, timeoutMs?: number) =>
    graph(schema, url, init, config.timeoutMs ?? timeoutMs)

  /** `me` is the account the token belongs to, so no id besides the app-scoped one is kept. */
  const me = (token: string) => call(IgUser, withQuery(`${api}/me`, { fields: "id,username,name,profile_picture_url", access_token: token }))

  /** A token for 60 days: the short-lived one traded for a long-lived one, or a long-lived one refreshed (at least 24 hours old, not expired). */
  const longLived = (token: string) =>
    call(LongToken, withQuery(`${config.graphHost}/access_token`, { grant_type: "ig_exchange_token", client_secret: config.appSecret, access_token: token }))

  const refreshed = (token: string) =>
    call(LongToken, withQuery(`${config.graphHost}/refresh_access_token`, { grant_type: "ig_refresh_token", access_token: token }))

  const stored = (long: typeof LongToken.Type, username: string): StoredCredentials => ({
    data: { token: long.access_token, username } satisfies InstagramCredentials,
    accessExpiresAt: Date.now() + long.expires_in * 1000,
  })

  const container = (c: InstagramCredentials, params: Readonly<Record<string, string | number | boolean | undefined>>) =>
    Effect.map(call(Id, `${api}/me/media`, form({ ...params, access_token: c.token })), (r) => r.id)

  /** The URL of a published post; falls back to the profile, since the post is live either way. */
  const permalink = (c: InstagramCredentials, mediaId: string) =>
    call(Schema.Struct({ permalink: Schema.optional(Schema.String) }), withQuery(`${api}/${mediaId}`, { fields: "permalink", access_token: c.token })).pipe(
      Effect.map((r) => r.permalink ?? profileUrl(c.username)),
      Effect.orElseSucceed(() => profileUrl(c.username)),
    )

  /**
   * Checks the container once and publishes it when it is FINISHED. Unlike
   * Threads, any other state waits: Instagram publishes only finished
   * containers. The publish call is the risky one.
   */
  const publishWhenReady = (c: InstagramCredentials, ref: Ref, giveUpAt: number): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const later = wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs: checkMs, giveUpAt })

      const status = yield* call(
        Schema.Struct({ status_code: Schema.optional(Schema.String), status: Schema.optional(Schema.String) }),
        withQuery(`${api}/${ref.container}`, { fields: "status_code,status", access_token: c.token }),
      )

      switch (status.status_code) {
        case "FINISHED": {
          const published = yield* call(Id, `${api}/me/media_publish`, form({ creation_id: ref.container, access_token: c.token }), UPLOAD_TIMEOUT_MS).pipe(
            Effect.catchIf((e) => e instanceof Rejected && e.code === NOT_READY, () => Effect.succeed(null)),
          )

          // Meta may add config_issue (a caption or tag that did not attach); the post is live, so it is done.
          return published ? done({ externalId: published.id, url: yield* permalink(c, published.id) }) : later
        }

        case "ERROR":
          return yield* new Rejected({ code: "processing_failed", message: `Instagram could not process the media: ${withoutLinks(status.status ?? "no reason given")}.` })
        case "EXPIRED":
          return yield* new Rejected({ code: "container_expired", message: "Instagram discarded the post before it was published. Schedule it again." })
        case "PUBLISHED":
          // An earlier publish went through but its answer was lost.
          return yield* new Ambiguous({ message: "Instagram already published this post; checking which one." })
        default:
          return later
      }
    })

  return {
    network: "instagram",

    oauth: {
      // response_type=code keeps the token off the browser.
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/oauth/authorize`, { client_id: config.appId, redirect_uri: redirectUri, scope: SCOPES, response_type: "code", state }),
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const short = yield* call(
            AccessToken,
            `${config.apiHost}/oauth/access_token`,
            form({ client_id: config.appId, client_secret: config.appSecret, grant_type: "authorization_code", redirect_uri: redirectUri, code: code.replace(/#_$/, "") }),
          )

          const long = yield* longLived(short.access_token)
          const profile = yield* me(long.access_token)

          return { stored: stored(long, profile.username), profile: profileOf(profile) }
        }),
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)
        const limit = yield* call(PublishingLimit, withQuery(`${api}/me/content_publishing_limit`, { fields: "quota_usage,config", access_token: c.token }))

        if (quotaUsedUp(limit)) {
          return yield* new RateLimited({ retryAt: Date.now() + 60 * 60_000, message: "This Instagram account used its posts for the last 24 hours." })
        }

        const caption = input.text || undefined
        let id: string

        if (input.video) {
          // A Reel, shown in the feed too. Instagram takes no alt text for Reels.
          id = yield* container(c, { media_type: "REELS", video_url: yield* input.video.publicUrl, caption, share_to_feed: true })
        } else if (input.images.length === 1) {
          const image = input.images[0]!
          id = yield* container(c, { image_url: yield* image.publicUrl, alt_text: image.alt || undefined, caption })
        } else if (input.images.length > 1) {
          // Carousel items take no caption; the carousel carries it.
          const children = yield* Effect.forEach(input.images, (image) =>
            Effect.flatMap(image.publicUrl, (url) => container(c, { image_url: url, alt_text: image.alt || undefined, is_carousel_item: true })),
          )

          id = yield* container(c, { media_type: "CAROUSEL", children: children.join(","), caption })
        } else {
          return yield* new Rejected({ code: "media_required", message: "Instagram needs an image or a video." })
        }

        const ref: Ref = { container: id }
        yield* input.saveProviderRef(JSON.stringify(ref))

        if (input.video) return wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs: checkMs / 2, giveUpAt: Date.now() + VIDEO_GIVE_UP_MS })

        // Image containers are usually finished at once, which saves a round through the queue.
        return yield* publishWhenReady(c, ref, Date.now() + IMAGE_GIVE_UP_MS)
      }),

    // The give-up time is set by the first Wait; later ones only need a value.
    // SAFETY: the ref is what publish wrote for this attempt with JSON.stringify(ref).
    resume: (input) => publishWhenReady(credentialsOf(input.credentials), JSON.parse(input.ref) as Ref, Date.now() + VIDEO_GIVE_UP_MS),

    reconcile: (input) =>
      Effect.gen(function* () {
        if (!input.providerRef) return ABSENT
        const c = credentialsOf(input.credentials)
        // SAFETY: the ref is what publish wrote for this attempt with JSON.stringify(ref).
        const ref = JSON.parse(input.providerRef) as Ref
        const status = yield* call(Schema.Struct({ status_code: Schema.optional(Schema.String) }), withQuery(`${api}/${ref.container}`, { fields: "status_code", access_token: c.token }))

        // Only a published container went public.
        if (status.status_code !== "PUBLISHED") return ABSENT
        const since = Math.floor((input.startedAt - RECONCILE_SLACK_MS) / 1000)

        const recent = yield* call(
          Schema.Struct({ data: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, permalink: Schema.optional(Schema.String), caption: Schema.optional(Schema.String) }))) }),
          withQuery(`${api}/me/media`, { fields: "id,caption,permalink,timestamp", since, access_token: c.token }),
        )

        const matches = (recent.data ?? []).filter((p) => (p.caption ?? "") === input.text)

        if (matches.length === 1) {
          const post = matches[0]!

          return found({ externalId: post.id, url: post.permalink ?? profileUrl(c.username) })
        }

        return unknown(matches.length === 0 ? "Instagram published the post but it is not in the account's recent posts yet." : "Several recent Instagram posts have the same caption.")
      }).pipe(Effect.catch((e) => Effect.succeed(unknown(`Could not ask Instagram: ${e.message}`)))),

    // Never called: the API refuses to delete copies on networks in CANNOT_DELETE.
    delete: () => Effect.fail(new Rejected({ code: "delete_unsupported", message: cannotDeleteMessage("instagram") })),

    refresh: (credentials) =>
      Effect.gen(function* () {
        const { token, username } = credentialsOf(credentials)

        const long = yield* refreshed(token).pipe(
          // A refusal (a token under 24 hours old, say) is not a broken channel: the current token works until it expires.
          Effect.catchTag("Rejected", (e) => Effect.fail(new Ambiguous({ message: e.message }))),
        )

        return stored(long, username)
      }),

    health: (credentials) => {
      const c = credentialsOf(credentials)

      return me(c.token).pipe(
        Effect.map((u) => healthy(profileOf(u))),
        Effect.catch((e) => Effect.succeed(unhealthy(e.message))),
      )
    },
  }
}
