/* oxlint-disable anti-slop/no-unsafe-dictionary-type, anti-slop/no-runtime-typeof, anti-slop/no-unknown-parameters, anti-slop/require-safety-comment-for-type-assertion -- parses a JSON document from a server the visitor types; each field is checked for its type before use, and the result is shown as text only */
import { MASTODON_DEFAULTS } from "@postjr/domain/networks"

/**
 * The server-limits lookup: the browser asks the server the person typed for its public instance document and shows the limits in it.
 * PostJr is not in the path, so nothing typed here reaches PostJr. The request is allowed by this page's own Content-Security-Policy (public/_headers).
 */
const form = document.querySelector<HTMLFormElement>("#lookup")
const input = document.querySelector<HTMLInputElement>("#server")
const status = document.querySelector<HTMLElement>("#status")
const result = document.querySelector<HTMLElement>("#result")

interface Instance {
  readonly source: string
  readonly title: string
  readonly version: string
  readonly chars: number | null
  readonly media: number | null
  readonly url: number | null
  readonly imageBytes: number | null
  readonly videoBytes: number | null
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)

const text = (value: unknown) => (typeof value === "string" ? value : "")

/** A host from what was typed: a bare name, an address with https://, or a handle such as @name@server. Null when it cannot be one. */
const hostOf = (raw: string): string | null => {
  const typed = raw.trim().replace(/^@?[^@\s/]+@(?=[^@\s]+$)/, "")

  try {
    const url = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`)

    return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password ? url.host : null
  } catch {
    return null
  }
}

/** Reads the limits out of an instance document. v2 and v1 share the configuration block; some servers report the length as max_toot_chars. */
const read = (source: string, body: unknown): Instance | null => {
  if (!isRecord(body)) return null

  const config = isRecord(body.configuration) ? body.configuration : {}
  const statuses = isRecord(config.statuses) ? config.statuses : {}
  const media = isRecord(config.media_attachments) ? config.media_attachments : {}

  const found: Instance = {
    source,
    title: text(body.title),
    version: text(body.version),
    chars: num(statuses.max_characters) ?? num(body.max_toot_chars),
    media: num(statuses.max_media_attachments) ?? num(body.max_media_attachments),
    url: num(statuses.characters_reserved_per_url),
    imageBytes: num(media.image_size_limit),
    videoBytes: num(media.video_size_limit),
  }

  // A document that names no limit and no server is not a Mastodon instance document.
  return found.title || found.version || [found.chars, found.media, found.url, found.imageBytes, found.videoBytes].some((value) => value !== null) ? found : null
}

const fetchJson = async (host: string, path: string) => {
  const response = await fetch(`https://${host}${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) })

  return response.ok ? ((await response.json()) as unknown) : null
}

const size = (bytes: number) => (bytes >= 1_048_576 ? `${+(bytes / 1_048_576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`)

const say = (message: string, problem = false) => {
  if (!status) return

  status.textContent = message
  status.classList.toggle("over", problem)
}

const row = (label: string, value: string) => {
  const tr = document.createElement("tr")
  const th = document.createElement("th")
  const td = document.createElement("td")

  th.scope = "row"
  th.textContent = label
  td.textContent = value
  tr.appendChild(th)
  tr.appendChild(td)

  return tr
}

const show = (host: string, found: Instance) => {
  if (!result) return

  const reported = (value: number | null, fallback: number, format: (n: number) => string) => (value === null ? "Not reported" : format(value) + (value === fallback ? " (Mastodon's default)" : ""))
  const body = result.querySelector("tbody")

  if (!body) return

  body.replaceChildren(
    row("Post length", reported(found.chars, MASTODON_DEFAULTS.maxChars, (n) => `${n.toLocaleString("en")} characters`)),
    row("Images or videos per post", reported(found.media, MASTODON_DEFAULTS.maxImages, (n) => String(n))),
    row("Characters a link counts for", reported(found.url, MASTODON_DEFAULTS.urlLength, (n) => String(n))),
    row("Image file size", reported(found.imageBytes, MASTODON_DEFAULTS.imageBytes, size)),
    row("Video file size", reported(found.videoBytes, MASTODON_DEFAULTS.videoBytes, size)),
    row("Server and software", [found.title, found.version].filter(Boolean).join(", ") || "Not reported"),
    row("Read from", `https://${host}${found.source}`),
  )

  result.hidden = false
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault()

  if (!input || !result) return

  const host = hostOf(input.value)

  result.hidden = true

  if (!host) return say("Type a server address such as example.social. It must be a name with a dot, reached over https.", true)

  say(`Asking ${host}...`)

  try {
    const found = read("/api/v2/instance", await fetchJson(host, "/api/v2/instance")) ?? read("/api/v1/instance", await fetchJson(host, "/api/v1/instance"))

    if (!found) return say(`${host} answered, but not with a Mastodon instance document. It may run other software, or hide it.`, true)

    say(`Limits read from ${host}.`)
    show(host, found)
  } catch {
    say(`Your browser could not read ${host}. The address may be wrong, the server may be down, or it may not let other websites read its public data (CORS). Mastodon allows that by default; some servers turn it off. The server's own About page lists the same limits.`, true)
  }
})
