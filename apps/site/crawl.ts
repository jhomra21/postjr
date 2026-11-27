/**
 * Reads every page in the live sitemap and prints, per page: status, words in <main>, links to it from other pages' <main>
 * (header, nav and footer left out), links to it from anywhere, and the page it shares the most 5-word runs with.
 * Run `bun run --cwd apps/site crawl`; docs/seo/daily.md says how the numbers are used.
 */
import { ORIGIN as SITE } from "./src/page.ts"

const strip = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "")

const linksIn = (html: string, from: string) =>
  new Set([...html.matchAll(/href="([^"#?]+)/g)].flatMap((m) => {
    const href = new URL(m[1]!, from).href.replace(/\/$/, "")

    return href.startsWith(SITE) ? [href] : []
  }))

const runs = (text: string) => {
  const words = text.split(" ")
  const set = new Set<string>()

  for (let i = 0; i + 5 <= words.length; i++) set.add(words.slice(i, i + 5).join(" "))

  return set
}

const sitemap = await (await fetch(`${SITE}/sitemap.xml`)).text()
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(/\/$/, ""))

const pages = await Promise.all(urls.map(async (url) => {
  const response = await fetch(url, { redirect: "manual" })
  const body = strip(await response.text())
  const main = (body.match(/<main[\s\S]*?<\/main>/) ?? [body])[0].replace(/<(nav|header|footer)[\s\S]*?<\/\1>/g, "")
  const text = main.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ").replace(/\s+/g, " ").trim().toLowerCase()

  return { url, status: response.status, words: text.split(" ").length, runs: runs(text), inMain: linksIn(main, url), anywhere: linksIn(body, url) }
}))

const overlap = (a: Set<string>, b: Set<string>) => {
  let shared = 0

  for (const run of a) if (b.has(run)) shared++

  return shared / Math.max(1, Math.min(a.size, b.size))
}

const rows = pages.map((page) => {
  const others = pages.filter((other) => other.url !== page.url)
  const nearest = others.map((other) => ({ url: other.url, share: overlap(page.runs, other.runs) })).sort((a, b) => b.share - a.share)[0]

  return {
    path: page.url.slice(SITE.length) || "/",
    status: page.status,
    words: page.words,
    linksInMain: others.filter((other) => other.inMain.has(page.url)).length,
    linksAnywhere: others.filter((other) => other.anywhere.has(page.url)).length,
    nearest: nearest ? `${Math.round(nearest.share * 100)}% ${nearest.url.slice(SITE.length) || "/"}` : "",
  }
})

console.table(rows.sort((a, b) => a.linksInMain - b.linksInMain))
