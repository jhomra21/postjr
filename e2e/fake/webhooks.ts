/**
 * A webhook receiver for webhooks.spec.ts: each name is one endpoint. It records every request it gets (the signature
 * header and the raw body, as received) and answers from a script the test sets: statuses used one per request, then a default. No real network.
 */
interface Setting {
  /** Statuses answered to the next requests, one each. */
  script: Array<number>
  /** Answered once the script is used up. */
  status: number
  /** Answers 302 here instead of the status. */
  redirect?: string
}

export interface Hit {
  readonly at: number
  readonly signature: string | null
  readonly contentType: string | null
  readonly userAgent: string | null
  readonly body: string
  readonly status: number
}

const settings = new Map<string, Setting>()
const hits = new Map<string, Array<Hit>>()

export const webhooksFake = () => ({
  reset: () => {
    settings.clear()
    hits.clear()
  },

  async handle(req: Request, url: URL) {
    const [, kind, name = ""] = url.pathname.split("/")

    if (kind === "__webhook-hits") return Response.json({ hits: hits.get(name) ?? [] })

    if (kind === "__webhook-config") {
      // SAFETY: only setReceiver (e2e/specs/webhooks.spec.ts) posts here, with a Setting's fields.
      const setting = (await req.json()) as Partial<Setting>
      settings.set(name, { script: [], status: 200, ...setting })

      return Response.json({ ok: true })
    }

    const setting = settings.get(name) ?? { script: [], status: 200 }
    const status = setting.script.shift() ?? setting.status
    const body = await req.text()

    hits.set(name, [
      ...(hits.get(name) ?? []),
      { at: Date.now(), signature: req.headers.get("postjr-signature"), contentType: req.headers.get("content-type"), userAgent: req.headers.get("user-agent"), body, status },
    ])
    settings.set(name, setting)

    if (setting.redirect) return new Response(null, { status: 302, headers: { location: setting.redirect } })

    return new Response(status === 200 ? "ok" : "no", { status })
  },
})
