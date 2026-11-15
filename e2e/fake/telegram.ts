/**
 * The fake network's copy of Telegram's Bot API, under /telegram/bot<token>/<method>, and of Telegram itself (the chats a
 * bot is in, and the webhook it delivers to). PostJr's real Telegram adapter and webhook talk to it in e2e runs.
 *
 * Bot API (token fake-telegram-token; any other token is 401):
 * - getMe, getWebhookInfo, setWebhook { url, secret_token }: the webhook PostJr sets is where updates are delivered, with the
 *   secret in X-Telegram-Bot-Api-Secret-Token.
 * - getChat and getChatMember answer for a chat the bot was added to; a chat it was removed from is "chat not found".
 * - sendMessage (1 to 4096 characters), sendPhoto and sendVideo (caption up to 1024), sendMediaGroup (2 to 10 photos, caption up
 *   to 1024 on the first): the checks the real API makes, then the chat's own handle's behavior decides the answer, as in
 *   e2e/fake-provider.ts (`publish`: ok, timeout-before, timeout-after (with `lateMs`), rate-limit (429 with
 *   parameters.retry_after), reject (400), unauthorized (403, bot kicked), error (503)).
 * - deleteMessage: a message of the bot or one an administrator may delete, within 48 hours of sending it.
 *
 * Test endpoints (the chat's handle is its public username, without the @):
 * - POST /__telegram/chat { handle, title?, type?: "channel" | "group", bot?: "administrator" | "admin-no-post" | "member" | "none" }
 * - POST /__telegram/say { handle, text, secret? } a person writes in the chat; when the bot is in it, Telegram delivers it to
 *   the webhook (`secret` replaces the real one, to try a wrong secret). Answers what the webhook answered.
 * - POST /__telegram/member { handle, bot } changes the bot's place in the chat and delivers my_chat_member.
 * - POST /__telegram/echo { handle } delivers the bot's own messages in the chat to the webhook, as channel posts.
 * - POST /__telegram/age { handle, hours } makes every message in the chat that much older (the 48-hour limit on deleting).
 * - GET /__telegram/webhook answers the url PostJr set.
 */
import { Predicate, Schema } from "effect"
import { createHash } from "node:crypto"
import type { ReceiptEntry } from "./meta.ts"

export interface TelegramBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  /** timeout-after: how long after the request the message is recorded (0: at once). */
  readonly lateMs: number
  readonly retryInMs: number
  readonly delayMs: number
}

interface Deps {
  readonly behaviorOf: (handle: string) => TelegramBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
}

const TOKEN = "fake-telegram-token"
const BOT = { id: 4242, is_bot: true, first_name: "PostJr", username: "postjr_bot" }
const TEXT_MAX = 4096
const CAPTION_MAX = 1024
const PHOTO_BYTES = 10_000_000
const FILE_BYTES = 50_000_000
const DELETE_WINDOW_MS = 48 * 60 * 60_000

type Place = "administrator" | "admin-no-post" | "member" | "none" | "left" | "kicked"

/** What getChatMember calls each place: an administrator without the right to post is still an administrator. */
const STATUS: Record<Place, string> = { administrator: "administrator", "admin-no-post": "administrator", member: "member", none: "left", left: "left", kicked: "kicked" }

interface Chat {
  readonly id: number
  readonly handle: string
  readonly title: string
  readonly type: "channel" | "group"
  bot: Place
}

interface Message {
  readonly id: number
  readonly chat: number
  /** The bot's, or a person's (a connect command). */
  readonly from: "bot" | "person"
  readonly text: string
  readonly groupId: string | null
  postedAt: number
}

/** What the bot sent in one request: a message, a photo, a video or an album. */
export interface TelegramFakePost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  readonly chatId: number
  readonly method: string
  /** The text, or the caption. */
  readonly text: string
  readonly messageIds: ReadonlyArray<number>
  readonly media: ReadonlyArray<{ readonly mime: string; readonly bytes: number; readonly sha256: string }>
  readonly images: ReadonlyArray<never>
  readonly createdAt: number
}

const SayBody = Schema.Struct({ handle: Schema.String, text: Schema.String, secret: Schema.optional(Schema.String) })
const ChatBody = Schema.Struct({ handle: Schema.String, title: Schema.optional(Schema.String), type: Schema.optional(Schema.Literals(["channel", "group"])), bot: Schema.optional(Schema.Literals(["administrator", "admin-no-post", "member", "none"])) })
const MemberBody = Schema.Struct({ handle: Schema.String, bot: Schema.Literals(["administrator", "admin-no-post", "member", "none", "left", "kicked"]) })
const AgeBody = Schema.Struct({ handle: Schema.String, hours: Schema.Finite })
const HandleBody = Schema.Struct({ handle: Schema.String })

const ChatRef = Schema.Struct({ chat_id: Schema.Union([Schema.String, Schema.Finite]) })
const SendText = Schema.Struct({ chat_id: Schema.Union([Schema.String, Schema.Finite]), text: Schema.optional(Schema.String), parse_mode: Schema.optional(Schema.String) })
const Deletion = Schema.Struct({ chat_id: Schema.Union([Schema.String, Schema.Finite]), message_id: Schema.Finite })
const Webhook = Schema.Struct({ url: Schema.String, secret_token: Schema.optional(Schema.String) })
const MediaItem = Schema.Struct({ type: Schema.String, media: Schema.String, caption: Schema.optional(Schema.String) })

const failure = (code: number, description: string, parameters?: { retry_after: number }) =>
  Response.json({ ok: false, error_code: code, description, ...(parameters && { parameters }) }, { status: code })

const success = <T>(result: T) => Response.json({ ok: true, result })

/** What a form field holds when it is text; a file or nothing reads as empty. */
const textOf = (value: FormDataEntryValue | null) => (Predicate.isString(value) ? value : "")


const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export const telegramFake = (deps: Deps) => {
  const chats = new Map<number, Chat>()
  let messages: Array<Message> = []
  let posts: Array<TelegramFakePost> = []
  let webhook: { url: string; secret: string } | null = null
  let nextChat = 0
  let nextMessage = 0
  let nextUpdate = 0
  let nextPost = 0

  const byHandle = (handle: string) => [...chats.values()].find((c) => c.handle === handle)

  const byId = (id: string | number) => chats.get(Number(id))

  const chatJson = (c: Chat) => ({ id: c.id, type: c.type, title: c.title, username: c.handle })

  const inChat = (c: Chat) => c.bot === "administrator" || c.bot === "admin-no-post" || c.bot === "member"

  const memberStatus = (c: Chat) => STATUS[c.bot]

  const canPost = (c: Chat) => c.bot === "administrator" || (c.type === "group" && c.bot === "member")

  const deliver = async (update: ReceiptEntry, secret?: string) => {
    if (!webhook) return { delivered: false, status: 0 }

    const response = await fetch(webhook.url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret ?? webhook.secret },
      body: JSON.stringify({ update_id: ++nextUpdate, ...update }),
    })

    return { delivered: true, status: response.status }
  }

  const asUpdate = (c: Chat, m: Message, caption: boolean) => {
    const content = caption ? { caption: m.text } : { text: m.text }
    const message = { message_id: m.id, date: Math.floor(m.postedAt / 1000), chat: chatJson(c), ...content, ...(m.groupId && { media_group_id: m.groupId }) }

    return c.type === "channel" ? { channel_post: message } : { message: { ...message, from: m.from === "bot" ? BOT : { id: 7, is_bot: false, first_name: "Owner" } } }
  }

  /** The chat this call is about, or the answer Telegram gives for one the bot cannot use. */
  const usable = (id: string | number) => {
    const chat = byId(id)

    if (!chat || chat.bot === "none" || chat.bot === "left") return { fail: failure(400, "Bad Request: chat not found") }

    if (chat.bot === "kicked" || deps.behaviorOf(chat.handle).publish === "unauthorized") return { fail: failure(403, `Forbidden: bot was kicked from the ${chat.type} chat`) }

    return { chat }
  }

  const record = (chat: Chat, method: string, status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: "POST", path: `/telegram/${method}`, handle: chat.handle, mode: deps.behaviorOf(chat.handle).publish, status, ...extra })

  /** The behavior's answer for a send or delete before it touches anything; `null` lets the call go on. */
  const refusal = async (req: Request, chat: Chat, method: string) => {
    const b = deps.behaviorOf(chat.handle)

    if (b.delayMs > 0) await sleep(b.delayMs)

    if (b.publish === "timeout-before") {
      record(chat, method, 0)

      return deps.hang(req)
    }

    if (b.publish === "rate-limit") {
      const seconds = Math.max(1, Math.ceil(b.retryInMs / 1000))
      record(chat, method, 429, { retryAfter: seconds })

      return failure(429, `Too Many Requests: retry after ${seconds}`, { retry_after: seconds })
    }

    if (b.publish === "error") {
      record(chat, method, 503)

      return failure(503, "Service Unavailable")
    }

    return null
  }

  const store = (chat: Chat, method: string, text: string, files: ReadonlyArray<{ mime: string; bytes: Uint8Array }>, groupId: string | null) => {
    const ids = Array.from({ length: Math.max(1, files.length) }, () => ++nextMessage)
    const createdAt = Date.now()

    const add = () => {
      ids.forEach((id, i) => messages.push({ id, chat: chat.id, from: "bot", text: i === 0 ? text : "", groupId, postedAt: createdAt }))
      const id = `tg_${++nextPost}`
      const link = `https://t.me/${chat.handle}/${ids[0]}`
      posts.push({ id, url: link, key: null, handle: chat.handle, chatId: chat.id, method, text, messageIds: ids, media: files.map((f) => ({ mime: f.mime, bytes: f.bytes.length, sha256: sha256(f.bytes) })), images: [], createdAt })
    }

    return { ids, add }
  }

  /** Records the message the way the behavior says (at once, late, or never) and answers. */
  const finish = async (req: Request, chat: Chat, method: string, text: string, files: ReadonlyArray<{ mime: string; bytes: Uint8Array }>, extra: ReceiptEntry = {}) => {
    const b = deps.behaviorOf(chat.handle)

    if (b.publish === "reject") {
      record(chat, method, 400)

      return failure(400, files.length > 0 ? "Bad Request: IMAGE_PROCESS_FAILED" : "Bad Request: can't parse message text")
    }

    const sent = store(chat, method, text, files, files.length > 1 ? `g${nextPost + 1}` : null)

    if (b.publish === "timeout-after") {
      if (b.lateMs > 0) setTimeout(sent.add, b.lateMs)
      else sent.add()
      record(chat, method, 0, { messageIds: sent.ids })

      return deps.hang(req)
    }

    sent.add()
    record(chat, method, 200, { messageIds: sent.ids, text, files: files.length, ...extra })
    const result = sent.ids.map((message_id) => ({ message_id, date: Math.floor(Date.now() / 1000), chat: chatJson(chat) }))

    return success(files.length > 1 ? result : result[0])
  }

  const checkCaption = (caption: string) => (caption.length > CAPTION_MAX ? failure(400, "Bad Request: message caption is too long") : null)

  const send = async (method: string, req: Request) => {
    const isJson = (req.headers.get("content-type") ?? "").includes("application/json")

    if (isJson) {
      const body = Schema.decodeUnknownSync(SendText)(await req.json())
      const found = usable(body.chat_id)

      if (found.fail) return found.fail
      const text = body.text ?? ""

      if (text === "") return failure(400, "Bad Request: message text is empty")

      if (text.length > TEXT_MAX) return failure(400, "Bad Request: message is too long")

      if (!canPost(found.chat)) return failure(403, `Forbidden: bot is not a member of the ${found.chat.type} chat`)

      // PostJr sends plain text: a parse_mode would make Telegram read * and < as markup.
      return (await refusal(req, found.chat, method)) ?? finish(req, found.chat, method, text, [], { parseMode: body.parse_mode ?? null })
    }

    const form = await req.formData()
    const found = usable(textOf(form.get("chat_id")))

    if (found.fail) return found.fail

    if (!canPost(found.chat)) return failure(403, `Forbidden: bot is not a member of the ${found.chat.type} chat`)
    const files: Array<{ mime: string; bytes: Uint8Array }> = []
    const read = async (value: FormDataEntryValue | null) => (value instanceof File ? { mime: value.type, bytes: new Uint8Array(await value.arrayBuffer()) } : null)

    if (method === "sendMediaGroup") {
      const items = Schema.decodeSync(Schema.fromJsonString(Schema.Array(MediaItem)))(textOf(form.get("media")) || "[]")

      if (items.length < 2 || items.length > 10) return failure(400, "Bad Request: wrong number of files in the media group")

      for (const item of items) {
        const file = await read(form.get(item.media.replace("attach://", "")))

        if (!file) return failure(400, "Bad Request: wrong file identifier/HTTP URL specified")
        files.push(file)
      }

      const long = checkCaption(items[0]?.caption ?? "")

      if (long) return long

      return (await refusal(req, found.chat, method)) ?? finish(req, found.chat, method, items[0]?.caption ?? "", files)
    }

    const field = method === "sendPhoto" ? "photo" : "video"
    const file = await read(form.get(field))

    if (!file) return failure(400, "Bad Request: wrong file identifier/HTTP URL specified")

    if (file.bytes.length > (method === "sendPhoto" ? PHOTO_BYTES : FILE_BYTES)) return failure(413, "Request Entity Too Large")
    const caption = textOf(form.get("caption"))
    const long = checkCaption(caption)

    if (long) return long
    files.push(file)

    return (await refusal(req, found.chat, method)) ?? finish(req, found.chat, method, caption, files)
  }

  const remove = async (req: Request) => {
    const body = Schema.decodeUnknownSync(Deletion)(await req.json())
    const found = usable(body.chat_id)

    if (found.fail) return found.fail
    const chat = found.chat
    const b = deps.behaviorOf(chat.handle)
    const held = await refusal(req, chat, "deleteMessage")

    if (held) return held
    const message = messages.find((m) => m.id === body.message_id && m.chat === chat.id)

    if (!message) return failure(400, "Bad Request: message to delete not found")

    if (b.publish === "reject" || Date.now() - message.postedAt > DELETE_WINDOW_MS) {
      record(chat, "deleteMessage", 400, { messageId: message.id })

      return failure(400, "Bad Request: message can't be deleted for everyone")
    }

    messages = messages.filter((m) => m !== message)
    posts = posts.flatMap((p) => (p.messageIds.includes(message.id) ? (p.messageIds.length > 1 ? [{ ...p, messageIds: p.messageIds.filter((id) => id !== message.id) }] : []) : [p]))
    record(chat, "deleteMessage", 200, { messageId: message.id })

    return success(true)
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const [, token, method = ""] = /^\/telegram\/bot([^/]+)\/(\w+)$/.exec(url.pathname) ?? []

    if (token !== TOKEN) return failure(401, "Unauthorized")

    switch (method) {
      case "getMe":
        return success(BOT)

      case "getWebhookInfo":
        return success({ url: webhook?.url ?? "", pending_update_count: 0 })

      case "setWebhook": {
        const body = Schema.decodeUnknownSync(Webhook)(await req.json())
        webhook = { url: body.url, secret: body.secret_token ?? "" }

        return success(true)
      }

      case "getChat": {
        const body = Schema.decodeUnknownSync(ChatRef)(await req.json())
        const found = usable(body.chat_id)

        return found.fail ?? success(chatJson(found.chat))
      }

      case "getChatMember": {
        const body = Schema.decodeUnknownSync(Schema.Struct({ chat_id: Schema.Union([Schema.String, Schema.Finite]), user_id: Schema.Finite }))(await req.json())
        const found = usable(body.chat_id)

        if (found.fail) return found.fail

        return success({ status: memberStatus(found.chat), user: BOT, can_post_messages: found.chat.bot === "administrator" })
      }

      case "sendMessage":
      case "sendPhoto":
      case "sendVideo":
      case "sendMediaGroup":
        return send(method, req)

      case "deleteMessage":
        return remove(req)

      default:
        return failure(404, `Not Found: ${method}`)
    }
  }

  const control = async (req: Request, url: URL): Promise<Response> => {
    const route = `${req.method} ${url.pathname.slice("/__telegram".length)}`

    if (route === "GET /webhook") return Response.json({ url: webhook?.url ?? "" })

    if (route === "POST /chat") {
      const body = Schema.decodeUnknownSync(ChatBody)(await req.json())
      const type = body.type ?? "channel"
      const id = type === "channel" ? -1_000_000_000_000 - ++nextChat : -++nextChat
      chats.set(id, { id, handle: body.handle, title: body.title ?? `Fake ${body.handle}`, type, bot: body.bot ?? "administrator" })

      return Response.json({ chatId: id })
    }

    if (route === "POST /say") {
      const body = Schema.decodeUnknownSync(SayBody)(await req.json())
      const chat = byHandle(body.handle)

      if (!chat) return Response.json({ error: "no such chat" }, { status: 404 })
      const message: Message = { id: ++nextMessage, chat: chat.id, from: "person", text: body.text, groupId: null, postedAt: Date.now() }
      messages.push(message)

      return Response.json(inChat(chat) ? await deliver(asUpdate(chat, message, false), body.secret) : { delivered: false, status: 0 })
    }

    if (route === "POST /member") {
      const body = Schema.decodeUnknownSync(MemberBody)(await req.json())
      const chat = byHandle(body.handle)

      if (!chat) return Response.json({ error: "no such chat" }, { status: 404 })
      chat.bot = body.bot

      return Response.json(await deliver({ my_chat_member: { chat: chatJson(chat), new_chat_member: { status: memberStatus(chat) } } }))
    }

    if (route === "POST /echo") {
      const chat = byHandle(Schema.decodeUnknownSync(HandleBody)(await req.json()).handle)

      if (!chat) return Response.json({ error: "no such chat" }, { status: 404 })
      const statuses: Array<number> = []

      for (const message of messages.filter((m) => m.chat === chat.id && m.from === "bot")) {
        const captioned = posts.some((p) => p.method !== "sendMessage" && p.messageIds.includes(message.id))
        statuses.push((await deliver(asUpdate(chat, message, captioned))).status)
      }

      return Response.json({ statuses })
    }

    if (route === "POST /age") {
      const body = Schema.decodeUnknownSync(AgeBody)(await req.json())
      const chat = byHandle(body.handle)

      if (!chat) return Response.json({ error: "no such chat" }, { status: 404 })

      for (const m of messages) if (m.chat === chat.id) m.postedAt -= body.hours * 60 * 60_000

      return Response.json({ ok: true })
    }

    return Response.json({ error: `Unknown Telegram control route ${route}` }, { status: 404 })
  }

  return {
    handle,
    control,
    posts: () => posts,
    reset: () => {
      chats.clear()
      messages = []
      posts = []
      webhook = null
    },
  }
}
