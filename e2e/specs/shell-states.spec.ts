/**
 * What the shell shows when a load fails, is slow, or has nothing to show.
 *
 * Failure modes guarded against:
 * - a failed data request leaves the page on "Loading…" or blank, with no Retry, and the sidebar skeleton pulses forever
 * - Retry does not fetch again, or an error from one page stays when the user goes to another
 * - a signed-in unknown address is an empty page with no way back
 * - the consent screen offline looks the same as stuck, or shows the browser's "Failed to fetch"
 * - the reconnect notice runs a long handle past the sidebar, or lists every broken account
 * - a slow load shows a bare "Loading…" line instead of the page's shape
 * - the command palette has no action for creating an API key
 */
import { connectVia } from "../oauth.ts"
import { expect, fakeFor, freshUser, test, unique } from "../support.ts"

const OFFLINE = "Can't reach PostJr. Check your connection."

test("a failed load says so with a Retry, stops the skeletons, and clears when the user goes elsewhere", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)
  // The live-events socket refetches when it connects, which would heal the page before Retry is clicked; only Retry may.
  await page.routeWebSocket("**/v1/events", (socket) => socket.close())
  await page.route("**/v1/**", (route) => route.abort())
  await page.goto("/accounts")
  const main = page.getByRole("main")
  await expect(main.getByRole("alert")).toContainText(OFFLINE)
  await expect(main.getByRole("button", { name: "Retry" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Calendar", exact: true })).toBeVisible()
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity).length)).toBe(0)
  await page.screenshot({ path: test.info().outputPath("load-failed.png") })

  await page.unroute("**/v1/**")
  await main.getByRole("button", { name: "Retry" }).click()
  await expect(main.getByRole("heading", { name: "Accounts" })).toBeVisible()
  // Every failed area recovers together, not just the one that was pressed.
  await expect(page.getByRole("alert")).toHaveCount(0)

  // The error belongs to the page that failed: another page loads without a Retry.
  await page.route("**/v1/**", (route) => route.abort())
  await page.goto("/accounts")
  await expect(main.getByRole("alert")).toContainText(OFFLINE)
  await page.unroute("**/v1/**")
  await page.getByRole("link", { name: "History" }).click()
  await expect(main.getByRole("heading", { name: "History" })).toBeVisible()
  await expect(main.getByRole("alert")).toHaveCount(0)
  await context.close()
})

test("the consent screen offline says it cannot reach PostJr and Retry asks again", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)
  await page.route("**/api/agent-consent**", (route) => route.abort())
  await page.goto("/agent-consent?client_id=none")
  await expect(page.getByRole("alert")).toContainText(OFFLINE)
  await page.unroute("**/api/agent-consent**")
  await page.getByRole("button", { name: "Retry" }).click()
  await expect(page.getByRole("alert")).toContainText("This connection request changed or expired.")
  await context.close()
})

test("a signed-in unknown address is a page with a way back to the Agenda", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)
  await page.goto("/does-not-exist")
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible()
  await page.getByRole("link", { name: "Go to Agenda" }).click()
  await expect(page).toHaveURL(/\/agenda$/)
  await context.close()
})

test("the reconnect notice keeps a long handle inside the sidebar and names two accounts, then counts the rest", async ({ browser, baseURL }) => {
  const { context, page, request } = await freshUser(browser, baseURL!)

  for (const [i, tag] of ["a", "b", "c"].entries()) {
    const handle = unique(`${tag.repeat(48)}${i}`)
    // A refresh token that lapses within days is what a check marks as needing a reconnect.
    await fakeFor(request, handle, { refreshTtlS: 3 * 24 * 60 * 60 })
    const id = await connectVia(request, "tiktok", handle)
    expect((await request.post(`/v1/channels/${id}/check`)).ok()).toBe(true)
  }

  await page.goto("/agenda")
  const notice = page.getByTestId("reconnect-notice")
  await expect(notice).toContainText("and 1 more need reconnecting.")
  await expect(notice.locator("strong")).toHaveCount(2)
  expect(await notice.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("reconnect-notice.png") })
  await context.close()
})

test("a slow load shows the page's shape, not a bare Loading line", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)

  await page.route("**/v1/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue()
  })

  await page.goto("/accounts")
  await expect(page.getByRole("main").locator('[data-slot="skeleton"]').first()).toBeVisible()
  await expect(page.getByText("Loading…")).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("slow-accounts.png") })
  await expect(page.getByRole("main").getByRole("heading", { name: "Accounts" })).toBeVisible()
  await context.close()
})

test("the command palette creates an API key by going to its section", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!, { width: 1440, height: 500 })
  await page.goto("/agenda")
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await page.keyboard.press("Control+k")
  await page.getByRole("combobox").fill("Create API key")
  // The unfiltered list has this option too: only the filtered list, with no other, is the one Enter acts on.
  await expect(page.getByRole("option")).toHaveCount(1)
  await expect(page.getByRole("option", { name: /Create API key/ })).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/settings\?section=developer$/)
  await expect(page.getByLabel("Key name", { exact: true })).toBeInViewport()
  await context.close()
})
