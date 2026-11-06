import { Effect } from "effect"
import { decrypt, encrypt } from "./crypto.ts"
import { first, run } from "./db.ts"

/** How long a connect redirect may take before its state expires. */
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000

/**
 * Remembers one OAuth connect attempt under its random `state`. The PKCE
 * verifier, when the network uses one, is encrypted and bound to the state.
 */
export const saveState = (o: { readonly state: string; readonly workspaceId: string; readonly network: string; readonly instanceDomain?: string; readonly verifier?: string }) =>
  Effect.gen(function* () {
    yield* run(
      "INSERT INTO oauth_state (state, workspace_id, network, instance_domain, verifier_ct, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      o.state, o.workspaceId, o.network, o.instanceDomain ?? null, yield* encrypt(o.verifier ?? "", ["oauth", o.state]), Date.now() + OAUTH_STATE_TTL_MS,
    )
  })

/**
 * Takes a connect attempt back, once: the row is deleted as it is read, and
 * only for the workspace and network that started it. Null when it is
 * unknown, already used, or expired.
 */
export const takeState = (workspaceId: string, network: string, state: string) =>
  Effect.gen(function* () {
    const saved = yield* first<{ instance_domain: string | null; verifier_ct: ArrayBuffer; expires_at: number }>(
      "DELETE FROM oauth_state WHERE state = ?1 AND workspace_id = ?2 AND network = ?3 RETURNING instance_domain, verifier_ct, expires_at",
      state, workspaceId, network,
    )
    if (!saved || saved.expires_at < Date.now()) return null
    return { instanceDomain: saved.instance_domain, verifier: yield* decrypt(saved.verifier_ct, ["oauth", state]) }
  })
