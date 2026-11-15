import { Effect, Predicate, Schema } from "effect"
import {
  ABSENT,
  type Adapter,
  Ambiguous,
  type Credentials,
  done,
  found,
  healthy,
  type Image,
  type Profile,
  type PublishError,
  RateLimited,
  Rejected,
  type StoredCredentials,
  unhealthyBy,
  unknown,
  Unauthorized,
  type Video,
} from "./adapter.ts"
import { decoded, multipartFile, parse, send, UPLOAD_TIMEOUT_MS } from "./http.ts"
import { form, withQuery } from "./meta.ts"

/**
 * Discord, through the bot API (docs.discord.com/developers). One account is one channel of a server the owner added
 * PostJr's bot to. Posting, reading back and deleting all use the bot token (`Authorization: Bot`), which is the
 * instance's, not the person's: the person's own Discord login is used once, at connect, to learn which server they
 * added the bot to, and is never stored. The bot uses the REST API only; it never opens the Gateway.
 */
export interface DiscordConfig {
  readonly clientId: string
  readonly clientSecret: string
  readonly botToken: string
  /** https://discord.com/api/v10, or the fake network's /discord/api/v10 in e2e. */
  readonly apiHost: string
  /** https://discord.com, where the add-the-bot page lives. */
  readonly authHost: string
  /** One timeout for every call but uploads; e2e runs shorten it. */
  readonly timeoutMs?: number
}

/** View Channel, Send Messages, Embed Links, Attach Files and Read History: 1<<10 | 1<<11 | 1<<14 | 1<<15 | 1<<16. Read History is what a reply (message_reference) and reading a post back need. */
const PERMISSIONS = 117760

/** `bot` adds the bot; `identify` is the least other scope there is, and a scope besides `bot` is what makes Discord answer with a code and send the browser back. */
const SCOPE = "bot identify"

/** Text channel and announcement channel. Forums and voice channels take other kinds of post. */
const POSTABLE_TYPES = new Set([0, 5])

/** How far before an attempt began a message's time may read; clocks differ by seconds. */
const CLOCK_SKEW_MS = 60_000

/** How many recent messages a reconcile reads (the most the API gives). */
const LOOKBACK = 100

const CDN = "https://cdn.discordapp.com"

type DiscordCredentials = {
  readonly guildId: string
  readonly channelId: string
  readonly channelName: string
  readonly serverName: string
  readonly icon: string | null
}

// SAFETY: the worker hands back what `account` below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as DiscordCredentials

const TokenAnswer = Schema.Struct({
  guild: Schema.optional(Schema.Struct({ id: Schema.String, name: Schema.String, icon: Schema.optional(Schema.NullOr(Schema.String)) })),
})

const GuildChannels = Schema.Array(Schema.Struct({ id: Schema.String, type: Schema.Finite, name: Schema.String, position: Schema.optional(Schema.Finite) }))

const Channel = Schema.Struct({ id: Schema.String, name: Schema.optional(Schema.String) })

const Message = Schema.Struct({ id: Schema.String })

const Messages = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    content: Schema.String,
    timestamp: Schema.String,
    nonce: Schema.optional(Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))),
    author: Schema.Struct({ id: Schema.String }),
    message_reference: Schema.optional(Schema.Struct({ message_id: Schema.optional(Schema.String) })),
  }),
)

const messageUrl = (c: Pick<DiscordCredentials, "guildId" | "channelId">, id: string) => `https://discord.com/channels/${c.guildId}/${c.channelId}/${id}`

const profileOf = (c: DiscordCredentials): Profile => ({
  externalId: c.channelId,
  handle: `#${c.channelName}`,
  displayName: c.serverName,
  avatarUrl: c.icon ? `${CDN}/icons/${c.guildId}/${c.icon}.png` : null,
})

/** The first problem Discord names in an invalid-form answer: {errors: {content: {_errors: [{message}]}}}. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Discord's error tree has a different shape for every field; it is only read for the first message in it.
const formProblem = (errors: unknown): string | undefined => {
  if (!Predicate.isObject(errors)) return undefined
  const list: unknown = errors._errors

  if (Array.isArray(list)) {
    const item: unknown = list[0]

    return Predicate.isObject(item) && Predicate.isString(item.message) ? item.message : undefined
  }

  for (const value of Object.values(errors)) {
    const found = formProblem(value)

    if (found) return found
  }

  return undefined
}

/**
 * Discord's answer as an error (https://docs.discord.com/developers/topics/rate-limits, /topics/opcodes-and-status-codes).
 * A 429 carries `retry_after` in seconds (a decimal) and a `Retry-After` header; waiting is not a failure. 401 means the
 * bot token is refused; 50001 (Missing Access) and 10003 (Unknown Channel) mean the bot lost the channel, so the account needs
 * adding again. Anything else Discord refuses is the post's: a message that says what to change.
 */
export const discordError = (status: number, text: string, retryAfterHeader: string | null = null, now = Date.now()): PublishError => {
  const body = parse(text)
  const code = Predicate.isNumber(body?.code) ? body.code : undefined
  const detail = Predicate.isString(body?.message) ? body.message : undefined

  if (status === 429 || code === 20028) {
    const seconds = Predicate.isNumber(body?.retry_after) ? body.retry_after : Number(retryAfterHeader)
    const retryAt = Number.isFinite(seconds) && seconds >= 0 ? now + Math.ceil(seconds * 1000) : null
    const scope = body?.global === true ? "Discord's limit for all of PostJr's bot" : "Discord's limit for this channel"

    return new RateLimited({ retryAt, message: `${scope} is reached; PostJr tries again${retryAt ? ` in ${Math.ceil((retryAt - now) / 1000)} seconds` : " shortly"}.` })
  }

  if (status === 401) return new Unauthorized({ message: "Discord refused PostJr's bot token." })

  if (code === 50001 || code === 10003) return new Unauthorized({ message: "PostJr's bot can no longer see this channel. Add the bot to the server again and choose the channel." })

  if (status >= 500) return new Ambiguous({ message: detail ?? `Discord error ${status}`, status })

  if (code === 50013) return new Rejected({ code: String(code), status, message: "PostJr's bot may not post in this channel. In Discord, give its role Send Messages, Attach Files and Embed Links there." })

  if (code === 40005) return new Rejected({ code: String(code), status, message: "Discord refused the upload as too large. Use smaller files (up to 20 MB each, 25 MB together)." })

  if (code === 50035) return new Rejected({ code: String(code), status, message: `Discord refused the message: ${formProblem(body?.errors) ?? detail ?? "the form was invalid"}` })

  return new Rejected({ code: String(code ?? status), status, message: detail ?? (text.slice(0, 300) || `Discord error ${status}`) })
}

const EXTENSIONS = new Map([["image/jpeg", "jpg"], ["video/quicktime", "mov"]])

const extension = (mime: string) => EXTENSIONS.get(mime) ?? mime.split("/")[1] ?? "bin"

export const discordAdapter = (config: DiscordConfig): Adapter => {
  const timeoutMs = config.timeoutMs
  const api = (path: string) => `${config.apiHost}${path}`
  const bot = { authorization: `Bot ${config.botToken}` }

  /** One call, judged by its status. The text is read here so a cut-off body is Ambiguous. */
  const exchange = (url: string, init: RequestInit, timeout = timeoutMs) =>
    Effect.gen(function* () {
      const response = yield* send(url, init, timeout)

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new Ambiguous({ message: `Discord's answer was cut off (${response.status})`, status: response.status }),
      })

      if (!response.ok) return yield* discordError(response.status, text, response.headers.get("retry-after"))

      return { response, text }
    })

  const call = <S extends Schema.Decoder<unknown>>(schema: S, url: string, init: RequestInit) => Effect.flatMap(exchange(url, init), ({ response, text }) => decoded(response, schema, text))

  const channelOf = (c: DiscordCredentials) => call(Channel, api(`/channels/${c.channelId}`), { headers: bot })

  /** The message body: its text, who is not pinged, the nonce that makes Discord refuse a second copy, and what it answers. */
  const payload = (text: string, nonce: string, replyTo: string | null, attachments: ReadonlyArray<{ readonly id: number; readonly filename: string; readonly description: string }>) =>
    JSON.stringify({
      content: text || undefined,
      // Nothing the person wrote may ping @everyone, a role or a user.
      allowed_mentions: { parse: [] },
      nonce,
      enforce_nonce: true,
      message_reference: replyTo ? { message_id: replyTo, fail_if_not_exists: true } : undefined,
      attachments: attachments.length ? attachments : undefined,
    })

  /** Images are small (the composer makes them JPEGs under 1 MB), so they are read whole into one FormData. */
  const withImages = (images: ReadonlyArray<Image>, json: (a: ReadonlyArray<{ id: number; filename: string; description: string }>) => string) =>
    Effect.gen(function* () {
      const body = new FormData()
      const attachments: Array<{ id: number; filename: string; description: string }> = []

      for (const [id, image] of images.entries()) {
        const filename = `image-${id + 1}.${extension(image.mime)}`
        attachments.push({ id, filename, description: image.alt.slice(0, 1024) })
        body.set(`files[${id}]`, new Blob([yield* image.read], { type: image.mime }), filename)
      }

      body.set("payload_json", json(attachments))

      // fetch sets the multipart content type, with its boundary, itself.
      return { body, headers: {} }
    })

  const withVideo = (video: Video, json: (a: ReadonlyArray<{ id: number; filename: string; description: string }>) => string) =>
    Effect.gen(function* () {
      const filename = `video.${extension(video.mime)}`

      const sent = multipartFile(
        { payload_json: json([{ id: 0, filename, description: video.alt.slice(0, 1024) }]) },
        { field: "files[0]", name: filename, mime: video.mime, bytes: video.bytes, stream: yield* video.open },
      )

      return { body: sent.body, headers: { "content-type": sent.contentType } }
    })

  return {
    network: "discord",

    server: {
      // `bot` with `identify` makes Discord add the bot, then send the browser back with a code and the chosen server.
      authorizeUrl: ({ state, redirectUri }) =>
        withQuery(`${config.authHost}/oauth2/authorize`, {
          client_id: config.clientId,
          scope: SCOPE,
          permissions: PERMISSIONS,
          integration_type: 0,
          response_type: "code",
          redirect_uri: redirectUri,
          state,
        }),

      // The token answer names the server the bot was added to; `guild_id` on the redirect is only a hint. The person's token is not kept.
      join: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const answer = yield* call(TokenAnswer, api("/oauth2/token"), form({ client_id: config.clientId, client_secret: config.clientSecret, grant_type: "authorization_code", code, redirect_uri: redirectUri }))

          if (!answer.guild) return yield* new Rejected({ code: "no_server", message: "Discord did not say which server PostJr was added to. Connect again and choose a server." })

          return { id: answer.guild.id, name: answer.guild.name, icon: answer.guild.icon ?? null }
        }),

      // Discord omits the channels the bot cannot view. Forums, voice channels and categories are left out.
      channels: (guildId) =>
        call(GuildChannels, api(`/guilds/${guildId}/channels`), { headers: bot }).pipe(
          Effect.map((list) =>
            list
              .filter((c) => POSTABLE_TYPES.has(c.type))
              .toSorted((a, b) => (a.position ?? 0) - (b.position ?? 0))
              .map((c) => ({ id: c.id, name: c.name })),
          ),
        ),

      account: (server, channel) => {
        const data: DiscordCredentials = { guildId: server.id, channelId: channel.id, channelName: channel.name, serverName: server.name, icon: server.icon }
        const stored: StoredCredentials = { data, accessExpiresAt: null }

        return { stored, profile: profileOf(data) }
      },
    },

    publish: (input) =>
      Effect.gen(function* () {
        const c = credentialsOf(input.credentials)
        // Saved before the call: from here a lost answer may have left a message, and reconcile looks for this nonce.
        const nonce = crypto.randomUUID().replaceAll("-", "").slice(0, 25)
        yield* input.saveProviderRef(nonce)
        const json = (a: ReadonlyArray<{ id: number; filename: string; description: string }>) => payload(input.text, nonce, input.replyTo?.parentId ?? null, a)

        const media = input.video ? yield* withVideo(input.video, json) : input.images.length ? yield* withImages(input.images, json) : { body: json([]), headers: { "content-type": "application/json" } }

        const { response, text } = yield* exchange(api(`/channels/${c.channelId}/messages`), { method: "POST", headers: { ...bot, ...media.headers }, body: media.body }, input.video ? UPLOAD_TIMEOUT_MS : timeoutMs)
        const message = yield* decoded(response, Message, text)

        return done({ externalId: message.id, url: messageUrl(c, message.id) })
      }),

    // The bot's own recent messages say whether one landed: the nonce when Discord returns it, else the same text after the attempt began.
    reconcile: (input) => {
      if (!input.providerRef) return Effect.succeed(ABSENT)
      const c = credentialsOf(input.credentials)

      return call(Messages, withQuery(api(`/channels/${c.channelId}/messages`), { limit: LOOKBACK }), { headers: bot }).pipe(
        Effect.map((list) => {
          const hit = list.find(
            (m) =>
              String(m.nonce ?? "") === input.providerRef ||
              (m.author.id === config.clientId &&
                m.content === input.text &&
                Date.parse(m.timestamp) >= input.startedAt - CLOCK_SKEW_MS &&
                (input.replyTo === null || m.message_reference?.message_id === input.replyTo.parentId)),
          )

          return hit ? found({ externalId: hit.id, url: messageUrl(c, hit.id) }) : ABSENT
        }),
        Effect.catch((e) => Effect.succeed(unknown(`Could not ask Discord: ${e.message}`))),
      )
    },

    // A message that is already gone answers 404 (10008 Unknown Message), which is the state asked for.
    delete: (input) =>
      exchange(api(`/channels/${credentialsOf(input.credentials).channelId}/messages/${input.externalId}`), { method: "DELETE", headers: bot }).pipe(
        Effect.asVoid,
        Effect.catchIf((e) => e instanceof Rejected && e.status === 404, () => Effect.void),
      ),

    health: (credentials) => {
      const c = credentialsOf(credentials)

      return channelOf(c).pipe(
        Effect.map((channel) => healthy(profileOf({ ...c, channelName: channel.name ?? c.channelName }))),
        // A limit says nothing about the connection.
        Effect.catchTag("RateLimited", () => Effect.succeed(healthy(profileOf(c)))),
        Effect.catch((e) => Effect.succeed(unhealthyBy(e))),
      )
    },
  }
}
