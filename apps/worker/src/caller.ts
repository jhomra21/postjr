import { Effect, Match } from "effect"
import { ensureWorkspace } from "./accounts.ts"
import { betterAuthFor } from "./auth.ts"
import { sha256Hex } from "./crypto.ts"
import { first, run } from "./db.ts"
import { env } from "./env.ts"

export const auth = betterAuthFor(env)

/**
 * Better Auth builds its context on first use, which charged 10-30 ms to the
 * first request in each isolate. Building it here moves that into startup,
 * which has its own 1 s budget and is not charged to any invocation. It makes
 * no network or database calls (telemetry is off), so global scope allows it.
 */
await auth.$context

/**
 * A request without a cookie walks Better Auth's endpoint, hook and cookie
 * code and returns null before any database call. Doing it here leaves that
 * first-run cost out of the first request.
 */
await auth.api.getSession({ headers: new Headers() })

interface Caller {
  readonly workspaceId: string
  readonly userId: string
  readonly credential: { readonly kind: "key" | "session" | "oauth"; readonly id: string }
}

/**
 * A condition for writes that must not outlive the caller's key or session:
 * a write guarded by it either commits before that credential is revoked (and
 * goes with it) or fails, never lands in between.
 */
export const credentialLive = (credential: Caller["credential"]) =>
  Match.value(credential.kind).pipe(
    Match.when("key", () => ({ sql: "EXISTS (SELECT 1 FROM api_key WHERE id = ? AND revoked_at IS NULL)", id: credential.id })),
    Match.when("oauth", () => ({ sql: `EXISTS (SELECT 1 FROM oauthAccessToken WHERE id = ? AND revoked IS NULL AND julianday("expiresAt") > julianday('now'))`, id: credential.id })),
    Match.when("session", () => ({ sql: "EXISTS (SELECT 1 FROM session WHERE id = ?)", id: credential.id })),
    Match.exhaustive,
  )

export const API_KEY_PREFIX = "jp_"
const LAST_USED_RESOLUTION_MS = 60_000

const byApiKey = (key: string) =>
  Effect.gen(function* () {
    const hash = yield* Effect.promise(() => sha256Hex(key))

    const row = yield* first<{ id: string; workspace_id: string; user_id: string; last_used_at: number | null }>(
      `SELECT k.id, k.workspace_id, m.user_id, k.last_used_at FROM api_key k
       JOIN workspace_member m ON m.workspace_id = k.workspace_id AND m.role = 'owner'
       WHERE k.hash = ?1 AND k.revoked_at IS NULL`,
      hash,
    )

    if (!row) return null
    const now = Date.now()

    if (!row.last_used_at || now - row.last_used_at > LAST_USED_RESOLUTION_MS) {
      yield* run("UPDATE api_key SET last_used_at = ?2 WHERE id = ?1", row.id, now)
    }

    return { workspaceId: row.workspace_id, userId: row.user_id, credential: { kind: "key" as const, id: row.id } }
  })

const bySession = (headers: Headers) =>
  Effect.gen(function* () {
    const session = yield* Effect.promise(() => auth.api.getSession({ headers }))

    if (!session) return null
    const lookup = first<{ workspace_id: string }>("SELECT workspace_id FROM workspace_member WHERE user_id = ?1", session.user.id)
    // A sign-up whose workspace write failed leaves a user with none: make it now instead of answering 401 for good.
    const member = (yield* lookup) ?? (yield* Effect.andThen(ensureWorkspace(session.user.id), lookup))

    return member ? { workspaceId: member.workspace_id, userId: session.user.id, credential: { kind: "session" as const, id: session.session.id } } : null
  })

/** Opaque provider tokens are hashed exactly as on issuance; no cookie fallback. */
const byOAuthToken = (token: string) => Effect.gen(function* () {
  const hash = yield* Effect.promise(() => sha256Hex(token))

  const row = yield* first<{ id: string; workspace_id: string; user_id: string }>(
    `SELECT t.id, m.workspace_id, m.user_id FROM oauthAccessToken t
     JOIN oauthClient c ON c.clientId = t.clientId AND coalesce(c.disabled, 0) = 0
     JOIN workspace_member m ON m.workspace_id = t.referenceId AND m.user_id = t.userId AND m.role = 'owner'
     WHERE t.token = ?1 AND t.revoked IS NULL AND julianday(t.expiresAt) > julianday('now')
       AND t.confirmation IS NULL
       AND EXISTS (SELECT 1 FROM json_each(t.resources) WHERE value = ?2)
       AND EXISTS (SELECT 1 FROM json_each(t.scopes) WHERE value = 'mcp')
       AND EXISTS (SELECT 1 FROM oauthConsent a WHERE a.clientId = t.clientId AND a.userId = t.userId AND a.referenceId = t.referenceId)`,
    hash, `${env.APP_URL}/mcp`,
  )

  return row ? { workspaceId: row.workspace_id, userId: row.user_id, credential: { kind: "oauth" as const, id: row.id } } : null
})

/** OAuth also reaches the in-process API, with the same workspace as a key. */
export const resolveCaller = (headers: Headers): Effect.Effect<Caller | null> => {
  const bearer = headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1]

  return bearer ? (bearer.startsWith(API_KEY_PREFIX) ? byApiKey(bearer) : byOAuthToken(bearer)) : bySession(headers)
}
