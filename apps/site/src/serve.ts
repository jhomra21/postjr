/**
 * Serves apps/site/dist the way the Site Worker (Cloudflare static assets) does: clean URLs from .html files, the rules of
 * _headers and _redirects, and 404.html with a 404 status. e2e, Lighthouse and `bun run --cwd apps/site serve` share it, so what
 * they check is what the headers and redirects files say.
 */
import { createServer, type Server } from "node:http"
import { readFile } from "node:fs/promises"
import { extname, join, normalize } from "node:path"

const TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css"],
  [".js", "text/javascript"],
  [".json", "application/json"],
  [".webmanifest", "application/manifest+json"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".woff2", "font/woff2"],
  [".mp4", "video/mp4"],
  [".xml", "application/xml"],
  [".txt", "text/plain; charset=utf-8"],
])

const escapeRegExp = (text: string) => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&")

/** The rules of a _headers file: a path pattern (with * for any run of characters), then its indented header lines. */
export const headerRules = (text: string): ReadonlyArray<{ readonly match: RegExp; readonly headers: ReadonlyArray<readonly [string, string]> }> =>
  text.split(/^(?=\S)/m).flatMap((block) => {
    const [pattern, ...lines] = block.split("\n")

    if (!pattern || pattern.startsWith("#") || !pattern.startsWith("/")) return []

    const headers = lines.flatMap((line) => {
      const at = line.indexOf(":")

      return at > 0 ? [[line.slice(0, at).trim(), line.slice(at + 1).trim()] as const] : []
    })

    return [{ match: new RegExp(`^${pattern.trim().split("*").map(escapeRegExp).join(".*")}$`), headers }]
  })

const redirectRules = (text: string) =>
  new Map(
    text.split("\n").flatMap((line) => {
      const [from, to, status] = line.trim().split(/\s+/)

      return from?.startsWith("/") && to ? [[from, { to, status: Number(status ?? 301) }] as const] : []
    }),
  )

const read = (path: string) => readFile(path).catch(() => null)

export const serveDist = async (dist: string): Promise<Server> => {
  const rules = headerRules((await read(join(dist, "_headers")))?.toString("utf8") ?? "")
  const redirects = redirectRules((await read(join(dist, "_redirects")))?.toString("utf8") ?? "")

  const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://site.test").pathname)

    for (const rule of rules) if (rule.match.test(path)) for (const [name, value] of rule.headers) response.setHeader(name, value)

    const send = (status: number, location: string) => {
      response.writeHead(status, { location })
      response.end()
    }

    const redirect = redirects.get(path)

    if (redirect) return send(redirect.status, redirect.to)

    // Workers static assets answer /pricing.html and /pricing/ with a redirect to /pricing.
    if (path.endsWith(".html")) return send(308, path.replace(/(?:\/index)?\.html$/, "") || "/")

    if (path.length > 1 && path.endsWith("/")) return send(308, path.slice(0, -1))

    const base = normalize(join(dist, path))
    const candidates = extname(path) ? [base] : path === "/" ? [join(dist, "index.html")] : [`${base}.html`, join(base, "index.html")]

    for (const file of base.startsWith(dist) ? candidates : []) {
      const body = await read(file)

      if (body) {
        response.setHeader("content-type", TYPES.get(extname(file)) ?? "application/octet-stream")
        response.statusCode = 200
        response.end(body)

        return
      }
    }

    response.statusCode = 404
    response.setHeader("content-type", TYPES.get(".html")!)
    response.end((await read(join(dist, "404.html"))) ?? "Not found")
  })

  await new Promise<void>((done) => server.listen(Number(process.env.SITE_PORT ?? 0), "127.0.0.1", done))

  return server
}
