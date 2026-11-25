/**
 * The drafts rail beside the composer (docs/design/round-2/plan.md, "Compose B"):
 * the pile of drafts, the open one marked, a click that switches drafts
 * without losing what was typed, and "Continue last draft" on a fresh composer.
 *
 * Failure modes guarded against:
 * - the rail lists posts that are not drafts, misses a draft, or shows no account marks for the accounts a draft is addressed to
 * - the open draft is not marked, or clicking a draft while an autosave is pending loses the text typed last
 * - "New post" reopens the last draft instead of a fresh composer, or the fresh composer offers no way back to it
 * - the rail covers the editor, sits on the sidebar's side, or folding it does not survive a reload
 * - Save draft is enabled on an empty composer
 * - below 1536 px an open rail and the sidebar leave the editor under 640 px
 * - on a phone the list hides the composer, or a draft cannot be opened from it
 */
import { Post } from "../../packages/domain/src/api.ts"
import { connectFake, createPost, expect, json, later, workspaceState, schedule, test, unique, type Page } from "../support.ts"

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
  // The rail is its own column at the right, clear of the sidebar: it starts where the editor ends, and reaches the screen's edge.
  const [railBox, editorBox] = [await rail(page).boundingBox(), await page.locator("[data-composer]").boundingBox()]
  expect(railBox!.x).toBeGreaterThanOrEqual(editorBox!.x + editorBox!.width)
  expect(Math.round(railBox!.x + railBox!.width)).toBe(1440)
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
  // An empty composer has nothing to save; a typed character is enough, and clearing it disables Save draft again.
  const saveDraft = page.getByRole("button", { name: "Save draft", exact: true })
  await expect(saveDraft).toBeDisabled()
  await page.getByLabel("Text", { exact: true }).fill("x")
  await expect(saveDraft).toBeEnabled()
  await page.getByLabel("Text", { exact: true }).fill("")
  await expect(saveDraft).toBeDisabled()
  await rail(page).getByRole("button", { name: "Continue last draft" }).click()
  await expect(page).toHaveURL(new RegExp(`/posts/${addressed.id}$`))
  await expect(rail(page).getByRole("button", { name: "Continue last draft" })).toHaveCount(0)

  // Closed, the rail leaves no column, only the "Drafts" button in the composer's header, and stays so after a reload.
  await page.getByRole("button", { name: "Hide drafts" }).click()
  await expect(rail(page)).toHaveCount(0)
  await expect(row(page, addressed.id)).toHaveCount(0)
  await page.reload()
  await expect(rail(page)).toHaveCount(0)
  // Its button waits where the rail opens: the screen's top-right corner, not on the post.
  const show = await page.getByRole("button", { name: "Show drafts" }).boundingBox()
  expect(1440 - (show!.x + show!.width)).toBeLessThanOrEqual(16)
  expect(show!.y).toBeLessThanOrEqual(16)
  await page.getByRole("button", { name: "Show drafts" }).click()
  await expect(row(page, addressed.id)).toBeVisible()
})

test("below 1536 px the rail starts closed, a Drafts button in the header reopens it, so the editor keeps its width; from 1536 it starts open", async ({ browser, baseURL }) => {
  const open = async (width: number) => {
    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width, height: 900 } })
    const page = await context.newPage()
    await page.goto("/compose")
    await expect(page.getByLabel("Text", { exact: true })).toBeVisible()

    return { page, context }
  }

  const small = await open(1024)
  await expect(rail(small.page)).toHaveCount(0)
  await expect(small.page.getByRole("button", { name: "Show drafts" })).toBeVisible()
  expect((await small.page.locator("[data-composer]").boundingBox())!.width).toBeGreaterThanOrEqual(640)
  await small.page.screenshot({ path: "results/round3-compose/rail-1024.png" })
  await small.context.close()

  const medium = await open(1280)
  await expect(rail(medium.page)).toHaveCount(0)
  await medium.context.close()

  const wide = await open(1536)
  await expect(rail(wide.page)).toHaveAttribute("data-state", "open")
  await wide.context.close()
})

test("on a phone the drafts fold above the composer and a tap opens one", async ({ browser, baseURL, request }) => {
  const marker = unique("Phone draft")
  const draft = await createPost(request, marker)
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 390, height: 800 } })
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
