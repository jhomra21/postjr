import { expect, test } from "@playwright/test"
import { OWNER, stackReady } from "../support.ts"

test("an account signs up through the UI with its own workspace", async ({ page }) => {
  await stackReady(".state", 1)
  await page.goto("/")
  await page.getByRole("button", { name: "No account yet? Create one" }).click()
  await page.getByLabel("Name").fill(OWNER.name)
  await page.getByLabel("Email").fill(OWNER.email)
  await page.getByLabel("Password").fill(OWNER.password)
  await page.screenshot({ path: test.info().outputPath("sign-up.png") })
  await page.getByRole("button", { name: "Create an account", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible()

  await page.context().storageState({ path: "results/owner.json" })
})
