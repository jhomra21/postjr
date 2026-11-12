/**
 * Failure modes guarded against:
 * - the form sends a raw password, or the server accepts one as the new password
 * - a wrong current password changes the password
 * - the old password still signs in after a change, or the new one does not
 * - other signed-in devices keep their sessions after a change, or the device that changed it is signed out
 */
import { expect, test } from "../support.ts"
import { passwordAccount, SIGNED_OUT, unique } from "../support.ts"

const OLD = "first password for change"
const NEW = "second password after change"

test("a password change needs the current password, signs out other devices, and replaces the old password", async ({ browser, playwright, baseURL }) => {
  const email = `${unique("password")}@example.com`
  // Better Auth limits sign-ins per IP. Each sign-in gets its own address so
  // this test does not trip the limit, or trip it for specs running beside it.
  let ip = 40

  const signIn = async (password: string) => {
    const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": `192.0.2.${++ip}` } })
    const page = await context.newPage()
    await page.goto("/")
    await page.getByLabel("Email").fill(email)
    await page.getByLabel("Password").fill(password)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()

    return { context, page }
  }

  const signup = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.40" } })
  expect((await signup.post("/api/auth/sign-up/email", { data: await passwordAccount({ email, password: OLD, name: "Changer" }, baseURL!) })).status()).toBe(200)

  // A raw new password is refused even with the right current key. Padding to
  // the key's length gets past Better Auth's length check to J-Post's own.
  const raw = await signup.post("/api/auth/change-password", {
    data: { currentPassword: (await passwordAccount({ email, password: OLD, name: "" }, baseURL!)).password, newPassword: NEW.padEnd(43, "!") },
  })

  expect(raw.status()).toBe(400)
  expect((await raw.json()).code).toBe("PASSWORD_KEY_REQUIRED")

  const main = await signIn(OLD)
  await expect(main.page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await main.page.getByRole("link", { name: "Settings" }).click()
  await main.page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Security" }).click()
  const section = main.page.getByRole("region", { name: "Password", exact: true })

  await section.getByLabel("Current password").fill("not the current password")
  await section.getByLabel("New password", { exact: true }).fill(NEW)
  await section.getByLabel("Repeat new password").fill(NEW)
  await section.getByRole("button", { name: "Change password" }).click()
  await expect(section.getByRole("alert")).toHaveText("Invalid password")

  await section.getByLabel("Current password").fill(OLD)
  await section.getByLabel("Repeat new password").fill(`${NEW} typo`)
  await section.getByRole("button", { name: "Change password" }).click()
  await expect(section.getByRole("alert")).toHaveText("The new passwords do not match.")

  await section.getByLabel("Repeat new password").fill(NEW)
  await section.getByRole("button", { name: "Change password" }).click()
  await expect(section.getByRole("status")).toHaveText("Password changed. Other devices were signed out.")
  await main.page.screenshot({ path: test.info().outputPath("password-changed.png") })

  // The API context signed up before the change, so it counts as another device.
  expect((await signup.get("/v1/me")).status()).toBe(401)
  await main.page.reload()
  await expect(main.page.getByRole("heading", { name: "Settings" })).toBeVisible()

  const old = await signIn(OLD)
  await expect(old.page.getByRole("alert")).toHaveText("Invalid email or password")
  const fresh = await signIn(NEW)
  await expect(fresh.page.getByRole("heading", { name: "Agenda" })).toBeVisible()

  for (const c of [main.context, old.context, fresh.context]) await c.close()
  await signup.dispose()
})
