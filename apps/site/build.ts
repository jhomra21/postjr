/**
 * Builds postjr.com into apps/site/dist, which the Site Worker serves (infra/alchemy/alchemy.run.ts).
 * public/ holds the files that are copied as they are (fonts, images, video, site.css, site.js, _headers, _redirects).
 * src/pages.ts lists every page; each one is written as <path>.html around the shared header and footer, and the sitemap,
 * robots.txt and llms.txt come from the same list, so they cannot drift from the pages.
 * Run: bun run --cwd apps/site build
 */
import { createHash } from "node:crypto"
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { render } from "./src/layout.ts"
import { liveNetworkNames } from "./src/network-pages.ts"
import { CHECKED, ORIGIN, url, type Page } from "./src/page.ts"
import { pages } from "./src/pages.ts"
import { PRICE } from "./src/plans.ts"
import { PLANS, TRIAL_DAYS } from "@postjr/domain/billing"

const root = fileURLToPath(new URL(".", import.meta.url))
const dist = join(root, "dist")
const all = pages()

await rm(dist, { recursive: true, force: true })

await cp(join(root, "public"), dist, { recursive: true })

const bundle = await Bun.build({ entrypoints: [join(root, "src/counter.ts")], minify: true, target: "browser", naming: "character-counter.js" })

if (!bundle.success) throw new AggregateError(bundle.logs, "The counter did not bundle")

await mkdir(join(dist, "tools"), { recursive: true })

await writeFile(join(dist, "tools/character-counter.js"), await bundle.outputs[0]!.text())

/** A short hash of a built file, added to its URL so a changed file is fetched again and an unchanged one is kept for good. */
const hashes = new Map<string, string>()

for (const file of ["site.css", "site.js", "tools/character-counter.js"]) {
  hashes.set(file, createHash("sha256").update(await readFile(join(dist, file))).digest("hex").slice(0, 10))
}

const assetVersion = (file: string) => hashes.get(file) ?? ""

/** The day of the last commit that touched the site or the limits it prints; today when git cannot say. */
const git = Bun.spawnSync(["git", "log", "-1", "--format=%cs", "--", "apps/site", "packages/domain/src/networks.ts"], { cwd: root })
const updated = git.stdout.toString().trim() || CHECKED

const write = async (path: string, text: string) => {
  await mkdir(dirname(join(dist, path)), { recursive: true })
  await writeFile(join(dist, path), text)
}

for (const page of all) await write(page.path === "/" ? "index.html" : `${page.path.slice(1)}.html`, render(page, updated, assetVersion))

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
  render(missing, updated, assetVersion)
    .replace('content="index, follow, max-image-preview:large"', 'content="noindex"')
    .replace(/\s*<link rel="canonical"[^>]*>/, "")
    .replace(/\s*<meta property="og:url"[^>]*>/, "")
    .replaceAll("/og/404.png", "/og.png")
    .replace(/\s*<script type="application\/ld\+json">.*?<\/script>/, ""),
)

await write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${all.map((page) => `  <url><loc>${url(page.path)}</loc><lastmod>${updated}</lastmod></url>`).join("\n")}\n</urlset>\n`,
)

await write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`)

await write(
  "llms.txt",
  `# PostJr\n\n> PostJr schedules and publishes your own posts to ${liveNetworkNames()} from one calendar, by hand or through an AI agent. Three plans from ${PRICE.starter} a month (${PLANS.starter.accounts}, ${PLANS.pro.accounts} or ${PLANS.agency.accounts} accounts), ${TRIAL_DAYS} days free.\n\n## Pages\n\n${all.map((page) => `- [${page.title}](${url(page.path)}): ${page.description}`).join("\n")}\n\n## Connect an agent\n\n- MCP server: https://app.postjr.com/mcp\n- OpenAPI description: https://app.postjr.com/v1/openapi.json\n`,
)

console.log(`Built ${all.length} pages into ${dist}`)
