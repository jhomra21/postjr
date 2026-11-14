/**
 * Captures a public post of each network (its own embed or public page) at 1440 and 390 as the target for the
 * composer's previews, and writes the computed typography of what it can reach to
 * e2e/results/previews-v4/reference/<network>-<width>.png and measurements.json.
 *
 *   bun e2e/previews-reference.ts [network ...]
 *
 * Failure modes: a page asks for a login (the shot shows the wall; the network is marked blocked in the receipt),
 * a post is deleted (the shot is an error page; pick another URL), a cookie banner covers the post (dismissed
 * when its button is found), the embed is a cross-origin iframe (measured inside its frame).
 */
import { chromium, type Frame, type Page } from "@playwright/test"
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const OUT = fileURLToPath(new URL("./results/previews-v4/reference/", import.meta.url))
const WIDTHS = [1440, 390] as const

interface Target {
  readonly url: string
  /** The element that is the post, measured and cropped to. */
  readonly post: string
  /** Named parts to measure, as selectors inside the post. */
  readonly parts: Readonly<Record<string, string>>
}

const TARGETS = {
  x: { url: "https://platform.twitter.com/embed/Tweet.html?id=20&theme=light&hideThread=true", post: "article", parts: { name: "[data-testid=User-Name] span", text: "[data-testid=tweetText]", time: "time", avatar: "[data-testid^=UserAvatar] img" } },
  bluesky: { url: "https://bsky.app/profile/bsky.app/post/3n22yg6lg2k2f", post: "[data-testid^=postThreadItem]", parts: { name: "a[href='/profile/bsky.app'] span", text: "[data-testid=postText]", avatar: "img" } },
  mastodon: { url: "https://mastodon.social/@Mastodon/116929144390213579", post: ".detailed-status, .status", parts: { name: ".display-name__html", handle: ".display-name__account", text: ".status__content__text", avatar: ".account__avatar" } },
  threads: { url: "https://www.threads.com/@zuck/post/C8Uw0S3SQQh", post: "body", parts: {} },
  instagram: { url: "https://www.instagram.com/p/CuE2WNQs6vH/embed/captioned/", post: ".Embed, body", parts: {} },
  linkedin: { url: "https://www.linkedin.com/embed/feed/update/urn:li:share:6898694772484112384", post: "body", parts: {} },
  tiktok: { url: "https://www.tiktok.com/embed/v2/6718335390845095173", post: "body", parts: {} },
} satisfies Record<string, Target>

const measure = (root: ParentNode, parts: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(parts).flatMap(([name, selector]) => {
      const el = root.querySelector(selector)

      if (!el) return []

      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()

      return [[name, { family: s.fontFamily, size: s.fontSize, weight: s.fontWeight, lineHeight: s.lineHeight, color: s.color, letterSpacing: s.letterSpacing, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 }]]
    }),
  )

/** Every distinct text style on the page with a sample, and every image or svg with its box: the numbers a mock is built from. */
const dump = (root: Document) => {
  const seen = new Map<string, { sample: string; count: number; top: number; left: number }>()
  const boxes: Array<{ tag: string; label: string; w: number; h: number; left: number; top: number; radius: string }> = []

  for (const el of Array.from(root.querySelectorAll("body *"))) {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent ?? "").join("").trim()

    if (own && r.width > 0 && r.height > 0) {
      const key = [s.fontFamily.split(",")[0], s.fontSize, s.fontWeight, s.lineHeight, s.color].join(" | ")
      const prev = seen.get(key)
      seen.set(key, { sample: prev?.sample ?? own.slice(0, 40), count: (prev?.count ?? 0) + 1, top: Math.round(prev?.top ?? r.top), left: Math.round(prev?.left ?? r.left) })
    }

    if (["IMG", "SVG", "VIDEO", "CANVAS"].includes(el.tagName.toUpperCase()) && r.width > 8) boxes.push({ tag: el.tagName, label: (el.getAttribute("aria-label") ?? el.getAttribute("alt") ?? "").slice(0, 24), w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left), top: Math.round(r.top), radius: s.borderRadius })
  }

  return { styles: Array.from(seen, ([style, v]) => ({ style, ...v })), boxes: boxes.slice(0, 40) }
}

const frameWithPost = async (page: Page, selector: string): Promise<Frame> => {
  for (const frame of page.frames()) if ((await frame.locator(selector).count()) > 0) return frame

  return page.mainFrame()
}

const only = process.argv.slice(2)
const browser = await chromium.launch()
const receipt = new Map<string, object>()

mkdirSync(OUT, { recursive: true })

for (const [network, target] of Object.entries<Target>(TARGETS)) {
  if (only.length > 0 && !only.includes(network)) continue

  for (const width of WIDTHS) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, deviceScaleFactor: 2, locale: "en-US", userAgent: width < 768 ? undefined : undefined })
    const page = await context.newPage()

    try {
      await page.goto(target.url, { waitUntil: "load", timeout: 45_000 })
      await page.waitForTimeout(5000)
      await page.getByRole("button", { name: /^(Accept|Allow|Decline optional|Reject)/i }).first().click({ timeout: 1500 }).catch(() => undefined)
      const frame = await frameWithPost(page, target.post)
      const numbers = await frame.evaluate(`(${measure.toString()})(document, ${JSON.stringify(target.parts)})`)
      const all = await frame.evaluate(`(${dump.toString()})(document)`)
      receipt.set(`${network}-${width}`, { url: target.url, title: await page.title(), numbers, all })
      const post = frame.locator(target.post).first()
      await ((await post.count()) > 0 && target.post !== "body" ? post : page).screenshot({ path: `${OUT}${network}-${width}.png` })
    } catch (error) {
      receipt.set(`${network}-${width}`, { url: target.url, error: String(error).slice(0, 300) })
      await page.screenshot({ path: `${OUT}${network}-${width}.png` }).catch(() => undefined)
    }

    await context.close()
  }
}

await browser.close()

writeFileSync(`${OUT}measurements${only.length > 0 ? `-${only.join("-")}` : ""}.json`, `${JSON.stringify(Object.fromEntries(receipt), null, 2)}\n`)

console.log(JSON.stringify(Object.fromEntries(receipt), null, 2))
