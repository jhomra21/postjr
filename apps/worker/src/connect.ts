import { ConnectFailed, NotFound, type OAuthNetwork, type PendingChoice } from "@postjr/domain/api"
import { accountHint, comingSoonMessage, inReviewMessage, isMetaNetwork, type Network, rulesFor } from "@postjr/domain/networks"
import type { Credentials, Destination, OAuthConnect, Profile } from "@postjr/providers/adapter"
import { authorizeUrl, exchangeCode, fetchInstanceLimits, registerApp } from "@postjr/providers/mastodon"
import { Effect, Result } from "effect"
import { requireRoom } from "./billing.ts"
import { randomToken, decrypt, encrypt } from "./crypto.ts"
import { first, run } from "./db.ts"
import { env } from "./env.ts"
import { credentialsOf, getChannel, listChannels, mastodonSecretScope, metaLive, networksInReviewFor, registry, toChannel, upsertChannel } from "./channels.ts"
import { peekState, pkce, saveState, takeState } from "./oauth.ts"

const mastodonRedirect = () => `${env.APP_URL}/v1/channels/mastodon/callback`

/** The redirect URI the owner registers in each network's developer app. */
export const oauthRedirect = (network: string) => `${env.APP_URL}/v1/channels/oauth/${network}/callback`

export const connectFailed = (e: { readonly message: string }) => new ConnectFailed({ message: e.message })

/**
 * Starts a Mastodon connect on `domain`. `channelId` names the channel a
 * reconnect is for. When the workspace already has another channel on the
 * server, the server is asked to sign in again so a second account can be
 * chosen there.
 */
export const startMastodonAt = (workspaceId: string, domain: string, channelId?: string) =>
  Effect.gen(function* () {
    // Refused before the person leaves for the server's consent page, not after they signed in there.
    if (!channelId) yield* requireRoom(workspaceId)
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
    const adapter = registry.get(network)
    // Discord's page adds a bot to a server instead of signing a person in (`server`); the others sign in (`oauth`).
    const oauth = adapter?.server ?? adapter?.oauth
    const label = rulesFor(network).label

    if (!metaLive && isMetaNetwork(network)) return yield* new ConnectFailed({ message: comingSoonMessage(label) })

    if (networksInReviewFor(workspaceId).includes(network)) return yield* new ConnectFailed({ message: isMetaNetwork(network) ? comingSoonMessage(label) : inReviewMessage(label) })

    if (!oauth) return yield* new ConnectFailed({ message: `This PostJr is not set up for ${label}.` })

    if (!channelId) yield* requireRoom(workspaceId)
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
    if (profile.handle === row.handle) return `${label} answered for ${profile.handle} with a different account id, so this PostJr sees a new account. Nothing changed. Connect it as a new account and disconnect the old channel.`
    const hint = accountHint(network)

    return `You signed in to ${label} as ${profile.handle}, not ${row.handle}. Nothing changed.${hint ? ` ${hint}` : ""}`
  })

/** What a connect callback answers: the account it connected, or why it did not. The router turns it into a redirect to /accounts. */
export type Outcome = { readonly connected: string } | { readonly reconnected: string } | { readonly discordPick: string } | { readonly choose: string; readonly network: string } | { readonly error: string }

type Exchanged = Pick<Parameters<typeof upsertChannel>[0], "profile" | "stored">

/**
 * What the callbacks share once the state is taken: refuse denial, check the
 * network can connect, exchange, refuse a wrong account, upsert. An
 * `exchange` of undefined means this PostJr is not set up for the network.
 */
const finishConnect = <R>(o: {
  readonly workspaceId: string
  readonly network: Network
  readonly saved: { readonly channelId: string | null; readonly verifier: string }
  readonly query: { readonly code?: string | undefined; readonly error?: string | undefined }
  readonly exchange: ((code: string) => Effect.Effect<Exchanged, { readonly message: string }, R>) | undefined
  readonly instanceDomain?: string | undefined
}): Effect.Effect<Outcome, never, R> =>
  Effect.gen(function* () {
    const label = rulesFor(o.network).label

    if (o.query.error || !o.query.code) return { error: `${label} did not grant access.` }

    if (!o.exchange) return { error: `This PostJr is not set up for ${label}.` }
    const result = yield* Effect.result(o.exchange(o.query.code))

    if (Result.isFailure(result)) return { error: `${label} refused the connection: ${result.failure.message}` }
    const wrong = yield* wrongAccount(o.workspaceId, o.saved.channelId, o.network, result.success.profile)

    if (wrong) return { error: wrong }
    // The plan may have lapsed, or the last place been taken, while the person was on the network's page.
    const row = yield* upsertChannel({ workspaceId: o.workspaceId, network: o.network, ...result.success, instanceDomain: o.instanceDomain }).pipe(Effect.result)

    if (Result.isFailure(row)) return { error: row.failure.message }

    return o.saved.channelId ? { reconnected: row.success.id } : { connected: row.success.id }
  })

export const finishMastodonConnect = (workspaceId: string, query: { state: string; code?: string; error?: string }): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const saved = yield* takeState(workspaceId, "mastodon", query.state)

    if (!saved?.instanceDomain) return { error: "The sign-in link expired. Try connecting again." }
    const domain = saved.instanceDomain

    return yield* finishConnect({
      workspaceId,
      network: "mastodon",
      saved,
      query,
      instanceDomain: domain,
      exchange: (code) =>
        Effect.gen(function* () {
          const app = (yield* first<{ client_id: string; client_secret_ct: ArrayBuffer; redirect_uri: string }>(
            "SELECT client_id, client_secret_ct, redirect_uri FROM mastodon_instance WHERE domain = ?1",
            domain,
          ))!

          return yield* exchangeCode({
            domain,
            clientId: app.client_id,
            clientSecret: yield* decrypt(app.client_secret_ct, mastodonSecretScope(domain)),
            redirectUri: app.redirect_uri,
            code,
            verifier: saved.verifier,
          })
        }),
    })
  })

/** What waits while the person chooses: the sign-in's credentials, the workspace's name and the places it reaches. Sealed in the oauth_state row. */
interface Pending {
  readonly data: Credentials
  readonly workspace: string
  readonly destinations: ReadonlyArray<Destination>
}

type Destinations = NonNullable<OAuthConnect["destinations"]>

/**
 * A network whose one sign-in reaches several places to post (a Slack workspace's channels). A new connect saves what the
 * sign-in reached and sends the person to choose; each place they choose becomes an account. A reconnect renews the token
 * of every account of that workspace, since they share it, and refuses another workspace.
 */
const finishWorkspaceConnect = (o: {
  readonly workspaceId: string
  readonly network: Network
  readonly saved: { readonly channelId: string | null; readonly verifier: string }
  readonly query: { readonly code?: string | undefined; readonly error?: string | undefined }
  readonly oauth: OAuthConnect
  readonly destinations: Destinations
}): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const label = rulesFor(o.network).label

    if (o.query.error || !o.query.code) return { error: `${label} did not grant access.` }
    const signedIn = yield* Effect.result(o.oauth.exchange({ code: o.query.code, redirectUri: oauthRedirect(o.network), verifier: o.saved.verifier }))

    if (Result.isFailure(signedIn)) return { error: `${label} refused the connection: ${signedIn.failure.message}` }
    const { stored, profile } = signedIn.success

    if (o.saved.channelId) {
      const row = yield* getChannel(o.workspaceId, o.saved.channelId)

      if (!row || row.network !== o.network || row.status === "disconnected") return { error: "The channel you were reconnecting is gone. Nothing changed." }

      if ((yield* credentialsOf(row)).teamId !== stored.data.teamId) return { error: `You signed in to ${label} workspace ${profile.handle}, not ${row.display_name}. Nothing changed.` }
      const siblings = (yield* listChannels(o.workspaceId)).filter((c) => c.network === o.network)

      for (const sibling of siblings) {
        if ((yield* credentialsOf(sibling)).teamId !== stored.data.teamId) continue
        const account = o.destinations.account(stored.data, { id: sibling.external_id, name: sibling.handle.replace(/^#/, ""), isPrivate: false })
        const renewed = yield* upsertChannel({ workspaceId: o.workspaceId, network: o.network, ...account }).pipe(Effect.result)

        if (Result.isFailure(renewed)) return { error: renewed.failure.message }
      }

      return { reconnected: row.id }
    }

    const listed = yield* Effect.result(o.destinations.list(stored.data))

    if (Result.isFailure(listed)) return { error: `${label} would not list its channels: ${listed.failure.message}` }

    if (listed.success.length === 0) return { error: `PostJr found no ${label} channel to post in. Create a public channel, or invite the app to a private one, then connect again.` }
    const state = randomToken(24)
    const pending: Pending = { data: stored.data, workspace: profile.displayName ?? profile.handle, destinations: listed.success }
    yield* saveState({ state, workspaceId: o.workspaceId, network: o.network, verifier: JSON.stringify(pending) })

    return { choose: state, network: o.network }
  })

const pendingOf = (workspaceId: string, network: typeof OAuthNetwork.Type, state: string) =>
  Effect.gen(function* () {
    const saved = yield* peekState(workspaceId, network, state)

    if (saved === null) return yield* new NotFound({ message: "The list of channels expired. Connect again." })

    // SAFETY: the row holds what finishWorkspaceConnect wrote with JSON.stringify of a Pending, sealed to this state.
    return JSON.parse(saved.verifier) as Pending
  })

/** The places a finished sign-in reaches, marking the ones that are already accounts. */
export const pendingChoice = (workspaceId: string, network: typeof OAuthNetwork.Type, state: string): Effect.Effect<PendingChoice, NotFound> =>
  Effect.gen(function* () {
    const pending = yield* pendingOf(workspaceId, network, state)
    const known = new Set((yield* listChannels(workspaceId)).filter((c) => c.network === network).map((c) => c.external_id))

    return { workspace: pending.workspace, channels: pending.destinations.map((d) => ({ ...d, connected: known.has(d.id) })) }
  })

/** Makes an account of each chosen place. The saved sign-in is used up only once all are made, so a refused one (the plan's limit) can be retried. */
export const chooseDestinations = (workspaceId: string, network: typeof OAuthNetwork.Type, state: string, ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const destinations = registry.get(network)?.oauth?.destinations
    const pending = yield* pendingOf(workspaceId, network, state)
    const chosen = pending.destinations.filter((d) => ids.includes(d.id))

    if (!destinations || chosen.length === 0) return yield* new ConnectFailed({ message: `Choose at least one of the ${rulesFor(network).label} channels listed.` })
    const rows = yield* Effect.forEach(chosen, (destination) => upsertChannel({ workspaceId, network, ...destinations.account(pending.data, destination) }))
    yield* takeState(workspaceId, network, state)

    return rows.map(toChannel)
  })

export const finishOAuthConnect = (workspaceId: string, network: typeof OAuthNetwork.Type, query: { state: string; code?: string; error?: string }): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const saved = yield* takeState(workspaceId, network, query.state)

    if (!saved) return { error: "The sign-in link expired. Try connecting again." }
    const oauth = registry.get(network)?.oauth

    if (oauth?.destinations) return yield* finishWorkspaceConnect({ workspaceId, network, saved, query, oauth, destinations: oauth.destinations })

    return yield* finishConnect({
      workspaceId,
      network,
      saved,
      query,
      exchange: oauth && ((code) => oauth.exchange({ code, redirectUri: oauthRedirect(network), verifier: saved.verifier })),
    })
  })
