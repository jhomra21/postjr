/**
 * Builds postjr.com into apps/site/dist, which the Site Worker serves (infra/alchemy/alchemy.run.ts).
 * public/ holds the files that are copied as they are (fonts, images, video, site.css, site.js, _headers, _redirects).
 * src/pages.ts lists every page; each one is written as <path>.html around the shared header and footer, and the sitemap,
 * robots.txt and llms.txt come from the same list, so they cannot drift from the pages.
 * Run: bun run --cwd apps/site build
 */
import { createHash } from "node:crypto"
import { appendFile, cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { render } from "./src/layout.ts"
import { openApi } from "./src/api-pages.ts"
import { AGENT_CANNOT, CHATGPT_PLUGIN, NOT_YET, PRODUCT_DESCRIPTION } from "./src/facts.ts"
import { mcpTools } from "./src/mcp-tools.ts"
import { approvalSentence, liveNetworkNames } from "./src/network-pages.ts"
import { APP, CHECKED, ORIGIN, url, type Page } from "./src/page.ts"
import { pages, sourceFiles } from "./src/pages.ts"
import { PRICE } from "./src/plans.ts"
import { PLANS, TRIAL_DAYS } from "@postjr/domain/billing"

const root = fileURLToPath(new URL(".", import.meta.url))
const dist = join(root, "dist")
const all = pages()

await rm(dist, { recursive: true, force: true })

await cp(join(root, "public"), dist, { recursive: true })

/** The scripts the tool pages load: src/<name>.ts is bundled to tools/<file>. */
const TOOL_SCRIPTS = [["counter", "character-counter"], ["mastodon-limits", "mastodon-limits"], ["instances", "mastodon-instances"]] as const

await mkdir(join(dist, "tools"), { recursive: true })

for (const [source, file] of TOOL_SCRIPTS) {
  const bundle = await Bun.build({ entrypoints: [join(root, `src/${source}.ts`)], minify: true, target: "browser", naming: `${file}.js` })

  if (!bundle.success) throw new AggregateError(bundle.logs, `${source} did not bundle`)

  await writeFile(join(dist, `tools/${file}.js`), await bundle.outputs[0]!.text())
}

/** A short hash of a built file, added to its URL so a changed file is fetched again and an unchanged one is kept for good. */
const hashes = new Map<string, string>()

for (const file of ["site.css", "site.js", ...TOOL_SCRIPTS.map(([, name]) => `tools/${name}.js`)]) {
  hashes.set(file, createHash("sha256").update(await readFile(join(dist, file))).digest("hex").slice(0, 10))
}

const assetVersion = (file: string) => hashes.get(file) ?? ""

// Kept for a year: the hashed files change their URL when they change, and the fonts never change. Each is named by its exact
// path, because a _headers rule also matches a 404, and a pattern such as /fonts/* would keep a missing file's 404 for a year.
const lasting = [...hashes.keys(), ...(await readdir(join(dist, "fonts"))).map((font) => `fonts/${font}`)]

await appendFile(join(dist, "_headers"), lasting.map((file) => `/${file}\n  Cache-Control: public, max-age=31536000, immutable\n`).join(""))

const files = sourceFiles()
const commitDays = new Map<string, string>()

/**
 * The day a page's content last changed: the `updated` its page sets where the content is read by hand (the comparison pages),
 * else the day of the last commit to the file that defines it, so a change to one page's file leaves the other files' pages alone.
 * A change to a shared input (plans, facts, the layout) is not counted. CHECKED when git cannot say.
 */
const updatedOf = (page: Page) => {
  if (page.updated) return page.updated

  const file = files.get(page.path) ?? ""
  const known = commitDays.get(file)

  if (known) return known

  const day = Bun.spawnSync(["git", "log", "-1", "--format=%cs", "--", `:(top)apps/site/src/${file}`], { cwd: root }).stdout.toString().trim() || CHECKED
  commitDays.set(file, day)

  return day
}

const write = async (path: string, text: string) => {
  await mkdir(dirname(join(dist, path)), { recursive: true })
  await writeFile(join(dist, path), text)
}

for (const page of all) await write(page.path === "/" ? "index.html" : `${page.path.slice(1)}.html`, render(page, updatedOf(page), assetVersion))

const missing: Page = {
  path: "/404",
  title: "Page not found | PostJr",
  description: "This page does not exist on postjr.com.",
  main: "doc",
  crumbs: [],
  card: ["Page not found", ""],
  imageAlt: "PostJr",
  body: `<h1>Page not found</h1>
      <div class="wave" aria-hidden="true"></div>
      <p class="lede">That address does not lead anywhere on postjr.com. Try one of these.</p>
      <ul><li><a href="/">Home</a></li><li><a href="/features">Features</a></li><li><a href="/pricing">Pricing</a></li><li><a href="/agents">Connect an AI agent</a></li></ul>`,
}

// A page that does not exist is kept out of the index and names no canonical address.
await write(
  "404.html",
  render(missing, CHECKED, assetVersion)
    .replace('content="index, follow, max-image-preview:large"', 'content="noindex"')
    .replace(/\s*<link rel="canonical"[^>]*>/, "")
    .replace(/\s*<meta property="og:url"[^>]*>/, "")
    .replaceAll("/og/404.png", "/og.png")
    .replace(/\s*<script type="application\/ld\+json">.*?<\/script>/, ""),
)

await write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${all.map((page) => `  <url><loc>${url(page.path)}</loc><lastmod>${updatedOf(page)}</lastmod></url>`).join("\n")}\n</urlset>\n`,
)

await write("openapi.json", `${JSON.stringify(openApi())}\n`)

await write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`)

const list = (lines: ReadonlyArray<string>) => lines.map((line) => `- ${line}`).join("\n")

await write(
  "llms.txt",
  `# PostJr

> PostJr is ${PRODUCT_DESCRIPTION.toLowerCase()}. It schedules posts to ${liveNetworkNames()} from one calendar, by hand or through an AI agent. Three plans from ${PRICE.starter} a month (${PLANS.starter.accounts}, ${PLANS.pro.accounts} or ${PLANS.agency.accounts} accounts), ${TRIAL_DAYS} days free, card required.

## Publishes today

${liveNetworkNames({ linkedin: "LinkedIn (personal profiles)" })}.

## Awaiting approval

${approvalSentence()}

${list(NOT_YET)}

## What an agent can do

PostJr's MCP server has these tools. (reads) changes nothing, (adds) only adds or records something, (changes) can change, delete or publish.

${list(mcpTools().map((t) => `${t.name} (${t.effect}): ${t.title}`))}

What an agent cannot do:

${list(AGENT_CANNOT)}

## Pages

${all.map((page) => `- [${page.title}](${url(page.path)}): ${page.description}`).join("\n")}

## Connect an agent

- MCP server: ${APP}/mcp
- ChatGPT plugin: ${CHATGPT_PLUGIN}
- API reference: ${url("/api")}
- OpenAPI description: ${url("/openapi.json")} (live copy: ${APP}/v1/openapi.json)
`,
)

console.log(`Built ${all.length} pages into ${dist}`)
