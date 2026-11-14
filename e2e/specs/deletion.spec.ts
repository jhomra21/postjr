/**
 * Failure modes guarded against:
 * - a deletion never reaches the network, or reaches it twice
 * - PostJr reports a post deleted that the network still shows
 * - a refused deletion hides the reason, or leaves the post stuck in "Deleting"
 * - a post that is not published, or already deleted, can be deleted again
 * - another workspace can delete a publication
 * - a network that refuses the token leaves the channel looking healthy
 * - a deleted post stays under the queue's "Published in the last hour"
 */
import { Schema } from "effect"
import { Channel } from "../../packages/domain/src/api.ts"
import { expect, test } from "../support.ts"
import { connectFake, createPost, fakeFor, fakePosts, json, passwordAccount, OWNER, publication, receiptsFor, schedule, SIGNED_OUT, unique, untilState } from "../support.ts"

const untilDeletion = async (request: Parameters<typeof publication>[0], id: string, deletion: string) => {
  await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 20_000 }).toBe(deletion)

  return publication(request, id)
}

test("a published post is deleted from the network once, and only once", async ({ request, playwright, baseURL }) => {
  const handle = unique("delete")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, "post to delete")
  const { publications } = await schedule(request, post.id, [channel.id])
  const id = publications[0]!.id
  await untilState(request, id, ["published"])
  expect(await fakePosts(request, handle)).toHaveLength(1)

  const other = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.50" } })

  try {
    const account = await passwordAccount({ ...OWNER, email: `${unique("delete-tenant")}@example.com` }, baseURL!)
    expect((await other.post("/api/auth/sign-up/email", { data: account })).status()).toBe(200)
    expect((await other.post(`/v1/publications/${id}/delete`)).status()).toBe(404)
  } finally {
    await other.dispose()
  }

  const requested = await request.post(`/v1/publications/${id}/delete`)
  expect(requested.ok(), await requested.text()).toBe(true)
  const deleted = await untilDeletion(request, id, "deleted")
  expect(deleted.state).toBe("published")
  expect(await fakePosts(request, handle)).toHaveLength(0)
  expect(receiptsFor([handle]).filter((r) => r.path.startsWith("/posts/"))).toHaveLength(1)

  expect((await request.post(`/v1/publications/${id}/delete`)).status()).toBe(409)
  const pending = await createPost(request, "never published")
  const scheduled = await schedule(request, pending.id, [channel.id], Date.now() + 2 * 60 * 60_000)
  expect((await request.post(`/v1/publications/${scheduled.publications[0]!.id}/delete`)).status()).toBe(409)
})

test("a refused deletion shows the network's reason and can be tried again from history", async ({ request, page }) => {
  const handle = unique("delete-refused")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, "post the network will not delete at first")
  const { publications } = await schedule(request, post.id, [channel.id])
  const id = publications[0]!.id
  await untilState(request, id, ["published"])

  await fakeFor(request, handle, { publish: "reject" })
  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  const refused = await untilDeletion(request, id, "failed")
  expect(refused.errorMessage).toContain("rejected")
  expect(await fakePosts(request, handle)).toHaveLength(1)

  await fakeFor(request, handle, { publish: "ok" })
  await page.goto("/history")
  const item = page.getByTestId("publication").filter({ has: page.getByText(handle) })
  await expect(item.getByText("rejected", { exact: false })).toBeVisible()
  await item.getByRole("button", { name: /^Actions for/ }).click()
  await expect(item.getByTestId("post-summary")).toHaveText("Failed")
  await item.getByRole("menuitem", { name: "Retry delete from Test network" }).click()
  await expect(item.getByText("Deleted from Test network")).toBeVisible()
  // The state says what the line under it says: it is no longer "Published".
  await expect(item.getByTestId("post-summary")).toHaveText("Deleted")
  await expect(item.getByText("Published", { exact: true })).toHaveCount(0)
  await expect(item.getByRole("link", { name: "View post" })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("deleted.png") })
  expect(await fakePosts(request, handle)).toHaveLength(0)
})

test("a post with one copy deleted and one live says '1 deleted · 1 published', and Deleted once every copy is gone", async ({ request, page }) => {
  const [a, b] = [unique("delete-mixed-a"), unique("delete-mixed-b")]
  const [first, second] = [await connectFake(request, a), await connectFake(request, b)]
  const post = await createPost(request, `mixed deletion ${a}`)
  const { publications } = await schedule(request, post.id, [first.id, second.id])
  await Promise.all(publications.map((p) => untilState(request, p.id, ["published"])))
  const [idA, idB] = [publications.find((p) => p.channelId === first.id)!.id, publications.find((p) => p.channelId === second.id)!.id]

  expect((await request.post(`/v1/publications/${idA}/delete`)).ok()).toBe(true)
  await untilDeletion(request, idA, "deleted")
  await page.goto("/history")
  const block = page.getByTestId("post-block").filter({ hasText: `mixed deletion ${a}` })
  await expect(block.getByText("1 deleted · 1 published")).toBeVisible()
  await expect(block.getByTestId("post-summary")).toHaveText("Published")
  await page.screenshot({ path: test.info().outputPath("deleted-mixed.png"), fullPage: true })

  expect((await request.post(`/v1/publications/${idB}/delete`)).ok()).toBe(true)
  await untilDeletion(request, idB, "deleted")
  await expect(block.getByTestId("post-summary")).toHaveText("Deleted")
  await expect(block.getByText("1 deleted · 1 published")).toHaveCount(0)
})

test("a token the network refuses marks the channel for reconnecting, and deleted posts leave the queue", async ({ request, page }) => {
  const handle = unique("delete-unauth")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, "post whose token gets revoked")
  const { publications } = await schedule(request, post.id, [channel.id])
  const id = publications[0]!.id
  await untilState(request, id, ["published"])

  await page.goto("/")
  // The Agenda names a single copy's account in the row, not in the copy's own element.
  await expect(page.getByTestId("agenda-row").filter({ has: page.getByText(handle) })).toBeVisible()

  await fakeFor(request, handle, { publish: "unauthorized" })
  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  const refused = await untilDeletion(request, id, "failed")
  expect(refused.errorCode).toBe("unauthorized")
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  expect(channels.find((c) => c.id === channel.id)?.status).toBe("needs_reconnect")

  // The retry now explains what to do instead of sending the refused token again.
  expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
  const blocked = await untilDeletion(request, id, "failed")
  expect(blocked.errorCode).toBe("channel_needs_reconnect")
  expect(receiptsFor([handle]).filter((r) => r.path.startsWith("/posts/"))).toHaveLength(1)
  await expect(page.getByTestId("agenda-row").filter({ has: page.getByText(handle) })).toHaveCount(0)
})
