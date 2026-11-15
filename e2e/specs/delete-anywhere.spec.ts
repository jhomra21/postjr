/**
 * Deleting a post from the "…" menu of any row, when some of its copies sit on networks whose APIs cannot delete.
 *
 * Failure modes guarded against:
 * - the row menu has no Delete, or it is not the last entry after a separator
 * - one copy on Instagram or TikTok blocks the whole delete, so the X copy stays live
 * - an Instagram or TikTok copy is reported as deleted from its network, or listed without a way to reach it
 * - TikTok's profile link is labelled as the post
 * - the dialog does not say beforehand what PostJr does and what the person does, or the button gives no sign it is working
 * - a scheduled post's Delete leaves it in the Agenda or publishes it
 * - a network that refuses one deletion stops the others, loses the failed copy, or offers no Retry
 *
 * Screenshots: results/delete-anywhere/ (1440 and 390).
 */
import { Schema } from "effect"
import { DeletePostsResult, Post } from "../../packages/domain/src/api.ts"
import type { TikTokSettings } from "../../packages/domain/src/networks.ts"
import { CLIP_MP4 as CLIP, uploadVideo } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { connectFake, createPost, expect, fakeFor, fakePostsOf, json, publication, schedule, test, unique, untilState, type Page } from "../support.ts"

const SHOTS = "results/delete-anywhere"
const PRIVATE: TikTokSettings = { privacy: "SELF_ONLY" }
const WIDTHS = [{ width: 1440, height: 900 }, { width: 390, height: 844 }] as const

const shot = (page: Page, name: string, width: number) => page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true })

const XPosts = Schema.Struct({ id: Schema.String, handle: Schema.String })

/** A video post to X, Instagram and TikTok at once, published; answers the post and its copies by network. */
const publishedEverywhere = async (request: Parameters<typeof connectFake>[0], tag: string) => {
  const handles = { x: unique(`${tag}-x`), instagram: unique(`${tag}-ig`), tiktok: unique(`${tag}-tt`) }
  const channels = { x: await connectVia(request, "x", handles.x), instagram: await connectVia(request, "instagram", handles.instagram), tiktok: await connectVia(request, "tiktok", handles.tiktok) }
  const asset = (await uploadVideo(request, CLIP, { width: 640, height: 360, durationMs: 3000 })).id
  const body = `Delete from everywhere ${tag}`

  const response = await request.post("/v1/posts", {
    data: {
      body,
      media: [{ assetId: asset, alt: "A test pattern" }],
      variants: [{ channelId: channels.tiktok, body: null, tiktok: PRIVATE }],
      schedule: { channelIds: [channels.x, channels.instagram, channels.tiktok] },
    },
  })

  expect(response.ok(), await response.text()).toBe(true)
  const post = await json(response, Post)

  const copies = await Promise.all(post.publications.map((p) => untilState(request, p.id, ["published"], 60_000)))

  return { post, body, handles, copy: (network: string) => copies.find((c) => c.network === network)! }
}

for (const viewport of WIDTHS) {
  test(`Delete in a history row menu deletes the X copy and lists Instagram and TikTok to delete by hand (${viewport.width})`, async ({ page, request }) => {
    await page.setViewportSize(viewport)
    const { post, body, handles, copy } = await publishedEverywhere(request, `da-${viewport.width}`)
    expect(await fakePostsOf(request, handles.x, XPosts)).toHaveLength(1)

    await page.goto("/history")
    const block = page.getByTestId("post-block").filter({ hasText: body })
    await block.getByRole("button", { name: /^Actions for/ }).first().click()
    const items = page.getByRole("menuitem")
    await expect(items.last()).toHaveText("Delete")
    await shot(page, "menu", viewport.width)
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click()

    const confirm = page.getByRole("alertdialog", { name: "Delete this post?" })
    await expect(confirm).toContainText("PostJr deletes it from X; Instagram and TikTok don't let apps delete posts, so you delete those there by hand.")
    await shot(page, "confirm", viewport.width)
    await confirm.getByRole("button", { name: "Delete from social media" }).click()

    const report = page.getByRole("alertdialog", { name: "Delete these on Instagram and TikTok" })
    await expect(report).toContainText("Deleting from X. Instagram and TikTok don't let apps delete posts: delete them there.")
    const list = report.getByTestId("manual-deletions")
    await expect(list.getByRole("link", { name: "Open the post on Instagram" })).toHaveAttribute("href", copy("instagram").externalUrl!)
    // TikTok gives only the profile's address, so the link says so.
    await expect(list.getByRole("link", { name: "Open your TikTok profile" })).toHaveAttribute("href", copy("tiktok").externalUrl!)
    await expect(list).toContainText(handles.instagram)
    await expect(list).toContainText(handles.tiktok)
    await shot(page, "report", viewport.width)
    await report.getByRole("button", { name: "Done" }).click()

    await expect.poll(async () => (await publication(request, copy("x").id)).deletion, { timeout: 30_000 }).toBe("deleted")
    expect(await fakePostsOf(request, handles.x, XPosts)).toHaveLength(0)
    // The post stays, every copy marked Deleted.
    expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(200)
    expect((await publication(request, copy("instagram").id)).deletion).toBe("deleted")
    expect((await publication(request, copy("tiktok").id)).deletion).toBe("deleted")
    await expect(page.getByTestId("post-block").filter({ hasText: body }).getByTestId("post-summary")).toHaveText("Deleted")
    await shot(page, "after", viewport.width)
  })
}

test("the delete endpoint says which copies went through their API and which are for the owner, with links", async ({ request }) => {
  const { post, handles, copy } = await publishedEverywhere(request, "da-api")

  const refused = await request.post("/v1/posts/delete", { data: { postIds: [post.id] } })
  expect((await json(refused, DeletePostsResult)).results[0]!.status).toBe("refused")

  const response = await request.post("/v1/posts/delete", { data: { postIds: [post.id], fromNetworks: true } })
  const [result] = (await json(response, DeletePostsResult)).results
  expect(result).toMatchObject({ postId: post.id, deletedFrom: ["x"] })
  expect(result!.status).toBe("kept")

  expect([...result!.manual!].toSorted((a, b) => a.network.localeCompare(b.network))).toEqual([
    { publicationId: copy("instagram").id, network: "instagram", handle: copy("instagram").handle, url: copy("instagram").externalUrl },
    { publicationId: copy("tiktok").id, network: "tiktok", handle: copy("tiktok").handle, url: copy("tiktok").externalUrl },
  ])
  await expect.poll(async () => (await publication(request, copy("x").id)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(200)
  expect(await fakePostsOf(request, handles.x, XPosts)).toHaveLength(0)
})

for (const viewport of WIDTHS) {
  test(`Delete in an Agenda row menu removes a scheduled post and nothing is published (${viewport.width})`, async ({ page, request }) => {
    await page.setViewportSize(viewport)
    const handle = unique("da-sched")
    const channel = await connectFake(request, handle)
    const post = await createPost(request, `Scheduled to delete ${handle}`)
    await schedule(request, post.id, [channel.id], Date.now() + 3 * 60 * 60_000)

    await page.goto("/")
    const row = page.getByTestId("agenda-row").filter({ hasText: handle })
    await row.getByRole("button", { name: /^Actions for/ }).click()
    await expect(page.getByRole("menuitem").last()).toHaveText("Delete")
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click()
    const confirm = page.getByRole("alertdialog", { name: "Delete this post?" })
    await expect(confirm).toContainText("It is deleted from PostJr. This cannot be undone.")
    await shot(page, "scheduled-confirm", viewport.width)
    await confirm.getByRole("button", { name: "Delete", exact: true }).click()

    await expect(row).toHaveCount(0)
    expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(404)
    expect(await fakePostsOf(request, handle, XPosts)).toHaveLength(0)
    await shot(page, "scheduled-after", viewport.width)
  })
}

test("a network that refuses its deletion shows Failed with Retry, and the other copies are still deleted", async ({ page, request }) => {
  await page.setViewportSize(WIDTHS[0])
  const [a, b] = [unique("da-fail-a"), unique("da-fail-b")]
  const [first, second] = [await connectFake(request, a), await connectFake(request, b)]
  const post = await createPost(request, `One network refuses ${a}`)
  const { publications } = await schedule(request, post.id, [first.id, second.id])
  await Promise.all(publications.map((p) => untilState(request, p.id, ["published"])))
  const [idA, idB] = [publications.find((p) => p.channelId === first.id)!.id, publications.find((p) => p.channelId === second.id)!.id]

  await fakeFor(request, a, { publish: "error" })
  await page.goto("/history")
  const block = page.getByTestId("post-block").filter({ hasText: `One network refuses ${a}` })
  await block.getByRole("button", { name: /^Actions for/ }).first().click()
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click()
  await page.getByRole("alertdialog", { name: "Delete this post?" }).getByRole("button", { name: "Delete from social media" }).click()

  await expect.poll(async () => (await publication(request, idA)).deletion, { timeout: 30_000 }).toBe("failed")
  await expect.poll(async () => (await publication(request, idB)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect(await fakePostsOf(request, b, XPosts)).toHaveLength(0)
  expect(await fakePostsOf(request, a, XPosts)).toHaveLength(1)
  expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(200)

  const line = page.locator(`[data-testid="publication"][data-handle="${a}"]`)
  await expect(block.getByTestId("post-summary")).toHaveText("Failed")
  await expect(block.getByText("1 failed · 1 deleted")).toBeVisible()
  await expect(line).toContainText("Provider error 503")
  await shot(page, "failed-copy", 1440)

  await fakeFor(request, a, { publish: "ok" })
  await line.getByRole("button", { name: /^Actions for/ }).click()
  await page.getByRole("menuitem", { name: "Retry delete from Test network" }).click()
  await expect.poll(async () => (await publication(request, idA)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(200)
  expect(await fakePostsOf(request, a, XPosts)).toHaveLength(0)
})
