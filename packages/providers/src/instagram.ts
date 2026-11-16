import { Effect, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  checkDelayMs,
  type Credentials,
  done,
  found,
  healthy,
  type Profile,
  type PublishError,
  RateLimited,
  Rejected,
  type Step,
  unhealthyBy,
  unknown,
  wait,
} from "./adapter.ts"
import { UPLOAD_TIMEOUT_MS } from "./http.ts"
import { cannotDeleteMessage } from "@postjr/domain/networks"
import { form, graph, PublishingLimit, quotaUsedUp, withoutLinks, withQuery } from "./meta.ts"

/**
 * Instagram, through the Instagram API with Unified Login
 * (developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login).
 * The owner signs in with Instagram or Facebook, picks a business portfolio
 * and one Instagram professional account, and needs no Facebook Page. The
 * login configuration (a Facebook Login for Business one, see `configId`)
 * makes the code trade for a Business Integration System User token, which
 * belongs to the portfolio, and the account is found through
 * /me/assigned_instagram_accounts. Meta's delete call is documented for
 * Facebook Login only, so Instagram copies are deleted in Instagram.
 * Posting is two calls, as on Threads: create a media container, which
 * Instagram fills from PostJr's expiring public links, then publish it once
 * it is FINISHED.
 */
export interface InstagramConfig {
  /** The Meta app's own id and secret (App settings > Basic), not an "Instagram app ID". */
  readonly appId: string
  readonly appSecret: string
  /** The Unified Login configuration. It, not a scope list, sets the permissions, assets and token type. */
  readonly configId: string
  /** https://graph.facebook.com, or the fake network's /instagram in e2e. */
  readonly graphHost: string
  /** https://www.facebook.com, where the login dialog lives. */
  readonly authHost: string
  /** How often to check a processing container; e2e runs shorten it. */
  readonly checkMs?: number
  /** One timeout for every call, instead of the per-call defaults; e2e runs shorten it. */
  readonly timeoutMs?: number
}

const VERSION = "v27.0"

/** Slowest gap between checks of a container: about once a minute, as Meta advises. */
const CHECK_MS = 60_000
const IMAGE_GIVE_UP_MS = 10 * 60_000
const VIDEO_GIVE_UP_MS = 30 * 60_000

/** A post is looked up in the account's recent posts this far back from the attempt. */
const RECONCILE_SLACK_MS = 60_000

/** media_publish's "the media is not ready for publishing" (code 9007): check again later. */
const NOT_READY = "2207027"

type InstagramCredentials = {
  readonly token: string
  readonly igUserId: string
  readonly username: string
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as InstagramCredentials

/** What the publisher keeps between calls: the container to publish. */
interface Ref {
  readonly container: string
}

/** A carousel with videos: its items' containers, made first. The carousel container waits until every video in `videos` is processed. */
interface ItemsRef {
  readonly items: ReadonlyArray<string>
  readonly videos: ReadonlyArray<string>
}

/** What Instagram answers, as far as this adapter reads it. */
const IgUser = Schema.Struct({ id: Schema.String, username: Schema.String, name: Schema.optional(Schema.String), profile_picture_url: Schema.optional(Schema.String), followers_count: Schema.optional(Schema.Finite) })
const Id = Schema.Struct({ id: Schema.String })

/** A system-user token may carry no expiry, depending on the configuration. */
const Token = Schema.Struct({ access_token: Schema.String, expires_in: Schema.optional(Schema.Finite) })

const profileOf = (user: typeof IgUser.Type): Profile => ({
  externalId: user.id,
  handle: `@${user.username}`,
  displayName: user.name ?? null,
  avatarUrl: user.profile_picture_url ?? null,
  ...(user.followers_count !== undefined && { followers: user.followers_count }),
})

const profileUrl = (username: string) => `https://www.instagram.com/${username}/`

export const instagramAdapter = (config: InstagramConfig): Adapter => {
  const api = `${config.graphHost}/${VERSION}`
  const checkMs = config.checkMs ?? CHECK_MS

  const call = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init?: RequestInit, timeoutMs?: number) =>
    graph(schema, url, init, config.timeoutMs ?? timeoutMs)

  const user = (token: string, igUserId: string) =>
    call(IgUser, withQuery(`${api}/${igUserId}`, { fields: "id,username,name,profile_picture_url,followers_count", access_token: token }))

  const container = (c: InstagramCredentials, params: Readonly<Record<string, string | number | boolean | undefined>>) =>
    Effect.map(call(Id, `${api}/${c.igUserId}/media`, form({ ...params, access_token: c.token })), (r) => r.id)

  /** The URL of a published post; falls back to the profile, since the post is live either way. */
  const permalink = (c: InstagramCredentials, mediaId: string) =>
    call(Schema.Struct({ permalink: Schema.optional(Schema.String) }), withQuery(`${api}/${mediaId}`, { fields: "permalink", access_token: c.token })).pipe(
      Effect.map((r) => r.permalink ?? profileUrl(c.username)),
      Effect.orElseSucceed(() => profileUrl(c.username)),
    )

  /**
   * A later part: a comment on the first post (`rootId`), so the comments read in order. Meta answers a missing
   * instagram_manage_comments with a permission error (code 10 or 200-299), which is no sign the sign-in is broken,
   * so it is a refusal that names the permission instead of a request to reconnect.
   */
  const commentOn = (c: InstagramCredentials, mediaId: string, text: string) =>
    Effect.gen(function* () {
      const made = yield* call(Id, `${api}/${mediaId}/comments`, form({ message: text, access_token: c.token }), UPLOAD_TIMEOUT_MS)

      return done({ externalId: made.id, url: yield* permalink(c, mediaId) })
    }).pipe(
      Effect.catchTag("Unauthorized", () =>
        Effect.fail(new Rejected({ code: "comments_not_allowed", message: "Instagram did not let PostJr comment. The Instagram login configuration needs instagram_manage_comments; add it, then connect the account again." })),
      ),
    )

  /**
   * Checks the container once and publishes it when it is FINISHED. Unlike
   * Threads, any other state waits: Instagram publishes only finished
   * containers. The publish call is the risky one.
   */
  const publishWhenReady = (c: InstagramCredentials, ref: Ref, giveUpAt: number, checks: number): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const later = wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs: checkDelayMs(checks, checkMs), giveUpAt })

      const status = yield* call(
        Schema.Struct({ status_code: Schema.optional(Schema.String), status: Schema.optional(Schema.String) }),
        withQuery(`${api}/${ref.container}`, { fields: "status_code,status", access_token: c.token }),
      )

      switch (status.status_code) {
        case "FINISHED": {
          const published = yield* call(Id, `${api}/${c.igUserId}/media_publish`, form({ creation_id: ref.container, access_token: c.token }), UPLOAD_TIMEOUT_MS).pipe(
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

  /**
   * Instagram makes a carousel only from items it has finished, so the carousel container comes after the videos are
   * processed. Checks the videos once; when all are FINISHED it makes the carousel container and waits for it, and
   * publishing is left to the next check so the stored ref always names the container a publish call may reach.
   */
  const carouselWhenReady = (c: InstagramCredentials, ref: ItemsRef, caption: string | undefined, giveUpAt: number, checks: number): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const states = yield* Effect.forEach(ref.videos, (id) =>
        call(Schema.Struct({ status_code: Schema.optional(Schema.String), status: Schema.optional(Schema.String) }), withQuery(`${api}/${id}`, { fields: "status_code,status", access_token: c.token })),
      )

      for (const state of states) {
        if (state.status_code === "ERROR") {
          return yield* new Rejected({ code: "processing_failed", message: `Instagram could not process a video: ${withoutLinks(state.status ?? "no reason given")}.` })
        }

        if (state.status_code === "EXPIRED") return yield* new Rejected({ code: "container_expired", message: "Instagram discarded the post before it was published. Schedule it again." })
      }

      if (states.some((state) => state.status_code !== "FINISHED")) {
        return wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs: checkDelayMs(checks, checkMs), giveUpAt })
      }

      const carousel: Ref = { container: yield* container(c, { media_type: "CAROUSEL", children: ref.items.join(","), caption }) }

      return wait({ ref: JSON.stringify(carousel), phase: "media", checkAfterMs: checkDelayMs(0, checkMs), giveUpAt })
    })

  return {
    network: "instagram",

    oauth: {
      // A system-user token needs response_type=code. prompt=login shows both the Instagram and the Facebook login, even to someone already signed in to Facebook.
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/dialog/oauth`, { client_id: config.appId, redirect_uri: redirectUri, state, response_type: "code", config_id: config.configId, prompt: "login" }),
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const token = yield* call(Token, withQuery(`${api}/oauth/access_token`, { client_id: config.appId, client_secret: config.appSecret, redirect_uri: redirectUri, code }))

          // With this token `/me` is the system user, not the Instagram account; the accounts the person shared are listed separately.
          const shared = yield* call(
            Schema.Struct({ data: Schema.optional(Schema.Array(IgUser)) }),
            withQuery(`${api}/me/assigned_instagram_accounts`, { fields: "id,username,name,profile_picture_url", access_token: token.access_token }),
          )

          const accounts = shared.data ?? []

          if (accounts.length === 0) {
            return yield* new Rejected({ code: "no_instagram_account", message: "Instagram shared no professional account. Choose a Business or Creator account in the dialog, then connect again." })
          }

          // Connecting one account per sign-in needs no picker and never guesses which account was meant.
          if (accounts.length > 1) {
            return yield* new Rejected({ code: "several_instagram_accounts", message: `You shared ${accounts.length} Instagram accounts. Connect again and choose only one in the dialog.` })
          }

          const account = accounts[0]!
          // Meta's deauthorize and data-deletion callbacks name this app-scoped id, not the Instagram account.
          const owner = yield* call(Id, withQuery(`${api}/me`, { fields: "id", access_token: token.access_token }))

          return {
            stored: {
              data: { token: token.access_token, igUserId: account.id, username: account.username } satisfies InstagramCredentials,
              accessExpiresAt: token.expires_in === undefined ? null : Date.now() + token.expires_in * 1000,
            },
            profile: { ...profileOf(account), metaUserId: owner.id },
          }
        }),
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)

        // Comments are not posts, so they do not count against the publishing quota.
        if (input.replyTo) return yield* commentOn(c, input.replyTo.rootId, input.text)
        const limit = yield* call(PublishingLimit, withQuery(`${api}/${c.igUserId}/content_publishing_limit`, { fields: "quota_usage,config", access_token: c.token }))

        if (quotaUsedUp(limit)) {
          return yield* new RateLimited({ retryAt: Date.now() + 60 * 60_000, message: "This Instagram account used its posts for the last 24 hours." })
        }

        const caption = input.text || undefined
        let id: string

        if (input.mixed && input.mixed.length > 0) {
          // Images and videos in one carousel: a video item is a VIDEO container (a Reel cannot join a carousel) and takes no alt text.
          const items = yield* Effect.forEach(input.mixed, (item) =>
            item.kind === "image"
              ? Effect.flatMap(item.image.publicUrl, (url) => container(c, { image_url: url, alt_text: item.image.alt || undefined, is_carousel_item: true }))
              : Effect.flatMap(item.video.publicUrl, (url) => container(c, { media_type: "VIDEO", video_url: url, is_carousel_item: true })),
          )

          const pending: ItemsRef = { items, videos: input.mixed.flatMap((item, i) => (item.kind === "video" ? [items[i]!] : [])) }
          yield* input.saveProviderRef(JSON.stringify(pending))

          return wait({ ref: JSON.stringify(pending), phase: "media", checkAfterMs: checkDelayMs(0, checkMs), giveUpAt: Date.now() + VIDEO_GIVE_UP_MS })
        }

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

        if (input.video) return wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs: checkDelayMs(0, checkMs), giveUpAt: Date.now() + VIDEO_GIVE_UP_MS })

        // Image containers are usually finished at once, which saves a round through the queue.
        return yield* publishWhenReady(c, ref, Date.now() + IMAGE_GIVE_UP_MS, 0)
      }),

    // The give-up time is set by the first Wait; later ones only need a value.
    resume: (input) => {
      const c = credentialsOf(input.credentials)
      // SAFETY: the ref is what publish or an earlier resume wrote for this attempt with JSON.stringify.
      const ref = JSON.parse(input.ref) as Ref | ItemsRef

      return "items" in ref
        ? carouselWhenReady(c, ref, input.text || undefined, Date.now() + VIDEO_GIVE_UP_MS, input.checkCount)
        : publishWhenReady(c, ref, Date.now() + VIDEO_GIVE_UP_MS, input.checkCount)
    },

    reconcile: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)

        // A comment has no container: look for it among the first post's comments.
        if (input.replyTo) {
          const comments = yield* call(
            Schema.Struct({ data: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.optional(Schema.String) }))) }),
            withQuery(`${api}/${input.replyTo.rootId}/comments`, { fields: "id,text", access_token: c.token }),
          )

          const matches = (comments.data ?? []).filter((m) => (m.text ?? "") === input.text)

          if (matches.length === 0) return ABSENT

          if (matches.length > 1) return unknown("Several comments on the post have the same text.")

          return found({ externalId: matches[0]!.id, url: yield* permalink(c, input.replyTo.rootId) })
        }

        if (!input.providerRef) return ABSENT
        // SAFETY: the ref is what publish wrote for this attempt with JSON.stringify(ref).
        const ref = JSON.parse(input.providerRef) as Ref | ItemsRef

        // A carousel container that was never made published nothing.
        if ("items" in ref) return ABSENT
        const status = yield* call(Schema.Struct({ status_code: Schema.optional(Schema.String) }), withQuery(`${api}/${ref.container}`, { fields: "status_code", access_token: c.token }))

        // Only a published container went public.
        if (status.status_code !== "PUBLISHED") return ABSENT
        const since = Math.floor((input.startedAt - RECONCILE_SLACK_MS) / 1000)

        const recent = yield* call(
          Schema.Struct({ data: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, permalink: Schema.optional(Schema.String), caption: Schema.optional(Schema.String) }))) }),
          withQuery(`${api}/${c.igUserId}/media`, { fields: "id,caption,permalink,timestamp", since, access_token: c.token }),
        )

        const matches = (recent.data ?? []).filter((p) => (p.caption ?? "") === input.text)

        if (matches.length === 1) {
          const post = matches[0]!

          return found({ externalId: post.id, url: post.permalink ?? profileUrl(c.username) })
        }

        return unknown(matches.length === 0 ? "Instagram published the post but it is not in the account's recent posts yet." : "Several recent Instagram posts have the same caption.")
      }).pipe(Effect.catch((e) => Effect.succeed(unknown(`Could not ask Instagram: ${e.message}`)))),

    // like_count and comments_count are fields of the media object, read with the login configuration's instagram permissions.
    counts: (input) =>
      Effect.map(
        call(Schema.Struct({ like_count: Schema.optional(Schema.Finite), comments_count: Schema.optional(Schema.Finite) }), withQuery(`${api}/${input.externalId}`, { fields: "like_count,comments_count", access_token: credentialsOf(input.credentials).token })),
        (r) => ({
          ...(r.like_count !== undefined && { likes: r.like_count }),
          ...(r.comments_count !== undefined && { replies: r.comments_count }),
        }),
      ),

    // Never called: the API refuses to delete copies on networks in CANNOT_DELETE.
    delete: () => Effect.fail(new Rejected({ code: "delete_unsupported", message: cannotDeleteMessage("instagram") })),

    // No refresh: a system-user token is meant not to expire, and Meta's management call for the 60-day variant needs business_management.
    health: (credentials) => {
      const c = credentialsOf(credentials)

      return user(c.token, c.igUserId).pipe(
        Effect.map((u) => healthy(profileOf(u))),
        Effect.catch((e) => Effect.succeed(unhealthyBy(e))),
      )
    },
  }
}
