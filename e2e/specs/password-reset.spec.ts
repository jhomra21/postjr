/**
 * Password reset and email verification through the fake mail outbox.
 *
 * Failure modes guarded against:
 * - the reset link never arrives, or an unknown address answers differently (and so reveals which accounts exist)
 * - a reset stores a raw password instead of a browser-derived key
 * - the old password, or a session signed in elsewhere, still works after a reset
 * - a reset link works a second time
 * - sign-up sends no verification link, or the link does not verify the address
 * - a verification link verifies when opened by a mail scanner or by anyone not signed in to its account, which
 *   would let an account someone else signed up with your address absorb your GitHub or Google sign-in
 * - resetting an account someone else signed up with your address leaves them a passkey or API key to get back in
 * - a reset link opened in a browser signed in to some account shows nothing
 */
import { Schema } from "effect"
import { Me } from "../../packages/domain/src/api.ts"
import { expect, openAccountMenu, test, type APIRequestContext, type Playwright, FAKE } from "../support.ts"
import { CreatedKey, json, OWNER, passwordAccount, SIGNED_OUT, unique } from "../support.ts"


/** A mail the fake network received (e2e/fake/smtp.ts, over SMTP). */
const Mail = Schema.Struct({ from: Schema.String, subject: Schema.String, text: Schema.String })

const inbox = async (request: APIRequestContext, to: string) =>
  (await json(await request.get(`${FAKE()}/__emails?to=${encodeURIComponent(to)}`), Schema.Struct({ emails: Schema.Array(Mail) }))).emails

/** Waits for the next mail whose subject matches and returns its link. */
const linkFrom = async (request: APIRequestContext, to: string, subject: RegExp, skip = 0) => {
  await expect.poll(async () => (await inbox(request, to)).filter((m) => subject.test(m.subject)).length).toBeGreaterThan(skip)
  const mail = (await inbox(request, to)).filter((m) => subject.test(m.subject))[skip]!

  return new URL(mail.text.match(/https?:\/\/\S+/)![0])
}

const signUp = async (playwright: Pick<Playwright, "request">, baseURL: string, ip: string) => {
  const email = `${unique("reset")}@example.com`
  const password = "the password before the reset"
  const api = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL, "cf-connecting-ip": ip } })
  expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount({ ...OWNER, email, password }, baseURL) })).status()).toBe(200)

  return { email, password, api }
}

test("a forgotten password is reset from an emailed link, once, and signs out everything else", async ({ browser, page: signedIn, playwright, baseURL, request }) => {
  const account = await signUp(playwright, baseURL!, "192.0.2.71")
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.72" } })
  const page = await context.newPage()
  await page.goto("/")
  await page.getByRole("button", { name: "Forgot your password?" }).click()
  await page.getByLabel("Email").fill(account.email)
  await page.getByRole("button", { name: "Email me a link" }).click()
  await expect(page.getByRole("status")).toContainText("a link to choose a new password is on its way")

  const link = await linkFrom(request, account.email, /password/i)
  expect(link.origin).toBe(new URL(baseURL!).origin)
  expect(link.pathname).toBe("/reset-password")
  expect(link.searchParams.get("email")).toBe(account.email)
  // The owner's tab is signed in to another account; the link still shows its form there.
  await signedIn.goto(link.pathname + link.search)
  await expect(signedIn.getByText(`For ${account.email}`)).toBeVisible()
  await page.goto(link.pathname + link.search)
  await expect(page.getByText(`For ${account.email}`)).toBeVisible()
  await page.getByLabel("New password").fill("the password after the reset")
  await page.getByRole("button", { name: "Save and sign in" }).click()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await expect(page).toHaveURL(`${baseURL}/agenda`)
  await page.screenshot({ path: test.info().outputPath("after-reset.png"), fullPage: true })

  // The session that was signed in before the reset is gone, and so is the old password.
  expect((await account.api.get("/v1/me")).status()).toBe(401)
  const fresh = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.73" } })
  const signIn = async (password: string) => (await fresh.post("/api/auth/sign-in/email", { data: await passwordAccount({ ...OWNER, email: account.email, password }, baseURL!) })).status()
  expect(await signIn(account.password)).toBe(401)
  expect(await signIn("the password after the reset")).toBe(200)

  // The link is spent.
  await page.goto("/")
  await openAccountMenu(page)
  await page.getByRole("button", { name: "Sign out" }).click()
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
  await page.goto(link.pathname + link.search)
  await page.getByLabel("New password").fill("a third password")
  await page.getByRole("button", { name: "Save and sign in" }).click()
  await expect(page.getByRole("alert")).toHaveText("This link has expired or was already used. Ask for a new one.")
  await context.close()

  for (const c of [account.api, fresh]) await c.dispose()
})

test("a reset whose sign-in fails afterwards leaves a plain sign-in form, not a reset form with a spent link", async ({ browser, playwright, baseURL, request }) => {
  const account = await signUp(playwright, baseURL!, "192.0.2.80")
  expect((await account.api.post("/api/auth/request-password-reset", { data: { email: account.email } })).ok()).toBe(true)
  const link = await linkFrom(request, account.email, /password/i)
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.81" } })
  const page = await context.newPage()
  let down = true

  await page.route("**/api/auth/sign-in/email", (route) => {
    if (!down) return route.fallback()
    down = false

    return route.fulfill({ status: 500, json: { message: "Sign-in is down." } })
  })

  await page.goto(link.pathname + link.search)
  await page.getByLabel("New password").fill("the password after the reset")
  await page.getByRole("button", { name: "Save and sign in" }).click()
  // The password changed; the link is spent. Saying "expired" on a second press would be wrong, so the form is a sign-in.
  await expect(page.getByRole("status")).toContainText("Your password is changed")
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
  await expect(page.getByLabel("Email")).toHaveValue(account.email)
  await page.screenshot({ path: test.info().outputPath("reset-then-sign-in.png"), fullPage: true })
  await page.getByLabel("Password").fill("the password after the reset")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await context.close()
  await account.api.dispose()
})

test("a reset answers the same for unknown addresses and refuses a raw password", async ({ playwright, baseURL, request }) => {
  const account = await signUp(playwright, baseURL!, "192.0.2.74")
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.75" } })

  const ask = async (email: string) => {
    const response = await anonymous.post("/api/auth/request-password-reset", { data: { email } })

    return { status: response.status(), body: await response.json() }
  }

  const nobody = `${unique("nobody")}@example.com`
  const [known, unknown] = [await ask(account.email), await ask(nobody)]
  expect(unknown).toEqual(known)
  const link = await linkFrom(request, account.email, /password/i)
  expect(await inbox(request, nobody)).toHaveLength(0)

  const raw = await anonymous.post("/api/auth/reset-password", { data: { newPassword: "a raw password sent as is", token: link.searchParams.get("token") } })
  expect(raw.status()).toBe(400)
  expect((await account.api.get("/v1/me")).ok()).toBe(true)

  for (const c of [account.api, anonymous]) await c.dispose()
})

test("sign-up emails a verification link, and Settings can send another", async ({ browser, playwright, baseURL, request }) => {
  const account = await signUp(playwright, baseURL!, "192.0.2.76")
  const first = await linkFrom(request, account.email, /verify/i)
  expect((await json(await account.api.get("/v1/me"), Me)).emailVerified).toBe(false)

  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.77" } })
  const page = await context.newPage()
  await page.goto("/")
  await page.getByLabel("Email").fill(account.email)
  await page.getByLabel("Password").fill(account.password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await page.getByRole("link", { name: "Settings" }).click()
  await expect(page.getByText("Not verified", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Send a verification link" }).click()
  await expect(page.getByRole("status").filter({ hasText: "Sent. Open the link in this browser within the hour." })).toBeVisible()
  const second = await linkFrom(request, account.email, /verify/i, 1)
  expect(second.searchParams.get("callbackURL")).toBe("/settings")

  await page.goto(second.pathname + second.search)
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
  await expect(page.getByText("Not verified", { exact: true })).toHaveCount(0)
  expect((await json(await account.api.get("/v1/me"), Me)).emailVerified).toBe(true)
  expect(first.searchParams.get("token")).toBeTruthy()
  await context.close()
  await account.api.dispose()
})

test("a verification link verifies only for whoever is signed in to its account", async ({ playwright, baseURL, request }) => {
  const account = await signUp(playwright, baseURL!, "192.0.2.78")
  const link = await linkFrom(request, account.email, /verify/i)
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  // A mail scanner, and the owner's own signed-in session for a different account.
  for (const visitor of [anonymous, request]) {
    const response = await visitor.get(link.pathname + link.search, { maxRedirects: 0 })
    expect(response.status()).toBe(302)
    expect(response.headers().location).toBe("/settings?error=SIGN_IN_TO_VERIFY")
  }

  const verified = async () => (await json(await account.api.get("/v1/me"), Me)).emailVerified
  expect(await verified()).toBe(false)
  expect((await account.api.get(link.pathname + link.search, { maxRedirects: 0 })).status()).toBe(302)
  expect(await verified()).toBe(true)

  for (const c of [account.api, anonymous]) await c.dispose()
})

test("resetting an account someone else signed up with your address shuts them out", async ({ playwright, baseURL, request }) => {
  const squatter = await signUp(playwright, baseURL!, "192.0.2.79")
  const key = (await json(await squatter.api.post("/v1/api-keys", { data: { name: "left behind" } }), CreatedKey)).key
  const owner = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.80" } })
  expect((await owner.post("/api/auth/request-password-reset", { data: { email: squatter.email } })).ok()).toBe(true)
  const link = await linkFrom(request, squatter.email, /password/i)
  const newKey = (await passwordAccount({ ...OWNER, email: squatter.email, password: "the inbox owner's password" }, baseURL!)).password
  expect((await owner.post("/api/auth/reset-password", { data: { newPassword: newKey, token: link.searchParams.get("token") } })).ok()).toBe(true)

  expect((await squatter.api.get("/v1/me")).status()).toBe(401)
  const byKey = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { authorization: `Bearer ${key}` } })
  expect((await byKey.get("/v1/posts")).status()).toBe(401)
  expect((await owner.post("/api/auth/sign-in/email", { data: { email: squatter.email, password: newKey } })).status()).toBe(200)
  expect((await json(await owner.get("/v1/me"), Me)).emailVerified).toBe(true)

  for (const c of [squatter.api, owner, byKey]) await c.dispose()
})
