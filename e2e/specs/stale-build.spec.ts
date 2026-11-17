/**
 * A tab keeps its JavaScript across a deploy. When the Worker names another
 * build than the one the tab runs, the tab loads the new bundle at a safe
 * moment. The Worker's answers are rewritten here to carry a different build id.
 *
 * Failure modes guarded against:
 * - a stale tab keeps routing in the old bundle: the next navigation is a route change, not a page load
 * - a deploy that keeps serving the old bundle reloads the tab again and again
 * - a tab with an edit the server does not have (a failed save) reloads and loses it, on navigation or on return from the background
 * - a tab still processing or uploading a picked file reloads and loses it
 * - a clean stale tab ignores a return from the background
 * - the Worker names no build, or the same one, and the tab reloads anyway
 */
import type { Page } from "@playwright/test"
import { expect, test } from "../support.ts"
import { SQUARE_JPG } from "../fixtures.ts"

const BUILD = "x-postjr-build"

/** Marks the page's JavaScript; a full load clears it, a route change keeps it. */
const mark = (page: Page) => page.evaluate(() => void (document.documentElement.dataset.marked = "1"))
const marked = (page: Page) => page.evaluate(() => document.documentElement.dataset.marked === "1")

/** Every API answer from now on names `build`; the events socket is not routed, so only headers carry it. */
const serveBuild = (page: Page, build: string | undefined) =>
  page.route("**/v1/**", async (route) => {
    const response = await route.fetch()
    const { [BUILD]: _ours, ...headers } = response.headers()

    await route.fulfill({ response, headers: build === undefined ? headers : { ...headers, [BUILD]: build } })
  })

const returnToTab = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))

// An answer still being rewritten when the test ends finds its request gone, which says nothing about what was asserted.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }))

test("a stale tab loads the next destination as a page, once", async ({ page }) => {
  await serveBuild(page, "newer-build")
  await page.goto("/agenda")
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await mark(page)
  await page.getByRole("navigation").getByRole("link", { name: "History" }).click()
  await page.waitForURL("**/history")
  expect(await marked(page), "a page load clears the mark").toBe(false)
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible()
  await mark(page)
  // The deploy still serves the old bundle: the one reload for this build is spent.
  await page.getByRole("link", { name: "Agenda" }).click()
  await page.waitForURL("**/agenda")
  expect(await marked(page), "no second load for the same build").toBe(true)
  await page.screenshot({ path: test.info().outputPath("stale-navigation.png") })
})

test("a clean stale tab reloads in place when it returns from the background", async ({ page }) => {
  await serveBuild(page, "newer-build")
  await page.goto("/agenda")
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await mark(page)
  await Promise.all([page.waitForEvent("load"), returnToTab(page)])
  expect(await marked(page), "a page load clears the mark").toBe(false)
})

test("a stale tab holding an unsaved composer edit never reloads", async ({ page }) => {
  await serveBuild(page, "newer-build")
  await page.route("**/v1/posts", (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()))
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Words the server never got")
  await expect(page.getByTestId("save-state")).toHaveText("Not saved")
  await mark(page)
  await returnToTab(page)
  // Negative: a reload starts within a frame of the event; half a second outlasts it.
  await page.waitForTimeout(500)
  expect(await marked(page), "return from the background left the page alone").toBe(true)
  await page.getByRole("navigation").getByRole("link", { name: "History" }).click()
  await page.waitForURL("**/history")
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible()
  // Negative: the History page's own answers name the new build; a reload they cause starts within a frame of arriving, and the composer is gone by then.
  await page.waitForTimeout(500)
  expect(await marked(page), "navigation stayed in the page").toBe(true)
})

test("a stale tab with a file still uploading never reloads", async ({ page }) => {
  await serveBuild(page, "newer-build")
  let open!: () => void
  const opened = new Promise<void>((resolve) => (open = resolve))

  await page.route(
    (url) => url.pathname === "/v1/media",
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      await opened
      await route.fallback()
    },
  )

  await page.goto("/compose")
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await expect(page.getByTestId("media-work")).toBeVisible()
  await mark(page)
  await returnToTab(page)
  await page.waitForTimeout(500)
  expect(await marked(page), "return from the background left the page alone").toBe(true)
  await page.getByRole("navigation").getByRole("link", { name: "History" }).click()
  await page.waitForURL("**/history")
  expect(await marked(page), "navigation stayed in the page").toBe(true)
  open()
})

test("no reload when the Worker names no build", async ({ page }) => {
  await serveBuild(page, undefined)
  await page.goto("/agenda")
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await mark(page)
  await page.getByRole("navigation").getByRole("link", { name: "History" }).click()
  await page.waitForURL("**/history")
  expect(await marked(page)).toBe(true)
})
