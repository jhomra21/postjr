import { Effect, Predicate, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  type Credentials,
  type Destination,
  done,
  found,
  healthy,
  type Image,
  type Profile,
  type PublishError,
  RateLimited,
  Rejected,
  type StoredCredentials,
  unhealthy,
  unhealthyBy,
  unknown,
  Unauthorized,
} from "./adapter.ts"
import { decoded, parse, retryAfterAt, send } from "./http.ts"
import { form, withQuery } from "./meta.ts"

/**
 * Slack, through the Web API (docs.slack.dev). The owner's Slack app is installed on a workspace with OAuth v2 and PostJr posts
 * as that app's bot user. One account is one channel: its credentials hold the workspace's bot token and the channel's id.
 * Every account of a workspace shares the token, so a reconnect renews them all.
 *
 * Bot tokens do not expire (token rotation stays off), so there is nothing to refresh; a token that stops working
 * (app removed, workspace deactivated) is Unauthorized and sends the account to reconnect.
 */
export interface SlackConfig {
  readonly clientId: string
  readonly clientSecret: string
  /** https://slack.com/api, or the fake network's /slack/api in e2e. */
  readonly apiHost: string
  /** https://slack.com, where the consent page lives. */
  readonly authHost: string
  /** One timeout for every call; e2e runs shorten it. */
  readonly timeoutMs?: number
}

/** chat:write.public posts to public channels without joining them; *:history is only for finding a post whose answer was lost. */
const SCOPES = ["chat:write", "chat:write.public", "files:write", "channels:read", "groups:read", "channels:history", "groups:history"]
const REQUIRED_SCOPES = ["chat:write", "files:write", "channels:read"]

/** How far before an attempt began a message's time may read; clocks differ by seconds, not minutes. */
const CLOCK_SKEW_MS = 60_000

/** conversations.history and replies answer at most 15 messages to apps outside the Marketplace, once a minute; a lost answer's post is among the newest. */
const LOOKBACK = 15

/** Slack's pages of conversations.list hold up to 200; ten of them is more than a workspace needs to choose from. */
const LIST_PAGES = 10

type SlackCredentials = {
  readonly accessToken: string
  readonly botUserId: string
  readonly teamId: string
  readonly teamName: string
  readonly scope: string
  readonly channelId?: string
  readonly channelName?: string
}

// SAFETY: the worker hands back what `exchange` or `account` below wrote, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as SlackCredentials

const Access = Schema.Struct({
  access_token: Schema.String,
  bot_user_id: Schema.String,
  scope: Schema.String,
  team: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
  expires_in: Schema.optional(Schema.Finite),
})

const ConversationList = Schema.Struct({
  channels: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, is_private: Schema.optional(Schema.Boolean) })),
  response_metadata: Schema.optional(Schema.Struct({ next_cursor: Schema.optional(Schema.String) })),
})

/** An answer with nothing to read: ok is all there is. */
const Done = Schema.Struct({})

const UploadTicket = Schema.Struct({ upload_url: Schema.String, file_id: Schema.String })
const Posted = Schema.Struct({ ts: Schema.String, channel: Schema.String })
const Permalink = Schema.Struct({ permalink: Schema.String })
const Info = Schema.Struct({ channel: Schema.Struct({ id: Schema.String, name: Schema.String, is_archived: Schema.optional(Schema.Boolean) }) })

const Messages = Schema.Struct({
  messages: Schema.Array(Schema.Struct({ ts: Schema.String, blocks: Schema.optional(Schema.Array(Schema.Struct({ block_id: Schema.optional(Schema.String) }))) })),
})

/** Slack reads & < > as markup, so the text is escaped and nothing in a post can mention @channel or open a link by accident. */
export const slackText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** The id PostJr puts on a message's first block, which Slack keeps: reconcile finds the message by it. */
const markerOf = (idempotencyKey: string) => `postjr-${idempotencyKey}`

const AUTH_ERRORS = new Set(["invalid_auth", "token_revoked", "token_expired", "account_inactive", "not_authed", "missing_scope", "no_permission_for_app"])

/** What Slack refuses in the content: shorten the text, fix or drop an image. */
const CONTENT_ERRORS = new Map(Object.entries({
  msg_too_long: "Slack found this message too long. Shorten the text.",
  no_text: "Slack needs text or an image in a message.",
  invalid_blocks: "Slack could not read this message. Shorten the text or remove the images.",
  invalid_blocks_format: "Slack could not read this message. Shorten the text or remove the images.",
  msg_blocks_too_long: "Slack found this message too long. Shorten the text.",
  file_type_not_allowed: "This workspace does not allow this kind of file. Remove the image or use a PNG, JPEG or GIF.",
  blocked_file_type: "A Slack admin has blocked this kind of file in this workspace. Remove the image.",
  file_uploads_disabled: "This Slack workspace has turned file uploads off. Remove the images.",
  file_uploads_except_images_disabled: "This Slack workspace only takes image files. Use PNG, JPEG or GIF images.",
  file_upload_size_restricted: "This Slack workspace limits the size of uploads. Use a smaller image.",
  posting_to_channel_denied: "This Slack channel does not take images. Remove them or choose another channel.",
  alt_txt_too_large: "Slack allows alt text up to 1,000 characters. Shorten it.",
  snippet_too_large: "The file is too large for Slack. Use a smaller image.",
  slack_connect_file_upload_sharing_blocked: "An admin has blocked file uploads in channels shared with other companies. Remove the images.",
  slack_connect_blocked_file_type: "An admin has blocked this file type in shared channels. Remove the image.",
}))

const CHANNEL_HELP = "If the channel is private, invite the app: type /invite @PostJr in it. If it was deleted or archived, disconnect it here."

/** What Slack refuses about the place: PostJr cannot fix it, so the message says how the person can. */
const CHANNEL_ERRORS = new Map(Object.entries({
  channel_not_found: `PostJr cannot see this Slack channel. ${CHANNEL_HELP}`,
  not_in_channel: `PostJr is not in this Slack channel. ${CHANNEL_HELP}`,
  is_archived: "This Slack channel is archived. Unarchive it, or disconnect it here and connect another channel.",
  restricted_action: "A Slack workspace setting stops the app from posting here. Ask a workspace admin.",
  restricted_action_read_only_channel: "This Slack channel is read-only. Ask a channel manager to let the app post, or choose another channel.",
  restricted_action_thread_only_channel: "This Slack channel takes only replies in threads, not new posts. Choose another channel.",
  restricted_action_non_threadable_channel: "This Slack channel does not take thread replies. Send the thread's parts one by one in another channel.",
  restricted_action_thread_locked: "A Slack admin locked this thread, so the reply cannot be added.",
  ekm_access_denied: "A Slack admin has turned off posting in this channel.",
  message_limit_exceeded: "This free Slack workspace has reached its message limit. Upgrade the workspace, or post later.",
  no_permission: `Slack says the app lacks permission here. ${CHANNEL_HELP}`,
  access_denied: `Slack denied access. ${CHANNEL_HELP}`,
}))

const TRANSIENT_ERRORS = new Set(["internal_error", "fatal_error", "service_unavailable", "request_timeout"])

/** Slack answers 200 with {ok: false, error}; this is that error as PostJr's. A refused post is Rejected with status 400 when the content is at fault (the composer leads with the fix), 403 when the place is. */
export const slackError = (code: string, status = 200, now = Date.now()): PublishError => {
  if (code === "ratelimited" || code === "rate_limited") return new RateLimited({ retryAt: now + 60_000, message: "Slack asked PostJr to slow down; it goes out shortly." })

  if (AUTH_ERRORS.has(code)) {
    return new Unauthorized({ message: code === "missing_scope" ? "PostJr lacks a Slack permission. Connect Slack again and allow everything it asks for." : "Slack no longer accepts PostJr in this workspace (the app was removed or the workspace closed). Connect Slack again." })
  }

  if (TRANSIENT_ERRORS.has(code)) return new Ambiguous({ message: `Slack could not finish (${code}).`, status })
  const content = CONTENT_ERRORS.get(code)

  if (content) return new Rejected({ code, message: content, status: 400 })

  return new Rejected({ code, message: CHANNEL_ERRORS.get(code) ?? `Slack refused the request: ${code}.`, status: 403 })
}

const EXTENSIONS = new Map([["image/jpeg", "jpg"], ["image/png", "png"], ["image/gif", "gif"]])

export const slackAdapter = (config: SlackConfig): Adapter => {
  const timeoutMs = config.timeoutMs
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

  /** One call. A cut-off body is Ambiguous, a 429 waits for Retry-After, and ok: false becomes the error it names. */
  const exchange = (method: string, url: string, init: RequestInit) =>
    Effect.gen(function* () {
      const response = yield* send(url, init, timeoutMs)

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new Ambiguous({ message: `Slack's answer was cut off (${response.status})`, status: response.status }),
      })

      if (response.status === 429) return yield* new RateLimited({ retryAt: retryAfterAt(response.headers.get("retry-after")) ?? Date.now() + 60_000, message: "Slack asked PostJr to slow down; it goes out shortly." })

      if (response.status >= 500) return yield* new Ambiguous({ message: `Slack answered ${response.status} to ${method}.`, status: response.status })
      const body = parse(text)

      if (body?.ok !== true) return yield* slackError(Predicate.isString(body?.error) ? body.error : String(response.status), response.status)

      return { response, text }
    })

  const call = <S extends Schema.Decoder<unknown>>(schema: S, method: string, init: RequestInit, url = `${config.apiHost}/${method}`) =>
    Effect.flatMap(exchange(method, url, init), ({ response, text }) => decoded(response, schema, text))

  const read = <S extends Schema.Decoder<unknown>>(schema: S, token: string, method: string, query: Readonly<Record<string, string | number | boolean | undefined>> = {}) =>
    call(schema, method, { headers: bearer(token) }, withQuery(`${config.apiHost}/${method}`, query))

  const write = <S extends Schema.Decoder<unknown>>(schema: S, token: string, method: string, json: string) =>
    call(schema, method, { method: "POST", headers: { ...bearer(token), "content-type": "application/json; charset=utf-8" }, body: json })

  /** The message's address, or the channel's when Slack will not say. A finished post never fails on this. */
  const linkOf = (c: SlackCredentials, ts: string) =>
    read(Permalink, c.accessToken, "chat.getPermalink", { channel: c.channelId, message_ts: ts }).pipe(
      Effect.map((p) => p.permalink),
      Effect.orElseSucceed(() => `https://app.slack.com/client/${c.teamId}/${c.channelId}`),
    )

  /** An image goes up as a private file of the app (a ticket, the bytes, then one completion for all of them) and is shown by an image block. */
  const uploadImage = (c: SlackCredentials, image: Image, index: number) =>
    Effect.gen(function* () {
      const bytes = yield* image.read
      const name = `image-${index + 1}.${EXTENSIONS.get(image.mime) ?? "jpg"}`

      const ticket = yield* call(
        UploadTicket,
        "files.getUploadURLExternal",
        { ...form({ filename: name, length: bytes.byteLength, alt_txt: image.alt.slice(0, 1000) || undefined }), headers: { ...bearer(c.accessToken), "content-type": "application/x-www-form-urlencoded" } },
      )

      const sent = yield* send(ticket.upload_url, { method: "POST", headers: { "content-type": image.mime }, body: bytes }, timeoutMs)

      if (!sent.ok) {
        return yield* sent.status >= 500 ? new Ambiguous({ message: `Slack's file service answered ${sent.status}.`, status: sent.status }) : new Rejected({ code: "upload_failed", message: "Slack did not take an image. Try again, or remove it.", status: 400 })
      }

      return { id: ticket.file_id, title: name, alt: image.alt }
    })

  const exchangeCode = (code: string, redirectUri: string) =>
    call(
      Access,
      "oauth.v2.access",
      { ...form({ code, redirect_uri: redirectUri }), headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}` } },
    )

  return {
    network: "slack",

    oauth: {
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/oauth/v2/authorize`, { client_id: config.clientId, scope: SCOPES.join(","), redirect_uri: redirectUri, state }),

      exchange: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const answer = yield* exchangeCode(code, redirectUri)
          const granted = answer.scope.split(",")
          const missing = REQUIRED_SCOPES.filter((s) => !granted.includes(s))

          if (missing.length > 0) return yield* new Rejected({ code: "scope_missing", message: `PostJr needs these Slack permissions: ${missing.join(", ")}. Connect again and allow them.` })

          if (!answer.team) return yield* new Rejected({ code: "org_install", message: "PostJr installs on one Slack workspace at a time. Choose a workspace, not the whole organization." })

          if (answer.expires_in !== undefined) return yield* new Rejected({ code: "rotation_on", message: "This Slack app has token rotation turned on, which PostJr does not support. Turn it off in the app's settings." })
          const data: SlackCredentials = { accessToken: answer.access_token, botUserId: answer.bot_user_id, teamId: answer.team.id, teamName: answer.team.name, scope: answer.scope }
          const stored: StoredCredentials = { data, accessExpiresAt: null }

          return { stored, profile: { externalId: answer.team.id, handle: answer.team.name, displayName: answer.team.name, avatarUrl: null } satisfies Profile }
        }),

      destinations: {
        // Public channels the app can post to without joining, and the private ones it was invited to.
        list: (signedIn) =>
          Effect.gen(function* () {
            const c = credentialsOf(signedIn)
            const found: Array<Destination> = []
            let cursor: string | undefined

            for (let page = 0; page < LIST_PAGES; page++) {
              const answer: typeof ConversationList.Type = yield* read(ConversationList, c.accessToken, "conversations.list", { types: "public_channel,private_channel", exclude_archived: true, limit: 200, cursor })
              found.push(...answer.channels.map((ch) => ({ id: ch.id, name: ch.name, isPrivate: ch.is_private === true })))
              cursor = answer.response_metadata?.next_cursor || undefined

              if (!cursor) break
            }

            return found.toSorted((a, b) => a.name.localeCompare(b.name))
          }),

        account: (signedIn, destination) => {
          const c = credentialsOf(signedIn)
          const data: SlackCredentials = { ...c, channelId: destination.id, channelName: destination.name }

          return { stored: { data, accessExpiresAt: null }, profile: { externalId: destination.id, handle: `#${destination.name}`, displayName: c.teamName, avatarUrl: null } }
        },
      },
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)
        const text = slackText(input.text)
        const files = yield* Effect.forEach(input.images, (image, i) => uploadImage(c, image, i))

        if (files.length > 0) yield* write(Done, c.accessToken, "files.completeUploadExternal", JSON.stringify({ files: files.map((f) => ({ id: f.id, title: f.title })) }))
        const marker = markerOf(input.idempotencyKey)

        const blocks = [
          ...(text ? [{ type: "section", text: { type: "mrkdwn", text } }] : []),
          ...files.map((f) => ({ type: "image", slack_file: { id: f.id }, alt_text: f.alt.slice(0, 2000) || "Image" })),
        ].map((block, i) => (i === 0 ? { ...block, block_id: marker } : block))

        // Saved before the message goes: from here a lost answer may leave a message, and reconcile looks for it.
        yield* input.saveProviderRef(JSON.stringify({ files: files.map((f) => f.id) }))

        const posted = yield* write(
          Posted,
          c.accessToken,
          "chat.postMessage",
          JSON.stringify({ channel: c.channelId, text: text || "Image", blocks, ...(input.replyTo && { thread_ts: input.replyTo.rootId }) }),
        )

        return done({ externalId: posted.ts, url: yield* linkOf(c, posted.ts) })
      }),

    // A message that was never attempted made nothing. After that the channel's newest messages say whether it landed: the bot's
    // message whose first block carries this attempt's marker. Without the history permission the lookup cannot be made.
    reconcile: (input) => {
      if (!input.providerRef) return Effect.succeed(ABSENT)
      const c = credentialsOf(input.credentials)
      const marker = markerOf(input.idempotencyKey)
      const oldest = ((input.startedAt - CLOCK_SKEW_MS) / 1000).toFixed(6)

      const look = input.replyTo
        ? read(Messages, c.accessToken, "conversations.replies", { channel: c.channelId, ts: input.replyTo.rootId, oldest, limit: LOOKBACK })
        : read(Messages, c.accessToken, "conversations.history", { channel: c.channelId, oldest, limit: LOOKBACK })

      return look.pipe(
        Effect.flatMap((answer) => {
          const hit = answer.messages.find((m) => m.blocks?.[0]?.block_id === marker)

          return hit ? Effect.map(linkOf(c, hit.ts), (url) => found({ externalId: hit.ts, url })) : Effect.succeed(ABSENT)
        }),
        Effect.catch((e) => Effect.succeed(unknown(`Could not ask Slack: ${e.message}`))),
      )
    },

    // A message that is already gone counts as deleted. A bot token deletes only the app's own messages, which these are.
    delete: (input) => {
      const c = credentialsOf(input.credentials)

      return write(Done, c.accessToken, "chat.delete", JSON.stringify({ channel: c.channelId, ts: input.externalId })).pipe(
        Effect.asVoid,
        Effect.catchIf((e) => e instanceof Rejected && e.code === "message_not_found", () => Effect.void),
      )
    },

    health: (credentials) => {
      const c = credentialsOf(credentials)

      return read(Info, c.accessToken, "conversations.info", { channel: c.channelId }).pipe(
        Effect.map((info) =>
          info.channel.is_archived
            ? unhealthy("This Slack channel is archived. Unarchive it, or disconnect it here and connect another channel.")
            : healthy({ externalId: info.channel.id, handle: `#${info.channel.name}`, displayName: c.teamName, avatarUrl: null }),
        ),
        // A channel PostJr cannot see is not fixed by signing in again: the message says to invite the app.
        Effect.catch((e) => Effect.succeed(unhealthyBy(e))),
      )
    },
  }
}
