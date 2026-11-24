import type { Locator } from "@playwright/test"
import { mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { addAccounts, connectFake, expect, localDb, test } from "../support.ts"

const SHOTS = fileURLToPath(new URL("../../apps/site/public/shots/", import.meta.url))
const OPENER = "We rebuilt our onboarding. Here's what changed."
const FIRST_REPLY = "New accounts now land on a checklist instead of an empty page."
const SECOND_REPLY = "The full write-up is here: https://example.com/onboarding"

test("render the X thread guide screenshots", async ({ browser, baseURL, request, page }) => {
  const account = await connectFake(request, "maya_builds")

  localDb().channelNetwork(account.handle, "x")

  const context = await browser.newContext({
    baseURL,
    storageState: await page.context().storageState(),
    viewport: { width: 1440, height: 1200 },
    deviceScaleFactor: 2,
    colorScheme: "light",
    locale: "en-US",
  })

  await mkdir(SHOTS, { recursive: true })
  const capture = await context.newPage()

  await capture.goto("/compose")
  await addAccounts(capture, account.handle)
  await capture.getByLabel("Text", { exact: true }).fill(OPENER)
  await capture.getByRole("button", { name: "Add reply" }).click()
  await capture.getByRole("textbox", { name: "Reply 1", exact: true }).fill(FIRST_REPLY)
  await capture.getByRole("button", { name: "Add reply" }).click()
  await capture.getByRole("textbox", { name: "Reply 2", exact: true }).fill(SECOND_REPLY)
  await capture.getByLabel("When to post reply 1").selectOption("15")
  await capture.getByLabel("When to post reply 2").selectOption("likes")
  await expect(capture.getByLabel("Likes before reply 2")).toHaveValue("50")
  await capture.locator(":focus").evaluateAll((els) => els.forEach((el) => el instanceof HTMLElement && el.blur()))
  await expect(capture.getByLabel("When to post reply 1")).toHaveValue("15")
  await expect(capture.getByLabel("When to post reply 2")).toHaveValue("likes")

  const composer = capture.locator("[data-composer]")
  await capture.locator(":focus").evaluateAll((els) => els.forEach((el) => el instanceof HTMLElement && el.blur()))

  const shotLayout = `
    [data-composer] { max-height: none !important; overflow: visible !important; }
    [data-composer] > div:first-child { max-height: none !important; overflow: visible !important; flex: none !important; }
    [data-composer] textarea { min-height: 56px !important; height: 56px !important; }
  `

  const layout = await capture.addStyleTag({ content: shotLayout })
  await capture.evaluate(() => window.scrollTo(0, 0))
  const addReply = await capture.getByRole("button", { name: "Add reply" }).boundingBox()
  const frame = await composer.boundingBox()

  if (!addReply || !frame) throw new Error("Composer not on screen")

  await capture.screenshot({ path: `${SHOTS}x-thread-composer.png`, animations: "disabled", fullPage: true, clip: { x: frame.x, y: frame.y, width: frame.width, height: addReply.y + addReply.height + 6 - frame.y } })
  await layout.evaluate((tag) => tag instanceof Element && tag.remove())

  // A native select's open list is browser chrome, so the timing picture is the real control on the line before Reply 2, cropped.
  const around = async (locator: Locator, above: number, below: number) => {
    await locator.scrollIntoViewIfNeeded()
    const [box, frame] = await Promise.all([locator.boundingBox(), composer.boundingBox()])

    if (!box || !frame) throw new Error("Nothing to crop")

    return { x: frame.x, y: box.y - above, width: frame.width, height: box.height + above + below }
  }

  await capture.screenshot({ path: `${SHOTS}x-thread-timing.png`, animations: "disabled", clip: await around(capture.getByTestId("part-delay").nth(1), 40, 52) })

  await capture.getByRole("button", { name: "Tomorrow 9:00" }).click()
  const send = capture.getByTestId("send-control")

  await expect(capture.getByRole("button", { name: /^Schedule · Tomorrow 09:00/ })).toBeVisible()
  await capture.screenshot({ path: `${SHOTS}x-thread-schedule.png`, animations: "disabled", clip: await around(send, 12, 12) })
})
