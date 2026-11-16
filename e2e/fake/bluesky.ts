/**
 * The fake network's Bluesky PDS, under /xrpc at the root: a connect names the
 * fake as its `service`, and PostJr's real Bluesky adapter talks to it.
 *
 * - createSession takes any identifier and password and answers a session for
 *   `did:plc:<identifier>`; two identifiers play a server that answers 200 with
 *   no session (`null-session`, `partial-session`). refreshSession and
 *   getSession answer for the tokens issued here.
 * - uploadBlob answers a blob; createRecord stores a post under its record key
 *   (a key used twice is refused). A reply must name existing records for its
 *   root and parent, each with the cid the record has, as Bluesky checks.
 * - getRecord answers the record, or 400 RecordNotFound; deleteRecord removes
 *   it and succeeds when it is gone.
 * - `rejectNth` refuses one numbered post of a handle with 400.
 * - `delayMs` holds each deleteRecord that long before it removes the record.
 */
import { createHash } from "node:crypto"
import { Schema } from "effect"
import type { Counts, ReceiptEntry } from "./meta.ts"

interface Deps {
  readonly behaviorOf: (handle: string) => { readonly rejectNth: number; readonly delayMs: number }
  readonly receipt: (entry: ReceiptEntry) => void
  readonly countsOf: (id: string) => Counts
}

/** A post as GET /__posts lists it. */
interface BlueskyFakePost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  readonly text: string
  readonly images: ReadonlyArray<never>
  /** The record this one answers, and the first of its thread, by uri; null for a post that answers nothing. */
  readonly replyTo: string | null
  readonly rootId: string | null
  readonly createdAt: number
}

const Strong = Schema.Struct({ uri: Schema.String, cid: Schema.String })

const Create = Schema.Struct({
  repo: Schema.String,
  collection: Schema.String,
  rkey: Schema.String,
  record: Schema.Struct({ text: Schema.String, reply: Schema.optional(Schema.Struct({ root: Strong, parent: Strong })) }),
})

const Delete = Schema.Struct({ repo: Schema.String, collection: Schema.String, rkey: Schema.String })

const failed = (status: number, error: string, message: string) => Response.json({ error, message }, { status })
const cidOf = (uri: string) => `bafy${createHash("sha256").update(uri).digest("hex").slice(0, 40)}`

export const blueskyFake = (deps: Deps) => {
  let posts: Array<BlueskyFakePost> = []
  const sessions = new Map<string, { readonly did: string; readonly handle: string }>()
  const sends = new Map<string, number>()
  let counter = 0

  const session = (handle: string) => {
    const n = ++counter
    const did = `did:plc:${handle}`
    sessions.set(`access-${n}`, { did, handle })
    sessions.set(`refresh-${n}`, { did, handle })

    return { did, handle, accessJwt: `access-${n}`, refreshJwt: `refresh-${n}` }
  }

  const caller = (req: Request) => sessions.get(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")

  const uriOf = (p: BlueskyFakePost) => p.id

  const create = async (req: Request, who: { did: string; handle: string }) => {
    const { repo, collection, rkey, record } = Schema.decodeUnknownSync(Create)(await req.json())
    const uri = `at://${repo}/${collection}/${rkey}`
    const log = (status: number, extra: ReceiptEntry = {}) => deps.receipt({ method: req.method, path: "/xrpc/createRecord", handle: who.handle, status, body: { text: record.text, reply: record.reply?.parent.uri }, ...extra })
    sends.set(who.handle, (sends.get(who.handle) ?? 0) + 1)

    if (repo !== who.did) return (log(400), failed(400, "InvalidRequest", "Cannot write to another repo."))

    if (deps.behaviorOf(who.handle).rejectNth === sends.get(who.handle)) return (log(400), failed(400, "InvalidRequest", "The fake Bluesky rejected this post."))

    if (posts.some((p) => uriOf(p) === uri)) return (log(400), failed(400, "InvalidRequest", "A record with this key exists."))

    const named = [record.reply?.root, record.reply?.parent].filter((s) => s !== undefined)

    // Bluesky checks a reply against the records it names: the post exists and the cid is its own.
    if (named.some((s) => !posts.some((p) => uriOf(p) === s.uri) || s.cid !== cidOf(s.uri))) return (log(400), failed(400, "InvalidRequest", "The reply names a record that does not exist."))

    posts.push({
      id: uri, url: `https://bsky.app/profile/${who.handle}/post/${rkey}`, key: null, handle: who.handle, text: record.text, images: [],
      replyTo: record.reply?.parent.uri ?? null, rootId: record.reply?.root.uri ?? null, createdAt: Date.now(),
    })
    log(200, { postId: uri })

    return Response.json({ uri, cid: cidOf(uri) })
  }

  const handle = async (req: Request, url: URL): Promise<Response> => {
    const route = `${req.method} ${url.pathname.slice("/xrpc/".length)}`

    // A server that answers 200 with a body that is no session: `null`, or one with no tokens.
    if (route === "POST com.atproto.server.createSession") {
      const { identifier } = Schema.decodeUnknownSync(Schema.Struct({ identifier: Schema.String }))(await req.json())

      if (identifier === "null-session") return Response.json(null)

      if (identifier === "partial-session") return Response.json({ did: "did:plc:partial" })

      return Response.json(session(identifier))
    }

    if (route === "POST com.atproto.server.refreshSession") {
      const owner = caller(req)

      return owner ? Response.json(session(owner.handle)) : failed(400, "ExpiredToken", "Token has expired")
    }

    const who = caller(req)

    if (!who) return failed(401, "AuthenticationRequired", "Authentication Required")

    if (route === "GET com.atproto.server.getSession") return Response.json({ did: who.did, handle: who.handle })

    if (route === "POST com.atproto.repo.uploadBlob") {
      const bytes = new Uint8Array(await req.arrayBuffer())

      return Response.json({ blob: { $type: "blob", ref: { $link: `bafkrei${createHash("sha256").update(bytes).digest("hex").slice(0, 40)}` }, mimeType: req.headers.get("content-type") ?? "", size: bytes.length } })
    }

    if (route === "POST com.atproto.repo.createRecord") return create(req, who)

    if (route === "GET com.atproto.repo.getRecord") {
      const uri = `at://${url.searchParams.get("repo")}/${url.searchParams.get("collection")}/${url.searchParams.get("rkey")}`
      const found = posts.find((p) => uriOf(p) === uri)

      return found ? Response.json({ uri, cid: cidOf(uri), value: { text: found.text } }) : failed(400, "RecordNotFound", `Could not locate record: ${uri}`)
    }

    if (route === "GET app.bsky.feed.getPosts") {
      const uris = url.searchParams.getAll("uris")

      // Like the AppView: at most 25 uris a request.
      if (uris.length > 25) return failed(400, "InvalidRequest", "Too many uris: the limit is 25.")
      const found = posts.filter((p) => uris.includes(uriOf(p)))
      deps.receipt({ method: req.method, path: "/xrpc/getPosts", handle: who.handle, status: 200, postIds: uris })

      return Response.json({ posts: found.map((p) => ({ uri: p.id, cid: cidOf(p.id), likeCount: deps.countsOf(p.id).likes, replyCount: deps.countsOf(p.id).replies, repostCount: deps.countsOf(p.id).reposts ?? 0, quoteCount: deps.countsOf(p.id).quotes ?? 0 })) })
    }

    if (route === "POST com.atproto.repo.deleteRecord") {
      const { repo, collection, rkey } = Schema.decodeUnknownSync(Delete)(await req.json())
      const uri = `at://${repo}/${collection}/${rkey}`
      const held = deps.behaviorOf(who.handle).delayMs

      if (held) await Bun.sleep(held)
      const index = posts.findIndex((p) => uriOf(p) === uri && p.handle === who.handle)
      deps.receipt({ method: req.method, path: "/xrpc/deleteRecord", handle: who.handle, postId: uri, status: 200 })

      if (index !== -1) posts.splice(index, 1)

      return Response.json({})
    }

    return failed(404, "MethodNotImplemented", `Unknown Bluesky route ${route}`)
  }

  return {
    handle,
    posts: () => posts,
    reset: () => {
      posts = []
      sessions.clear()
      sends.clear()
    },
  }
}
