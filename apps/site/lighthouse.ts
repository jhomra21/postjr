/**
 * Runs Lighthouse (mobile preset, simulated slow 4G, which is its default) on every page of the built site, served locally,
 * and writes the scores to e2e/results/seo/lighthouse.md and lighthouse.json.
 * A page under 95 for performance or under 100 for SEO fails the run.
 * Run: bun run --cwd apps/site build && bun run --cwd apps/site lighthouse
 */
import { chromium } from "@playwright/test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"
import { serveDist } from "./src/serve.ts"
import { pages } from "./src/pages.ts"

const dist = fileURLToPath(new URL("dist/", import.meta.url))
const out = fileURLToPath(new URL("../../e2e/results/seo/", import.meta.url))

await mkdir(out, { recursive: true })

const server = await serveDist(dist)

// SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

const env = { ...process.env, CHROME_PATH: chromium.executablePath() }

interface Scores {
  readonly path: string
  readonly performance: number
  readonly accessibility: number
  readonly bestPractices: number
  readonly seo: number
  readonly lcp: string
  readonly cls: string
  readonly tbt: string
}

const results: Array<Scores> = []

for (const page of pages()) {
  const file = `${out}lh-${page.path === "/" ? "home" : page.path.slice(1).replaceAll("/", "-")}.json`

  // Not spawnSync: this process serves the site to the browser Lighthouse starts, so it must stay free to answer.
  const run = Bun.spawn(
    ["bunx", "lighthouse", `${origin}${page.path}`, "--output=json", `--output-path=${file}`, "--only-categories=performance,accessibility,best-practices,seo", "--chrome-flags=--headless=new --no-sandbox", "--quiet"],
    { env, cwd: fileURLToPath(new URL(".", import.meta.url)), stderr: "pipe" },
  )

  if ((await run.exited) !== 0) throw new Error(`Lighthouse failed on ${page.path}: ${await new Response(run.stderr).text()}`)

  const report = JSON.parse(await readFile(file, "utf8"))
  const score = (id: string): number => Math.round(report.categories[id].score * 100)

  results.push({
    path: page.path,
    performance: score("performance"),
    accessibility: score("accessibility"),
    bestPractices: score("best-practices"),
    seo: score("seo"),
    lcp: report.audits["largest-contentful-paint"].displayValue,
    cls: report.audits["cumulative-layout-shift"].displayValue,
    tbt: report.audits["total-blocking-time"].displayValue,
  })

  console.log(results.at(-1))
}

server.close()

const table = [
  "| Page | Performance | Accessibility | Best practices | SEO | LCP | CLS | TBT |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ...results.map((r) => `| ${r.path} | ${r.performance} | ${r.accessibility} | ${r.bestPractices} | ${r.seo} | ${r.lcp} | ${r.cls} | ${r.tbt} |`),
].join("\n")

await writeFile(`${out}lighthouse.md`, `${table}\n`)

await writeFile(`${out}lighthouse.json`, `${JSON.stringify(results, null, 2)}\n`)

console.log(table)

const failing = results.filter((r) => r.performance < 95 || r.seo < 100)

if (failing.length > 0) {
  console.error(`Below the bar: ${failing.map((r) => r.path).join(", ")}`)
  process.exit(1)
}
