/**
 * Failure modes guarded against:
 * - the browser submits a raw password, loses its busy state, or cannot sign in
 * - raw API passwords are stored or accepted, or missing accounts get a different error
 * - a wrong derived password authenticates, or D1 holds raw passwords or derived keys
 * - the privacy, terms and data-deletion pages the networks' developer apps link to need a sign-in
 * - the data-deletion page names a screen the app does not have ("Channels" for Accounts)
 * - a browser without WebAuthn is offered a passkey sign-in that cannot run
 * - a sign-in error from an earlier attempt stays on screen while the user types, or the browser blocks a short password before the server sees it
 */
import { expect, openAccountMenu, test, stateDir } from "../support.ts"
import { execFileSync } from "node:child_process"
import { OWNER, passwordAccount, SIGNED_OUT, unique } from "../support.ts"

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
  await page.getByLabel("Password").fill("a wrong password")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("alert")).toHaveText("Invalid email or password")
  await page.getByLabel("Password").fill(OWNER.password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await openAccountMenu(page)
  await page.getByRole("button", { name: "Sign out" }).click()
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("password-sign-out.png") })
  await context.close()
})

test("password APIs reject raw inputs and wrong keys, and D1 stores only a peppered hash", async ({ playwright, baseURL }) => {
  const anonymous = await playwright.request.newContext({
    baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.21" },
  })

  try {
    const signup = await anonymous.post("/api/auth/sign-up/email", { data: { ...OWNER, email: `${unique("raw")}@example.com` } })
    expect(signup.status()).toBe(400)
    expect((await signup.json()).code).toBe("PASSWORD_KEY_REQUIRED")
    // Exactly 43 characters exercises the alphabet guard as well as the length guard.
    const malformed = await anonymous.post("/api/auth/sign-up/email", { data: { ...OWNER, email: `${unique("raw")}@example.com`, password: "!".repeat(43) } })
    expect(malformed.status()).toBe(400)
    expect((await malformed.json()).code).toBe("PASSWORD_KEY_REQUIRED")
    // JavaScript's $ anchor also matches before a final newline; reject that byte.
    const newline = await anonymous.post("/api/auth/sign-up/email", { data: { ...OWNER, email: `${unique("raw")}@example.com`, password: "a".repeat(42) + "\n" } })
    expect(newline.status()).toBe(400)
    expect((await newline.json()).code).toBe("PASSWORD_KEY_REQUIRED")

    for (const email of [OWNER.email, `${unique("missing")}@example.com`]) {
      const signin = await anonymous.post("/api/auth/sign-in/email", { data: { email, password: OWNER.password } })
      expect(signin.status()).toBe(401)
      expect((await signin.json()).code).toBe("INVALID_EMAIL_OR_PASSWORD")
    }

    const wrong = await anonymous.post("/api/auth/sign-in/email", {
      data: await passwordAccount({ ...OWNER, password: "a wrong password" }, baseURL!),
    })

    expect(wrong.status()).toBe(401)
    expect((await wrong.json()).code).toBe("INVALID_EMAIL_OR_PASSWORD")
    expect((await anonymous.get("/v1/me")).status()).toBe(401)

    const output = execFileSync("bun", ["--no-env-file", "check-password-storage.ts", OWNER.email, OWNER.password, baseURL!], {
      cwd: `${import.meta.dirname}/..`, encoding: "utf8", env: { ...process.env, E2E_STATE_DIR: stateDir() },
    })

    expect(output).toContain("D1 stores a jp1 hash, not the raw password or derived key")
    await test.info().attach("password-storage.txt", { body: output, contentType: "text/plain" })
  } finally {
    await anonymous.dispose()
  }
})

test("a failed social sign-in returns to the sign-in screen with its reason", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const page = await context.newPage()
  // A callback whose state this server never issued, as when a provider redirect is replayed.
  await page.goto("/api/auth/callback/github?code=replayed&state=unknown")
  await expect(page.getByRole("alert")).toHaveText("Sign-in did not finish (state_mismatch). Try again.")
  await expect(page).toHaveURL(`${baseURL}/`)
  await page.screenshot({ path: test.info().outputPath("oauth-error.png") })
  await context.close()
})

test("a passkey button is not offered where the browser has no WebAuthn", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  await context.addInitScript(() => {
    Reflect.deleteProperty(window, "PublicKeyCredential")
  })
  const page = await context.newPage()
  await page.goto("/")
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("sign-in-no-webauthn.png") })
  await context.close()
})

test("a sign-in error clears as the user types, and a short password reaches the server", async ({ browser, baseURL }) => {
  // Its own client address: Better Auth limits sign-ins per address, and the other specs' sign-ins share the default one.
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.22" } })
  const page = await context.newPage()
  await page.goto("/")
  await page.getByLabel("Email").fill(OWNER.email)
  await page.getByLabel("Password").fill("a wrong password")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("alert")).toHaveText("Invalid email or password")
  await page.getByLabel("Password").fill("abc")
  await expect(page.getByRole("alert")).toHaveCount(0)
  const answered = page.waitForResponse((response) => response.url().endsWith("/api/auth/sign-in/email"))
  await page.getByLabel("Password").press("Enter")
  expect((await answered).status()).toBe(401)
  await expect(page.getByRole("alert")).toHaveText("Invalid email or password")
  await context.close()
})

test("the privacy, terms and data-deletion pages open without signing in", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const page = await context.newPage()

  for (const [path, heading] of [["/privacy", "Privacy"], ["/terms", "Terms"], ["/data-deletion", "Deleting your data"]] as const) {
    await page.goto(path)
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible()
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0)
  }

  await expect(page.getByRole("listitem").filter({ hasText: "One connected account" })).toContainText("on Accounts, disconnect it")
  await page.screenshot({ path: test.info().outputPath("data-deletion.png"), fullPage: true })
  await page.goto("/")
  await page.getByRole("link", { name: "Privacy" }).click()
  await expect(page).toHaveURL(`${baseURL}/privacy`)
  await context.close()
})
