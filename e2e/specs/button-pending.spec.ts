/**
 * A button that waits on the network says so: a spinner covers its label, it reads aria-busy, keeps its width, and a second press sends nothing.
 * Each case slows its request by a route delay so the busy state can be looked at.
 *
 * Failure modes guarded against:
 * - the button looks idle (no spinner, no aria-busy) while its request is out
 * - the label is swapped for a different word, so the button changes width and the row shifts
 * - a second press sends the request twice
 * - an OAuth start loses its busy state before the browser leaves, so the button looks free again
 * - the busy state outlives the request
 * - Back brings a page that left for a consent page out of the back-forward cache with its button still busy
 *
 * Frames are saved in results/ux-pass/pending/.
 */
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import type { Locator, Page } from "@playwright/test"
import { addAccounts, connectFake, expect, OWNER, workspaceState, SIGNED_OUT, test, unique } from "../support.ts"

const out = fileURLToPath(new URL("../results/ux-pass/pending/", import.meta.url))
const HOLD_MS = 1500

/** Holds every request the filter accepts for HOLD_MS before it goes on, and counts them. */
const slow = async (page: Page, accepts: (method: string, path: string) => boolean) => {
  const seen: Array<string> = []

  await page.route("**/*", async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())

    if (!accepts(request.method(), pathname)) return route.continue()
    seen.push(`${request.method()} ${pathname}`)
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS))
    await route.continue().catch(() => undefined)
  })

  return seen
}

/** The button is busy with a spinner and its own width; the frame is saved. */
const expectBusy = async (page: Page, button: Locator, width: number, name: string) => {
  await expect(button).toHaveAttribute("aria-busy", "true")
  await expect(button.locator("[data-slot=spinner]")).toBeVisible()
  await expect(button).toBeDisabled()
  expect(Math.abs((await button.boundingBox())!.width - width), "the button keeps its width").toBeLessThan(1)
  mkdirSync(out, { recursive: true })
  await page.screenshot({ path: `${out}${name}.png` })
}

test("Publish now shows a spinner on the button that was pressed, and only that one, until the post is sent", async ({ page, request }) => {
  const handle = unique("pend")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Pending post")
  await addAccounts(page, handle)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const publish = page.getByRole("button", { name: "Post now", exact: true })
  const draft = page.getByRole("button", { name: "Save draft" })
  const width = (await publish.boundingBox())!.width
  const writes = await slow(page, (method, path) => method !== "GET" && path.startsWith("/v1/posts"))
  await publish.click()
  await expectBusy(page, publish, width, "publish")
  await expect(draft, "Save draft waits without a spinner").toBeDisabled()
  await expect(draft.locator("[data-slot=spinner]")).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toBeVisible({ timeout: 15_000 })
  expect(writes, "one send, however long it took").toHaveLength(1)
})

test("Save draft shows its own spinner while it saves", async ({ page, request }) => {
  const handle = unique("pend")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Pending draft")
  await addAccounts(page, handle)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const draft = page.getByRole("button", { name: "Save draft" })
  const width = (await draft.boundingBox())!.width
  await slow(page, (method, path) => method !== "GET" && path.startsWith("/v1/posts"))
  await page.getByLabel("Text", { exact: true }).fill("Pending draft, edited")
  await draft.click()
  await expectBusy(page, draft, width, "draft")
})

test("Connect test channel shows a spinner while the account is added", async ({ page }) => {
  await page.goto("/accounts")
  await page.getByRole("button", { name: "Add account" }).click()
  const sheet = page.getByRole("dialog", { name: "Add account" })
  await sheet.getByRole("button", { name: "Test network", exact: true }).click()
  await sheet.getByLabel("Test handle").fill(unique("pend"))
  const connect = sheet.getByRole("button", { name: "Connect test channel" })
  const width = (await connect.boundingBox())!.width
  await slow(page, (method, path) => method === "POST" && path.startsWith("/v1/channels"))
  await connect.click()
  await expectBusy(page, connect, width, "connect")
  await expect(sheet).toBeHidden({ timeout: 15_000 })
})

test("an OAuth network's Connect button keeps its spinner while the browser is on its way", async ({ page, request }) => {
  // The Add an account column appears beside the connected accounts, so the workspace needs one.
  await connectFake(request, unique("oauth"))
  await page.goto("/accounts")
  const connect = page.getByTestId("addable").filter({ hasText: "X" }).getByRole("button", { name: "Connect X" })
  const width = (await connect.boundingBox())!.width
  const calls = await slow(page, (method, path) => method !== "GET" && path.startsWith("/v1/channels"))
  await connect.click()
  await expectBusy(page, connect, width, "oauth")
  expect(calls.length).toBeGreaterThan(0)
})

test("Back from a consent page brings the Connect button back free", async ({ page, request }) => {
  await connectFake(request, unique("bfcache"))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/accounts")
  // Playwright's Chromium has no back-forward cache. The start answers with an address that goes nowhere, so the page stays as it was left
  // (the button on its way out), then gets the event the browser sends when Back brings a cached page back.
  await page.route("**/v1/channels/**", (route) => (route.request().method() === "GET" ? route.fallback() : route.fulfill({ json: { url: "javascript:void 0" } })))
  const connect = page.getByTestId("addable").filter({ hasText: "X" }).getByRole("button", { name: "Connect X" })
  await connect.click()
  await expect(connect).toHaveAttribute("aria-busy", "true")
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })))
  await expect(connect).not.toHaveAttribute("aria-busy", "true")
  await expect(connect).toBeEnabled()
})

test("Sign in shows a spinner while the password is checked", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const page = await context.newPage()
  await page.goto("/")
  await page.getByLabel("Email").fill(OWNER.email)
  await page.getByLabel("Password").fill(OWNER.password)
  const signIn = page.getByRole("button", { name: "Sign in", exact: true })
  const width = (await signIn.boundingBox())!.width
  const calls = await slow(page, (method, path) => method === "POST" && path.startsWith("/api/auth/sign-in"))
  await signIn.click()
  await expectBusy(page, signIn, width, "sign-in")
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible({ timeout: 15_000 })
  expect(calls, "one request, however long it took").toHaveLength(1)
  await context.close()
})

test("the busy spinner stands still under reduced motion", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), reducedMotion: "reduce" })
  const page = await context.newPage()
  await page.goto("/accounts")
  await page.getByRole("button", { name: "Add account" }).click()
  const sheet = page.getByRole("dialog", { name: "Add account" })
  await sheet.getByRole("button", { name: "Test network", exact: true }).click()
  await sheet.getByLabel("Test handle").fill(unique("pend"))
  await slow(page, (method, path) => method === "POST" && path.startsWith("/v1/channels"))
  await sheet.getByRole("button", { name: "Connect test channel" }).click()
  const spinner = sheet.locator("[data-slot=spinner]")
  await expect(spinner).toBeVisible()
  expect(await spinner.evaluate((el) => getComputedStyle(el).animationName)).toBe("none")
  await context.close()
})
