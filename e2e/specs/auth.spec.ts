import { expect, test } from "@playwright/test"
import { OWNER, SIGNED_OUT } from "../support.ts"

test("the API refuses requests without a session or key", async ({ playwright, baseURL }) => {
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })
  expect((await anonymous.get("/v1/me")).status()).toBe(401)
  expect((await anonymous.get("/v1/posts")).status()).toBe(401)
  expect((await anonymous.get("/v1/health")).status()).toBe(200)
  await anonymous.dispose()
})

test("signing out shows the sign-in screen and signing in returns to the app", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const page = await context.newPage()
  await page.goto("/")
  await page.getByLabel("Email").fill(OWNER.email)
  await page.getByLabel("Password").fill(OWNER.password)
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible()
  await page.getByRole("button", { name: "Sign out" }).click()
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible()
  await context.close()
})
