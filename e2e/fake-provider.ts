/**
 * Fake social network for end-to-end runs. Every publish call is appended to
 * RECEIPTS_FILE as one JSON line.
 *
 * POST /__mode { handle?, publish, readback, retryInMs, delayMs, processMs, processResult }
 * sets the behavior for one handle, or for every handle when `handle` is
 * omitted (which also clears per-handle settings). `publish` is one of:
 *
 *   ok              publish succeeds
 *   timeout-before  hang without recording a post (the request "never arrived")
 *   timeout-after   record the post, then hang (the response "got lost")
 *   timeout-after   with `lateMs` set, records the post that long after the request (the write commits after the client gave up)
 *   rate-limit      429 with x-ratelimit-reset `retryInMs` from now (X: x-rate-limit-reset; LinkedIn: Retry-After)
 *   reject          400
 *   unauthorized    401 on publish and health
 *   error           503
 *
 * `readback` is "ok" or "down" (GET /posts returns 503). `delayMs` holds every
 * publish response that long. `processMs` makes POST /posts answer 202 with a
 * container, like Meta: GET /containers/:id reports IN_PROGRESS until
 * `processMs` has passed, then FINISHED (or ERROR when processResult is
 * "error"), and POST /containers/:id/publish creates the post.
 *
 * POST /media takes a video's raw bytes (Content-Length required, like the
 * real video services) and answers its id; the stored sha256 and length show
 * the file arrived intact. POST /posts then names it as `video.mediaId`.
 *
 * An SMTP server listens on the provider's port plus 200 (e2e/fake/smtp.ts).
 * GET /__emails?to= lists what one address received; GET /__smtp lists the
 * sign-in attempts and POST /__smtp { refuseAuth } makes them fail.
 *
 * POST /__youtube/revoke?handle= ends the handle's YouTube grant: its access and refresh tokens are refused from then on.
 * POST /__discord/kick?handle= removes the bot from the handle's Discord server: its channels answer 403 Missing Access.
 *
 * Telegram's Bot API is under /telegram/bot<token>/, and its chats, people and webhook deliveries are driven through /__telegram/
 * (e2e/fake/telegram.ts). A Telegram chat's handle is its public username; `publish` applies to sends and deletes in that chat.
 *
 * POST /__pinterest/revoke?handle= ends the handle's Pinterest grant, and POST /__pinterest/deny-boards?handle= makes its board reads
 * answer 403 PINNER_DATA_ACCESS_DENIED (e2e/fake/pinterest.ts).
 *
 * POST /__slack/revoke?handle= uninstalls the app from the Slack workspace of that consent handle: its tokens answer token_revoked.
 *
 * POST /__youtube/knobs?handle= { refuse, retryAfterS, accept, loseAnswerOfChunk, expireAfter } sets what only YouTube's fake has (e2e/fake/youtube.ts).
 *
 * GET /__tiktok/refresh-token?handle= and /__x/refresh-token?handle= answer
 * the handle's newest TikTok or X refresh token, so a test can use it up as
 * a lost refresh answer would.
 *
 * POST /__persona { handle, displayName, avatar, rejection? } gives one handle a real-looking profile: GET /me then answers that
 * name and, when `avatar` is true, a generated portrait served at GET /avatar/<handle>.svg. `rejection` replaces the text of a
 * `reject` answer for that handle. Other handles are unaffected.
 *
 * DELETE /posts/:id removes the handle's post (404 when it is gone), after
 * `delayMs` like a publish. `publish` set to reject, rate-limit, unauthorized
 * or error makes deletes fail the same way.
 */
import { Schema } from "effect"
import { createHash } from "node:crypto"
import { appendFileSync, mkdirSync } from "node:fs"
import { dirname } from "node:path"
import { blueskyFake } from "./fake/bluesky.ts"
import { instagramFake } from "./fake/instagram.ts"
import { mastodonFake } from "./fake/mastodon.ts"
import { feedsFake } from "./fake/feeds.ts"
import { webhooksFake } from "./fake/webhooks.ts"
import { stripeFake } from "./fake/stripe.ts"
import { avatar, type Persona, SentPersona } from "./fake/persona.ts"
import { imageModelFake } from "./fake/image-model.ts"
import { mediaUrl } from "./fake/media-url.ts"
import type { Counts, ReceiptEntry } from "./fake/meta.ts"
import { linkedinFake } from "./fake/linkedin.ts"
import { smtpFake } from "./fake/smtp.ts"
import { threadsFake } from "./fake/threads.ts"
import { tiktokFake } from "./fake/tiktok.ts"
import { xFake } from "./fake/x.ts"
import { telegramFake } from "./fake/telegram.ts"
import { slackFake } from "./fake/slack.ts"
import { youtubeFake, type YouTubeKnobs } from "./fake/youtube.ts"
import { discordFake } from "./fake/discord.ts"
import { pinterestFake } from "./fake/pinterest.ts"
import { smtpPort } from "./ports.ts"

type Publish = "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"

interface Behavior {
  readonly publish: Publish
  /** timeout-after: how long after the request the post is recorded (0: at once). */
  readonly lateMs: number
  readonly readback: "ok" | "down"
  readonly retryInMs: number
  readonly delayMs: number
  readonly processMs: number
  readonly processResult: "finished" | "error"
  readonly describe: "ok" | "error"
  readonly describeDelayMs: number
  /** Park each describe call under this id until POST /__describe/release; empty means no hold. */
  readonly describeHold: string
  /** Hold each GET /me (a health check) this long; its verdict is decided on arrival. */
  readonly healthDelayMs: number
  /** "unavailable" answers GET /me (a health check) with 503, as a server that is down does; the token is still good. */
  readonly health: "ok" | "unavailable"
  /** X: hold each refresh-token answer this long. */
  readonly refreshDelayMs: number
  /** Threads and Instagram: how long a new token lasts, and the 24-hour post quota. */
  readonly tokenTtlS: number
  readonly quotaTotal: number
  /** Instagram: how many Instagram accounts the login shares (one is connectable). */
  readonly igAccounts: number
  /** Instagram: refuse comments for want of the permission, as a configuration without instagram_manage_comments does. */
  readonly commentsRefused: boolean
  /** TikTok and X: the scopes a consent grants; null grants what PostJr asks for. */
  readonly scopes: string | null
  /**
   * TikTok: the account's type, whether TikTok audited the app, the creator's
   * longest video, an error creator_info answers with HTTP 200, posts allowed
   * a day, a chunk answer to lose, why processing fails, and how long refresh
   * tokens last.
   */
  readonly account: "private" | "public"
  readonly audited: boolean
  readonly maxDurationSec: number
  readonly creatorError: string | null
  readonly dailyCap: number
  readonly upload: "ok" | "lose-chunk-answer" | "lose-final-answer" | "expired"
  readonly failReason: string
  readonly refreshTtlS: number
  /** TikTok: "unverified" makes photo posts fail with url_ownership_unverified, as when the portal lacks PostJr's media host. */
  readonly urlOwnership: "verified" | "unverified"
  /** TikTok: video/query and user/info refuse with scope_not_authorized whatever the token was granted, as after the person took the permission back. */
  readonly readsRefused: boolean
  readonly readsHold: string
  /** X: how long a new post stays out of the timeline, an upload answer to lose, and whether the app's credits ran out. */
  readonly lagMs: number
  readonly backdateMs: number
  readonly xUpload: "ok" | "lose-append-answer" | "lose-finalize-answer"
  readonly credits: "ok" | "depleted"
  /** X, Bluesky, Mastodon and Threads: refuse the Nth post a handle sends, so a thread fails at one part; 0 refuses none. */
  readonly rejectNth: number
}

/** What POST /posts names of a video, plus (`received`) what POST /media measured of the bytes. */
const SentVideo = Schema.Struct({
  mediaId: Schema.String,
  alt: Schema.String,
  mime: Schema.String,
  width: Schema.Finite,
  height: Schema.Finite,
  durationMs: Schema.Finite,
  bytes: Schema.Finite,
})

type Received = { readonly bytes: number; readonly sha256: string; readonly contentLength: number | null }

type FakeVideo = typeof SentVideo.Type & { readonly received: Received }

const SentImage = Schema.Struct({ alt: Schema.String, mime: Schema.String, width: Schema.Finite, height: Schema.Finite, bytes: Schema.Finite })

/** What PostJr's test-network adapter posts. */
const SentPost = Schema.Struct({ text: Schema.String, images: Schema.Array(SentImage), video: Schema.optional(SentVideo) })

type Content = { readonly text: string; readonly images: ReadonlyArray<typeof SentImage.Type>; readonly video?: FakeVideo }

type FakePost = Content & {
  readonly id: string
  readonly url: string
  readonly key: string | null
  readonly handle: string
  readonly createdAt: number
}

/** What PostJr's alt text adapter asks to have described. */
const DescribeInput = Schema.Struct({ image: Schema.String, language: Schema.String, assetId: Schema.String, workspaceId: Schema.String, width: Schema.Finite, height: Schema.Finite })

interface Container {
  readonly id: string
  readonly handle: string
  readonly content: Content
  readonly readyAt: number
  readonly result: Behavior["processResult"]
  published: boolean
}

const port = Number(process.env.FAKE_PROVIDER_PORT ?? 4310)
const receiptsFile = process.env.RECEIPTS_FILE ?? "e2e/results/receipts.jsonl"

mkdirSync(dirname(receiptsFile), { recursive: true })

const DEFAULT: Behavior = {
  publish: "ok", lateMs: 0, readback: "ok", retryInMs: 1000, delayMs: 0, processMs: 0, processResult: "finished", describe: "ok", describeDelayMs: 0, describeHold: "", healthDelayMs: 0, health: "ok", refreshDelayMs: 0,
  tokenTtlS: 60 * 24 * 60 * 60, quotaTotal: 250, igAccounts: 1, commentsRefused: false,
  scopes: null, account: "private", audited: false, maxDurationSec: 600, creatorError: null, dailyCap: 15,
  upload: "ok", failReason: "file_format_check_failed", refreshTtlS: 180 * 24 * 60 * 60, urlOwnership: "verified", readsRefused: false, readsHold: "",
  lagMs: 0, backdateMs: 0, xUpload: "ok", credits: "ok", rejectNth: 0,
}

let fallback: Behavior = DEFAULT
const perHandle = new Map<string, Behavior>()

/** Handles that answer GET /me with a real-looking profile (POST /__persona); every other handle stays "Fake <handle>" with no avatar. */
const personas = new Map<string, Persona>()
let posts: Array<FakePost> = []
const descriptions: Array<{ assetId: string; imageBytes: number; mime: string; width: number; height: number; language: string; status: number }> = []

/** Describe calls parked by `describeHold`, per hold id: how many arrived and the resolvers that let them go. */
const heldDescribes = new Map<string, { arrived: number; releases: Array<() => void> }>()
const heldReads = new Map<string, { arrived: number; releases: Array<() => void> }>()

const holdRead = async (id: string) => {
  if (!id) return
  const held = heldReads.get(id) ?? { arrived: 0, releases: [] }
  heldReads.set(id, held)
  held.arrived++
  await new Promise<void>((release) => held.releases.push(release))
}

const releaseRead = (id: string) => {
  const releases = heldReads.get(id)?.releases.splice(0) ?? []
  releases.forEach((release) => release())

  return releases.length
}

const releaseHeld = (id: string) => {
  const releases = heldDescribes.get(id)?.releases.splice(0) ?? []
  releases.forEach((release) => release())

  return releases.length
}

/** Ids never repeat, even after deletes. */
let created = 0
const containers = new Map<string, Container>()

const behaviorOf = (handle: string) => perHandle.get(handle) ?? fallback
const receipt = (entry: ReceiptEntry) => appendFileSync(receiptsFile, `${JSON.stringify({ receivedAt: Date.now(), ...entry })}\n`)
const tokenOf = (req: Request) => req.headers.get("authorization")?.replace(/^Bearer /, "") ?? ""

/** Holds the connection open until the client gives up. */
const hang = (req: Request) => new Promise<Response>((resolve) => req.signal.addEventListener("abort", () => resolve(new Response(null, { status: 499 }))))

const media = new Map<string, { handle: string; mime: string; file: string; received: FakeVideo["received"] }>()
let mediaCreated = 0

const createPost = (key: string | null, handle: string, content: Content) => {
  const id = `fp_${++created}`
  const post: FakePost = { id, url: `http://127.0.0.1:${port}/p/${id}`, key, handle, ...content, createdAt: Date.now() }
  posts.push(post)

  return post
}

/** The likes and replies a test has given a post (POST /__metrics), by the post's id on its network. Networks that can be read answer with these. */
const metrics = new Map<string, Counts>()
const countsOf = (id: string): Counts => metrics.get(id) ?? { likes: 0, replies: 0 }

/** The followers a test has given a handle (POST /__followers); the profile answer of networks that report them. */
const followers = new Map<string, number>()
const followersOf = (handle: string) => followers.get(handle) ?? 0

/** Posts a test made vanish (POST /__vanish): the network still has them in its timeline but no longer returns them by id. */
const vanished = new Set<string>()

const imageModel = imageModelFake({ receipt })
const threads = threadsFake({ behaviorOf, receipt, hang, port, countsOf })
const instagram = instagramFake({ behaviorOf, receipt, hang, port, countsOf })
const tiktok = tiktokFake({ behaviorOf, receipt, hang, port, countsOf, followersOf, vanished: (id) => vanished.has(id), holdRead })
const x = xFake({ behaviorOf, receipt, hang, port, countsOf, followersOf, vanished: (id) => vanished.has(id) })
const linkedin = linkedinFake({ behaviorOf, receipt, hang, port })
const youtube = youtubeFake({ behaviorOf, receipt, hang, port })
const discord = discordFake({ behaviorOf, receipt, hang, port })
const telegram = telegramFake({ behaviorOf, receipt, hang })
const pinterest = pinterestFake({ behaviorOf, receipt, hang, port })
const slack = slackFake({ behaviorOf, receipt, hang, port })
const mastodon = mastodonFake({ behaviorOf, receipt, port, countsOf, followersOf })
const bluesky = blueskyFake({ behaviorOf, receipt, countsOf })
const feeds = feedsFake()
const webhooks = webhooksFake()
const stripe = stripeFake({ receipt, port })
const smtp = smtpFake(receipt)

smtp.listen(smtpPort(port))

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  idleTimeout: 0,
  async fetch(req) {
    const url = new URL(req.url)
    const route = `${req.method} ${url.pathname}`

    if (req.method === "GET" && url.pathname.startsWith("/__url/")) return mediaUrl(url)

    if (url.pathname.startsWith("/__feed/") || url.pathname.startsWith("/__feed-hits/")) return feeds.handle(req, url)

    if (/^\/__webhook(-config|-hits)?\//.test(url.pathname)) return webhooks.handle(req, url)

    if (url.pathname.startsWith("/stripe/") || url.pathname.startsWith("/__stripe/")) return stripe.handle(req, url)

    // Turnstile's siteverify as the published test secrets behave: "1x…" always passes, "2x…" always fails. It has no per-token memory, so a spec sends any token; the token "invalid" fails here so one instance can show both answers.
    if (route === "POST /turnstile/siteverify") {
      // SAFETY: PostJr's Better Auth plugin sends {secret, response, remoteip}; this reads only those two and treats a missing one as a refusal.
      const { secret = "", response = "" } = (await req.json()) as { secret?: string; response?: string }

      return Response.json(secret.startsWith("1x") && response !== "invalid" ? { success: true } : { success: false, "error-codes": ["invalid-input-response"] })
    }

    if (route === "GET /health") return new Response("ok")

    if (route === "POST /__mode") {
      // SAFETY: only this suite's fake() and fakeFor() (e2e/support.ts) call /__mode, and they send a FakeBehavior with an optional handle.
      const { handle, ...rest } = (await req.json()) as Partial<Behavior> & { handle?: string }
      const behavior = { ...DEFAULT, ...rest }

      if (handle) perHandle.set(handle, behavior)
      else {
        fallback = behavior
        perHandle.clear()
      }

      return Response.json({ handle: handle ?? null, ...behavior })
    }

    if (route === "POST /__persona") {
      const { handle, ...persona } = Schema.decodeUnknownSync(SentPersona)(await req.json())
      personas.set(handle, persona)

      return Response.json({ handle })
    }

    if (req.method === "GET" && url.pathname.startsWith("/avatar/")) return avatar(decodeURIComponent(url.pathname.slice("/avatar/".length).replace(/\.svg$/, "")), personas)

    if (route === "POST /__reset") {
      fallback = DEFAULT
      perHandle.clear()
      personas.clear()
      posts = []
      metrics.clear()
      followers.clear()
      vanished.clear()
      threads.reset()
      instagram.reset()
      tiktok.reset()
      x.reset()
      linkedin.reset()
      youtube.reset()
      discord.reset()
      telegram.reset()
      pinterest.reset()
      slack.reset()
      mastodon.reset()
      bluesky.reset()
      feeds.reset()
      webhooks.reset()
      stripe.reset()
      descriptions.length = 0
      heldDescribes.forEach((_, id) => releaseHeld(id))
      heldDescribes.clear()
      smtp.reset()
      containers.clear()
      media.clear()

      return Response.json({ ok: true })
    }

    if (route === "POST /__metrics") {
      const number = Schema.optional(Schema.Finite)
      const { id, ...counts } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String, likes: number, replies: number, views: number, reposts: number, quotes: number, saves: number }))(await req.json())
      metrics.set(id, { ...countsOf(id), ...counts })

      return Response.json({ id, ...countsOf(id) })
    }

    if (route === "POST /__vanish") {
      const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await req.json())
      vanished.add(id)

      return Response.json({ id })
    }

    if (route === "POST /__followers") {
      const { handle, followers: count } = Schema.decodeUnknownSync(Schema.Struct({ handle: Schema.String, followers: Schema.Finite }))(await req.json())
      followers.set(handle, count)

      return Response.json({ handle, followers: count })
    }

    if (route === "GET /__posts") return Response.json({ posts: [...posts, ...threads.posts(), ...instagram.posts(), ...tiktok.posts(), ...x.posts(), ...linkedin.posts(), ...youtube.posts(), ...discord.posts(), ...telegram.posts(), ...pinterest.posts(), ...slack.posts(), ...mastodon.posts(), ...bluesky.posts()] })

    if (route === "POST /__mastodon/down") {
      mastodon.down(url.searchParams.get("domain") ?? "")

      return Response.json({ ok: true })
    }

    if (route === "GET /__tiktok/refresh-token") return Response.json({ refreshToken: tiktok.refreshTokenOf(url.searchParams.get("handle") ?? "") })

    if (route === "POST /__tiktok/open-id") {
      const { handle, externalId } = Schema.decodeUnknownSync(Schema.Struct({ handle: Schema.String, externalId: Schema.String }))(await req.json())
      tiktok.setExternalId(handle, externalId)

      return Response.json({ ok: true })
    }

    if (route === "GET /__x/refresh-token") return Response.json({ refreshToken: x.refreshTokenOf(url.searchParams.get("handle") ?? "") })

    if (route === "POST /__youtube/revoke") {
      youtube.revoke(url.searchParams.get("handle") ?? "")

      return Response.json({ ok: true })
    }

    if (route === "POST /__discord/kick") {
      discord.kick(url.searchParams.get("handle") ?? "")

      return Response.json({ ok: true })
    }

    if (route === "POST /__slack/revoke") {
      slack.revoke(url.searchParams.get("handle") ?? "")

      return Response.json({ ok: true })
    }

    if (route === "POST /__pinterest/revoke" || route === "POST /__pinterest/deny-boards") {
      const handle = url.searchParams.get("handle") ?? ""

      if (url.pathname.endsWith("/revoke")) pinterest.revoke(handle)
      else pinterest.denyBoards(handle)

      return Response.json({ ok: true })
    }

    if (url.pathname.startsWith("/slack/")) return slack.handle(req, url)


    if (route === "POST /__youtube/knobs") {
      // SAFETY: only e2e/specs/youtube.spec.ts's youtubeKnobs() calls this, with a YouTubeKnobs.
      youtube.configure(url.searchParams.get("handle") ?? "", (await req.json()) as YouTubeKnobs)

      return Response.json({ ok: true })
    }

    if (url.pathname.startsWith("/threads/")) return threads.handle(req, url)

    if (url.pathname.startsWith("/instagram/")) return instagram.handle(req, url)

    if (url.pathname.startsWith("/tiktok/")) return tiktok.handle(req, url)

    if (url.pathname.startsWith("/x/")) return x.handle(req, url)

    if (url.pathname.startsWith("/linkedin/")) return linkedin.handle(req, url)

    if (url.pathname.startsWith("/youtube/")) return youtube.handle(req, url)

    if (url.pathname.startsWith("/discord/")) return discord.handle(req, url)

    if (url.pathname.startsWith("/telegram/")) return telegram.handle(req, url)

    if (url.pathname.startsWith("/__telegram/")) return telegram.control(req, url)

    if (url.pathname.startsWith("/pinterest/")) return pinterest.handle(req, url)


    if (url.pathname.startsWith("/mastodon/")) return mastodon.handle(req, url)

    if (url.pathname.startsWith("/xrpc/")) return bluesky.handle(req, url)

    if (route === "GET /__descriptions") return Response.json({ descriptions })

    if (route === "GET /__emails") return Response.json({ emails: smtp.inbox(url.searchParams.get("to") ?? "") })

    if (route === "GET /__smtp") return Response.json({ attempts: smtp.attempts() })

    if (route === "POST /__smtp") {
      const { refuseAuth } = Schema.decodeUnknownSync(Schema.Struct({ refuseAuth: Schema.Boolean }))(await req.json())
      smtp.refuseAuth(refuseAuth)

      return Response.json({ refuseAuth })
    }

    if (route === "GET /__describe/held") return Response.json({ count: heldDescribes.get(url.searchParams.get("id") ?? "")?.arrived ?? 0 })

    if (route === "GET /__reads/held") return Response.json({ count: heldReads.get(url.searchParams.get("id") ?? "")?.arrived ?? 0 })

    if (route === "POST /__describe/release") {
      const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await req.json())

      return Response.json({ released: releaseHeld(id) })
    }

    if (route === "POST /__reads/release") {
      const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await req.json())

      return Response.json({ released: releaseRead(id) })
    }

    if (route === "POST /generate-image") return imageModel.call(req, url)

    if (route === "POST /__image/release") {
      imageModel.release()

      return Response.json({ released: true })
    }

    if (route === "POST /describe") {
      const input = Schema.decodeUnknownSync(DescribeInput)(await req.json())
      const bytes = Buffer.from(input.image.replace(/^data:image\/jpeg;base64,/, ""), "base64")

      // A spec changes the model's answers for its own workspace only (describeFor), so no other spec's upload meets them.
      const behavior = behaviorOf(input.workspaceId)

      if (behavior.describeHold) {
        const held = heldDescribes.get(behavior.describeHold) ?? { arrived: 0, releases: [] }
        heldDescribes.set(behavior.describeHold, held)
        held.arrived++
        await new Promise<void>((release) => held.releases.push(release))
      }

      if (behavior.describeDelayMs) await Bun.sleep(behavior.describeDelayMs)
      const measured = { assetId: input.assetId, imageBytes: bytes.length, mime: bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : "invalid", width: input.width, height: input.height, language: input.language, status: behavior.describe === "error" ? 503 : 200 }
      descriptions.push(measured)
      receipt({ method: req.method, path: url.pathname, ...measured })

      if (behavior.describe === "error") return Response.json({ error: "description_unavailable" }, { status: 503 })

      return Response.json({ alt: "A fake description of the image." })
    }

    if (route === "GET /__media") {
      return Response.json({ uploads: Array.from(media, ([id, value]) => ({ id, ...value })).filter((m) => m.handle === url.searchParams.get("handle")) })
    }

    if (req.method === "GET" && url.pathname.startsWith("/__media/")) {
      const stored = media.get(url.pathname.slice("/__media/".length))

      return stored ? new Response(Bun.file(stored.file), { headers: { "content-type": stored.mime } }) : new Response(null, { status: 404 })
    }

    const handle = tokenOf(req)
    const b = behaviorOf(handle)

    if (route === "GET /me") {
      const unauthorized = b.publish === "unauthorized" || !handle

      if (b.healthDelayMs) await Bun.sleep(b.healthDelayMs)

      if (unauthorized) return new Response("unauthorized", { status: 401 })

      if (b.health === "unavailable") return new Response("unavailable", { status: 503 })

      const persona = personas.get(handle)

      return Response.json({
        externalId: `fake:${handle}`,
        handle,
        displayName: persona ? persona.displayName : `Fake ${handle}`,
        avatarUrl: persona?.avatar ? `http://127.0.0.1:${port}/avatar/${encodeURIComponent(handle)}.svg` : null,
      })
    }

    if (route === "GET /posts") {
      if (b.readback === "down") return new Response("down", { status: 503 })
      const key = url.searchParams.get("key")

      return Response.json({ posts: posts.filter((p) => p.key === key && p.handle === handle) })
    }

    const container = url.pathname.match(/^\/containers\/([^/]+)(\/publish)?$/)

    if (container) {
      const c = containers.get(container[1]!)

      if (!c || c.handle !== handle) return Response.json({ error: "not_found" }, { status: 404 })
      const status = Date.now() < c.readyAt ? "IN_PROGRESS" : c.result === "error" ? "ERROR" : c.published ? "PUBLISHED" : "FINISHED"

      if (req.method === "GET") return Response.json({ id: c.id, status })

      if (status !== "FINISHED") return Response.json({ error: "not_ready", message: `Container is ${status}` }, { status: 400 })

      if (b.delayMs) await Bun.sleep(b.delayMs)
      c.published = true
      const post = createPost(req.headers.get("idempotency-key"), handle, c.content)
      receipt({ method: req.method, path: url.pathname, idempotencyKey: post.key, handle, mode: b.publish, status: 200, body: c.content })

      return Response.json({ id: post.id, url: post.url })
    }

    const deletion = req.method === "DELETE" && url.pathname.match(/^\/posts\/([^/]+)$/)

    if (deletion) {
      if (b.delayMs) await Bun.sleep(b.delayMs)
      const failed = { ok: undefined, "timeout-before": undefined, "timeout-after": undefined, reject: 400, "rate-limit": 429, unauthorized: 401, error: 503 }[b.publish]
      const index = posts.findIndex((p) => p.id === deletion[1] && p.handle === handle)
      const status = failed ?? (index === -1 ? 404 : 200)
      receipt({ method: req.method, path: url.pathname, handle, mode: b.publish, status })

      if (status === 400) return Response.json({ error: "invalid_delete", message: "The fake network rejected this deletion." }, { status })

      if (status !== 200) return new Response(null, { status })
      posts.splice(index, 1)

      return Response.json({ id: deletion[1] })
    }

    if (route === "POST /media") {
      const length = req.headers.get("content-length")

      if (length === null) return Response.json({ error: "length_required", message: "Send Content-Length." }, { status: 411 })
      const hash = createHash("sha256")
      let bytes = 0
      const id = `fm_${++mediaCreated}`
      const file = `${dirname(receiptsFile)}/location/provider-${process.pid}-${id}.bin`
      mkdirSync(dirname(file), { recursive: true })
      await Bun.write(file, new Uint8Array())
      const writer = Bun.file(file).writer()

      for await (const chunk of req.body!) {
        hash.update(chunk)
        bytes += chunk.length
        await writer.write(chunk)
      }

      await writer.end()
      const received = { bytes, sha256: hash.digest("hex"), contentLength: Number(length) }
      media.set(id, { handle, mime: req.headers.get("content-type") ?? "", file, received })

      if (req.headers.get("content-type")?.startsWith("video/")) receipt({ method: req.method, path: url.pathname, handle, status: 200, body: received })

      return Response.json({ id })
    }

    if (route === "POST /posts") {
      const sent = Schema.decodeUnknownSync(SentPost)(await req.json())
      const stored = sent.video && media.get(sent.video.mediaId)

      if (sent.video && stored?.handle !== handle) return Response.json({ error: "unknown_media", message: "No such video." }, { status: 400 })
      const body: Content = { text: sent.text, images: sent.images, video: sent.video && stored ? { ...sent.video, received: stored.received } : undefined }
      const key = req.headers.get("idempotency-key")
      const record = (status: number) => receipt({ method: req.method, path: url.pathname, idempotencyKey: key, handle, mode: b.publish, status, body })

      if (b.delayMs) await Bun.sleep(b.delayMs)

      switch (b.publish) {
        case "timeout-before":
          record(0)

          return hang(req)
        case "rate-limit":
          record(429)

          return new Response(JSON.stringify({ error: "rate_limited", message: "Slow down" }), {
            status: 429,
            headers: { "x-ratelimit-reset": String(Date.now() + b.retryInMs) },
          })
        case "reject":
          record(400)

          return Response.json({ error: "invalid_post", message: personas.get(handle)?.rejection ?? "The fake network rejected this post." }, { status: 400 })
        case "unauthorized":
          record(401)

          return new Response("unauthorized", { status: 401 })
        case "error":
          record(503)

          return new Response("unavailable", { status: 503 })
      }

      if (b.processMs > 0) {
        const id = `fc_${containers.size + 1}`
        containers.set(id, { id, handle, content: body, readyAt: Date.now() + b.processMs, result: b.processResult, published: false })
        record(202)

        return Response.json({ containerId: id }, { status: 202 })
      }

      if (b.publish === "timeout-after" && b.lateMs > 0) {
        // A late commit has to happen after this request is abandoned, so it needs a timer; it fires once and holds nothing.
        setTimeout(() => {
          createPost(key, handle, body)
          record(200)
        }, b.lateMs)

        return hang(req)
      }

      const post = createPost(key, handle, body)
      record(200)

      if (b.publish === "timeout-after") return hang(req)

      return Response.json({ id: post.id, url: post.url })
    }

    return new Response("not found", { status: 404 })
  },
})

console.log(`fake provider on http://127.0.0.1:${server.port}, receipts in ${receiptsFile}`)
