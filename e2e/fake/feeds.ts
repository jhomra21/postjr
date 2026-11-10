/** RSS and Atom origins for feeds.spec.ts: each feed is a name whose answer the test sets, and whose requests the test reads back. No real network. */
interface Setting {
  body: string
  status: number
  contentType: string
  etag?: string
  lastModified?: string
  /** Answers 302 here instead. */
  redirect?: string
  /** Pads the body with this many bytes of comment, to pass the size cap. */
  padBytes?: number
  /** Waits this long before answering. */
  delayMs?: number
}

interface Hit {
  readonly ifNoneMatch: string | null
  readonly ifModifiedSince: string | null
  readonly at: number
}

const settings = new Map<string, Setting>()
const hits = new Map<string, Array<Hit>>()

export const feedsFake = () => ({
  reset: () => {
    settings.clear()
    hits.clear()
  },

  async handle(req: Request, url: URL) {
    const [, kind, name = ""] = url.pathname.split("/")

    if (kind === "__feed-hits") return Response.json({ hits: hits.get(name) ?? [] })

    if (req.method === "POST") {
      // SAFETY: only setFeed (e2e/feed-fixtures.ts) posts here, with a Setting's fields.
      const setting = (await req.json()) as Partial<Setting>
      settings.set(name, { body: "", status: 200, contentType: "application/rss+xml", ...setting })

      return Response.json({ ok: true })
    }

    const setting = settings.get(name)
    hits.set(name, [...(hits.get(name) ?? []), { ifNoneMatch: req.headers.get("if-none-match"), ifModifiedSince: req.headers.get("if-modified-since"), at: Date.now() }])

    if (!setting) return new Response("missing", { status: 404 })

    if (setting.delayMs) await new Promise((resolve) => setTimeout(resolve, setting.delayMs))

    if (setting.redirect) return new Response(null, { status: 302, headers: { location: setting.redirect } })
    const validators = { ...(setting.etag && { etag: setting.etag }), ...(setting.lastModified && { "last-modified": setting.lastModified }) }

    if ((setting.etag && req.headers.get("if-none-match") === setting.etag) || (setting.lastModified && req.headers.get("if-modified-since") === setting.lastModified)) {
      return new Response(null, { status: 304, headers: validators })
    }

    const body = setting.padBytes ? `${setting.body}<!--${"x".repeat(setting.padBytes)}-->` : setting.body

    return new Response(body, { status: setting.status, headers: { "content-type": setting.contentType, ...validators } })
  },
})
