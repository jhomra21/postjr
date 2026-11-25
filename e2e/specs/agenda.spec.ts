/**
 * The shell and the agenda: the sidebar's accounts and warnings, the agenda's
 * "Needs attention", groups on the Accounts page and
 * in the composer, and the phone layout.
 *
 * Failure modes guarded against:
 * - a failed copy is listed under its day instead of under Needs attention, or not at all
 * - an account that needs reconnecting gets no warning card, or the card does not say which account
 * - the sidebar lists a connected account as missing, or a missing network without a way to connect it
 * - a group made on the Accounts page does not reach the composer, or choosing it does not choose its accounts
 * - on a phone the sidebar covers the page, or the menu does not open it
 * - a long handle or link widens the page on a phone, or pushes the unconfirmed form (the only way to resolve a copy) off the screen
 * - the Agenda and the sidebar badge disagree on how many copies need attention, or the cap on the list hides the rest without a word
 * - a post whose copies all failed is listed twice, under Needs attention and under Drafts, with its own Delete
 * - a rate-limited copy looks like any other scheduled copy
 * - a row's thumbnail is missing for a post past the first page of posts, or costs a media lookup per row
 * - a video post's thumbnail is an empty box because the browser refused to load the video
 */
import { Schema } from "effect"
import { Group, Post, Publication } from "../../packages/domain/src/api.ts"
import { CLIP_MP4, LANDSCAPE_PNG, uploadImage, uploadVideo } from "../fixtures.ts"
import { expect, workspaceState, test } from "../support.ts"
import { connectFake, createPost, fake, fakeFor, json, later, publication, schedule, unique, untilState } from "../support.ts"

test.afterEach(async ({ request }) => fake(request, "ok"))

test("a failed copy needs attention, and an account that needs reconnecting gets a card in the sidebar", async ({ page, request }) => {
  const handle = unique("attn")
  const channel = await connectFake(request, handle)
  const rejected = await createPost(request, `Rejected copy ${handle}`)
  await fake(request, "reject")
  const failed = await schedule(request, rejected.id, [channel.id])
  await untilState(request, failed.publications[0]!.id, ["failed"])
  await fake(request, "ok")
  const upcoming = await createPost(request, `Still to go ${handle}`)
  await schedule(request, upcoming.id, [channel.id], later(30))

  await page.goto("/")
  await expect(page).toHaveURL(/\/agenda$/)
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  const attention = page.getByRole("region", { name: /Needs attention/ })
  const row = attention.locator(`[data-testid=publication][data-handle="${handle}"]`)
  await expect(row).toHaveAttribute("data-state", "failed")
  await expect(attention).toContainText("rejected this post")
  await expect(page.locator(`[data-testid=agenda-row][data-post="${upcoming.id}"] [data-testid=publication]`)).toHaveAttribute("data-state", "scheduled")
  await expect(page.getByTestId("next-departure")).toContainText("Still to go")
  await expect(page.locator(`[data-testid=sidebar-account]`).filter({ hasText: handle })).toHaveAttribute("data-status", "active")
  await expect(page.getByTestId("reconnect-notice")).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("agenda.png"), fullPage: true })

  // A 401 from the network marks the account; the warning moves into the sidebar, with the copies at risk.
  const breaking = await createPost(request, `Breaks the account ${handle}`)
  await fake(request, "unauthorized")
  const broken = await schedule(request, breaking.id, [channel.id])
  await untilState(request, broken.publications[0]!.id, ["failed"])
  const notice = page.getByRole("status")
  await expect(notice).toContainText(`${handle} needs reconnecting. 1 scheduled copy will fail without it.`)
  await expect(notice.getByRole("link", { name: "Reconnect" })).toHaveAttribute("href", "/accounts")
  await expect(page.locator(`[data-testid=sidebar-account]`).filter({ hasText: handle })).toHaveAttribute("data-status", "needs_reconnect")
  await expect(page.locator(`[data-testid=agenda-row][data-post="${upcoming.id}"]`)).toContainText("needs reconnect")
  await page.screenshot({ path: test.info().outputPath("agenda-reconnect.png"), fullPage: true })
})

test("Retry cancels the replaced failure, removes it from attention, and keeps its reason in History", async ({ page, request }) => {
  // Failure modes guarded against:
  // - a failed copy remains in Needs attention or the Calendar after Retry
  // - the failed copy disappears from History or loses its reason when cancelled
  // - the single-copy menu describes deletion of that copy only, or fails to cancel it when deleting the whole post
  const handle = unique("retry-delete")
  const body = `Retry then delete ${handle}`
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { publish: "reject" })
  const post = await createPost(request, body)
  const failed = (await schedule(request, post.id, [channel.id])).publications[0]!
  await untilState(request, failed.id, ["failed"])

  await page.goto("/history")
  const failedRow = page.locator('[data-testid="publication"][data-state="failed"]').filter({ hasText: body })
  await expect(failedRow).toBeVisible()
  await fakeFor(request, handle, { publish: "ok" })
  await failedRow.getByRole("button", { name: /^Actions for/ }).click()
  await page.getByRole("menuitem", { name: "Retry", exact: true }).click()
  await expect.poll(async () => (await json(await request.get(`/v1/publications?state=published&limit=200`), Schema.Array(Publication))).some((copy) => copy.postId === post.id)).toBe(true)

  const attentionCopies = await json(await request.get("/v1/publications?state=failed&limit=200"), Schema.Array(Publication))
  expect(attentionCopies.some((copy) => copy.postId === post.id)).toBe(false)
  const historyCopies = await json(await request.get("/v1/publications?state=published,failed,cancelled&limit=200"), Schema.Array(Publication))
  expect(historyCopies.some((copy) => copy.id === failed.id && copy.state === "cancelled")).toBe(true)
  expect((await publication(request, failed.id)).errorMessage).toBeTruthy()

  await page.goto("/agenda")
  await expect(page.getByRole("region", { name: /Needs attention/ })).toHaveCount(0)
  await expect(page.locator('a[href="/agenda"] [aria-label$="needs attention"]')).toHaveCount(0)
  await page.goto("/calendar")
  await expect(page.locator(`[data-testid=calendar-post][data-post="${post.id}"][data-state=failed]`)).toHaveCount(0)

  await page.goto("/history")
  const cancelledHistory = page.locator('[data-testid="publication"][data-state="cancelled"]').filter({ hasText: handle })
  await expect(cancelledHistory).toBeVisible()
  await expect(cancelledHistory).toContainText("rejected this post")
  await cancelledHistory.getByRole("button", { name: /^Actions for/ }).click()
  await expect(page.getByRole("menuitem", { name: "Retry", exact: true })).toHaveCount(0)
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click()
  const dialog = page.getByRole("alertdialog", { name: "Delete this post?" })
  await expect(dialog.getByRole("button", { name: "Delete from social media" })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Delete everywhere" })).toBeVisible()
  await expect(dialog).not.toContainText("It is deleted from PostJr.")
  await dialog.getByRole("button", { name: "Delete from social media" }).click()
  await expect.poll(async () => (await publication(request, failed.id)).state).toBe("cancelled")
  await page.goto("/agenda")
  await expect(page.getByRole("region", { name: /Needs attention/ })).toHaveCount(0)
})

test("groups are made on the Accounts page, and a group is one choice in the composer", async ({ page, request }) => {
  const connect = async (handle: string) => ({ handle, id: (await connectFake(request, handle)).id })
  const [a, b] = await Promise.all([connect(unique("grp-a")), connect(unique("grp-b"))])
  const name = unique("Personal")
  await page.goto("/accounts")
  await expect(page.getByRole("heading", { name: "Accounts" })).toBeVisible()
  // The sidebar folds the networks this instance offers but has no account on into one row.
  await expect(page.getByTestId("sidebar-connect")).toHaveAttribute("href", "/accounts")

  const groups = page.getByRole("region", { name: "Groups" })
  await page.getByRole("button", { name: "New group" }).click()
  await page.getByLabel("New group name").fill(name)
  await page.getByRole("button", { name: "Create group" }).click()
  const group = groups.getByTestId("group").filter({ has: page.getByRole("heading", { name }) })
  await expect(group).toBeVisible()
  await group.getByRole("button", { name: `Manage group ${name}` }).click()
  const manage = page.getByRole("dialog", { name: `Manage group ${name}` })
  await manage.getByRole("checkbox", { name: `${name}: ${a.handle} on Test network` }).check()
  await manage.getByRole("checkbox", { name: `${name}: ${b.handle} on Test network` }).check()
  await manage.getByRole("switch", { name: "Show in composer" }).check()
  await manage.getByRole("button", { name: "Done" }).click()
  await expect.poll(async () => (await json(await request.get("/v1/groups"), Schema.Array(Group))).find((g) => g.name === name))
    .toEqual(expect.objectContaining({ channelIds: [a.id, b.id], publishTarget: true }))
  await page.screenshot({ path: test.info().outputPath("accounts-groups.png"), fullPage: true })

  await page.goto("/compose")
  await page.getByRole("button", { name: "Add recipient" }).click()
  const choice = page.getByRole("checkbox", { name: `Group: ${name}` })
  await choice.check()

  for (const c of [a, b]) await expect(page.getByRole("checkbox", { name: new RegExp(c.handle) })).toBeChecked()
  await choice.uncheck()

  for (const c of [a, b]) await expect(page.getByRole("checkbox", { name: new RegExp(c.handle) })).not.toBeChecked()
  await page.getByRole("checkbox", { name: new RegExp(a.handle) }).check()
  await expect(choice).not.toBeChecked()
  await page.getByRole("checkbox", { name: new RegExp(b.handle) }).check()
  await expect(choice).toBeChecked()
})

test("on a phone the sidebar folds into a menu, and the month is a list of days", async ({ browser, baseURL, request }) => {
  const handle = unique("phone")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Seen on a phone ${handle}`)
  await schedule(request, post.id, [channel.id], later())
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await page.goto("/agenda")
  const menu = page.getByRole("button", { name: "Menu", exact: true })
  await expect(menu).toBeVisible()
  await expect(page.getByRole("link", { name: "Calendar", exact: true })).toBeHidden()
  await menu.click()
  await expect(page.getByRole("link", { name: "Calendar", exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("phone-menu.png") })
  await page.getByRole("link", { name: "Calendar", exact: true }).click()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(page.getByRole("link", { name: "Calendar", exact: true })).toBeHidden()
  await expect(page.getByTestId("calendar-month")).toBeHidden()
  await expect(page.locator(`[data-testid=calendar-post][data-post="${post.id}"]`)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("phone-calendar.png"), fullPage: true })
  await context.close()
})

test("on a phone a long handle and a long link stay inside the screen, and the unconfirmed form can be reached and used", async ({ browser, baseURL, request }) => {
  const handle = `${unique("long")}-${"x".repeat(70)}`
  const channel = await connectFake(request, handle)
  await fake(request, "timeout-after", { readback: "down" })
  const post = await createPost(request, `Read https://example.com/${"a".repeat(280)}`)
  const { publications } = await schedule(request, post.id, [channel.id])
  await untilState(request, publications[0]!.id, ["unconfirmed"])
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()

  await page.goto("/agenda")
  const row = page.getByTestId("publication").filter({ hasText: handle })
  await expect(row).toHaveAttribute("data-state", "unconfirmed")
  await expect(row.getByPlaceholder("Paste the live post URL")).toBeVisible()
  // Nothing of the page reaches past the screen (a toast sliding in is not the page).
  expect(await page.evaluate(() => [...document.querySelectorAll("main *")].flatMap((el) => (el.getBoundingClientRect().right > 361 ? [el.className] : [])))).toEqual([])
  expect(await page.evaluate(() => document.querySelector("main")!.scrollWidth)).toBeLessThanOrEqual(360)

  for (const control of [row.getByPlaceholder("Paste the live post URL"), row.getByRole("button", { name: "It was published" }), row.getByRole("button", { name: "Publish again" }), row.getByRole("button", { name: "Cancel" })]) {
    const box = (await control.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(360)
  }

  await page.screenshot({ path: test.info().outputPath("agenda-phone-unconfirmed.png"), fullPage: true })
  // The network stays unreadable until here: once it answers, PostJr's own check finds the post and the form goes away.
  await fake(request, "ok")
  await row.getByPlaceholder("Paste the live post URL").fill("https://example.com/p/1")
  await row.getByRole("button", { name: "It was published" }).tap()
  await untilState(request, publications[0]!.id, ["published"])
  await context.close()
})

test("the Agenda and the sidebar count the same copies as needing attention, and the list names what it leaves to History", async ({ page, request }) => {
  const handle = unique("many-failed")
  const channel = await connectFake(request, handle)
  const marker = unique("allfailed")
  await fakeFor(request, handle, { publish: "reject" })
  const posts = await Promise.all(Array.from({ length: 12 }, (_, i) => createPost(request, `Never went ${i} ${marker}`)))
  const copies = await Promise.all(posts.map(async (post) => (await schedule(request, post.id, [channel.id])).publications[0]!))

  for (const copy of copies) await untilState(request, copy.id, ["failed"])
  await fakeFor(request, handle, { publish: "ok" })
  const draft = await createPost(request, `Not scheduled yet ${marker}`)
  const countOf = async (state: string) => (await json(await request.get(`/v1/publications?state=${state}&limit=200`), Schema.Array(Publication))).length
  const total = (await countOf("failed")) + (await countOf("unconfirmed"))
  expect(total).toBeGreaterThan(10)

  await page.goto("/agenda")
  const card = page.getByRole("region", { name: /Needs attention/ })
  await expect(card.getByRole("heading")).toHaveText(`Needs attention ${total}`)
  await expect(page.getByRole("list", { name: "Facts" })).not.toContainText("need attention")
  const listed = await card.getByTestId("publication").count()
  expect(listed).toBeLessThan(total)
  await expect(card.getByText(`+${total - listed} more in`)).toBeVisible()
  await expect(card.getByRole("link", { name: "History" })).toHaveAttribute("href", "/history")

  // The posts that only failed are under Needs attention, not also in Drafts; a draft that was never scheduled is.
  const drafts = page.getByRole("region", { name: "Drafts" })
  await expect(drafts.getByRole("link", { name: `Not scheduled yet ${marker}` })).toBeVisible()
  await expect(drafts.getByText(`Never went`)).toHaveCount(0)
  expect((await request.get(`/v1/posts/${draft.id}`)).ok()).toBe(true)
})

test("a copy that a rate limit put back says when it tries again", async ({ page, request }) => {
  const handle = unique("limited")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { publish: "rate-limit", retryInMs: 10 * 60_000 })
  const post = await createPost(request, `Rate limited ${handle}`)
  const { publications } = await schedule(request, post.id, [channel.id])
  const limited = await untilState(request, publications[0]!.id, ["scheduled"])
  expect(limited.attemptCount).toBe(1)

  await page.goto("/agenda")
  const chip = page.locator(`[data-testid=agenda-row][data-post="${post.id}"] [data-testid=publication]`)
  await expect(chip).toContainText("retrying")
  await fakeFor(request, handle, { publish: "ok" })
  expect((await request.post(`/v1/posts/${post.id}/cancel`)).ok()).toBe(true)
})

test("a row's thumbnail comes with the publication: a post past the first page of posts has one, and no media lookup is made", async ({ page, request }) => {
  const handle = unique("thumb")
  const channel = await connectFake(request, handle)
  const image = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const post = await createPost(request, `Pictured ${handle}`, [{ assetId: image.id, alt: "" }])
  const { publications } = await schedule(request, post.id, [channel.id], later(30))
  expect(publications[0]!.media).toEqual({ id: image.id, kind: "image" })

  // The post list's first page is 200 posts, newest first: 200 newer drafts push the pictured post off it.
  for (let i = 0; i < 200; i += 50) await Promise.all(Array.from({ length: 50 }, (_, j) => createPost(request, `Filler ${handle} ${i + j}`)))

  const firstPage = await json(await request.get("/v1/posts?limit=200"), Schema.Array(Post))
  expect(firstPage.some((p) => p.id === post.id)).toBe(false)

  const lookups: Array<string> = []
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === `/v1/media/${image.id}`) lookups.push(r.url())
  })
  await page.goto("/agenda")
  const thumb = page.locator(`[data-testid=agenda-row][data-post="${post.id}"] img`)
  await expect(thumb).toHaveAttribute("src", `/v1/media/${image.id}/file`)
  await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  expect(lookups).toEqual([])
})

test("a video post's row shows a frame of the video, not an empty box", async ({ page, request }) => {
  const handle = unique("thumb-video")
  const channel = await connectFake(request, handle)
  const clip = await uploadVideo(request, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })
  const post = await createPost(request, `Filmed ${handle}`, [{ assetId: clip.id, alt: "A test pattern" }])
  await schedule(request, post.id, [channel.id], later(30))

  await page.goto("/agenda")
  const thumb = page.locator(`[data-testid=agenda-row][data-post="${post.id}"] video`)
  await expect(thumb).toHaveAttribute("src", `/v1/media/${clip.id}/file#t=0.1`)
  // A video the browser refused (error 4) stays at readyState 0 and draws nothing; a decoded frame gives it a width.
  await expect.poll(() => thumb.evaluate((v: HTMLVideoElement) => ({ error: v.error?.code ?? null, width: v.videoWidth }))).toEqual({ error: null, width: 640 })
  await page.locator(`[data-testid=agenda-row][data-post="${post.id}"]`).screenshot({ path: test.info().outputPath("video-thumb.png") })
})

test("while the data loads each page keeps its title and shows the rows' skeletons, not a bare Loading line", async ({ page }) => {
  await page.route("**/v1/**", async (route) => {
    // Latency, to hold the loading state still; the route is released by the request finishing.
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue()
  })

  // The calendar draws its own frame instead (calendar-load.spec.ts).
  for (const [path, title] of [["/agenda", "Agenda"], ["/history", "History"]] as const) {
    await page.goto(path)
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible()
    const skeletons = page.getByRole("main").getByRole("status", { name: "Loading" })
    await expect(skeletons).toBeVisible()
    await expect(page.getByText("Loading…")).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath(`loading-${title.toLowerCase()}.png`) })
    // Then the real page: the same heading is kept by the page (the Calendar's own title is its month).
    await expect(skeletons).toHaveCount(0)
  }
})
