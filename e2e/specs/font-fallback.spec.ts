/**
 * Fraunces and Work Sans load late on a slow connection, and until then the text is set in a fallback face. The app and
 * the site give each a fallback sized to its metrics (apps/web/src/styles.css, apps/site/public/site.css), so the swap
 * changes the letterforms but no line's width or height and nothing on the page moves. This check sets each sampled
 * element's own text in its fallback stack (its font-family without the web font) and in the web font, at its own size
 * and weight, and compares the widths. specs/layout-shift.spec.ts films the whole load.
 *
 * Failure modes, listed before the spec was written:
 * - a stack names no matched fallback, so the text starts in system-ui or Georgia at their own widths and rewraps when the web font arrives
 * - a fallback has one size for every weight, so bold text (titles, buttons) is off by the difference between the regular and bold designs
 * - a stack lists the fallback before the web font, so the web font never shows
 * - the app stops preloading its two fonts, so they are requested only once the first text is laid out
 * - Arial or Georgia is not installed (a bare Linux container): the matched faces cannot apply there, so the check is skipped, not failed
 */
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"
import { serveDist } from "../../apps/site/src/serve.ts"
import { expect, SIGNED_OUT, test } from "../support.ts"
import type { Page } from "../support.ts"

const DIST = fileURLToPath(new URL("../../apps/site/dist/", import.meta.url))

/**
 * At most this far apart, a line that fits in the web font also fits in its fallback in every sampled element. The samples are whole
 * lines and headings: a word or two ("Sign in") swings further either way, and moves only itself.
 */
const TOLERANCE = 0.03

/** Each sampled element's width in its fallback stack over its width in the web font; null when the system lacks Arial or Georgia. */
const ratios = (page: Page, selectors: ReadonlyArray<string>) =>
  page.evaluate(async (selectors) => {
    await document.fonts.ready
    const probe = document.createElement("span")
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap"
    document.body.appendChild(probe)

    const width = (font: string, family: string, text: string) => {
      probe.style.font = font
      probe.style.fontFamily = family
      probe.textContent = text

      return probe.getBoundingClientRect().width
    }

    const installed = ["Arial", "Georgia"].every((name) => width("16px serif", `"${name}", monospace`, "Mastodon limits") !== width("16px serif", "monospace", "Mastodon limits"))
    const out: Record<string, number> = {}

    for (const selector of installed ? selectors : []) {
      const element = document.querySelector(selector)

      if (!element) throw new Error(`No element matches ${selector}`)
      const style = getComputedStyle(element)
      const families = style.fontFamily.split(",").map((family) => family.trim())
      const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} serif`
      const text = (element.textContent ?? "").replace(/\s+/g, " ").trim()

      await document.fonts.load(`${style.fontWeight} ${style.fontSize} ${families[0]}`)
      out[`${selector} (${style.fontWeight} ${style.fontSize})`] = width(font, families.slice(1).join(","), text) / width(font, style.fontFamily, text)
    }

    probe.remove()

    return installed ? out : null
  }, selectors)

const expectMatched = (measured: Record<string, number> | null) => {
  test.skip(measured === null, "Arial or Georgia is not installed, so the matched fallbacks cannot apply here")

  for (const [element, ratio] of Object.entries(measured ?? {})) expect(Math.abs(ratio - 1), `${element}: fallback/web font width ${ratio.toFixed(3)}`).toBeLessThanOrEqual(TOLERANCE)
}

test("app text keeps its width when Fraunces and Work Sans replace their fallbacks", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const page = await context.newPage()

  try {
    const response = await page.goto("/")
    const html = await response!.text()
    expect(html).toContain(`<link rel="preload" href="/fonts/work-sans-latin.woff2" as="font" type="font/woff2" crossorigin`)
    expect(html).toContain(`<link rel="preload" href="/fonts/fraunces-latin.woff2" as="font" type="font/woff2" crossorigin`)
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
    // The sign-in page's own title, a label and a button: Fraunces 600, Work Sans 400 and 500.
    expectMatched(await ratios(page, ["h1", "label", "button[type=submit]"]))
  } finally {
    await context.close()
  }
})

test("site text keeps its width when Fraunces and Work Sans replace their fallbacks", async ({ browser }) => {
  const server = await serveDist(DIST)
  // SAFETY: a server listening on a port reports an AddressInfo, not a pipe path or null.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  try {
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      const context = await browser.newContext({ viewport: { width, height } })
      const page = await context.newPage()
      await page.goto(`${origin}/api`)
      expectMatched(await ratios(page, ["h1", "p.lede", "h2", "nav.bar-nav"]))
      await context.close()
    }
  } finally {
    await new Promise<void>((done) => server.close(() => done()))
  }
})
