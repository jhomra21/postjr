/**
 * Generate image in the composer (docs/plans/ai-images.md, web). The model is the fake network's (FAKE_PROVIDER_URL/generate-image);
 * a prompt containing HOLD-MODEL parks the call until the spec releases it, so the generating tile can be looked at.
 * Screenshots go to e2e/results/ai-images/.
 *
 * Failure modes, listed before the tests were written:
 * - there is no Generate image button beside Attach media, or it is not reachable by keyboard and by its name
 * - the dialog opens without a labelled prompt field, a model choice, or the day's count; Generate stays enabled with no words
 * - a prompt over 2,048 characters is typed in and refused later
 * - while the model works the tile is missing, so the card grows when the image lands (layout shift), or the tile shows no progress
 * - the finished tile does not take the generating tile's place, or leaves the placeholder behind, or the picture never loads
 * - a refused or failed generation leaves a tile that never ends, or fails with no words
 * - the model list's Gemini choice shows on a plan that cannot use it (list comes from the server, not a constant)
 * - a generated image on a TikTok account does not switch "AI-generated content" on, or switching it off is overridden
 *   when saved; an uploaded photo switches it on
 * - the dialog or tile overflows at 390px wide
 */
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Post } from "@postjr/domain/api"
import { SQUARE_JPG } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { addAccounts, expect, FAKE, json, test, unique } from "../support.ts"

const PROOF = fileURLToPath(new URL("../results/ai-images/", import.meta.url))

test.beforeAll(() => mkdirSync(PROOF, { recursive: true }))

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test(`a prompt becomes a tile that holds its place while the model works, at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height })
    await page.goto("/compose")
    await page.getByLabel("Text", { exact: true }).fill("A post with a generated picture")
    const open = page.getByRole("button", { name: "Generate image" })
    await expect(open).toBeVisible()
    await open.click()
    const dialog = page.getByRole("dialog", { name: "Generate an image" })
    const generate = dialog.getByRole("button", { name: "Generate", exact: true })
    await expect(generate).toBeDisabled()
    await expect(dialog.getByRole("combobox", { name: "Model" }).locator("option")).toHaveText([/Fast/, /Better/, /Gemini/])
    await expect(dialog.getByText(/\d+ of \d+ images today/)).toBeVisible()
    const prompt = dialog.getByRole("textbox", { name: "Describe the image" })
    await expect(prompt).toHaveAttribute("maxlength", "2048")
    await prompt.fill("HOLD-MODEL a lighthouse at dusk")
    await expect(generate).toBeEnabled()
    await expect(dialog).toHaveCSS("opacity", "1")
    await page.screenshot({ path: `${PROOF}dialog-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await generate.click()
    await expect(dialog).toBeHidden()

    const tile = page.getByTestId("media-work")
    await expect(tile).toHaveAttribute("data-state", "generating")
    await expect(tile.getByRole("status", { name: "Generating image 1" })).toBeVisible()
    const bar = page.getByRole("button", { name: "Attach media" })
    const before = { tile: await tile.boundingBox(), bar: await bar.boundingBox() }
    await page.screenshot({ path: `${PROOF}generating-${width}.png` })
    expect((await request.post(`${FAKE()}/__image/release`)).ok()).toBe(true)

    await expect(tile).toHaveCount(0)
    const image = page.locator('[aria-label="Media in the post"] img')
    await expect(image).toHaveCount(1)
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
    const after = { tile: await image.boundingBox(), bar: await bar.boundingBox() }
    expect(after.bar, "the message bar did not move when the image landed").toEqual(before.bar)
    expect(after.tile!.x).toBeCloseTo(before.tile!.x, 0)
    expect(after.tile!.y).toBeCloseTo(before.tile!.y, 0)
    await page.screenshot({ path: `${PROOF}finished-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
}

test("a failed generation leaves no tile and says why", async ({ page }) => {
  await page.goto("/compose")
  await page.getByRole("button", { name: "Generate image" }).click()
  const dialog = page.getByRole("dialog", { name: "Generate an image" })
  await dialog.getByRole("textbox", { name: "Describe the image" }).fill("FAIL-MODEL a broken one")
  await dialog.getByRole("button", { name: "Generate", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText(/image/i)
  await expect(page.getByTestId("media-work")).toHaveCount(0)
  await expect(page.locator('[aria-label="Media in the post"]')).toHaveCount(0)
})

test("a generated image switches AI-generated content on for TikTok until the person turns it off", async ({ page, request }) => {
  const handle = unique("tt-aigc-ui")
  await connectVia(request, "tiktok", handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill(`Generated for ${handle}`)
  await addAccounts(page, handle)
  await page.getByRole("button", { name: "Generate image" }).click()
  const dialog = page.getByRole("dialog", { name: "Generate an image" })
  await dialog.getByRole("textbox", { name: "Describe the image" }).fill("a paper boat")
  await dialog.getByRole("button", { name: "Generate", exact: true }).click()
  await expect(page.locator('[aria-label="Media in the post"] img')).toHaveCount(1)
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  const panel = page.getByTestId("tiktok-settings")
  const flag = panel.getByRole("checkbox", { name: "AI-generated content" })
  await expect(flag).toBeChecked()
  await panel.getByRole("combobox", { name: "Who can see this photo post" }).selectOption({ label: "Only me" })
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  const id = new URL(page.url()).pathname.split("/").at(-1)!
  const untouched = await json(await request.get(`/v1/posts/${id}`), Post)
  expect(untouched.variants.find((v) => v.tiktok)?.tiktok?.aiGenerated, "untouched: the server's default applies").toBeUndefined()

  await flag.uncheck()
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  const off = await json(await request.get(`/v1/posts/${id}`), Post)
  expect(off.variants.find((v) => v.tiktok)?.tiktok?.aiGenerated).toBe(false)
})

test("an uploaded photo leaves AI-generated content off", async ({ page, request }) => {
  const handle = unique("tt-photo-ui")
  await connectVia(request, "tiktok", handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill(`Uploaded for ${handle}`)
  await addAccounts(page, handle)
  await page.locator('input[type="file"]').setInputFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await expect(page.locator('[aria-label="Media in the post"] img')).toHaveCount(1)
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  await expect(page.getByTestId("tiktok-settings").getByRole("checkbox", { name: "AI-generated content" })).not.toBeChecked()
})
