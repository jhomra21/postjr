/**
 * The drafts rail beside the composer (docs/design/round-2/plan.md, "Compose B"):
 * the pile of drafts, the open one marked, a click that switches drafts
 * without losing what was typed, and "Continue last draft" on a fresh composer.
 *
 * Failure modes guarded against:
 * - the rail lists posts that are not drafts, misses a draft, or shows no account marks for the accounts a draft is addressed to
 * - the open draft is not marked, or clicking a draft while an autosave is pending loses the text typed last
 * - "New post" reopens the last draft instead of a fresh composer, or the fresh composer offers no way back to it
 * - the rail covers the stage's working area, or folding it does not survive a reload
 * - on a phone the list hides the composer, or a draft cannot be opened from it
 */
import { Post } from "../../packages/domain/src/api.ts"
import { connectFake, createPost, expect, json, later, ownerState, schedule, test, unique, type Page } from "../support.ts"

const rail = (page: Page) => page.getByTestId("drafts-rail")
const row = (page: Page, id: string) => rail(page).locator(`[data-testid=draft-row][data-post="${id}"]`)

test("the rail lists drafts with their accounts, marks the open one, and switching saves what was typed first", async ({ page, request }) => {
  const handle = unique("rail")
  const channel = await connectFake(request, handle)
  const marker = unique("Rail draft")
  const addressed = await json(await request.post("/v1/posts", { data: { body: `${marker} addressed`, channelIds: [channel.id] } }), Post)
  const plain = await createPost(request, `${marker} plain`)
  const scheduled = await createPost(request, `${marker} scheduled`)
  await schedule(request, scheduled.id, [channel.id], later())
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/posts/${plain.id}`)

  // Drafts only, newest first, with the accounts each is addressed to.
  await expect(row(page, addressed.id)).toBeVisible()
  await expect(row(page, plain.id)).toHaveAttribute("aria-current", "page")
  await expect(row(page, plain.id)).toContainText("Editing")
  await expect(row(page, scheduled.id)).toHaveCount(0)
  await expect(row(page, addressed.id).locator("span[title='Test network']")).toHaveCount(1)
  await expect(row(page, plain.id).locator("span[title='Test network']")).toHaveCount(0)
  // The rail is its own column: the stage starts where it ends.
  const [railBox, stageBox] = [await rail(page).boundingBox(), await page.getByTestId("stage").boundingBox()]
  expect(stageBox!.x).toBeGreaterThanOrEqual(railBox!.x + railBox!.width)
  await page.screenshot({ path: test.info().outputPath("drafts-rail.png") })

  // Typed, then switched at once: the pending save goes first, and the other draft opens.
  await page.getByLabel("Text", { exact: true }).fill(`${marker} plain, revised`)
  await expect(page.getByTestId("save-state")).toHaveText("Saving…")
  await row(page, addressed.id).click()
  await expect(page).toHaveURL(new RegExp(`/posts/${addressed.id}$`))
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue(`${marker} addressed`)
  await expect(page.getByTestId("to-row").getByRole("button", { name: `Remove ${handle}` })).toBeVisible()
  await expect(row(page, addressed.id)).toHaveAttribute("aria-current", "page")
  expect((await json(await request.get(`/v1/posts/${plain.id}`), Post)).body).toBe(`${marker} plain, revised`)

  // New post is a fresh composer; the rail offers the draft just left.
  await page.getByRole("link", { name: "New post" }).click()
  await expect(page).toHaveURL(/\/compose$/)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("")
  await expect(rail(page).locator("[aria-current=page]")).toHaveCount(0)
  await rail(page).getByRole("button", { name: "Continue last draft" }).click()
  await expect(page).toHaveURL(new RegExp(`/posts/${addressed.id}$`))
  await expect(rail(page).getByRole("button", { name: "Continue last draft" })).toHaveCount(0)

  // Folded, the rail is a strip and stays so after a reload.
  await page.getByRole("button", { name: "Hide drafts" }).click()
  await expect(rail(page)).toHaveAttribute("data-state", "closed")
  expect((await rail(page).boundingBox())!.width).toBeLessThan(60)
  await expect(row(page, addressed.id)).toHaveCount(0)
  await page.reload()
  await expect(rail(page)).toHaveAttribute("data-state", "closed")
  await page.getByRole("button", { name: "Show drafts" }).click()
  await expect(row(page, addressed.id)).toBeVisible()
})

test("on a phone the drafts fold above the composer and a tap opens one", async ({ browser, baseURL, request }) => {
  const marker = unique("Phone draft")
  const draft = await createPost(request, marker)
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await page.goto("/compose")
  await expect(rail(page)).toHaveAttribute("data-state", "closed")
  await expect(page.getByLabel("Text", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Show drafts" }).click()
  await expect(row(page, draft.id)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("phone-drafts.png"), fullPage: true })
  await row(page, draft.id).click()
  await expect(page).toHaveURL(new RegExp(`/posts/${draft.id}$`))
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue(marker)
  await expect(row(page, draft.id)).toContainText("Editing")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await context.close()
})
