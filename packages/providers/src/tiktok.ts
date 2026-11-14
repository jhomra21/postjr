import { cannotDeleteMessage, TIKTOK_PRIVACY_LABELS, type TikTokCreator, type TikTokPrivacy, TikTokPrivacyLevels } from "@postjr/domain/networks"
import { Effect, Predicate, Result, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  type Credentials,
  done,
  found,
  healthy,
  type JsonValue,
  type Profile,
  type PublishError,
  type Published,
  RateLimited,
  Rejected,
  type Step,
  type StoredCredentials,
  Unauthorized,
  unhealthy,
  unknown,
  type Video,
  wait,
} from "./adapter.ts"
import { decoded, parse, send, sized, UPLOAD_TIMEOUT_MS } from "./http.ts"
import { form, withQuery } from "./meta.ts"

/**
 * TikTok, through the Content Posting API's Direct Post
 * (developers.tiktok.com/doc/content-posting-api-reference-direct-post).
 * Video only, sent as FILE_UPLOAD: PostJr pipes R2 ranges to TikTok's upload
 * link, one chunk per queue message, and never reads the bytes. Nothing is
 * posted before the last byte arrives, so a lost answer before then is safe to
 * retry. Until TikTok audits the app, every post is private ("Only me") and the
 * account must be private. TikTok's API cannot delete posts.
 */
export interface TikTokConfig {
  readonly clientKey: string
  readonly clientSecret: string
  /** https://open.tiktokapis.com, or the fake network's /tiktok in e2e. */
  readonly apiHost: string
  /** https://www.tiktok.com, where the consent page lives. */
  readonly authHost: string
  /** How often to ask TikTok about a processing video; e2e runs shorten it. */
  readonly checkMs?: number
  /** The app's webhook callback URL is set in TikTok's portal, so events report outcomes and polling is a backstop (see `postCheckMs`). */
  readonly webhooks?: boolean
  /** How long the backstop waits once webhooks are on; e2e runs shorten it. */
  readonly webhookCheckMs?: number
  /** One timeout for every call, uploads included; e2e runs shorten it. */
  readonly timeoutMs?: number
  /** The largest file sent as one chunk; e2e runs scale it down with the fake network's chunk rules. */
  readonly singleChunkMaxBytes?: number
}

const SCOPES = "user.info.basic,video.publish"
const CHECK_MS = 30_000

/** With webhooks on, a check waits this long: TikTok's event (worker/src/tiktok-webhook.ts) triggers the early check, so polling only covers an event that was lost. */
const WEBHOOK_CHECK_MS = 60_000
const DAY = 24 * 60 * 60_000

/** upload_url lasts an hour from init. The attempt stops a little before, processing included. */
const GIVE_UP_MS = 55 * 60_000

/** A refresh token dies 180 days after the first sign-in, however often it rotates; health asks to reconnect this early. */
const RECONNECT_AHEAD_MS = 7 * DAY

/**
 * TikTok takes chunks of 5 to 64 MB in order, the last absorbing the
 * remainder (up to 128 MB), with total_chunk_count = floor(size / chunk_size);
 * a file under 5 MB goes whole, and one over 64 MB in chunks. TikTok never
 * says whether its MB is 10^6 or 2^20 bytes. Up to 64,000,000 bytes go whole,
 * larger files in two halves: each half of a file over 64 MB exceeds 32 MB,
 * and VIDEO_TARGET.maxBytes (95,000,000) keeps it under 48 MB, valid under
 * either reading. Halves stay valid only while VIDEO_TARGET.maxBytes is at
 * most 128,000,000.
 */
const SINGLE_CHUNK_MAX_BYTES = 64_000_000

type TikTokCredentials = {
  readonly accessToken: string
  readonly refreshToken: string
  readonly openId: string
  readonly username: string
  readonly nickname: string
  readonly refreshExpiresAt: number
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as TikTokCredentials

/** What the publisher keeps between calls: the upload, and how far it got. */
interface Ref {
  readonly publishId: string
  readonly uploadUrl: string
  readonly username: string
  readonly size: number
  readonly chunkSize: number
  readonly total: number
  /** The next chunk to send; `total` once TikTok has every byte. */
  readonly next: number
  /** A chunk's answer was lost: ask TikTok how many bytes it has before sending more. */
  readonly sync?: boolean
  /** Set at init, since upload_url lasts an hour from then. */
  readonly giveUpAt: number
}

/** What TikTok answers, as far as this adapter reads it. */
const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.Finite,
  refresh_token: Schema.String,
  refresh_expires_in: Schema.Finite,
  open_id: Schema.String,
  scope: Schema.String,
})

const CreatorAnswer = Schema.Struct({
  creator_username: Schema.String,
  creator_nickname: Schema.optional(Schema.String),
  privacy_level_options: Schema.optional(Schema.Array(Schema.String)),
  comment_disabled: Schema.optional(Schema.Boolean),
  duet_disabled: Schema.optional(Schema.Boolean),
  stitch_disabled: Schema.optional(Schema.Boolean),
  max_video_post_duration_sec: Schema.optional(Schema.Finite),
})

const StatusAnswer = Schema.Struct({
  status: Schema.optional(Schema.String),
  fail_reason: Schema.optional(Schema.String),
  uploaded_bytes: Schema.optional(Schema.Finite),
})

type Status = typeof StatusAnswer.Type & { readonly postId: string | undefined }

/** Codes whose own message is less helpful than this one. */
const MESSAGES = new Map([
  ["unaudited_client_can_only_post_to_private_accounts", "Until TikTok approves PostJr, your TikTok account must be private. Make it private in TikTok, then publish again."],
  ["privacy_level_option_mismatch", "TikTok does not offer this privacy setting for the account now. Edit the post and choose again."],
  ["spam_risk_user_banned_from_posting", "TikTok has blocked this account from posting."],
  ["spam_risk_too_many_posts", "This TikTok account has posted as much as TikTok allows for today; trying again tomorrow."],
  ["reached_active_user_cap", "Until TikTok approves PostJr, it may post for only 5 accounts a day; trying again tomorrow."],
  ["scope_not_authorized", "PostJr may not post to this TikTok account (video.publish was not granted). Reconnect TikTok and allow posting."],
  ["file_format_check_failed", "TikTok could not read the video. Use MP4 with H.264."],
  ["duration_check_failed", "TikTok refused the video's length for this account."],
  ["frame_rate_check_failed", "TikTok takes videos of 23 to 60 frames per second."],
  ["picture_size_check_failed", "TikTok takes videos of 360 to 4096 pixels on each side."],
  ["publish_cancelled", "The post was cancelled in TikTok."],
])

/**
 * TikTok's answer as an error, or null when it succeeded. Content Posting
 * answers carry {error: {code}}, "ok" on success, and some failures (the daily
 * caps from creator_info) come with HTTP 200. OAuth answers a flat
 * {error, error_description} and documents no status, so the body decides.
 */
export const tiktokError = (status: number, text: string): PublishError | null => {
  const body = parse(text)
  const nested = Predicate.isObject(body?.error) ? body.error : null
  const flat = Predicate.isString(body?.error) ? body.error : undefined
  const code = Predicate.isString(nested?.code) ? nested.code : flat

  if ((code === undefined || code === "ok") && status < 400) return null
  const description = Predicate.isString(body?.error_description) ? body.error_description : undefined
  const message = (code && MESSAGES.get(code)) || (Predicate.isString(nested?.message) ? nested.message : undefined) || description || text || `TikTok error ${status}`

  if (flat) return flat === "server_error" || flat === "temporarily_unavailable" ? new Ambiguous({ message, status }) : new Unauthorized({ message })

  if (status === 401 || code === "access_token_invalid" || code === "scope_not_authorized") return new Unauthorized({ message })

  if (code === "spam_risk_too_many_posts" || code === "reached_active_user_cap") return new RateLimited({ retryAt: Date.now() + DAY, message })

  if (status === 429 || code === "rate_limit_exceeded") return new RateLimited({ retryAt: null, message })

  if (status >= 500 || code === "internal_error") return new Ambiguous({ message, status })

  return new Rejected({ code: code ?? String(status), message, status })
}

/** A status of FAILED, by fail_reason. FAILED proves nothing was posted. */
const failed = (reason = "unknown"): PublishError => {
  switch (reason) {
    // TikTok calls this one retryable: reconciling finds nothing posted, and a fresh attempt follows.
    case "internal":
      return new Ambiguous({ message: "TikTok failed to process the video on its side; trying again." })
    case "auth_removed":
      return new Unauthorized({ message: "PostJr's access to this TikTok account was removed. Reconnect TikTok." })
    case "spam_risk_too_many_posts":
      return new RateLimited({ retryAt: Date.now() + DAY, message: MESSAGES.get(reason)! })
    default:
      return new Rejected({ code: reason, message: MESSAGES.get(reason) ?? `TikTok did not publish the video (${reason}).` })
  }
}

const PRIVACIES: ReadonlySet<string> = new Set(TikTokPrivacyLevels)
const isPrivacy = (value: string): value is TikTokPrivacy => PRIVACIES.has(value)

const toCreator = (d: typeof CreatorAnswer.Type): TikTokCreator => ({
  nickname: d.creator_nickname ?? "",
  username: d.creator_username,
  privacyOptions: (d.privacy_level_options ?? []).filter(isPrivacy),
  commentDisabled: d.comment_disabled === true,
  duetDisabled: d.duet_disabled === true,
  stitchDisabled: d.stitch_disabled === true,
  // Every creator may post at least 3 minutes.
  maxDurationSec: d.max_video_post_duration_sec ?? 180,
})

const profileOf = (openId: string, account: { readonly username: string; readonly nickname: string }): Profile => ({
  externalId: openId,
  handle: `@${account.username}`,
  displayName: account.nickname || null,
  // creator_avatar_url expires within hours, so it is not kept.
  avatarUrl: null,
})

const profileUrl = (username: string) => `https://www.tiktok.com/@${username}`

/**
 * A post's id exists only for public posts, after moderation, so an
 * unaudited app's posts never get one; the publish id names the post in
 * PostJr either way.
 */
const publishedOf = (ref: Ref, postId: string | undefined): Published => ({
  externalId: ref.publishId,
  url: postId ? `${profileUrl(ref.username)}/video/${postId}` : profileUrl(ref.username),
})

export const tiktokAdapter = (config: TikTokConfig): Adapter => {
  const checkMs = config.checkMs ?? CHECK_MS
  const singleChunkMax = config.singleChunkMaxBytes ?? SINGLE_CHUNK_MAX_BYTES
  /** Only the wait for TikTok's verdict stretches; chunk and resync checks still go at `checkMs`, since no event reports an upload's progress. */
  const postCheckMs = config.webhooks ? (config.webhookCheckMs ?? WEBHOOK_CHECK_MS) : undefined

  /**
   * One call to TikTok's API, judged by its body as well as its status. A success whose body is not the
   * schema's shape (the answer TikTok documents for the endpoint, which the e2e fake repeats) is Ambiguous.
   */
  const call = <S extends Schema.Decoder<unknown>>(schema: S, path: string, init: RequestInit) =>
    Effect.gen(function* () {
      const response = yield* send(`${config.apiHost}${path}`, init, config.timeoutMs)

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new Ambiguous({ message: `TikTok's answer was cut off (${response.status})`, status: response.status }),
      })

      const error = tiktokError(response.status, text)

      if (error) return yield* error

      return { body: yield* decoded(response, schema, text), text }
    })

  const authed = (token: string, body?: Readonly<Record<string, JsonValue>>): RequestInit => ({
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  const tokens = (params: Readonly<Record<string, string>>) =>
    Effect.map(call(TokenAnswer, "/v2/oauth/token/", form({ client_key: config.clientKey, client_secret: config.clientSecret, ...params })), (r) => r.body)

  const stored = (token: typeof TokenAnswer.Type, account: { readonly username: string; readonly nickname: string }): StoredCredentials => ({
    data: {
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      openId: token.open_id,
      username: account.username,
      nickname: account.nickname,
      // refresh_expires_in counts down from the first sign-in, so it is right after every rotation.
      refreshExpiresAt: Date.now() + token.refresh_expires_in * 1000,
    } satisfies TikTokCredentials,
    accessExpiresAt: Date.now() + token.expires_in * 1000,
  })

  /** creator_info takes no body. TikTok asks apps to read it fresh before each post. */
  const creator = (token: string) =>
    Effect.map(call(Schema.Struct({ data: CreatorAnswer }), "/v2/post/publish/creator_info/query/", authed(token)), (r) => toCreator(r.body.data))

  const status = (token: string, publishId: string) =>
    Effect.map(call(Schema.Struct({ data: Schema.optional(StatusAnswer) }), "/v2/post/publish/status/fetch/", authed(token, { publish_id: publishId })), ({ body, text }): Status => ({
      ...body.data,
      // Post ids pass 2^53, which JSON.parse rounds, so the first is read from the text.
      postId: /"publicaly_available_post_id"\s*:\s*\[\s*"?(\d+)/.exec(text)?.[1],
    }))

  const later = (ref: Ref, phase: "media" | "post", checkAfterMs: number) => wait({ ref: JSON.stringify(ref), phase, checkAfterMs, giveUpAt: ref.giveUpAt })

  /** What a status means once TikTok has every byte. */
  const outcome = (ref: Ref, s: Status): Effect.Effect<Step, PublishError> => {
    switch (s.status) {
      case "PUBLISH_COMPLETE":
        return Effect.succeed(done(publishedOf(ref, s.postId)))
      case "FAILED":
        return Effect.fail(failed(s.fail_reason))
      default:
        return Effect.succeed(later({ ...ref, next: ref.total }, "post", postCheckMs ?? checkMs))
    }
  }

  /** Sends the next chunk: a fresh R2 range piped into the upload link. */
  const upload = (video: Video, ref: Ref): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const final = ref.next === ref.total - 1
      const first = ref.next * ref.chunkSize
      const last = final ? ref.size - 1 : first + ref.chunkSize - 1
      const length = last - first + 1
      const body = sized(yield* video.openRange(first, length), length)

      const sent = yield* Effect.result(
        send(ref.uploadUrl, { method: "PUT", headers: { "content-type": video.mime, "content-range": `bytes ${first}-${last}/${ref.size}` }, body }, config.timeoutMs ?? UPLOAD_TIMEOUT_MS),
      )

      // A lost answer, a progress mismatch (416, usually a chunk TikTok already had), a rate limit or TikTok's own
      // trouble: ask how many bytes arrived before sending more. A final chunk may have completed the upload, and then TikTok posts.
      const again = later({ ...ref, sync: true }, final ? "post" : "media", checkMs)

      if (Result.isFailure(sent)) return again
      const answer = sent.success.status

      if (answer === 201) return later({ ...ref, next: ref.total }, "post", postCheckMs ?? Math.ceil(checkMs / 3))

      if (answer === 206) return later({ ...ref, next: ref.next + 1 }, "media", 0)

      if (answer === 416 || answer === 429 || answer >= 500) return again

      // The link expired (it lasts an hour) or the upload is gone. Reconciling finds nothing posted, and a fresh attempt follows.
      if (answer === 403 || answer === 404) return yield* new Ambiguous({ message: answer === 403 ? "TikTok's upload link expired." : "TikTok no longer has this upload.", status: answer })

      return yield* new Rejected({ code: `upload_${answer}`, message: `TikTok refused a chunk of the video (${answer}).`, status: answer })
    })

  /** Once TikTok has every byte: how the post went. Reading the status changes nothing, so a failed read only means asking again later. */
  const settle = (token: string, ref: Ref) =>
    Effect.flatMap(Effect.result(status(token, ref.publishId)), (s) => (Result.isSuccess(s) ? outcome(ref, s.success) : Effect.succeed(later(ref, "post", checkMs))))

  /** After a lost answer: continues from the bytes TikTok has. */
  const resync = (token: string, ref: Ref) =>
    Effect.gen(function* () {
      const s = yield* Effect.result(status(token, ref.publishId))

      if (Result.isFailure(s)) return later(ref, ref.next === ref.total - 1 ? "post" : "media", checkMs)
      const received = s.success.uploaded_bytes ?? 0

      if (s.success.status !== "PROCESSING_UPLOAD" || received >= ref.size) return yield* outcome(ref, s.success)

      // Bytes that end mid-chunk cannot be continued. Reconciling finds nothing posted, and a fresh attempt follows.
      if (received % ref.chunkSize !== 0) return yield* new Ambiguous({ message: `TikTok has ${received} of ${ref.size} bytes, which does not end a chunk.` })

      // The next chunk goes in its own message, with the whole provider-call budget for its upload.
      return later({ ...ref, next: received / ref.chunkSize, sync: false }, "media", 0)
    })

  return {
    network: "tiktok",

    oauth: {
      // A confidential web client: TikTok needs no PKCE for it. disable_auto_auth=1
      // "always displays the authorization page" (developers.tiktok.com/doc/login-kit-web),
      // so a returning owner sees Switch account instead of being signed in silently.
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/v2/auth/authorize/`, { client_key: config.clientKey, response_type: "code", scope: SCOPES, redirect_uri: redirectUri, state, disable_auto_auth: 1 }),
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const token = yield* tokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri })

          if (!token.scope.split(",").includes("video.publish")) {
            return yield* new Rejected({ code: "scope_missing", message: "PostJr needs permission to post videos. Connect again and allow it." })
          }

          const account = yield* creator(token.access_token)

          return { stored: stored(token, account), profile: profileOf(token.open_id, account) }
        }),
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)
        const video = input.video
        const settings = input.settings.tiktok

        if (!video) return yield* new Rejected({ code: "video_required", message: "TikTok needs a video." })

        if (!settings) return yield* new Rejected({ code: "settings_required", message: "Choose who can see this TikTok post." })
        const account = yield* creator(c.accessToken)

        if (!account.privacyOptions.includes(settings.privacy)) {
          return yield* new Rejected({ code: "privacy_not_offered", message: `TikTok does not offer "${TIKTOK_PRIVACY_LABELS[settings.privacy]}" for this account now. Edit the post and choose again.` })
        }

        if (video.durationMs > account.maxDurationSec * 1000) {
          return yield* new Rejected({ code: "video_too_long", message: `This TikTok account can post videos up to ${account.maxDurationSec} seconds long.` })
        }

        const chunkSize = video.bytes <= singleChunkMax ? video.bytes : Math.floor(video.bytes / 2)
        const total = Math.floor(video.bytes / chunkSize)

        const init = yield* call(
          Schema.Struct({ data: Schema.Struct({ publish_id: Schema.String, upload_url: Schema.String }) }),
          "/v2/post/publish/video/init/",
          authed(c.accessToken, {
            post_info: {
              title: input.text,
              privacy_level: settings.privacy,
              // An interaction the account turned off in TikTok stays off.
              disable_comment: !settings.allowComment || account.commentDisabled,
              disable_duet: !settings.allowDuet || account.duetDisabled,
              disable_stitch: !settings.allowStitch || account.stitchDisabled,
              brand_organic_toggle: settings.yourBrand === true,
              brand_content_toggle: settings.brandedContent === true,
              is_aigc: settings.aiGenerated === true,
            },
            source_info: { source: "FILE_UPLOAD", video_size: video.bytes, chunk_size: chunkSize, total_chunk_count: total },
          }),
        )

        const ref: Ref = {
          publishId: init.body.data.publish_id, uploadUrl: init.body.data.upload_url, username: account.username,
          size: video.bytes, chunkSize, total, next: 0, giveUpAt: Date.now() + GIVE_UP_MS,
        }

        yield* input.saveProviderRef(JSON.stringify(ref))

        // Every chunk goes in a queue message of its own, with the whole budget for one upload.
        return later(ref, "media", 0)
      }),

    resume: (input) => {
      const token = credentialsOf(input.credentials).accessToken
      // SAFETY: the ref is what `later` wrote for this attempt with JSON.stringify(ref).
      const ref = JSON.parse(input.ref) as Ref

      if (ref.sync) return resync(token, ref)

      return ref.next < ref.total ? upload(input.video!, ref) : settle(token, ref)
    },

    reconcile: (input) =>
      Effect.gen(function* () {
        // The init answer was lost: without its upload link, nothing can be posted.
        if (!input.providerRef) return ABSENT
        // SAFETY: the ref is what publish or `later` wrote for this attempt with JSON.stringify(ref).
        const ref = JSON.parse(input.providerRef) as Ref
        const s = yield* status(credentialsOf(input.credentials).accessToken, ref.publishId)

        if (s.status === "PUBLISH_COMPLETE") return found(publishedOf(ref, s.postId))

        if (s.status === "FAILED") return ABSENT

        // TikTok posts only once it has the last byte.
        if (s.status === "PROCESSING_UPLOAD" && (s.uploaded_bytes ?? 0) < ref.size) return ABSENT

        return unknown("TikTok is still processing the video.")
      }).pipe(Effect.catch((e) => Effect.succeed(unknown(`Could not ask TikTok: ${e.message}`)))),

    // Never called: the API refuses to delete copies on networks in CANNOT_DELETE.
    delete: () => Effect.fail(new Rejected({ code: "delete_unsupported", message: cannotDeleteMessage("tiktok") })),

    // The refresh token rotates: the old one stops working once TikTok answers, so the lease-fenced save must keep the new one.
    refresh: (credentials) =>
      Effect.gen(function* () {
        const c = credentialsOf(credentials)

        const token = yield* tokens({ grant_type: "refresh_token", refresh_token: c.refreshToken }).pipe(
          Effect.catchTag("Rejected", (e) => Effect.fail(new Unauthorized({ message: e.message }))),
        )

        return stored(token, c)
      }),

    health: (credentials) => {
      const c = credentialsOf(credentials)

      if (c.refreshExpiresAt < Date.now() + RECONNECT_AHEAD_MS) {
        return Effect.succeed(unhealthy("TikTok asks for a new sign-in every 180 days. Reconnect TikTok to keep posting."))
      }

      return creator(c.accessToken).pipe(
        Effect.map((account) => healthy(profileOf(c.openId, account))),
        // A daily posting cap says nothing about the connection.
        Effect.catchTag("RateLimited", () => Effect.succeed(healthy(profileOf(c.openId, c)))),
        Effect.catch((e) => Effect.succeed(unhealthy(e.message))),
      )
    },

    creatorInfo: (credentials) => creator(credentialsOf(credentials).accessToken),
  }
}
