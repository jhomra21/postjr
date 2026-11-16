import { bskyFacets } from "@postjr/domain/text"
import { Effect, Predicate, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  type Credentials,
  done,
  found,
  healthy,
  type Image,
  type Profile,
  Rejected,
  type ReplyTo,
  type StoredCredentials,
  unhealthy,
  unhealthyBy,
  unreachable,
  Unauthorized,
  unknown,
  type Video,
  wait,
} from "./adapter.ts"
import { failure, json, maybe, send, sized, UPLOAD_TIMEOUT_MS } from "./http.ts"

const APPVIEW = "https://public.api.bsky.app"
const COLLECTION = "app.bsky.feed.post"

/** Bluesky's video service transcodes uploads and writes the result to the user's PDS. */
const VIDEO_SERVICE = "https://video.bsky.app"
const VIDEO_CHECK_MS = 5000
const VIDEO_GIVE_UP_MS = 15 * 60 * 1000

/** What createSession and refreshSession answer. */
const Session = Schema.Struct({
  did: Schema.String,
  handle: Schema.String,
  accessJwt: Schema.String,
  refreshJwt: Schema.String,
  didDoc: Schema.optional(Schema.Struct({ service: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, serviceEndpoint: Schema.String }))) })),
})

type Session = typeof Session.Type

type BskyCredentials = {
  readonly did: string
  readonly handle: string
  readonly pds: string
  readonly accessJwt: string
  readonly refreshJwt: string
}

// SAFETY: the worker hands back what `stored` below wrote for this channel, encrypted and unchanged.
const creds = (c: Credentials) => c as BskyCredentials

/** A blob as the PDS answers uploadBlob and the video service answers a finished job: the record embeds it as is. */
const BlobRef = Schema.Struct({
  $type: Schema.Literal("blob"),
  ref: Schema.Struct({ $link: Schema.String }),
  mimeType: Schema.String,
  size: Schema.Finite,
})

type BlobRef = typeof BlobRef.Type

interface ImageEmbed {
  readonly $type: "app.bsky.embed.images"
  readonly images: ReadonlyArray<{ readonly alt: string; readonly image: BlobRef; readonly aspectRatio: { readonly width: number; readonly height: number } }>
}

interface VideoEmbed {
  readonly $type: "app.bsky.embed.video"
  readonly video: BlobRef
  readonly alt: string
  readonly aspectRatio: { readonly width: number; readonly height: number }
}

/** Bluesky sends RateLimit-Reset in epoch seconds. */
const retryAt = (r: Response) => {
  const reset = Number(r.headers.get("ratelimit-reset"))

  return reset ? reset * 1000 : null
}

const jwtExpiry = (jwt: string): number | null => {
  try {
    const payload = JSON.parse(atob(jwt.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")))

    return Predicate.isNumber(payload.exp) ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

const stored = (session: Session, pds: string): StoredCredentials => ({
  data: { did: session.did, handle: session.handle, pds, accessJwt: session.accessJwt, refreshJwt: session.refreshJwt },
  accessExpiresAt: jwtExpiry(session.accessJwt),
})

const pdsOf = (session: Session, fallback: string) =>
  session.didDoc?.service?.find((s) => s.id === "#atproto_pds")?.serviceEndpoint ?? fallback

/** Expired or invalid tokens come back as 400 with an error name, not always 401. */
const authAware = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E | Unauthorized> =>
  Effect.mapError(effect, (e): E | Unauthorized =>
    e instanceof Rejected && ["ExpiredToken", "InvalidToken", "AuthenticationRequired"].includes(e.code) ? new Unauthorized({ message: e.message }) : e,
  )

const xrpc = (base: string, method: string, init: RequestInit = {}, timeoutMs?: number) =>
  send(`${base.replace(/\/$/, "")}/xrpc/${method}`, init, timeoutMs)

const S32 = "234567abcdefghijklmnopqrstuvwxyz"

/** A record key in AT Protocol TID format: microsecond timestamp plus a 10-bit clock id, base32-sortable. */
const tid = (nowMs: number): string => {
  const micros = BigInt(nowMs) * 1000n + BigInt(Math.floor(Math.random() * 1000))
  let value = (micros << 10n) | BigInt(Math.floor(Math.random() * 1024))
  let out = ""

  for (let i = 0; i < 13; i++) {
    out = S32[Number(value & 31n)]! + out
    value >>= 5n
  }

  return out
}

const AppViewProfile = Schema.Struct({ displayName: maybe(Schema.String), avatar: maybe(Schema.String), followersCount: maybe(Schema.Finite) })

const profile = (did: string, handle: string): Effect.Effect<Profile> =>
  send(`${APPVIEW}/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`, {}).pipe(
    Effect.flatMap((r) => (r.ok ? json(r, AppViewProfile) : Effect.succeed<typeof AppViewProfile.Type>({}))),
    Effect.map((p) => ({ externalId: did, handle, displayName: p.displayName ?? null, avatarUrl: p.avatar ?? null, ...(p.followersCount != null && { followers: p.followersCount }) })),
    Effect.orElseSucceed(() => ({ externalId: did, handle, displayName: null, avatarUrl: null })),
  )

export const connectBluesky = (input: { identifier: string; appPassword: string; service?: string | undefined }) =>
  Effect.gen(function* () {
    const service = input.service?.trim() || "https://bsky.social"

    const response = yield* xrpc(service, "com.atproto.server.createSession", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier: input.identifier.trim().replace(/^@/, ""), password: input.appPassword.trim() }),
    })

    if (!response.ok) return yield* failure(response, retryAt)
    const session = yield* json(response, Session)

    return { stored: stored(session, pdsOf(session, service)), profile: yield* profile(session.did, session.handle) }
  })

const resolveDid = (handle: string) =>
  send(`${APPVIEW}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`, {}).pipe(
    Effect.flatMap((r) => (r.ok ? json(r, Schema.Struct({ did: Schema.String })).pipe(Effect.map((x) => x.did)) : Effect.succeed(null))),
    Effect.orElseSucceed(() => null),
  )

interface FacetRecord {
  readonly index: { readonly byteStart: number; readonly byteEnd: number }
  readonly features: ReadonlyArray<Record<string, string>>
}

/**
 * Mentions beyond this many distinct handles stay plain text. Each handle costs
 * one lookup, and the Free plan allows 50 external requests per invocation,
 * shared by the whole queue batch.
 */
const MAX_MENTION_LOOKUPS = 5

const facets = (text: string): Effect.Effect<ReadonlyArray<FacetRecord>> =>
  Effect.gen(function* () {
    const all = bskyFacets(text)
    const handles = [...new Set(all.flatMap((f) => (f.feature.kind === "mention" ? [f.feature.handle] : [])))].slice(0, MAX_MENTION_LOOKUPS)
    const dids = new Map(yield* Effect.forEach(handles, (h) => Effect.map(resolveDid(h), (did) => [h, did] as const), { concurrency: "unbounded" }))

    return all.flatMap((f): Array<FacetRecord> => {
      const index = { byteStart: f.byteStart, byteEnd: f.byteEnd }

      switch (f.feature.kind) {
        case "link":
          return [{ index, features: [{ $type: "app.bsky.richtext.facet#link", uri: f.feature.uri }] }]
        case "tag":
          return [{ index, features: [{ $type: "app.bsky.richtext.facet#tag", tag: f.feature.tag }] }]
        case "mention": {
          const did = dids.get(f.feature.handle)

          return did ? [{ index, features: [{ $type: "app.bsky.richtext.facet#mention", did }] }] : []
        }
      }
    })
  })


const uploadImage = (c: BskyCredentials, image: Image) =>
  Effect.gen(function* () {
    const response = yield* xrpc(c.pds, "com.atproto.repo.uploadBlob", {
      method: "POST",
      headers: { authorization: `Bearer ${c.accessJwt}`, "content-type": image.mime },
      body: yield* image.read,
    })

    if (!response.ok) return yield* failure(response, retryAt)
    const { blob } = yield* json(response, Schema.Struct({ blob: BlobRef }))

    return { alt: image.alt, image: blob, aspectRatio: { width: image.width, height: image.height } }
  })

const postUrl = (c: BskyCredentials, rkey: string) => `https://bsky.app/profile/${c.handle}/post/${rkey}`

const Strong = Schema.Struct({ uri: Schema.String, cid: Schema.String })

/** A reply names its thread's first post (root) and the post it answers (parent), each by uri and cid. The cid is read from the record. */
const replyRefs = (c: BskyCredentials, replyTo: ReplyTo) =>
  Effect.gen(function* () {
    const strong = (uri: string) =>
      Effect.gen(function* () {
        const [repo, collection, rkey] = uri.replace(/^at:\/\//, "").split("/")

        const response = yield* xrpc(c.pds, `com.atproto.repo.getRecord?repo=${encodeURIComponent(repo!)}&collection=${collection}&rkey=${rkey}`, {
          headers: { authorization: `Bearer ${c.accessJwt}` },
        })

        if (!response.ok) return yield* failure(response, retryAt)

        return yield* json(response, Strong)
      })

    const root = yield* strong(replyTo.rootId)

    return { root, parent: replyTo.parentId === replyTo.rootId ? root : yield* strong(replyTo.parentId) }
  })

/** Creates the post under a record key saved beforehand, so a repeat cannot duplicate it. */
const createPost = (c: BskyCredentials, text: string, rkey: string, embed: ImageEmbed | VideoEmbed | undefined, replyTo: ReplyTo | null) =>
  Effect.gen(function* () {
    const record = {
      $type: COLLECTION,
      text,
      // The publish time, not the scheduled time: the AppView orders by the earlier of createdAt and indexedAt.
      createdAt: new Date().toISOString(),
      facets: yield* facets(text),
      embed,
      reply: replyTo ? yield* replyRefs(c, replyTo) : undefined,
    }

    const response = yield* xrpc(c.pds, "com.atproto.repo.createRecord", {
      method: "POST",
      headers: { authorization: `Bearer ${c.accessJwt}`, "content-type": "application/json" },
      body: JSON.stringify({ repo: c.did, collection: COLLECTION, rkey, record }),
    })

    if (!response.ok) return yield* failure(response, retryAt)

    return done({ externalId: `at://${c.did}/${COLLECTION}/${rkey}`, url: postUrl(c, rkey) })
  })

/**
 * What a publication saved as its provider ref: the record key for image and
 * text posts, or JSON with the record key and the video job.
 */
interface VideoRef {
  readonly rkey: string
  readonly jobId?: string
}

// SAFETY: a ref starting with "{" is what afterJob or publish wrote with JSON.stringify of a VideoRef.
const refOf = (providerRef: string): VideoRef => (providerRef.startsWith("{") ? (JSON.parse(providerRef) as VideoRef) : { rkey: providerRef })

const JobStatus = Schema.Struct({
  jobId: Schema.String,
  state: Schema.String,
  blob: Schema.optional(BlobRef),
  error: Schema.optional(Schema.String),
  failureCode: Schema.optional(Schema.String),
})

type JobStatus = typeof JobStatus.Type

/** The video service answers a job wrapped in jobStatus or, on 409 already_exists, as the body itself. */
const JobAnswer = Schema.Union([Schema.Struct({ jobStatus: JobStatus }), JobStatus])

const videoEmbed = (video: Video, blob: BlobRef): VideoEmbed => ({
  $type: "app.bsky.embed.video",
  video: blob,
  alt: video.alt,
  aspectRatio: { width: video.width, height: video.height },
})

/**
 * The finished blob means the post can be created; a failed job is final;
 * anything else is still processing. An upload of a video the service has seen
 * before comes back finished at once.
 */
const afterJob = (c: BskyCredentials, text: string, video: Video, rkey: string, status: JobStatus, replyTo: ReplyTo | null) => {
  if (status.blob) return createPost(c, text, rkey, videoEmbed(video, status.blob), replyTo)

  if (status.state === "JOB_STATE_FAILED") {
    return Effect.fail(new Rejected({ code: status.failureCode ?? "video_failed", message: status.error ?? "Bluesky could not process the video." }))
  }

  const ref = JSON.stringify({ rkey, jobId: status.jobId } satisfies VideoRef)

  return Effect.succeed(wait({ ref, phase: "media", checkAfterMs: VIDEO_CHECK_MS, giveUpAt: Date.now() + VIDEO_GIVE_UP_MS }))
}

/**
 * The video service answers 401 with a job error (for example
 * `unconfirmed_email`) when the account may not post video. The PDS issued the
 * service token moments earlier, so this is a refusal, not an ended session.
 */
const videoRefusal = (response: Response) =>
  Effect.gen(function* () {
    // The video service answers a job error inside jobStatus; an unreadable body reads as none.
    const refused = Schema.NullOr(Schema.Struct({ jobStatus: Schema.optional(Schema.Struct({ error: Schema.optional(Schema.String) })) }))
    const body = yield* json(response.clone(), refused).pipe(Effect.orElseSucceed(() => null))
    const code = body?.jobStatus?.error

    if (response.status !== 401 || !code) return yield* failure(response, retryAt)

    const message = code === "unconfirmed_email"
      ? "Bluesky only accepts videos from accounts with a confirmed email. Confirm the email in Bluesky's settings, then post again."
      : `Bluesky refused the video (${code}).`

    return yield* new Rejected({ code, message, status: response.status })
  })

/**
 * Uploads to the video service with a service-auth token from the user's PDS
 * (audience: the PDS itself; the service uses the token to store the result
 * there). The file streams from storage into the request.
 */
const uploadVideo = (c: BskyCredentials, video: Video, rkey: string) =>
  Effect.gen(function* () {
    const pdsHost = new URL(c.pds).host
    const exp = Math.floor(Date.now() / 1000) + 30 * 60

    const auth = yield* xrpc(
      c.pds,
      `com.atproto.server.getServiceAuth?aud=${encodeURIComponent(`did:web:${pdsHost}`)}&lxm=com.atproto.repo.uploadBlob&exp=${exp}`,
      { headers: { authorization: `Bearer ${c.accessJwt}` } },
    )

    if (!auth.ok) return yield* failure(auth, retryAt)
    const { token } = yield* json(auth, Schema.Struct({ token: Schema.String }))

    const response = yield* xrpc(VIDEO_SERVICE, `app.bsky.video.uploadVideo?did=${encodeURIComponent(c.did)}&name=${rkey}.mp4`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": video.mime },
      body: sized(yield* video.open, video.bytes),
    }, UPLOAD_TIMEOUT_MS)

    // 409 already_exists still carries the job, with the blob of the earlier upload.
    if (!response.ok && response.status !== 409) return yield* videoRefusal(response)
    const answer = yield* json(response, JobAnswer)

    return "jobStatus" in answer ? answer.jobStatus : answer
  })

export const blueskyAdapter: Adapter = {
  network: "bluesky",

  /**
   * The record key is chosen here and saved before createRecord, so a second
   * create with the same key cannot produce a duplicate post and
   * reconciliation can look the record up directly.
   */
  publish: (input) =>
    authAware(
      Effect.gen(function* () {
        const c = creds(input.credentials)
        const rkey = tid(Date.now())

        if (input.video) {
          yield* input.saveProviderRef(JSON.stringify({ rkey } satisfies VideoRef))

          return yield* afterJob(c, input.text, input.video, rkey, yield* uploadVideo(c, input.video, rkey), input.replyTo)
        }

        const images = yield* Effect.forEach(input.images, (image) => uploadImage(c, image))
        yield* input.saveProviderRef(rkey)

        return yield* createPost(c, input.text, rkey, images.length > 0 ? { $type: "app.bsky.embed.images", images } : undefined, input.replyTo)
      }),
    ),

  /**
   * Checks the video job (a public, tokenless read) and creates the post once
   * the video is ready. The read changes nothing, so a server error or a
   * dropped connection only means "not ready yet"; the give-up time bounds it.
   */
  resume: (input) =>
    authAware(
      Effect.gen(function* () {
        const c = creds(input.credentials)
        const { rkey, jobId } = refOf(input.ref)

        if (!input.video || !jobId) return yield* Effect.die(new Error("A Bluesky publication waited without a video job"))

        const status = yield* xrpc(VIDEO_SERVICE, `app.bsky.video.getJobStatus?jobId=${encodeURIComponent(jobId)}`).pipe(
          Effect.flatMap((r) =>
            r.ok ? Effect.map(json(r, Schema.Struct({ jobStatus: JobStatus })), (b) => b.jobStatus) : r.status >= 500 ? Effect.succeed(null) : failure(r, retryAt),
          ),
          Effect.catchTag("Ambiguous", () => Effect.succeed(null)),
        )

        if (!status) return wait({ ref: input.ref, phase: "media", checkAfterMs: VIDEO_CHECK_MS, giveUpAt: Date.now() + VIDEO_GIVE_UP_MS })

        return yield* afterJob(c, input.text, input.video, rkey, status, input.replyTo)
      }),
    ),

  reconcile: (input) =>
    Effect.gen(function* () {
      const c = creds(input.credentials)

      if (!input.providerRef) return ABSENT // createRecord is only called after the key is saved
      const { rkey } = refOf(input.providerRef)

      const response = yield* xrpc(
        c.pds,
        `com.atproto.repo.getRecord?repo=${encodeURIComponent(c.did)}&collection=${COLLECTION}&rkey=${rkey}`,
      )

      if (response.ok) return found({ externalId: `at://${c.did}/${COLLECTION}/${rkey}`, url: postUrl(c, rkey) })
      const body = yield* Effect.promise(() => response.text().catch(() => ""))

      if (response.status === 400 && body.includes("RecordNotFound")) return ABSENT

      return unknown(`getRecord returned ${response.status}`)
    }).pipe(Effect.catch((e) => Effect.succeed(unknown(e.message)))),

  /** deleteRecord succeeds when the record is already gone. */
  delete: (input) =>
    authAware(
      Effect.gen(function* () {
        const c = creds(input.credentials)
        const [repo, collection, rkey] = input.externalId.replace(/^at:\/\//, "").split("/")

        const response = yield* xrpc(c.pds, "com.atproto.repo.deleteRecord", {
          method: "POST",
          headers: { authorization: `Bearer ${c.accessJwt}`, "content-type": "application/json" },
          body: JSON.stringify({ repo, collection, rkey }),
        })

        if (!response.ok) return yield* failure(response, retryAt)
      }),
    ),

  /** The PDS passes app.bsky reads on to the AppView for a signed-in account. getPosts takes up to 25 uris, so the watched posts of an account share one request. */
  countsManyLimit: 25,
  countsMany: (input) =>
    authAware(
      Effect.gen(function* () {
        const c = creds(input.credentials)
        const uris = input.externalIds.slice(0, 25).map((uri) => `uris=${encodeURIComponent(uri)}`).join("&")
        const response = yield* xrpc(c.pds, `app.bsky.feed.getPosts?${uris}`, { headers: { authorization: `Bearer ${c.accessJwt}` } })

        if (!response.ok) return yield* failure(response, retryAt)

        const { posts } = yield* json(
          response,
          Schema.Struct({ posts: Schema.Array(Schema.Struct({ uri: Schema.String, likeCount: maybe(Schema.Finite), replyCount: maybe(Schema.Finite), repostCount: maybe(Schema.Finite), quoteCount: maybe(Schema.Finite) })) }),
        )

        return new Map(
          posts.map((p) => [p.uri, {
            ...(p.likeCount != null && { likes: p.likeCount }),
            ...(p.replyCount != null && { replies: p.replyCount }),
            ...(p.repostCount != null && { reposts: p.repostCount }),
            ...(p.quoteCount != null && { quotes: p.quoteCount }),
          }]),
        )
      }),
    ),

  refresh: (credentials) =>
    Effect.gen(function* () {
      const c = creds(credentials)

      const response = yield* xrpc(c.pds, "com.atproto.server.refreshSession", {
        method: "POST",
        headers: { authorization: `Bearer ${c.refreshJwt}` },
      })

      if (response.status >= 500) return yield* new Ambiguous({ message: `refreshSession returned ${response.status}`, status: response.status })

      if (!response.ok) return yield* new Unauthorized({ message: `Bluesky session ended (${response.status}). Reconnect with a new app password.` })

      return stored(yield* json(response, Session), c.pds)
    }),

  health: (credentials) =>
    Effect.gen(function* () {
      const c = creds(credentials)
      const response = yield* xrpc(c.pds, "com.atproto.server.getSession", { headers: { authorization: `Bearer ${c.accessJwt}` } })

      // ExpiredToken is a 400, a revoked session a 401: those need a new sign-in. A 5xx or 429 is the server, not the session.
      if (!response.ok) return (response.status === 400 || response.status === 401 ? unhealthy : unreachable)(`getSession returned ${response.status}`)
      const session = yield* json(response, Schema.Struct({ did: Schema.String, handle: Schema.String }))

      return healthy(yield* profile(session.did, session.handle))
    }).pipe(Effect.catch((e) => Effect.succeed(unhealthyBy(e)))),
}
