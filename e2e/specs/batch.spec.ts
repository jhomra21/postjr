/**
 * Batch posting and deleting, over REST (MCP is covered in agents.spec.ts).
 *
 * Failure modes guarded against:
 * - one bad item in a bulk create blocks the good ones, or a retry duplicates posts
 * - a bulk create over its documented size is accepted
 * - "delete from the networks" misses a channel, or touches the PostJr post record
 * - "delete everywhere" deletes a post while a copy is still live, or never deletes it once the copies are gone
 * - a post that is still publishing is deleted from under the publisher
 * - a scheduled copy of a post being deleted everywhere still publishes while a network deletion lags
 * - deleting posts with more network copies than one queue batch takes fails halfway and strands them
 * - the web app has no way to select and act on several posts at once, to delete or to publish them
 */
import { BulkCreateResult, DeleteFromNetworksResult, DeletePostsResult } from "../../packages/domain/src/api.ts"
import { expect, test, type APIRequestContext } from "../support.ts"
import { clientId, connectFake, createPost, fakeFor, fakePosts, json, later, MINUTE, publication, schedule, tick, unique, untilState } from "../support.ts"

/** One item of POST /v1/posts/bulk as these tests write it, with the schedule's channels as a plain list. */
interface BulkInput {
  readonly id: string
  readonly body: string
  readonly schedule?: { readonly channelIds: ReadonlyArray<string>; readonly dueAt?: number }
}

const bulk = async (request: APIRequestContext, posts: ReadonlyArray<BulkInput>) => {
  const response = await request.post("/v1/posts/bulk", { data: { posts } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, BulkCreateResult)).results
}

/** Publishes one post to every given channel and waits until each copy is live. */
const publishedTo = async (request: APIRequestContext, body: string, channelIds: ReadonlyArray<string>) => {
  const post = await createPost(request, body)
  const { publications } = await schedule(request, post.id, [...channelIds])

  for (const p of publications) await untilState(request, p.id, ["published"])

  return { postId: post.id, publicationIds: publications.map((p) => p.id) }
}

test("a bulk create keeps the good items when one is bad, and a retry with the same ids adds nothing", async ({ request }) => {
  const handle = unique("bulk")
  const channel = await connectFake(request, handle)

  const items = [
    { id: clientId(), body: "A draft from a batch" },
    { id: clientId(), body: "Scheduled from a batch", schedule: { channelIds: [channel.id], dueAt: later() } },
    { id: clientId(), body: "Published now from a batch", schedule: { channelIds: [channel.id] } },
    { id: clientId(), body: "x".repeat(501), schedule: { channelIds: [channel.id] } },
  ]

  const first = await bulk(request, items)
  expect(first.map((r) => r.index)).toEqual([0, 1, 2, 3])
  expect(first.slice(0, 3).map((r) => r.post?.id)).toEqual(items.slice(0, 3).map((i) => i.id))
  expect(first[3]!.error).toMatchObject({ code: "Invalid", problems: { [channel.id]: [expect.stringContaining("500 characters")] } })
  await untilState(request, first[2]!.post!.publications[0]!.id, ["published"])

  const again = await bulk(request, items.slice(0, 3))
  expect(again.map((r) => r.post?.id)).toEqual(items.slice(0, 3).map((i) => i.id))
  expect(await fakePosts(request, handle)).toHaveLength(1)

  const tooMany = await request.post("/v1/posts/bulk", { data: { posts: Array.from({ length: 21 }, (_, i) => ({ body: `post ${i}` })) } })
  expect(tooMany.status()).toBe(422)
})

test("deleting from the networks removes every copy of a post and keeps the post", async ({ request }) => {
  const [a, b] = [unique("net-a"), unique("net-b")]
  const channels = await Promise.all([connectFake(request, a), connectFake(request, b)])
  const live = await publishedTo(request, "On two networks", channels.map((c) => c.id))
  const draft = await createPost(request, "Never published")
  const response = await request.post("/v1/publications/delete", { data: { postIds: [live.postId, draft.id] } })
  expect(response.ok(), await response.text()).toBe(true)
  const { results } = await json(response, DeleteFromNetworksResult)
  expect(results.map((r) => r.publicationId).sort()).toEqual([...live.publicationIds].sort())
  expect(results.every((r) => r.status === "pending")).toBe(true)

  for (const id of live.publicationIds) await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 20_000 }).toBe("deleted")
  expect(await fakePosts(request, a)).toHaveLength(0)
  expect(await fakePosts(request, b)).toHaveLength(0)
  expect((await request.get(`/v1/posts/${live.postId}`)).ok()).toBe(true)

  const skipped = await request.post("/v1/publications/delete", { data: { publicationIds: [live.publicationIds[0], "01NOTAREALPUBLICATIONID000"] } })
  const second = (await json(skipped, DeleteFromNetworksResult)).results
  expect(second.map((r) => r.status)).toEqual(["skipped", "skipped"])
})

test("deleting posts everywhere waits for the networks, refuses what is still publishing, and deletes drafts at once", async ({ request }) => {
  const [a, b, slow] = [unique("all-a"), unique("all-b"), unique("all-slow")]
  const channels = await Promise.all([connectFake(request, a), connectFake(request, b), connectFake(request, slow)])
  await fakeFor(request, slow, { processMs: 30_000 })
  const live = await publishedTo(request, "Delete me everywhere", [channels[0]!.id, channels[1]!.id])
  const draft = await createPost(request, "A draft deleted in the same batch")
  const publishing = await createPost(request, "Still publishing")
  const inFlight = (await schedule(request, publishing.id, [channels[2]!.id])).publications[0]!.id
  await untilState(request, inFlight, ["processing"])

  const strict = await request.post("/v1/posts/delete", { data: { postIds: [live.postId] } })
  expect((await json(strict, DeletePostsResult)).results[0]!.status).toBe("refused")

  const response = await request.post("/v1/posts/delete", { data: { postIds: [live.postId, draft.id, publishing.id], fromNetworks: true } })
  expect(response.ok(), await response.text()).toBe(true)
  const { results } = await json(response, DeletePostsResult)
  expect(results).toEqual([
    { postId: live.postId, status: "kept", deletedFrom: ["fake"] },
    { postId: draft.id, status: "removed" },
    { postId: publishing.id, status: "refused", message: expect.stringContaining("publishing") },
  ])
  expect((await request.get(`/v1/posts/${draft.id}`)).status()).toBe(404)

  for (const id of live.publicationIds) await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect((await request.get(`/v1/posts/${live.postId}`)).status()).toBe(200)
  expect(await fakePosts(request, a)).toHaveLength(0)
  expect(await fakePosts(request, b)).toHaveLength(0)
  expect((await request.get(`/v1/posts/${publishing.id}`)).ok()).toBe(true)
})

test("deleting a post everywhere cancels its scheduled copies, so a lagging network deletion cannot let one publish", async ({ request }) => {
  const [live, queued] = [unique("cancel-live"), unique("cancel-queued")]
  const channels = await Promise.all([connectFake(request, live), connectFake(request, queued)])
  const post = await publishedTo(request, "Live on one network, scheduled on another", [channels[0]!.id])
  const due = later()
  const scheduled = (await schedule(request, post.postId, [channels[1]!.id], due)).publications.find((p) => p.channelId === channels[1]!.id)!.id
  await fakeFor(request, live, { publish: "error" })

  const response = await request.post("/v1/posts/delete", { data: { postIds: [post.postId], fromNetworks: true } })
  expect((await json(response, DeletePostsResult)).results).toEqual([{ postId: post.postId, status: "kept", deletedFrom: ["fake"] }])
  expect((await publication(request, scheduled)).state).toBe("cancelled")
  await tick(request, due + MINUTE)
  expect((await publication(request, scheduled)).state).toBe("cancelled")
  expect(await fakePosts(request, queued)).toHaveLength(0)
  await fakeFor(request, live, { publish: "ok" })
})

test("deleting posts with more network copies than one queue batch deletes them all", async ({ request }) => {
  test.setTimeout(240_000)
  const handles = [unique("many-a"), unique("many-b")]
  const channelIds = (await Promise.all(handles.map((h) => connectFake(request, h)))).map((c) => c.id)
  const items = Array.from({ length: 51 }, (_, n) => ({ id: clientId(), body: `Copy ${n}`, schedule: { channelIds } }))
  const created = []

  for (let i = 0; i < items.length; i += 20) created.push(...(await bulk(request, items.slice(i, i + 20))))
  const copies = created.flatMap((r) => r.post!.publications.map((p) => p.id))
  expect(copies).toHaveLength(102)

  for (const id of copies) await untilState(request, id, ["published"], 120_000)

  const response = await request.post("/v1/posts/delete", { data: { postIds: items.map((i) => i.id), fromNetworks: true } })
  expect(response.ok(), await response.text()).toBe(true)

  for (const h of handles) await expect.poll(async () => (await fakePosts(request, h)).length, { timeout: 120_000 }).toBe(0)

  for (const id of copies) await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 30_000 }).toBe("deleted")

  for (const { id } of items) expect((await request.get(`/v1/posts/${id}`)).status()).toBe(200)
})

test("the web app selects several drafts or publications and acts on them together", async ({ page, request }) => {
  const handle = unique("bulk-ui")
  const channel = await connectFake(request, handle)
  const marker = unique("sel")
  const drafts = await Promise.all([1, 2].map((n) => createPost(request, `Selected draft ${n} ${marker}`)))
  const live = await Promise.all([1, 2].map((n) => publishedTo(request, `Selected live ${n} ${marker}`, [channel.id])))

  await page.goto("/")
  const draftList = page.getByRole("region", { name: "Drafts" })
  const bar = page.getByRole("toolbar", { name: "Selected drafts" })
  await draftList.getByRole("button", { name: "Select", exact: true }).click()

  for (const n of [1, 2]) await draftList.getByRole("checkbox", { name: `Select draft: Selected draft ${n} ${marker}` }).check()
  await expect(bar).toContainText("2 selected")
  await bar.getByRole("button", { name: "Delete selected" }).click()
  await bar.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(draftList.getByText(marker)).toHaveCount(0)

  for (const d of drafts) expect((await request.get(`/v1/posts/${d.id}`)).status()).toBe(404)

  // Posting several drafts at once: same channels, published now.
  const target = unique("bulk-ui-pub")
  await connectFake(request, target)
  await Promise.all([1, 2].map((n) => createPost(request, `Batch publish ${n} ${marker}`)))
  await page.reload()
  await draftList.getByRole("button", { name: "Select", exact: true }).click()

  for (const n of [1, 2]) await draftList.getByRole("checkbox", { name: `Select draft: Batch publish ${n} ${marker}` }).check()
  await bar.getByRole("button", { name: "Schedule selected" }).click()
  const sheet = page.getByRole("dialog", { name: "Schedule 2 drafts" })
  await sheet.getByRole("checkbox", { name: target }).check()
  await sheet.getByRole("button", { name: "Publish 2" }).click()
  await expect.poll(async () => (await fakePosts(request, target)).length, { timeout: 20_000 }).toBe(2)

  await page.goto("/history")
  await page.getByRole("button", { name: "Select", exact: true }).click()

  for (const n of [1, 2]) await page.getByRole("checkbox", { name: new RegExp(`Select publication: Selected live ${n} ${marker}`) }).check()
  await page.getByRole("button", { name: "Delete selected from networks (2)" }).click()
  await page.getByRole("button", { name: "Delete", exact: true }).click()

  for (const n of [1, 2]) {
    const item = page.getByTestId("post-block").filter({ hasText: `Selected live ${n} ${marker}` })
    await expect(item.getByText("Deleted from Test network")).toBeVisible({ timeout: 20_000 })
  }

  await page.screenshot({ path: test.info().outputPath("bulk-history.png"), fullPage: true })
  expect(await fakePosts(request, handle)).toHaveLength(0)

  for (const l of live) expect((await request.get(`/v1/posts/${l.postId}`)).ok()).toBe(true)

  // "Delete" from the editor: off the network; the post stays, marked Deleted.
  const everywhere = await publishedTo(request, `Delete from the editor ${marker}`, [channel.id])
  await page.goto(`/posts/${everywhere.postId}`)
  await page.getByRole("button", { name: "Post actions" }).click()
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete from social media" }).click()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await expect.poll(async () => (await publication(request, everywhere.publicationIds[0]!)).deletion, { timeout: 20_000 }).toBe("deleted")
  expect((await request.get(`/v1/posts/${everywhere.postId}`)).status()).toBe(200)
  expect(await fakePosts(request, handle)).toHaveLength(0)
})
