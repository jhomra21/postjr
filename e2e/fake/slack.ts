/**
 * The fake network's copy of Slack's OAuth v2 install flow and the Web API methods PostJr's Slack adapter calls, under
 * /slack (the consent page) and /slack/api (the methods). PostJr's real adapter talks to it in e2e runs.
 *
 * - A workspace is a consent handle: its team is `T-<handle>` and it holds three channels named `<handle>-general`,
 *   `<handle>-launch` (public) and `<handle>-ops` (private). Behaviors (POST /__mode) are set per CHANNEL NAME, except
 *   `scopes`, which is the workspace handle's: the scopes a consent grants (null grants what PostJr asked for).
 * - GET /slack/oauth/v2/authorize needs client_id, a redirect_uri, a state and the `chat:write` scope in a comma list.
 *   oauth.v2.access needs the client id and secret as Basic auth and the exact redirect_uri; a code works once.
 * - Every method answers HTTP 200 {ok: false, error} on a refusal, as Slack does; only a rate limit is a 429 with Retry-After
 *   in whole seconds. A revoked workspace (POST /__slack/revoke?handle=) answers token_revoked to every method.
 * - chat.postMessage checks what Slack checks of PostJr's messages: a known channel, section text of at most 3,000
 *   characters, image blocks that name a file that was uploaded and completed, a thread_ts that exists, and keeps the first
 *   block's block_id. `publish` modes: rate-limit answers 429, reject answers invalid_blocks, unauthorized answers
 *   invalid_auth, error answers 503, timeout-before hangs with nothing posted, timeout-after posts and hangs (a lost answer),
 *   and with `lateMs` the message is posted that long after the request.
 * - conversations.history and conversations.replies answer at most 15 messages, newest first, as for an app outside the
 *   Marketplace, and need the history scopes the install granted; `readback` "down" answers 503.
 * - files.getUploadURLExternal, a POST of the bytes, and files.completeUploadExternal (once per file) make a private file.
 * - chat.delete removes the app's message; a message that is not there is message_not_found.
 */
import { createHash } from "node:crypto"
import { consent, type ReceiptEntry } from "./meta.ts"

export interface SlackBehavior {
  readonly publish: "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"
  /** timeout-after: how long after the request the message is posted (0: at once). */
  readonly lateMs: number
  readonly readback: "ok" | "down"
  readonly retryInMs: number
  readonly scopes: string | null
}

interface Deps {
  readonly behaviorOf: (name: string) => SlackBehavior
  readonly receipt: (entry: ReceiptEntry) => void
  readonly hang: (req: Request) => Promise<Response>
  readonly port: number
}

const CLIENT_ID = "fake-slack-client"
const CLIENT_SECRET = "fake-slack-secret"
const CODE_TTL_MS = 30_000
const SECTION_CHARS = 3000
const HISTORY_CAP = 15
const ALL_SCOPES = ["chat:write", "chat:write.public", "files:write", "channels:read", "groups:read", "channels:history", "groups:history"]

/** A message as GET /__posts lists it; `handle` is the channel's name, the key every Slack test reads by. */
export interface SlackFakePost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  /** The section's text with Slack's &amp; &lt; &gt; read back. */
  readonly text: string
  readonly images: ReadonlyArray<{ alt: string; mime: string; width: number; height: number; bytes: number; sha256: string }>
  readonly channelId: string
  readonly workspace: string
  readonly threadTs: string | null
  readonly blockId: string | null
  readonly createdAt: number
}

interface Channel {
  readonly id: string
  readonly name: string
  readonly isPrivate: boolean
  readonly workspace: string
}

interface FileUpload {
  readonly id: string
  readonly workspace: string
  readonly name: string
  readonly alt: string
  readonly length: number
  bytes: Uint8Array | null
  completed: boolean
}

interface Block {
  readonly type: string
  readonly block_id?: string
  readonly text?: { readonly text?: string }
  readonly slack_file?: { readonly id?: string }
  readonly alt_text?: string
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const slackError = (error: string) => Response.json({ ok: false, error })
const unescaped = (text: string) => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")

export const slackFake = (deps: Deps) => {
  let posts: Array<SlackFakePost> = []
  const files = new Map<string, FileUpload>()
  const pages = consent({ label: "Slack", decide: `http://127.0.0.1:${deps.port}/slack/oauth/v2/decide`, fragment: "" })
  const tokens = new Map<string, { workspace: string; scope: string }>()
  const revoked = new Set<string>()
  const base = `http://127.0.0.1:${deps.port}/slack`
  let counter = 0
  let sequence = 0

  const channelsOf = (workspace: string): ReadonlyArray<Channel> =>
    [["general", false], ["launch", false], ["ops", true]].map(([suffix, isPrivate]) => ({ id: `C-${workspace}-${suffix}`, name: `${workspace}-${suffix}`, isPrivate: isPrivate === true, workspace }))

  /** The channel in the token's workspace; another workspace's channel is not found. */
  const channelById = (caller: { workspace: string }, id: string | null) => channelsOf(caller.workspace).find((c) => c.id === id)

  const newTs = () => `${Math.floor(Date.now() / 1000)}.${String(++sequence).padStart(6, "0")}`

  const access = async (req: Request, url: URL) => {
    const params = new URLSearchParams(await req.text())
    const basic = req.headers.get("authorization") ?? ""
    const record = (handle: string | null, status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: url.pathname, handle, status, ...extra })

    if (basic !== `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`) {
      record(null, 200, { error: "invalid_client_id" })

      return slackError("invalid_client_id")
    }

    const issued = pages.take(params.get("code"))

    if (!issued || issued.issuedAt + CODE_TTL_MS < Date.now()) {
      record(issued?.handle ?? null, 200, { error: "invalid_code" })

      return slackError("invalid_code")
    }

    if (params.get("redirect_uri") !== issued.request.get("redirect_uri")) {
      record(issued.handle, 200, { error: "bad_redirect_uri" })

      return slackError("bad_redirect_uri")
    }

    const scope = deps.behaviorOf(issued.handle).scopes ?? ALL_SCOPES.filter((s) => (issued.request.get("scope") ?? "").split(",").includes(s)).join(",")
    const token = `xoxb-${issued.handle}-${++counter}`
    tokens.set(token, { workspace: issued.handle, scope })
    revoked.delete(issued.handle)
    record(issued.handle, 200)

    return Response.json({
      ok: true, access_token: token, token_type: "bot", scope, bot_user_id: `U-${issued.handle}`, app_id: "A-fake",
      team: { id: `T-${issued.handle}`, name: `Fake ${issued.handle}` }, enterprise: null, authed_user: { id: `UA-${issued.handle}` },
    })
  }

  /** The workspace and scopes a bearer token belongs to, or Slack's refusal. */
  const who = (req: Request): { workspace: string; scope: string } | Response => {
    const saved = tokens.get(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")

    if (!saved) return slackError("invalid_auth")

    if (revoked.has(saved.workspace)) return slackError("token_revoked")

    return saved
  }

  const checkBlocks = (blocks: ReadonlyArray<Block>, caller: { workspace: string }) => {
    for (const block of blocks) {
      if (block.type === "section") {
        if ((block.text?.text ?? "").length === 0 || block.text!.text!.length > SECTION_CHARS) return "invalid_blocks"
      } else if (block.type === "image") {
        const file = files.get(block.slack_file?.id ?? "")

        if (!file || !file.completed || file.workspace !== caller.workspace || !block.alt_text) return "invalid_blocks"
      } else return "invalid_blocks"
    }

    return null
  }

  const post = (channel: Channel, blocks: ReadonlyArray<Block>, caller: { workspace: string }, threadTs: string | null) => {
    const ts = newTs()
    const section = blocks.find((b) => b.type === "section")

    const images = blocks
      .filter((b) => b.type === "image")
      .flatMap((b) => {
        const f = files.get(b.slack_file?.id ?? "")

        return f?.bytes ? [{ alt: b.alt_text ?? "", mime: mimeOf(f.name), width: 0, height: 0, bytes: f.bytes.length, sha256: sha256(f.bytes) }] : []
      })

    const message: SlackFakePost = {
      id: ts, url: `${base}/archives/${channel.id}/p${ts.replace(".", "")}`, key: null, handle: channel.name, text: unescaped(section?.text?.text ?? ""), images,
      channelId: channel.id, workspace: caller.workspace, threadTs, blockId: blocks[0]?.block_id ?? null, createdAt: Date.now(),
    }

    posts.push(message)

    return message
  }

  const mimeOf = (name: string) => (name.endsWith(".png") ? "image/png" : name.endsWith(".gif") ? "image/gif" : "image/jpeg")

  const wire = (m: SlackFakePost) => ({ type: "message", user: `U-${m.workspace}`, ts: m.id, text: m.text, ...(m.threadTs && { thread_ts: m.threadTs }), blocks: [{ type: "section", block_id: m.blockId ?? undefined }] })

  const postMessage = async (req: Request, caller: { workspace: string; scope: string }) => {
    const body: { channel?: string; text?: string; blocks?: ReadonlyArray<Block>; thread_ts?: string } = await req.json()
    const channel = channelById(caller, body.channel ?? null)

    if (!channel) return slackError("channel_not_found")
    const b = deps.behaviorOf(channel.name)
    const blocks = body.blocks ?? []
    const record = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: "/slack/api/chat.postMessage", handle: channel.name, mode: b.publish, status, text: body.text, blockId: blocks[0]?.block_id, threadTs: body.thread_ts, ...extra })

    switch (b.publish) {
      case "rate-limit":
        record(429)

        return new Response(JSON.stringify({ ok: false, error: "ratelimited" }), { status: 429, headers: { "retry-after": String(Math.ceil(b.retryInMs / 1000)), "content-type": "application/json" } })
      case "reject":
        record(200, { error: "invalid_blocks" })

        return slackError("invalid_blocks")
      case "unauthorized":
        record(200, { error: "invalid_auth" })

        return slackError("invalid_auth")
      case "error":
        record(503)

        return new Response("Service Unavailable", { status: 503 })
      case "timeout-before":
        record(0)

        return deps.hang(req)
    }

    const invalid = checkBlocks(blocks, caller)

    if (invalid || (blocks.length === 0 && !body.text)) {
      record(200, { error: invalid ?? "no_text" })

      return slackError(invalid ?? "no_text")
    }

    if (body.thread_ts && !posts.some((p) => p.id === body.thread_ts && p.channelId === channel.id)) {
      record(200, { error: "thread_not_found" })

      return slackError("thread_not_found")
    }

    if (b.publish === "timeout-after" && b.lateMs > 0) {
      // A late commit has to happen after this request is abandoned, so it needs a timer; it fires once and holds nothing.
      setTimeout(() => {
        const late = post(channel, blocks, caller, body.thread_ts ?? null)
        record(200, { ts: late.id })
      }, b.lateMs)

      return deps.hang(req)
    }

    const message = post(channel, blocks, caller, body.thread_ts ?? null)
    record(200, { ts: message.id })

    if (b.publish === "timeout-after") return deps.hang(req)

    return Response.json({ ok: true, channel: channel.id, ts: message.id, message: wire(message) })
  }

  const history = (req: Request, url: URL, caller: { workspace: string; scope: string }, replies: boolean) => {
    const channel = channelById(caller, url.searchParams.get("channel"))
    const method = replies ? "conversations.replies" : "conversations.history"
    const needed = channel?.isPrivate ? "groups:history" : "channels:history"
    const b = deps.behaviorOf(channel?.name ?? "")
    const record = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: `/slack/api/${method}`, handle: channel?.name ?? null, status, ...extra })

    if (!channel) return slackError("channel_not_found")

    if (!caller.scope.split(",").includes(needed)) {
      record(200, { error: "missing_scope" })

      return slackError("missing_scope")
    }

    if (b.readback === "down") {
      record(503)

      return new Response("Service Unavailable", { status: 503 })
    }

    const oldest = Number(url.searchParams.get("oldest") ?? 0)
    const limit = Math.min(Number(url.searchParams.get("limit") ?? HISTORY_CAP), HISTORY_CAP)
    const here = posts.filter((p) => p.channelId === channel.id)
    const root = url.searchParams.get("ts")

    const wanted = replies ? here.filter((p) => p.id === root || p.threadTs === root) : here.filter((p) => p.threadTs === null)
    const listed = wanted.filter((p) => Number(p.id) >= oldest).toReversed().slice(0, limit)
    record(200, { count: listed.length })

    return Response.json({ ok: true, messages: listed.map(wire), has_more: false })
  }

  const remove = async (req: Request, caller: { workspace: string }) => {
    const { channel: id, ts }: { channel?: string; ts?: string } = await req.json()
    const channel = channelById(caller, id ?? null)

    if (!channel) return slackError("channel_not_found")
    const b = deps.behaviorOf(channel.name)
    const index = posts.findIndex((p) => p.id === ts && p.channelId === channel.id)
    const record = (status: number, error?: string) => deps.receipt({ method: req.method, path: "/slack/api/chat.delete", handle: channel.name, ts, status, error })

    if (b.publish === "reject") {
      record(200, "cant_delete_message")

      return slackError("cant_delete_message")
    }

    if (index === -1) {
      record(200, "message_not_found")

      return slackError("message_not_found")
    }

    posts.splice(index, 1)
    record(200)

    return Response.json({ ok: true, channel: channel.id, ts })
  }

  const ticket = async (req: Request, caller: { workspace: string }) => {
    const params = new URLSearchParams(await req.text())
    const filename = params.get("filename")
    const length = Number(params.get("length"))
    const alt = params.get("alt_txt") ?? ""

    if (!filename || !Number.isFinite(length) || length <= 0) return slackError("invalid_arguments")
    const id = `F${String(++counter).padStart(6, "0")}`
    files.set(id, { id, workspace: caller.workspace, name: filename, alt, length, bytes: null, completed: false })
    deps.receipt({ method: req.method, path: "/slack/api/files.getUploadURLExternal", handle: caller.workspace, status: 200, fileId: id, length })

    return Response.json({ ok: true, upload_url: `${base}/upload/${id}`, file_id: id })
  }

  const complete = async (req: Request, caller: { workspace: string }) => {
    const body: { files?: ReadonlyArray<{ id: string; title?: string }> } = await req.json()
    const found = (body.files ?? []).map((f) => files.get(f.id))
    const record = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: "/slack/api/files.completeUploadExternal", handle: caller.workspace, status, ...extra })

    // The files must be uploaded and not completed before: Slack takes this call once per file.
    if (found.length === 0 || found.some((f) => !f || f.workspace !== caller.workspace || f.bytes === null || f.completed)) {
      record(200, { error: "invalid_arguments" })

      return slackError("invalid_arguments")
    }

    for (const f of found) if (f) f.completed = true
    record(200, { files: found.length })

    return Response.json({ ok: true, files: found.map((f) => ({ id: f!.id, title: f!.name })) })
  }

  const upload = async (req: Request, url: URL) => {
    const file = files.get(url.pathname.slice("/slack/upload/".length))

    if (!file) return new Response("File not found", { status: 404 })
    const bytes = new Uint8Array(await req.arrayBuffer())

    if (bytes.length !== file.length) {
      deps.receipt({ method: req.method, path: "/slack/upload", handle: file.workspace, status: 400, fileId: file.id, bytes: bytes.length })

      return new Response("Length does not match", { status: 400 })
    }

    file.bytes = bytes
    deps.receipt({ method: req.method, path: "/slack/upload", handle: file.workspace, status: 200, fileId: file.id, bytes: bytes.length })

    return new Response(`OK - ${bytes.length}`)
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const route = `${req.method} ${url.pathname.slice("/slack".length)}`

    if (route === "GET /oauth/v2/authorize") {
      const q = url.searchParams

      if (q.get("client_id") !== CLIENT_ID || !q.get("redirect_uri") || !q.get("state") || !(q.get("scope") ?? "").split(",").includes("chat:write")) {
        return new Response("invalid_request: client_id, redirect_uri, state and the chat:write scope are required", { status: 400 })
      }

      return pages.authorize(url)
    }

    if (route === "GET /oauth/v2/decide") return pages.decide(url)

    if (route === "POST /api/oauth.v2.access") return access(req, url)

    // The upload URL is its own credential, as Slack's is.
    if (url.pathname.startsWith("/slack/upload/") && req.method === "POST") return upload(req, url)

    if (url.pathname.startsWith("/slack/archives/")) return new Response("A Slack message (fake)")

    const caller = who(req)

    if (caller instanceof Response) return caller
    const method = url.pathname.slice("/slack/api/".length)

    switch (`${req.method} ${method}`) {
      case "POST chat.postMessage":
        return postMessage(req, caller)
      case "POST chat.delete":
        return remove(req, caller)
      case "GET chat.getPermalink": {
        const channel = channelById(caller, url.searchParams.get("channel"))
        const message = posts.find((p) => p.id === url.searchParams.get("message_ts") && p.channelId === channel?.id)

        return message ? Response.json({ ok: true, channel: message.channelId, permalink: message.url }) : slackError("message_not_found")
      }

      case "GET conversations.history":
        return history(req, url, caller, false)
      case "GET conversations.replies":
        return history(req, url, caller, true)
      case "GET conversations.list": {
        deps.receipt({ method: req.method, path: "/slack/api/conversations.list", handle: caller.workspace, status: 200 })
        const scopes = caller.scope.split(",")

        return Response.json({
          ok: true,
          channels: channelsOf(caller.workspace).filter((c) => scopes.includes(c.isPrivate ? "groups:read" : "channels:read")).map((c) => ({ id: c.id, name: c.name, is_private: c.isPrivate, is_archived: false })),
          response_metadata: { next_cursor: "" },
        })
      }

      case "GET conversations.info": {
        const channel = channelById(caller, url.searchParams.get("channel"))

        return channel ? Response.json({ ok: true, channel: { id: channel.id, name: channel.name, is_archived: false } }) : slackError("channel_not_found")
      }

      case "POST files.getUploadURLExternal":
        return ticket(req, caller)
      case "POST files.completeUploadExternal":
        return complete(req, caller)
    }

    return slackError("unknown_method")
  }

  return {
    handle,
    posts: () => posts,
    /** Slack ends every token of an uninstalled app: the next use of any of them answers token_revoked. */
    revoke: (workspace: string) => revoked.add(workspace),
    reset: () => {
      posts = []
      files.clear()
      pages.clear()
      tokens.clear()
      revoked.clear()
    },
  }
}
