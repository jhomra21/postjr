import { ConnectFailed, type OAuthNetwork } from "@j-post/domain/api"
import { accountHint, type Network, rulesFor } from "@j-post/domain/networks"
import type { Profile } from "@j-post/providers/adapter"
import { authorizeUrl, exchangeCode, fetchInstanceLimits, registerApp } from "@j-post/providers/mastodon"
import { Effect, Result } from "effect"
import { randomToken, decrypt, encrypt } from "./crypto.ts"
import { first, run } from "./db.ts"
import { env } from "./env.ts"
import { getChannel, mastodonSecretScope, registry, upsertChannel } from "./channels.ts"
import { pkce, saveState, takeState } from "./oauth.ts"

const mastodonRedirect = () => `${env.APP_URL}/v1/channels/mastodon/callback`

/** The redirect URI the owner registers in each network's developer app. */
const oauthRedirect = (network: string) => `${env.APP_URL}/v1/channels/oauth/${network}/callback`

export const connectFailed = (e: { readonly message: string }) => new ConnectFailed({ message: e.message })

/**
 * Starts a Mastodon connect on `domain`. `channelId` names the channel a
 * reconnect is for. When the workspace already has another channel on the
 * server, the server is asked to sign in again so a second account can be
 * chosen there.
 */
export const startMastodonAt = (workspaceId: string, domain: string, channelId?: string) =>
  Effect.gen(function* () {
    const limits = yield* fetchInstanceLimits(domain).pipe(Effect.mapError(connectFailed))
    const redirectUri = mastodonRedirect()
    const app = yield* first<{ client_id: string; redirect_uri: string }>("SELECT client_id, redirect_uri FROM mastodon_instance WHERE domain = ?1", domain)
    const now = Date.now()
    let clientId = app?.client_id

    if (!app || app.redirect_uri !== redirectUri) {
      const registered = yield* registerApp(domain, redirectUri, env.APP_URL).pipe(Effect.mapError(connectFailed))
      clientId = registered.clientId
      yield* run(
        `INSERT INTO mastodon_instance (domain, client_id, client_secret_ct, redirect_uri, config_json, config_fetched_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (domain) DO UPDATE SET client_id = ?2, client_secret_ct = ?3, redirect_uri = ?4, config_json = ?5, config_fetched_at = ?6`,
        domain, registered.clientId, yield* encrypt(registered.clientSecret, mastodonSecretScope(domain)), redirectUri, JSON.stringify(limits), now,
      )
    } else {
      yield* run("UPDATE mastodon_instance SET config_json = ?2, config_fetched_at = ?3 WHERE domain = ?1", domain, JSON.stringify(limits), now)
    }

    const others = yield* first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM channel WHERE workspace_id = ?1 AND network = 'mastodon' AND instance_domain = ?2 AND status != 'disconnected' AND id != ?3",
      workspaceId, domain, channelId ?? "",
    )

    const state = randomToken(24)
    const { verifier, challenge } = yield* pkce
    yield* saveState({ state, workspaceId, network: "mastodon", instanceDomain: domain, channelId: channelId || undefined, verifier })

    return { url: authorizeUrl({ domain, clientId: clientId!, redirectUri, state, codeChallenge: challenge, promptLogin: others!.n > 0 }) }
  })

/** Starts a connect through a network's consent page; `channelId` names the channel a reconnect is for. */
export const startOAuthFor = (workspaceId: string, network: typeof OAuthNetwork.Type, channelId?: string) =>
  Effect.gen(function* () {
    const oauth = registry.get(network)?.oauth

    if (!oauth) return yield* new ConnectFailed({ message: `This J-Post is not set up for ${rulesFor(network).label}.` })
    const state = randomToken(24)
    // Every connect gets a PKCE pair; networks without PKCE leave the challenge out of their consent URL.
    const { verifier, challenge } = yield* pkce
    yield* saveState({ state, workspaceId, network, channelId: channelId || undefined, verifier })

    return { url: oauth.authorizeUrl({ state, redirectUri: oauthRedirect(network), codeChallenge: challenge }) }
  })

/**
 * A reconnect must sign in the channel's own account: the networks sign in
 * whoever the browser is signed in as. Returns what to tell the owner when it
 * did not, so nothing is added or overwritten; null when all is well.
 */
export const wrongAccount = (workspaceId: string, channelId: string | null | undefined, network: Network, profile: Profile) =>
  Effect.gen(function* () {
    if (!channelId) return null
    const row = yield* getChannel(workspaceId, channelId)

    if (!row || row.network !== network) return "The channel you were reconnecting is gone. Nothing changed."

    if (row.external_id === profile.externalId) return null
    const label = rulesFor(network).label

    // Same name, different account id: TikTok, for one, gives each app its own id for an account.
    if (profile.handle === row.handle) return `${label} answered for ${profile.handle} with a different account id, so this J-Post sees a new account. Nothing changed. Connect it as a new account and disconnect the old channel.`
    const hint = accountHint(network)

    return `You signed in to ${label} as ${profile.handle}, not ${row.handle}. Nothing changed.${hint ? ` ${hint}` : ""}`
  })

/** What a connect callback answers: the account it connected, or why it did not. The router turns it into a redirect to /accounts. */
export type Outcome = { readonly connected: string } | { readonly reconnected: string } | { readonly error: string }

export const finishMastodonConnect = (workspaceId: string, query: { state: string; code?: string; error?: string }): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const saved = yield* takeState(workspaceId, "mastodon", query.state)

    if (!saved?.instanceDomain) return { error: "The sign-in link expired. Try connecting again." }
    const domain = saved.instanceDomain

    if (query.error || !query.code) return { error: "Mastodon did not grant access." }

    const app = (yield* first<{ client_id: string; client_secret_ct: ArrayBuffer; redirect_uri: string }>(
      "SELECT client_id, client_secret_ct, redirect_uri FROM mastodon_instance WHERE domain = ?1",
      domain,
    ))!

    const result = yield* Effect.result(
      exchangeCode({
        domain,
        clientId: app.client_id,
        clientSecret: yield* decrypt(app.client_secret_ct, mastodonSecretScope(domain)),
        redirectUri: app.redirect_uri,
        code: query.code,
        verifier: saved.verifier,
      }),
    )

    if (Result.isFailure(result)) return { error: `Mastodon refused the connection: ${result.failure.message}` }
    const wrong = yield* wrongAccount(workspaceId, saved.channelId, "mastodon", result.success.profile)

    if (wrong) return { error: wrong }
    const row = yield* upsertChannel({ workspaceId, network: "mastodon", ...result.success, instanceDomain: domain })

    return saved.channelId ? { reconnected: row.id } : { connected: row.id }
  })

export const finishOAuthConnect = (workspaceId: string, network: typeof OAuthNetwork.Type, query: { state: string; code?: string; error?: string }): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const label = rulesFor(network).label
    const saved = yield* takeState(workspaceId, network, query.state)

    if (!saved) return { error: "The sign-in link expired. Try connecting again." }

    if (query.error || !query.code) return { error: `${label} did not grant access.` }
    const oauth = registry.get(network)?.oauth

    if (!oauth) return { error: `This J-Post is not set up for ${label}.` }
    const result = yield* Effect.result(oauth.exchange({ code: query.code, redirectUri: oauthRedirect(network), verifier: saved.verifier }))

    if (Result.isFailure(result)) return { error: `${label} refused the connection: ${result.failure.message}` }
    const wrong = yield* wrongAccount(workspaceId, saved.channelId, network, result.success.profile)

    if (wrong) return { error: wrong }
    const row = yield* upsertChannel({ workspaceId, network, ...result.success })

    return saved.channelId ? { reconnected: row.id } : { connected: row.id }
  })
