import { Effect, Option } from "effect"
import { credentialsScope, mastodonSecretScope } from "./channels.ts"
import { decrypt, encrypt, keyStatus } from "./crypto.ts"
import { all, batch, first, stmt } from "./db.ts"
import { webhookSecretScope } from "./webhook-delivery.ts"

/**
 * Master key rotation. While J_POST_MASTER_KEY_PREVIOUS is set, the daily
 * maintenance re-seals the long-lived values an older key sealed (channel
 * credentials, Mastodon app secrets and webhook signing secrets) with the current key. Short-lived
 * ones (OAuth state, public media links) expire on their own.
 *
 * Rows are found by the key id stored in bytes 2-5 of each value, so nothing
 * is decrypted to find them. An update lands only if the value is still the
 * one read, so credentials a refresh saved meanwhile are kept.
 */

/**
 * Rows of each kind per run; a few cryptographic calls each, well inside a run's CPU.
 * Picked at random, so rows neither key opens cannot hold back the rest.
 */
const LIMIT = 50

interface Sealed {
  readonly update: string
  readonly key: string
  readonly value: ArrayBuffer
  readonly scope: ReadonlyArray<string>
}

// Disconnected channels hold no credentials.
const STALE_CHANNELS = "FROM channel WHERE status != 'disconnected' AND substr(credentials_ct, 2, 4) != ?1"
const STALE_INSTANCES = "FROM mastodon_instance WHERE substr(client_secret_ct, 2, 4) != ?1"
const STALE_WEBHOOKS = "FROM webhook_endpoint WHERE substr(secret_ct, 2, 4) != ?1"

export const reseal = Effect.gen(function* () {
  const { currentId, rotating } = yield* keyStatus

  if (!rotating) return

  const channels = yield* all<{ id: string; workspace_id: string; credentials_ct: ArrayBuffer }>(
    `SELECT id, workspace_id, credentials_ct ${STALE_CHANNELS} ORDER BY random() LIMIT ?2`, currentId, LIMIT,
  )

  const instances = yield* all<{ domain: string; client_secret_ct: ArrayBuffer }>(
    `SELECT domain, client_secret_ct ${STALE_INSTANCES} ORDER BY random() LIMIT ?2`, currentId, LIMIT,
  )

  const webhooks = yield* all<{ id: string; workspace_id: string; secret_ct: ArrayBuffer }>(
    `SELECT id, workspace_id, secret_ct ${STALE_WEBHOOKS} ORDER BY random() LIMIT ?2`, currentId, LIMIT,
  )

  const sealed: ReadonlyArray<Sealed> = [
    ...webhooks.map((w) => ({ update: "UPDATE webhook_endpoint SET secret_ct = ?1 WHERE id = ?2 AND secret_ct = ?3", key: w.id, value: w.secret_ct, scope: webhookSecretScope(w) })),
    ...channels.map((c) => ({ update: "UPDATE channel SET credentials_ct = ?1 WHERE id = ?2 AND credentials_ct = ?3", key: c.id, value: c.credentials_ct, scope: credentialsScope(c) })),
    ...instances.map((i) => ({ update: "UPDATE mastodon_instance SET client_secret_ct = ?1 WHERE domain = ?2 AND client_secret_ct = ?3", key: i.domain, value: i.client_secret_ct, scope: mastodonSecretScope(i.domain) })),
  ]

  // A value neither key opens stays as it is and is counted below; the others still move.
  const statements = yield* Effect.forEach(sealed, (s) =>
    decrypt(s.value, s.scope).pipe(
      Effect.flatMap((plain) => encrypt(plain, s.scope)),
      Effect.map((value) => Option.some(stmt(s.update, value, s.key, s.value))),
      Effect.catchCause(() => Effect.succeedNone),
    ),
  )

  const updates = statements.flatMap((s) => Option.toArray(s))
  const moved = updates.length > 0 ? (yield* batch(updates)).reduce((a, b) => a + b, 0) : 0
  const left = (yield* first<{ n: number }>(`SELECT (SELECT COUNT(*) ${STALE_CHANNELS}) + (SELECT COUNT(*) ${STALE_INSTANCES}) + (SELECT COUNT(*) ${STALE_WEBHOOKS}) AS n`, currentId))!.n
  const unreadable = sealed.length - updates.length
  console.log(`Master key rotation: re-sealed ${moved}, ${left} left${unreadable > 0 ? `, of which ${unreadable} open with neither key` : ""}.`)
})
