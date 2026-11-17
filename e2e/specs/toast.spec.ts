/**
 * The departure toast (docs/design/round-2/plan.md, "Motion and delight"):
 * raised when a post is scheduled from Compose, and turned into "Departed"
 * by the live event that says a copy published.
 *
 * Failure modes guarded against:
 * - scheduling from Compose shows no toast, or one without the ferry, the time or the account's mark
 * - a copy that publishes while the agenda is open raises no "Departed" toast, or a toast per refetch instead of one per post
 * - the ferry sails under prefers-reduced-motion, or the toast is missing there altogether
 * - the toast is not announced (no role="status"), or cannot be dismissed
 * - deleting a published post raises "Departed", since its copy's deletion arrives as a change to a published copy
 */
import { addAccounts, scheduleAt, connectFake, createPost, expect, fakeFor, later, workspaceState, schedule, test, tick, unique } from "../support.ts"

test("scheduling from Compose raises a departure toast with the ferry and the account", async ({ page, request }) => {
  const handle = unique("toast")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Sails at half past nine")
  await addAccounts(page, handle)
  await scheduleAt(page, "2030-06-01T09:30")
  await page.getByRole("button", { name: /^Schedule · / }).click()
  const toast = page.locator("[data-slot=toast]")
  await expect(toast).toHaveAttribute("data-departure", "scheduled")
  await expect(toast).toHaveAttribute("role", "status")
  await expect(toast.locator("[data-slot=toast-title]")).toHaveText(/^Departs 09:30 /)
  await expect(toast.locator("[data-slot=toast-description]")).toContainText("Sails at half past nine")
  await expect(toast.locator("[data-slot=toast-mark]")).toHaveCount(1)
  await expect(toast.locator("[data-slot=toast-ferry]")).toBeVisible()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("toast-scheduled.png") })
  await toast.getByRole("button", { name: "Dismiss" }).click()
  await expect(toast).toHaveCount(0)
})

test("a copy that publishes while the agenda is open says Departed, the ferry sailing once", async ({ page, request }) => {
  const handle = unique("departed")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Watch the ferry leave ${handle}`)
  const due = later()
  await schedule(request, post.id, [channel.id], due)
  await page.goto("/agenda")
  await expect(page.locator(`[data-testid=publication][data-handle="${handle}"]`)).toHaveAttribute("data-state", "scheduled")
  await tick(request, due)
  const toast = page.locator("[data-slot=toast][data-departure=published]").filter({ hasText: handle })
  await expect(toast.locator("[data-slot=toast-title]")).toHaveText(/^Departed \d\d:\d\d$/)
  await expect(toast.locator("[data-slot=toast-description]")).toContainText("Watch the ferry leave")
  await expect(toast.locator("[data-slot=toast-mark]")).toHaveCount(1)
  await expect(toast.getByRole("link", { name: "View" })).toHaveAttribute("href", `/posts/${post.id}`)
  expect(await toast.locator("[data-slot=toast-ferry]").evaluate((el) => getComputedStyle(el).animationName)).toBe("sail")
  await expect(page.locator(`[data-testid=publication][data-handle="${handle}"]`)).toHaveAttribute("data-state", "published")
  await expect(toast).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath("toast-departed.png") })
})

test("a copy that finishes before the live socket opens shows as published once it does", async ({ page, request }) => {
  const handle = unique("gap")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Finished in the gap ${handle}`)
  const due = later()
  await schedule(request, post.id, [channel.id], due)
  // Hold the socket closed: the page loads its data, the copy publishes, and only then does the socket open.
  let open!: () => void
  const gate = new Promise<void>((resolve) => (open = resolve))

  await page.routeWebSocket(/\/v1\/events/, async (ws) => {
    await gate
    ws.connectToServer()
  })

  const row = page.locator(`[data-testid=publication][data-handle="${handle}"]`)
  await page.goto("/agenda")
  await expect(row).toHaveAttribute("data-state", "scheduled")
  await tick(request, due)
  await expect.poll(async () => (await (await request.get(`/v1/posts/${post.id}`)).json()).publications[0].state).toBe("published")
  open()
  await expect(row).toHaveAttribute("data-state", "published")
})

test("under reduced motion the Departed toast appears, the ferry still", async ({ browser, baseURL, request }) => {
  const handle = unique("still")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `No waves today ${handle}`)
  const due = later()
  await schedule(request, post.id, [channel.id], due)
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), reducedMotion: "reduce" })
  const page = await context.newPage()
  await page.goto("/agenda")
  await expect(page.locator(`[data-testid=publication][data-handle="${handle}"]`)).toHaveAttribute("data-state", "scheduled")
  await tick(request, due)
  const toast = page.locator("[data-slot=toast][data-departure=published]").filter({ hasText: handle })
  await expect(toast.locator("[data-slot=toast-title]")).toHaveText(/^Departed /)

  const animations = await toast.evaluate((el) => ({
    toast: getComputedStyle(el).animationName,
    ferry: getComputedStyle(el.querySelector("[data-slot=toast-ferry]")!).animationName,
    wave: getComputedStyle(el.querySelector("[data-slot=toast-wave]")!).animationName,
    mark: getComputedStyle(el.querySelector("[data-slot=toast-mark]")!).animationName,
  }))

  expect(animations).toEqual({ toast: "fade-in", ferry: "none", wave: "none", mark: "none" })
  await page.screenshot({ path: test.info().outputPath("toast-departed-reduced-motion.png") })
  await context.close()
})

test("deleting a published post from the network raises no Departed toast", async ({ page, request }) => {
  const handle = unique("gone")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Pulled back ${handle}`)
  const due = later()
  await schedule(request, post.id, [channel.id], due)
  await tick(request, due)
  await expect.poll(async () => (await (await request.get(`/v1/posts/${post.id}`)).json()).publications[0].state).toBe("published")
  // A fresh page has not seen the copy publish, so the delete's event is the first "published" event it hears.
  // The live socket must be open before the delete, or there is no event to hear: its first frame is the build message.
  const socket = page.waitForEvent("websocket", (ws) => ws.url().includes("/v1/events"))
  await page.goto("/agenda")
  await (await socket).waitForEvent("framereceived")
  // The network refuses the delete, so the copy stays readable as a published copy with a failed deletion, as one still being deleted does.
  await fakeFor(request, handle, { publish: "error" })
  expect((await request.post("/v1/posts/delete", { data: { postIds: [post.id], fromNetworks: true } })).ok()).toBe(true)
  await tick(request, Date.now())
  await expect.poll(async () => (await (await request.get(`/v1/posts/${post.id}`)).json()).publications[0].deletion).toBe("failed")
  await page.waitForTimeout(1000)
  await expect(page.locator("[data-slot=toast][data-departure=published]").filter({ hasText: handle })).toHaveCount(0)
})
