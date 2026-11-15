/**
 * A user always has a workspace. Sign-up writes the user first and the workspace after; a failure between them used to
 * leave a user who signs in and is told "Sign in" by every API call, for good (docs/state-machines/accounts-billing.md, P-M8-1).
 *
 * Failure modes guarded against:
 * - the workspace write fails once during sign-up, and the account then signs in but every call answers 401
 * - the repair makes a second workspace or membership for a user who has one
 * - a retry after the repair changes the workspace id the user's posts live in
 *
 * The failing write is a trigger on workspace_member (e2e/local-state.ts fail-workspace-create); the receipt is
 * results/workspace-bootstrap/receipt.json: each step's status and the memberships and workspace the account has.
 */
import { execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { Me } from "../../packages/domain/src/api.ts"
import type { ReceiptEntry } from "../fake/meta.ts"
import { expect, json, OWNER, passwordAccount, SIGNED_OUT, stateDir, test, unique } from "../support.ts"

const localState = (...args: Array<string>) =>
  JSON.parse(execFileSync("bun", ["--no-env-file", "local-state.ts", ...args], { cwd: `${import.meta.dirname}/..`, encoding: "utf8", env: { ...process.env, E2E_STATE_DIR: stateDir() } }))

test("a user whose workspace write failed at sign-up gets one on the next sign-in", async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.88" } })
  const account = { ...OWNER, email: `${unique("bootstrap")}@example.com` }
  const receipt: Array<ReceiptEntry> = []

  localState("fail-workspace-create", "on")

  try {
    const signUp = await api.post("/api/auth/sign-up/email", { data: await passwordAccount(account, baseURL!) })
    receipt.push({ step: "sign-up with the workspace write failing", status: signUp.status(), members: localState("workspace-rows", account.email).members })
    expect(localState("workspace-rows", account.email).members, "the failure left a user with no workspace").toBe(0)
  } finally {
    localState("fail-workspace-create", "off")
  }

  const signIn = await api.post("/api/auth/sign-in/email", { data: await passwordAccount(account, baseURL!) })
  expect(signIn.status(), await signIn.text()).toBe(200)

  const me = await api.get("/v1/me")
  receipt.push({ step: "first call after sign-in", status: me.status(), members: localState("workspace-rows", account.email).members })
  expect(me.status(), "a signed-in user must have a workspace").toBe(200)
  const workspaceId = (await json(me, Me)).workspaceId

  const again = await json(await api.get("/v1/me"), Me)
  receipt.push({ step: "second call", workspaceId: again.workspaceId, members: localState("workspace-rows", account.email).members })
  expect(again.workspaceId).toBe(workspaceId)
  expect(localState("workspace-rows", account.email).members).toBe(1)
  expect((await api.post("/v1/posts", { data: { body: "My first draft", media: [] } })).ok()).toBe(true)

  await mkdir("results/workspace-bootstrap", { recursive: true })
  await writeFile("results/workspace-bootstrap/receipt.json", JSON.stringify(receipt, null, 2))
  await api.dispose()
})
