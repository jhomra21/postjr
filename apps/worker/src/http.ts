import {
  Api,
  Authenticated,
  Conflict,
  ConnectFailed,
  CurrentWorkspace,
  Forbidden,
  Invalid,
  NotFound,
  OAuthNetwork,
  Post,
  TooLarge,
  Unauthorized,
} from "@j-post/domain/api"
import { accountHint, type Network, rulesFor } from "@j-post/domain/networks"
import type { Profile } from "@j-post/providers/adapter"
import { connectBluesky } from "@j-post/providers/bluesky"
import { fakeCredentials } from "@j-post/providers/fake"
import { authorizeUrl, exchangeCode, fetchInstanceLimits, normalizeInstance, registerApp } from "@j-post/providers/mastodon"
import { Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { ulid } from "ulid"
import { API_KEY_PREFIX, credentialLive, resolveCaller } from "./caller.ts"
import { checkWithFreshCredentials, credentialsOf, getChannel, listChannels, mastodonSecretScope, registry, tiktokCreator, toChannel, upsertChannel } from "./channels.ts"
import { decrypt, encrypt, randomToken, sha256Hex } from "./crypto.ts"
import { all, batch, first, run, stmt } from "./db.ts"
import { env } from "./env.ts"
import { announce, armBefore } from "./events.ts"
import { createGroup, deleteGroup, listGroups, updateGroup } from "./groups.ts"
import { mailEnabled } from "./mail.ts"
import { pkce, saveState, takeState } from "./oauth.ts"
import { objectResponse } from "./stored-file.ts"
import { describeAsset, MAX_IMAGE_BYTES, storeImage, storeVideo, type AssetRow, type UploadProblem } from "./media.ts"
import { cancelPost, createPost, createPosts, deletePost, deletePosts, getPost, listPosts, schedulePost, updatePost } from "./posts.ts"
import { claim } from "./publisher/cron.ts"
import { withChannelLease } from "./publisher/lease.ts"
import { deleteFromNetworks, getPublicationDetail, listPublications, markDeleted, requestDeletion } from "./publications.ts"

const webRequest = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest

  return request.source as Request
})

const inWorkspace = <A, E, R>(f: (workspaceId: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { workspaceId } = yield* CurrentWorkspace

    return yield* f(workspaceId)
  })

const AuthenticatedLive = Layer.succeed(Authenticated)((httpEffect) =>
  Effect.gen(function* () {
    const request = yield* webRequest
    const caller = yield* resolveCaller(request.headers)

    if (!caller) return yield* new Unauthorized({ message: "Sign in or send an API key." })

    return yield* Effect.provideService(httpEffect, CurrentWorkspace, caller)
  }),
)

const notFound = (what: string) => new NotFound({ message: `${what} not found.` })
const orNotFound = <A>(what: string) => (value: A | null) => (value ? Effect.succeed(value) : Effect.fail(notFound(what)))

// ---------------------------------------------------------------- system and account

const SystemLive = HttpApiBuilder.group(Api, "system", (h) =>
  h.handle("health", () =>
    Effect.succeed({
      ok: true,
      signIn: { github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET), google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) },
      mail: mailEnabled(),
      networks: { threads: registry.has("threads"), instagram: registry.has("instagram"), tiktok: registry.has("tiktok"), x: registry.has("x") },
      testNetwork: registry.has("fake"),
    }),
  ),
)

/** API keys are managed only by a person signed in (the owner's rule): an API key caller is Forbidden. */
const sessionOnly = Effect.flatMap(CurrentWorkspace, ({ credential }) =>
  credential.kind === "session" ? Effect.void : Effect.fail(new Forbidden({ message: "Manage API keys while signed in to J-Post, not with an API key." })),
)

const AccountLive = HttpApiBuilder.group(Api, "account", (h) =>
  h
    .handle("me", () =>
      Effect.gen(function* () {
        const { userId, workspaceId } = yield* CurrentWorkspace
        const user = (yield* first<{ email: string; name: string; emailVerified: number }>('SELECT email, name, "emailVerified" FROM user WHERE id = ?1', userId))!

        return { userId, workspaceId, email: user.email, emailVerified: user.emailVerified === 1, name: user.name }
      }),
    )
    .handle("listKeys", () =>
      Effect.gen(function* () {
        yield* sessionOnly
        const { workspaceId } = yield* CurrentWorkspace

        const rows = yield* all<{ id: string; name: string; prefix: string; created_at: number; last_used_at: number | null }>(
          "SELECT id, name, prefix, created_at, last_used_at FROM api_key WHERE workspace_id = ?1 AND revoked_at IS NULL ORDER BY created_at DESC",
          workspaceId,
        )

        return rows.map((r) => ({ id: r.id, name: r.name, prefix: r.prefix, createdAt: r.created_at, lastUsedAt: r.last_used_at }))
      }),
    )
    .handle("createKey", ({ payload }) =>
      Effect.gen(function* () {
        yield* sessionOnly
        const { workspaceId, credential } = yield* CurrentWorkspace
        const key = `${API_KEY_PREFIX}${randomToken(32)}`
        const id = ulid()
        const createdAt = Date.now()
        const prefix = key.slice(0, API_KEY_PREFIX.length + 8)
        // A password reset that takes an account over revokes its keys and sessions;
        // a request signed in before that must not leave a fresh key behind.
        const live = credentialLive(credential)

        const inserted = yield* run(
          `INSERT INTO api_key (id, workspace_id, name, prefix, hash, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE ${live.sql}`,
          id, workspaceId, payload.name, prefix, yield* Effect.promise(() => sha256Hex(key)), createdAt, live.id,
        )

        if (inserted === 0) return yield* new Unauthorized({ message: "Sign in again." })

        return { id, name: payload.name, prefix, createdAt, lastUsedAt: null, key }
      }),
    )
    .handle("revokeKey", ({ params }) =>
      Effect.gen(function* () {
        yield* sessionOnly
        const { workspaceId } = yield* CurrentWorkspace
        const changed = yield* run("UPDATE api_key SET revoked_at = ?3 WHERE id = ?1 AND workspace_id = ?2 AND revoked_at IS NULL", params.id, workspaceId, Date.now())

        if (changed === 0) return yield* notFound("API key")
      }),
    ),
)

// ---------------------------------------------------------------- channels

const mastodonRedirect = () => `${env.APP_URL}/v1/channels/mastodon/callback`

/** The redirect URI the owner registers in each network's developer app. */
const oauthRedirect = (network: string) => `${env.APP_URL}/v1/channels/oauth/${network}/callback`

const connectFailed = (e: { readonly message: string }) => new ConnectFailed({ message: e.message })

/**
 * Starts a Mastodon connect on `domain`. `channelId` names the channel a
 * reconnect is for. When the workspace already has another channel on the
 * server, the server is asked to sign in again so a second account can be
 * chosen there.
 */
const startMastodonAt = (workspaceId: string, domain: string, channelId?: string) =>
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
    yield* saveState({ state, workspaceId, network: "mastodon", instanceDomain: domain, ...(channelId ? { channelId } : {}), verifier })

    return { url: authorizeUrl({ domain, clientId: clientId!, redirectUri, state, codeChallenge: challenge, promptLogin: others!.n > 0 }) }
  })

/** Starts a connect through a network's consent page; `channelId` names the channel a reconnect is for. */
const startOAuthFor = (workspaceId: string, network: typeof OAuthNetwork.Type, channelId?: string) =>
  Effect.gen(function* () {
    const oauth = registry.get(network)?.oauth

    if (!oauth) return yield* new ConnectFailed({ message: `This J-Post is not set up for ${rulesFor(network).label}.` })
    const state = randomToken(24)
    // Every connect gets a PKCE pair; networks without PKCE leave the challenge out of their consent URL.
    const { verifier, challenge } = yield* pkce
    yield* saveState({ state, workspaceId, network, ...(channelId ? { channelId } : {}), verifier })

    return { url: oauth.authorizeUrl({ state, redirectUri: oauthRedirect(network), codeChallenge: challenge }) }
  })

/**
 * A reconnect must sign in the channel's own account: the networks sign in
 * whoever the browser is signed in as. Returns what to tell the owner when it
 * did not, so nothing is added or overwritten; null when all is well.
 */
const wrongAccount = (workspaceId: string, channelId: string | null | undefined, network: Network, profile: Profile) =>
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

const isOAuthNetwork = Schema.is(OAuthNetwork)

const ChannelsLive = HttpApiBuilder.group(Api, "channels", (h) =>
  h
    .handle("list", () => inWorkspace((workspaceId) => Effect.map(listChannels(workspaceId), (rows) => rows.map(toChannel))))
    .handle("connectFake", ({ payload }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const adapter = registry.get("fake")

        if (!adapter) return yield* notFound("The test network")
        const data = fakeCredentials(payload.handle)
        const health = yield* adapter.health(data)

        if (!health.ok) return yield* new ConnectFailed({ message: health.reason })

        return toChannel(yield* upsertChannel({ workspaceId, network: "fake", profile: health.profile, stored: { data, accessExpiresAt: null } }))
      }),
    )
    .handle("connectBluesky", ({ payload }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const { channelId, ...login } = payload
        // A reconnect signs in on the channel's own server unless another is given.
        const target = channelId ? yield* getChannel(workspaceId, channelId) : null

        if (channelId && target?.network !== "bluesky") return yield* notFound("Channel")
        // A disconnected channel keeps no credentials, so its server is unknown.
        const service = login.service || (target && target.status !== "disconnected" ? ((yield* credentialsOf(target)) as { readonly pds?: string }).pds : undefined)
        const { stored, profile } = yield* connectBluesky({ ...login, service }).pipe(Effect.mapError(connectFailed))
        const wrong = yield* wrongAccount(workspaceId, channelId, "bluesky", profile)

        if (wrong) return yield* new ConnectFailed({ message: wrong })

        return toChannel(yield* upsertChannel({ workspaceId, network: "bluesky", profile, stored }))
      }),
    )
    .handle("startMastodon", ({ payload }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const domain = normalizeInstance(payload.instance)

        if (!domain) return yield* new ConnectFailed({ message: "Enter a Mastodon server, such as mastodon.social." })

        return yield* startMastodonAt(workspaceId, domain)
      }),
    )
    .handle("finishMastodon", ({ query }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const back = (params: Record<string, string>) => HttpServerResponse.redirect(`/accounts?${new URLSearchParams(params)}`)
        const saved = yield* takeState(workspaceId, "mastodon", query.state)

        if (!saved?.instanceDomain) return back({ error: "The sign-in link expired. Try connecting again." })
        const domain = saved.instanceDomain

        if (query.error || !query.code) return back({ error: "Mastodon did not grant access." })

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

        if (result._tag === "Failure") return back({ error: `Mastodon refused the connection: ${result.failure.message}` })
        const wrong = yield* wrongAccount(workspaceId, saved.channelId, "mastodon", result.success.profile)

        if (wrong) return back({ error: wrong })
        const row = yield* upsertChannel({ workspaceId, network: "mastodon", ...result.success, instanceDomain: domain })

        return back({ [saved.channelId ? "reconnected" : "connected"]: row.id })
      }),
    )
    .handle("startOAuth", ({ params }) => Effect.flatMap(CurrentWorkspace, ({ workspaceId }) => startOAuthFor(workspaceId, params.network)))
    .handle("reconnect", ({ params }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const row = yield* getChannel(workspaceId, params.id).pipe(Effect.flatMap(orNotFound("Channel")))

        if (row.network === "mastodon" && row.instance_domain) return yield* startMastodonAt(workspaceId, row.instance_domain, row.id)

        if (isOAuthNetwork(row.network)) return yield* startOAuthFor(workspaceId, row.network, row.id)

        return yield* new ConnectFailed({ message: `${rulesFor(row.network).label} has no sign-in page; connect it again with its handle and app password.` })
      }),
    )
    .handle("finishOAuth", ({ params, query }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const label = rulesFor(params.network).label
        const back = (outcome: Record<string, string>) => HttpServerResponse.redirect(`/accounts?${new URLSearchParams(outcome)}`)
        const saved = yield* takeState(workspaceId, params.network, query.state)

        if (!saved) return back({ error: "The sign-in link expired. Try connecting again." })

        if (query.error || !query.code) return back({ error: `${label} did not grant access.` })
        const oauth = registry.get(params.network)?.oauth

        if (!oauth) return back({ error: `This J-Post is not set up for ${label}.` })
        const result = yield* Effect.result(oauth.exchange({ code: query.code, redirectUri: oauthRedirect(params.network), verifier: saved.verifier }))

        if (result._tag === "Failure") return back({ error: `${label} refused the connection: ${result.failure.message}` })
        const wrong = yield* wrongAccount(workspaceId, saved.channelId, params.network, result.success.profile)

        if (wrong) return back({ error: wrong })
        const row = yield* upsertChannel({ workspaceId, network: params.network, ...result.success })

        return back({ [saved.channelId ? "reconnected" : "connected"]: row.id })
      }),
    )
    .handle("check", ({ params }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const row = yield* getChannel(workspaceId, params.id).pipe(Effect.flatMap(orNotFound("Channel")))

        // The publisher holds the lease while it uses the channel; then its state is current anyway.
        const checked = yield* withChannelLease(row.id, (lease) => checkWithFreshCredentials(row.id, lease)).pipe(
          Effect.catchTag("ChannelBusy", () => Effect.succeed(row)),
        )

        return toChannel(checked)
      }),
    )
    .handle("tiktok", ({ params }) => inWorkspace((workspaceId) => tiktokCreator(workspaceId, params.id)))
    .handle("disconnect", ({ params }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        yield* getChannel(workspaceId, params.id).pipe(Effect.flatMap(orNotFound("Channel")))
        const now = Date.now()
        // Mastodon reuses one token per app and account, so revoking it could
        // cut off another connection. Disconnect forgets the token instead.
        yield* batch([
          stmt("UPDATE channel SET status = 'disconnected', credentials_ct = x'', updated_at = ?2 WHERE id = ?1", params.id, now),
          stmt("UPDATE publication SET state = 'cancelled', updated_at = ?2 WHERE channel_id = ?1 AND state = 'scheduled'", params.id, now),
          stmt("DELETE FROM channel_group_member WHERE channel_id = ?1", params.id),
          // Parked work with nothing public yet stops too; a later reconnect must not publish it.
          stmt(
            `UPDATE publication SET state = 'failed', error_code = 'channel_disconnected', error_message = 'The channel was disconnected.',
               next_check_at = NULL, updated_at = ?2 WHERE channel_id = ?1 AND state = 'processing' AND processing_phase = 'media'`,
            params.id, now,
          ),
        ])
      }),
    ),
)

// ---------------------------------------------------------------- groups

const GroupsLive = HttpApiBuilder.group(Api, "groups", (h) =>
  h
    .handle("list", () => inWorkspace(listGroups))
    .handle("create", ({ payload }) => inWorkspace((workspaceId) => createGroup(workspaceId, payload)))
    .handle("update", ({ params, payload }) => inWorkspace((workspaceId) => updateGroup(workspaceId, params.id, payload)))
    .handle("delete", ({ params }) => inWorkspace((workspaceId) => deleteGroup(workspaceId, params.id))),
)

// ---------------------------------------------------------------- media

const mediaView = (a: AssetRow) => ({
  id: a.id, kind: a.kind, mime: a.mime, bytes: a.bytes, width: a.width, height: a.height, durationMs: a.duration_ms, url: `/v1/media/${a.id}/file`,
})

const uploadError = (p: UploadProblem) => (p._tag === "TooLarge" ? new TooLarge({ message: p.message }) : new Invalid({ message: p.message }))

const asset = (id: string) =>
  Effect.gen(function* () {
    const { workspaceId } = yield* CurrentWorkspace

    return yield* first<AssetRow>("SELECT * FROM media_asset WHERE workspace_id = ?1 AND id = ?2", workspaceId, id).pipe(Effect.flatMap(orNotFound("Media")))
  })

const MediaLive = HttpApiBuilder.group(Api, "media", (h) =>
  h
    .handleRaw("upload", () =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const request = yield* webRequest

        if (request.headers.get("content-type")?.startsWith("video/")) return mediaView(yield* Effect.mapError(storeVideo(workspaceId, request), uploadError))

        if (Number(request.headers.get("content-length")) > MAX_IMAGE_BYTES) return yield* new TooLarge({ message: "Images must be 20 MB or smaller." })
        const bytes = new Uint8Array(yield* Effect.promise(() => request.arrayBuffer()))

        return mediaView(yield* Effect.mapError(storeImage(workspaceId, bytes), uploadError))
      }),
    )
    .handle("get", ({ params }) => Effect.map(asset(params.id), mediaView))
    .handleRaw("describe", () =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const request = yield* webRequest
        const id = new URL(request.url).pathname.split("/").at(-2)!

        const row = yield* first<AssetRow>("SELECT * FROM media_asset WHERE workspace_id = ?1 AND id = ?2", workspaceId, id)
          .pipe(Effect.flatMap(orNotFound("Media")))

        if (Number(request.headers.get("content-length")) > 2 * 1024 * 1024) return yield* new Invalid({ message: "Description frames must be 2 MB or smaller." })

        const input = request.headers.get("content-type")?.split(";")[0] === "image/jpeg"
          ? new Uint8Array(yield* Effect.promise(() => request.arrayBuffer()))
          : undefined

        if (input && input.length > 2 * 1024 * 1024) return yield* new Invalid({ message: "Description frames must be 2 MB or smaller." })

        if (input && (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8)) return yield* new Invalid({ message: "Send a JPEG frame." })
        const language = request.headers.get("accept-language")?.split(",")[0]?.trim() || "en"

        return {
          alt: yield* Effect.mapError(
            describeAsset(row, input, language),
            (p) => new Invalid({ message: p.message }),
          ),
        }
      }),
    )
    // Honors Range, which <video> needs to seek. R2 reads the requested range itself. The raw
    // Response keeps R2's stream native: wrapping it in an Effect stream would copy every chunk
    // through JavaScript, which a 95 MB video cannot afford on the Free plan.
    .handle("file", ({ params }) =>
      Effect.gen(function* () {
        const row = yield* asset(params.id)
        const request = yield* webRequest
        const ranged = request.headers.has("range")
        const object = yield* Effect.promise(() => env.MEDIA.get(row.r2_key, ranged ? { range: request.headers } : {}))

        if (!object) return yield* notFound("Media")

        return HttpServerResponse.raw(objectResponse(object, row, ranged, "private, max-age=31536000, immutable"))
      }),
    ),
)

// ---------------------------------------------------------------- posts and publications

const PostsLive = HttpApiBuilder.group(Api, "posts", (h) =>
  h
    .handle("list", ({ query }) => inWorkspace((workspaceId) => listPosts(workspaceId, query.limit, query.offset)))
    .handle("create", ({ payload }) => inWorkspace((workspaceId) => createPost(workspaceId, payload)))
    .handle("get", ({ params }) => inWorkspace((workspaceId) => getPost(workspaceId, params.id)))
    .handle("update", ({ params, payload }) => inWorkspace((workspaceId) => updatePost(workspaceId, params.id, payload)))
    .handle("schedule", ({ params, payload }) =>
      inWorkspace((workspaceId) => schedulePost(workspaceId, params.id, payload)),
    )
    .handle("cancel", ({ params }) => inWorkspace((workspaceId) => cancelPost(workspaceId, params.id)))
    .handle("delete", ({ params }) => inWorkspace((workspaceId) => deletePost(workspaceId, params.id)))
    .handle("bulk", ({ payload }) => inWorkspace((workspaceId) => createPosts(workspaceId, payload.posts)))
    .handle("deleteMany", ({ payload }) => inWorkspace((workspaceId) => deletePosts(workspaceId, payload.postIds, payload.fromNetworks ?? false))),
)

const PublicationsLive = HttpApiBuilder.group(Api, "publications", (h) =>
  h
    .handle("list", ({ query }) => inWorkspace((workspaceId) => listPublications(workspaceId, query)))
    .handle("get", ({ params }) => inWorkspace((workspaceId) => getPublicationDetail(workspaceId, params.id)))
    .handle("resolve", ({ params, payload }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const now = Date.now()
        const where = "WHERE id = ?1 AND workspace_id = ?2 AND state = 'unconfirmed'"

        // Arm first, so a request cut off before its claim still publishes (a minute later).
        if ("retry" in payload) yield* armBefore(workspaceId, now)

        const changed =
          "url" in payload
            ? yield* run(`UPDATE publication SET state = 'published', external_url = ?3, error_code = NULL, error_message = NULL, updated_at = ?4 ${where}`, params.id, workspaceId, payload.url, now)
            : "retry" in payload
              ? yield* run(`UPDATE publication SET state = 'scheduled', due_at = ?3, error_message = NULL, updated_at = ?3 ${where}`, params.id, workspaceId, now)
              : yield* run(`UPDATE publication SET state = 'cancelled', updated_at = ?3 ${where}`, params.id, workspaceId, now)

        if (changed === 0) {
          yield* getPublicationDetail(workspaceId, params.id)

          return yield* new Conflict({ message: "Only a publication that needs review can be resolved." })
        }

        if ("retry" in payload) yield* claim(now, [params.id])
        else yield* announce([params.id])

        return yield* getPublicationDetail(workspaceId, params.id)
      }),
    )
    .handle("delete", ({ params }) =>
      inWorkspace((workspaceId) => Effect.andThen(requestDeletion(workspaceId, params.id), getPublicationDetail(workspaceId, params.id))),
    )
    .handle("markDeleted", ({ params }) => inWorkspace((workspaceId) => markDeleted(workspaceId, params.id)))
    .handle("deleteMany", ({ payload }) => inWorkspace((workspaceId) => deleteFromNetworks(workspaceId, payload))),
)

const ApiLive = HttpApiBuilder.layer(Api, { openapiPath: "/v1/openapi.json" }).pipe(
  Layer.provide([SystemLive, AccountLive, ChannelsLive, GroupsLive, MediaLive, PostsLive, PublicationsLive]),
  Layer.provide(AuthenticatedLive),
  Layer.provide(HttpServer.layerServices),
)

export const apiHandler = HttpRouter.toWebHandler(ApiLive, { disableLogger: true })

/**
 * Effect builds a parser on first use and caches it by schema. The router
 * encodes a post with Post's JSON codec (Schema.toCodecJson(Post)), so one
 * full post through that codec builds every field's parser here, at startup,
 * instead of in the first request that returns a post. Typed, so it cannot
 * drift from Post; an Exit, so a refinement it fails cannot stop startup.
 */
Schema.encodeExit(Schema.toCodecJson(Post))({
  id: "startup",
  body: "",
  media: [{ assetId: "startup", alt: "" }],
  canvas: [{ assetId: "startup", x: 0, y: 0, w: 1, h: 1, z: 0 }],
  channelIds: ["startup"],
  revision: 1,
  variants: [{ channelId: "startup", body: null, tiktok: { privacy: "SELF_ONLY", allowComment: false } }],
  publications: [
    {
      id: "startup",
      postId: "startup",
      channelId: "startup",
      network: "fake",
      handle: "startup",
      revision: 1,
      text: "",
      dueAt: 0,
      state: "published",
      deletion: null,
      attemptCount: 1,
      externalId: null,
      externalUrl: null,
      errorCode: null,
      errorMessage: null,
      updatedAt: 0,
    },
  ],
  createdAt: 0,
  updatedAt: 0,
  deleteRequestedAt: null,
})
