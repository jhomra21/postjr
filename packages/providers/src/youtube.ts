import { youtubeQuotaResetAfter, youtubeTitle } from "@postjr/domain/networks"
import { Effect, Predicate, Result, Schema } from "effect"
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
  unhealthyBy,
  unknown,
  Unauthorized,
  type Video,
  wait,
} from "./adapter.ts"
import { decoded, parse, send, sized, UPLOAD_TIMEOUT_MS } from "./http.ts"
import { form, withQuery } from "./meta.ts"

/**
 * YouTube Shorts, through the Data API v3 (developers.google.com/youtube/v3). There is no Shorts API: a Short is a
 * `videos.insert` resumable upload of a vertical or square video up to 3 minutes, and YouTube decides it is a Short.
 *
 * One scope, `youtube`: `videos.delete` accepts only `youtube`, `youtube.force-ssl` and `youtubepartner`, and
 * `youtube.upload` cannot delete. The same scope reads the channel (`channels.list?mine=true`) and its uploads playlist,
 * which is how a lost answer is looked up. Access tokens last about an hour; the refresh token does not rotate.
 */
export interface YouTubeConfig {
  readonly clientId: string
  readonly clientSecret: string
  /** https://www.googleapis.com, or the fake network's /youtube in e2e. */
  readonly apiHost: string
  /** https://accounts.google.com, where the consent page lives. */
  readonly authHost: string
  /** https://oauth2.googleapis.com, where codes and refresh tokens are traded. */
  readonly tokenHost: string
  /** Bytes per upload request. YouTube needs a multiple of 256 KiB; only the last request may be smaller. */
  readonly chunkBytes?: number
  /** How long to wait before asking again after a failed chunk; e2e runs shorten it. */
  readonly checkMs?: number
  /** One timeout for every call, uploads included; e2e runs shorten it. */
  readonly timeoutMs?: number
}

const SCOPE = "https://www.googleapis.com/auth/youtube"
const CHUNK_BYTES = 32 * 256 * 1024
const CHECK_MS = 30_000
const GIVE_UP_MS = 30 * 60_000

/** "People & Blogs": the category the API wants on every upload, and the one that does not claim a topic. */
const CATEGORY_ID = "22"

/** How far before an attempt began a video's upload time may read; clocks differ by seconds, not minutes. */
const CLOCK_SKEW_MS = 60_000

type YouTubeCredentials = {
  readonly accessToken: string
  readonly refreshToken: string
  /** The channel's uploads playlist, where reconcile looks for a video whose answer was lost. */
  readonly uploads: string
  readonly channelId: string
  readonly handle: string
  readonly avatarUrl: string | null
  /** The channel's name. */
  readonly title: string
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as YouTubeCredentials

/** What the publisher keeps between calls. Nothing is public until the last byte is taken, so every Wait is a media wait. */
interface Ref {
  /** The resumable session URI Google gave at the start. */
  readonly session: string
  /** Bytes YouTube is known to hold. */
  readonly offset: number
  /** The last chunk's answer was lost: ask the session how much it holds before sending more. */
  readonly sync?: boolean
  readonly giveUpAt: number
}

const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.Finite,
  refresh_token: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
})

const Channels = Schema.Struct({
  items: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        snippet: Schema.Struct({
          title: Schema.String,
          customUrl: Schema.optional(Schema.String),
          thumbnails: Schema.optional(Schema.Struct({ default: Schema.optional(Schema.Struct({ url: Schema.String })) })),
        }),
        contentDetails: Schema.Struct({ relatedPlaylists: Schema.Struct({ uploads: Schema.String }) }),
      }),
    ),
  ),
})

const UploadedVideo = Schema.Struct({ id: Schema.String })

const UploadsList = Schema.Struct({
  items: Schema.Array(Schema.Struct({ snippet: Schema.Struct({ title: Schema.String, publishedAt: Schema.String }), contentDetails: Schema.Struct({ videoId: Schema.String }) })),
})

const shortUrl = (id: string) => `https://youtube.com/shorts/${id}`

/** Midnight Pacific is when the daily quota resets; the person reads it in that zone's words, so no guess about theirs. */
const resetWords = (at: number) => `midnight Pacific time on ${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "America/Los_Angeles" })}`

const QUOTA_REASONS = new Set(["quotaExceeded", "dailyLimitExceeded", "uploadLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"])

/**
 * Google's answer as an error. API errors come as {error: {code, message, errors: [{reason}]}}, OAuth errors as
 * {error, error_description}. A spent quota is not the post's fault: it goes out after the reset.
 */
export const youtubeError = (status: number, text: string, now = Date.now()): PublishError => {
  const body = parse(text)
  const detail = Predicate.isObject(body?.error) ? body.error : null
  const reasons = Array.isArray(detail?.errors) ? detail.errors : []
  const first: unknown = reasons[0]
  const reason = Predicate.isObject(first) && Predicate.isString(first.reason) ? first.reason : Predicate.isString(body?.error) ? body.error : String(status)
  const message = [detail?.message, body?.error_description].find((v): v is string => Predicate.isString(v) && v.length > 0) ?? (text.slice(0, 300) || `YouTube error ${status}`)

  if (QUOTA_REASONS.has(reason)) {
    const retryAt = youtubeQuotaResetAfter(now)

    return new RateLimited({ retryAt, message: `YouTube's daily upload limit for PostJr is used up; it goes out after ${resetWords(retryAt)}.` })
  }

  if (status === 401 || reason === "authError" || reason === "invalid_grant") return new Unauthorized({ message })

  if (status >= 500) return new Ambiguous({ message, status })

  return new Rejected({ code: reason, message, status })
}

const profileOf = (c: Pick<YouTubeCredentials, "channelId" | "handle" | "title" | "avatarUrl">): Profile => ({ externalId: c.channelId, handle: c.handle, displayName: c.title, avatarUrl: c.avatarUrl })

export const youtubeAdapter = (config: YouTubeConfig): Adapter => {
  const chunkBytes = config.chunkBytes ?? CHUNK_BYTES
  const checkMs = config.checkMs ?? CHECK_MS
  const timeoutMs = config.timeoutMs
  const api = (path: string) => `${config.apiHost}${path}`
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

  /** One call, judged by its status. The text is read here so a cut-off body is Ambiguous. */
  const exchange = (url: string, init: RequestInit, timeout = timeoutMs) =>
    Effect.gen(function* () {
      const response = yield* send(url, init, timeout)

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new Ambiguous({ message: `YouTube's answer was cut off (${response.status})`, status: response.status }),
      })

      if (!response.ok) return yield* youtubeError(response.status, text)

      return { response, text }
    })

  const call = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init: RequestInit) => Effect.flatMap(exchange(url, init), ({ response, text }) => decoded(response, schema, text))

  const channelOf = (accessToken: string) =>
    Effect.gen(function* () {
      const channels = yield* call(Channels, withQuery(api("/youtube/v3/channels"), { part: "snippet,contentDetails", mine: true }), { headers: bearer(accessToken) })
      const channel = channels.items?.[0]

      if (!channel) return yield* new Rejected({ code: "no_channel", message: "This Google account has no YouTube channel. Create one at youtube.com, then connect again." })

      return {
        channelId: channel.id,
        handle: channel.snippet.customUrl ?? channel.snippet.title,
        title: channel.snippet.title,
        avatarUrl: channel.snippet.thumbnails?.default?.url ?? null,
        uploads: channel.contentDetails.relatedPlaylists.uploads,
      }
    })

  const token = (params: Readonly<Record<string, string>>) => call(TokenAnswer, `${config.tokenHost}/token`, form({ client_id: config.clientId, client_secret: config.clientSecret, ...params }))

  const later = (ref: Ref, checkAfterMs: number) => wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs, giveUpAt: ref.giveUpAt })

  const finished = (response: Response, text: string) =>
    Effect.map(decoded(response, UploadedVideo, text), (video) => done({ externalId: video.id, url: shortUrl(video.id) }))

  /** How many bytes the session holds, from the Range header of its 308 answer (no header: none). */
  const heldBytes = (response: Response) => {
    const held = /^bytes=0-(\d+)$/.exec(response.headers.get("range") ?? "")

    return held ? Number(held[1]) + 1 : 0
  }

  /** Reads a session answer: 308 says how far it got, 200 or 201 carries the finished video. */
  const settled = (ref: Ref, response: Response, text: string): Effect.Effect<Step, PublishError> => {
    if (response.status === 308) return Effect.succeed(later({ ...ref, offset: heldBytes(response), sync: false }, 0))

    if (response.ok) return finished(response, text)

    return Effect.fail(response.status === 404 || response.status === 410 ? new Rejected({ code: "upload_expired", message: "YouTube dropped the upload session. Try the post again.", status: response.status }) : youtubeError(response.status, text))
  }

  /** The text of a session answer; a cut-off body is Ambiguous. */
  const read = (response: Response) =>
    Effect.tryPromise({ try: () => response.text(), catch: () => new Ambiguous({ message: `YouTube's answer was cut off (${response.status})`, status: response.status }) })

  const put = (ref: Ref, headers: Readonly<Record<string, string>>, body?: ReadableStream<Uint8Array>) =>
    send(ref.session, { method: "PUT", headers, ...(body && { body }) }, timeoutMs ?? UPLOAD_TIMEOUT_MS)

  /** Asks the session how much it holds, after a chunk whose answer was lost. */
  const sync = (video: Video, ref: Ref): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const sent = yield* Effect.result(put(ref, { "content-length": "0", "content-range": `bytes */${video.bytes}` }))

      if (Result.isFailure(sent)) return later(ref, checkMs)
      const response = sent.success

      if (response.status >= 500 || response.status === 429) return later(ref, checkMs)

      return yield* settled(ref, response, yield* read(response))
    })

  /**
   * One chunk of the video. A lost answer to a chunk that is not the last is mended by asking the session. A lost answer
   * to the last one may mean the video exists: it is Ambiguous, and reconcile looks the video up.
   */
  const upload = (video: Video, ref: Ref): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      if (ref.sync) return yield* sync(video, ref)
      const length = Math.min(chunkBytes, video.bytes - ref.offset)
      const last = ref.offset + length >= video.bytes
      const body = sized(yield* video.openRange(ref.offset, length), length)

      const sent = yield* Effect.result(
        put(ref, { "content-range": `bytes ${ref.offset}-${ref.offset + length - 1}/${video.bytes}`, "content-type": video.mime }, body),
      )

      if (Result.isFailure(sent)) return last ? yield* sent.failure : later({ ...ref, sync: true }, checkMs)
      const response = sent.success

      if (response.status >= 500 || response.status === 429) {
        if (last) return yield* new Ambiguous({ message: `YouTube answered ${response.status} to the last part of the video.`, status: response.status })

        return later({ ...ref, sync: true }, checkMs)
      }

      return yield* settled(ref, response, yield* read(response))
    })

  /** Starts the resumable session with the video's title, description and who may see it. */
  const start = (c: YouTubeCredentials, video: Video, text: string, settings: { readonly privacy?: string | undefined; readonly madeForKids?: boolean | undefined }) =>
    Effect.gen(function* () {
      if (settings.privacy === undefined || settings.madeForKids === undefined) {
        return yield* new Rejected({ code: "settings_missing", message: "Choose who can see this YouTube Short and whether it is made for kids." })
      }

      const { response } = yield* exchange(
        withQuery(api("/upload/youtube/v3/videos"), { uploadType: "resumable", part: "snippet,status" }),
        {
          method: "POST",
          headers: {
            ...bearer(c.accessToken),
            "content-type": "application/json; charset=UTF-8",
            "x-upload-content-length": String(video.bytes),
            "x-upload-content-type": video.mime,
          },
          body: JSON.stringify({
            snippet: { title: youtubeTitle(text), description: text, categoryId: CATEGORY_ID },
            status: { privacyStatus: settings.privacy, selfDeclaredMadeForKids: settings.madeForKids },
          }),
        },
        timeoutMs,
      )

      const session = response.headers.get("location")

      if (!session) return yield* new Ambiguous({ message: "YouTube opened an upload but did not say where to send the video.", status: response.status })

      return session
    })

  return {
    network: "youtube",

    oauth: {
      // access_type=offline with prompt=consent makes Google send a refresh token on every connect, not only the first.
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/o/oauth2/v2/auth`, {
          response_type: "code",
          client_id: config.clientId,
          redirect_uri: redirectUri,
          scope: SCOPE,
          access_type: "offline",
          prompt: "consent",
          state,
        }),
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const answer = yield* token({ grant_type: "authorization_code", code, redirect_uri: redirectUri })

          if (!(answer.scope ?? "").split(" ").includes(SCOPE)) {
            return yield* new Rejected({ code: "scope_missing", message: "PostJr needs permission to manage your YouTube videos. Connect again and allow it." })
          }

          if (!answer.refresh_token) return yield* new Rejected({ code: "no_refresh_token", message: "Google did not allow PostJr to stay connected. Connect again and allow it." })
          const channel = yield* channelOf(answer.access_token)

          const stored: StoredCredentials = {
            data: { accessToken: answer.access_token, refreshToken: answer.refresh_token, ...channel } satisfies YouTubeCredentials,
            accessExpiresAt: Date.now() + answer.expires_in * 1000,
          }

          return { stored, profile: profileOf(channel) }
        }),
    },

    publish: (input) =>
      Effect.gen(function* () {
        if (!input.video) return yield* new Rejected({ code: "video_required", message: "A YouTube Short needs a video." })
        const session = yield* start(credentialsOf(input.credentials), input.video, input.text, input.settings.youtube ?? {})
        const ref: Ref = { session, offset: 0, giveUpAt: Date.now() + GIVE_UP_MS }
        // Saved before any byte moves: from here a lost answer may leave a video, and reconcile asks the channel.
        yield* input.saveProviderRef(JSON.stringify(ref))

        return later(ref, 0)
      }),

    resume: (input) => {
      // SAFETY: the ref is what `later` wrote for this attempt with JSON.stringify(ref).
      const ref = JSON.parse(input.ref) as Ref

      return upload(input.video!, ref)
    },

    // A session that never opened made nothing. After that the channel's recent uploads say whether the video landed.
    reconcile: (input) => {
      if (!input.providerRef) return Effect.succeed(ABSENT)
      const c = credentialsOf(input.credentials)
      const title = youtubeTitle(input.text)

      return call(UploadsList, withQuery(api("/youtube/v3/playlistItems"), { part: "snippet,contentDetails", playlistId: c.uploads, maxResults: 50 }), { headers: bearer(c.accessToken) }).pipe(
        Effect.map((list) => {
          const hit = list.items.find((item) => item.snippet.title === title && Date.parse(item.snippet.publishedAt) >= input.startedAt - CLOCK_SKEW_MS)

          return hit ? found({ externalId: hit.contentDetails.videoId, url: shortUrl(hit.contentDetails.videoId) }) : ABSENT
        }),
        Effect.catch((e) => Effect.succeed(unknown(`Could not ask YouTube: ${e.message}`))),
      )
    },

    // A video that is already gone answers 404, which is the state asked for.
    delete: (input) =>
      exchange(withQuery(api("/youtube/v3/videos"), { id: input.externalId }), { method: "DELETE", headers: bearer(credentialsOf(input.credentials).accessToken) }).pipe(
        Effect.asVoid,
        Effect.catchIf((e) => e instanceof Rejected && e.status === 404, () => Effect.void),
      ),

    // Google keeps the refresh token: a refresh answers only a new access token.
    refresh: (credentials) =>
      Effect.gen(function* () {
        const c = credentialsOf(credentials)

        const answer = yield* token({ grant_type: "refresh_token", refresh_token: c.refreshToken }).pipe(
          Effect.catchTag("Rejected", (e) => Effect.fail(new Unauthorized({ message: e.message }))),
        )

        return { data: { ...c, accessToken: answer.access_token }, accessExpiresAt: Date.now() + answer.expires_in * 1000 } satisfies StoredCredentials
      }),

    health: (credentials) => {
      const c = credentialsOf(credentials)

      return channelOf(c.accessToken).pipe(
        Effect.map((channel) => healthy(profileOf(channel))),
        // A spent quota says nothing about the connection.
        Effect.catchTag("RateLimited", () => Effect.succeed(healthy(profileOf(c)))),
        Effect.catch((e) => Effect.succeed(e instanceof Rejected && e.code === "no_channel" ? unhealthy(e.message) : unhealthyBy(e))),
      )
    },
  }
}
