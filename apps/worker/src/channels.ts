import { type Channel, ConnectFailed, LIMITS, NotFound } from "@postjr/domain/api"
import { TRIAL_UNREAD_NETWORKS } from "@postjr/domain/billing"
import { type ChannelState, channelStep } from "@postjr/domain/channel"
import { EXPIRING_SIGN_IN, MASTODON_DEFAULTS, type MastodonInstanceLimits, type Network, rulesFor } from "@postjr/domain/networks"
import { adapters } from "@postjr/providers"
import { type Adapter, type Credentials, type Profile, type StoredCredentials, Unauthorized } from "@postjr/providers/adapter"
import { Effect, Result } from "effect"
import { ulid } from "ulid"
import { accountLimit, accountLimitRefusal, COUNTED_ACCOUNTS_SQL, onTrial, requireTrialRoom } from "./billing.ts"
import { decrypt, encrypt } from "./crypto.ts"
import { all, batch, first, run, stmt } from "./db.ts"
import { env } from "./env.ts"
import { withChannelLease } from "./publisher/lease.ts"
import { transition } from "./publisher/transitions.ts"
import { testTimings } from "./test-timings.ts"

/** The one switch for Meta's networks: the owner sets META_APPS_LIVE=true after app review. e2e/start-worker.ts sets it for local runs. */
export const metaLive = env.META_APPS_LIVE === "true"

const ids = (list: string | undefined) => (list ?? "").split(",").map((id) => id.trim()).filter(Boolean)

/**
 * The networks this workspace may not connect because the network has not approved PostJr's app yet (NETWORKS_IN_REVIEW),
 * none for the workspaces in REVIEW_WORKSPACES. Only new connects: channels already connected keep publishing and refreshing.
 */
export const networksInReviewFor = (workspaceId: string): ReadonlyArray<string> => (ids(env.REVIEW_WORKSPACES).includes(workspaceId) ? [] : ids(env.NETWORKS_IN_REVIEW))

/** Messages the Telegram webhook saw in a chat since `sinceMs`: what a lost answer is looked up in (docs/networks/telegram.md). */
const telegramSeen = (chatId: string, sinceMs: number) =>
  Effect.map(
    all<{ message_id: number; group_id: string | null; text_key: string }>(
      "SELECT message_id, group_id, text_key FROM telegram_post WHERE chat_id = ?1 AND posted_at >= ?2 ORDER BY message_id",
      chatId, sinceMs,
    ),
    (rows) => rows.map((r) => ({ messageId: r.message_id, groupId: r.group_id, textKey: r.text_key })),
  )

const buildRegistry = (fakeTimeoutMs: number | undefined) => adapters({
  fakeProviderUrl: env.FAKE_PROVIDER_URL,
  fakeTimeoutMs,
  threads: metaLive && env.THREADS_APP_ID && env.THREADS_APP_SECRET ? { id: env.THREADS_APP_ID, secret: env.THREADS_APP_SECRET } : undefined,
  instagram: metaLive && env.INSTAGRAM_APP_ID && env.INSTAGRAM_APP_SECRET && env.INSTAGRAM_CONFIG_ID
    ? { id: env.INSTAGRAM_APP_ID, secret: env.INSTAGRAM_APP_SECRET, configId: env.INSTAGRAM_CONFIG_ID }
    : undefined,
  tiktok: env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET ? { id: env.TIKTOK_CLIENT_KEY, secret: env.TIKTOK_CLIENT_SECRET, webhooks: env.TIKTOK_WEBHOOKS === "true", inbox: env.TIKTOK_INBOX === "true", reads: env.TIKTOK_READS === "true" } : undefined,
  x: env.X_CLIENT_ID && env.X_CLIENT_SECRET ? { id: env.X_CLIENT_ID, secret: env.X_CLIENT_SECRET } : undefined,
  linkedin: env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET ? { id: env.LINKEDIN_CLIENT_ID, secret: env.LINKEDIN_CLIENT_SECRET } : undefined,
  youtube: env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET ? { id: env.YOUTUBE_CLIENT_ID, secret: env.YOUTUBE_CLIENT_SECRET } : undefined,
  discord: env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET && env.DISCORD_BOT_TOKEN ? { id: env.DISCORD_CLIENT_ID, secret: env.DISCORD_CLIENT_SECRET, botToken: env.DISCORD_BOT_TOKEN } : undefined,
  telegram: env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET ? { botToken: env.TELEGRAM_BOT_TOKEN, seen: telegramSeen } : undefined,
  pinterest: env.PINTEREST_CLIENT_ID && env.PINTEREST_CLIENT_SECRET ? { id: env.PINTEREST_CLIENT_ID, secret: env.PINTEREST_CLIENT_SECRET, sandbox: env.PINTEREST_SANDBOX === "1" } : undefined,
  slack: env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET ? { id: env.SLACK_CLIENT_ID, secret: env.SLACK_CLIENT_SECRET } : undefined,
  reddit: env.REDDIT_CLIENT_ID && env.REDDIT_CLIENT_SECRET ? { id: env.REDDIT_CLIENT_ID, secret: env.REDDIT_CLIENT_SECRET, username: env.REDDIT_USERNAME || "postjr" } : undefined,
})

export const registry = buildRegistry(env.FAKE_PROVIDER_TIMEOUT_MS ? Number(env.FAKE_PROVIDER_TIMEOUT_MS) : undefined)

/** Local end-to-end runs only: the registries a workspace's own provider timeout asks for, built once per value. */
const timeoutRegistries = new Map<number, typeof registry>()

export const adapterFor = (network: Network, providerTimeoutMs?: number) => {
  let set = registry

  if (providerTimeoutMs !== undefined) {
    set = timeoutRegistries.get(providerTimeoutMs) ?? buildRegistry(providerTimeoutMs)
    timeoutRegistries.set(providerTimeoutMs, set)
  }

  const adapter = set.get(network)

  if (!adapter) throw new Error(`No adapter for ${network}`)

  return adapter
}

/** The adapter for a channel's network, with its workspace's provider timeout when a local end-to-end run set one (test-timings.ts). */
export const adapterOf = (channel: Pick<ChannelRow, "network" | "workspace_id">) =>
  Effect.map(testTimings(channel.workspace_id), (t) => adapterFor(channel.network, t.providerTimeoutMs))

export interface ChannelRow {
  readonly id: string
  readonly workspace_id: string
  readonly network: Network
  readonly external_id: string
  readonly handle: string
  readonly display_name: string | null
  readonly avatar_url: string | null
  readonly instance_domain: string | null
  readonly credentials_ct: ArrayBuffer
  readonly access_expires_at: number | null
  readonly status: Channel["status"]
  readonly last_checked_at: number | null
  readonly last_error: string | null
  readonly updated_at: number
  /** Counts every write to the credentials or status: a verdict on the credentials read at one count is stale once it moves. */
  readonly credential_version: number
  /** 0 for an account whose credentials lack what reading its numbers needs (TikTok before it was asked for them): its reads wait until it reconnects. */
  readonly reads_numbers: number
  /** Joined from mastodon_instance. */
  readonly config_json: string | null
}

const SELECT = "SELECT c.*, m.config_json FROM channel c LEFT JOIN mastodon_instance m ON m.domain = c.instance_domain"

export const limitsOf = (row: Pick<ChannelRow, "network" | "config_json">): MastodonInstanceLimits => {
  // Instances stored before a limit existed lack it, so defaults fill the gaps.
  if (row.network === "mastodon") {
    // SAFETY: config_json is what the Mastodon connect wrote with JSON.stringify of the instance's limits, which may predate some fields.
    const stored = row.config_json ? (JSON.parse(row.config_json) as Partial<MastodonInstanceLimits>) : undefined

    return { ...MASTODON_DEFAULTS, ...stored }
  }

  const r = rulesFor(row.network)

  return {
    maxChars: r.maxChars, maxImages: r.maxImages, urlLength: 23, imageBytes: r.imageBytes, imagePixels: r.imagePixels,
    videoBytes: r.video?.maxBytes ?? 0, videoPixels: r.video?.maxPixels ?? null,
  }
}

export const toChannel = (row: ChannelRow): Channel => ({
  id: row.id,
  network: row.network,
  handle: row.handle,
  displayName: row.display_name,
  avatarUrl: row.avatar_url,
  instanceDomain: row.instance_domain,
  status: row.status,
  lastCheckedAt: row.last_checked_at,
  lastError: row.last_error,
  reconnectBy: EXPIRING_SIGN_IN.has(row.network) ? row.access_expires_at : null,
  readsNumbers: row.reads_numbers === 1,
  limits: limitsOf(row),
})

export const listChannels = (workspaceId: string) =>
  all<ChannelRow>(`${SELECT} WHERE c.workspace_id = ?1 AND c.status != 'disconnected' ORDER BY c.created_at`, workspaceId)

export const channelsByIds = (workspaceId: string, ids: ReadonlyArray<string>) =>
  all<ChannelRow>(`${SELECT} WHERE c.workspace_id = ?1 AND c.id IN (SELECT value FROM json_each(?2))`, workspaceId, JSON.stringify(ids))

export const getChannel = (workspaceId: string, id: string) =>
  first<ChannelRow>(`${SELECT} WHERE c.workspace_id = ?1 AND c.id = ?2`, workspaceId, id)

export const channelById = (id: string) => first<ChannelRow>(`${SELECT} WHERE c.id = ?1`, id)

/** What a channel's credentials are sealed to: its workspace, its row and the field. */
export const credentialsScope = (row: Pick<ChannelRow, "workspace_id" | "id">) => [row.workspace_id, row.id, "credentials"]

/** What the client secret PostJr registered with a Mastodon server is sealed to. */
export const mastodonSecretScope = (domain: string) => ["mastodon", domain]

// SAFETY: credentials_ct seals what the adapter's connect or refresh wrote with JSON.stringify of its Credentials.
export const credentialsOf = (row: ChannelRow) => Effect.map(decrypt(row.credentials_ct, credentialsScope(row)), (json) => JSON.parse(json) as Credentials)

/** Whether these credentials may read the network's numbers; true for a network that asks for nothing extra to read. */
const canRead = (network: Network, credentials: Credentials) => registry.get(network)?.canRead?.(credentials) ?? true

/**
 * Stores refreshed credentials, fenced on the channel lease: a holder whose
 * lease ran out must not overwrite a newer single-use refresh token. A
 * channel the owner disconnected meanwhile stays disconnected, and the
 * refresh counts as unauthorized. Also fenced on the version the refresh
 * started from: the owner may have reconnected while it ran, and the
 * reconnect's credentials win. They are returned instead, since they are
 * the ones to use.
 */
const saveCredentials = (row: ChannelRow, stored: StoredCredentials, lease: string) =>
  Effect.gen(function* () {
    const ct = yield* encrypt(JSON.stringify(stored.data), credentialsScope(row))

    const changed = yield* run(
      `UPDATE channel SET credentials_ct = ?1, access_expires_at = ?2, status = ?7, last_error = NULL, purge_after = NULL, updated_at = ?3, credential_version = credential_version + 1, reads_numbers = ?8
       WHERE id = ?4 AND lock_token = ?5 AND status != 'disconnected' AND credential_version = ?6`,
      ct, stored.accessExpiresAt, Date.now(), row.id, lease, row.credential_version, channelStep(row.status, "refreshed"), Number(canRead(row.network, stored.data)),
    )

    if (changed === 1) return { credentials: stored.data, version: row.credential_version + 1 } satisfies Fresh
    const now = yield* channelById(row.id)

    if (now === null || now.status === "disconnected") return yield* new Unauthorized({ message: "The channel was disconnected." })

    if (now.credential_version !== row.credential_version) {
      if (now.status !== "active") return yield* new Unauthorized({ message: `${now.handle} needs reconnecting.` })

      return { credentials: yield* credentialsOf(now), version: now.credential_version } satisfies Fresh
    }

    return yield* Effect.die(new Error(`Lost the lease on channel ${row.id} while saving refreshed credentials`))
  })

/**
 * Records a failed verdict on a channel's credentials; the next status is `channelStep`'s. A disconnected channel
 * stays disconnected (it would reappear in the list with no credentials). `readVersion` is the `credential_version`
 * of the row whose credentials the verdict is about, and nothing is written if the channel changed since: a reconnect
 * made the verdict about credentials that are gone. It is required, so no caller can judge credentials blindly.
 *
 * `unreachable` (the provider could not answer) keeps the status and the version and only records the error on an
 * active channel, leaving `last_checked_at` as it was so the next daily check tries again.
 */
export const applyChannelEvent = (channel: Pick<ChannelRow, "id" | "status">, event: "auth_failed" | "unreachable", reason: string, readVersion: number) => {
  const next = channelStep(channel.status, event)

  if (event === "unreachable") {
    return next === "active"
      ? run("UPDATE channel SET last_error = ?1 WHERE id = ?2 AND status = ?3 AND credential_version = ?4", reason, channel.id, next, readVersion)
      : Effect.succeed(0)
  }

  return run(
    // A YouTube account that needs reconnecting starts its 30 days, kept from the first refusal; the daily cleanup erases it after them.
    `UPDATE channel SET status = ?1, last_error = ?2, last_checked_at = ?3, updated_at = ?3, credential_version = credential_version + 1,
       purge_after = CASE WHEN network = 'youtube' AND ?1 = 'needs_reconnect' THEN coalesce(purge_after, ?3 + ?6) ELSE purge_after END
     WHERE id = ?4 AND status != 'disconnected' AND credential_version = ?5`,
    next, reason, Date.now(), channel.id, readVersion, RECONNECT_GRACE_MS,
  )
}

const clampChars = (text: string, max: number) => (text.length <= max ? text : Array.from(text).slice(0, max).join(""))

/** The profile as stored: a handle and a display name past LIMITS are cut, in every write, so what is compared and shown is the same text. */
const storable = (profile: Profile): Profile => ({
  ...profile,
  handle: clampChars(profile.handle, LIMITS.handleChars),
  displayName: profile.displayName === null ? null : clampChars(profile.displayName, LIMITS.displayNameChars),
})

/**
 * Creates the channel, or updates it when the same provider account is
 * connected again. Reconnecting therefore keeps the channel id and its
 * scheduled publications.
 */
export const upsertChannel = (o: {
  workspaceId: string
  network: Network
  profile: Profile
  stored: StoredCredentials
  instanceDomain?: string
  reconnectChannelId?: string
}) =>
  Effect.gen(function* () {
    const now = Date.now()
    const profile = storable(o.profile)

    const byExternalId = yield* first<{ id: string; status: ChannelState }>(
      "SELECT id, status FROM channel WHERE workspace_id = ?1 AND network = ?2 AND external_id = ?3",
      o.workspaceId, o.network, o.profile.externalId,
    )

    const existing = byExternalId ?? (o.reconnectChannelId
      ? yield* first<{ id: string; status: ChannelState }>(
        "SELECT id, status FROM channel WHERE workspace_id = ?1 AND network = ?2 AND id = ?3",
        o.workspaceId, o.network, o.reconnectChannelId,
      )
      : null)

    if (byExternalId && o.reconnectChannelId && byExternalId.id !== o.reconnectChannelId) {
      return yield* new ConnectFailed({ message: `${profile.handle} is already connected as a separate ${rulesFor(o.network).label} channel. Remove the duplicate channel first, then reconnect.` })
    }

    // Signing in an account that already counts adds none. A new one, or one coming back from disconnected, needs a plan and a free place.
    const limit = existing && existing.status !== "disconnected" ? Number.MAX_SAFE_INTEGER : yield* accountLimit(o.workspaceId)
    // An account the workspace already has, in any state, is not a new one for the trial's count.
    yield* requireTrialRoom(o.workspaceId, existing !== null)
    const id = existing?.id ?? ulid()
    const ct = yield* encrypt(JSON.stringify(o.stored.data), credentialsScope({ workspace_id: o.workspaceId, id }))

    // The count is part of the statement, so two sign-ins at the last free place cannot both land.
    const written = yield* run(
      `INSERT INTO channel (id, workspace_id, network, external_id, handle, display_name, avatar_url, instance_domain,
         credentials_ct, access_expires_at, status, last_checked_at, created_at, updated_at, meta_user_id, reads_numbers)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?14, ?11, ?11, ?11, ?13, ?15 WHERE (${COUNTED_ACCOUNTS_SQL}) < ?12
       ON CONFLICT (id) DO UPDATE SET external_id = ?4, handle = ?5, display_name = ?6, avatar_url = ?7, credentials_ct = ?9,
         access_expires_at = ?10, status = ?14, last_error = NULL, purge_after = NULL, last_checked_at = ?11, updated_at = ?11, credential_version = credential_version + 1,
         meta_user_id = coalesce(?13, meta_user_id), reads_numbers = ?15`,
      id, o.workspaceId, o.network, profile.externalId, profile.handle, profile.displayName, profile.avatarUrl,
      o.instanceDomain ?? null, ct, o.stored.accessExpiresAt, now, limit, profile.metaUserId ?? null, channelStep(existing?.status ?? null, "connected"), Number(canRead(o.network, o.stored.data)),
    )

    if (written === 0) return yield* yield* accountLimitRefusal(o.workspaceId)

    return (yield* getChannel(o.workspaceId, id))!
  })

const checkChannel = (row: ChannelRow) =>
  Effect.gen(function* () {
    // The check reads the account's user, which X bills, and its followers are numbers: on the trial it waits for the plan.
    if (TRIAL_UNREAD_NETWORKS.includes(row.network) && (yield* onTrial(row.workspace_id))) return row
    const result = yield* adapterFor(row.network).health(yield* credentialsOf(row))

    // The check took a network round trip: the owner may have disconnected or reconnected the channel meanwhile.
    if (result.ok) {
      const profile = storable(result.profile)

      const now = Date.now()

      const changed = yield* run(
        `UPDATE channel SET status = ?7, last_error = NULL, purge_after = NULL, handle = ?1, display_name = ?2, avatar_url = ?3, last_checked_at = ?4, updated_at = ?4,
           credential_version = credential_version + 1
         WHERE id = ?5 AND status != 'disconnected' AND credential_version = ?6`,
        profile.handle, profile.displayName, profile.avatarUrl, now, row.id, row.credential_version, channelStep(row.status, "healthy"),
      )

      // The same call that proved the account healthy also counted its followers: one row a day, the latest check of the day wins.
      if (changed === 1 && profile.followers !== undefined) {
        yield* run(
          "INSERT INTO channel_daily (channel_id, day, followers) VALUES (?1, ?2, ?3) ON CONFLICT (channel_id, day) DO UPDATE SET followers = ?3",
          row.id, new Date(now).toISOString().slice(0, 10), profile.followers,
        )
      }
    } else {
      yield* applyChannelEvent(row, result.kind === "auth" ? "auth_failed" : "unreachable", result.reason, row.credential_version)
    }

    return (yield* channelById(row.id))!
  })

/** A token this close to expiry is refreshed before use. */
const REFRESH_MARGIN_MS = 10 * 60 * 1000

/** Credentials with the channel `credential_version` they were read at: the version any verdict about them must name. */
export interface Fresh {
  readonly credentials: Credentials
  readonly version: number
}

/**
 * The channel's credentials, refreshed first when near expiry (or always with
 * `force`), with the version of the stored row they match. Needs the channel
 * lease: refresh tokens are single-use, and the lease keeps two refreshes from
 * racing. Unauthorized marks the channel.
 */
export const freshCredentials = (adapter: Adapter, channel: ChannelRow, lease: string, force = false) =>
  Effect.gen(function* () {
    const current = yield* credentialsOf(channel)
    const due = channel.access_expires_at !== null && channel.access_expires_at < Date.now() + REFRESH_MARGIN_MS

    if (!adapter.refresh || !(force || due)) return Result.succeed<Fresh>({ credentials: current, version: channel.credential_version })
    const refreshed = yield* Effect.result(adapter.refresh(current))

    if (Result.isSuccess(refreshed)) {
      const saved = yield* Effect.result(saveCredentials(channel, refreshed.success, lease))

      return Result.isSuccess(saved) ? Result.succeed(saved.success) : Result.fail(saved.failure)
    }

    if (refreshed.failure instanceof Unauthorized) yield* applyChannelEvent(channel, "auth_failed", refreshed.failure.message, channel.credential_version)

    return Result.fail(refreshed.failure)
  })

/**
 * Checks a channel the way the publisher would use it: a token about to
 * expire is refreshed first (under the lease), so a short-lived access token
 * that expired since the last refresh is not mistaken for a broken channel.
 * A refresh that fails for any other reason leaves the channel as it was.
 */
export const checkWithFreshCredentials = (channelId: string, lease: string) =>
  Effect.gen(function* () {
    const channel = (yield* channelById(channelId))!
    const fresh = yield* freshCredentials(adapterFor(channel.network), channel, lease)

    if (Result.isFailure(fresh)) return (yield* channelById(channelId))!

    return yield* checkChannel((yield* channelById(channelId))!)
  })

/**
 * The credentials to read a channel's options from the network now. A short-lived token is refreshed under the
 * lease; while the publisher holds the lease, the token it uses is current.
 */
const optionsCredentials = (row: ChannelRow, adapter: Adapter) =>
  Effect.gen(function* () {
    const credentials = yield* withChannelLease(row.id, (lease) => Effect.flatMap(channelById(row.id), (current) => freshCredentials(adapter, current!, lease))).pipe(
      Effect.catchTag("ChannelBusy", () => Effect.map(credentialsOf(row), (current) => Result.succeed<Fresh>({ credentials: current, version: row.credential_version }))),
    )

    if (Result.isFailure(credentials)) return yield* new ConnectFailed({ message: credentials.failure.message })

    return credentials.success.credentials
  })

/** A TikTok channel's posting options, read from TikTok now (a TikTok token lasts 2 hours). */
export const tiktokCreator = (workspaceId: string, channelId: string) =>
  Effect.gen(function* () {
    const row = yield* getChannel(workspaceId, channelId)
    const adapter = row ? registry.get(row.network) : undefined
    const creatorInfo = row?.network === "tiktok" ? adapter?.creatorInfo : undefined

    if (!row || !adapter || !creatorInfo) return yield* new NotFound({ message: "TikTok channel not found." })

    return yield* creatorInfo(yield* optionsCredentials(row, adapter)).pipe(Effect.mapError((e) => new ConnectFailed({ message: e.message })))
  })

/** A Pinterest account's boards, and the sections of one of them, read from Pinterest now: its guidelines forbid keeping them. */
export const pinterestBoards = (workspaceId: string, channelId: string, boardId: string | undefined) =>
  Effect.gen(function* () {
    const row = yield* getChannel(workspaceId, channelId)
    const adapter = row ? registry.get(row.network) : undefined
    const boards = row?.network === "pinterest" ? adapter?.boards : undefined

    if (!row || !adapter || !boards) return yield* new NotFound({ message: "Pinterest channel not found." })

    return yield* boards(yield* optionsCredentials(row, adapter), boardId).pipe(Effect.mapError((e) => new ConnectFailed({ message: e.message })))
  })

/** A Reddit channel's subreddits and, for `subreddit`, its flair rules, read from Reddit now with the same fresh-token rule as TikTok's options. */
export const redditOptions = (workspaceId: string, channelId: string, subreddit: string | undefined) =>
  Effect.gen(function* () {
    const row = yield* getChannel(workspaceId, channelId)
    const adapter = row ? registry.get(row.network) : undefined
    const options = row?.network === "reddit" ? adapter?.redditOptions : undefined

    if (!row || !adapter || !options) return yield* new NotFound({ message: "Reddit channel not found." })

    const credentials = yield* withChannelLease(row.id, (lease) => Effect.flatMap(channelById(row.id), (current) => freshCredentials(adapter, current!, lease))).pipe(
      Effect.catchTag("ChannelBusy", () => Effect.map(credentialsOf(row), (current) => Result.succeed<Fresh>({ credentials: current, version: row.credential_version }))),
    )

    if (Result.isFailure(credentials)) return yield* new ConnectFailed({ message: credentials.failure.message })

    return yield* options(credentials.success.credentials, subreddit).pipe(Effect.mapError((e) => new ConnectFailed({ message: e.message })))
  })

/** What a data-deletion request also takes from the row: the account's name, picture and ids from the network. */
const FORGET_PROFILE = ", external_id = 'deleted-' || id, handle = 'Deleted account', display_name = NULL, avatar_url = NULL, meta_user_id = NULL"

/** The statements that disconnect a channel; `forget` also erases what the network told PostJr about the account. */
export const disconnectStatements = (channelId: string, now: number, forget = false) =>
  // Mastodon reuses one token per app and account, so revoking it could
  // cut off another connection. Disconnect forgets the token instead.
  [
    stmt(`UPDATE channel SET status = ?3, credentials_ct = x'', updated_at = ?2, credential_version = credential_version + 1${forget ? FORGET_PROFILE : ""} WHERE id = ?1`, channelId, now, channelStep(null, "disconnected")),
    ...(forget ? [
      stmt("DELETE FROM channel_daily WHERE channel_id = ?1", channelId),
      stmt("DELETE FROM publication_metric WHERE publication_id IN (SELECT id FROM publication WHERE channel_id = ?1)", channelId),
    ] : []),
    stmt("UPDATE publication SET state = 'cancelled', updated_at = ?2 WHERE channel_id = ?1 AND state = 'scheduled'", channelId, now),
    stmt("DELETE FROM channel_group_member WHERE channel_id = ?1", channelId),
    // Parked work with nothing public yet stops too; a later reconnect must not publish it.
    stmt(`UPDATE publish_attempt SET finished_at = ?2, outcome = 'rejected', provider_code = 'channel_disconnected' WHERE finished_at IS NULL AND id IN (${MEDIA_PHASE_ATTEMPTS})`, channelId, now),
    stmt(
      `${transition("fail").set}, error_code = 'channel_disconnected', error_message = 'The channel was disconnected.', content_rejected = 0,
         next_check_at = NULL, updated_at = ?2 WHERE channel_id = ?1 AND state = 'processing' AND processing_phase = 'media'`,
      channelId, now,
    ),
    // A copy the network may already hold has no account left to look at, so it ends here, saying so; it is never posted again on its own.
    stmt(`UPDATE publish_attempt SET finished_at = ?2, outcome = 'ambiguous', provider_code = 'channel_disconnected' WHERE finished_at IS NULL AND id IN (${MAYBE_LIVE_ATTEMPTS})`, channelId, now),
    stmt(
      `${transition("fail").set}, error_code = 'channel_disconnected', error_message = ?3, content_rejected = 0, next_check_at = NULL, updated_at = ?2
       WHERE channel_id = ?1 AND ${MAYBE_LIVE}`,
      channelId, now, "The channel was disconnected before PostJr could confirm this post. It may be live on the network: check there before posting it again.",
    ),
  ]

/** A copy whose post the network may hold without PostJr knowing: unconfirmed, or parked after the network committed the post. */
const MAYBE_LIVE = "(state = 'unconfirmed' OR (state = 'processing' AND processing_phase = 'post'))"
const MAYBE_LIVE_ATTEMPTS = `SELECT attempt_id FROM publication WHERE channel_id = ?1 AND ${MAYBE_LIVE}`
const MEDIA_PHASE_ATTEMPTS = "SELECT attempt_id FROM publication WHERE channel_id = ?1 AND state = 'processing' AND processing_phase = 'media'"

/** Ends the channel and returns the publications that ended with it, for the caller to announce. */
const endChannel = (channelId: string, forget: boolean) =>
  Effect.gen(function* () {
    const now = Date.now()
    yield* batch(disconnectStatements(channelId, now, forget))

    return (yield* all<{ id: string }>("SELECT id FROM publication WHERE channel_id = ?1 AND state IN ('failed', 'cancelled') AND updated_at = ?2", channelId, now)).map((r) => r.id)
  })

/**
 * Networks whose API terms ask PostJr to erase what the API told it about an account when the owner disconnects it (YouTube:
 * developers.google.com/youtube/terms/developer-policies, III.E.4.b, within 7 days; PostJr does it at once).
 */
const FORGET_ON_DISCONNECT: ReadonlySet<Network> = new Set(["youtube"])

/** How long a YouTube account may wait to be reconnected before its stored channel data goes (the policy allows 30 days after Google refuses the grant: III.E.4.c). */
export const RECONNECT_GRACE_MS = 30 * 24 * 60 * 60 * 1000

/** Ends the owner's grant at the network, when it has a way to, from credentials the caller is about to erase. A failure changes nothing. */
const revokeGrant = (row: ChannelRow) => {
  const revoke = registry.get(row.network)?.revoke

  return revoke && row.status !== "disconnected" ? credentialsOf(row).pipe(Effect.flatMap(revoke), Effect.ignore) : Effect.void
}

/** Revokes every grant the workspaces hold, before an account's deletion erases the credentials. */
export const revokeGrantsIn = (workspaceIds: ReadonlyArray<string>) =>
  all<ChannelRow>(`${SELECT} WHERE c.workspace_id IN (SELECT value FROM json_each(?1)) AND c.status != 'disconnected'`, JSON.stringify(workspaceIds)).pipe(
    Effect.flatMap((rows) => Effect.forEach(rows, revokeGrant, { concurrency: 4, discard: true })),
  )

/** Disconnects the channel, revoking its grant and forgetting what the network said about it where the network's terms ask; returns the publications that ended with it. */
export const disconnectChannel = (row: ChannelRow) =>
  Effect.andThen(revokeGrant(row), endChannel(row.id, FORGET_ON_DISCONNECT.has(row.network)))

/** The daily cleanup: YouTube accounts that have needed reconnecting for 30 days lose their stored channel data, and their posts stay. Returns the publications that ended. */
export const purgeStaleChannels = (now: number) =>
  Effect.gen(function* () {
    const stale = yield* all<{ id: string }>("SELECT id FROM channel WHERE network = 'youtube' AND status = 'needs_reconnect' AND purge_after IS NOT NULL AND purge_after <= ?1", now)

    // Google already refused the grant, so there is nothing left to revoke.
    return (yield* Effect.forEach(stale, (row) => endChannel(row.id, true))).flat()
  })
