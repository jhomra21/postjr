/**
 * Tells IndexNow (Bing, Yandex, Seznam, Naver and others) that the pages in the live sitemap changed. Run after a site deploy:
 * `bun run --cwd apps/site indexnow`. The key is public by design: IndexNow checks it at https://postjr.com/<key>.txt (public/).
 */
import { ORIGIN } from "./src/page.ts"

const KEY = "0e7e050002c74c708cc4cde714dfcf95"

const sitemap = await fetch(`${ORIGIN}/sitemap.xml`).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`sitemap: ${r.status}`))))
const urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
const keyFile = await fetch(`${ORIGIN}/${KEY}.txt`).then((r) => r.text())

if (keyFile.trim() !== KEY) throw new Error(`${ORIGIN}/${KEY}.txt does not serve the key; deploy the site first`)

const res = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: new URL(ORIGIN).host, key: KEY, keyLocation: `${ORIGIN}/${KEY}.txt`, urlList }),
})

console.log(`IndexNow: ${res.status} for ${urlList.length} URLs`)

if (!res.ok) throw new Error(await res.text())
