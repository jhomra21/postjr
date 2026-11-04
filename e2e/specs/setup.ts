import { expect, test } from "@playwright/test"
import { OWNER, stackReady } from "../support.ts"

test("the first account becomes the owner and closes sign-up", async ({ page, request }) => {
  await stackReady(".state", 1)
  await page.goto("/")
  await page.getByRole("button", { name: /Create the owner account/ }).click()
  await page.getByLabel("Name").fill(OWNER.name)
  await page.getByLabel("Email").fill(OWNER.email)
  await page.getByLabel("Password").fill(OWNER.password)
  await page.screenshot({ path: test.info().outputPath("sign-up.png") })
  await page.getByRole("button", { name: "Create owner account" }).click()
  await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible()

  const second = await request.post("/api/auth/sign-up/email", {
    data: { email: "intruder@example.com", password: OWNER.password, name: "Intruder" },
    headers: { origin: test.info().project.use.baseURL! },
  })
  expect(second.status()).toBe(403)

  await page.context().storageState({ path: "results/owner.json" })
})
