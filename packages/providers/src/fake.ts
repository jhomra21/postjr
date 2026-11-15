import { Effect, Schema } from "effect"
import { ABSENT, type Adapter, type Credentials, done, found, healthy, Rejected, unhealthy, unhealthyBy, unknown, unreachable, wait } from "./adapter.ts"
import { failure, json, send, sized, UPLOAD_TIMEOUT_MS } from "./http.ts"

/**
 * Adapter for the end-to-end fake provider (e2e/fake-provider.ts). Only
 * registered when FAKE_PROVIDER_URL is set, which production never does.
 */
type FakeCredentials = { readonly token: string }

// SAFETY: the worker hands back what fakeCredentials below wrote for this channel, encrypted and unchanged.
const creds = (c: Credentials) => c as FakeCredentials

const Id = Schema.Struct({ id: Schema.String })
const Post = Schema.Struct({ id: Schema.String, url: Schema.String })
const FakeProfile = Schema.Struct({ externalId: Schema.String, handle: Schema.String, displayName: Schema.NullOr(Schema.String), avatarUrl: Schema.NullOr(Schema.String) })

export const fakeAdapter = (baseUrl: string, timeoutMs: number): Adapter => {
  const headers = (credentials: Credentials) => ({
    authorization: `Bearer ${creds(credentials).token}`,
    "content-type": "application/json",
  })

  const retryAt = (r: Response) => Number(r.headers.get("x-ratelimit-reset")) || null
  /** Containers are checked every second for up to a minute, like a faster Meta. */
  const waitFor = (ref: string) => wait({ ref, phase: "media", checkAfterMs: 1000, giveUpAt: Date.now() + 60_000 })

  return {
    network: "fake",

    publish: (input) =>
      Effect.gen(function* () {
        // Send actual files so privacy checks inspect what arrived at the network boundary.
        const images = yield* Effect.forEach(input.images, ({ alt, mime, width, height, read }) =>
          Effect.gen(function* () {
            const data = yield* read

            const response = yield* send(`${baseUrl}/media`, {
              method: "POST", headers: { ...headers(input.credentials), "content-type": mime }, body: data,
            }, UPLOAD_TIMEOUT_MS)

            if (!response.ok) return yield* failure(response, retryAt)
            const { id } = yield* json(response, Id)

            return { alt, mime, width, height, bytes: data.length, mediaId: id }
          }),
        )

        let video: { readonly mediaId: string; readonly alt: string; readonly mime: string; readonly width: number; readonly height: number; readonly durationMs: number; readonly bytes: number } | undefined

        if (input.video) {
          const v = input.video

          const upload = yield* send(
            `${baseUrl}/media`,
            { method: "POST", headers: { ...headers(input.credentials), "content-type": v.mime }, body: sized(yield* v.open, v.bytes) },
            UPLOAD_TIMEOUT_MS,
          )

          if (!upload.ok) return yield* failure(upload, retryAt)
          const { id } = yield* json(upload, Id)
          video = { mediaId: id, alt: v.alt, mime: v.mime, width: v.width, height: v.height, durationMs: v.durationMs, bytes: v.bytes }
        }

        const response = yield* send(
          `${baseUrl}/posts`,
          {
            method: "POST",
            headers: { ...headers(input.credentials), "idempotency-key": input.idempotencyKey },
            body: JSON.stringify({ text: input.text, images, video }),
          },
          timeoutMs,
        )

        if (!response.ok) return yield* failure(response, retryAt)

        if (response.status === 202) {
          const { containerId } = yield* json(response, Schema.Struct({ containerId: Schema.String }))
          yield* input.saveProviderRef(containerId)

          return waitFor(containerId)
        }

        const post = yield* json(response, Post)

        return done({ externalId: post.id, url: post.url })
      }),

    resume: (input) =>
      Effect.gen(function* () {
        const check = yield* send(`${baseUrl}/containers/${input.ref}`, { headers: headers(input.credentials) }, timeoutMs)

        if (!check.ok) return yield* failure(check, retryAt)
        const { status } = yield* json(check, Schema.Struct({ status: Schema.String }))

        if (status === "IN_PROGRESS") return waitFor(input.ref)

        if (status === "ERROR") return yield* new Rejected({ code: "processing_failed", message: "The fake network could not process the media." })

        const response = yield* send(
          `${baseUrl}/containers/${input.ref}/publish`,
          { method: "POST", headers: { ...headers(input.credentials), "idempotency-key": input.idempotencyKey } },
          timeoutMs,
        )

        if (!response.ok) return yield* failure(response, retryAt)
        const post = yield* json(response, Post)

        return done({ externalId: post.id, url: post.url })
      }),

    reconcile: (input) =>
      Effect.gen(function* () {
        const response = yield* send(`${baseUrl}/posts?key=${encodeURIComponent(input.idempotencyKey)}`, { headers: headers(input.credentials) }, timeoutMs)

        if (!response.ok) return unknown(`Read-back failed with ${response.status}`)
        const { posts } = yield* json(response, Schema.Struct({ posts: Schema.Array(Post) }))
        const post = posts[0]

        return post ? found({ externalId: post.id, url: post.url }) : ABSENT
      }).pipe(Effect.catch((e) => Effect.succeed(unknown(e.message)))),

    delete: (input) =>
      Effect.gen(function* () {
        const response = yield* send(`${baseUrl}/posts/${encodeURIComponent(input.externalId)}`, { method: "DELETE", headers: headers(input.credentials) }, timeoutMs)

        if (!response.ok && response.status !== 404) return yield* failure(response, retryAt)
      }),

    health: (credentials) =>
      Effect.gen(function* () {
        const response = yield* send(`${baseUrl}/me`, { headers: headers(credentials) }, timeoutMs)

        if (!response.ok) return (response.status === 401 ? unhealthy : unreachable)(`Health check failed with ${response.status}`)

        return healthy(yield* json(response, FakeProfile))
      }).pipe(Effect.catch((e) => Effect.succeed(unhealthyBy(e)))),
  }
}

export const fakeCredentials = (handle: string): Credentials => ({ token: handle } satisfies FakeCredentials)
