/**
 * The session check at page load. Only an answer that says there is no session may show the sign-in page.
 *
 * Failure modes guarded against:
 * - a 429, a 5xx or no answer draws the sign-in form for a signed-in person, for a moment or for good
 * - a retry comes before the wait the server named
 * - a check that keeps failing leaves the skeleton up, or its Retry does not ask again
 * - a long wait keeps the skeleton up instead of saying the load failed
 * - a signed-out person no longer gets the sign-in page
 * - a check that fails later (on return to the tab) drops the session the page already has
 * - people behind one address use up a shared limit on the check; or exempting it frees sign-in as well
 */
import type { Route } from "@playwright/test"
import { expect, newAccount, type Page, passwordAccount, SIGNED_OUT, test } from "../support.ts"

const CHECK = "**/api/auth/get-session"

const refuse = (retryAfter: number) => (route: Route) =>
  route.fulfill({ status: 429, headers: { "x-retry-after": String(retryAfter) }, json: { message: "Too many requests. Please try again later." } })

/** Records whether the sign-in form was ever drawn, however briefly. */
const watchSignIn = async (page: Page) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector("input[type=password]")) document.documentElement.dataset.sawSignIn = ""
    }).observe(document, { subtree: true, childList: true })
  })

  return () => page.evaluate(() => "sawSignIn" in document.documentElement.dataset)
}

test("a refused check is asked again after the wait the server named, and the app opens", async ({ page }) => {
  const sawSignIn = await watchSignIn(page)
  const asked: Array<number> = []
  await page.route(CHECK, (route) => (asked.push(Date.now()) === 1 ? refuse(2)(route) : route.continue()))
  await page.goto("/agenda")
  await expect(page.getByRole("main").getByRole("heading", { name: "Agenda" })).toBeVisible()
  expect(asked).toHaveLength(2)
  expect(asked[1]! - asked[0]!).toBeGreaterThanOrEqual(2000)
  expect(await sawSignIn()).toBe(false)
})

const FAILURES: ReadonlyArray<readonly [name: string, fail: (route: Route) => Promise<void>, message: string]> = [
  ["429", refuse(1), "Something went wrong loading this."],
  ["429 with an hour to wait", refuse(3600), "Something went wrong loading this."],
  ["500", (route) => route.fulfill({ status: 500, body: "" }), "Something went wrong loading this."],
  ["no answer", (route) => route.abort("failed"), "Can't reach PostJr. Check your connection."],
]

for (const [name, fail, message] of FAILURES) {
  test(`a check that keeps failing (${name}) says so, and Retry opens the app`, async ({ page }) => {
    const sawSignIn = await watchSignIn(page)
    await page.route(CHECK, fail)
    await page.goto("/agenda")
    await expect(page.getByRole("alert")).toContainText(message)
    await page.screenshot({ path: test.info().outputPath("session-check-failed.png") })
    await page.unroute(CHECK)
    await page.getByRole("button", { name: "Retry" }).click()
    await expect(page.getByRole("main").getByRole("heading", { name: "Agenda" })).toBeVisible()
    await expect(page.getByRole("alert")).toHaveCount(0)
    expect(await sawSignIn()).toBe(false)
  })
}

test("a check that fails on return to the tab keeps the open page", async ({ page }) => {
  const sawSignIn = await watchSignIn(page)
  await page.goto("/agenda")
  const heading = page.getByRole("main").getByRole("heading", { name: "Agenda" })
  await expect(heading).toBeVisible()
  let refused = 0
  await page.route(CHECK, (route) => ((refused += 1), route.fulfill({ status: 500, body: "" })))
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  // The first ask and its three retries.
  await expect.poll(() => refused).toBe(4)
  await expect(heading).toBeVisible()
  await expect(page.getByRole("alert")).toHaveCount(0)
  expect(await sawSignIn()).toBe(false)
})

test.describe("signed out", () => {
  test.use({ storageState: SIGNED_OUT })

  test("an answer that says there is no session shows the sign-in page", async ({ page }) => {
    const answer = page.waitForResponse(CHECK)
    await page.goto("/agenda")
    expect(await (await answer).json()).toBeNull()
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible()
    await expect(page.getByRole("alert")).toHaveCount(0)
  })

  test("one address may check its session freely, and sign-in keeps its limit", async ({ request, baseURL }) => {
    const headers = { "cf-connecting-ip": "198.51.100.77", origin: baseURL! }
    const checks = await Promise.all(Array.from({ length: 130 }, () => request.get("/api/auth/get-session", { headers })))
    expect(checks.filter((r) => r.status() !== 200)).toHaveLength(0)

    const account = await passwordAccount(newAccount("nobody"), baseURL!)
    const statuses: Array<number> = []

    for (let i = 0; i < 4; i++) statuses.push((await request.post("/api/auth/sign-in/email", { data: { email: account.email, password: account.password }, headers })).status())

    expect(statuses).toEqual([401, 401, 401, 429])
  })
})