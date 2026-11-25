/**
 * The first-run steps card on the Agenda and the Add account Sheet it opens.
 * Every test signs in as a new user, so the workspace starts empty.
 *
 * Failure modes guarded against:
 * - the card is missing for an empty workspace, or still shows once a copy is scheduled
 * - a step stays open after its data exists: connecting from the Sheet leaves step 1 pending, or a saved post leaves step 2 pending
 * - the wrong step is the live one, so its button is hidden or an earlier button stays after its step is done
 * - the Sheet lists networks this instance does not offer, or leaves out the test network
 * - connecting from the Sheet leaves it open, or the next opening starts on the last network's form instead of the list
 * - Write a post or Open your draft leads somewhere other than the composer or that draft
 * - Dismiss hides the card only until the next load
 * - on a phone the card or the Sheet runs past the screen edge
 * - on a wide screen the picture drops under the steps and leaves the right column empty
 */
import { Schema } from "effect"
import { Channel } from "../../packages/domain/src/api.ts"
import { chooseNetwork, connectFake, createPost, expect, json, later, schedule, settled, test, type Page } from "../support.ts"

/** Each step as "done", "now" (the live one) or "later". */
const state = (page: Page) => page.getByTestId("first-run-step").evaluateAll((items) => items.map((el) => el.getAttribute("data-state")))

test("the steps tick as an account, a post and a scheduled copy arrive, and the card leaves with the third", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/agenda")
  const card = page.getByTestId("first-run")
  await expect(card.getByRole("heading", { name: "Welcome aboard." })).toBeVisible()
  expect(await state(page)).toEqual(["now", "later", "later"])
  await expect(card.getByRole("button", { name: "Add account" })).toBeVisible()
  await expect(card.getByRole("link", { name: "Write a post" })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("first-run.png") })

  // Step 1: the Sheet lists what this instance offers, Bluesky and Mastodon first, and connecting there ticks the step without a reload.
  await card.getByRole("button", { name: "Add account" }).click()
  const sheet = page.getByRole("dialog", { name: "Add account" })
  await expect(sheet).toBeVisible()
  // The mark is only a picture, and a spinner joins the label only while a connect waits.
  const listed = () => sheet.getByRole("listitem").evaluateAll((items) => items.map((el) => el.querySelector("button")!.textContent))
  // The sheet's body mounts as it opens, so the list is read once it is there.
  await expect.poll(async () => (await listed()).slice(0, 2)).toEqual(["Bluesky", "Mastodon"])
  expect(await listed()).toContain("Test network")
  await settled(sheet)
  await page.screenshot({ path: test.info().outputPath("add-account-networks.png") })
  await sheet.getByRole("button", { name: "Test network" }).click()
  await expect(sheet.getByLabel("Test handle")).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("add-account-form.png") })
  await sheet.getByRole("button", { name: "Back" }).click()
  await expect(sheet.getByRole("button", { name: "Test network" })).toBeVisible()
  await sheet.getByRole("button", { name: "Test network" }).click()
  const handle = `first-${Math.random().toString(36).slice(2, 8)}`
  await sheet.getByLabel("Test handle").fill(handle)
  await sheet.getByRole("button", { name: "Connect test channel" }).click()
  await expect(sheet).toBeHidden()
  await expect.poll(() => state(page)).toEqual(["done", "now", "later"])
  await expect(page.getByTestId("sidebar-account").filter({ hasText: handle })).toBeVisible()
  await expect(card.getByRole("button", { name: "Add account" })).toHaveCount(0)
  await expect(card.getByRole("link", { name: "Write a post" })).toHaveAttribute("href", "/compose")

  // Step 2: a saved post ticks it. The API call stands in for the composer, so the page is reloaded to read it.
  const post = await createPost(request, `First post ${handle}`)
  await page.reload()
  await expect.poll(() => state(page)).toEqual(["done", "done", "now"])
  await expect(card.getByRole("link", { name: "Open your draft" })).toHaveAttribute("href", `/posts/${post.id}`)
  await page.screenshot({ path: test.info().outputPath("first-run-two-done.png") })

  // Step 3: a scheduled copy ends the card, and the agenda shows the copy.
  const [channel] = await json(await request.get("/v1/channels"), Schema.Array(Channel))
  await schedule(request, post.id, [channel!.id], later())
  await page.reload()
  await expect(page.getByTestId("agenda-row")).toHaveCount(1)
  await expect(card).toHaveCount(0)
})

test("a workspace with an account, a post and a copy never sees the card", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const channel = await connectFake(request, "done-already")
  const post = await createPost(request, "Already on its way")
  await schedule(request, post.id, [channel.id], later())
  await page.goto("/agenda")
  await expect(page.getByTestId("agenda-row")).toHaveCount(1)
  await expect(page.getByTestId("first-run")).toHaveCount(0)
})

test("Dismiss hides the card in this browser, and the page says nothing is scheduled", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/agenda")
  await page.getByTestId("first-run").getByRole("button", { name: "Dismiss" }).click()
  await expect(page.getByTestId("first-run")).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  await expect(page.getByText("Nothing scheduled.")).toBeVisible()
  await expect(page.getByTestId("first-run")).toHaveCount(0)
})

test("on a wide screen the picture fills the card's right column, level with the steps, and Dismiss sits on it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/agenda")
  const card = page.getByTestId("first-run")
  await expect(card).toBeVisible()

  const [box, picture, heading, dismiss] = [
    await card.boundingBox(),
    await card.getByTestId("first-run-picture").boundingBox(),
    await card.getByRole("heading", { name: "Welcome aboard." }).boundingBox(),
    await card.getByRole("button", { name: "Dismiss" }).boundingBox(),
  ]

  // A positioned Dismiss that fell back to `relative` took a grid cell and pushed the picture under the steps.
  expect(picture!.x).toBeGreaterThan(heading!.x + heading!.width)
  expect(Math.round(picture!.y)).toBe(Math.round(box!.y + 1))
  expect(Math.round(picture!.x + picture!.width)).toBe(Math.round(box!.x + box!.width - 1))
  expect(dismiss!.x).toBeGreaterThan(picture!.x)
  expect(dismiss!.y).toBeLessThan(box!.y + 24)
  await card.screenshot({ path: test.info().outputPath("wide-first-run.png") })
})

test("on a phone the card stacks over its picture and the Sheet fits the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/agenda")
  const card = page.getByTestId("first-run")
  await expect(card).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  const [picture, heading] = [await card.getByTestId("first-run-picture").boundingBox(), await card.getByRole("heading", { name: "Welcome aboard." }).boundingBox()]
  expect(picture!.y).toBeLessThan(heading!.y)
  await page.screenshot({ path: test.info().outputPath("phone-first-run.png"), fullPage: true })

  await chooseNetwork(page, "Test network")
  const sheet = page.getByRole("dialog", { name: "Add account" })
  // The Sheet slides in for 250 ms; its resting place is what has to fit.
  await expect.poll(async () => ((await sheet.boundingBox())?.x ?? 0) + ((await sheet.boundingBox())?.width ?? 0)).toBeLessThanOrEqual(390)
  expect((await sheet.boundingBox())!.x).toBeGreaterThanOrEqual(0)
  await settled(sheet)
  await page.screenshot({ path: test.info().outputPath("phone-add-account.png") })
})
