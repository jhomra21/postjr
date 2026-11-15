import { Effect } from "effect"
import { base64url, decrypt, encrypt, randomToken } from "./crypto.ts"
import { first, run } from "./db.ts"

/** How long a connect redirect may take before its state expires. */
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000

/** A fresh PKCE pair on each run (RFC 7636, S256): the verifier stays with the state, the challenge goes to the consent page. */
export const pkce = Effect.promise(async () => {
  const verifier = randomToken(48)

  return { verifier, challenge: base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))) }
})

/**
 * Remembers one OAuth connect attempt under its random `state`, with its PKCE
 * verifier encrypted and bound to the state. `channelId` names the channel a
 * reconnect is for; a plain connect adds whichever account signs in.
 */
export const saveState = (o: {
  readonly state: string
  readonly workspaceId: string
  readonly network: string
  readonly instanceDomain?: string
  readonly channelId?: string
  readonly verifier: string
  /** How long the state lasts; a connect that is finished away from the browser (Telegram's code) needs longer than a redirect. */
  readonly ttlMs?: number
}) =>
  Effect.gen(function* () {
    yield* run(
      "INSERT INTO oauth_state (state, workspace_id, network, instance_domain, channel_id, verifier_ct, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      o.state, o.workspaceId, o.network, o.instanceDomain ?? null, o.channelId ?? null, yield* encrypt(o.verifier, ["oauth", o.state]), Date.now() + (o.ttlMs ?? OAUTH_STATE_TTL_MS),
    )
  })

/** A pending connect by its code alone, for a network whose answer arrives by webhook with no session (Telegram). Read, not taken: the code is spent once the chat connects. */
export const pendingByCode = (network: string, code: string) =>
  first<{ workspace_id: string; channel_id: string | null }>(
    "SELECT workspace_id, channel_id FROM oauth_state WHERE state = ?1 AND network = ?2 AND expires_at >= ?3",
    code, network, Date.now(),
  )

/** Spends a connect code; false when another delivery of the same message already did. */
export const spendCode = (network: string, code: string) =>
  Effect.map(run("DELETE FROM oauth_state WHERE state = ?1 AND network = ?2", code, network), (changes) => changes === 1)

const readState = (statement: string) => (workspaceId: string, network: string, state: string) =>
  Effect.gen(function* () {
    const saved = yield* first<{ instance_domain: string | null; channel_id: string | null; verifier_ct: ArrayBuffer; expires_at: number }>(statement, state, workspaceId, network)

    if (!saved || saved.expires_at < Date.now()) return null

    return { instanceDomain: saved.instance_domain, channelId: saved.channel_id, verifier: yield* decrypt(saved.verifier_ct, ["oauth", state]) }
  })

/**
 * Takes a connect attempt back, once: the row is deleted as it is read, and
 * only for the workspace and network that started it. Null when it is
 * unknown, already used, or expired.
 */
export const takeState = readState("DELETE FROM oauth_state WHERE state = ?1 AND workspace_id = ?2 AND network = ?3 RETURNING instance_domain, channel_id, verifier_ct, expires_at")

/** Reads an attempt without using it up, for a step the person may repeat before it expires (choosing Discord channels). */
export const peekState = readState("SELECT instance_domain, channel_id, verifier_ct, expires_at FROM oauth_state WHERE state = ?1 AND workspace_id = ?2 AND network = ?3")
