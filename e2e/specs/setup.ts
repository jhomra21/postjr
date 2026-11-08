import { expect, stateDir, test, SIGNED_OUT, stackReady, uiOwnerState, unique } from "../support.ts"

test("an account signs up through the UI with its own workspace", async ({ browser, baseURL }) => {
  await stackReady(stateDir(), 1)
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const page = await context.newPage()
  const account = { name: "UI Owner", email: `${unique("signup")}@example.com`, password: "correct horse battery staple" }
  await page.goto("/")
  await page.getByRole("button", { name: "No account yet? Create one" }).click()
  await page.getByLabel("Name").fill(account.name)
  await page.getByLabel("Email").fill(account.email)
  await page.getByLabel("Password").fill(account.password)
  await page.screenshot({ path: test.info().outputPath("sign-up.png") })
  await page.getByRole("button", { name: "Create an account", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await context.storageState({ path: uiOwnerState() })
  await context.close()
})
