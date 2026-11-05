import { bskyFacets } from "@j-post/domain/text"
import { Effect } from "effect"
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
  type StoredCredentials,
  unhealthy,
  Unauthorized,
  unknown,
} from "./adapter.ts"
import { failure, json, send } from "./http.ts"

const APPVIEW = "https://public.api.bsky.app"
const COLLECTION = "app.bsky.feed.post"

interface Session {
  readonly did: string
  readonly handle: string
  readonly accessJwt: string
  readonly refreshJwt: string
  readonly didDoc?: { readonly service?: ReadonlyArray<{ readonly id: string; readonly serviceEndpoint: string }> }
}

interface BskyCredentials {
  readonly did: string
  readonly handle: string
  readonly pds: string
  readonly accessJwt: string
  readonly refreshJwt: string
}

const creds = (c: Credentials) => c as unknown as BskyCredentials

/** Bluesky sends RateLimit-Reset in epoch seconds. */
const retryAt = (r: Response) => {
  const reset = Number(r.headers.get("ratelimit-reset"))
  return reset ? reset * 1000 : null
}

const jwtExpiry = (jwt: string): number | null => {
  try {
    const payload = JSON.parse(atob(jwt.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")))
    return typeof payload.exp === "number" ? payload.exp * 1000 : null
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

const xrpc = (base: string, method: string, init: RequestInit = {}) => send(`${base.replace(/\/$/, "")}/xrpc/${method}`, init)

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

const profile = (did: string, handle: string): Effect.Effect<Profile> =>
  send(`${APPVIEW}/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`, {}).pipe(
    Effect.flatMap((r) => (r.ok ? json<{ displayName?: string; avatar?: string }>(r) : Effect.succeed({} as { displayName?: string; avatar?: string }))),
    Effect.map((p) => ({ externalId: did, handle, displayName: p.displayName ?? null, avatarUrl: p.avatar ?? null })),
    Effect.orElseSucceed(() => ({ externalId: did, handle, displayName: null, avatarUrl: null })),
  )

/** Signs in with a handle (or email) and an app password. */
export const connectBluesky = (input: { identifier: string; appPassword: string; service?: string | undefined }) =>
  Effect.gen(function* () {
    const service = input.service?.trim() || "https://bsky.social"
    const response = yield* xrpc(service, "com.atproto.server.createSession", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier: input.identifier.trim().replace(/^@/, ""), password: input.appPassword.trim() }),
    })
    if (!response.ok) return yield* failure(response, retryAt)
    const session = yield* json<Session>(response)
    return { stored: stored(session, pdsOf(session, service)), profile: yield* profile(session.did, session.handle) }
  })

const resolveDid = (handle: string) =>
  send(`${APPVIEW}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`, {}).pipe(
    Effect.flatMap((r) => (r.ok ? json<{ did: string }>(r).pipe(Effect.map((x) => x.did)) : Effect.succeed(null))),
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
      body: image.data,
    })
    if (!response.ok) return yield* failure(response, retryAt)
    const { blob } = yield* json<{ blob: unknown }>(response)
    return { alt: image.alt, image: blob, aspectRatio: { width: image.width, height: image.height } }
  })

const postUrl = (c: BskyCredentials, rkey: string) => `https://bsky.app/profile/${c.handle}/post/${rkey}`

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
        const images = yield* Effect.forEach(input.images, (image) => uploadImage(c, image))
        const rkey = tid(Date.now())
        yield* input.saveProviderRef(rkey)
        const record = {
          $type: COLLECTION,
          text: input.text,
          // The publish time, not the scheduled time: the AppView orders by the earlier of createdAt and indexedAt.
          createdAt: new Date().toISOString(),
          facets: yield* facets(input.text),
          ...(images.length > 0 ? { embed: { $type: "app.bsky.embed.images", images } } : {}),
        }
        const response = yield* xrpc(c.pds, "com.atproto.repo.createRecord", {
          method: "POST",
          headers: { authorization: `Bearer ${c.accessJwt}`, "content-type": "application/json" },
          body: JSON.stringify({ repo: c.did, collection: COLLECTION, rkey, record }),
        })
        if (!response.ok) return yield* failure(response, retryAt)
        return done({ externalId: `at://${c.did}/${COLLECTION}/${rkey}`, url: postUrl(c, rkey) })
      }),
    ),

  reconcile: (input) =>
    Effect.gen(function* () {
      const c = creds(input.credentials)
      if (!input.providerRef) return ABSENT // createRecord is only called after the key is saved
      const rkey = input.providerRef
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

  refresh: (credentials) =>
    Effect.gen(function* () {
      const c = creds(credentials)
      const response = yield* xrpc(c.pds, "com.atproto.server.refreshSession", {
        method: "POST",
        headers: { authorization: `Bearer ${c.refreshJwt}` },
      })
      if (response.status >= 500) return yield* new Ambiguous({ message: `refreshSession returned ${response.status}`, status: response.status })
      if (!response.ok) return yield* new Unauthorized({ message: `Bluesky session ended (${response.status}). Reconnect with a new app password.` })
      return stored(yield* json<Session>(response), c.pds)
    }),

  health: (credentials) =>
    Effect.gen(function* () {
      const c = creds(credentials)
      const response = yield* xrpc(c.pds, "com.atproto.server.getSession", { headers: { authorization: `Bearer ${c.accessJwt}` } })
      if (!response.ok) return unhealthy(`getSession returned ${response.status}`)
      const session = yield* json<{ did: string; handle: string }>(response)
      return healthy(yield* profile(session.did, session.handle))
    }).pipe(Effect.catch((e) => Effect.succeed(unhealthy(e.message)))),
}
