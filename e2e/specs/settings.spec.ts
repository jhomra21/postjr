/**
 * Settings: one section at a time behind linkable addresses, API keys, and long text on a phone.
 *
 * Failure modes guarded against:
 * - a double click on Create key makes two keys
 * - the new key is printed in the page with no Copy, and stays after it is dismissed
 * - Revoke acts at once, or a refused revoke says nothing and leaves the row looking live
 * - a long key name or email pushes Revoke or the card past the screen edge
 * - the section tabs are missing, a section address shows another section or several at once, or Delete account is not last
 * - an account that signs in with Google (or GitHub) is offered to link the other one too
 */
import { Schema } from "effect"
import { ApiKey } from "../../packages/domain/src/api.ts"
import { execFileSync } from "node:child_process"
import { expect, freshUser, json, OWNER, passwordAccount, SIGNED_OUT, stateDir, test, unique } from "../support.ts"

const OFFLINE = "Can't reach PostJr. Check your connection."
const fits = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

test("Create key cannot double submit, shows the key once in a dialog with Copy, and forgets it on close", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  let posts = 0

  await page.route("**/v1/api-keys", async (route) => {
    if (route.request().method() === "POST") {
      posts += 1
      await new Promise((resolve) => setTimeout(resolve, 600))
    }

    await route.continue()
  })

  await page.goto("/settings?section=developer")
  await page.getByLabel("Key name", { exact: true }).fill("double click")
  await page.getByRole("button", { name: "Create key" }).dblclick()
  const dialog = page.getByRole("dialog", { name: "New API key" })
  const key = page.getByTestId("new-api-key")
  await expect(key).toHaveText(/^jp_/)
  expect(posts).toBe(1)
  await expect(dialog).toContainText("It is not shown again.")

  await dialog.getByRole("button", { name: "Copy" }).click()
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe((await key.textContent())!.trim())
  await page.screenshot({ path: test.info().outputPath("new-key-dialog.png") })

  await dialog.getByRole("button", { name: "Done" }).click()
  await expect(dialog).toBeHidden()
  await expect(key).toHaveText("")
  await expect(page.getByRole("button", { name: /^Revoke key/ })).toHaveCount(1)
  await context.close()
})

test("Revoke asks first, and a refused revoke is reported with the key still listed", async ({ browser, baseURL }) => {
  const { context, page, request } = await freshUser(browser, baseURL!)
  const name = unique("revoke-me")
  expect((await request.post("/v1/api-keys", { data: { name } })).ok()).toBe(true)
  let deletes = 0

  await page.route("**/v1/api-keys/*", async (route) => {
    if (route.request().method() === "DELETE") {
      deletes += 1
      await route.abort()
    } else await route.continue()
  })

  await page.goto("/settings?section=developer")
  const trigger = page.getByRole("button", { name: `Revoke key ${name}` })
  await trigger.click()
  const dialog = page.getByRole("alertdialog", { name: `Revoke ${name}?` })
  expect(deletes).toBe(0)
  await dialog.getByRole("button", { name: "Keep" }).click()
  await expect(trigger).toBeVisible()
  expect(deletes).toBe(0)

  await trigger.click()
  await dialog.getByRole("button", { name: "Revoke", exact: true }).click()
  await expect(page.getByRole("alert").filter({ hasText: OFFLINE })).toBeVisible()
  await expect(trigger).toBeVisible()
  expect(deletes).toBe(1)

  await page.unroute("**/v1/api-keys/*")
  await trigger.click()
  await dialog.getByRole("button", { name: "Revoke", exact: true }).click()
  await expect(trigger).toHaveCount(0)
  expect((await json(await request.get("/v1/api-keys"), Schema.Array(ApiKey))).map((k) => k.name)).not.toContain(name)
  await context.close()
})

test("on a 360 phone long key names and a long email wrap inside their cards and Revoke stays on screen", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, viewport: { width: 360, height: 740 }, extraHTTPHeaders: { "cf-connecting-ip": `192.0.2.${100 + Math.floor(Math.random() * 150)}` } })
  const account = { email: `${"e".repeat(60)}@example.com`, password: OWNER.password, name: "Ferry" }
  const signUp = await context.request.post("/api/auth/sign-up/email", { data: await passwordAccount(account, baseURL!), headers: { origin: baseURL! } })
  expect(signUp.ok(), await signUp.text()).toBe(true)

  for (const name of ["Quarterly reporting agent, production", "k".repeat(60)]) {
    expect((await context.request.post("/v1/api-keys", { data: { name } })).ok()).toBe(true)
  }

  const page = await context.newPage()
  await page.goto("/settings?section=developer")
  const revoke = page.getByRole("button", { name: /^Revoke key/ })
  await expect(revoke).toHaveCount(2)

  for (const button of await revoke.all()) {
    const box = (await button.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(360)
  }

  await page.goto("/settings")
  const card = page.locator("#account")
  const email = card.getByText(account.email)
  expect(((await email.boundingBox())!.x) + (await email.boundingBox())!.width).toBeLessThanOrEqual((await card.boundingBox())!.x + (await card.boundingBox())!.width)
  expect(await fits(page)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("settings-360.png"), fullPage: true })
  await context.close()
})

test("each section is its own address, with the sections in a left rail and Delete account in Account's danger zone", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!, { width: 1440, height: 700 })
  await page.goto("/settings")
  const sections = page.getByRole("navigation", { name: "Settings sections" })
  await expect(sections.getByRole("link")).toHaveText(["Account", "Security", "Publishing", "Developer access"])
  await expect(sections.getByRole("link", { name: "Account", exact: true })).toHaveAttribute("aria-current", "page")
  await expect(page.getByRole("region", { name: "Profile", exact: true })).toBeVisible()
  await expect(page.getByRole("region", { name: "Sign-in methods" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Delete account" })).toBeVisible()
  // Each sign-in method has its own action on its row, and the title carries no repeated email.
  const methods = page.getByRole("region", { name: "Sign-in methods" })
  await expect(methods.getByRole("link", { name: "Change password" })).toHaveAttribute("href", "/settings?section=security")
  await expect(methods.getByRole("link", { name: "Add passkey" })).toHaveAttribute("href", "/settings?section=security#passkeys")
  await expect(page.getByRole("link", { name: "Manage sign-in methods" })).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Passkeys" })).toHaveCount(0)
  // At desktop width the sections are a left rail: one column, beside the content.
  const [first, last, card] = await Promise.all([sections.getByRole("link").first().boundingBox(), sections.getByRole("link").last().boundingBox(), page.locator("#account").boundingBox()])
  expect(last!.x).toBe(first!.x)
  expect(last!.y).toBeGreaterThan(first!.y)
  expect(first!.x + first!.width).toBeLessThanOrEqual(card!.x)

  await sections.getByRole("link", { name: "Developer access" }).click()
  await expect(page).toHaveURL(/\/settings\?section=developer$/)
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Connected agent apps" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Profile", exact: true })).toHaveCount(0)

  await page.goto("/settings?section=security")
  await expect(page.getByRole("region", { name: "Passkeys", exact: true })).toBeVisible()
  await expect(sections.getByRole("link", { name: "Security" })).toHaveAttribute("aria-current", "page")
  await context.close()
})

test("an account with a GitHub or Google sign-in is not offered the other one", async ({ browser, baseURL }) => {
  const { context, page, request } = await freshUser(browser, baseURL!)
  const methods = page.getByRole("region", { name: "Sign-in methods" })
  const { signIn } = await (await request.get("/v1/health")).json()
  await page.goto("/settings")

  for (const [id, label] of [["github", "GitHub"], ["google", "Google"]] as const) {
    await expect(methods.getByRole("button", { name: `Link ${label}` })).toHaveCount(signIn[id] ? 1 : 0)
  }

  const { user } = await (await request.get("/api/auth/get-session")).json()
  execFileSync("bun", ["--no-env-file", "local-state.ts", "link-provider", user.email, "google"], { cwd: `${import.meta.dirname}/..`, env: { ...process.env, E2E_STATE_DIR: stateDir() } })
  await page.reload()
  await expect(methods.getByText("Linked", { exact: true })).toHaveCount(1)
  await expect(methods.getByText("Google", { exact: true })).toBeVisible()
  await expect(methods.getByText("GitHub", { exact: true })).toHaveCount(0)
  await expect(methods.getByRole("button", { name: /^Link / })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("one-social-sign-in.png") })
  await context.close()
})
