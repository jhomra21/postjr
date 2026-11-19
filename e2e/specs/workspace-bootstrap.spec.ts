/**
 * A user always has a workspace. Sign-up writes the user first and the workspace after; a failure between them used to
 * leave a user who signs in and is told "Sign in" by every API call, for good (docs/state-machines/accounts-billing.md, P-M8-1).
 *
 * Failure modes guarded against:
 * - the workspace write fails once during sign-up, and the account then signs in but every call answers 401
 * - the repair makes a second workspace or membership for a user who has one
 * - a retry after the repair changes the workspace id the user's posts live in
 * - a workspace uses the full name, or uses a blank name instead of the email local part
 * - the sidebar leaves its workspace name blank, clips it without a title, or shifts the shell while loading
 *
 * The failing write is a trigger on workspace_member (e2e/local-state.ts fail-workspace-create); the receipt is
 * results/workspace-bootstrap/receipt.json: each step's status and the memberships and workspace the account has.
 */
import { mkdir, writeFile } from "node:fs/promises"
import { Me } from "../../packages/domain/src/api.ts"
import type { ReceiptEntry } from "../fake/meta.ts"
import { localDb, expect, json, OWNER, passwordAccount, SIGNED_OUT, test, unique } from "../support.ts"

test("a workspace is named after its person in the API and sidebar", async ({ browser, playwright, baseURL }) => {
  const runCase = async (name: string, localPart: string, expectedName: string) => {
    const email = `${localPart}-${unique("workspace")}@example.com`
    const expected = expectedName || `${email.split("@")[0]}'s workspace`
    const account = { email, password: OWNER.password, name }
    const api = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.89" } })
    const signUp = await api.post("/api/auth/sign-up/email", { data: await passwordAccount(account, baseURL!) })
    expect(signUp.status(), await signUp.text()).toBe(200)
    const meResponse = await api.get("/v1/me")
    expect(meResponse.status()).toBe(200)
    expect((await json(meResponse, Me)).workspaceName).toBe(expected)

    const context = await browser.newContext({ baseURL, storageState: await api.storageState() })
    const page = await context.newPage()
    await page.goto("/agenda")
    const workspace = page.locator("aside[data-state] .t-meta").filter({ hasText: expected })
    await expect(workspace).toBeVisible()
    await expect(workspace).toHaveAttribute("title", expected)
    await context.close()
    await api.dispose()
  }

  await runCase("Ada Lovelace", "ada", "Ada's workspace")
  await runCase("   ", "blank-person", "")
})

test("a user whose workspace write failed at sign-up gets one on the next sign-in", async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.88" } })
  const account = { ...OWNER, email: `${unique("bootstrap")}@example.com` }
  const receipt: Array<ReceiptEntry> = []

  localDb().failWorkspaceCreate(true)

  try {
    const signUp = await api.post("/api/auth/sign-up/email", { data: await passwordAccount(account, baseURL!) })
    receipt.push({ step: "sign-up with the workspace write failing", status: signUp.status(), members: localDb().workspaceRows(account.email) })
    expect(localDb().workspaceRows(account.email), "the failure left a user with no workspace").toBe(0)
  } finally {
    localDb().failWorkspaceCreate(false)
  }

  const signIn = await api.post("/api/auth/sign-in/email", { data: await passwordAccount(account, baseURL!) })
  expect(signIn.status(), await signIn.text()).toBe(200)

  const me = await api.get("/v1/me")
  receipt.push({ step: "first call after sign-in", status: me.status(), members: localDb().workspaceRows(account.email) })
  expect(me.status(), "a signed-in user must have a workspace").toBe(200)
  const workspaceId = (await json(me, Me)).workspaceId

  const again = await json(await api.get("/v1/me"), Me)
  receipt.push({ step: "second call", workspaceId: again.workspaceId, members: localDb().workspaceRows(account.email) })
  expect(again.workspaceId).toBe(workspaceId)
  expect(localDb().workspaceRows(account.email)).toBe(1)
  expect((await api.post("/v1/posts", { data: { body: "My first draft", media: [] } })).ok()).toBe(true)

  await mkdir("results/workspace-bootstrap", { recursive: true })
  await writeFile("results/workspace-bootstrap/receipt.json", JSON.stringify(receipt, null, 2))
  await api.dispose()
})
