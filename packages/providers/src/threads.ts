import { Effect, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  checkDelayMs,
  type Counts,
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
  unhealthyBy,
  unknown,
  wait,
} from "./adapter.ts"
import { UPLOAD_TIMEOUT_MS } from "./http.ts"
import { form, graph, isGone, PublishingLimit, quotaUsedUp, withQuery } from "./meta.ts"

/**
 * Threads, through Meta's Threads API (developers.facebook.com/docs/threads).
 * Posting is two calls: create a media container, then publish it. Media is
 * fetched by Threads from PostJr's expiring public links. Containers with
 * images or video process for a while, so the publisher waits and checks
 * (Meta advises about once a minute); text publishes at once.
 */
export interface ThreadsConfig {
  readonly appId: string
  readonly appSecret: string
  /** https://graph.threads.net, or the fake network's /threads in e2e. */
  readonly graphHost: string
  /** https://threads.net, where the consent page lives. */
  readonly authHost: string
  /** How often to check a processing container; e2e runs shorten it. */
  readonly checkMs?: number
  /** One timeout for every call, instead of the per-call defaults; e2e runs shorten it. */
  readonly timeoutMs?: number
}

const SCOPES = "threads_basic,threads_content_publish,threads_delete,threads_manage_replies,threads_manage_insights"

/** Slowest gap between checks of a media container: about once a minute, as Meta advises. */
const CHECK_MS = 60_000
const IMAGE_GIVE_UP_MS = 10 * 60_000
const VIDEO_GIVE_UP_MS = 30 * 60_000

/** A post is looked up in the account's recent posts this far back from the attempt. */
const RECONCILE_SLACK_MS = 60_000

type ThreadsCredentials = {
  readonly token: string
  readonly userId: string
  readonly username: string
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as ThreadsCredentials

/** What the publisher keeps between calls: the container to publish. */
interface Ref {
  readonly container: string
  readonly kind: "text" | "media"
}

/** What Threads answers, as far as this adapter reads it. */
const User = Schema.Struct({ id: Schema.String, username: Schema.String, name: Schema.optional(Schema.String), threads_profile_picture_url: Schema.optional(Schema.String) })
const Id = Schema.Struct({ id: Schema.String })
const Insights = Schema.Struct({ data: Schema.Array(Schema.Struct({ name: Schema.String, values: Schema.Array(Schema.Struct({ value: Schema.Finite })) })) })
const AccessToken = Schema.Struct({ access_token: Schema.String })
const LongToken = Schema.Struct({ access_token: Schema.String, expires_in: Schema.Finite })

export const threadsAdapter = (config: ThreadsConfig): Adapter => {
  const api = `${config.graphHost}/v1.0`
  const checkMs = config.checkMs ?? CHECK_MS

  const call = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init?: RequestInit, timeoutMs?: number) =>
    graph(schema, url, init, config.timeoutMs ?? timeoutMs)

  const me = (token: string) => call(User, withQuery(`${api}/me`, { fields: "id,username,name,threads_profile_picture_url", access_token: token }))

  const profileOf = (user: typeof User.Type): Profile => ({
    externalId: user.id,
    handle: `@${user.username}`,
    displayName: user.name ?? null,
    avatarUrl: user.threads_profile_picture_url ?? null,
  })

  /** A long-lived token (60 days) and when it expires. */
  const stored = (token: string, expiresIn: number, user: { id: string; username: string }): StoredCredentials => ({
    data: { token, userId: user.id, username: user.username } satisfies ThreadsCredentials,
    accessExpiresAt: Date.now() + expiresIn * 1000,
  })

  const container = (token: string, params: Readonly<Record<string, string | number | boolean | undefined>>) =>
    Effect.map(call(Id, `${api}/me/threads`, form({ ...params, access_token: token })), (r) => r.id)

  /** The URL of a published post; falls back to the profile, since the post is live either way. */
  const permalink = (token: string, mediaId: string, username: string) =>
    call(Schema.Struct({ permalink: Schema.optional(Schema.String) }), withQuery(`${api}/${mediaId}`, { fields: "permalink", access_token: token })).pipe(
      Effect.map((r) => r.permalink ?? `https://www.threads.net/@${username}`),
      Effect.orElseSucceed(() => `https://www.threads.net/@${username}`),
    )

  /** Checks the container once and publishes it when it is ready. The publish call is the risky one. */
  const publishWhenReady = (c: ThreadsCredentials, ref: Ref, giveUpAt: number, checks: number): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const status = yield* call(
        Schema.Struct({ status: Schema.optional(Schema.String), error_message: Schema.optional(Schema.String) }),
        withQuery(`${api}/${ref.container}`, { fields: "status,error_message", access_token: c.token }),
      )

      switch (status.status) {
        case "IN_PROGRESS":
          return wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs: checkDelayMs(checks, checkMs), giveUpAt })
        case "ERROR":
          return yield* new Rejected({ code: "processing_failed", message: `Threads could not process the media: ${status.error_message ?? "no reason given"}.` })
        case "EXPIRED":
          return yield* new Rejected({ code: "container_expired", message: "Threads discarded the post before it was published. Schedule it again." })
        case "PUBLISHED":
          // An earlier publish went through but its answer was lost.
          return yield* new Ambiguous({ message: "Threads already published this post; checking which one." })
        default: {
          const published = yield* call(Id, `${api}/me/threads_publish`, form({ creation_id: ref.container, access_token: c.token }), UPLOAD_TIMEOUT_MS)

          return done({ externalId: published.id, url: yield* permalink(c.token, published.id, c.username) })
        }
      }
    })

  return {
    network: "threads",

    oauth: {
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/oauth/authorize`, { client_id: config.appId, redirect_uri: redirectUri, scope: SCOPES, response_type: "code", state }),
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const short = yield* call(
            AccessToken,
            `${config.graphHost}/oauth/access_token`,
            form({ client_id: config.appId, client_secret: config.appSecret, grant_type: "authorization_code", redirect_uri: redirectUri, code: code.replace(/#_$/, "") }),
          )

          const long = yield* call(
            LongToken,
            withQuery(`${config.graphHost}/access_token`, { grant_type: "th_exchange_token", client_secret: config.appSecret, access_token: short.access_token }),
          )

          const user = yield* me(long.access_token)

          return { stored: stored(long.access_token, long.expires_in, user), profile: profileOf(user) }
        }),
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)
        const limit = yield* call(PublishingLimit, withQuery(`${api}/me/threads_publishing_limit`, { fields: "quota_usage,config", access_token: c.token }))

        if (quotaUsedUp(limit)) {
          return yield* new RateLimited({ retryAt: Date.now() + 60 * 60_000, message: "This Threads account used its posts for the last 24 hours." })
        }

        let id: string
        // A later part answers the part before it; a carousel's items carry no reply, its container does.
        const reply_to_id = input.replyTo?.parentId

        if (input.video) {
          id = yield* container(c.token, { media_type: "VIDEO", video_url: yield* input.video.publicUrl, alt_text: input.video.alt || undefined, text: input.text || undefined, reply_to_id })
        } else if (input.images.length === 1) {
          const image = input.images[0]!
          id = yield* container(c.token, { media_type: "IMAGE", image_url: yield* image.publicUrl, alt_text: image.alt || undefined, text: input.text || undefined, reply_to_id })
        } else if (input.images.length > 1) {
          const children = yield* Effect.forEach(input.images, (image) =>
            Effect.gen(function* () {
              return yield* container(c.token, { media_type: "IMAGE", image_url: yield* image.publicUrl, alt_text: image.alt || undefined, is_carousel_item: true })
            }),
          )

          id = yield* container(c.token, { media_type: "CAROUSEL", children: children.join(","), text: input.text || undefined, reply_to_id })
        } else {
          id = yield* container(c.token, { media_type: "TEXT", text: input.text, reply_to_id })
        }

        const ref: Ref = { container: id, kind: input.video || input.images.length > 0 ? "media" : "text" }
        yield* input.saveProviderRef(JSON.stringify(ref))

        // Meta's "wait about 30 seconds" is advice for publishing, which the status check already guards.
        if (input.video) return wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs: checkDelayMs(0, checkMs), giveUpAt: Date.now() + VIDEO_GIVE_UP_MS })

        // Text and image containers are often finished at once, which saves a round through the queue.
        return yield* publishWhenReady(c, ref, Date.now() + IMAGE_GIVE_UP_MS, 0)
      }),

    // The give-up time is set by the first Wait; later ones only need a value.
    // SAFETY: the ref is what publish wrote for this attempt with JSON.stringify(ref).
    resume: (input) => publishWhenReady(credentialsOf(input.credentials), JSON.parse(input.ref) as Ref, Date.now() + VIDEO_GIVE_UP_MS, input.checkCount),

    reconcile: (input) =>
      Effect.gen(function* () {
        if (!input.providerRef) return ABSENT
        const c = credentialsOf(input.credentials)
        // SAFETY: the ref is what publish wrote for this attempt with JSON.stringify(ref).
        const ref = JSON.parse(input.providerRef) as Ref
        const status = yield* call(Schema.Struct({ status: Schema.optional(Schema.String) }), withQuery(`${api}/${ref.container}`, { fields: "status", access_token: c.token }))

        // Only a published container went public.
        if (status.status !== "PUBLISHED") return ABSENT
        const since = Math.floor((input.startedAt - RECONCILE_SLACK_MS) / 1000)

        const recent = yield* call(
          Schema.Struct({ data: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, permalink: Schema.optional(Schema.String), text: Schema.optional(Schema.String) }))) }),
          withQuery(`${api}/me/threads`, { fields: "id,permalink,text,timestamp", since, access_token: c.token }),
        )

        const matches = (recent.data ?? []).filter((p) => (p.text ?? "") === input.text)

        if (matches.length === 1) {
          const post = matches[0]!

          return found({ externalId: post.id, url: post.permalink ?? `https://www.threads.net/@${c.username}` })
        }

        return unknown(matches.length === 0 ? "Threads published the post but it is not in the account's recent posts yet." : "Several recent Threads posts have the same text.")
      }).pipe(Effect.catch((e) => Effect.succeed(unknown(`Could not ask Threads: ${e.message}`)))),

    // One request per post: Threads insights have no batch form. A metric Threads leaves out stays absent.
    counts: (input) =>
      Effect.map(
        call(Insights, withQuery(`${api}/${input.externalId}/insights`, { metric: "views,likes,replies,reposts,quotes", access_token: credentialsOf(input.credentials).token })),
        (r) => {
          const metric = (name: string, key: keyof Counts) => {
            const value = r.data.find((m) => m.name === name)?.values[0]?.value

            return value === undefined ? {} : { [key]: value }
          }

          return { ...metric("views", "views"), ...metric("likes", "likes"), ...metric("replies", "replies"), ...metric("reposts", "reposts"), ...metric("quotes", "quotes") }
        },
      ),

    delete: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)
        yield* call(Schema.Unknown, withQuery(`${api}/${input.externalId}`, { access_token: c.token }), { method: "DELETE" })
      }).pipe(Effect.catchIf(isGone, () => Effect.void)),

    refresh: (credentials) =>
      Effect.gen(function* () {
        const c = credentialsOf(credentials)

        const refreshed = yield* call(
          LongToken,
          withQuery(`${config.graphHost}/refresh_access_token`, { grant_type: "th_refresh_token", access_token: c.token }),
        ).pipe(
          // Meta refuses tokens younger than a day; that is not a broken channel.
          Effect.catchTag("Rejected", (e) => Effect.fail(new Ambiguous({ message: e.message }))),
        )

        return stored(refreshed.access_token, refreshed.expires_in, { id: c.userId, username: c.username })
      }),

    health: (credentials) =>
      me(credentialsOf(credentials).token).pipe(
        Effect.map((user) => healthy(profileOf(user))),
        Effect.catch((e) => Effect.succeed(unhealthyBy(e))),
      ),
  }
}
