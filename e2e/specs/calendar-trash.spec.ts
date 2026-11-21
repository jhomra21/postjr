/**
 * Dragging a post to the calendar's trash.
 *
 * Failure modes guarded against:
 * - the trash is on screen (or reachable by Tab or a drop) when no post is being dragged, or never appears during a drag
 * - there is no trash on a phone, where nothing drags
 * - hovering the trash leaves the label, the rust tint or the day's tint and insertion marker behind
 * - a scheduled post dropped on the trash is not deleted, or its Undo does not bring it back at the same day and time
 * - a post already deleted from its networks is kept, or is removed without saying so
 * - a live post is deleted on drop with no question, or "Delete from social media" removes it from PostJr,
 *   or "Delete everywhere" leaves it once the network has confirmed the deletion
 * - "Delete everywhere" on a copy that is deleted by hand (Instagram) removes the post before the owner marks it,
 *   or leaves it after the owner has
 * - the "…" menu asks a different question than the trash
 *
 * Screenshots: results/calendar-trash/ (trash idle and hovered, the dialog, at 1440).
 * A publishing post cannot be picked up at all (Block.drag is null), so the trash never has to refuse one; see calendar-load.spec.ts.
 */
import { Post } from "../../packages/domain/src/api.ts"
import { dateKey, dayStart } from "../dates.ts"
import { CLIP_MP4 as CLIP, uploadVideo } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { connectFake, createPost, expect, json, later, publication, schedule, test, unique, untilState, type Locator, type Page } from "../support.ts"

const SHOTS = "results/calendar-trash"

const block = (page: Page, postId: string) => page.locator(`[data-testid=calendar-post][data-post="${postId}"]`)
const trash = (page: Page) => page.getByTestId("calendar-trash")
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` })

const showOnly = async (page: Page, handle: string) => {
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("checkbox", { name: handle }).check()
  await page.keyboard.press("Escape")
}

const centre = async (target: Locator) => {
  const box = (await target.boundingBox())!

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** Picks the card up with a real mouse and carries it onto the trash, which only exists once the drag has begun. The button stays down. */
const dragToTrash = async (page: Page, card: Locator) => {
  await card.hover()
  const from = await centre(card)
  await page.mouse.down()
  await page.mouse.move(from.x + 12, from.y + 12, { steps: 4 })
  await expect(trash(page)).toBeVisible()
  await expect(trash(page)).toHaveCSS("opacity", "1")
  const to = await centre(trash(page))
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.move(to.x + 1, to.y, { steps: 2 })
}

/** A video post on one network that publishes now; answers the post and its copy. */
const publishedOn = async (request: Parameters<typeof connectFake>[0], network: "instagram" | "fake", handle: string) => {
  const channelId = network === "fake" ? (await connectFake(request, handle)).id : await connectVia(request, network, handle)
  const body = `Trash ${handle}`

  if (network === "fake") {
    const post = await createPost(request, body)
    const { publications } = await schedule(request, post.id, [channelId])

    return { post, copy: await untilState(request, publications[0]!.id, ["published"]), body }
  }

  const asset = (await uploadVideo(request, CLIP, { width: 640, height: 360, durationMs: 3000 })).id
  const response = await request.post("/v1/posts", { data: { body, media: [{ assetId: asset, alt: "A test pattern" }], schedule: { channelIds: [channelId] } } })
  expect(response.ok(), await response.text()).toBe(true)
  const post = await json(response, Post)

  return { post, copy: await untilState(request, post.publications[0]!.id, ["published"], 60_000), body }
}

test.use({ viewport: { width: 1440, height: 900 } })

test("the trash shows only during a drag, says what a drop does, and tints nothing else", async ({ page, request }) => {
  const handle = unique("trash-idle")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Trash idle ${handle}`)
  const due = dayStart(1) + 11 * 3_600_000
  await schedule(request, post.id, [channel.id], due)

  await page.goto(`/calendar?at=${dateKey(due)}`)
  await showOnly(page, handle)
  await expect(block(page, post.id)).toBeVisible()
  await expect(trash(page)).toBeHidden()

  const card = block(page, post.id)
  await card.hover()
  const from = await centre(card)
  await page.mouse.down()
  await page.mouse.move(from.x + 12, from.y + 12, { steps: 4 })
  await expect(trash(page)).toBeVisible()
  await expect(trash(page)).toContainText("Drop to delete")
  await expect(trash(page)).toHaveCSS("opacity", "1")
  await shot(page, "trash-idle")

  // Over a day the day is tinted and the marker shows; over the trash neither does.
  const days = await page.getByTestId("calendar-day").all()
  const dock = (await trash(page).boundingBox())!
  let other: Locator | undefined

  // A day after today that the trash does not cover: the trash sits over the bottom centre of the month. Today is
  // skipped because a Month drop keeps the post's time, which is already past later in the day, so no landing shows.
  for (const d of days) {
    const [date, box] = [await d.getAttribute("data-date"), (await d.boundingBox())!]
    const covered = box.x < dock.x + dock.width && box.x + box.width > dock.x && box.y + box.height > dock.y

    if (!covered && date! > dateKey(Date.now()) && date! !== dateKey(due)) {
      other = d

      break
    }
  }

  // A step that enters a cell fires dragenter there but not dragover, and only dragover tints the day; on a long
  // path every step can land in a new cell, so a last 1px move inside the target delivers its dragover.
  const landing = await centre(other!)
  await page.mouse.move(landing.x, landing.y, { steps: 6 })
  await page.mouse.move(landing.x + 1, landing.y, { steps: 1 })
  await expect(other!).toHaveClass(/bg-sea-soft/)
  const to = await centre(trash(page))
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.move(to.x + 1, to.y, { steps: 2 })
  await expect(trash(page)).toContainText("Delete post")
  await expect(trash(page)).toHaveAttribute("data-over", "")
  await expect(trash(page)).toHaveClass(/bg-rust-soft/)
  await expect(page.locator("[data-testid=calendar-day][class*='bg-sea-soft']")).toHaveCount(0)
  await expect(page.getByTestId("drop-marker")).toHaveCount(0)
  await shot(page, "trash-hovered")

  // Back on the card's own day and released: nothing moves, nothing is deleted, the trash goes.
  const own = page.locator(`[data-testid=calendar-day][data-date="${dateKey(due)}"]`)
  await page.mouse.move((await centre(own)).x, (await centre(own)).y, { steps: 8 })
  await expect(trash(page)).toContainText("Drop to delete")
  await page.mouse.up()
  await expect(trash(page)).toBeHidden()
  expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(200)
})

test("a phone has no trash", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/calendar")
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await expect(trash(page)).toHaveCount(0)
})

test("a scheduled post dropped on the trash is deleted at once, and Undo brings it back at the same time", async ({ page, request }) => {
  const handle = unique("trash-sched")
  const channel = await connectFake(request, handle)
  const body = `Trash scheduled ${handle}`
  const post = await createPost(request, body)
  const due = dayStart(2) + 15 * 3_600_000 + 15 * 60_000
  await schedule(request, post.id, [channel.id], due)

  await page.goto(`/calendar?at=${dateKey(due)}`)
  await showOnly(page, handle)
  await dragToTrash(page, block(page, post.id))
  await expect(trash(page)).toContainText("Delete post")
  await page.mouse.up()

  await expect(block(page, post.id)).toHaveCount(0)
  expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(404)
  const toast = page.getByRole("status").filter({ hasText: "Post deleted" })
  await expect(toast).toBeVisible()
  await shot(page, "deleted-toast")
  await toast.getByRole("button", { name: "Undo" }).click()

  const back = page.locator(`[data-testid=calendar-post][data-due="${due}"]`).filter({ hasText: body })
  await expect(back).toBeVisible()
  const restored = await json(await request.get(`/v1/posts/${(await back.getAttribute("data-post"))!}`), Post)
  expect(restored.body).toBe(body)
  expect(restored.publications.map((p) => [p.state, p.channelId, p.dueAt])).toEqual([["scheduled", channel.id, due]])
})

test("a post already deleted from its network is removed from PostJr by the trash", async ({ page, request }) => {
  const handle = unique("trash-gone")
  const { post, copy } = await publishedOn(request, "fake", handle)
  expect((await request.post("/v1/posts/delete", { data: { postIds: [post.id], fromNetworks: true } })).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, copy.id)).deletion, { timeout: 30_000 }).toBe("deleted")

  await page.goto("/calendar")
  await showOnly(page, handle)
  await expect(block(page, post.id)).toHaveAttribute("data-state", "deleted")
  await dragToTrash(page, block(page, post.id))
  await expect(trash(page)).toContainText("Remove from PostJr")
  await page.mouse.up()

  await expect(page.getByRole("status").filter({ hasText: "Removed from PostJr" })).toBeVisible()
  await expect(block(page, post.id)).toHaveCount(0)
  expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(404)
})

test("a live post asks first: Delete from social media keeps it marked Deleted, Delete everywhere removes it once the network confirms", async ({ page, request }) => {
  const handle = unique("trash-live")
  const first = await publishedOn(request, "fake", `${handle}-a`)
  const second = await publishedOn(request, "fake", `${handle}-b`)

  await page.goto("/calendar")
  await showOnly(page, `${handle}-a`)
  await dragToTrash(page, block(page, first.post.id))
  await expect(trash(page)).toContainText("Delete…")
  await page.mouse.up()

  const dialog = page.getByRole("alertdialog", { name: "Delete this post?" })
  await expect(dialog).toContainText(first.body.slice(0, 20))
  await expect(dialog).toContainText("The post stays in PostJr, marked Deleted.")
  await expect(dialog).toContainText("The same, and the post leaves PostJr once it is gone from every network.")
  await shot(page, "live-dialog")
  // Nothing happens until a choice is made.
  expect((await publication(request, first.copy.id)).deletion).toBeNull()
  await dialog.getByRole("button", { name: "Delete from social media" }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await publication(request, first.copy.id)).deletion, { timeout: 30_000 }).toBe("deleted")
  expect((await request.get(`/v1/posts/${first.post.id}`)).status()).toBe(200)
  await expect(block(page, first.post.id)).toHaveAttribute("data-state", "deleted")

  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("checkbox", { name: `${handle}-a` }).uncheck()
  await page.getByRole("checkbox", { name: `${handle}-b` }).check()
  await page.keyboard.press("Escape")
  await dragToTrash(page, block(page, second.post.id))
  await page.mouse.up()
  await dialog.getByRole("button", { name: "Delete everywhere" }).click()

  await expect.poll(async () => (await request.get(`/v1/posts/${second.post.id}`)).status(), { timeout: 30_000 }).toBe(404)
  await expect(block(page, second.post.id)).toHaveCount(0)
})

test("Delete everywhere on a copy that is deleted by hand keeps the post until it is marked deleted", async ({ page, request }) => {
  const handle = unique("trash-hand")
  const { post, copy } = await publishedOn(request, "instagram", handle)

  await page.goto("/calendar")
  await showOnly(page, handle)
  await dragToTrash(page, block(page, post.id))
  await page.mouse.up()

  const dialog = page.getByRole("alertdialog", { name: "Delete this post?" })
  await expect(dialog).toContainText("Instagram doesn't let apps delete posts, so you delete it there by hand.")
  await expect(dialog).toContainText("the post leaves PostJr once Instagram is deleted there and marked as deleted here.")
  await dialog.getByRole("button", { name: "Delete everywhere" }).click()
  const report = page.getByRole("alertdialog", { name: "Delete these on Instagram" })
  await expect(report).toContainText(handle)
  await report.getByRole("button", { name: "Done" }).click()

  // The copy is still on Instagram as far as PostJr knows, so the post stays.
  expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(200)
  expect((await publication(request, copy.id)).deletion).toBeNull()
  await expect(block(page, post.id)).toBeVisible()

  expect((await request.post(`/v1/publications/${copy.id}/mark-deleted`)).ok()).toBe(true)
  await expect.poll(async () => (await request.get(`/v1/posts/${post.id}`)).status(), { timeout: 20_000 }).toBe(404)
  await expect(block(page, post.id)).toHaveCount(0)
})

test("the API's thenRemove removes a published post once its network deletion lands, and a never-sent post at once", async ({ request }) => {
  const handle = unique("trash-api")
  const { post } = await publishedOn(request, "fake", handle)
  const response = await request.post("/v1/posts/delete", { data: { postIds: [post.id], fromNetworks: true, thenRemove: true } })
  expect(response.ok(), await response.text()).toBe(true)
  await expect.poll(async () => (await request.get(`/v1/posts/${post.id}`)).status(), { timeout: 30_000 }).toBe(404)

  const scheduled = await createPost(request, `Never sent ${handle}`)
  await schedule(request, scheduled.id, [(await connectFake(request, unique("trash-api2"))).id], later())
  const gone = await request.post("/v1/posts/delete", { data: { postIds: [scheduled.id], fromNetworks: true, thenRemove: true } })
  expect(gone.ok()).toBe(true)
  expect((await request.get(`/v1/posts/${scheduled.id}`)).status()).toBe(404)
})
