/**
 * Previews above the docked composer: one per selected account, rendered
 * the way its network shows a post, counted by the same rules as the
 * composer, and editable in place as the account's own copy.
 *
 * Failure modes guarded against:
 * - no preview for a selected account, or one left behind after the account is removed
 * - a preview's counter disagrees with the composer's counter for the same network
 * - text over the limit is not marked in the preview, or Publish stays enabled
 * - a video-only network's preview shows images, or no problem for them
 * - typing in the composer leaves a preview that was not edited behind
 * - typing in a preview changes the shared text or another account's preview
 * - an edited preview shows no mark, or Reset leaves the account's own text behind
 * - the composer's account tab and the preview disagree on the text the account posts
 * - the saved post carries variants for accounts on the shared text, or lacks the edited one
 * - previews show on a phone, where the plain composer is kept
 */
import { readFileSync } from "node:fs"
import { addAccounts, connectFake, expect, ownerState, test, unique, type APIRequestContext, type Page } from "../support.ts"

const JPG = readFileSync(new URL("../fixtures/square.jpg", import.meta.url))

/** Connects an account on a network the fake provider serves through its consent page's quick path. */
const connectVia = async (request: APIRequestContext, network: "x" | "tiktok" | "threads" | "instagram", handle: string) => {
  const start = await request.post(`/v1/channels/oauth/${network}/connect`)
  expect(start.ok(), await start.text()).toBe(true)
  const consent = new URL(((await start.json()) as { url: string }).url)
  consent.searchParams.set("__handle", handle)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  expect(approved.status()).toBe(302)
  const callback = new URL(approved.headers().location!)
  const done = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })
  const back = new URL(done.headers().location!, "http://x").searchParams
  expect(back.get("error"), `${network} did not connect`).toBeNull()
  return back.get("connected")!
}

const previewFor = (page: Page, channelId: string) => page.getByTestId(`preview-${channelId}`)
const previews = (page: Page) => page.getByRole("article", { name: /^Preview for / })
const composerCounter = (page: Page, network: string) => page.locator(`[data-testid="counter"][data-network="${network}"]`)

test("one preview per selected account, counted like the composer, marking text over the limit", async ({ page, request }) => {
  const a = unique("prev-a")
  const b = unique("prev-b")
  const first = await connectFake(request, a)
  const second = await connectFake(request, b)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await expect(previews(page)).toHaveCount(0)
  await addAccounts(page, a, b)
  await expect(previews(page)).toHaveCount(2)
  await page.getByLabel("Text", { exact: true }).fill("Three shots from the harbour walk.\n\nMore tomorrow.")
  const text = previewFor(page, first.id).getByLabel(`Text for ${a} on Test network`)
  await expect(text).toHaveValue("Three shots from the harbour walk.\n\nMore tomorrow.")
  await expect(previewFor(page, first.id).getByText(`Fake ${a}`)).toBeVisible()
  await expect(previewFor(page, first.id).getByText(`@${a}`)).toBeVisible()
  await expect(previewFor(page, first.id).getByTestId("preview-counter")).toHaveText(await composerCounter(page, "fake").innerText())

  await page.getByTestId("to-row").getByRole("button", { name: `Remove ${b}` }).click()
  await expect(previews(page)).toHaveCount(1)
  await expect(previewFor(page, second.id)).toHaveCount(0)

  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: JPG })
  await page.getByRole("button", { name: "Use image" }).click()
  await expect(previewFor(page, first.id).locator("img")).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath("preview-fake.png") })

  await page.getByLabel("Text", { exact: true }).fill("x".repeat(501))
  await expect(previewFor(page, first.id).getByTestId("preview-counter")).toHaveText("1 over")
  await expect(composerCounter(page, "fake")).toHaveText("1 over")
  await expect(previewFor(page, first.id).getByText("Test network allows 500 characters; this has 501.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeDisabled()
  await page.screenshot({ path: test.info().outputPath("preview-over.png") })
})

test("editing a preview makes that account's own copy; the composer keeps updating the copies not yet edited", async ({ page, request }) => {
  const a = unique("copy-a")
  const b = unique("copy-b")
  const first = await connectFake(request, a)
  const second = await connectFake(request, b)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, a, b)
  const shared = page.getByLabel("Text", { exact: true })
  await shared.fill("Shared text")
  const textA = previewFor(page, first.id).getByLabel(`Text for ${a} on Test network`)
  const textB = previewFor(page, second.id).getByLabel(`Text for ${b} on Test network`)
  await expect(textA).toHaveValue("Shared text")
  await expect(textB).toHaveValue("Shared text")

  await textB.fill("Only for the second account")
  await expect(textA).toHaveValue("Shared text")
  await expect(shared).toHaveValue("Shared text")
  await expect(previewFor(page, second.id)).toHaveAttribute("data-edited", "true")
  await expect(previewFor(page, second.id).getByText("Edited")).toBeVisible()
  await expect(previewFor(page, first.id)).toHaveAttribute("data-edited", "false")
  // The composer's tab for the account shows the same copy.
  const tab = page.getByRole("tab", { name: new RegExp(b) })
  await expect(tab).toContainText("own copy")
  await tab.click()
  await expect(page.getByTestId(`variant-${second.id}`).getByLabel(`Text for ${b} on Test network`)).toHaveValue("Only for the second account")
  await page.getByRole("tab", { name: "All accounts" }).click()

  await shared.fill("Shared text, revised")
  await expect(textA).toHaveValue("Shared text, revised")
  await expect(textB).toHaveValue("Only for the second account")
  await page.screenshot({ path: test.info().outputPath("preview-edited.png") })

  // Saved: the edited copy as a variant, nothing for the account on the shared text.
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/v1/posts")
  await page.getByRole("button", { name: "Save draft" }).click()
  const post = (await (await saved).json()) as { body: string; variants: Array<{ channelId: string; body: string | null }> }
  expect(post.body).toBe("Shared text, revised")
  expect(post.variants).toEqual([{ channelId: second.id, body: "Only for the second account" }])

  // The saved post opens with its copies; Reset returns the edited one to the shared text.
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  await addAccounts(page, a, b)
  await expect(textB).toHaveValue("Only for the second account")
  await expect(previewFor(page, second.id)).toHaveAttribute("data-edited", "true")
  await page.getByRole("button", { name: `Reset ${b} to the shared text` }).click()
  await expect(textB).toHaveValue("Shared text, revised")
  await expect(previewFor(page, second.id)).toHaveAttribute("data-edited", "false")
  await expect(tab).not.toContainText("own copy")
})

test("each network frames the post its own way, from the same rules", async ({ page, request }) => {
  const handles = { x: unique("prev-x"), tiktok: unique("prev-tt"), threads: unique("prev-th"), instagram: unique("prev-ig") } as const
  const ids: Record<string, string> = {}
  for (const network of ["x", "tiktok", "threads", "instagram"] as const) ids[network] = await connectVia(request, network, handles[network])
  const upload = await request.post("/v1/media", { data: JPG, headers: { "content-type": "image/jpeg" } })
  expect(upload.ok(), await upload.text()).toBe(true)
  const { id: asset } = (await upload.json()) as { id: string }
  const created = await request.post("/v1/posts", { data: { body: "Harbour walk, first light.\nhttps://example.com/walk", media: [{ assetId: asset, alt: "The harbour at dawn" }] } })
  expect(created.ok(), await created.text()).toBe(true)
  const { id } = (await created.json()) as { id: string }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/posts/${id}`)
  await addAccounts(page, handles.x, handles.tiktok, handles.threads, handles.instagram)
  await expect(previews(page)).toHaveCount(4)
  for (const network of ["x", "tiktok", "threads", "instagram"] as const) {
    const preview = previewFor(page, ids[network]!)
    await expect(preview.getByTestId("preview-counter")).toHaveText(await composerCounter(page, network).innerText())
    await preview.screenshot({ path: test.info().outputPath(`preview-${network}.png`) })
  }
  // TikTok takes video only: no image in its frame, and the rule as a problem; the others show the picture.
  const picture = (network: string) => previewFor(page, ids[network]!).locator('img[alt="The harbour at dawn"]')
  await expect(picture("tiktok")).toHaveCount(0)
  await expect(previewFor(page, ids.tiktok!).getByText("TikTok takes video only.")).toBeVisible()
  await expect(picture("x")).toHaveCount(1)
  await expect(picture("instagram")).toHaveCount(1)
  await expect(picture("threads")).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath("previews-networks.png") })
})

test("a phone keeps the plain composer, without previews", async ({ browser, baseURL, request }) => {
  const handle = unique("prev-phone")
  await connectFake(request, handle)
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await page.goto("/compose")
  await addAccounts(page, handle)
  await expect(page.getByRole("tab")).toHaveCount(2)
  await expect(previews(page)).toHaveCount(0)
  await context.close()
})
