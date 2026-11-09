/**
 * Failure modes guarded against:
 * - deleting an account leaves rows, credentials or R2 files behind
 * - deleting one account touches another account's data
 * - the deleted account's API key, session or password still works
 * - a stale session deletes without the password, or a raw or wrong password deletes
 * - the warning about posts still on the networks is missing, or "delete them first" does not delete them
 * - the account goes while those deletions are still queued, so the posts stay on the networks
 * - the password check on deletion can be guessed faster than sign-in allows
 */
import { expect, test, type APIRequestContext, type Browser, type Playwright, stateDir } from "../support.ts"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { Me, Media } from "../../packages/domain/src/api.ts"
import { connectFake, CreatedKey, createPost, fakeFor, fakePosts, json, OWNER, passwordAccount, schedule, SIGNED_OUT, unique, untilState } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/landscape.png", import.meta.url))
const CLIP = readFileSync(new URL("../fixtures/clip.mp4", import.meta.url))

const localState = (...args: Array<string>) =>
  JSON.parse(execFileSync("bun", ["--no-env-file", "local-state.ts", ...args], { cwd: `${import.meta.dirname}/..`, encoding: "utf8", env: { ...process.env, E2E_STATE_DIR: stateDir() } }))

interface Account {
  readonly email: string
  readonly password: string
  readonly api: APIRequestContext
  readonly userId: string
  readonly workspaceId: string
}

/** A fresh password account with its own client address (Better Auth rate-limits sign-ups per IP). */
const signUp = async (playwright: Pick<Playwright, "request">, baseURL: string, ip: string): Promise<Account> => {
  const email = `${unique("gone")}@example.com`
  const password = "a password for a short-lived account"
  const api = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL, "cf-connecting-ip": ip } })
  expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount({ ...OWNER, email, password }, baseURL) })).status()).toBe(200)
  const me = await json(await api.get("/v1/me"), Me)

  return { email, password, api, userId: me.userId, workspaceId: me.workspaceId }
}

/** Gives the account a channel, an image, a video, a published post and an API key. */
const fill = async (account: Account) => {
  const handle = unique("gone")
  const channel = await connectFake(account.api, handle)
  const image = await json(await account.api.post("/v1/media", { data: PNG, headers: { "content-type": "image/png" } }), Media)

  const video = await account.api.post("/v1/media", {
    data: CLIP,
    headers: { "content-type": "video/mp4", "x-media-width": "640", "x-media-height": "360", "x-media-duration-ms": "3000" },
  })

  expect(video.ok(), await video.text()).toBe(true)
  const post = await createPost(account.api, "Published, then the account goes", [{ assetId: image.id, alt: "A colour gradient" }])
  const { publications } = await schedule(account.api, post.id, [channel.id])
  await untilState(account.api, publications[0]!.id, ["published"])
  const key = await json(await account.api.post("/v1/api-keys", { data: { name: "deleted with the account" } }), CreatedKey)

  return { handle, key: key.key }
}

const signInPage = async (browser: Browser, baseURL: string, account: Account, ip: string) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": ip } })
  const page = await context.newPage()
  await page.goto("/")
  await page.getByLabel("Email").fill(account.email)
  await page.getByLabel("Password").fill(account.password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()

  return { context, page }
}

test("deleting an account removes everything in it, and nothing of another account's", async ({ browser, playwright, baseURL }) => {
  const doomed = await signUp(playwright, baseURL!, "192.0.2.61")
  const kept = await signUp(playwright, baseURL!, "192.0.2.62")
  const { handle, key } = await fill(doomed)
  await fill(kept)
  const keptBefore = localState("footprint", kept.userId, kept.workspaceId)
  expect(localState("footprint", doomed.userId, doomed.workspaceId)).toMatchObject({ user: 1, channel: 1, post: 1, publication: 1, media: 2, apiKey: 1, files: 2 })

  const { context, page } = await signInPage(browser, baseURL!, doomed, "192.0.2.63")
  await page.getByRole("link", { name: "Settings" }).click()
  const section = page.getByRole("region", { name: "Delete account" })
  await expect(section.getByText("1 post you published is still on the networks")).toBeVisible()
  await fakeFor(doomed.api, handle, { delayMs: 3000 })
  await section.getByRole("button", { name: "Delete them from the networks first" }).click()
  await expect(section.getByText("still on the networks")).toHaveCount(0)
  // While the network still holds the post, the account stays.
  await expect(section.getByRole("status").filter({ hasText: "Deleting 1 post from the networks" })).toBeVisible()
  const early = await doomed.api.post("/api/auth/delete-user", { data: { password: (await passwordAccount({ ...OWNER, email: doomed.email, password: doomed.password }, baseURL!)).password } })
  expect(early.status()).toBe(409)
  expect((await early.json()).code).toBe("DELETIONS_PENDING")
  await expect.poll(async () => (await fakePosts(doomed.api, handle)).length).toBe(0)
  await expect(section.getByText("Deleting 1 post from the networks")).toHaveCount(0)

  const remove = section.getByRole("button", { name: "Delete account" })
  await expect(remove).toBeDisabled()
  await section.getByLabel("Type DELETE to confirm").fill("DELETE")
  await section.getByLabel("Password").fill("not the password")
  await remove.click()
  await expect(section.getByRole("alert")).toHaveText("Invalid password")
  await page.screenshot({ path: test.info().outputPath("delete-account.png"), fullPage: true })
  await section.getByLabel("Password").fill(doomed.password)
  await remove.click()
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
  await context.close()

  expect(localState("footprint", doomed.userId, doomed.workspaceId)).toEqual({
    user: 0, session: 0, account: 0, passkey: 0, member: 0, workspace: 0, channel: 0, post: 0,
    variant: 0, publication: 0, attempt: 0, media: 0, apiKey: 0, oauthState: 0, files: 0,
  })
  expect(localState("footprint", kept.userId, kept.workspaceId)).toEqual(keptBefore)
  expect((await doomed.api.get("/v1/me")).status()).toBe(401)
  const byKey = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { authorization: `Bearer ${key}` } })
  expect((await byKey.get("/v1/posts")).status()).toBe(401)
  const again = await doomed.api.post("/api/auth/sign-in/email", { data: await passwordAccount({ ...OWNER, email: doomed.email, password: doomed.password }, baseURL!) })
  expect(again.status()).toBe(401)
  expect((await kept.api.get("/v1/posts")).ok()).toBe(true)

  for (const c of [doomed.api, kept.api, byKey]) await c.dispose()
})

test("without the password only a recent sign-in can delete, and a raw or wrong password never can", async ({ playwright, baseURL }) => {
  const account = await signUp(playwright, baseURL!, "192.0.2.64")
  const raw = await account.api.post("/api/auth/delete-user", { data: { password: account.password } })
  expect(raw.status()).toBe(400)
  expect((await raw.json()).code).toBe("PASSWORD_KEY_REQUIRED")

  const wrong = await account.api.post("/api/auth/delete-user", {
    data: { password: (await passwordAccount({ ...OWNER, email: account.email, password: "a wrong password" }, baseURL!)).password },
  })

  expect(wrong.status()).toBe(400)
  expect((await wrong.json()).code).toBe("INVALID_PASSWORD")

  expect(localState("age-sessions", account.email, "11").changed).toBeGreaterThan(0)
  const stale = await account.api.post("/api/auth/delete-user", { data: {} })
  expect(stale.status()).toBe(403)
  expect((await stale.json()).code).toBe("SIGN_IN_AGAIN")
  expect(localState("footprint", account.userId, account.workspaceId)).toMatchObject({ user: 1, workspace: 1 })
  // Three tries per 10 seconds per address, as for sign-in.
  expect((await account.api.post("/api/auth/delete-user", { data: {} })).status()).toBe(429)

  // Signing in again, as a passkey or GitHub would, makes the session fresh enough.
  const fresh = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.65" } })
  expect((await fresh.post("/api/auth/sign-in/email", { data: await passwordAccount({ ...OWNER, email: account.email, password: account.password }, baseURL!) })).status()).toBe(200)
  expect((await fresh.post("/api/auth/delete-user", { data: {} })).status()).toBe(200)
  expect(localState("footprint", account.userId, account.workspaceId)).toMatchObject({ user: 0, workspace: 0, session: 0, account: 0 })

  for (const c of [account.api, fresh]) await c.dispose()
})
