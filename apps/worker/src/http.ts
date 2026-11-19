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
  toBriefBulk,
  toBriefFeed,
  toBriefPost,
  toBriefPublication,
  toBriefWait,
  TooManyRequests,
  Unauthorized,
} from "@postjr/domain/api"
import { rulesFor } from "@postjr/domain/networks"
import { connectBluesky } from "@postjr/providers/bluesky"
import { fakeCredentials } from "@postjr/providers/fake"
import { normalizeInstance } from "@postjr/providers/mastodon"
import { Effect, Layer, Predicate, Schema } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { ulid } from "ulid"
import { billingStatus, changePlan, endTrial, startCheckout, startPortal } from "./billing.ts"
import { API_KEY_PREFIX, credentialLive, resolveCaller } from "./caller.ts"
import { checkWithFreshCredentials, credentialsOf, disconnectChannel, getChannel, listChannels, metaLive, networksInReviewFor, pinterestBoards, redditOptions, registry, tiktokCreator, toChannel, upsertChannel } from "./channels.ts"
import { connectDiscordChannels, discordChoices, finishDiscordConnect } from "./discord.ts"
import { startTelegramConnect } from "./telegram.ts"
import { chooseDestinations, connectFailed, finishMastodonConnect, finishOAuthConnect, type Outcome, pendingChoice, startMastodonAt, startOAuthFor, wrongAccount } from "./connect.ts"
import { randomToken, sha256Hex } from "./crypto.ts"
import { all, first, run } from "./db.ts"
import { describeAsset, readFrame } from "./describe.ts"
import { env } from "./env.ts"
import { announce, announceBilling, armBefore } from "./events.ts"
import { checkFeedNow, createFeed, listFeeds, previewFeed, removeFeed, updateFeed } from "./feeds.ts"
import { createGroup, deleteGroup, listGroups, updateGroup } from "./groups.ts"
import { limits } from "./limits.ts"
import { mailEnabled } from "./mail.ts"
import { objectResponse } from "./stored-file.ts"
import { type AssetRow } from "./media.ts"
import { storeUpload } from "./media-upload.ts"
import { mediaFromUrl } from "./media-from-url.ts"
import { deletePost, deletePosts, removeWhenDeleted } from "./post-deletion.ts"
import { cancelPost, checkPost, createPost, createPosts, getPost, listPosts, schedulePost, updatePost } from "./posts.ts"
import { claim } from "./publisher/cron.ts"
import { addComment, createReviewLink, decide, getReview, openReview, resolveComment, revokeReviewLink, setNeedsApproval, toBriefReview } from "./review.ts"
import { withChannelLease } from "./publisher/lease.ts"
import { getAnalytics } from "./analytics.ts"
import { refreshMetrics } from "./metrics.ts"
import { deleteFromNetworks, getPublicationDetail, listPublications, markDeleted, requestDeletion, waitForPublications } from "./publications.ts"
import { cancelSeries, listSeries } from "./series-api.ts"
import { siteUrl } from "./site.ts"
import { sendSupportRequest } from "./support.ts"
import { createWebhook, deleteWebhook, listWebhooks, testWebhook } from "./webhooks.ts"

const webRequest = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest

  // SAFETY: this server is served by the Worker's fetch handler, whose requests are the platform's Request objects.
  return request.source as Request
})

const inWorkspace = <A, E, R>(f: (workspaceId: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { workspaceId } = yield* CurrentWorkspace

    return yield* f(workspaceId)
  })

/** The bindings count approximately and per Cloudflare location, and do not say when their window ends, so a refusal answers the whole period. */
const RATE_WINDOW_SECONDS = 60

/** Counts one request of the workspace against the minute's allowance, and a write against the smaller one for writes. */
const spendRequest = (workspaceId: string, method: string) =>
  Effect.gen(function* () {
    const wait = () => new TooManyRequests({ message: "Too many requests from this workspace. Try again in a minute.", retryAfter: RATE_WINDOW_SECONDS })

    if (!(yield* Effect.promise(() => env.REQUESTS.limit({ key: workspaceId }))).success) return yield* wait()

    if (method !== "GET" && method !== "HEAD" && !(yield* Effect.promise(() => env.WRITES.limit({ key: workspaceId }))).success) return yield* wait()
  })

const AuthenticatedLive = Layer.succeed(Authenticated)((httpEffect) =>
  Effect.gen(function* () {
    const request = yield* webRequest
    const caller = yield* resolveCaller(request.headers)

    if (!caller) return yield* new Unauthorized({ message: "Sign in or send an API key." })
    yield* spendRequest(caller.workspaceId, request.method)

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
      networks: { threads: registry.has("threads"), instagram: registry.has("instagram"), tiktok: registry.has("tiktok"), x: registry.has("x"), linkedin: registry.has("linkedin"), youtube: registry.has("youtube"), discord: registry.has("discord"), telegram: registry.has("telegram"), pinterest: registry.has("pinterest"), slack: registry.has("slack"), reddit: registry.has("reddit") },
      metaLive,
      tiktokReads: registry.get("tiktok")?.countsMany !== undefined,
      siteUrl,
      testNetwork: registry.has("fake"),
      captchaSiteKey: env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY ? env.TURNSTILE_SITE_KEY : null,
    }),
  ),
)

/** API keys are managed only by a person signed in (the owner's rule): an API key caller is Forbidden. */
const sessionOnly = Effect.flatMap(CurrentWorkspace, ({ credential }) =>
  credential.kind === "session" ? Effect.void : Effect.fail(new Forbidden({ message: "Manage API keys while signed in to PostJr, not with an API key." })),
)

const AccountLive = HttpApiBuilder.group(Api, "account", (h) =>
  h
    .handle("me", () =>
      Effect.gen(function* () {
        const { userId, workspaceId } = yield* CurrentWorkspace
        const user = (yield* first<{ email: string; name: string; emailVerified: number }>('SELECT email, name, "emailVerified" FROM user WHERE id = ?1', userId))!
        const workspace = (yield* first<{ name: string }>("SELECT name FROM workspace WHERE id = ?1", workspaceId))!

        return { userId, workspaceId, workspaceName: workspace.name, email: user.email, emailVerified: user.emailVerified === 1, name: user.name, inReview: networksInReviewFor(workspaceId) }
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
    .handle("listConnectedAgents", () =>
      Effect.gen(function* () {
        yield* sessionOnly
        const { userId, workspaceId } = yield* CurrentWorkspace

        const rows = yield* all<{
          id: string
          name: string | null
          approved_at: string
          last_used_at: string | null
          software_version: string | null
          uri: string | null
        }>(
          `SELECT a.id, c.name, a.createdAt AS approved_at, c.softwareVersion AS software_version, c.uri,
             (SELECT MAX(token_created_at) FROM (
               SELECT t.createdAt AS token_created_at FROM oauthAccessToken t INDEXED BY oauthAccessToken_clientId_idx
               WHERE t.clientId = a.clientId AND t.userId = a.userId AND t.referenceId = a.referenceId
               UNION ALL
               SELECT t.createdAt AS token_created_at FROM oauthRefreshToken t INDEXED BY oauthRefreshToken_clientId_idx
               WHERE t.clientId = a.clientId AND t.userId = a.userId AND t.referenceId = a.referenceId
             )) AS last_used_at
           FROM oauthConsent a
           JOIN oauthClient c ON c.clientId = a.clientId
           WHERE a.userId = ?1 AND a.referenceId = ?2
           ORDER BY julianday(last_used_at) DESC, a.createdAt DESC, a.id`,
          userId,
          workspaceId,
        )

        return rows.map((row) => ({
          id: row.id,
          name: row.name || "Unnamed agent",
          approvedAt: Date.parse(row.approved_at),
          lastUsedAt: row.last_used_at === null ? null : Date.parse(row.last_used_at),
          softwareVersion: row.software_version,
          uri: row.uri,
        }))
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

        // The count is part of the statement, so two requests at the limit cannot both land.
        const inserted = yield* run(
          `INSERT INTO api_key (id, workspace_id, name, prefix, hash, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE ${live.sql}
           AND (SELECT COUNT(*) FROM api_key WHERE workspace_id = ? AND revoked_at IS NULL) < ?`,
          id, workspaceId, payload.name, prefix, yield* Effect.promise(() => sha256Hex(key)), createdAt, live.id, workspaceId, limits.apiKeys,
        )

        if (inserted === 0) {
          const held = (yield* first<{ n: number }>("SELECT COUNT(*) AS n FROM api_key WHERE workspace_id = ?1 AND revoked_at IS NULL", workspaceId))!.n

          if (held >= limits.apiKeys) return yield* new Invalid({ message: `A workspace has up to ${limits.apiKeys} API keys. Revoke one first.` })

          return yield* new Unauthorized({ message: "Sign in again." })
        }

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

const toAccountsRedirect = (outcome: Outcome) => HttpServerResponse.redirect(`/accounts?${new URLSearchParams(outcome)}`)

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
        const kept = target && target.status !== "disconnected" ? (yield* credentialsOf(target)).pds : undefined
        const service = login.service || (Predicate.isString(kept) ? kept : undefined)
        const { stored, profile } = yield* connectBluesky({ ...login, service }).pipe(Effect.mapError(connectFailed))
        const wrong = yield* wrongAccount(workspaceId, channelId, "bluesky", profile)

        if (wrong) return yield* new ConnectFailed({ message: wrong })

        return toChannel(yield* upsertChannel({ workspaceId, network: "bluesky", profile, stored }))
      }),
    )
    .handle("startTelegram", ({ payload }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace

        if (payload.channelId) {
          const row = yield* getChannel(workspaceId, payload.channelId).pipe(Effect.flatMap(orNotFound("Channel")))

          if (row.network !== "telegram") return yield* notFound("Channel")
        }

        return yield* startTelegramConnect(workspaceId, payload.channelId)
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

        return yield* Effect.map(finishMastodonConnect(workspaceId, query), toAccountsRedirect)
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

        return yield* Effect.map(params.network === "discord" ? finishDiscordConnect(workspaceId, query) : finishOAuthConnect(workspaceId, params.network, query), toAccountsRedirect)
      }),
    )
    .handle("discordChannels", ({ params }) => inWorkspace((workspaceId) => discordChoices(workspaceId, params.pick)))
    .handle("connectDiscord", ({ params, payload }) => inWorkspace((workspaceId) => connectDiscordChannels(workspaceId, params.pick, payload.channelIds)))
    .handle("pendingChoice", ({ params }) => inWorkspace((workspaceId) => pendingChoice(workspaceId, params.network, params.state)))
    .handle("choose", ({ params, payload }) => inWorkspace((workspaceId) => chooseDestinations(workspaceId, params.network, params.state, payload.channelIds)))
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
    .handle("pinterestBoards", ({ params, query }) => inWorkspace((workspaceId) => pinterestBoards(workspaceId, params.id, query.boardId)))
    .handle("reddit", ({ params, query }) => inWorkspace((workspaceId) => redditOptions(workspaceId, params.id, query.subreddit)))
    .handle("disconnect", ({ params }) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* CurrentWorkspace
        const row = yield* getChannel(workspaceId, params.id).pipe(Effect.flatMap(orNotFound("Channel")))
        yield* announce(yield* disconnectChannel(row))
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

// ---------------------------------------------------------------- feeds

const FeedsLive = HttpApiBuilder.group(Api, "feeds", (h) =>
  h
    .handle("list", ({ query }) => inWorkspace((workspaceId) => Effect.map(listFeeds(workspaceId), (feeds) => query.view === "brief" ? feeds.map(toBriefFeed) : feeds)))
    .handle("create", ({ payload }) => inWorkspace((workspaceId) => Effect.map(createFeed(workspaceId, payload), (feed) => payload.view === "brief" ? toBriefFeed(feed) : feed)))
    .handle("preview", ({ payload }) => previewFeed(payload.url))
    .handle("update", ({ params, payload }) => inWorkspace((workspaceId) => updateFeed(workspaceId, params.id, payload)))
    .handle("check", ({ params }) => inWorkspace((workspaceId) => checkFeedNow(workspaceId, params.id)))
    .handle("remove", ({ params }) => inWorkspace((workspaceId) => removeFeed(workspaceId, params.id))),
)

// ---------------------------------------------------------------- webhooks

const WebhooksLive = HttpApiBuilder.group(Api, "webhooks", (h) =>
  h
    .handle("list", () => inWorkspace(listWebhooks))
    .handle("create", ({ payload }) => inWorkspace((workspaceId) => createWebhook(workspaceId, payload)))
    .handle("test", ({ params }) => inWorkspace((workspaceId) => testWebhook(workspaceId, params.id)))
    .handle("delete", ({ params }) => inWorkspace((workspaceId) => deleteWebhook(workspaceId, params.id))),
)

// ---------------------------------------------------------------- media

const mediaView = (a: AssetRow) => ({
  id: a.id, kind: a.kind, mime: a.mime, bytes: a.bytes, width: a.width, height: a.height, durationMs: a.duration_ms, url: `/v1/media/${a.id}/file`,
})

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

        return mediaView(yield* storeUpload(workspaceId, request))
      }),
    )
    .handle("fromUrl", ({ payload }) => inWorkspace((workspaceId) => Effect.map(mediaFromUrl(workspaceId, payload), mediaView)))
    .handle("get", ({ params }) => Effect.map(asset(params.id), mediaView))
    .handleRaw("describe", ({ params }) =>
      Effect.gen(function* () {
        const request = yield* webRequest
        const row = yield* asset(params.id)
        const input = yield* readFrame(request)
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
    .handle("list", ({ query }) => inWorkspace((workspaceId) => Effect.map(listPosts(workspaceId, query), (posts) => query.view === "brief" ? posts.map(toBriefPost) : posts)))
    .handle("check", ({ payload }) => inWorkspace((workspaceId) => checkPost(workspaceId, payload)))
    .handle("create", ({ payload }) => inWorkspace((workspaceId) =>
      Effect.map(createPost(workspaceId, payload), (post) => payload.view === "brief" ? toBriefPost(post) : post),
    ))
    .handle("get", ({ params, query }) => inWorkspace((workspaceId) =>
      Effect.map(getPost(workspaceId, params.id), (post) => query.view === "brief" ? toBriefPost(post) : post),
    ))
    .handle("update", ({ params, payload }) => inWorkspace((workspaceId) => updatePost(workspaceId, params.id, payload)))
    .handle("schedule", ({ params, payload }) =>
      inWorkspace((workspaceId) => Effect.map(schedulePost(workspaceId, params.id, payload), (post) => payload.view === "brief" ? toBriefPost(post) : post)),
    )
    .handle("cancel", ({ params, query }) => inWorkspace((workspaceId) => cancelPost(workspaceId, params.id, query.dueAt)))
    .handle("delete", ({ params }) => inWorkspace((workspaceId) => deletePost(workspaceId, params.id)))
    .handle("bulk", ({ payload }) => inWorkspace((workspaceId) =>
      Effect.map(createPosts(workspaceId, payload.posts), (result) => payload.view === "brief" ? toBriefBulk(result) : result),
    ))
    .handle("deleteMany", ({ payload }) => inWorkspace((workspaceId) => deletePosts(workspaceId, payload.postIds, payload.fromNetworks ?? false, payload.thenRemove ?? false))),
)

// ---------------------------------------------------------------- review

const ReviewsLive = HttpApiBuilder.group(Api, "reviews", (h) =>
  h
    .handle("createLink", ({ params, payload }) => inWorkspace((workspaceId) => createReviewLink(workspaceId, params.id, payload)))
    .handle("get", ({ params, query }) => inWorkspace((workspaceId) =>
      Effect.map(getReview(workspaceId, params.id), (review) => query.view === "brief" ? toBriefReview(review) : review),
    ))
    .handle("settings", ({ params, payload }) => inWorkspace((workspaceId) => setNeedsApproval(workspaceId, params.id, payload.needsApproval)))
    .handle("revokeLink", ({ params }) => inWorkspace((workspaceId) => revokeReviewLink(workspaceId, params.id)))
    .handle("resolveComment", ({ params, payload }) => inWorkspace((workspaceId) => resolveComment(workspaceId, params.id, payload.resolved ?? true))),
)

/** The caller's address, which the public review API counts requests by; Cloudflare sets the header, so a client cannot choose it in production. */
const callerIp = Effect.map(webRequest, (request) => request.headers.get("cf-connecting-ip") ?? "unknown")

const ReviewPublicLive = HttpApiBuilder.group(Api, "reviewPublic", (h) =>
  h
    .handle("page", ({ params }) => Effect.flatMap(callerIp, (ip) => openReview(params.token, ip)))
    .handle("comment", ({ params, payload }) => Effect.flatMap(callerIp, (ip) => addComment(params.token, ip, payload)))
    .handle("decide", ({ params, payload }) => Effect.flatMap(callerIp, (ip) => decide(params.token, ip, payload))),
)

const PublicationsLive = HttpApiBuilder.group(Api, "publications", (h) =>
  h
    .handle("list", ({ query }) => inWorkspace((workspaceId) =>
      Effect.map(listPublications(workspaceId, query), (publications) => query.view === "brief" ? publications.map(toBriefPublication) : publications),
    ))
    .handle("get", ({ params, query }) => inWorkspace((workspaceId) =>
      Effect.map(getPublicationDetail(workspaceId, params.id), (publication) => query.view === "brief" ? toBriefPublication(publication) : publication),
    ))
    .handle("wait", ({ payload }) => inWorkspace((workspaceId) =>
      Effect.map(waitForPublications(workspaceId, payload), (result) => payload.view === "brief" ? toBriefWait(result) : result),
    ))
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

        // A row that exists but is not unconfirmed answers 409; one that does not exist answers 404 through getPublicationDetail.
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
    .handle("markDeleted", ({ params }) =>
      inWorkspace((workspaceId) =>
        Effect.gen(function* () {
          const marked = yield* markDeleted(workspaceId, params.id)
          yield* removeWhenDeleted(workspaceId, [marked.postId])

          return marked
        }),
      ),
    )
    .handle("deleteMany", ({ payload }) => inWorkspace((workspaceId) => deleteFromNetworks(workspaceId, payload)))
    .handle("refreshMetrics", ({ params }) => inWorkspace((workspaceId) => refreshMetrics(workspaceId, params.id))),
)

const AnalyticsLive = HttpApiBuilder.group(Api, "analytics", (h) => h.handle("get", ({ query }) => inWorkspace((workspaceId) => getAnalytics(workspaceId, query))))

const BillingLive = HttpApiBuilder.group(Api, "billing", (h) =>
  h
    .handle("status", () => inWorkspace(billingStatus))
    .handle("checkout", ({ payload }) => Effect.flatMap(CurrentWorkspace, ({ workspaceId, userId }) => startCheckout(workspaceId, userId, payload)))
    // Announced here, not in billing.ts: events.ts reaches billing.ts, and the cycle breaks the worker's start (meter.ts awaits at the top level).
    .handle("changePlan", ({ payload }) => inWorkspace((workspaceId) => changePlan(workspaceId, payload).pipe(Effect.tap(() => announceBilling(workspaceId)))))
    .handle("endTrial", () => inWorkspace((workspaceId) => endTrial(workspaceId).pipe(Effect.tap(() => announceBilling(workspaceId)))))
    .handle("portal", () => inWorkspace(startPortal)),
)

const SeriesLive = HttpApiBuilder.group(Api, "series", (h) =>
  h
    .handle("list", () => inWorkspace(listSeries))
    .handle("cancel", ({ params }) => inWorkspace((workspaceId) => cancelSeries(workspaceId, params.id))),
)

const SupportLive = HttpApiBuilder.group(Api, "support", (h) =>
  h.handle("send", ({ payload }) => Effect.flatMap(CurrentWorkspace, ({ workspaceId, userId }) => sendSupportRequest(workspaceId, userId, payload))),
)

const ApiLive = HttpApiBuilder.layer(Api, { openapiPath: "/v1/openapi.json" }).pipe(
  Layer.provide([SystemLive, AccountLive, SupportLive, BillingLive, ChannelsLive, GroupsLive, FeedsLive, WebhooksLive, MediaLive, PostsLive, ReviewsLive, ReviewPublicLive, PublicationsLive, AnalyticsLive, SeriesLive]),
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
  notes: [],
  attachedNotes: [],
  thread: [{ body: "", media: [{ assetId: "startup", alt: "" }], delayMinutes: 0 }],
  channelIds: ["startup"],
  plannedAt: null,
  revision: 1,
  seriesId: "startup",
  shortenLinks: true,
  shortLinks: [{ url: "https://example.com", short: "https://example.com/l/startup", clicks: 0 }],
  variants: [{ channelId: "startup", body: null, tiktok: { privacy: "SELF_ONLY", allowComment: false } }],
  review: { state: "none", needsApproval: false, openComments: 0 },
  publications: [
    {
      id: "startup",
      postId: "startup",
      series: { id: "startup", state: "active", rule: { frequency: "weekly", weekdays: ["mon"], time: "09:00", timeZone: "UTC" } },
      channelId: "startup",
      network: "fake",
      held: false,
      betweenParts: false,
      review: "none",
      sendsAsDraft: false,
      returnsToDrafts: false,
      media: { id: "startup", kind: "image" },
      metrics: null,
      handle: "startup",
      revision: 1,
      text: "",
      partCount: 2,
      parts: [{ index: 1, externalId: "startup", externalUrl: "startup" }],
      partPlan: [{ delayMinutes: 0, minLikes: null, minReplies: null }],
      comments: false,
      gateChecks: 0,
      partsNote: null,
      dueAt: 0,
      state: "published",
      inbox: false,
      deletion: null,
      attemptCount: 1,
      externalId: null,
      externalUrl: null,
      errorCode: null,
      errorMessage: null,
      contentRejected: false,
      updatedAt: 0,
    },
  ],
  createdAt: 0,
  updatedAt: 0,
})
