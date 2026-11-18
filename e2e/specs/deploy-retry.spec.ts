/**
 * Retries reads and lazy page-code loads during a deploy.
 *
 * Failure modes guarded against:
 * - a transient 503 or network abort on Settings or Accounts reads reaches LoadFailed instead of recovering
 * - reads that keep failing do not leave the LoadFailed message and a usable Retry button
 * - Retry leaves the page failed after the API becomes healthy
 * - a 503 write is automatically replayed and duplicated
 * - a lazy hashed chunk that fails once is not retried before showing its page
 * - a build file missing from the version that answers (a deploy still on its way) comes back as the app's page under
 *   the year-long /assets cache, so that browser never loads the real file; or a file that is there loses its cache
 * - screenshots of recovered Settings at desktop and phone widths are missing
 */
import { mkdir } from "node:fs/promises"
import { test, expect } from "../support.ts"

const isRead = (request: import("@playwright/test").Request) => request.method() === "GET"

const failApiReads = async (
  page: import("../support.ts").Page,
  failures: number,
  failure: "503" | "abort",
) => {
  let requests = 0
  await page.route("**/v1/**", async (route) => {
    if (!isRead(route.request()) || requests >= failures) return route.continue()
    requests += 1

    return failure === "abort" ? route.abort("failed") : route.fulfill({ status: 503, body: "deploying" })
  })

  return () => requests
}

for (const path of ["/settings", "/accounts"]) {
  for (const [count, failure] of [[1, "503"], [3, "503"], [1, "abort"]] as const) {
    test(`${path} recovers after ${failure === "abort" ? "a network abort" : `${count} 503 response(s)`}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      const failures = await failApiReads(page, count, failure)
      await page.goto(path)
      await expect(page.getByRole("heading", { name: path === "/settings" ? "Settings" : "Accounts" })).toBeVisible()
      await expect(page.getByRole("alert").filter({ hasText: "Something went wrong loading this." })).toHaveCount(0)
      expect(failures()).toBe(count)

      if (path === "/settings" && count === 1 && failure === "503") {
        await mkdir("results/deploy-retry", { recursive: true })
        await page.screenshot({ path: "results/deploy-retry/settings-1440.png", fullPage: true })
        await page.setViewportSize({ width: 390, height: 844 })
        await page.screenshot({ path: "results/deploy-retry/settings-390.png", fullPage: true })
      }
    })
  }
}

test("reads that keep failing show Retry, which recovers when the API is healthy", async ({ page }) => {
  const failures = new Map<string, number>()
  let healthy = false
  await page.route("**/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname

    if (!isRead(route.request()) || healthy) return route.continue()
    failures.set(path, (failures.get(path) ?? 0) + 1)

    return route.fulfill({ status: 503, body: "deploying" })
  })
  await page.goto("/settings")
  const alert = page.getByRole("main").getByRole("alert").filter({ hasText: "Something went wrong loading this." })
  await expect(alert).toBeVisible()
  await expect(alert.getByRole("button", { name: "Retry" })).toBeVisible()
  // Each read was retried before giving up; how many rounds a page makes is the runtime's choice, so only the floor is fixed.
  expect([...failures.values()].some((count) => count >= 4)).toBe(true)
  healthy = true
  await alert.getByRole("button", { name: "Retry" }).click()
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
  await expect(alert).toHaveCount(0)
})

test("the Settings passkey GET retries 503 and network failures", async ({ page }) => {
  let failures = 0
  await page.route("**/api/auth/passkey/list-user-passkeys", async (route) => {
    if (failures >= 3) return route.continue()
    failures += 1

    return failures === 2 ? route.abort("failed") : route.fulfill({ status: 503, body: "deploying" })
  })
  await page.goto("/settings?section=security")
  await expect(page.getByRole("heading", { name: "Passkeys" })).toBeVisible()
  await expect(page.getByText("No passkeys yet.")).toBeVisible()
  expect(failures).toBe(3)
})

test("a POST that answers 503 is sent once", async ({ page }) => {
  let writes = 0
  await page.route("**/v1/groups", async (route) => {
    if (route.request().method() !== "POST") return route.continue()
    writes += 1

    return route.fulfill({ status: 503, body: "deploying" })
  })
  await page.goto("/accounts")
  await page.getByRole("button", { name: "New group" }).click()
  await page.getByLabel("New group name").fill("Retry protection")
  await page.getByRole("button", { name: "Create group" }).click()
  await expect.poll(() => writes).toBe(1)
  expect(writes).toBe(1)
})

test("a transient lazy Settings chunk failure retries and opens the page", async ({ page }) => {
  await page.goto("/agenda")
  let requests = 0
  await page.route("**/assets/Settings-*.js", async (route) => {
    requests += 1

    return requests === 1 ? route.abort("failed") : route.continue()
  })
  await page.getByRole("link", { name: "Settings" }).click()
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
  await expect(page.getByRole("alert").filter({ hasText: "Something went wrong loading this." })).toHaveCount(0)
  expect(requests).toBeGreaterThanOrEqual(2)
})

test("a build file that is not there is a 404 nobody keeps; one that is there stays cached for a year", async ({ page, request }) => {
  await page.goto("/")
  const entry = await page.locator("script[type=module][src*='/assets/']").first().getAttribute("src")

  const missing = await request.get("/assets/Compose-notdeployedyet.js")

  expect(missing.status()).toBe(404)
  expect(missing.headers()["cache-control"]).toBe("no-store")
  expect(missing.headers()["content-type"] ?? "").not.toContain("text/html")

  const there = await request.get(entry!)

  expect(there.status()).toBe(200)
  expect(there.headers()["content-type"]).toContain("javascript")
  expect(there.headers()["cache-control"]).toContain("immutable")
})
