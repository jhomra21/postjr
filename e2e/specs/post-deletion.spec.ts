/**
 * Failure modes guarded against:
 * - a draft cannot be deleted, or its variants stay behind
 * - a deleted scheduled post still publishes when its time comes
 * - a post that is live on a network, or still publishing, gets deleted
 * - a post whose network copy was deleted cannot be deleted
 * - another workspace can delete a post
 * - drafts never show in the web app, so they cannot be found or deleted there
 * - a post deleted elsewhere stays on an open queue
 * - a copy marked published by its link alone, which PostJr cannot delete from its network, keeps the post forever
 * - any storage failure while deleting is reported as 409 "publishing", so the owner waits for a publish that is not happening
 */
import { execFileSync } from "node:child_process"
import { DeletePostsResult, Post } from "../../packages/domain/src/api.ts"
import { expect, stateDir, test } from "../support.ts"
import { connectFake, createPost, fakeFor, fakePosts, json, later, OWNER, passwordAccount, publication, schedule, SIGNED_OUT, tick, unique, untilState } from "../support.ts"

test("a draft or a scheduled post is deleted with its publications, and never publishes", async ({ request }) => {
  const handle = unique("del-post")
  const channel = await connectFake(request, handle)
  const draft = await request.post("/v1/posts", { data: { body: "A draft", variants: [{ channelId: channel.id, body: "Its variant" }] } })
  const draftId = (await json(draft, Post)).id
  expect((await request.delete(`/v1/posts/${draftId}`)).status()).toBe(200)
  expect((await request.get(`/v1/posts/${draftId}`)).status()).toBe(404)
  expect((await request.delete(`/v1/posts/${draftId}`)).status()).toBe(404)

  const post = await createPost(request, "Scheduled, then deleted")
  const due = later()
  const { publications } = await schedule(request, post.id, [channel.id], due)
  expect((await request.delete(`/v1/posts/${post.id}`)).status()).toBe(200)
  expect((await request.get(`/v1/publications/${publications[0]!.id}`)).status()).toBe(404)
  await tick(request, due + 1000)
  expect(await fakePosts(request, handle)).toHaveLength(0)
})

test("a post stays while it is live on a network or still publishing", async ({ request }) => {
  const handle = unique("del-live")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { processMs: 3000 })
  const post = await createPost(request, "Published before anyone deletes it")
  const id = (await schedule(request, post.id, [channel.id])).publications[0]!.id
  await untilState(request, id, ["processing"])
  const publishing = await request.delete(`/v1/posts/${post.id}`)
  expect(publishing.status()).toBe(409)
  expect((await publishing.json()).message).toContain("publishing")

  await untilState(request, id, ["published"], 30_000)
  const live = await request.delete(`/v1/posts/${post.id}`)
  expect(live.status()).toBe(409)
  expect((await live.json()).message).toContain("still on a network")

  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 20_000 }).toBe("deleted")
  expect((await request.delete(`/v1/posts/${post.id}`)).status()).toBe(200)
  expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(404)
})

test("a storage failure while deleting is an error, not a post that is publishing", async ({ request }) => {
  const channel = await connectFake(request, unique("del-fail"))
  const created = await json(await request.post("/v1/posts", { data: { body: "Draft whose delete fails", variants: [{ channelId: channel.id, body: "A variant" }] } }), Post)

  const localState = (mode: "on" | "off") =>
    execFileSync("bun", ["--no-env-file", "local-state.ts", "fail-variant-deletes", mode], { cwd: `${import.meta.dirname}/..`, env: { ...process.env, E2E_STATE_DIR: stateDir() } })

  localState("on")

  try {
    const single = await request.delete(`/v1/posts/${created.id}`)
    expect(single.status()).toBe(500)
    const bulk = await request.post("/v1/posts/delete", { data: { postIds: [created.id] } })
    expect(bulk.status()).toBe(500)
  } finally {
    localState("off")
  }

  expect((await request.get(`/v1/posts/${created.id}`)).status()).toBe(200)
  expect((await request.delete(`/v1/posts/${created.id}`)).status()).toBe(200)
})

test("another workspace cannot delete a post", async ({ request, playwright, baseURL }) => {
  const post = await createPost(request, "Not theirs to delete")
  const other = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.71" } })
  expect((await other.post("/api/auth/sign-up/email", { data: await passwordAccount({ ...OWNER, email: `${unique("del-tenant")}@example.com` }, baseURL!) })).status()).toBe(200)
  expect((await other.delete(`/v1/posts/${post.id}`)).status()).toBe(404)
  expect((await request.get(`/v1/posts/${post.id}`)).ok()).toBe(true)
  await other.dispose()
  expect((await request.delete(`/v1/posts/${post.id}`)).status()).toBe(200)
})

test("drafts are listed on the queue and can be deleted there or from the editor", async ({ page, request }) => {
  const listed = await createPost(request, `Draft to delete from the queue ${unique("q")}`)
  const opened = await createPost(request, `Draft to delete from the editor ${unique("e")}`)
  const elsewhereText = `Draft deleted elsewhere ${unique("x")}`
  const elsewhere = await createPost(request, elsewhereText)
  await page.goto("/")
  const drafts = page.getByRole("region", { name: "Drafts" })
  await expect(drafts.getByText(elsewhereText)).toBeVisible()
  expect((await request.delete(`/v1/posts/${elsewhere.id}`)).ok()).toBe(true)
  await expect(drafts.getByText(elsewhereText)).toHaveCount(0)

  const item = drafts.getByTestId("draft").filter({ hasText: "Draft to delete from the queue" })
  await expect(item).toBeVisible()
  await item.getByRole("button", { name: /^Actions for draft/ }).click()
  await item.getByRole("menuitem", { name: "Delete", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click()
  await expect(item).toHaveCount(0)
  expect((await request.get(`/v1/posts/${listed.id}`)).status()).toBe(404)
  await page.screenshot({ path: test.info().outputPath("drafts.png"), fullPage: true })

  await page.goto(`/posts/${opened.id}`)
  await page.getByRole("button", { name: "Post actions" }).click()
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  expect((await request.get(`/v1/posts/${opened.id}`)).status()).toBe(404)
})

test("a copy marked published by its link does not keep its post", async ({ request }) => {
  const handle = unique("by-link")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { publish: "timeout-after", readback: "down" })
  const post = await createPost(request, "Published, confirmed by its link")
  const { publications } = await schedule(request, post.id, [channel.id])
  await untilState(request, publications[0]!.id, ["unconfirmed"])
  const resolved = await request.post(`/v1/publications/${publications[0]!.id}/resolve`, { data: { url: "https://example.com/p/by-link" } })
  expect(resolved.ok(), await resolved.text()).toBe(true)
  expect(await publication(request, publications[0]!.id)).toMatchObject({ state: "published", externalId: null })

  const response = await request.post("/v1/posts/delete", { data: { postIds: [post.id], fromNetworks: true } })
  expect((await json(response, DeletePostsResult)).results).toEqual([{ postId: post.id, status: "deleted" }])
  expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(404)
})
