/**
 * The composer saves on its own: text, per-account copies, media and the
 * chosen accounts, after a short pause; a new composer creates its draft on
 * the first save and takes the id in the URL without remounting. Save draft
 * stays as an explicit action.
 *
 * Failure modes guarded against:
 * - choosing accounts alone, with nothing written or attached, creates an empty draft
 * - typing never creates a post, or the first save remounts the composer and loses the chosen accounts, or leaves /compose in the URL
 * - a change to the accounts, a per-account copy or an attachment waits for Save draft
 * - the indicator says Saved while a save is still owed, or never settles on Saved
 * - a draft reopened in another browser shows other accounts than the ones chosen
 * - a post edited elsewhere is overwritten instead of stopping with "edited elsewhere", or typing after that keeps sending
 * - Save draft no longer answers with its toast
 */
import { readFileSync } from "node:fs"
import { addAccounts, connectFake, expect, ownerState, test, unique, type APIRequestContext, type Page } from "../support.ts"

const JPG = readFileSync(new URL("../fixtures/square.jpg", import.meta.url))

interface Saved {
  id: string
  body: string
  revision: number
  channelIds: Array<string>
  media: Array<{ assetId: string }>
  variants: Array<{ channelId: string; body: string | null }>
}

const saved = async (request: APIRequestContext, id: string) => (await (await request.get(`/v1/posts/${id}`)).json()) as Saved
const state = (page: Page) => page.getByTestId("save-state")

/** Collects every write the composer sends from now on. */
const writes = (page: Page) => {
  const seen: Array<string> = []
  page.on("request", (r) => {
    if (["POST", "PATCH"].includes(r.method()) && new URL(r.url()).pathname.startsWith("/v1/posts")) seen.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })

  return seen
}

test("typing, copies, media and accounts autosave; the first save gives the draft its id in place", async ({ page, request, browser, baseURL }) => {
  const a = unique("auto-a")
  const b = unique("auto-b")
  const first = await connectFake(request, a)
  const second = await connectFake(request, b)
  await page.goto("/compose")
  const sent = writes(page)
  await addAccounts(page, a, b)
  // Accounts alone are not a draft: nothing is written while the composer is empty.
  await expect(state(page)).toHaveCount(0)
  await page.waitForTimeout(1200)
  expect(sent).toEqual([])
  await expect(page).toHaveURL(/\/compose$/)

  const text = page.getByLabel("Text", { exact: true })
  await text.fill("Saved as I write")
  await expect(state(page)).toHaveText("Saving…")
  await expect(state(page)).toHaveText("Saved")
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  const id = new URL(page.url()).pathname.split("/").pop()!
  expect(sent).toEqual(["POST /v1/posts"])
  // No remount: the text box kept focus and the accounts stayed chosen.
  await expect(text).toBeFocused()
  await expect(page.getByTestId("to-row").getByRole("button", { name: `Remove ${a}` })).toBeVisible()
  expect(await saved(request, id)).toMatchObject({ body: "Saved as I write", channelIds: [first.id, second.id], revision: 1 })
  await page.screenshot({ path: test.info().outputPath("autosave-saved.png") })

  // A per-account copy.
  await page.getByRole("tab", { name: new RegExp(b) }).click()
  await page.getByRole("button", { name: "Customize" }).click()
  await page.getByTestId(`variant-${second.id}`).getByLabel(`Text for ${b} on Test network`).fill("Only for the second")
  await expect(state(page)).toHaveText("Saving…")
  await expect(state(page)).toHaveText("Saved")
  expect((await saved(request, id)).variants).toEqual([{ channelId: second.id, body: "Only for the second" }])

  // An attachment, once its alt text has arrived.
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: JPG })
  await page.getByRole("button", { name: "Use image" }).click()
  await expect(page.getByLabel("Alt text")).toHaveValue("A fake description of the image.")
  await expect(state(page)).toHaveText("Saved")
  expect((await saved(request, id)).media).toHaveLength(1)

  // Removing an account.
  await page.getByTestId("to-row").getByRole("button", { name: `Remove ${a}` }).click()
  await expect(state(page)).toHaveText("Saving…")
  await expect(state(page)).toHaveText("Saved")
  expect((await saved(request, id)).channelIds).toEqual([second.id])
  expect(sent.filter((w) => w.startsWith("POST"))).toEqual(["POST /v1/posts"])

  // Another browser opens the draft with the same account chosen.
  const elsewhere = await browser.newContext({ baseURL, storageState: ownerState() })
  const other = await elsewhere.newPage()
  await other.goto(`/posts/${id}`)
  await expect(other.getByTestId("to-row").getByRole("button", { name: `Remove ${b}` })).toBeVisible()
  await expect(other.getByTestId("to-row").getByRole("button", { name: `Remove ${a}` })).toHaveCount(0)
  await expect(other.getByLabel("Text", { exact: true })).toHaveValue("Saved as I write")
  await elsewhere.close()

  // Save draft is still a button, with its own answer.
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.locator("[data-slot=toast-title]")).toHaveText("Draft saved")
})

test("a post edited elsewhere stops the autosave with a message, and typing after that sends nothing more", async ({ page, request }) => {
  const handle = unique("auto-conflict")
  const channel = await connectFake(request, handle)
  const created = await request.post("/v1/posts", { data: { body: "Mine", channelIds: [channel.id] } })
  const post = (await created.json()) as Saved
  await page.goto(`/posts/${post.id}`)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("Mine")
  // Edited elsewhere: the revision the page holds is stale.
  const edited = await request.patch(`/v1/posts/${post.id}`, { data: { body: "Theirs", channelIds: [channel.id], expectedRevision: post.revision } })
  expect(edited.ok(), await edited.text()).toBe(true)
  const sent = writes(page)
  await page.getByLabel("Text", { exact: true }).fill("Mine, revised")
  await expect(page.getByRole("alert")).toHaveText("This post was edited elsewhere. Reload it to keep editing.")
  await expect(state(page)).toHaveText("Not saved")
  await page.getByLabel("Text", { exact: true }).fill("Mine, revised again")
  await page.waitForTimeout(1200)
  expect(sent).toEqual([`PATCH /v1/posts/${post.id}`])
  expect((await saved(request, post.id)).body).toBe("Theirs")
  await page.screenshot({ path: test.info().outputPath("autosave-conflict.png") })
})
