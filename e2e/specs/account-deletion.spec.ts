/**
 * Failure modes guarded against:
 * - deleting an account leaves rows, credentials or R2 files behind
 * - deleting one account touches another account's data
 * - the deleted account's API key, session or password still works
 * - a stale session deletes without the password, or a raw or wrong password deletes
 * - the warning about posts still on the networks is missing, or "delete them first" does not delete them
 * - the account goes while those deletions are still queued, so the posts stay on the networks
 * - the password check on deletion can be guessed faster than sign-in allows
 * - a table that points at the workspace (series, channel groups, feeds, a subscription) blocks the delete with a foreign-key 500, or its rows stay behind
 */
import { expect, test, type APIRequestContext, type Browser, type Playwright, stateDir } from "../support.ts"
import { execFileSync } from "node:child_process"
import { Me, Media } from "../../packages/domain/src/api.ts"
import { connectFake, CreatedKey, createPost, FAKE, fakeFor, fakePosts, json, later, OWNER, passwordAccount, schedule, SIGNED_OUT, unique, untilState } from "../support.ts"
import { CLIP_MP4, LANDSCAPE_PNG, uploadVideo } from "../fixtures.ts"
import { entries, feedUrl, rss, setFeed } from "../feed-fixtures.ts"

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
  const image = await json(await account.api.post("/v1/media", { data: LANDSCAPE_PNG, headers: { "content-type": "image/png" } }), Media)

  await uploadVideo(account.api, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })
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
  await page.getByRole("region", { name: "Delete account" }).getByRole("button", { name: "Delete account" }).click()
  const section = page.getByRole("alertdialog", { name: "Delete your account?" })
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
    variant: 0, publication: 0, attempt: 0, media: 0, apiKey: 0, oauthState: 0, reviewLink: 0, reviewEntry: 0,
    series: 0, group: 0, groupMember: 0, feed: 0, feedItem: 0, webhook: 0, webhookDelivery: 0, subscription: 0, files: 0,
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

test("an account with a recurring series, a channel group and a feed deletes, and nothing of them is left", async ({ playwright, baseURL }) => {
  const account = await signUp(playwright, baseURL!, "192.0.2.66")
  const channel = await connectFake(account.api, unique("gone"))
  const due = Math.ceil(later(180) / 60_000) * 60_000
  const repeat = { frequency: "daily", time: new Date(due).toISOString().slice(11, 16), timeZone: "UTC" }
  const created = await account.api.post("/v1/posts", { data: { body: "Daily, until the account goes", schedule: { channelIds: [channel.id], at: new Date(due).toISOString(), repeat } } })
  expect(created.status(), await created.text()).toBe(200)
  const group = await account.api.post("/v1/groups", { data: { name: unique("Gone"), channelIds: [channel.id], publishTarget: true } })
  expect(group.status(), await group.text()).toBe(200)
  const name = unique("gone-feed")
  await setFeed(account.api, name, { body: rss("Gone feed", entries("g", 2, 2)) })
  const feed = await account.api.post("/v1/feeds", { data: { url: feedUrl(name), groupId: (await group.json()).id } })
  expect(feed.status(), await feed.text()).toBe(200)
  const hook = await account.api.post("/v1/webhooks", { data: { url: `${FAKE()}/__webhook/${unique("gone")}` } })
  expect(hook.status(), await hook.text()).toBe(200)
  expect(localState("footprint", account.userId, account.workspaceId)).toMatchObject({ series: 1, group: 1, groupMember: 1, feed: 1, post: 2, webhook: 1 })

  const removed = await account.api.post("/api/auth/delete-user", { data: { password: (await passwordAccount({ ...OWNER, email: account.email, password: account.password }, baseURL!)).password } })
  expect(removed.status(), await removed.text()).toBe(200)
  expect(localState("footprint", account.userId, account.workspaceId)).toMatchObject({
    user: 0, workspace: 0, member: 0, channel: 0, post: 0, publication: 0, series: 0, group: 0, groupMember: 0, feed: 0, feedItem: 0, webhook: 0, webhookDelivery: 0,
  })

  expect((await account.api.get("/v1/me")).status()).toBe(401)
  await account.api.dispose()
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

test("Delete them from the networks first tries every post, and says how many a network refused", async ({ browser, playwright, baseURL }) => {
  test.setTimeout(120_000)
  const account = await signUp(playwright, baseURL!, "192.0.2.67")
  const handle = unique("gone")
  const channel = await connectFake(account.api, handle)

  for (const n of [1, 2, 3]) {
    const post = await createPost(account.api, `Published ${n}, then the network refuses one delete`)
    const { publications } = await schedule(account.api, post.id, [channel.id])
    await untilState(account.api, publications[0]!.id, ["published"])
  }

  const { context, page } = await signInPage(browser, baseURL!, account, "192.0.2.68")
  let calls = 0

  // The first delete gets no answer; the other two must still go.
  await page.route("**/v1/publications/*/delete", (route) => ((calls += 1) === 1 ? route.abort("failed") : route.fallback()))
  await page.getByRole("link", { name: "Settings" }).click()
  await page.getByRole("region", { name: "Delete account" }).getByRole("button", { name: "Delete account" }).click()
  const dialog = page.getByRole("alertdialog", { name: "Delete your account?" })
  await expect(dialog.getByText("3 posts you published are still on the networks")).toBeVisible()
  await dialog.getByRole("button", { name: "Delete them from the networks first" }).click()
  await expect(dialog.getByRole("alert")).toContainText("1 of 3 posts could not be deleted from the networks")
  await expect.poll(async () => (await fakePosts(account.api, handle)).length).toBe(1)
  expect(calls).toBe(3)
  await expect(dialog.getByText("1 post you published is still on the networks")).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("partial-delete.png"), fullPage: true })

  // The account is gone with the dialog's last step; the refused post is not what this test is about.
  await context.close()
  await account.api.dispose()
})
