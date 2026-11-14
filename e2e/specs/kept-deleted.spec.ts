/**
 * A published post stays in PostJr, marked Deleted, after Delete; "Remove from PostJr" then takes it out.
 *
 * Failure modes guarded against:
 * - Delete removes a published post once its network deletions finish, so Threads, Instagram and LinkedIn posts vanish from the
 *   calendar while Bluesky and Mastodon ones read Deleted
 * - the kept post is missing from the calendar month, or from History, or reads Published or Failed instead of Deleted
 * - the kept post is listed under Drafts because all its copies are deleted
 * - the menu still offers Delete on a post with nothing left to delete, or has no way to remove the post
 * - Remove from PostJr runs without asking, asks in other words than agreed, or leaves the post behind
 * - Delete twice on a kept post fails, re-sends a network deletion or removes the post
 * - a post that was never published is kept by Delete instead of removed
 * - the API reports a kept post as removed, or a removed post as kept
 *
 * Screenshots: results/kept-deleted/ (calendar before and after, both dialogs, at 1440 and 390).
 */
import { DeletePostsResult, Post } from "../../packages/domain/src/api.ts"
import { CLIP_MP4 as CLIP, uploadVideo } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { connectFake, createPost, expect, json, later, publication, schedule, test, unique, untilState, type Page } from "../support.ts"

const SHOTS = "results/kept-deleted"
const WIDTHS = [{ width: 1440, height: 900 }, { width: 390, height: 844 }] as const

const shot = (page: Page, name: string, width: number) => page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true })

for (const viewport of WIDTHS) {
  test(`Delete keeps a published post marked Deleted, and Remove from PostJr takes it out (${viewport.width})`, async ({ page, request }) => {
    await page.setViewportSize(viewport)
    const handles = { x: unique(`kd-x-${viewport.width}`), instagram: unique(`kd-ig-${viewport.width}`) }
    const channels = { x: await connectVia(request, "x", handles.x), instagram: await connectVia(request, "instagram", handles.instagram) }
    const asset = (await uploadVideo(request, CLIP, { width: 640, height: 360, durationMs: 3000 })).id
    const body = `Kept after delete ${handles.x}`

    const created = await request.post("/v1/posts", {
      data: { body, media: [{ assetId: asset, alt: "A test pattern" }], schedule: { channelIds: [channels.x, channels.instagram] } },
    })

    expect(created.ok(), await created.text()).toBe(true)
    const post = await json(created, Post)
    const copies = await Promise.all(post.publications.map((p) => untilState(request, p.id, ["published"], 60_000)))

    const inCalendar = page.locator(`[data-testid=calendar-post][data-post="${post.id}"]`)

    const filterTo = async () => {
      await page.getByRole("button", { name: /^Filter/ }).click()
      await page.getByRole("checkbox", { name: handles.x }).check()
      await page.keyboard.press("Escape")
    }

    await page.goto("/calendar")
    await filterTo()
    await expect(inCalendar.first()).toHaveAttribute("data-state", "published")
    await shot(page, "calendar-before", viewport.width)

    await page.goto("/history")
    const block = page.getByTestId("post-block").filter({ hasText: body })
    await block.getByRole("button", { name: /^Actions for/ }).first().click()
    await expect(page.getByRole("menuitem").last()).toHaveText("Delete")
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click()
    const confirm = page.getByRole("alertdialog", { name: "Delete this post?" })
    await expect(confirm).toContainText("PostJr deletes it from X; Instagram doesn't let apps delete posts, so you delete it there by hand. The post stays in PostJr, marked Deleted.")
    await shot(page, "delete-dialog", viewport.width)
    await confirm.getByRole("button", { name: "Delete from social media" }).click()
    await page.getByRole("alertdialog", { name: "Delete these on Instagram" }).getByRole("button", { name: "Done" }).click()

    for (const c of copies) await expect.poll(async () => (await publication(request, c.id)).deletion, { timeout: 30_000 }).toBe("deleted")
    expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(200)

    // Still on the calendar and in History, read as Deleted, and not a draft.
    await page.goto("/calendar")
    await filterTo()
    await expect(inCalendar.first()).toHaveAttribute("data-state", "deleted")
    await shot(page, "calendar-after", viewport.width)
    await page.goto("/history")
    await expect(page.getByTestId("post-block").filter({ hasText: body }).getByTestId("post-summary")).toHaveText("Deleted")
    await page.goto("/")
    await expect(page.getByRole("region", { name: "Drafts" }).getByText(body)).toHaveCount(0)

    // Deleting again is harmless: nothing is sent to a network and the post stays.
    const again = await request.post("/v1/posts/delete", { data: { postIds: [post.id], fromNetworks: true } })
    expect((await json(again, DeletePostsResult)).results).toEqual([{ postId: post.id, status: "kept" }])
    expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(200)

    // Nothing is left to delete, so the menu offers removing the post instead.
    await page.goto("/history")
    const kept = page.getByTestId("post-block").filter({ hasText: body })
    await kept.getByRole("button", { name: /^Actions for/ }).first().click()
    await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toHaveCount(0)
    await expect(page.getByRole("menuitem").last()).toHaveText("Remove from PostJr")
    await page.getByRole("menuitem", { name: "Remove from PostJr" }).click()
    const remove = page.getByRole("alertdialog", { name: "Remove this post from PostJr?" })
    await expect(remove).toContainText("Its copies are already deleted from the networks. This removes the post and its history from PostJr, and cannot be undone.")
    await shot(page, "remove-dialog", viewport.width)
    await remove.getByRole("button", { name: "Keep" }).click()
    expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(200)

    await kept.getByRole("button", { name: /^Actions for/ }).first().click()
    await page.getByRole("menuitem", { name: "Remove from PostJr" }).click()
    await remove.getByRole("button", { name: "Remove", exact: true }).click()
    await expect.poll(async () => (await request.get(`/v1/posts/${post.id}`)).status(), { timeout: 20_000 }).toBe(404)
    await expect(page.getByTestId("post-block").filter({ hasText: body })).toHaveCount(0)

    await page.goto("/calendar")
    await filterTo()
    await expect(inCalendar).toHaveCount(0)
    await shot(page, "calendar-removed", viewport.width)
  })
}

test("a post that was never published is removed by Delete, and a published one is kept", async ({ request }) => {
  const handle = unique("kd-api")
  const channel = await connectFake(request, handle)
  const scheduled = await createPost(request, `Scheduled only ${handle}`)
  await schedule(request, scheduled.id, [channel.id], later())
  const published = await createPost(request, `Published ${handle}`)
  const { publications } = await schedule(request, published.id, [channel.id])
  await untilState(request, publications[0]!.id, ["published"])

  const response = await request.post("/v1/posts/delete", { data: { postIds: [scheduled.id, published.id], fromNetworks: true } })
  expect((await json(response, DeletePostsResult)).results).toEqual([
    { postId: scheduled.id, status: "removed" },
    { postId: published.id, status: "kept", deletedFrom: ["fake"] },
  ])
  expect((await request.get(`/v1/posts/${scheduled.id}`)).status()).toBe(404)
  await expect.poll(async () => (await publication(request, publications[0]!.id)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect((await request.get(`/v1/posts/${published.id}`)).status()).toBe(200)

  // The API's own removal accepts a post whose copies are all deleted.
  expect((await request.delete(`/v1/posts/${published.id}`)).status()).toBe(200)
  expect((await request.get(`/v1/posts/${published.id}`)).status()).toBe(404)
})
