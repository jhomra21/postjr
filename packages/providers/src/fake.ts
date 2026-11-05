import { Effect } from "effect"
import { ABSENT, type Adapter, type Credentials, done, found, healthy, type Profile, Rejected, unhealthy, unknown, wait } from "./adapter.ts"
import { failure, json, send } from "./http.ts"

/**
 * Adapter for the end-to-end fake provider (e2e/fake-provider.ts). Only
 * registered when FAKE_PROVIDER_URL is set, which production never does.
 */
export const fakeAdapter = (baseUrl: string, timeoutMs: number): Adapter => {
  const headers = (credentials: Credentials) => ({
    authorization: `Bearer ${String(credentials.token)}`,
    "content-type": "application/json",
  })
  const retryAt = (r: Response) => Number(r.headers.get("x-ratelimit-reset")) || null
  /** Containers are checked every second for up to a minute, like a faster Meta. */
  const waitFor = (ref: string) => wait({ ref, phase: "media", checkAfterMs: 1000, giveUpAt: Date.now() + 60_000 })

  return {
    network: "fake",

    publish: (input) =>
      Effect.gen(function* () {
        const response = yield* send(
          `${baseUrl}/posts`,
          {
            method: "POST",
            headers: { ...headers(input.credentials), "idempotency-key": input.idempotencyKey },
            body: JSON.stringify({
              text: input.text,
              images: input.images.map(({ alt, mime, width, height, data }) => ({ alt, mime, width, height, bytes: data.length })),
            }),
          },
          timeoutMs,
        )
        if (!response.ok) return yield* failure(response, retryAt)
        if (response.status === 202) {
          const { containerId } = yield* json<{ containerId: string }>(response)
          yield* input.saveProviderRef(containerId)
          return waitFor(containerId)
        }
        const post = yield* json<{ id: string; url: string }>(response)
        return done({ externalId: post.id, url: post.url })
      }),

    resume: (input) =>
      Effect.gen(function* () {
        const check = yield* send(`${baseUrl}/containers/${input.ref}`, { headers: headers(input.credentials) }, timeoutMs)
        if (!check.ok) return yield* failure(check, retryAt)
        const { status } = yield* json<{ status: string }>(check)
        if (status === "IN_PROGRESS") return waitFor(input.ref)
        if (status === "ERROR") return yield* new Rejected({ code: "processing_failed", message: "The fake network could not process the media." })
        const response = yield* send(
          `${baseUrl}/containers/${input.ref}/publish`,
          { method: "POST", headers: { ...headers(input.credentials), "idempotency-key": input.idempotencyKey } },
          timeoutMs,
        )
        if (!response.ok) return yield* failure(response, retryAt)
        const post = yield* json<{ id: string; url: string }>(response)
        return done({ externalId: post.id, url: post.url })
      }),

    reconcile: (input) =>
      Effect.gen(function* () {
        const response = yield* send(`${baseUrl}/posts?key=${encodeURIComponent(input.idempotencyKey)}`, { headers: headers(input.credentials) }, timeoutMs)
        if (!response.ok) return unknown(`Read-back failed with ${response.status}`)
        const { posts } = yield* json<{ posts: Array<{ id: string; url: string }> }>(response)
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
        if (!response.ok) return unhealthy(`Health check failed with ${response.status}`)
        return healthy(yield* json<Profile>(response))
      }).pipe(Effect.catch((e) => Effect.succeed(unhealthy(e.message)))),
  }
}

/** Connecting a fake channel needs no provider round-trip beyond a health check. */
export const fakeCredentials = (handle: string): Credentials => ({ token: handle })
