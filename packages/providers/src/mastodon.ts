import { MASTODON_DEFAULTS, type MastodonInstanceLimits } from "@postjr/domain/networks"
import { Effect, Schema } from "effect"
import { ABSENT, type Adapter, Ambiguous, type Credentials, done, found, healthy, type Image, type Profile, RateLimited, Rejected, type ReplyTo, unhealthyBy, unknown, type Video, wait } from "./adapter.ts"
import { failure, json, maybe, multipartFile, send, UPLOAD_TIMEOUT_MS } from "./http.ts"

const MASTODON_SCOPES = "read:accounts read:statuses write:statuses write:media"

/** Mastodon keeps an Idempotency-Key for one hour; replay only well inside that window. */
const REPLAY_WINDOW_MS = 55 * 60 * 1000

/**
 * Media still processing (HTTP 202) is checked again after this long, until the
 * give-up time. Video transcodes take longer, and each check costs queue
 * operations (10,000 a day on the Free plan), so video is checked less often.
 */
const MEDIA_CHECK_MS = { image: 3000, video: 10_000 } as const
const MEDIA_GIVE_UP_MS = { image: 10 * 60 * 1000, video: 30 * 60 * 1000 } as const

type MastoCredentials = {
  readonly domain: string
  readonly token: string
  readonly accountId: string
}

/** What Mastodon answers, as far as this adapter reads it. */
const MastoAccount = Schema.Struct({ id: Schema.String, acct: Schema.String, display_name: Schema.String, avatar: Schema.String, followers_count: maybe(Schema.Finite) })
const Id = Schema.Struct({ id: Schema.String })
const Status = Schema.Struct({ id: Schema.String, url: Schema.String })

const Instance = Schema.Struct({
  configuration: maybe(
    Schema.Struct({
      statuses: maybe(Schema.Struct({ max_characters: maybe(Schema.Finite), max_media_attachments: maybe(Schema.Finite), characters_reserved_per_url: maybe(Schema.Finite) })),
      media_attachments: maybe(
        Schema.Struct({ image_size_limit: maybe(Schema.Finite), image_matrix_limit: maybe(Schema.Finite), video_size_limit: maybe(Schema.Finite), video_matrix_limit: maybe(Schema.Finite) }),
      ),
    }),
  ),
})

// SAFETY: the worker hands back what connect wrote for this channel, encrypted and unchanged.
const creds = (c: Credentials) => c as MastoCredentials
const auth = (c: MastoCredentials) => ({ authorization: `Bearer ${c.token}` })

/** Mastodon sends X-RateLimit-Reset as an ISO 8601 time. */
const retryAt = (r: Response) => {
  const reset = Date.parse(r.headers.get("x-ratelimit-reset") ?? "")

  return Number.isNaN(reset) ? null : reset
}

/**
 * Set once by `adapters` when FAKE_PROVIDER_URL is set (local e2e runs, never production):
 * the fake network then serves every Mastodon server under `<fake>/mastodon/<domain>`.
 */
let fakeOrigin: string | undefined

export const useFakeMastodon = (base: string | undefined) => {
  fakeOrigin = base
}

const origin = (domain: string) => (fakeOrigin ? `${fakeOrigin}/${domain}` : `https://${domain}`)

/** Accepts "mastodon.social", "https://mastodon.social/", or "@me@mastodon.social". */
export const normalizeInstance = (input: string): string | null => {
  const raw = input.trim().toLowerCase().replace(/^@?[^@\s]+@/, "")

  try {
    const host = new URL(raw.includes("://") ? raw : `https://${raw}`).host

    return /^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/.test(host) ? host : null
  } catch {
    return null
  }
}

export const fetchInstanceLimits = (domain: string): Effect.Effect<MastodonInstanceLimits, Rejected | Ambiguous | RateLimited> =>
  Effect.gen(function* () {
    const response = yield* send(`${origin(domain)}/api/v2/instance`, {})

    if (!response.ok) return yield* new Rejected({ code: "instance", message: `${domain} did not answer as a Mastodon server (${response.status}).` })

    const c = (yield* json(response, Instance)).configuration

    return {
      maxChars: c?.statuses?.max_characters ?? MASTODON_DEFAULTS.maxChars,
      maxImages: c?.statuses?.max_media_attachments ?? MASTODON_DEFAULTS.maxImages,
      urlLength: c?.statuses?.characters_reserved_per_url ?? MASTODON_DEFAULTS.urlLength,
      imageBytes: c?.media_attachments?.image_size_limit ?? MASTODON_DEFAULTS.imageBytes,
      imagePixels: c?.media_attachments?.image_matrix_limit ?? MASTODON_DEFAULTS.imagePixels,
      videoBytes: c?.media_attachments?.video_size_limit ?? MASTODON_DEFAULTS.videoBytes,
      videoPixels: c?.media_attachments?.video_matrix_limit ?? MASTODON_DEFAULTS.videoPixels,
    }
  })

export const registerApp = (domain: string, redirectUri: string, website: string) =>
  Effect.gen(function* () {
    const response = yield* send(`${origin(domain)}/api/v1/apps`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "PostJr", redirect_uris: redirectUri, scopes: MASTODON_SCOPES, website }),
    })

    if (!response.ok) return yield* failure(response, retryAt)
    const app = yield* json(response, Schema.Struct({ client_id: Schema.String, client_secret: Schema.String }))

    return { clientId: app.client_id, clientSecret: app.client_secret }
  })

/**
 * `promptLogin` asks the server to sign in again, so a second account on the
 * same server can be chosen (docs.joinmastodon.org/methods/oauth). Mastodon
 * 5.0 and later take `prompt=login`: "If they are already logged in, they will
 * be asked to log out first." Older servers (2.6 and later) take only
 * `force_login`, which shows the consent screen again instead of approving at
 * once, but does not sign the browser out.
 */
export const authorizeUrl = (o: { domain: string; clientId: string; redirectUri: string; state: string; codeChallenge: string; promptLogin?: boolean }) => {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: o.clientId,
    redirect_uri: o.redirectUri,
    scope: MASTODON_SCOPES,
    state: o.state,
    code_challenge: o.codeChallenge,
    code_challenge_method: "S256",
  })

  if (o.promptLogin) {
    params.set("prompt", "login")
    params.set("force_login", "true")
  }

  return `${origin(o.domain)}/oauth/authorize?${params}`
}

const verify = (domain: string, token: string) =>
  Effect.gen(function* () {
    const response = yield* send(`${origin(domain)}/api/v1/accounts/verify_credentials`, { headers: { authorization: `Bearer ${token}` } })

    if (!response.ok) return yield* failure(response, retryAt)

    return yield* json(response, MastoAccount)
  })

const toProfile = (domain: string, a: typeof MastoAccount.Type): Profile => ({
  // Account ids are unique per server only.
  externalId: `${a.id}@${domain}`,
  handle: a.acct.includes("@") ? `@${a.acct}` : `@${a.acct}@${domain}`,
  displayName: a.display_name || null,
  avatarUrl: a.avatar || null,
  ...(a.followers_count != null && { followers: a.followers_count }),
})

/** Exchanges the authorization code. Mastodon user tokens do not expire and have no refresh token. */
export const exchangeCode = (o: { domain: string; clientId: string; clientSecret: string; redirectUri: string; code: string; verifier: string }) =>
  Effect.gen(function* () {
    const response = yield* send(`${origin(o.domain)}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: o.code,
        client_id: o.clientId,
        client_secret: o.clientSecret,
        redirect_uri: o.redirectUri,
        code_verifier: o.verifier,
        scope: MASTODON_SCOPES,
      }),
    })

    if (!response.ok) return yield* failure(response, retryAt)
    const { access_token } = yield* json(response, Schema.Struct({ access_token: Schema.String }))
    const account = yield* verify(o.domain, access_token)

    return {
      stored: { data: { domain: o.domain, token: access_token, accountId: account.id }, accessExpiresAt: null },
      profile: toProfile(o.domain, account),
    }
  })

const mediaId = (response: Response) =>
  Effect.gen(function* () {
    if (!response.ok && response.status !== 202) return yield* failure(response, retryAt)

    return (yield* json(response, Id)).id
  })

const uploadImage = (c: MastoCredentials, image: Image) =>
  Effect.gen(function* () {
    const form = new FormData()
    form.append("file", new Blob([yield* image.read], { type: image.mime }), `image.${image.mime.split("/")[1] ?? "jpg"}`)
    form.append("description", image.alt)

    return yield* mediaId(yield* send(`${origin(c.domain)}/api/v2/media`, { method: "POST", headers: auth(c), body: form }))
  })

/** Streams the video from storage into the request; it is never held in memory. */
const uploadVideo = (c: MastoCredentials, video: Video) =>
  Effect.gen(function* () {
    const file = { field: "file", name: video.mime === "video/quicktime" ? "video.mov" : "video.mp4", mime: video.mime, bytes: video.bytes, stream: yield* video.open }
    const { body, contentType } = multipartFile({ description: video.alt }, file)
    const init = { method: "POST", headers: { ...auth(c), "content-type": contentType }, body }

    return yield* mediaId(yield* send(`${origin(c.domain)}/api/v2/media`, init, UPLOAD_TIMEOUT_MS))
  })

interface MediaRef {
  readonly mediaIds: ReadonlyArray<string>
  /** Absent in refs saved before video support, which were always images. */
  readonly kind?: "image" | "video"
}

/**
 * 200 means the attachment is ready, 206 that the server is still processing
 * it. This read changes nothing, so a server error or a dropped connection
 * here only means "not ready yet"; the give-up time bounds the waiting.
 */
const mediaReady = (c: MastoCredentials, id: string) =>
  Effect.gen(function* () {
    const check = yield* send(`${origin(c.domain)}/api/v1/media/${id}`, { headers: auth(c) })

    if (check.status === 200) return true

    if (check.status === 206 || check.status >= 500) return false

    return yield* failure(check, retryAt)
  }).pipe(Effect.catchTag("Ambiguous", () => Effect.succeed(false)))

const waitForMedia = (ref: string, kind: "image" | "video") =>
  wait({ ref, phase: "media", checkAfterMs: MEDIA_CHECK_MS[kind], giveUpAt: Date.now() + MEDIA_GIVE_UP_MS[kind] })

const postStatus = (c: MastoCredentials, text: string, mediaIds: ReadonlyArray<string>, idempotencyKey: string, replyTo: ReplyTo | null) =>
  Effect.gen(function* () {
    const response = yield* send(`${origin(c.domain)}/api/v1/statuses`, {
      method: "POST",
      headers: { ...auth(c), "content-type": "application/json", "idempotency-key": idempotencyKey },
      body: JSON.stringify({ status: text, media_ids: mediaIds, visibility: "public", in_reply_to_id: replyTo?.parentId }),
    })

    if (!response.ok) return yield* failure(response, retryAt)
    const status = yield* json(response, Status)

    return { externalId: status.id, url: status.url }
  })

const postWhenReady = (c: MastoCredentials, text: string, ref: string, idempotencyKey: string, replyTo: ReplyTo | null) =>
  Effect.gen(function* () {
    // SAFETY: the ref is what this adapter wrote for the attempt with JSON.stringify of a MediaRef.
    const { mediaIds, kind = "image" } = JSON.parse(ref) as MediaRef
    const ready = yield* Effect.forEach(mediaIds, (id) => mediaReady(c, id), { concurrency: "unbounded" })

    if (!ready.every(Boolean)) return waitForMedia(ref, kind)

    return done(yield* postStatus(c, text, mediaIds, idempotencyKey, replyTo))
  })

const plain = (html: string) =>
  html
    .replace(/<br\s*\/?>/g, "\n")
    .replace(/<\/p><p>/g, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()

export const mastodonAdapter: Adapter = {
  network: "mastodon",

  publish: (input) =>
    Effect.gen(function* () {
      const c = creds(input.credentials)
      const mediaIds = input.video ? [yield* uploadVideo(c, input.video)] : yield* Effect.forEach(input.images, (image) => uploadImage(c, image))
      // Saved even when empty: a stored ref means the status request may have been sent.
      const ref = JSON.stringify({ mediaIds, kind: input.video ? "video" : "image" } satisfies MediaRef)
      yield* input.saveProviderRef(ref)

      // A video is never ready this soon, and its upload may have used most of the 60 s budget for this call.
      if (input.video) return waitForMedia(ref, "video")

      return mediaIds.length === 0 ? done(yield* postStatus(c, input.text, mediaIds, input.idempotencyKey, input.replyTo)) : yield* postWhenReady(c, input.text, ref, input.idempotencyKey, input.replyTo)
    }),

  resume: (input) => postWhenReady(creds(input.credentials), input.text, input.ref, input.idempotencyKey, input.replyTo),

  /**
   * Inside the replay window, re-sending with the same Idempotency-Key returns
   * the status the first request created, or creates it exactly once. After
   * that, look for the text among statuses posted since the attempt started.
   */
  reconcile: (input) =>
    Effect.gen(function* () {
      const c = creds(input.credentials)

      if (!input.providerRef) return ABSENT
      // SAFETY: the ref is what this adapter wrote for the attempt with JSON.stringify of a MediaRef.
      const { mediaIds } = JSON.parse(input.providerRef) as MediaRef

      if (input.now - input.startedAt < REPLAY_WINDOW_MS) {
        return yield* postStatus(c, input.text, mediaIds, input.idempotencyKey, input.replyTo).pipe(
          Effect.map(found),
          Effect.catch((e) => Effect.succeed(unknown(`Replay failed: ${e.message}`))),
        )
      }

      const response = yield* send(`${origin(c.domain)}/api/v1/accounts/${c.accountId}/statuses?limit=40&exclude_reblogs=true`, { headers: auth(c) })

      if (!response.ok) return unknown(`Listing statuses returned ${response.status}`)
      const statuses = yield* json(response, Schema.Array(Schema.Struct({ ...Status.fields, content: Schema.String, created_at: Schema.String })))
      const since = input.startedAt - 60_000
      const target = plain(input.text.replace(/\s+/g, " "))
      const match = statuses.find((s) => Date.parse(s.created_at) >= since && plain(s.content) === target)

      if (match) return found({ externalId: match.id, url: match.url })
      const oldest = statuses.at(-1)

      return oldest && Date.parse(oldest.created_at) < since ? ABSENT : unknown("Not found among recent statuses")
    }).pipe(Effect.catch((e) => Effect.succeed(unknown(e.message)))),

  /**
   * 404 means the status is already gone. delete_media removes its attachments
   * at once instead of keeping them a day for a redraft (Mastodon 4.4+; older
   * servers ignore it).
   */
  delete: (input) =>
    Effect.gen(function* () {
      const c = creds(input.credentials)
      const url = `${origin(c.domain)}/api/v1/statuses/${encodeURIComponent(input.externalId)}?delete_media=true`
      const response = yield* send(url, { method: "DELETE", headers: auth(c) })

      if (!response.ok && response.status !== 404) return yield* failure(response, retryAt)
    }),

  counts: (input) =>
    Effect.gen(function* () {
      const c = creds(input.credentials)
      const response = yield* send(`${origin(c.domain)}/api/v1/statuses/${encodeURIComponent(input.externalId)}`, { headers: auth(c) })

      if (!response.ok) return yield* failure(response, retryAt)
      const status = yield* json(response, Schema.Struct({ favourites_count: maybe(Schema.Finite), replies_count: maybe(Schema.Finite), reblogs_count: maybe(Schema.Finite) }))

      return {
        ...(status.favourites_count != null && { likes: status.favourites_count }),
        ...(status.replies_count != null && { replies: status.replies_count }),
        ...(status.reblogs_count != null && { reposts: status.reblogs_count }),
      }
    }),

  health: (credentials) => {
    const c = creds(credentials)

    return verify(c.domain, c.token).pipe(
      Effect.map((a) => healthy(toProfile(c.domain, a))),
      Effect.catch((e) => Effect.succeed(unhealthyBy(e))),
    )
  },
}
