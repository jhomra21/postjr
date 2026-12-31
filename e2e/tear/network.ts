/**
 * The fake network at the fetch boundary: every call the adapter makes stays open until the test answers it, speaking the protocol
 * of packages/providers/src/fake.ts.
 *
 * Tear's own fake services cannot do this here: on a local host with clock: "virtual" a step waits for every real fetch to finish
 * (tear 0.4.0 without its Linux-only native layer), so a call held open for a later step fails the step that made it.
 */
import { RECONCILE_SETTLE_MS } from "../../packages/domain/src/publication.ts"

export const NETWORK_URL = "http://network.test"

/** What the network does with a call it is holding. */
export type Outcome =
  /** Does what was asked and says so. */
  | "answer"
  /** Takes the post and loses the answer. */
  | "lose"
  /** Loses the answer and takes the post later, within the publisher's settle wait. */
  | "late"
  /** Never gets the request. */
  | "drop"

interface Post {
  readonly id: string
  readonly key: string
  /** Which post it is, and which of its texts (worker.ts, textOf). */
  readonly text: string
}

interface Call {
  readonly method: string
  readonly url: URL
  readonly key: string
  readonly body: string
  readonly resolve: (response: Response) => void
  readonly reject: (reason: Error) => void
}

/** `onPost` hears the text of every post the moment the publisher sends it, whatever becomes of the call. */
export const fakeNetwork = (onPost: (text: string) => void) => {
  /** What is live on the network. */
  const posts: Array<Post> = []
  /** Posts taken in but not yet shown, and when they show at the latest. */
  let pending: Array<Post & { readonly landsBy: number }> = []
  const calls = new Map<number, Call>()
  let count = 0

  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const url = new URL(request.url)

    if (url.origin !== NETWORK_URL) throw new Error(`the publisher called ${url.origin}, which the test does not stand in for`)
    const body = await request.text()
    const id = ++count

    if (request.method === "POST") onPost(textIn(body))

    return new Promise<Response>((resolve, reject) => {
      const abort = () => {
        calls.delete(id)
        reject(new DOMException("The publisher gave up on the answer.", "AbortError"))
      }

      if (request.signal.aborted) return abort()
      request.signal.addEventListener("abort", abort, { once: true })
      calls.set(id, { method: request.method, url, key: request.headers.get("idempotency-key") ?? "", body, resolve, reject })
    })
  }

  // SAFETY: the fake adapter sends JSON with the post's text.
  const textIn = (body: string) => (JSON.parse(body) as { readonly text: string }).text

  const listed = (post: Post) => ({ id: post.id, url: `${NETWORK_URL}/p/${post.id}` })

  const answer = (id: number, outcome: Outcome) => {
    const call = calls.get(id)

    if (!call) return
    calls.delete(id)
    const lost = () => call.reject(new TypeError("The connection was cut."))

    if (outcome === "drop") return lost()

    if (call.method === "GET" && call.url.pathname === "/posts") {
      const key = call.url.searchParams.get("key")

      return call.resolve(Response.json({ posts: posts.flatMap((post) => post.key === key ? [listed(post)] : []) }))
    }

    if (call.method !== "POST" || call.url.pathname !== "/posts") throw new Error(`the fake network has no answer for ${call.method} ${call.url.pathname}`)
    const post = { id: `n${id}`, key: call.key, text: textIn(call.body) }

    // The publisher's promise (RECONCILE_SETTLE_MS): a write still committing shows before the first look.
    if (outcome === "late") pending.push({ ...post, landsBy: Date.now() + RECONCILE_SETTLE_MS - 1 })
    else posts.push(post)

    return outcome === "answer" ? call.resolve(Response.json(listed(post))) : lost()
  }

  /** Shows the late posts that are due by `until`, or the one named. */
  const land = (due: { readonly until: number } | { readonly id: string }) => {
    const shows = (post: (typeof pending)[number]) => ("id" in due ? post.id === due.id : post.landsBy <= due.until)
    posts.push(...pending.filter(shows))
    pending = pending.filter((post) => !shows(post))
  }

  return {
    fetch,
    answer,
    land,
    posts,
    open: () => [...calls].map(([id, call]) => ({ id, method: call.method })),
    pending: () => pending.map((post) => post.id),
  }
}
