/**
 * The legal pages live on the public site (apps/site/src/legal-pages.ts); the app only redirects to them.
 *
 * Failure modes guarded against:
 * - /privacy or /terms on the app (the URLs in the TikTok, Meta and Google portals) stop answering 301 to the site
 * - /data-deletion without a code stops redirecting, or with a code redirects instead of showing the status page
 * - the redirect drops the path, or leaves the app's own origin in the address
 * - the sign-in page links to a copy of the pages on the app instead of the site
 * - the app keeps a client-side copy that shows legal text under its own address
 */
import { expect, SIGNED_OUT, test } from "../support.ts"

const SITE = "https://site.postjr.test"

for (const path of ["/privacy", "/terms", "/data-deletion"]) {
  test(`the app's ${path} answers 301 to the site`, async ({ playwright, baseURL }) => {
    const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })
    const moved = await anonymous.get(path, { maxRedirects: 0 })
    expect(moved.status()).toBe(301)
    expect(moved.headers().location).toBe(`${SITE}${path}`)
    await anonymous.dispose()
  })
}

test("a deletion address with a code is not redirected, and the sign-in page links to the site", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const page = await context.newPage()
  const response = await page.request.get("/data-deletion?code=never-issued", { maxRedirects: 0 })
  expect(response.status()).toBe(200)

  await page.goto("/")

  for (const [name, path] of [["Privacy", "/privacy"], ["Terms", "/terms"], ["Deleting your data", "/data-deletion"]] as const) {
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("href", `${SITE}${path}`)
  }

  await context.close()
})
