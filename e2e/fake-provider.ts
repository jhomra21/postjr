/**
 * Fake social network for end-to-end runs. Every publish call is appended to
 * RECEIPTS_FILE as one JSON line. POST /__mode { publish, readback, retryInMs }
 * switches behavior. `publish` is one of:
 *
 *   ok              publish succeeds
 *   timeout-before  hang without recording a post (the request "never arrived")
 *   timeout-after   record the post, then hang (the response "got lost")
 *   rate-limit      429 with x-ratelimit-reset `retryInMs` from now
 *   reject          400
 *   unauthorized    401 on publish and health
 *   error           503
 *
 * `readback` is "ok" or "down" (GET /posts returns 503).
 */
import { appendFileSync, mkdirSync } from "node:fs"
import { dirname } from "node:path"

type Mode = "ok" | "timeout-before" | "timeout-after" | "rate-limit" | "reject" | "unauthorized" | "error"

interface FakePost {
  readonly id: string
  readonly url: string
  readonly key: string | null
  readonly handle: string
  readonly text: string
  readonly images: ReadonlyArray<{ alt: string; mime: string; width: number; height: number; bytes: number }>
  readonly createdAt: number
}

const port = Number(process.env.FAKE_PROVIDER_PORT ?? 4310)
const receiptsFile = process.env.RECEIPTS_FILE ?? "e2e/results/receipts.jsonl"
mkdirSync(dirname(receiptsFile), { recursive: true })

let mode: Mode = "ok"
let readback: "ok" | "down" = "ok"
let retryInMs = 1000
let posts: Array<FakePost> = []

const receipt = (entry: Record<string, unknown>) => appendFileSync(receiptsFile, `${JSON.stringify({ receivedAt: Date.now(), ...entry })}\n`)
const tokenOf = (req: Request) => req.headers.get("authorization")?.replace(/^Bearer /, "") ?? ""
/** Holds the connection open until the client gives up. */
const hang = (req: Request) => new Promise<Response>((resolve) => req.signal.addEventListener("abort", () => resolve(new Response(null, { status: 499 }))))

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  idleTimeout: 0,
  async fetch(req) {
    const url = new URL(req.url)
    const route = `${req.method} ${url.pathname}`

    if (route === "GET /health") return new Response("ok")
    if (route === "POST /__mode") {
      const body = (await req.json()) as { publish?: Mode; readback?: "ok" | "down"; retryInMs?: number }
      mode = body.publish ?? "ok"
      readback = body.readback ?? "ok"
      retryInMs = body.retryInMs ?? 1000
      return Response.json({ mode, readback })
    }
    if (route === "POST /__reset") {
      mode = "ok"
      readback = "ok"
      posts = []
      return Response.json({ ok: true })
    }
    if (route === "GET /__posts") return Response.json({ posts })

    if (route === "GET /me") {
      if (mode === "unauthorized" || !tokenOf(req)) return new Response("unauthorized", { status: 401 })
      const handle = tokenOf(req)
      return Response.json({ externalId: `fake:${handle}`, handle, displayName: `Fake ${handle}`, avatarUrl: null })
    }

    if (route === "GET /posts") {
      if (readback === "down") return new Response("down", { status: 503 })
      const key = url.searchParams.get("key")
      return Response.json({ posts: posts.filter((p) => p.key === key && p.handle === tokenOf(req)) })
    }

    if (route === "POST /posts") {
      const body = (await req.json()) as { text: string; images: FakePost["images"] }
      const key = req.headers.get("idempotency-key")
      const record = (status: number) => receipt({ method: req.method, path: url.pathname, idempotencyKey: key, handle: tokenOf(req), mode, status, body })
      switch (mode) {
        case "timeout-before":
          record(0)
          return hang(req)
        case "rate-limit":
          record(429)
          return new Response(JSON.stringify({ error: "rate_limited", message: "Slow down" }), {
            status: 429,
            headers: { "x-ratelimit-reset": String(Date.now() + retryInMs) },
          })
        case "reject":
          record(400)
          return Response.json({ error: "invalid_post", message: "The fake network rejected this post." }, { status: 400 })
        case "unauthorized":
          record(401)
          return new Response("unauthorized", { status: 401 })
        case "error":
          record(503)
          return new Response("unavailable", { status: 503 })
      }
      const id = `fp_${posts.length + 1}`
      const post: FakePost = { id, url: `http://127.0.0.1:${port}/p/${id}`, key, handle: tokenOf(req), text: body.text, images: body.images, createdAt: Date.now() }
      posts.push(post)
      record(200)
      if (mode === "timeout-after") return hang(req)
      return Response.json({ id: post.id, url: post.url })
    }

    return new Response("not found", { status: 404 })
  },
})

console.log(`fake provider on http://127.0.0.1:${server.port}, receipts in ${receiptsFile}`)
