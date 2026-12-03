/**
 * /image in the composer: a description becomes a generating tile in the card it was typed in.
 *
 * Failure modes, listed before the test was written:
 * - /gen or /generate (or a start of them) does not open the command, or "g" no longer means /group
 * - the menu closes at the first space of the description, so only a one-word prompt works
 * - the prompt is taken from the lowercased token, or its spaces are changed, so the model is asked "a red burger"
 * - the command text stays in the card, or the tile lands in the post when it was typed in a reply
 * - Enter on the first open row picks another model than the one last used, or the dialog and the command remember apart
 * - a remembered model the workspace no longer offers breaks the default instead of falling back to the first
 * - /image with no words lets Enter through (a request with an empty prompt) or types a newline into the card
 * - a prompt over 2,048 characters is sent, or the row says nothing about why it cannot be picked
 */
import { readFileSync } from "node:fs"
import { Schema } from "effect"
import { expect, jsonLine, Receipt, receiptsFile, test } from "../support.ts"

const Made = Schema.Struct({ ...Receipt.fields, model: Schema.optional(Schema.String), prompt: Schema.optional(Schema.String) })

const asked = (prompt: string) =>
  readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Made)).flatMap((r) => (r.path === "/generate-image" && r.prompt === prompt ? [r.model] : []))

test("/image makes a picture in the card it was typed in, with the model last used", async ({ page }) => {
  await page.goto("/compose")
  const body = page.getByLabel("Text", { exact: true })
  const menu = page.getByRole("listbox", { name: "Composer commands" })
  const rows = menu.getByRole("option")

  // The long and short words open the same command; "g" still belongs to /group.
  await body.pressSequentially("/gen")
  await expect(rows).toHaveText([/Describe the image/])
  await body.fill("")
  await body.pressSequentially("/g")
  await expect(menu).not.toContainText("Describe the image")
  await body.fill("")
  await body.pressSequentially("/")
  await expect(rows.filter({ hasText: "/image description" })).toHaveCount(1)
  await expect(rows.filter({ hasText: "/gen" })).toHaveCount(0)

  // No description: the row is disabled and Enter does nothing, not even a newline.
  await body.fill("")
  await body.pressSequentially("/image")
  await expect(rows.first()).toHaveAttribute("aria-disabled", "true")
  await page.keyboard.press("Enter")
  await expect(body).toHaveValue("/image")
  await expect(page.getByTestId("media-work")).toHaveCount(0)

  // A description with spaces keeps the menu open, one row per model, the first model highlighted.
  await body.fill("")
  await body.pressSequentially("Words /image A Red Burger")
  await expect(rows).toHaveText([/Generate with Fast/, /Generate with Better/, /Generate with Gemini.*Counts as 5/])
  await expect(rows.first()).toHaveClass(/bg-accent/)
  await page.keyboard.press("Enter")
  await expect(body).toHaveValue("Words ")
  await expect(page.locator('[aria-label="Media in the post"] img')).toHaveCount(1)
  expect(asked("A Red Burger")).toEqual(["flux-schnell"])

  // Better, picked with the arrows, becomes the default of the command and of the dialog.
  await body.pressSequentially("/image A Blue Boat")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(page.locator('[aria-label="Media in the post"] img')).toHaveCount(2)
  expect(asked("A Blue Boat")).toEqual(["flux-klein"])
  await body.pressSequentially("/generate a green hill")
  await expect(rows.nth(1)).toHaveClass(/bg-accent/)
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Generate image" }).click()
  await expect(page.getByRole("dialog", { name: "Generate an image" }).getByRole("combobox", { name: "Model" })).toHaveValue("flux-klein")
})

test("/image in a reply puts the tile in the reply, and a prompt over the limit cannot be picked", async ({ page }) => {
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("First post")
  await page.getByRole("button", { name: "Add reply" }).click()
  const reply = page.getByLabel("Reply 1", { exact: true })
  await reply.pressSequentially("/image A Tiny Reply")
  await page.keyboard.press("Enter")
  await expect(reply).toHaveValue("")
  await expect(page.locator('[aria-label="Media in reply 1"] img')).toHaveCount(1)
  await expect(page.locator('[aria-label="Media in the post"]')).toHaveCount(0)

  await reply.fill("/image " + "x".repeat(2049))
  const first = page.getByRole("listbox", { name: "Composer commands" }).getByRole("option").first()
  await expect(first).toHaveAttribute("aria-disabled", "true")
  await expect(first).toContainText("2048")
})
