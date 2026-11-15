import { ConnectFailed, TELEGRAM_CODE_MINUTES } from "@postjr/domain/api"
import { telegramBot, textKey } from "@postjr/providers/telegram"
import { Effect, Option, Result, Schema } from "effect"
import { requireRoom } from "./billing.ts"
import { applyChannelEvent, channelById, upsertChannel } from "./channels.ts"
import { connectFailed, wrongAccount } from "./connect.ts"
import { randomToken } from "./crypto.ts"
import { all, run } from "./db.ts"
import { env } from "./env.ts"
import { announceChannels } from "./events.ts"
import { pendingByCode, saveState, spendCode } from "./oauth.ts"

/**
 * Telegram connects a chat through the bot's webhook (docs/networks/telegram.md). PostJr shows a one-time code; the
 * owner adds the bot to the chat and sends `/connect <code>` there; Telegram delivers that message to the webhook,
 * which adds the chat. The same webhook keeps the channel posts PostJr may need to find a message whose answer was lost.
 */
const botOf = () =>
  env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET
    ? telegramBot({
        botToken: env.TELEGRAM_BOT_TOKEN,
        apiHost: env.FAKE_PROVIDER_URL ? `${env.FAKE_PROVIDER_URL}/telegram` : "https://api.telegram.org",
        ...(env.FAKE_PROVIDER_URL && { timeoutMs: env.FAKE_PROVIDER_TIMEOUT_MS ? Number(env.FAKE_PROVIDER_TIMEOUT_MS) : 3000 }),
      })
    : null

const webhookUrl = () => `${env.APP_URL}/v1/channels/telegram/webhook`

/** Telegram sends no update of its own for a changed webhook, so each connect (and the daily run) makes sure the address is PostJr's. */
export const ensureTelegramWebhook = Effect.gen(function* () {
  const bot = botOf()

  if (!bot) return

  if ((yield* bot.webhookUrl) !== webhookUrl()) yield* bot.setWebhook(webhookUrl(), env.TELEGRAM_WEBHOOK_SECRET!)
})

/** A new code for one chat, with the bot to add. `channelId` names the channel a reconnect is for. */
export const startTelegramConnect = (workspaceId: string, channelId?: string) =>
  Effect.gen(function* () {
    const bot = botOf()

    if (!bot) return yield* new ConnectFailed({ message: "This PostJr is not set up for Telegram." })

    if (!channelId) yield* requireRoom(workspaceId)
    yield* ensureTelegramWebhook.pipe(Effect.mapError(connectFailed))
    const me = yield* bot.me.pipe(Effect.mapError(connectFailed))
    const code = randomToken(9)
    const ttlMs = TELEGRAM_CODE_MINUTES * 60_000
    yield* saveState({ state: code, workspaceId, network: "telegram", channelId, verifier: "-", ttlMs })

    return {
      code,
      botUsername: me.username,
      channelLink: `https://t.me/${me.username}?startchannel&admin=post_messages+edit_messages+delete_messages`,
      groupLink: `https://t.me/${me.username}?startgroup=${code}&admin=delete_messages`,
      expiresAt: Date.now() + ttlMs,
    }
  })

const Chat = Schema.Struct({ id: Schema.Finite, type: Schema.String })

const Message = Schema.Struct({
  message_id: Schema.Finite,
  date: Schema.Finite,
  chat: Chat,
  text: Schema.optional(Schema.String),
  caption: Schema.optional(Schema.String),
  media_group_id: Schema.optional(Schema.String),
})

const MemberUpdate = Schema.Struct({ chat: Chat, new_chat_member: Schema.Struct({ status: Schema.String }) })

const Update = Schema.Struct({
  message: Schema.optional(Message),
  channel_post: Schema.optional(Message),
  my_chat_member: Schema.optional(MemberUpdate),
})

const decodeUpdate = Schema.decodeUnknownOption(Schema.fromJsonString(Update))

const reply = (status: number, body: string) => new Response(body, { status, headers: { "content-type": "text/plain" } })

/** The secret Telegram sends back, compared without leaking where it differs. */
const sameSecret = (given: string | null, expected: string) => {
  const a = new TextEncoder().encode(given ?? "")
  const b = new TextEncoder().encode(expected)
  let difference = a.length ^ b.length

  for (const [i, byte] of b.entries()) difference |= byte ^ (a[i] ?? 0)

  return difference === 0
}

/** `/connect <code>` in a channel or group; `/start <code>` is what the group link sends. The bot's own name may follow the command. */
const CONNECT = /^\/(?:connect|start)(?:@\w+)?\s+([\w-]{6,64})\s*$/

type Posted = typeof Message.Type

/** Adds the chat the code was made for, once the bot may post there. A code that is not PostJr's, or a chat that is refused, is left alone: nothing is said in the chat. */
const connectChat = (message: Posted, code: string) =>
  Effect.gen(function* () {
    const bot = botOf()
    const pending = yield* pendingByCode("telegram", code)

    if (!bot || !pending) return

    const connected = yield* bot.connectChat(String(message.chat.id)).pipe(Effect.result)

    if (Result.isFailure(connected)) return

    if ((yield* wrongAccount(pending.workspace_id, pending.channel_id, "telegram", connected.success.profile)) !== null) return

    // Two deliveries of one message find the code spent by the first.
    if (!(yield* spendCode("telegram", code))) return
    const added = yield* upsertChannel({ workspaceId: pending.workspace_id, network: "telegram", ...connected.success }).pipe(Effect.result)

    if (Result.isFailure(added)) return
    // The code is no use any more; taking it out of the chat is a courtesy that needs the right to delete.
    yield* bot.forget(String(message.chat.id), message.message_id).pipe(Effect.ignore)
    yield* announceChannels(pending.workspace_id)
  })

/** Keeps a message of a chat PostJr posts to, as a hash of its text, for reconcile. */
const keep = (message: Posted) =>
  Effect.gen(function* () {
    const chatId = String(message.chat.id)
    const known = yield* all<{ id: string }>("SELECT id FROM channel WHERE network = 'telegram' AND external_id = ?1 AND status != 'disconnected' LIMIT 1", chatId)

    if (known.length === 0) return
    const key = yield* textKey(message.text ?? message.caption ?? "")

    yield* run(
      "INSERT OR IGNORE INTO telegram_post (chat_id, message_id, group_id, text_key, posted_at) VALUES (?1, ?2, ?3, ?4, ?5)",
      chatId, message.message_id, message.media_group_id ?? null, key, message.date * 1000,
    )
  })

const REMOVED = "PostJr's bot was removed from this chat. Add it as an administrator who can post, then connect the chat again."

/** The bot left, or was removed from, a chat: its channels need reconnecting now, not at the next daily check. */
const removed = (chatId: string) =>
  Effect.gen(function* () {
    const rows = yield* all<{ id: string; workspace_id: string }>("SELECT id, workspace_id FROM channel WHERE network = 'telegram' AND external_id = ?1 AND status = 'active'", chatId)

    for (const { id, workspace_id } of rows) {
      const channel = yield* channelById(id)

      if (channel) yield* applyChannelEvent(channel, "auth_failed", REMOVED, channel.credential_version)
      yield* announceChannels(workspace_id)
    }
  })

const handleUpdate = (update: typeof Update.Type) =>
  Effect.gen(function* () {
    const posted = update.channel_post ?? update.message
    const member = update.my_chat_member

    if (member && (member.new_chat_member.status === "left" || member.new_chat_member.status === "kicked")) yield* removed(String(member.chat.id))

    if (!posted) return
    const code = CONNECT.exec(posted.text ?? "")?.[1]

    if (code) yield* connectChat(posted, code)
    else yield* keep(posted)
  })

/**
 * POST /v1/channels/telegram/webhook: Telegram's updates, proved by the secret_token set with setWebhook (docs/networks/telegram.md).
 * An update that cannot be read, or that PostJr has nothing to do with, is answered 200 so Telegram does not send it again.
 */
export const handleTelegramWebhook = (request: Request) =>
  Effect.gen(function* () {
    const secret = env.TELEGRAM_WEBHOOK_SECRET

    if (!secret || !env.TELEGRAM_BOT_TOKEN) return reply(404, "Telegram is off.")

    if (!sameSecret(request.headers.get("x-telegram-bot-api-secret-token"), secret)) return reply(401, "Bad secret.")
    const update = Option.getOrUndefined(decodeUpdate(yield* Effect.promise(() => request.text())))

    if (update) yield* handleUpdate(update).pipe(Effect.catchCause((cause) => Effect.sync(() => console.warn("telegram update failed", cause))))

    return reply(200, "Handled.")
  })
