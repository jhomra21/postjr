import { Effect } from "effect"
import { makeAuth } from "./auth.ts"
import { sha256Hex } from "./crypto.ts"
import { first, run } from "./db.ts"
import { env } from "./env.ts"

export const auth = makeAuth(env)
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

export interface Caller {
  readonly workspaceId: string
  readonly userId: string
}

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
    return { workspaceId: row.workspace_id, userId: row.user_id }
  })

const bySession = (headers: Headers) =>
  Effect.gen(function* () {
    const session = yield* Effect.promise(() => auth.api.getSession({ headers }))
    if (!session) return null
    const member = yield* first<{ workspace_id: string }>("SELECT workspace_id FROM workspace_member WHERE user_id = ?1", session.user.id)
    return member ? { workspaceId: member.workspace_id, userId: session.user.id } : null
  })

/** The workspace a request acts on, from `Authorization: Bearer jp_...` or the Better Auth session cookie. */
export const resolveCaller = (headers: Headers): Effect.Effect<Caller | null> => {
  const bearer = headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1]
  return bearer?.startsWith(API_KEY_PREFIX) ? byApiKey(bearer) : bySession(headers)
}
