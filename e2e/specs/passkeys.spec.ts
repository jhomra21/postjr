/**
 * Failure modes guarded against:
 * - registration uses the wrong rpID/origin, fails to persist, or does not update the list
 * - a discoverable passkey cannot sign in without an existing session
 * - another user can list or delete the credential
 * - deletion does not persist, or a deleted credential can still sign in
 */
import { expect, test } from "@playwright/test"
import { OWNER, passwordAccount, SIGNED_OUT, unique } from "../support.ts"

test("a passkey can be added, used to sign in, and deleted", async ({ browser, playwright, baseURL }) => {
  expect(baseURL).toBe("http://localhost:8790")
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send("WebAuthn.enable")
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true,
  } })
  try {
    await page.goto("/")
    await page.getByLabel("Email").fill(OWNER.email)
    await page.getByLabel("Password").fill(OWNER.password)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible()
    await page.getByRole("link", { name: "Settings" }).click()
    const section = page.getByRole("region", { name: "Passkeys", exact: true })
    await expect(section.getByText("No passkeys yet.")).toBeVisible()
    await section.getByRole("textbox", { name: "Passkey name" }).fill("E2E laptop")
    await section.getByRole("button", { name: "Add a passkey" }).click()
    await expect(section.getByText("E2E laptop", { exact: true })).toBeVisible()
    await expect(section.getByText(/^Created /)).toBeVisible()
    const credentials = await cdp.send("WebAuthn.getCredentials", { authenticatorId })
    expect(credentials.credentials).toHaveLength(1)
    expect(credentials.credentials[0]!.rpId).toBe("localhost")
    expect(credentials.credentials[0]!.isResidentCredential).toBe(true)
    await page.screenshot({ path: test.info().outputPath("passkey-added.png") })

    const list = await (await context.request.get("/api/auth/passkey/list-user-passkeys")).json()
    const credential = list.find((key: { name: string }) => key.name === "E2E laptop")
    expect(credential).toBeTruthy()
    const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })
    try {
      expect((await anonymous.get("/api/auth/passkey/list-user-passkeys")).status()).toBe(401)
      expect((await anonymous.post("/api/auth/passkey/delete-passkey", { data: { id: credential.id }, headers: { origin: baseURL! } })).status()).toBe(401)
      const signup = await anonymous.post("/api/auth/sign-up/email", {
        data: await passwordAccount({ ...OWNER, email: `${unique("passkey-tenant")}@example.com` }, baseURL!), headers: { origin: baseURL! },
      })
      expect(signup.status()).toBe(200)
      expect(await (await anonymous.get("/api/auth/passkey/list-user-passkeys")).json()).toEqual([])
      expect((await anonymous.post("/api/auth/passkey/delete-passkey", { data: { id: credential.id }, headers: { origin: baseURL! } })).status()).toBe(401)
    } finally {
      await anonymous.dispose()
    }
    await Promise.all([
      page.waitForURL(`${baseURL}/`, { waitUntil: "load" }),
      page.getByRole("button", { name: "Sign out" }).click(),
    ])
    await page.getByRole("button", { name: "Sign in with a passkey" }).click()
    await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath("passkey-queue.png") })
    await page.getByRole("link", { name: "Settings" }).click()
    await section.getByRole("button", { name: "Delete passkey E2E laptop" }).click()
    await expect(section.getByText("No passkeys yet.")).toBeVisible()
    await page.reload()
    await expect(section.getByText("No passkeys yet.")).toBeVisible()
    await page.screenshot({ path: test.info().outputPath("passkey-deleted.png") })
    await Promise.all([
      page.waitForURL(`${baseURL}/`, { waitUntil: "load" }),
      page.getByRole("button", { name: "Sign out" }).click(),
    ])
    await page.getByRole("button", { name: "Sign in with a passkey" }).click()
    await expect(page.getByRole("alert")).toBeVisible()
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
    await test.info().attach("passkey-flow.json", { body: JSON.stringify({
      rpID: "localhost", origin: baseURL, registered: true, resident: true, signedIn: true, deleted: true, deletedCredentialRefused: true,
    }), contentType: "application/json" })
  } finally {
    await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId })
    await cdp.detach()
    await context.close()
  }
})
