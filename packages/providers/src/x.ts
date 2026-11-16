import { xWithoutLinks } from "@postjr/domain/text"
import { Effect, Predicate, Result, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  type Credentials,
  done,
  found,
  healthy,
  type Image,
  type JsonValue,
  type Profile,
  type PublishError,
  type Published,
  RateLimited,
  Rejected,
  type Step,
  type StoredCredentials,
  Unauthorized,
  unhealthyBy,
  unknown,
  type Video,
  wait,
} from "./adapter.ts"
import { decoded, multipartFile, parse, send, UPLOAD_TIMEOUT_MS } from "./http.ts"
import { withQuery } from "./meta.ts"

/**
 * X, through the X API v2 with OAuth 2.0 user tokens (docs.x.com). Connect is
 * the authorization code flow with PKCE for a confidential client. Images go
 * up in one request each, alt text through media metadata; a video goes in
 * segments piped from R2 ranges, one per queue message, then finalize and
 * processing checks. The post itself is one POST /2/tweets, which X offers
 * no idempotency key for, so a lost answer is settled from the account's
 * recent posts. Every post spends the owner's pay-per-use credits.
 */
export interface XConfig {
  readonly clientId: string
  readonly clientSecret: string
  /** https://api.x.com, or the fake network's /x in e2e. */
  readonly apiHost: string
  /** https://x.com, where the consent page lives. */
  readonly authHost: string
  /** How long to wait before trying a segment again or looking for a post whose answer was lost; e2e runs shorten it. */
  readonly checkMs?: number
  /** One timeout for every call, uploads included; e2e runs shorten it. */
  readonly timeoutMs?: number
  /** Bytes per appended segment; e2e runs scale it down. */
  readonly segmentBytes?: number
}

const SCOPES = "tweet.read tweet.write users.read offline.access media.write"

/** Without these, PostJr cannot post, upload media or refresh the 2-hour token. */
const REQUIRED_SCOPES = ["tweet.write", "media.write", "offline.access"]
const CHECK_MS = 30_000

/**
 * 4 MiB, the size X's own examples send: under its "5 MB" guidance whichever
 * MB it means, and its server takes up to 8 MB. A VIDEO_TARGET video takes
 * 23 segments, one queue message each.
 */
const SEGMENT_BYTES = 4 * 1024 * 1024

/** A video attempt stops this long after initialize; X keeps the upload for 24 hours. */
const VIDEO_GIVE_UP_MS = 60 * 60_000

/** A post whose answer was lost is looked for within this long. */
const SENT_GIVE_UP_MS = 10 * 60_000

/**
 * Recent posts are read from this long before the publication's first
 * attempt, for clock skew: a retry that X refuses as a duplicate then finds
 * the earlier attempt's post, but not another publication's older post.
 */
const SKEW_MS = 60_000

/** The start of the message for X's duplicate-content refusal, so the ref can keep it. */
const DUPLICATE = "X refused this as a duplicate of an earlier post: "

/** X takes alt text of up to 1000 characters. */
const ALT_MAX = 1000

type XCredentials = {
  readonly accessToken: string
  readonly refreshToken: string
  /** The account as of the last sign-in, shown while X rate-limits the profile read. */
  readonly user: XUser
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as XCredentials

/**
 * What the publisher keeps between calls: the uploaded media, and for a
 * video how far it got. "sent" means the post call's answer was lost.
 */
interface Ref {
  readonly stage: "upload" | "finalize" | "processing" | "post" | "sent"
  readonly mediaIds: ReadonlyArray<string>
  /** Video: the next segment to append. */
  readonly segment?: number
  readonly giveUpAt: number
  /** X refused the post as a duplicate; its words, shown to the owner if no earlier attempt's post explains it. */
  readonly duplicate?: string
  /** The post this one replies to, when it is part of a thread. */
  readonly replyTo?: string
  /** The X Community the post goes to. Only the first post of a thread carries it; replies follow their parent. */
  readonly communityId?: string
}

/** What X answers, as far as this adapter reads it. */
const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.Finite,
  scope: Schema.String,
})

const XUser = Schema.Struct({
  id: Schema.String,
  username: Schema.String,
  name: Schema.optional(Schema.String),
  profile_image_url: Schema.optional(Schema.String),
  public_metrics: Schema.optional(Schema.Struct({ followers_count: Schema.optional(Schema.Finite) })),
})

/** A post's public_metrics; a count X leaves out stays absent. */
const PublicMetrics = Schema.Struct({
  like_count: Schema.optional(Schema.Finite),
  reply_count: Schema.optional(Schema.Finite),
  retweet_count: Schema.optional(Schema.Finite),
  quote_count: Schema.optional(Schema.Finite),
  bookmark_count: Schema.optional(Schema.Finite),
  impression_count: Schema.optional(Schema.Finite),
})

type XUser = typeof XUser.Type

/** The state is one of pending, in_progress, succeeded and failed; anything newer reads as still processing. */
const ProcessingInfo = Schema.Struct({
  state: Schema.optional(Schema.String),
  check_after_secs: Schema.optional(Schema.Finite),
  error: Schema.optional(Schema.Struct({ message: Schema.optional(Schema.String) })),
})

type ProcessingInfo = typeof ProcessingInfo.Type

const XPost = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  attachments: Schema.optional(Schema.Struct({ media_keys: Schema.optional(Schema.Array(Schema.String)) })),
})

type XPost = typeof XPost.Type

const MediaId = Schema.Struct({ data: Schema.Struct({ id: Schema.String }) })

const Processing = Schema.Struct({ data: Schema.Struct({ processing_info: Schema.optional(ProcessingInfo) }) })

/** When a rate limit ends: the 24-hour cap's reset when it is used up, else the window's (Unix seconds). */
const retryAtOf = (headers: Headers) => {
  const daily = headers.get("x-user-limit-24hour-remaining") === "0" ? headers.get("x-user-limit-24hour-reset") : null
  const reset = Number(daily ?? headers.get("x-rate-limit-reset"))

  return reset > 0 ? reset * 1000 : null
}

/**
 * X's answer as an error. API errors come as problem JSON ({title, detail,
 * type}) or {errors: [{message}]}, OAuth errors as {error,
 * error_description}. X documents no duplicate-post error, but refuses a
 * repeated text with 403 "duplicate content": an earlier attempt may have
 * posted it, so that one is reconciled. 402 means the app's credits ran out.
 */
export const xError = (status: number, text: string, headers: Headers): PublishError => {
  const body = parse(text)
  const first = Array.isArray(body?.errors) && Predicate.isObject(body.errors[0]) ? body.errors[0] : undefined
  const pick = (...values: ReadonlyArray<unknown>) => values.find((v): v is string => Predicate.isString(v) && v.length > 0)
  const message = pick(body?.detail, first?.detail, first?.message, body?.error_description, body?.title, body?.message, text) ?? `X error ${status}`

  if (status === 401) return new Unauthorized({ message })

  if (status === 402) return new Rejected({ code: "credits_depleted", message: "X API credits ran out. Add credits at console.x.com, then retry.", status })

  if (status === 403 && /duplicate/i.test(message)) return new Ambiguous({ message: `${DUPLICATE}${message}`, status })

  if (status === 429) return new RateLimited({ retryAt: retryAtOf(headers), message })

  if (status >= 500) return new Ambiguous({ message, status })
  const type = pick(body?.type, body?.error)

  return new Rejected({ code: type?.split("/").at(-1) ?? String(status), message, status })
}

const profileOf = (user: XUser): Profile => ({
  externalId: user.id,
  handle: `@${user.username}`,
  displayName: user.name || null,
  avatarUrl: user.profile_image_url ?? null,
  ...(user.public_metrics?.followers_count !== undefined && { followers: user.public_metrics.followers_count }),
})

const publishedOf = (username: string, id: string): Published => ({ externalId: id, url: `https://x.com/${username}/status/${id}` })

/** X's copy of a post's text: HTML-escaped, links as t.co, and a post with media ends with its media's t.co link. */
const comparable = (post: XPost) => {
  const text = post.attachments?.media_keys?.length ? post.text.replace(/\s*https:\/\/t\.co\/\w+$/, "") : post.text

  return xWithoutLinks(text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")).trim()
}

export const xAdapter = (config: XConfig): Adapter => {
  const checkMs = config.checkMs ?? CHECK_MS
  const segmentBytes = config.segmentBytes ?? SEGMENT_BYTES
  const basic = `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`

  const api = (path: string) => `${config.apiHost}${path}`

  /**
   * One call to X; a success whose body is not the schema's shape (the answer X documents for the endpoint,
   * which the e2e fake repeats) is Ambiguous, since X did act.
   */
  const call = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init: RequestInit = {}, timeoutMs?: number) =>
    Effect.gen(function* () {
      const response = yield* send(url, init, config.timeoutMs ?? timeoutMs)

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new Ambiguous({ message: `X's answer was cut off (${response.status})`, status: response.status }),
      })

      if (!response.ok) return yield* xError(response.status, text, response.headers)

      return yield* decoded(response, schema, text)
    })

  const bearer = (c: XCredentials) => ({ authorization: `Bearer ${c.accessToken}` })

  const postJson = (c: XCredentials, body: Readonly<Record<string, JsonValue>>): RequestInit => ({
    method: "POST",
    headers: { ...bearer(c), "content-type": "application/json" },
    body: JSON.stringify(body),
  })

  /** The token endpoint, with the client authenticated by Basic auth as a confidential client. */
  const tokens = (params: Readonly<Record<string, string>>) =>
    call(TokenAnswer, api("/2/oauth2/token"), {
      method: "POST",
      headers: { authorization: basic, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params),
    })

  const me = (accessToken: string) =>
    Effect.map(call(Schema.Struct({ data: XUser }), api("/2/users/me?user.fields=name,profile_image_url,public_metrics"), { headers: { authorization: `Bearer ${accessToken}` } }), (r) => r.data)

  const stored = (token: typeof TokenAnswer.Type, refreshToken: string, user: XUser): StoredCredentials => ({
    data: { accessToken: token.access_token, refreshToken, user } satisfies XCredentials,
    accessExpiresAt: Date.now() + token.expires_in * 1000,
  })

  const later = (ref: Ref, phase: "media" | "post", checkAfterMs: number) => wait({ ref: JSON.stringify(ref), phase, checkAfterMs, giveUpAt: ref.giveUpAt })

  /** Alt text through media metadata. Setting it again is harmless, so a failure means trying again. */
  const describe = (c: XCredentials, id: string, alt: string) =>
    Effect.asVoid(call(Schema.Unknown, api("/2/media/metadata"), postJson(c, { id, metadata: { alt_text: { text: Array.from(alt).slice(0, ALT_MAX).join("") } } })))

  /** An image in one request, read with location stripped; images stay under 1 MB, so holding one in memory is fine. */
  const uploadImage = (c: XCredentials, image: Image) =>
    Effect.gen(function* () {
      const form = new FormData()
      form.append("media", new Blob([yield* image.read], { type: image.mime }), "image")
      form.append("media_category", "tweet_image")
      const uploaded = yield* call(MediaId, api("/2/media/upload"), { method: "POST", headers: bearer(c), body: form }, UPLOAD_TIMEOUT_MS)

      if (image.alt) yield* describe(c, uploaded.data.id, image.alt)

      return uploaded.data.id
    })

  /** The post call. A lost answer waits a little and then looks for the post, since X's timeline may lag behind the post. */
  const post = (c: XCredentials, text: string, ref: Ref): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      // X refuses an empty text field and an empty media list, so each is left out when there is none.
      const body = {
        text: text || undefined,
        media: ref.mediaIds.length > 0 ? { media_ids: ref.mediaIds } : undefined,
        reply: ref.replyTo ? { in_reply_to_tweet_id: ref.replyTo } : undefined,
        community_id: ref.communityId,
      }

      const sent = yield* Effect.result(call(MediaId, api("/2/tweets"), postJson(c, body), UPLOAD_TIMEOUT_MS))

      if (Result.isSuccess(sent)) return done(publishedOf(c.user.username, sent.success.data.id))

      if (!(sent.failure instanceof Ambiguous)) return yield* sent.failure
      const duplicate = sent.failure.message.startsWith(DUPLICATE) ? sent.failure.message : undefined

      return later({ ...ref, stage: "sent", duplicate }, "post", checkMs)
    })

  /** Sends the next segment: a fresh R2 range piped into a multipart body. */
  const append = (c: XCredentials, video: Video, ref: Ref): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const segment = ref.segment ?? 0
      const offset = segment * segmentBytes
      const bytes = Math.min(segmentBytes, video.bytes - offset)

      const { body, contentType } = multipartFile(
        { segment_index: String(segment) },
        { field: "media", name: "segment", mime: "application/octet-stream", bytes, stream: yield* video.openRange(offset, bytes) },
      )

      const sent = yield* Effect.result(
        send(api(`/2/media/upload/${ref.mediaIds[0]}/append`), { method: "POST", headers: { ...bearer(c), "content-type": contentType }, body }, config.timeoutMs ?? UPLOAD_TIMEOUT_MS),
      )

      // X takes a failed segment again, so a lost answer, a rate limit or X's own trouble sends the same segment later.
      if (Result.isFailure(sent)) return later(ref, "media", checkMs)
      const response = sent.success

      if (response.ok) return later(offset + bytes >= video.bytes ? { ...ref, stage: "finalize" } : { ...ref, segment: segment + 1 }, "media", 0)

      if (response.status === 429) return later(ref, "media", Math.max(0, (retryAtOf(response.headers) ?? Date.now() + checkMs) - Date.now()))

      if (response.status >= 500) return later(ref, "media", checkMs)

      return yield* xError(response.status, yield* Effect.promise(() => response.text().catch(() => "")), response.headers)
    })

  /** What processing_info means: none or succeeded is ready to post, failed is final, anything else is checked again when X says. */
  const processed = (c: XCredentials, text: string, video: Video, ref: Ref, info: ProcessingInfo | undefined): Effect.Effect<Step, PublishError> => {
    if (!info || info.state === "succeeded") return postVideo(c, text, video, { ...ref, stage: "post" })

    if (info.state === "failed") {
      return Effect.fail(new Rejected({ code: "processing_failed", message: `X could not process the video${info.error?.message ? `: ${info.error.message}` : "."}` }))
    }

    return Effect.succeed(later({ ...ref, stage: "processing" }, "media", info.check_after_secs !== undefined ? info.check_after_secs * 1000 : checkMs))
  }

  const finalize = (c: XCredentials, text: string, video: Video, ref: Ref) =>
    Effect.gen(function* () {
      const answer = yield* Effect.result(call(Processing, api(`/2/media/upload/${ref.mediaIds[0]}/finalize`), { method: "POST", headers: bearer(c) }))

      if (Result.isSuccess(answer)) return yield* processed(c, text, video, ref, answer.success.data.processing_info)

      // A lost answer may have finalized the upload: the next check asks STATUS before finalizing again.
      if (answer.failure instanceof Ambiguous || answer.failure instanceof RateLimited) return later({ ...ref, stage: "processing" }, "media", checkMs)

      return yield* answer.failure
    })

  const status = (c: XCredentials, text: string, video: Video, ref: Ref) =>
    Effect.gen(function* () {
      const answer = yield* Effect.result(
        call(Processing, withQuery(api("/2/media/upload"), { command: "STATUS", media_id: ref.mediaIds[0] }), { headers: bearer(c) }),
      )

      if (Result.isSuccess(answer)) return yield* processed(c, text, video, ref, answer.success.data.processing_info)

      // Reading the status changes nothing, so a failed read only means asking again later.
      if (answer.failure instanceof Ambiguous || answer.failure instanceof RateLimited) return later(ref, "media", checkMs)

      // X does not know the upload as finalized: the finalize call never arrived.
      if (answer.failure instanceof Rejected) return later({ ...ref, stage: "finalize" }, "media", 0)

      return yield* answer.failure
    })

  const postVideo = (c: XCredentials, text: string, video: Video, ref: Ref) =>
    Effect.gen(function* () {
      if (video.alt) {
        const described = yield* Effect.result(describe(c, ref.mediaIds[0]!, video.alt))

        if (Result.isFailure(described)) {
          if (described.failure instanceof Ambiguous || described.failure instanceof RateLimited) return later(ref, "media", checkMs)

          if (described.failure instanceof Unauthorized) return yield* described.failure
          // X documents alt text for images; if it refuses it for a video, the video posts without it.
        }
      }

      return yield* post(c, text, ref)
    })

  /** The account's posts since shortly before the attempt, without reposts, and without replies unless the post looked for is one. */
  const recent = (c: XCredentials, since: number, replies: boolean) =>
    call(
      Schema.Struct({ data: Schema.optional(Schema.Array(XPost)), meta: Schema.optional(Schema.Struct({ next_token: Schema.optional(Schema.String) })) }),
      withQuery(api(`/2/users/${c.user.id}/tweets`), { start_time: new Date(since).toISOString(), max_results: 10, exclude: replies ? "retweets" : "replies,retweets", "tweet.fields": "attachments" }),
      { headers: bearer(c) },
    )

  return {
    network: "x",

    oauth: {
      authorizeUrl: ({ state, redirectUri, codeChallenge }) =>
        withQuery(`${config.authHost}/i/oauth2/authorize`, {
          response_type: "code", client_id: config.clientId, redirect_uri: redirectUri, scope: SCOPES, state,
          code_challenge: codeChallenge, code_challenge_method: "S256",
        }),
      // The code lasts 30 seconds; the callback trades it at once.
      exchange: ({ code, redirectUri, verifier }) =>
        Effect.gen(function* () {
          const token = yield* tokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier })
          const granted = new Set(token.scope.split(" "))

          if (!token.refresh_token || REQUIRED_SCOPES.some((s) => !granted.has(s))) {
            return yield* new Rejected({ code: "scope_missing", message: "PostJr needs permission to post, upload media and stay connected. Connect again and allow all of them." })
          }

          const user = yield* me(token.access_token)

          return { stored: stored(token, token.refresh_token, user), profile: profileOf(user) }
        }),
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)
        const communityId = input.replyTo ? undefined : input.settings.xCommunityId

        if (input.video) {
          const init = yield* call(
            MediaId,
            api("/2/media/upload/initialize"),
            postJson(c, { media_type: input.video.mime, total_bytes: input.video.bytes, media_category: "tweet_video" }),
          )

          const ref: Ref = { stage: "upload", mediaIds: [init.data.id], segment: 0, giveUpAt: Date.now() + VIDEO_GIVE_UP_MS, replyTo: input.replyTo?.parentId, communityId }
          yield* input.saveProviderRef(JSON.stringify(ref))

          // Every segment goes in a queue message of its own, with the whole budget for one upload.
          return later(ref, "media", 0)
        }

        // One after another, so X gets them in the post's order.
        const mediaIds = yield* Effect.forEach(input.images, (image) => uploadImage(c, image))
        const ref: Ref = { stage: "post", mediaIds, giveUpAt: Date.now() + SENT_GIVE_UP_MS, replyTo: input.replyTo?.parentId, communityId }
        // Saved for text alone too: reconcile then knows the post call may have happened.
        yield* input.saveProviderRef(JSON.stringify(ref))

        return yield* post(c, input.text, ref)
      }),

    resume: (input) => {
      const c = credentialsOf(input.credentials)
      // SAFETY: the ref is what `later` wrote for this attempt with JSON.stringify(ref).
      const ref = JSON.parse(input.ref) as Ref
      const video = input.video!

      switch (ref.stage) {
        case "upload":
          return append(c, video, ref)
        case "finalize":
          return finalize(c, input.text, video, ref)
        case "processing":
          return status(c, input.text, video, ref)
        case "post":
          return postVideo(c, input.text, video, ref)
        case "sent":
          // Reconciling looks the post up in the account's recent posts.
          return Effect.fail(new Ambiguous({ message: "X did not answer the post call; looking for the post." }))
      }
    },

    reconcile: (input) =>
      Effect.gen(function* () {
        // Without a ref, nothing reached X's post call.
        if (!input.providerRef) return ABSENT
        const c = credentialsOf(input.credentials)
        // SAFETY: the ref is what publish or `later` wrote for this attempt with JSON.stringify(ref).
        const ref = JSON.parse(input.providerRef) as Ref
        // The stage is not trusted: a resume cut off by the time limit leaves an older ref saved.
        const page = yield* recent(c, input.firstStartedAt - SKEW_MS, ref.replyTo !== undefined)
        const posts = page.data ?? []
        const byMedia = posts.filter((p) => p.attachments?.media_keys?.some((key) => ref.mediaIds.some((id) => key.endsWith(`_${id}`))))
        // A retry uploads its media again, so an earlier attempt's post is found by its text. Only text can
        // tell posts apart: X refuses repeated text but not repeated photos, so a post without text never
        // matches by text, or it could claim another photo-only post.
        const text = xWithoutLinks(input.text).trim()
        const hasMedia = ref.mediaIds.length > 0
        const matches = byMedia.length > 0 || !text ? byMedia : posts.filter((p) => Boolean(p.attachments?.media_keys?.length) === hasMedia && comparable(p) === text)

        if (matches.length === 1) return found(publishedOf(c.user.username, matches[0]!.id))

        if (matches.length > 1) return unknown("Several recent X posts match this one.")

        if (page.meta?.next_token) return unknown("The account posted too much since this attempt to look through.")

        // X refused it as a duplicate of a post older than this publication: posting again would be refused again.
        if (ref.duplicate) return unknown(ref.duplicate)

        return ABSENT
      }).pipe(Effect.catch((e) => Effect.succeed(unknown(`Could not ask X: ${e.message}`)))),

    delete: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)
        const answer = yield* call(Schema.Struct({ data: Schema.optional(Schema.Struct({ deleted: Schema.optional(Schema.Boolean) })) }), api(`/2/tweets/${input.externalId}`), { method: "DELETE", headers: bearer(c) })

        if (answer.data?.deleted !== true) return yield* new Rejected({ code: "not_deleted", message: "X did not delete the post." })
      }).pipe(
        // X answers 404 for a post that "doesn't exist or has been deleted".
        Effect.catchIf((e) => e instanceof Rejected && e.status === 404, () => Effect.void),
      ),

    /**
     * X bills each post a read returns, so PostJr reads the watched posts of an account together: one request for up to 100
     * (`GET /2/tweets?ids=...`), which costs one post read per post in it and nothing for a post that is not asked for.
     * A watched post costs one read per look. Looks come after 2 minutes, 5, 15, 30, 1 hour, hourly to 6 hours, then every
     * 6 hours, for 7 days at most (about 35 looks), and stop when the trigger fires. The worker keeps what a look read, so
     * a post due again within a minute of another post's look is not read again.
     */
    countsMany: (input) =>
      Effect.map(
        call(
          Schema.Struct({ data: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, public_metrics: Schema.optional(PublicMetrics) }))) }),
          api(`/2/tweets?ids=${input.externalIds.slice(0, 100).join(",")}&tweet.fields=public_metrics`),
          { headers: bearer(credentialsOf(input.credentials)) },
        ),
        (r) =>
          new Map(
            (r.data ?? []).map((t) => {
              const m = t.public_metrics

              return [t.id, {
                ...(m?.impression_count !== undefined && { views: m.impression_count }),
                ...(m?.like_count !== undefined && { likes: m.like_count }),
                ...(m?.reply_count !== undefined && { replies: m.reply_count }),
                ...(m?.retweet_count !== undefined && { reposts: m.retweet_count }),
                ...(m?.quote_count !== undefined && { quotes: m.quote_count }),
                ...(m?.bookmark_count !== undefined && { saves: m.bookmark_count }),
              }]
            }),
          ),
      ),

    // The refresh token is single-use: once X answers, the old one is dead, so the lease-fenced save must keep the new pair.
    refresh: (credentials) =>
      Effect.gen(function* () {
        const c = credentialsOf(credentials)

        const token = yield* tokens({ grant_type: "refresh_token", refresh_token: c.refreshToken }).pipe(
          // X answers 400 for a refresh token it no longer takes; only signing in again helps.
          Effect.catchTag("Rejected", (e) => Effect.fail(new Unauthorized({ message: e.message }))),
        )

        // offline.access was granted at connect, so X sends the next refresh token with every answer.
        return stored(token, token.refresh_token ?? c.refreshToken, c.user)
      }),

    // Each check reads one user, which X bills (about $0.01); it also catches suspended and locked accounts.
    health: (credentials) => {
      const c = credentialsOf(credentials)

      return me(c.accessToken).pipe(
        Effect.map((user) => healthy(profileOf(user))),
        Effect.catchTag("RateLimited", () => Effect.succeed(healthy(profileOf(c.user)))),
        Effect.catch((e) => Effect.succeed(unhealthyBy(e))),
      )
    },
  }
}
