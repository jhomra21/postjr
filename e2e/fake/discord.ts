/**
 * The fake network's copy of Discord's "add a bot" authorization and the bot API calls PostJr's Discord adapter makes, under
 * /discord (OAuth pages) and /discord/api/v10 (the API). PostJr's real adapter talks to it in e2e runs. The handle is the
 * server: signing in as `acme` adds the bot to the server "Server acme" (guild `g-acme`).
 *
 * - The authorize page needs client_id, scope exactly `bot identify`, permissions 117760 (View Channel, Send Messages,
 *   Embed Links, Attach Files, Read Message History), response_type=code and a redirect_uri, then sends the browser back with
 *   `code`, `state`, `guild_id` and `permissions`, as Discord's advanced bot authorization does. Codes work once, 30 seconds.
 * - POST /oauth2/token takes the client id and secret and the exact redirect_uri and answers the `guild` the bot was added to.
 * - Everything else needs `Authorization: Bot <token>`. A server's channels are `general` and `media` (text), `announcements`
 *   (announcement), `lounge` (voice) and `threads` (forum); the last two are never offered. `POST /__discord/kick?handle=`
 *   removes the bot from the server: its channels then answer 403 50001 Missing Access, as Discord does.
 * - POST /channels/:id/messages takes JSON or multipart/form-data (`payload_json` and `files[n]`) and checks what Discord
 *   does: content up to 2000 characters, at most 10 files of 20 MiB and 25 MiB together, a message that is not empty, and a
 *   `message_reference` that names a message of the channel. With `enforce_nonce` a second message with the same nonce from
 *   the bot is not created: the first one is answered. The `publish` modes apply: rate-limit answers 429 with `retry_after`
 *   (seconds, a decimal) and Retry-After, reject answers 400 50035 as an invalid form, unauthorized 401, error 503,
 *   timeout-before hangs with nothing created, timeout-after creates the message and hangs (`lateMs`: creates it that long
 *   after the request instead).
 * - GET /channels/:id/messages?limit= lists the channel's messages newest first (`readback` "down": 503). GET /channels/:id
 *   answers the channel. DELETE /channels/:id/messages/:id answers 204, or 404 10008 Unknown Message.
 */
import { createHash } from "node:crypto"
import { Schema } from "effect"
import { consent, type ReceiptEntry } from "./meta.ts"

export interface DiscordBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  /** timeout-after: how long after the request the message is created (0: at once). */
  readonly lateMs: number
  readonly readback: "ok" | "down"
  /** rate-limit: how long Discord asks to wait. */
  readonly retryInMs: number
}

interface Deps {
  readonly behaviorOf: (handle: string) => DiscordBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
}

const CLIENT_ID = "fake-discord-client"
const CLIENT_SECRET = "fake-discord-secret"
const BOT_TOKEN = "fake-discord-bot-token"
const PERMISSIONS = "117760"
const CODE_TTL_MS = 30_000
const CONTENT_MAX = 2000
const FILES_MAX = 10
const FILE_BYTES = 20 * 1024 * 1024
const REQUEST_BYTES = 25 * 1024 * 1024

const CHANNELS = [
  { name: "general", type: 0 },
  { name: "announcements", type: 5 },
  { name: "media", type: 0 },
  { name: "lounge", type: 2 },
  { name: "threads", type: 15 },
] as const

interface Attachment {
  readonly filename: string
  readonly description: string
  readonly contentType: string
  readonly bytes: number
  readonly sha256: string
}

/** A message as GET /__posts lists it. */
export interface DiscordFakePost {
  readonly id: string
  readonly url: string
  readonly key: null
  /** The server. */
  readonly handle: string
  readonly channelId: string
  readonly channelName: string
  readonly text: string
  readonly nonce: string | null
  readonly replyTo: string | null
  readonly attachments: ReadonlyArray<Attachment>
  readonly images: ReadonlyArray<never>
  readonly createdAt: number
}

interface FieldErrors {
  readonly [field: string]: { readonly _errors: ReadonlyArray<{ readonly code: string; readonly message: string }> }
}

const apiError = (status: number, code: number, message: string, errors?: FieldErrors) => Response.json({ message, code, errors }, { status })

/** The message fields the fake reads from what the adapter sends. */
const Payload = Schema.Struct({
  content: Schema.optional(Schema.String),
  nonce: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
  enforce_nonce: Schema.optional(Schema.Boolean),
  allowed_mentions: Schema.optional(Schema.Unknown),
  message_reference: Schema.optional(Schema.Struct({ message_id: Schema.optional(Schema.String) })),
  attachments: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.Finite, description: Schema.optional(Schema.String) }))),
})

const invalidForm = (field: string, code: string, message: string) => apiError(400, 50035, "Invalid Form Body", { [field]: { _errors: [{ code, message }] } })

const decodePayload = Schema.decodeUnknownSync(Payload)

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

const guildOf = (handle: string) => `g-${handle}`
const channelIdOf = (handle: string, name: string) => `c-${handle}-${name}`

export const discordFake = (deps: Deps) => {
  let messages: Array<DiscordFakePost> = []

  const pages = consent({
    label: "Discord",
    decide: `http://127.0.0.1:${deps.port}/discord/oauth2/decide`,
    fragment: "",
    granted: (handle) => ({ guild_id: guildOf(handle), permissions: PERMISSIONS }),
  })

  const kicked = new Set<string>()
  let ids = 0

  /** The server and channel an id names, or null. */
  const channelOf = (id: string) => {
    const match = /^c-(.+)-(general|announcements|media|lounge|threads)$/.exec(id)

    return match ? { handle: match[1]!, name: match[2]!, type: CHANNELS.find((c) => c.name === match[2])!.type } : null
  }

  const token = async (req: Request, url: URL) => {
    const params = new URLSearchParams(await req.text())
    const record = (handle: string | null, status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: url.pathname, handle, status, ...extra })

    if (params.get("client_id") !== CLIENT_ID || params.get("client_secret") !== CLIENT_SECRET) return apiError(401, 0, "401: Unauthorized")
    const issued = pages.take(params.get("code"))

    if (params.get("grant_type") !== "authorization_code" || !issued || issued.issuedAt + CODE_TTL_MS < Date.now()) {
      record(issued?.handle ?? null, 400, { error: "invalid_grant" })

      return Response.json({ error: "invalid_grant", error_description: "Invalid \"code\" in request." }, { status: 400 })
    }

    if (params.get("redirect_uri") !== issued.request.get("redirect_uri")) {
      record(issued.handle, 400, { error: "invalid_request" })

      return Response.json({ error: "invalid_request", error_description: "Invalid \"redirect_uri\" in request." }, { status: 400 })
    }

    record(issued.handle, 200, { guild: guildOf(issued.handle) })
    kicked.delete(issued.handle)

    return Response.json({
      access_token: `dat-${issued.handle}`,
      token_type: "Bearer",
      expires_in: 604800,
      refresh_token: `drt-${issued.handle}`,
      scope: "identify bot",
      guild: { id: guildOf(issued.handle), name: `Server ${issued.handle}`, icon: null },
    })
  }

  /** What the bot may see: its token must be the bot's and its server must not have removed it. */
  const botAccess = (req: Request, handle: string | null, path: string) => {
    if (req.headers.get("authorization") !== `Bot ${BOT_TOKEN}`) {
      deps.receipt({ method: req.method, path, handle, status: 401 })

      return apiError(401, 0, "401: Unauthorized")
    }

    if (handle && kicked.has(handle)) {
      deps.receipt({ method: req.method, path, handle, status: 403, code: 50001 })

      return apiError(403, 50001, "Missing Access")
    }

    return null
  }

  const messageOf = (m: DiscordFakePost) => ({
    id: m.id,
    channel_id: m.channelId,
    content: m.text,
    timestamp: new Date(m.createdAt).toISOString(),
    nonce: m.nonce,
    author: { id: CLIENT_ID, bot: true, username: "PostJr" },
    message_reference: m.replyTo ? { message_id: m.replyTo, channel_id: m.channelId } : undefined,
  })

  const parseBody = async (req: Request) => {
    const type = req.headers.get("content-type") ?? ""

    if (type.startsWith("multipart/form-data")) {
      const form = await req.formData()
      const files: Array<{ field: string; file: File }> = []

      for (const [field, value] of form.entries()) if (!Schema.is(Schema.String)(value)) files.push({ field, file: value })

      const raw = form.get("payload_json")

      return { json: decodePayload(JSON.parse(Schema.is(Schema.String)(raw) ? raw : "{}")), files }
    }

    return { json: decodePayload(await req.json()), files: [] }
  }

  const create = async (req: Request, channelId: string) => {
    const channel = channelOf(channelId)!
    const handle = channel.handle
    const b = deps.behaviorOf(handle)
    const length = Number(req.headers.get("content-length") ?? 0)
    const path = "/discord/api/v10/channels/messages"
    const record = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path, handle, channelId, mode: b.publish, status, ...extra })

    if (b.publish === "timeout-before") {
      record(0)

      return deps.hang(req)
    }

    if (b.publish === "unauthorized") return (record(401), apiError(401, 0, "401: Unauthorized"))

    if (b.publish === "error") return (record(503), new Response("Service Unavailable", { status: 503 }))

    if (b.publish === "rate-limit") {
      const seconds = b.retryInMs / 1000
      record(429, { retryAfter: seconds })

      return Response.json(
        { message: "You are being rate limited.", retry_after: seconds, global: false },
        { status: 429, headers: { "retry-after": String(Math.ceil(seconds)), "x-ratelimit-scope": "user", "x-ratelimit-remaining": "0" } },
      )
    }

    if (length > REQUEST_BYTES) return (record(413), apiError(413, 40005, "Request entity too large"))
    const body = await parseBody(req)
    const content = body.json.content ?? ""
    const nonce = body.json.nonce === undefined ? null : `${body.json.nonce}`
    const reference = body.json.message_reference
    const detail = { contentLength: content.length, files: body.files.length, nonce, allowedMentions: JSON.stringify(body.json.allowed_mentions ?? null), replyTo: reference?.message_id ?? null }

    if (b.publish === "reject") return (record(400, detail), invalidForm("content", "BASE_TYPE_MAX_LENGTH", "Must be 2000 or fewer in length."))

    if (content.length > CONTENT_MAX) return (record(400, detail), invalidForm("content", "BASE_TYPE_MAX_LENGTH", `Must be ${CONTENT_MAX} or fewer in length.`))

    if (body.files.length > FILES_MAX) return (record(400, detail), invalidForm("files", "MAX_FILES", "Maximum number of attachments exceeded"))

    if (body.files.some(({ file }) => file.size > FILE_BYTES)) return (record(413, detail), apiError(413, 40005, "Request entity too large"))

    if (!content && body.files.length === 0) return (record(400, detail), apiError(400, 50006, "Cannot send an empty message"))

    if (reference?.message_id && !messages.some((m) => m.id === reference.message_id && m.channelId === channelId)) {
      return (record(400, detail), invalidForm("message_reference", "MESSAGE_REFERENCE_UNKNOWN_MESSAGE", "Unknown message"))
    }

    // enforce_nonce: the same nonce from the same bot in the channel answers the first message and creates nothing.
    const same = body.json.enforce_nonce === true && nonce !== null ? messages.find((m) => m.channelId === channelId && m.nonce === nonce) : undefined

    if (same) return (record(200, { ...detail, deduplicated: true }), Response.json(messageOf(same)))

    const attachments = body.json.attachments ?? []

    const files = await Promise.all(
      body.files.map(async ({ field, file }) => {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const id = Number(/\[(\d+)\]/.exec(field)?.[1] ?? -1)

        return { filename: file.name, description: attachments.find((a) => a.id === id)?.description ?? "", contentType: file.type, bytes: bytes.length, sha256: sha256(bytes) } satisfies Attachment
      }),
    )

    const make = (): DiscordFakePost => {
      const id = String(1_000_000_000_000_000n + BigInt(++ids))

      const message: DiscordFakePost = {
        id, url: `https://discord.com/channels/${guildOf(handle)}/${channelId}/${id}`, key: null, handle, channelId, channelName: channel.name, text: content, nonce,
        replyTo: reference?.message_id ?? null, attachments: files, images: [], createdAt: Date.now(),
      }

      messages.push(message)

      return message
    }

    if (b.publish === "timeout-after") {
      if (b.lateMs > 0) setTimeout(make, b.lateMs)
      else make()
      record(0, detail)

      return deps.hang(req)
    }

    const message = make()
    record(200, { ...detail, messageId: message.id })

    return Response.json(messageOf(message), { headers: { "x-ratelimit-limit": "5", "x-ratelimit-remaining": "4", "x-ratelimit-reset-after": "1" } })
  }

  const list = (url: URL, channelId: string) => {
    const handle = channelOf(channelId)!.handle
    const b = deps.behaviorOf(handle)
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50)))
    const found = messages.filter((m) => m.channelId === channelId).toReversed()
    deps.receipt({ method: "GET", path: "/discord/api/v10/channels/messages", handle, channelId, status: b.readback === "down" ? 503 : 200, items: found.length, limit })

    if (b.readback === "down") return new Response("Service Unavailable", { status: 503 })

    return Response.json(found.slice(0, limit).map(messageOf))
  }

  const remove = (req: Request, channelId: string, messageId: string) => {
    const handle = channelOf(channelId)!.handle
    const index = messages.findIndex((m) => m.id === messageId && m.channelId === channelId)
    const record = (status: number) => deps.receipt({ method: req.method, path: "/discord/api/v10/channels/messages/delete", handle, channelId, messageId, status })

    if (index === -1) return (record(404), apiError(404, 10008, "Unknown Message"))

    messages.splice(index, 1)
    record(204)

    return new Response(null, { status: 204 })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const route = `${req.method} ${url.pathname.slice("/discord".length)}`

    if (route === "GET /oauth2/authorize") {
      const q = url.searchParams

      if (q.get("client_id") !== CLIENT_ID || q.get("response_type") !== "code" || q.get("scope") !== "bot identify" || q.get("permissions") !== PERMISSIONS || !q.get("redirect_uri")) {
        return new Response("invalid_request (client_id, response_type=code, scope=bot identify, permissions and redirect_uri are required)", { status: 400 })
      }

      return pages.authorize(url)
    }

    if (route === "GET /oauth2/decide") return pages.decide(url)

    if (route === "POST /api/v10/oauth2/token") return token(req, url)

    const api = url.pathname.slice("/discord/api/v10".length)
    const guild = /^\/guilds\/g-(.+)\/channels$/.exec(api)
    const channel = /^\/channels\/(c-[^/]+)(\/messages(?:\/([^/]+))?)?$/.exec(api)

    if (guild) {
      const refused = botAccess(req, guild[1]!, `/discord/api/v10/guilds/channels`)

      if (refused) return refused
      deps.receipt({ method: req.method, path: "/discord/api/v10/guilds/channels", handle: guild[1]!, status: 200 })

      return Response.json(CHANNELS.map((c, position) => ({ id: channelIdOf(guild[1]!, c.name), type: c.type, name: c.name, position, guild_id: guildOf(guild[1]!) })))
    }

    const known = channel && channelOf(channel[1]!)

    if (channel && known) {
      const refused = botAccess(req, known.handle, `/discord/api/v10/channels`)

      if (refused) return refused

      if (!channel[2] && req.method === "GET") {
        deps.receipt({ method: req.method, path: "/discord/api/v10/channels", handle: known.handle, channelId: channel[1]!, status: 200 })

        return Response.json({ id: channel[1], type: known.type, name: known.name, guild_id: guildOf(known.handle) })
      }

      if (channel[2] === "/messages" && req.method === "POST") return create(req, channel[1]!)

      if (channel[2] === "/messages" && req.method === "GET") return list(url, channel[1]!)

      if (channel[3] && req.method === "DELETE") return remove(req, channel[1]!, channel[3])
    }

    if (channel) return apiError(404, 10003, "Unknown Channel")

    return apiError(404, 0, `404: Not Found (${route})`)
  }

  return {
    handle,
    posts: () => messages,
    /** Removes the bot from the handle's server. */
    kick: (handle: string) => kicked.add(handle),
    reset: () => {
      messages = []
      pages.clear()
      kicked.clear()
    },
  }
}
