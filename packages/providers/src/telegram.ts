import { TELEGRAM_CAPTION_MAX } from "@postjr/domain/networks"
import { Effect, Option, Predicate, Schema } from "effect"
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
  unhealthy,
  unhealthyBy,
  unknown,
  Unauthorized,
} from "./adapter.ts"
import { multipartFile, parse, send, UPLOAD_TIMEOUT_MS } from "./http.ts"

/**
 * Telegram channels and groups, through one PostJr bot on the Bot API (core.telegram.org/bots/api). There is no sign-in
 * and no per-account token: the bot's token (TELEGRAM_BOT_TOKEN) is PostJr's own, and an "account" is one chat the bot
 * is an administrator of. A channel's credentials hold only the chat id, which is not secret.
 *
 * Text goes without `parse_mode`, so what the person typed is what Telegram shows. The Bot API has no way to read a
 * message back, so a lost answer is looked up in the channel posts Telegram's webhook delivered (`seen`), or stays unconfirmed.
 */
export interface TelegramConfig {
  readonly botToken: string
  /** https://api.telegram.org, or the fake network's /telegram in e2e. */
  readonly apiHost: string
  /** Messages the webhook saw in a chat since a time, matched by `textKey`. Absent where nothing stores them. */
  readonly seen?: (chatId: string, sinceMs: number) => Effect.Effect<ReadonlyArray<SeenPost>>
  /** One timeout for every call, uploads included; e2e runs shorten it. */
  readonly timeoutMs?: number
}

/** A message the webhook delivered: its id, its album (null when alone) and `textKey` of its text or caption. */
export interface SeenPost {
  readonly messageId: number
  readonly groupId: string | null
  readonly textKey: string
}

type TelegramCredentials = {
  readonly chatId: string
  /** The chat's public name without the @; null for a private chat, which has only an id. */
  readonly username: string | null
  readonly kind: string
}

// SAFETY: the worker hands back what the connect below wrote for this channel, encrypted and unchanged.
const credentialsOf = (c: Credentials) => c as TelegramCredentials

/** What reconcile compares: the text as Telegram keeps it, hashed so the table of seen messages holds no one's words. */
export const textKey = (text: string) =>
  Effect.promise(async () => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text.trim())))

    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")
  })

/** How far before an attempt began a message's date may read; Telegram's clock and ours differ by seconds. */
const CLOCK_SKEW_MS = 60_000

const FALLBACK_RETRY_S = 30

const CHAT_GONE = /chat not found|bot was kicked|bot is not a member|not enough rights|have no rights|chat_write_forbidden|chat_admin_required|bot was blocked|need administrator rights|group chat was upgraded/i

/** A refusal in words the person can act on; Telegram's own descriptions are terse. */
const fixFor = (description: string) => {
  const plain = description.replace(/^Bad Request: /, "")

  if (/caption is too long/i.test(plain)) return `Telegram allows ${TELEGRAM_CAPTION_MAX} characters with media. Shorten the text.`

  if (/text is too long/i.test(plain)) return "Telegram allows 4096 characters in a message. Shorten the text."

  if (/text is empty|message must be non-empty/i.test(plain)) return "Telegram needs some text or media in a post."

  if (/IMAGE_PROCESS_FAILED|PHOTO_INVALID_DIMENSIONS|PHOTO_SAVE_FILE_INVALID|wrong file identifier|failed to get HTTP URL content|wrong type of the web page content/i.test(plain)) {
    return "Telegram could not use the image or video (its size, shape or format). Replace it and try again."
  }

  return `Telegram refused the post: ${plain}`
}

/**
 * The Bot API's answer as an error. Failures come as {ok: false, error_code, description, parameters}. A 429 asks for
 * `retry_after` seconds and has sent nothing. A bot that was removed, or lost the right to post, is a reconnect.
 */
export const telegramError = (status: number, text: string, now = Date.now()): PublishError => {
  const body = parse(text)
  const code = Predicate.isNumber(body?.error_code) ? body.error_code : status
  const description = Predicate.isString(body?.description) ? body.description : text.slice(0, 300) || `Telegram error ${status}`
  const parameters = Predicate.isObject(body?.parameters) ? body.parameters : null

  if (code === 429) {
    const seconds = Predicate.isNumber(parameters?.retry_after) ? parameters.retry_after : FALLBACK_RETRY_S

    return new RateLimited({ retryAt: now + seconds * 1000, message: `Telegram asked PostJr to wait ${seconds} seconds.` })
  }

  if (code === 401) return new Unauthorized({ message: "Telegram refused PostJr's bot token." })

  if (code === 403 || Predicate.isNumber(parameters?.migrate_to_chat_id) || CHAT_GONE.test(description)) {
    return new Unauthorized({ message: "PostJr's bot can no longer post in this chat. Add it as an administrator who can post messages, then connect the chat again." })
  }

  if (code >= 500) return new Ambiguous({ message: description, status: code })

  return new Rejected({ code: description.replace(/^Bad Request: /, "").slice(0, 60), message: fixFor(description), status: code })
}

const lastSegment = (id: string) => id.replace(/^-100/, "").replace(/^-/, "")

/** A link to the message: a public chat by name, a private one by its id (opens only for members). */
export const messageUrl = (c: Pick<TelegramCredentials, "chatId" | "username">, messageId: number | string) =>
  c.username ? `https://t.me/${c.username}/${messageId}` : `https://t.me/c/${lastSegment(c.chatId)}/${messageId}`

const profileOf = (c: TelegramCredentials, title: string): Profile => ({ externalId: c.chatId, handle: c.username ? `@${c.username}` : title, displayName: title, avatarUrl: null })

/** What a chat looks like to the bot: getChat's fields PostJr reads. */
interface Chat {
  readonly id: number
  readonly type: string
  readonly title: string
  readonly username: string | null
}

const ChatAnswer = Schema.Struct({ id: Schema.Finite, type: Schema.String, title: Schema.optional(Schema.String), username: Schema.optional(Schema.String) })

const decodeChat = Schema.decodeUnknownOption(ChatAnswer)

const Sent = Schema.Struct({ message_id: Schema.Finite })

/** What a send method answered: one message, or the album's. */
const SentAnswer = Schema.Union([Schema.Array(Sent), Sent])

const decodeSent = Schema.decodeUnknownOption(SentAnswer)

const toChat = (c: Schema.Schema.Type<typeof ChatAnswer>): Chat => ({ id: c.id, type: c.type, title: c.title ?? c.username ?? String(c.id), username: c.username ?? null })

const toIds = (sent: Schema.Schema.Type<typeof SentAnswer>): ReadonlyArray<number> => ("message_id" in sent ? [sent.message_id] : sent.map((m) => m.message_id))

/** The Bot API as the connect flow and the publisher use it. */
export const telegramBot = (config: TelegramConfig) => {
  const method = (name: string) => `${config.apiHost}/bot${config.botToken}/${name}`
  const timeout = config.timeoutMs

  /** One call; the answer's `result`, or the error the answer is. A cut-off body is Ambiguous. */
  const call = (name: string, init: RequestInit, timeoutMs = timeout): Effect.Effect<unknown, PublishError> =>
    Effect.gen(function* () {
      const response = yield* send(method(name), { method: "POST", ...init }, timeoutMs)

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => new Ambiguous({ message: `Telegram's answer was cut off (${response.status})`, status: response.status }),
      })

      if (!response.ok) return yield* telegramError(response.status, text)
      const body = parse(text)

      if (!body || body.ok !== true) return yield* new Ambiguous({ message: `Unreadable response from Telegram (${response.status})`, status: response.status })

      return body.result
    })

  const json = (name: string, body: Readonly<Record<string, string | number | ReadonlyArray<string> | boolean>>) =>
    call(name, { headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

  const me = json("getMe", {}).pipe(
    Effect.flatMap((result) =>
      Predicate.isObject(result) && Predicate.isNumber(result.id) && Predicate.isString(result.username)
        ? Effect.succeed({ id: result.id, username: result.username })
        : Effect.fail(new Ambiguous({ message: "Telegram did not name the bot." })),
    ),
  )

  const chat = (chatId: string) =>
    json("getChat", { chat_id: chatId }).pipe(
      Effect.flatMap((result) =>
        Option.match(decodeChat(result), {
          onNone: () => Effect.fail(new Ambiguous({ message: "Telegram did not describe the chat." })),
          onSome: (c) => Effect.succeed(toChat(c)),
        }),
      ),
    )

  /** The message ids a send method's answer names; none when it names none, which the caller reads as an unclear answer. */
  const sentIds = (answer: Effect.Effect<Parameters<typeof decodeSent>[0], PublishError>) =>
    Effect.map(answer, (result) => Option.match(decodeSent(result), { onNone: () => [], onSome: toIds }))

  /** Whether the bot may post in the chat: in a channel an administrator with the right to post, in a group any member who may send. */
  const mayPost = (chatId: string, type: string) =>
    Effect.gen(function* () {
      const bot = yield* me
      const member = yield* json("getChatMember", { chat_id: chatId, user_id: bot.id })

      if (!Predicate.isObject(member)) return false

      if (member.status === "creator") return true

      if (type === "channel") return member.status === "administrator" && member.can_post_messages === true

      return member.status === "administrator" || member.status === "member" || (member.status === "restricted" && member.can_send_messages === true)
    })

  /**
   * The chat's profile and credentials when the bot may post there, for the connect flow. A chat the bot is not an
   * administrator of is refused with what to do about it.
   */
  const connectChat = (chatId: string) =>
    Effect.gen(function* () {
      const described = yield* chat(chatId)
      const id = String(described.id)

      if (!(yield* mayPost(id, described.type))) {
        return yield* new Rejected({ code: "not_admin", message: `Make PostJr's bot an administrator of ${described.title} who can post messages, then send the code again.` })
      }

      const data = { chatId: id, username: described.username, kind: described.type } satisfies TelegramCredentials

      return { profile: profileOf(data, described.title), stored: { data, accessExpiresAt: null } satisfies StoredCredentials }
    })

  return {
    me,
    sentIds,
    chat,
    connectChat,
    mayPost,
    json,
    call,
    /** Deletes a message of ours or one the bot may delete; used to remove a connect code from the chat. */
    forget: (chatId: string, messageId: number) => json("deleteMessage", { chat_id: chatId, message_id: messageId }),
    setWebhook: (url: string, secret: string) => json("setWebhook", { url, secret_token: secret, allowed_updates: ["message", "channel_post", "my_chat_member"], drop_pending_updates: false }),
    webhookUrl: json("getWebhookInfo", {}).pipe(Effect.map((info) => (Predicate.isObject(info) && Predicate.isString(info.url) ? info.url : ""))),
  }
}

export const telegramAdapter = (config: TelegramConfig): Adapter => {
  const bot = telegramBot(config)
  const timeoutMs = config.timeoutMs

  const photoForm = (c: TelegramCredentials, caption: string, images: ReadonlyArray<Image>) =>
    Effect.gen(function* () {
      const form = new FormData()
      form.append("chat_id", c.chatId)

      if (images.length === 1) {
        if (caption !== "") form.append("caption", caption)
        form.append("photo", new Blob([yield* images[0]!.read], { type: images[0]!.mime }), "photo.jpg")

        return { name: "sendPhoto", form }
      }

      const media = []

      for (const [i, image] of images.entries()) {
        media.push({ type: "photo", media: `attach://photo${i}`, ...(i === 0 && caption !== "" && { caption }) })
        form.append(`photo${i}`, new Blob([yield* image.read], { type: image.mime }), `photo${i}.jpg`)
      }

      form.append("media", JSON.stringify(media))

      return { name: "sendMediaGroup", form }
    })

  /** Sends the post as one request and answers its message ids. The saved ref is written first: from here a lost answer may leave a message. */
  const sendPost = (input: Parameters<Adapter["publish"]>[0]) =>
    Effect.gen(function* () {
      const c = credentialsOf(input.credentials)
      const caption = input.text
      const media = input.images.length > 0 || input.video !== null

      if (media && caption.length > TELEGRAM_CAPTION_MAX) return yield* new Rejected({ code: "caption_too_long", message: `Telegram allows ${TELEGRAM_CAPTION_MAX} characters with media. Shorten the text.` })

      if (!media && caption.trim() === "") return yield* new Rejected({ code: "empty", message: "Telegram needs some text or media in a post." })

      yield* input.saveProviderRef(JSON.stringify({ chatId: c.chatId }))

      if (input.video) {
        const video = input.video

        const file = { field: "video", name: video.mime === "video/quicktime" ? "video.mov" : "video.mp4", mime: video.mime, bytes: video.bytes, stream: yield* video.open }

        const { body, contentType } = multipartFile(
          { chat_id: c.chatId, supports_streaming: "true", width: String(video.width), height: String(video.height), duration: String(Math.round(video.durationMs / 1000)), ...(caption !== "" && { caption }) },
          file,
        )

        return yield* bot.sentIds(bot.call("sendVideo", { headers: { "content-type": contentType }, body }, timeoutMs ?? UPLOAD_TIMEOUT_MS))
      }

      if (input.images.length > 0) {
        const { name, form } = yield* photoForm(c, caption, input.images)

        return yield* bot.sentIds(bot.call(name, { body: form }, timeoutMs ?? UPLOAD_TIMEOUT_MS))
      }

      return yield* bot.sentIds(bot.json("sendMessage", { chat_id: c.chatId, text: caption }))
    })

  return {
    network: "telegram",

    publish: (input) =>
      Effect.gen(function* () {
        const ids = yield* sendPost(input)

        if (ids.length === 0) return yield* new Ambiguous({ message: "Telegram answered without naming the message." })

        return done({ externalId: ids.join(","), url: messageUrl(credentialsOf(input.credentials), ids[0]!) })
      }),

    // The Bot API cannot read a message back. After a lost answer the only evidence is what Telegram's webhook delivered
    // for the chat since the attempt began; no match is unknown, never absent, so nothing is sent twice.
    reconcile: (input) => {
      if (!input.providerRef) return Effect.succeed(ABSENT)
      const c = credentialsOf(input.credentials)

      if (!config.seen || input.text.trim() === "") return Effect.succeed(unknown("Telegram cannot say whether the message was posted. Check the chat."))

      return Effect.gen(function* () {
        const key = yield* textKey(input.text)
        const seen = yield* config.seen!(c.chatId, input.startedAt - CLOCK_SKEW_MS)
        const hit = seen.find((m) => m.textKey === key)

        if (!hit) return unknown("Telegram cannot say whether the message was posted. Check the chat.")
        const ids = hit.groupId === null ? [hit.messageId] : seen.filter((m) => m.groupId === hit.groupId).map((m) => m.messageId).toSorted((a, b) => a - b)

        return found({ externalId: ids.join(","), url: messageUrl(c, ids[0]!) })
      })
    },

    // A message that is already gone counts as deleted. Telegram lets a bot delete only within 48 hours of sending.
    delete: (input) =>
      Effect.forEach(
        input.externalId.split(","),
        (id) =>
          bot.forget(credentialsOf(input.credentials).chatId, Number(id)).pipe(
            Effect.catchTag("Rejected", (e) =>
              /message to delete not found/i.test(e.code)
                ? Effect.void
                : /can't be deleted/i.test(e.code)
                  ? Effect.fail(new Rejected({ code: e.code, message: "Telegram lets a bot delete a message only within 48 hours of sending it. Delete it in Telegram.", ...(e.status !== undefined && { status: e.status }) }))
                  : Effect.fail(e),
            ),
          ),
        { discard: true },
      ),

    health: (credentials) => {
      const c = credentialsOf(credentials)

      return Effect.gen(function* () {
        const described = yield* bot.chat(c.chatId)

        if (!(yield* bot.mayPost(c.chatId, described.type))) return unhealthy(`PostJr's bot is no longer an administrator of ${described.title} who can post.`)

        return healthy(profileOf({ chatId: c.chatId, username: described.username, kind: described.type }, described.title))
      }).pipe(Effect.catch((e) => Effect.succeed(unhealthyBy(e))))
    },
  }
}
