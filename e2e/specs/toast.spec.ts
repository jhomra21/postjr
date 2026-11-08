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
 */
import { connectFake, createPost, expect, later, ownerState, schedule, test, tick, unique } from "../support.ts"

test("scheduling from Compose raises a departure toast with the ferry and the account", async ({ page, request }) => {
  const handle = unique("toast")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Sails at half past nine")
  await page.getByRole("checkbox", { name: new RegExp(handle) }).check()
  await page.getByRole("radio", { name: "Schedule" }).check()
  await page.getByLabel("Publish at").fill("2030-06-01T09:30")
  await page.getByRole("button", { name: "Schedule", exact: true }).click()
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
  // Other tests share this workspace and may publish at the same moment; only this post's toast counts.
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

test("under reduced motion the Departed toast appears, the ferry still", async ({ browser, baseURL, request }) => {
  const handle = unique("still")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `No waves today ${handle}`)
  const due = later()
  await schedule(request, post.id, [channel.id], due)
  const context = await browser.newContext({ baseURL, storageState: ownerState(), reducedMotion: "reduce" })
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
