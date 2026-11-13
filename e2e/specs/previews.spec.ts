/**
 * Previews in a column over the stage: one whole preview (the tab's account, or the
 * tightest), the other accounts as rows that open in place, each rendered
 * the way its network shows a post and judged by the same rules as the
 * composer.
 *
 * Failure modes guarded against:
 * - no preview for a selected account, or one left behind after the account is removed
 * - a preview repeats the editor's count, or a healthy version shows a number
 * - text over the limit is not marked in the preview, or Publish stays enabled
 * - the wrong account leads (not the tightest), a failing version hides in a row, or folds while it fails
 * - a row switches the copy tab, or Compare all is lost on reload
 * - the status region announces every keystroke instead of the change in which versions fail
 * - a video-only network's preview shows images, or no problem for them
 * - typing in the composer leaves a preview that was not edited behind
 * - typing in a preview changes the shared text or another account's preview
 * - an edited preview shows no mark, or Reset leaves the account's own text behind
 * - the composer's account tab and the preview disagree on the text the account posts
 * - the saved post carries variants for accounts on the shared text, or lacks the edited one
 * (A phone shows them as folded cards; canvas-phone.spec.ts covers that.)
 */
import { Media, Post } from "../../packages/domain/src/api.ts"
import { addAccounts, connectFake, expect, json, postNow, test, unique, type Page } from "../support.ts"
import { SQUARE_JPG } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"

const previewFor = (page: Page, channelId: string) => page.getByTestId(`preview-${channelId}`)
const previews = (page: Page) => page.getByRole("article", { name: /^Preview for / })
const composerCounter = (page: Page, network: string) => page.locator(`[data-testid="counter"][data-network="${network}"]`)

const column = (page: Page) => page.getByRole("complementary", { name: "Previews" })
const compare = (page: Page) => column(page).getByRole("button", { name: "Compare all" })

test("one whole preview and a row per other account, a preview marks text over the limit by status, and the numbers stay in the editor", async ({ page, request }) => {
  const a = unique("prev-a")
  const b = unique("prev-b")
  const first = await connectFake(request, a)
  const second = await connectFake(request, b)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await expect(previews(page)).toHaveCount(0)
  await expect(column(page)).toHaveCount(0)
  await addAccounts(page, a, b)
  // Two accounts on All accounts: the tightest (a tie goes to the first chosen) in full, the other as a row.
  await expect(previews(page)).toHaveCount(1)
  await expect(previewFor(page, first.id)).toBeVisible()
  await expect(previewFor(page, first.id).getByText(/ limit · /)).toHaveCount(0)
  const row = column(page).getByRole("button", { name: new RegExp(b) })
  await expect(row).toHaveAttribute("aria-expanded", "false")
  // A row is one line of a 256px card, two when the handle is long.
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(48)
  await page.getByLabel("Text", { exact: true }).fill("Three shots from the harbour walk.\n\nMore tomorrow.")
  const text = previewFor(page, first.id).getByLabel(`Text for ${a} on Test network`)
  await expect(text).toHaveValue("Three shots from the harbour walk.\n\nMore tomorrow.")
  await expect(previewFor(page, first.id).getByText(`Fake ${a}`)).toBeVisible()
  await expect(previewFor(page, first.id).getByText(`@${a}`)).toBeVisible()
  // A healthy version shows no count and no limit line: the editor's footer holds the numbers.
  await expect(column(page).getByText(/\d+ left/)).toHaveCount(0)
  await expect(previewFor(page, first.id).getByTestId("preview-status")).toHaveCount(0)

  // A row opens its preview in place and leaves the copy tab where it was.
  await row.click()
  await expect(row).toHaveAttribute("aria-expanded", "true")
  await expect(previewFor(page, second.id)).toBeVisible()
  await expect(page.getByTestId("copy-heading")).toHaveText("Shared copy")
  await row.click()
  await expect(previewFor(page, second.id)).toHaveCount(0)

  // Compare all opens every preview, and the choice is remembered on this browser.
  await compare(page).click()
  await expect(compare(page)).toHaveAttribute("aria-pressed", "true")
  await expect(previews(page)).toHaveCount(2)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await page.reload()
  await expect(compare(page)).toHaveAttribute("aria-pressed", "true")
  await expect(previews(page)).toHaveCount(2)
  await compare(page).click()
  await expect(previews(page)).toHaveCount(1)

  await page.getByTestId("to-row").getByRole("button", { name: `Remove ${b}` }).click()
  await expect(previews(page)).toHaveCount(1)
  await expect(previewFor(page, second.id)).toHaveCount(0)
  // One account: its preview in full, no rows and no Compare all.
  await expect(compare(page)).toHaveCount(0)
  await expect(column(page).getByRole("button", { expanded: false })).toHaveCount(0)

  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await page.getByRole("button", { name: "Use image" }).click()
  await expect(previewFor(page, first.id).locator("img")).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath("preview-fake.png") })

  await page.getByLabel("Text", { exact: true }).fill("x".repeat(501))
  await expect(previewFor(page, first.id).getByTestId("preview-status")).toHaveText("Over by 1")
  await expect(previewFor(page, first.id).locator("mark")).toHaveText("x")
  await expect(composerCounter(page, "fake")).toHaveText("1 over")
  await expect(previewFor(page, first.id).getByText("Test network allows 500 characters; this has 501.")).toBeVisible()
  await postNow(page)
  await expect(page.getByRole("button", { name: "Publish now", exact: true })).toBeDisabled()
  await page.screenshot({ path: test.info().outputPath("preview-over.png") })
})

test("the tightest account leads, a version over its limit opens in full under the focused one and cannot fold, and only the set of problems is announced", async ({ page, request }) => {
  const x = unique("tight-x")
  const f = unique("tight-f")
  const xId = await connectVia(request, "x", x)
  const fId = (await connectFake(request, f)).id
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, f, x)
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("Short enough for both.")
  // X has the fewest characters left, so it leads although Test network was chosen first.
  await expect(previews(page)).toHaveCount(1)
  await expect(previewFor(page, xId)).toBeVisible()
  const row = column(page).getByRole("button", { name: new RegExp(f) })
  await expect(row).toBeVisible()
  const live = column(page).getByRole("status")
  await expect(live).toBeEmpty()

  // Over X's 280: it is the focused preview, red, with the overflow marked; Test network stays a row.
  await text.fill("y".repeat(300))
  await expect(previewFor(page, xId).getByTestId("preview-status")).toHaveText("Over by 20")
  await expect(previewFor(page, xId)).toHaveAttribute("data-status", "error")
  await expect(previewFor(page, xId).locator("mark")).toHaveText("y".repeat(20))
  await expect(live).toHaveText("X: over by 20")
  await text.fill("y".repeat(301))
  await expect(previewFor(page, xId).getByTestId("preview-status")).toHaveText("Over by 21")
  // Another keystroke changes the count, not the announcement.
  await expect(live).toHaveText("X: over by 20")

  // On Test network's tab, X's failing version expands under it and its row is gone.
  await page.getByRole("button", { name: "Customize per account" }).click()
  await page.getByRole("menuitem", { name: new RegExp(f) }).click()
  await expect(previews(page)).toHaveCount(2)
  await expect(column(page).getByRole("button", { name: new RegExp(f), expanded: false })).toHaveCount(0)
  await expect(previewFor(page, xId).getByTestId("preview-status")).toHaveText("Over by 21")
  await expect(previewFor(page, fId)).toBeVisible()
  await expect(previewFor(page, xId).locator("mark")).toHaveText("y".repeat(21))

  await page.getByRole("tab", { name: "Shared" }).click()
  await text.fill("Back to fitting.")
  await expect(live).toHaveText("All versions fit")
  await expect(previews(page)).toHaveCount(1)
})

test("editing a preview makes that account's own copy; the composer keeps updating the copies not yet edited", async ({ page, request }) => {
  const a = unique("copy-a")
  const b = unique("copy-b")
  const first = await connectFake(request, a)
  const second = await connectFake(request, b)
  // Both whole, so each preview's text can be read at once.
  await page.addInitScript(() => localStorage.setItem("j-post.previews-compare", "1"))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, a, b)
  const shared = page.getByLabel("Text", { exact: true })
  await shared.fill("Shared text")
  const textA = previewFor(page, first.id).getByLabel(`Text for ${a} on Test network`)
  const textB = previewFor(page, second.id).getByLabel(`Text for ${b} on Test network`)
  await expect(textA).toHaveValue("Shared text")
  await expect(textB).toHaveValue("Shared text")

  // A preview is never typed into: it says so, and "Edit this version" switches the editor to that account's text.
  await expect(textB).toHaveAttribute("readonly", "")
  await expect(page.getByTestId("copy-heading")).toHaveText("Shared copy")
  await previewFor(page, second.id).getByRole("button", { name: "Edit this version" }).click()
  await page.getByRole("button", { name: "Customize", exact: true }).click()
  await expect(page.getByTestId("copy-heading")).toHaveText("Test network · custom copy")
  const editor = page.getByTestId(`variant-${second.id}`).getByLabel(`Text for ${b} on Test network`)
  await editor.fill("Only for the second account")
  await expect(textA).toHaveValue("Shared text")
  await expect(previewFor(page, second.id)).toHaveAttribute("data-edited", "true")
  await expect(previewFor(page, second.id).getByText("Custom copy")).toBeVisible()
  await expect(previewFor(page, first.id)).toHaveAttribute("data-edited", "false")
  // The composer's tab for the account shows the same copy.
  const tab = page.getByRole("tab", { name: new RegExp(b) })
  await expect(tab).toContainText("Custom copy")
  await page.getByRole("tab", { name: "Shared" }).click()
  await expect(shared).toHaveValue("Shared text")

  await shared.fill("Shared text, revised")
  await expect(textA).toHaveValue("Shared text, revised")
  await expect(textB).toHaveValue("Only for the second account")
  await page.screenshot({ path: test.info().outputPath("preview-edited.png") })

  // Autosaved: the edited copy as a variant, nothing for the account on the shared text.
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  const post = await json(await request.get(`/v1/posts/${new URL(page.url()).pathname.split("/").pop()}`), Post)
  expect(post.body).toBe("Shared text, revised")
  expect(post.variants).toEqual([{ channelId: second.id, body: "Only for the second account" }])

  // The draft keeps the chosen accounts; Reset returns the edited copy to the shared text.
  await expect(page.getByRole("button", { name: `Remove ${a}` })).toBeVisible()
  await expect(page.getByRole("button", { name: `Remove ${b}` })).toBeVisible()
  await expect(textB).toHaveValue("Only for the second account")
  await expect(previewFor(page, second.id)).toHaveAttribute("data-edited", "true")
  await page.getByRole("button", { name: `Reset ${b} to the shared text` }).click()
  await expect(textB).toHaveValue("Shared text, revised")
  await expect(previewFor(page, second.id)).toHaveAttribute("data-edited", "false")
  // Back on the shared text, the account's tab is gone.
  await expect(tab).toHaveCount(0)
})

test("each network frames the post its own way, from the same rules", async ({ page, request }) => {
  const handles = { x: unique("prev-x"), tiktok: unique("prev-tt"), threads: unique("prev-th"), instagram: unique("prev-ig") } as const
  const ids: Record<string, string> = {}
  await page.addInitScript(() => localStorage.setItem("j-post.previews-compare", "1"))

  for (const network of ["x", "tiktok", "threads", "instagram"] as const) ids[network] = await connectVia(request, network, handles[network])
  const upload = await request.post("/v1/media", { data: SQUARE_JPG, headers: { "content-type": "image/jpeg" } })
  expect(upload.ok(), await upload.text()).toBe(true)
  const { id: asset } = await json(upload, Media)
  const created = await request.post("/v1/posts", { data: { body: "Harbour walk, first light.\nhttps://example.com/walk", media: [{ assetId: asset, alt: "The harbour at dawn" }] } })
  expect(created.ok(), await created.text()).toBe(true)
  const { id } = await json(created, Post)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/posts/${id}`)
  await addAccounts(page, handles.x, handles.tiktok, handles.threads, handles.instagram)
  await expect(previews(page)).toHaveCount(4)

  for (const network of ["x", "tiktok", "threads", "instagram"] as const) {
    const preview = previewFor(page, ids[network]!)
    await expect(preview.getByTestId("preview-counter")).toHaveCount(0)
    await preview.screenshot({ path: test.info().outputPath(`preview-${network}.png`) })
  }

  // Far from every limit, the counter row is one line, for the nearest limit.
  await expect(page.getByTestId("counter")).toHaveCount(1)
  await expect(composerCounter(page, "x")).toBeVisible()

  // TikTok takes video only: no image in its frame, and the rule as a problem; the others show the picture.
  const picture = (network: string) => previewFor(page, ids[network]!).locator('img[alt="The harbour at dawn"]')
  await expect(picture("tiktok")).toHaveCount(0)
  await expect(previewFor(page, ids.tiktok!).getByText("TikTok takes video only.")).toBeVisible()
  await expect(picture("x")).toHaveCount(1)
  await expect(picture("instagram")).toHaveCount(1)
  await expect(picture("threads")).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath("previews-networks.png") })
})
