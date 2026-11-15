/**
 * The sign-in buttons carry an icon, and the icon gives way to the spinner and back without the button moving.
 *
 * Failure modes guarded against:
 * - a provider button has no mark, or Google's mark loses its colours
 * - the spinner and the icon show together, or the spinner sits somewhere other than the icon's place
 * - the button changes width (or the label moves) between idle and busy
 * - the icon does not come back after a refused password or a refused provider start
 * - another sign-in button stays pressable while one is in flight
 * - an OAuth button frees itself before the browser leaves, or stays busy after Back brings the page again
 *
 * Health is patched to offer GitHub and Google, which the local instance has no keys for. Frames: results/sign-in-icons/.
 */
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import type { Browser, Locator, Page } from "@playwright/test"
import { expect, OWNER, SIGNED_OUT, test } from "../support.ts"

const out = fileURLToPath(new URL("../results/sign-in-icons/", import.meta.url))
const HOLD_MS = 1500

const openSignIn = async (browser: Browser, baseURL: string, ip: string, width = 1440) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": ip }, viewport: { width, height: 900 } })
  const page = await context.newPage()

  await page.route("**/v1/health", async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    await route.fulfill({ response, json: { ...body, signIn: { github: true, google: true } } })
  })

  await page.goto("/")
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()

  return { context, page }
}

const holdPost = (page: Page, path: string, fulfill?: Parameters<Page["route"]>[1]) =>
  page.route(`**${path}`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS))

    if (fulfill) return fulfill(route, route.request())
    await route.continue().catch(() => undefined)
  })

const shot = async (page: Page, name: string) => {
  mkdirSync(out, { recursive: true })
  await page.screenshot({ path: `${out}${name}.png` })
}

/** The icon slot holds exactly one mark: the icon when idle, the spinner when busy. */
const expectSlot = async (button: Locator, busy: boolean) => {
  const slot = button.locator("[data-slot=button-icon]")
  await expect(slot.locator("[data-slot=spinner]")).toHaveCount(busy ? 1 : 0)
  await expect(slot.locator("svg")).toHaveCount(1)

  if (busy) await expect(button).toHaveAttribute("aria-busy", "true")
  else await expect(button).not.toHaveAttribute("aria-busy", "true")
}

const labelBox = async (button: Locator) => (await button.locator("[data-slot=button-icon]").boundingBox())!

test("each sign-in button shows its icon, and the provider marks are the real ones", async ({ browser, baseURL }) => {
  const { context, page } = await openSignIn(browser, baseURL!, "192.0.2.81")

  for (const name of ["Sign in", "Sign in with a passkey", "GitHub", "Google"]) {
    const button = page.getByRole("button", { name, exact: true })
    await expectSlot(button, false)
    const box = await button.locator("[data-slot=button-icon]").boundingBox()
    expect(box!.width).toBe(16)
    expect(box!.height).toBe(16)
  }

  await expect(page.locator("[data-provider=github] path")).toHaveAttribute("fill", "currentColor")
  const fills = await page.locator("[data-provider=google] path").evaluateAll((paths) => paths.map((path) => path.getAttribute("fill")))
  expect(fills).toEqual(["#4285F4", "#34A853", "#FBBC05", "#EA4335"])
  await shot(page, "1440-idle")
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, "390-idle")
  await context.close()
})

test("pressing Sign in swaps the icon for the spinner in place, then a wrong password brings the icon back", async ({ browser, baseURL }) => {
  const { context, page } = await openSignIn(browser, baseURL!, "192.0.2.82")
  await page.getByLabel("Email").fill(OWNER.email)
  await page.getByLabel("Password").fill("a wrong password")
  const signIn = page.getByRole("button", { name: "Sign in", exact: true })
  const github = page.getByRole("button", { name: "GitHub", exact: true })
  const before = (await signIn.boundingBox())!
  const slotBefore = await labelBox(signIn)
  await holdPost(page, "/api/auth/sign-in/email")
  await signIn.click()
  await expectSlot(signIn, true)
  await expect(signIn).toBeDisabled()
  await expect(github, "the other buttons wait").toBeDisabled()
  await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeDisabled()
  const after = (await signIn.boundingBox())!
  expect(Math.abs(after.width - before.width)).toBeLessThan(1)
  expect(Math.abs(after.height - before.height)).toBeLessThan(1)
  const slotAfter = await labelBox(signIn)
  expect(Math.abs(slotAfter.x - slotBefore.x) + Math.abs(slotAfter.y - slotBefore.y), "the spinner sits where the icon was").toBeLessThan(1)
  await shot(page, "1440-pending")
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, "390-pending")
  await expect(page.getByRole("alert")).toHaveText("Invalid email or password", { timeout: 15_000 })
  await expectSlot(signIn, false)
  await expect(signIn).toBeEnabled()
  await expect(github).toBeEnabled()
  await context.close()
})

test("an OAuth button stays busy until the page leaves, and is free again after Back", async ({ browser, baseURL }) => {
  const { context, page } = await openSignIn(browser, baseURL!, "192.0.2.83")
  await page.route("**/consent-fake", (route) => route.fulfill({ contentType: "text/html", body: "<title>Consent</title><p>Consent page</p>" }))
  await holdPost(page, "/api/auth/sign-in/social", (route) => route.fulfill({ json: { url: `${baseURL}/consent-fake`, redirect: true } }))
  const github = page.getByRole("button", { name: "GitHub", exact: true })
  const google = page.getByRole("button", { name: "Google", exact: true })
  const before = (await github.boundingBox())!
  await github.click()
  await expectSlot(github, true)
  await expect(google).toBeDisabled()
  await expectSlot(google, false)
  expect(Math.abs((await github.boundingBox())!.width - before.width)).toBeLessThan(1)
  await page.waitForURL("**/consent-fake")
  await page.goBack()
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
  await expectSlot(page.getByRole("button", { name: "GitHub", exact: true }), false)
  await expect(page.getByRole("button", { name: "GitHub", exact: true })).toBeEnabled()
  await context.close()
})

test("a page restored from the back-forward cache frees the busy OAuth button", async ({ browser, baseURL }) => {
  const { context, page } = await openSignIn(browser, baseURL!, "192.0.2.84")
  // Playwright's Chromium has no back-forward cache: an address that goes nowhere keeps the page as it was left.
  await page.route("**/api/auth/sign-in/social", (route) => route.fulfill({ json: { url: "javascript:void 0", redirect: true } }))
  const google = page.getByRole("button", { name: "Google", exact: true })
  await google.click()
  await expectSlot(google, true)
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })))
  await expectSlot(google, false)
  await expect(google).toBeEnabled()
  await context.close()
})

test("a refused provider start frees the button and shows why", async ({ browser, baseURL }) => {
  const { context, page } = await openSignIn(browser, baseURL!, "192.0.2.85")
  await page.route("**/api/auth/sign-in/social", (route) => route.fulfill({ status: 429, json: { message: "Too many requests" } }))
  const github = page.getByRole("button", { name: "GitHub", exact: true })
  await github.click()
  await expect(page.getByRole("alert")).toBeVisible()
  await expectSlot(github, false)
  await expect(github).toBeEnabled()
  await context.close()
})
