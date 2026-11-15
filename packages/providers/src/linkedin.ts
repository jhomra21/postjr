import { linkedinCommentary } from "@postjr/domain/text"
import { Effect, Predicate, Result, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  checkDelayMs,
  type Credentials,
  done,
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
  healthy,
  unhealthy,
  unhealthyBy,
  unknown,
  type Video,
  wait,
} from "./adapter.ts"
import { decoded, parse, retryAfterAt, send, sized, UPLOAD_TIMEOUT_MS } from "./http.ts"
import { form, withQuery } from "./meta.ts"

/**
 * LinkedIn personal profiles, through the Posts, Images and Videos REST APIs
 * (learn.microsoft.com/linkedin/marketing/community-management/shares).
 * Connect is Sign In with LinkedIn using OpenID Connect plus Share on LinkedIn
 * (w_member_social). Nothing else is granted, so PostJr cannot read posts or
 * write comments: a post whose answer was lost cannot be looked up, and a
 * thread has no second part. The token lasts 60 days and has no refresh.
 *
 * Every call names its author by URN, kept in the credentials. A page would be
 * another app with its own token and an organization URN there, and nothing
 * below would change.
 */
export interface LinkedInConfig {
  readonly clientId: string
  readonly clientSecret: string
  /** https://api.linkedin.com, or the fake network's /linkedin in e2e. */
  readonly apiHost: string
  /** https://www.linkedin.com, where the consent page and the token endpoint live. */
  readonly authHost: string
  /** How often to ask LinkedIn about a processing video; e2e runs shorten it. */
  readonly checkMs?: number
  /** One timeout for every call, uploads included; e2e runs shorten it. */
  readonly timeoutMs?: number
}

/** One constant for every versioned call. LinkedIn retires a version a year after it ships and answers 426 after that. */
export const LINKEDIN_VERSION = "202610"

const SCOPES = "openid profile email w_member_social"
const CHECK_MS = 30_000

/** Images cannot be polled with w_member_social (GET /rest/images answers 403), so the post waits this long after the last upload. */
const IMAGE_SETTLE_MS = 5_000
const IMAGE_GIVE_UP_MS = 10 * 60_000
const VIDEO_GIVE_UP_MS = 60 * 60_000

/** LinkedIn takes alt text of up to 4,086 characters; PostJr keeps a margin. */
const ALT_MAX = 4_000

type LinkedInCredentials = {
  readonly accessToken: string
  /** Who posts: urn:li:person:<sub> here, urn:li:organization:<id> for a page. */
  readonly author: string
  readonly name: string
  readonly picture: string | null
  readonly expiresAt: number
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as LinkedInCredentials

interface Part {
  readonly firstByte: number
  readonly lastByte: number
  readonly uploadUrl: string
}

/**
 * What the publisher keeps between calls. Before "processing" nothing is public, and no run in those stages
 * creates the post, so reconcile may call them absent. From "processing" on, a run may have created it.
 */
interface Ref {
  readonly stage: "upload" | "finalize" | "processing" | "post"
  readonly images: ReadonlyArray<{ readonly id: string; readonly alt: string }>
  readonly videoUrn?: string
  readonly uploadToken?: string
  readonly parts?: ReadonlyArray<Part>
  /** The ETag of each part sent so far, in part order. */
  readonly etags?: ReadonlyArray<string>
  /** The finalize answer arrived. A lost one leaves this unset, and a status that still waits for the upload finalizes again. */
  readonly finalized?: boolean
  readonly giveUpAt: number
}

/** What LinkedIn answers, as far as this adapter reads it. */
const TokenAnswer = Schema.Struct({ access_token: Schema.String, expires_in: Schema.Finite, scope: Schema.optional(Schema.String) })

const UserInfo = Schema.Struct({
  sub: Schema.String,
  name: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  picture: Schema.optional(Schema.String),
})

const ImageInit = Schema.Struct({ value: Schema.Struct({ uploadUrl: Schema.String, image: Schema.String }) })

const VideoInit = Schema.Struct({
  value: Schema.Struct({
    video: Schema.String,
    uploadToken: Schema.String,
    uploadInstructions: Schema.Array(Schema.Struct({ firstByte: Schema.Finite, lastByte: Schema.Finite, uploadUrl: Schema.String })),
  }),
})

const VideoStatus = Schema.Struct({ status: Schema.optional(Schema.String), processingFailureReason: Schema.optional(Schema.String) })

/**
 * LinkedIn's answer as an error. REST errors come as {status, code, message}, OAuth errors as {error,
 * error_description}. 426 is a retired Linkedin-Version, which no retry mends. 422 DUPLICATE_POST is
 * LinkedIn refusing text it already has from this member.
 */
export const linkedinError = (status: number, text: string, retryAfter: string | null = null): PublishError => {
  const body = parse(text)
  const pick = (...values: ReadonlyArray<unknown>) => values.find((v): v is string => Predicate.isString(v) && v.length > 0)
  const message = pick(body?.message, body?.error_description, text) ?? `LinkedIn error ${status}`

  if (status === 401) return new Unauthorized({ message })

  if (status === 426) return new Rejected({ code: "version_retired", message: `LinkedIn no longer accepts API version ${LINKEDIN_VERSION}. PostJr needs an update.`, status })

  if (status === 429) return new RateLimited({ retryAt: retryAfterAt(retryAfter), message })

  if (status >= 500) return new Ambiguous({ message, status })

  if (status === 422 && /duplicate/i.test(`${pick(body?.code) ?? ""} ${message}`)) {
    return new Rejected({ code: "duplicate_post", message: "LinkedIn refused this as a duplicate of an earlier post. Change the text and try again.", status })
  }

  return new Rejected({ code: pick(body?.code, body?.error) ?? String(status), message, status })
}

const profileOf = (c: Pick<LinkedInCredentials, "name" | "picture"> & { readonly sub: string }): Profile => ({
  externalId: c.sub,
  handle: c.name,
  displayName: null,
  avatarUrl: c.picture,
})

/** The member id the author URN carries. */
const subOf = (author: string) => author.slice(author.lastIndexOf(":") + 1)

const publishedOf = (urn: string): Published => ({ externalId: urn, url: `https://www.linkedin.com/feed/update/${urn}/` })

const dateOf = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })

export const linkedinAdapter = (config: LinkedInConfig): Adapter => {
  const checkMs = config.checkMs ?? CHECK_MS
  const settleMs = Math.min(checkMs, IMAGE_SETTLE_MS)
  const api = (path: string) => `${config.apiHost}${path}`

  /** One call to LinkedIn, judged by its status. */
  const exchange = (url: string, init: RequestInit, timeoutMs?: number) =>
    Effect.gen(function* () {
      const response = yield* send(url, init, config.timeoutMs ?? timeoutMs)

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new Ambiguous({ message: `LinkedIn's answer was cut off (${response.status})`, status: response.status }),
      })

      if (!response.ok) return yield* linkedinError(response.status, text, response.headers.get("retry-after"))

      return { response, text }
    })

  /** A success whose body is not the schema's shape (the answer LinkedIn documents for the endpoint, which the e2e fake repeats) is Ambiguous: LinkedIn did act. */
  const call = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init: RequestInit, timeoutMs?: number) =>
    Effect.flatMap(exchange(url, init, timeoutMs), ({ response, text }) => decoded(response, schema, text))

  const rest = (c: LinkedInCredentials, method: string, body?: Readonly<Record<string, JsonValue>>, extra: Readonly<Record<string, string>> = {}): RequestInit => {
    const headers = { authorization: `Bearer ${c.accessToken}`, "linkedin-version": LINKEDIN_VERSION, "x-restli-protocol-version": "2.0.0", ...extra }

    if (body === undefined) return { method, headers }

    return { method, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }
  }

  const userInfo = (accessToken: string) => call(UserInfo, api("/v2/userinfo"), { headers: { authorization: `Bearer ${accessToken}` } })

  const later = (ref: Ref, checkAfterMs: number) => wait({ ref: JSON.stringify(ref), phase: "media", checkAfterMs, giveUpAt: ref.giveUpAt })

  /** An image in two calls: register it, then send its bytes (with location already stripped) to the upload URL. */
  const uploadImage = (c: LinkedInCredentials, image: Image) =>
    Effect.gen(function* () {
      const init = yield* call(ImageInit, api("/rest/images?action=initializeUpload"), rest(c, "POST", { initializeUploadRequest: { owner: c.author } }))
      const bytes = yield* image.read

      const sent = yield* send(
        init.value.uploadUrl,
        { method: "PUT", headers: { authorization: `Bearer ${c.accessToken}`, "content-type": image.mime }, body: bytes },
        config.timeoutMs ?? UPLOAD_TIMEOUT_MS,
      )

      // An upload URL answers 401 once it is spent or expired, which says nothing about the sign-in.
      if (sent.status === 401) return yield* new Rejected({ code: "upload_refused", message: "LinkedIn refused the image upload.", status: 401 })

      if (!sent.ok) return yield* linkedinError(sent.status, yield* Effect.promise(() => sent.text().catch(() => "")), sent.headers.get("retry-after"))

      return { id: init.value.image, alt: image.alt }
    })

  /** The post. No idempotency key exists, so a lost answer is never repeated: it goes to reconcile. */
  const create = (c: LinkedInCredentials, text: string, ref: Ref): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const alt = (a: string) => Array.from(a).slice(0, ALT_MAX).join("")

      const content =
        ref.videoUrn !== undefined
          ? { media: { id: ref.videoUrn } }
          : ref.images.length === 1
            ? { media: { id: ref.images[0]!.id, altText: alt(ref.images[0]!.alt) } }
            : ref.images.length > 1
              ? { multiImage: { images: ref.images.map((i) => ({ id: i.id, altText: alt(i.alt) })) } }
              : undefined

      const { response } = yield* exchange(
        api("/rest/posts"),
        rest(c, "POST", {
          author: c.author,
          commentary: linkedinCommentary(text),
          visibility: "PUBLIC",
          distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
          lifecycleState: "PUBLISHED",
          isReshareDisabledByAuthor: false,
          content,
        }),
        UPLOAD_TIMEOUT_MS,
      )

      const urn = response.headers.get("x-restli-id")

      if (!urn) return yield* new Ambiguous({ message: "LinkedIn created the post but did not say which one.", status: response.status })

      return done(publishedOf(urn))
    })

  /** Sends the next part to its own upload URL; a part sent again replaces itself, so a lost answer just sends it again. */
  const uploadPart = (video: Video, ref: Ref): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const etags = ref.etags ?? []
      const part = ref.parts![etags.length]!
      const length = Math.min(part.lastByte + 1, video.bytes) - part.firstByte
      const body = sized(yield* video.openRange(part.firstByte, length), length)

      const sent = yield* Effect.result(
        send(part.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body }, config.timeoutMs ?? UPLOAD_TIMEOUT_MS),
      )

      if (Result.isFailure(sent)) return later(ref, checkMs)
      const response = sent.success

      if (response.status === 429 || response.status >= 500) return later(ref, checkMs)

      if (!response.ok) {
        return yield* new Rejected({ code: "upload_refused", message: `LinkedIn refused a part of the video (${response.status}); its upload link may have expired.`, status: response.status })
      }

      const etag = response.headers.get("etag")

      if (!etag) return yield* new Rejected({ code: "upload_no_etag", message: "LinkedIn took a part of the video but gave no ETag, so the upload cannot be finished." })
      const sentParts = [...etags, etag]

      return later(sentParts.length === ref.parts!.length ? { ...ref, etags: sentParts, stage: "finalize" } : { ...ref, etags: sentParts }, 0)
    })

  const finalize = (c: LinkedInCredentials, ref: Ref, checks: number) =>
    Effect.gen(function* () {
      const answer = yield* Effect.result(
        exchange(api("/rest/videos?action=finalizeUpload"), rest(c, "POST", { finalizeUploadRequest: { video: ref.videoUrn!, uploadToken: ref.uploadToken!, uploadedPartIds: [...ref.etags!] } })),
      )

      if (Result.isSuccess(answer)) return later({ ...ref, stage: "processing", finalized: true }, checkDelayMs(checks, checkMs))

      // A lost answer may have finalized the upload: the next check asks the status before finalizing again.
      if (answer.failure instanceof Ambiguous || answer.failure instanceof RateLimited) return later({ ...ref, stage: "processing" }, checkDelayMs(checks, checkMs))

      return yield* answer.failure
    })

  const processing = (c: LinkedInCredentials, text: string, ref: Ref, checks: number): Effect.Effect<Step, PublishError> =>
    Effect.gen(function* () {
      const answer = yield* Effect.result(call(VideoStatus, api(`/rest/videos/${encodeURIComponent(ref.videoUrn!)}`), rest(c, "GET")))

      // Reading the status changes nothing, so a failed read only means asking again later.
      if (Result.isFailure(answer)) {
        if (answer.failure instanceof Ambiguous || answer.failure instanceof RateLimited) return later(ref, checkDelayMs(checks, checkMs))

        return yield* answer.failure
      }

      switch (answer.success.status) {
        case "AVAILABLE":
          return yield* create(c, text, { ...ref, stage: "post" })
        case "PROCESSING_FAILED":
          return yield* new Rejected({ code: "processing_failed", message: `LinkedIn could not process the video${answer.success.processingFailureReason ? `: ${answer.success.processingFailureReason}` : "."}` })
        case "WAITING_UPLOAD":
          return ref.finalized ? later(ref, checkDelayMs(checks, checkMs)) : yield* finalize(c, ref, checks)
        default:
          return later(ref, checkDelayMs(checks, checkMs))
      }
    })

  return {
    network: "linkedin",

    oauth: {
      // A confidential web client; LinkedIn's flow takes no PKCE here and sends no prompt, which would break a first connect.
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/oauth/v2/authorization`, { response_type: "code", client_id: config.clientId, redirect_uri: redirectUri, state, scope: SCOPES }),
      // The code lasts 30 minutes; the callback trades it at once.
      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const token = yield* call(
            TokenAnswer,
            `${config.authHost}/oauth/v2/accessToken`,
            form({ grant_type: "authorization_code", code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: redirectUri }),
          )

          if (!(token.scope ?? "").split(/[\s,]+/).includes("w_member_social")) {
            return yield* new Rejected({ code: "scope_missing", message: "PostJr needs permission to post for you. Connect again and allow it." })
          }

          const user = yield* userInfo(token.access_token)
          const name = user.name ?? user.email ?? user.sub

          const stored: StoredCredentials = {
            data: { accessToken: token.access_token, author: `urn:li:person:${user.sub}`, name, picture: user.picture ?? null, expiresAt: Date.now() + token.expires_in * 1000 } satisfies LinkedInCredentials,
            accessExpiresAt: Date.now() + token.expires_in * 1000,
          }

          return { stored, profile: profileOf({ sub: user.sub, name, picture: user.picture ?? null }) }
        }),
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)

        if (input.video) {
          const init = yield* call(
            VideoInit,
            api("/rest/videos?action=initializeUpload"),
            rest(c, "POST", { initializeUploadRequest: { owner: c.author, fileSizeBytes: input.video.bytes, uploadCaptions: false, uploadThumbnail: false } }),
          )

          const ref: Ref = {
            stage: "upload", images: [], videoUrn: init.value.video, uploadToken: init.value.uploadToken, parts: init.value.uploadInstructions, etags: [],
            giveUpAt: Date.now() + VIDEO_GIVE_UP_MS,
          }

          yield* input.saveProviderRef(JSON.stringify(ref))

          // Every part goes in a queue message of its own, with the whole budget for one upload.
          return later(ref, 0)
        }

        // One after another, so LinkedIn gets them in the post's order.
        const images = yield* Effect.forEach(input.images, (image) => uploadImage(c, image))
        const ref: Ref = { stage: "post", images, giveUpAt: Date.now() + IMAGE_GIVE_UP_MS }
        // Saved for text alone too: reconcile then knows the post call may have happened.
        yield* input.saveProviderRef(JSON.stringify(ref))

        return images.length > 0 ? later(ref, settleMs) : yield* create(c, input.text, ref)
      }),

    resume: (input) => {
      const c = credentialsOf(input.credentials)
      // SAFETY: the ref is what `later` wrote for this attempt with JSON.stringify(ref).
      const ref = JSON.parse(input.ref) as Ref

      switch (ref.stage) {
        case "upload":
          return uploadPart(input.video!, ref)
        case "finalize":
          return finalize(c, ref, input.checkCount)
        case "processing":
          return processing(c, input.text, ref, input.checkCount)
        case "post":
          return create(c, input.text, ref)
      }
    },

    // LinkedIn offers no way to read back what a w_member_social token wrote, so a create whose answer was lost stays with the owner.
    reconcile: (input) => {
      if (!input.providerRef) return Effect.succeed(ABSENT)
      // SAFETY: the ref is what publish or `later` wrote for this attempt with JSON.stringify(ref).
      const ref = JSON.parse(input.providerRef) as Ref

      return Effect.succeed(
        ref.stage === "upload" || ref.stage === "finalize"
          ? ABSENT
          : unknown("LinkedIn does not let PostJr read your posts, so it cannot tell whether this one went out. Look for it on your LinkedIn profile: mark it published here if it is there, or schedule the post again if not."),
      )
    },

    // A post that is already gone answers 204 too; 404 is taken the same way.
    delete: (input) =>
      exchange(api(`/rest/posts/${encodeURIComponent(input.externalId)}`), rest(credentialsOf(input.credentials), "DELETE", undefined, { "x-restli-method": "DELETE" })).pipe(
        Effect.asVoid,
        Effect.catchIf((e) => e instanceof Rejected && e.status === 404, () => Effect.void),
      ),

    // No refresh: the 60-day token ends on a date known from connect, and health asks to reconnect once it has.
    health: (credentials) => {
      const c = credentialsOf(credentials)
      const known = profileOf({ sub: subOf(c.author), name: c.name, picture: c.picture })

      if (c.expiresAt <= Date.now()) return Effect.succeed(unhealthy(`LinkedIn's 60-day sign-in ended on ${dateOf(c.expiresAt)}. Reconnect LinkedIn to keep posting.`))

      return userInfo(c.accessToken).pipe(
        Effect.map((user) => healthy(profileOf({ sub: user.sub, name: user.name ?? c.name, picture: user.picture ?? null }))),
        Effect.catchTag("RateLimited", () => Effect.succeed(healthy(known))),
        Effect.catch((e) => Effect.succeed(unhealthyBy(e))),
      )
    },
  }
}
