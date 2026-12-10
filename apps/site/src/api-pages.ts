/* oxlint-disable anti-slop/no-unsafe-dictionary-type, anti-slop/no-known-value-widening, anti-slop/no-runtime-typeof, anti-slop/no-unknown-parameters, anti-slop/require-safety-comment-for-type-assertion -- reads the generated OpenAPI JSON, whose schemas are open JSON by definition; every value is checked by isSchema/kind before use and the output is only escaped text */
import { openApiDocument } from "@postjr/domain/openapi"
import { APP, ORIGIN, type Page } from "./page.ts"
import { esc } from "./layout.ts"

type Schema = { readonly [key: string]: unknown }

interface Parameter {
  readonly name: string
  readonly in: string
  readonly required?: boolean
  readonly schema?: Schema
}

interface Operation {
  readonly tags?: ReadonlyArray<string>
  readonly operationId?: string
  readonly summary?: string
  readonly description?: string
  readonly parameters?: ReadonlyArray<Parameter>
  readonly requestBody?: { readonly content?: { readonly "application/json"?: { readonly schema?: Schema } } }
  readonly responses?: Readonly<Record<string, unknown>>
}

const METHODS = ["get", "post", "put", "patch", "delete"] as const

const TAGS: Readonly<Record<string, string>> = {
  system: "System",
  account: "Account and API keys",
  support: "Support",
  billing: "Billing",
  channels: "Accounts",
  groups: "Groups",
  feeds: "Feeds",
  webhooks: "Webhooks",
  media: "Media",
  posts: "Posts",
  reviews: "Client review",
  reviewPublic: "Client review pages (no sign-in)",
  publications: "Publications",
  analytics: "Analytics",
  series: "Repeating posts",
}

const isSchema = (value: unknown): value is Schema => typeof value === "object" && value !== null && !Array.isArray(value)

/** A schema in a few words: its type, the values of an enum, "list of ...", or the alternatives of a union. */
const kind = (schema: unknown): string => {
  if (!isSchema(schema)) return ""

  if (Array.isArray(schema.enum)) return schema.enum.map(String).join(" | ")

  if (Array.isArray(schema.anyOf)) return [...new Set(schema.anyOf.map(kind).filter(Boolean))].join(" or ")

  if (schema.type === "array") return `list of ${kind(schema.items) || "values"}`

  return typeof schema.type === "string" ? schema.type : ""
}

/** Text with `code` spans and paragraphs, as the descriptions write them. */
const prose = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${esc(paragraph.trim()).replace(/`([^`]+)`/g, "<code>$1</code>")}</p>`)
    .join("")

const firstSentence = (text: string) => (text.length > 240 ? `${text.slice(0, 237)}...` : text)

const fieldRows = (schema: Schema | undefined) => {
  const properties = isSchema(schema?.properties) ? schema.properties : {}
  const required = new Set(Array.isArray(schema?.required) ? schema.required.map(String) : [])

  return Object.entries(properties)
    .map(([name, property]) => {
      const note = isSchema(property) && typeof property.description === "string" ? firstSentence(property.description) : ""

      return `<tr><th scope="row"><code>${esc(name)}</code></th><td>${esc(kind(property))}</td><td>${required.has(name) ? "Yes" : "No"}</td><td>${esc(note)}</td></tr>`
    })
    .join("")
}

const table = (caption: string, head: ReadonlyArray<string>, rows: string) =>
  rows ? `<div class="table-wrap"><table><caption class="sr-only">${esc(caption)}</caption><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>` : ""

const operation = (method: string, path: string, op: Operation) => {
  const params = (op.parameters ?? []).map((p) => `<tr><th scope="row"><code>${esc(p.name)}</code></th><td>${esc(p.in)}</td><td>${p.required ? "Yes" : "No"}</td><td>${esc(kind(p.schema))}</td></tr>`).join("")
  const body = op.requestBody?.content?.["application/json"]?.schema
  const codes = Object.keys(op.responses ?? {}).join(", ")

  return `<section aria-labelledby="${esc(op.operationId ?? path)}">
        <h3 id="${esc(op.operationId ?? path)}">${esc(op.summary ?? `${method.toUpperCase()} ${path}`)}</h3>
        <p><code>${method.toUpperCase()} ${esc(path)}</code></p>
        ${op.description ? prose(op.description) : ""}
        ${table(`Parameters of ${method.toUpperCase()} ${path}`, ["Parameter", "In", "Required", "Type"], params)}
        ${table(`Body of ${method.toUpperCase()} ${path}`, ["Field", "Type", "Required", "What it is"], fieldRows(body))}
        ${codes ? `<p>Answers: ${esc(codes)}.</p>` : ""}
      </section>`
}

let cached: ReturnType<typeof openApiDocument> | undefined

/** The document the Worker serves at /v1/openapi.json, built once per run. */
export const openApi = () => (cached ??= openApiDocument())

/** The API reference, read out of the OpenAPI document at build time so it cannot drift from the API. */
export const apiPage = (): Page => {
  const doc = openApi()

  const groups = new Map<string, Array<string>>()

  for (const [path, item] of Object.entries(doc.paths)) {
    for (const method of METHODS) {
      const op = (item as Partial<Record<(typeof METHODS)[number], Operation>>)[method]

      if (!op) continue

      const tag = op.tags?.[0] ?? "system"
      groups.set(tag, [...(groups.get(tag) ?? []), operation(method, path, op)])
    }
  }

  const tags = doc.tags?.map((t) => t.name).filter((name) => groups.has(name)) ?? [...groups.keys()]

  return {
    path: "/api",
    title: "PostJr API Reference: REST Endpoints and OpenAPI",
    description: "Reference for PostJr's REST API: every endpoint with its parameters, body fields and limits, read from the OpenAPI document the server publishes. Bearer API key.",
    main: "doc doc-wide",
    crumbs: [["AI agents", "/agents"]],
    card: ["PostJr API reference", "Every endpoint, from the OpenAPI document."],
    imageAlt: "PostJr API reference",
    nodes: [{ "@type": "WebAPI", name: "PostJr REST API", url: `${APP}/v1`, documentation: `${ORIGIN}/api`, description: "REST API for scheduling and publishing social posts, described by an OpenAPI document.", provider: { "@id": `${ORIGIN}/#org` } }],
    body: `<h1>PostJr API reference</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">PostJr's web app, <a href="/cli">command line</a> and MCP server all call this one REST API. It describes itself in an OpenAPI document, and this page is built from that document. To compare it with other schedulers' APIs, read the <a href="/best/social-media-scheduler-api">best social media schedulers with an API</a>.</p>

      <section aria-labelledby="start">
        <h2 id="start">Start here</h2>
        <ul>
          <li>Base address: <code>${APP}/v1</code>.</li>
          <li>Send an API key from Settings as a bearer token: <code>Authorization: Bearer $POSTJR_API_KEY</code>. A few endpoints answer only a signed-in browser session, and their descriptions say so.</li>
          <li>The OpenAPI document: <a href="/openapi.json">/openapi.json</a> on this site, or live at <a href="${APP}/v1/openapi.json">${APP}/v1/openapi.json</a>.</li>
          <li>Using an agent instead? See the <a href="/agents">AI agents page</a>, which lists every MCP tool.</li>
        </ul>
        ${prose(doc.info.description ?? "")}
        <p>Endpoint groups: ${tags.map((tag) => `<a href="#group-${esc(tag)}">${esc(TAGS[tag] ?? tag)}</a>`).join(", ")}.</p>
      </section>

      ${tags
        .map(
          (tag) => `<section aria-labelledby="group-${esc(tag)}">
        <h2 id="group-${esc(tag)}">${esc(TAGS[tag] ?? tag)}</h2>
        ${groups.get(tag)!.join("\n        ")}
      </section>`,
        )
        .join("\n      ")}`,
  }
}
