/**
 * Composer v2: one layout at every width, one send control, replies as connected cards.
 *
 * Failure modes guarded against:
 * - a width gets its own layout (a different order of zones, the time in another place, a second set of controls), or the page scrolls sideways
 * - the time is drawn twice (a pill and the button), or the send control splits into two controls
 * - a phone's fixed bar holds only part of the send control, or runs past the screen
 * - Post now needs more than one press, or a quick time schedules instead of only setting the time
 * - Ctrl or Cmd + Enter with no time publishes or schedules something
 * - a refused schedule leaves the button spinning and disabled, or hides the reason
 * - a file dropped on one reply is stored on another part, is lost when the post is reopened, or the previews leave out a reply's media
 *
 * Screenshots (every width, empty and filled) go to e2e/results/composer-v2/ for a person to open.
 */
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Locator, Page } from "@playwright/test"
import { Schema } from "effect"
import { Invalid, Post } from "../../packages/domain/src/api.ts"
import { SQUARE_JPG, TALL_JPG } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { addAccounts, connectFake, expect, fakePosts, json, workspaceState, postNowButton, test, unique } from "../support.ts"

const RESULTS = new URL("../results/composer-v2/", import.meta.url)
const RECIPIENT_SHOTS = fileURLToPath(new URL("../../docs/design/hill-climb/one-button/", import.meta.url))

mkdirSync(fileURLToPath(RESULTS), { recursive: true })

mkdirSync(RECIPIENT_SHOTS, { recursive: true })

const shot = (page: Page, name: string) => page.screenshot({ path: fileURLToPath(new URL(name, RESULTS)) })

const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 700 },
]

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
const blur = (page: Page) => page.locator(":focus").evaluateAll((els) => els.forEach((el) => el instanceof HTMLElement && el.blur()))

/** A file dropped on a card, as the browser delivers it. */
const dropFile = (card: Locator, name: string, bytes: Buffer) =>
  card.evaluate(
    (el, file) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], file.name, { type: "image/jpeg" }))
      el.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }))
    },
    { name, base64: bytes.toString("base64") },
  )

/** Two accounts, text, two images, two replies (the first with an image of its own) and a chosen time; returns the handles. */
const fill = async (page: Page, request: Parameters<typeof connectFake>[0]) => {
  const [a, b] = [unique("v2-a"), unique("v2-b")]
  await connectFake(request, a)
  await connectFake(request, b)
  await page.goto("/compose")
  await addAccounts(page, a, b)
  await page.getByLabel("Text", { exact: true }).fill("We are open on Saturday. Come and see the new kiln.")
  await page.locator('input[type="file"]').setInputFiles([
    { name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG },
    { name: "tall.jpg", mimeType: "image/jpeg", buffer: TALL_JPG },
  ])
  await expect(page.getByRole("button", { name: "Remove image 2", exact: true })).toBeVisible()

  // A phone's bar steps aside while a field has focus and returns on the press that blurs it, over a button that sits where the bar lands; so each press follows a blur.
  for (const [index, words] of ["Doors at 9. Parking is behind the workshop.", "Tickets are free."].entries()) {
    await blur(page)
    await page.getByRole("button", { name: "Add reply" }).click()
    await page.getByPlaceholder("Write a reply").nth(index).fill(words)
  }

  await blur(page)
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Attach media to reply 1" }).click()
  await (await chooser).setFiles({ name: "reply.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await expect(page.getByRole("button", { name: "Remove image 1 from reply 1" })).toBeVisible()
  await blur(page)
  await page.getByRole("button", { name: "Tomorrow 9:00" }).click()
  await expect(page.getByTestId("send-time")).toBeVisible()

  return [a, b] as const
}

/** The zones at every width: one send control, the time once, and nothing wider than the screen. */
const measured = async (page: Page, width: number, filled: boolean) => {
  expect(await sideways(page), "the page scrolls sideways").toBe(false)
  const control = page.getByTestId("send-control")
  const box = (await control.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5)

  if (!filled) {
    await expect(control.getByRole("group", { name: "Quick times" })).toBeVisible()
    await expect(postNowButton(page)).toBeDisabled()
    await expect(page.getByTestId("send-time")).toHaveCount(0)

    return
  }

  // One control: the schedule button and its chevron share a row and a height, and the time is on the page once.
  await expect(page.getByTestId("send-time")).toHaveCount(1)
  expect(((await control.innerText()).match(/Tomorrow/g) ?? []).length, "the day is drawn once").toBe(1)
  const main = (await control.getByRole("button", { name: /^Schedule · / }).boundingBox())!
  const chevron = (await control.getByRole("button", { name: "Change time" }).boundingBox())!
  expect(Math.abs(main.y - chevron.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(main.height - chevron.height)).toBeLessThanOrEqual(1)
  expect(chevron.x).toBeGreaterThanOrEqual(main.x + main.width - 1)
  expect(chevron.x + chevron.width).toBeLessThanOrEqual(box.x + box.width + 0.5)

  // One left edge: every writing card starts where the first does.
  const cards = await page.locator('[data-drop="post"]').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)))
  expect(new Set(cards).size, `card left edges ${cards.join(", ")}`).toBe(1)
  expect(cards).toHaveLength(3)
}

for (const { width, height } of WIDTHS) {
  test(`at ${width}px the composer is one design: empty and filled`, async ({ browser, baseURL, request }) => {
    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width, height }, hasTouch: width < 768, isMobile: width < 768 })
    const page = await context.newPage()
    await page.addInitScript(() => localStorage.setItem("j-post.drafts-rail", "0"))
    await page.goto("/compose")
    await expect(page.getByLabel("Text", { exact: true })).toBeVisible()
    await blur(page)
    await measured(page, width, false)

    if (width >= 768) await expect(page.getByTestId("stage")).toBeVisible()
    await shot(page, `${width}-empty.png`)

    await fill(page, request)
    await blur(page)
    await measured(page, width, true)

    if (width >= 768) {
      // Docked on the canvas: the tray's send control stays inside the tray and the window.
      const tray = (await page.locator("[data-composer]").boundingBox())!
      expect(tray.y + tray.height).toBeLessThanOrEqual(height)
    } else {
      // A phone's fixed bar holds the whole control and sits at the screen's foot.
      const bar = (await page.getByTestId("send-control").boundingBox())!
      expect(bar.y + bar.height).toBeGreaterThan(height - 4)
      expect(bar.y + bar.height).toBeLessThanOrEqual(height + 0.5)
    }

    await shot(page, `${width}-filled.png`)
    await context.close()
  })
}

for (const { width, height } of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`recipient edits hold their place at ${width}px`, async ({ browser, baseURL, request }) => {
    const handles = Array.from({ length: 6 }, (_, i) => unique(`still-${i}`))

    for (const handle of handles) await connectFake(request, handle)

    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width, height }, hasTouch: width < 768, isMobile: width < 768 })
    const page = await context.newPage()
    await page.addInitScript(() => localStorage.setItem("j-post.drafts-rail", "0"))
    await page.goto("/compose")
    await expect(page.getByLabel("Text", { exact: true })).toBeVisible()

    const add = page.getByRole("button", { name: "Add recipient", exact: true })
    await add.click()
    const picker = page.getByRole("dialog", { name: "Accounts and groups" })
    await expect(picker).toBeVisible()
    const editor = page.getByLabel("Text", { exact: true })
    // The panel scales in from its trigger: measure once that has finished, and after each change once anything it started has.
    const settled = () => picker.evaluate((el) => Promise.all(el.ownerDocument.getAnimations().map((a) => a.finished)))
    await settled()

    const boxes = async () => ({
      editor: await editor.boundingBox(),
      picker: await picker.boundingBox(),
      add: await add.boundingBox(),
    })

    let initial = await boxes()

    const assertStill = async () => {
      await settled()
      const current = await boxes()

      for (const key of ["editor", "picker", "add"] as const) {
        for (const edge of ["x", "y", "width", "height"] as const) {
          expect(Math.abs(current[key]![edge] - initial[key]![edge]), `${key}.${edge} moved at ${width}px`).toBeLessThanOrEqual(0.5)
        }
      }
    }

    const checkbox = (index: number) => picker.getByRole("checkbox", { name: new RegExp(handles[index]!) })
    await checkbox(0).check()
    await assertStill()

    for (let i = 1; i < 4; i++) {
      await checkbox(i).check()
      await assertStill()
    }

    for (let i = 0; i < 4; i++) {
      await checkbox(i).uncheck()
      await assertStill()
    }

    await checkbox(0).check()
    await assertStill()

    await page.keyboard.press("Escape")
    await expect(picker).toBeHidden()
    await page.getByTestId("to-row").screenshot({ path: join(RECIPIENT_SHOTS, `to-${width}-1.png`) })

    await add.click()
    // The screenshot above may have scrolled the page: measure this second edit from where it opened.
    await settled()
    initial = await boxes()

    for (let i = 1; i < 6; i++) await checkbox(i).check()

    await assertStill()

    if (width < 768) await picker.getByRole("button", { name: /^Done/ }).click()

    else await page.keyboard.press("Escape")
    await expect(picker).toBeHidden()
    await page.getByTestId("to-row").screenshot({ path: join(RECIPIENT_SHOTS, `to-${width}-6.png`) })
    await context.close()
  })
}

test("Post now publishes in one press", async ({ page, request }) => {
  const handle = unique("now")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Straight out")
  await addAccounts(page, handle)
  await postNowButton(page).click()
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toBeVisible()
  await expect.poll(async () => (await fakePosts(request, handle)).length).toBe(1)
})

test("a quick time only sets the time; Ctrl+Enter with no time opens the choices and sends nothing", async ({ page, request }) => {
  const handle = unique("quick")
  await connectFake(request, handle)
  await page.goto("/compose")
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("Waiting for a time")
  await addAccounts(page, handle)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const sends: Array<string> = []
  page.on("request", (r) => { if (["POST", "PATCH"].includes(r.method()) && r.postData()?.includes('"schedule"')) sends.push(r.url()) })

  await text.press("Control+Enter")
  await expect(page.getByRole("dialog", { name: "When to post" })).toBeVisible()
  await page.keyboard.press("Escape")
  // The closing dialog lists the same quick times until it is gone.
  await expect(page.getByRole("dialog", { name: "When to post" })).toBeHidden()
  expect(sends).toEqual([])

  await page.getByRole("button", { name: "Tomorrow 9:00" }).click()
  await expect(page.getByRole("button", { name: /^Schedule · Tomorrow 09:00/ })).toBeEnabled()
  await expect(postNowButton(page)).toHaveCount(0)
  expect(sends).toEqual([])
  expect(await fakePosts(request, handle)).toHaveLength(0)
})

test("a schedule the server refuses returns the button to idle and shows the error", async ({ page, request }) => {
  const handle = unique("refused")
  await connectFake(request, handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("The server will say no")
  await addAccounts(page, handle)
  await page.getByRole("button", { name: "Tomorrow 9:00" }).click()
  await page.route("**/v1/posts**", (route) => {
    const body = route.request().postData() ?? ""

    return ["POST", "PATCH"].includes(route.request().method()) && body.includes('"schedule"')
      ? route.fulfill({ status: 422, json: Schema.encodeSync(Invalid)(new Invalid({ message: "Refused for the test.", problems: {} })) })
      : route.continue()
  })
  const send = page.getByRole("button", { name: /^Schedule · / })
  await send.click()
  await expect(page.getByText("Refused for the test.")).toBeVisible()
  await expect(send).toBeEnabled()
  await expect(send).not.toHaveAttribute("aria-busy", "true")
  await expect(page.getByText("Publishing…")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Save draft" })).toBeEnabled()
  expect(await fakePosts(request, handle)).toHaveLength(0)
})

test("a file dropped on reply 1 is stored on that part, and the previews show it", async ({ page, request }) => {
  const handle = unique("reply-media")
  // The test network sends no replies, so its preview has none to show; X does.
  const channelId = await connectVia(request, "x", handle)
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("The post itself")
  await addAccounts(page, handle)
  await page.getByRole("button", { name: "Add reply" }).click()
  await page.getByPlaceholder("Write a reply").fill("The reply, with a picture")
  await dropFile(page.locator('[data-drop="post"][data-part="1"]'), "square.jpg", SQUARE_JPG)

  await expect(page.getByRole("button", { name: "Remove image 1 from reply 1" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Remove image 1", exact: true })).toHaveCount(0)

  await page.waitForURL(/\/posts\//)
  const id = new URL(page.url()).pathname.split("/").pop()!

  await expect.poll(async () => {
    const stored = await json(await request.get(`/v1/posts/${id}`), Post)

    return `${stored.media.length} on the post, ${stored.thread[0]?.media.length ?? "no reply"} on reply 1`
  }).toBe("0 on the post, 1 on reply 1")

  // The preview draws the stored file under the reply, not under the post.
  const src = await page.getByRole("button", { name: "Edit image 1 in reply 1" }).locator("img").getAttribute("src")
  expect(src).not.toMatch(/^blob:/)
  await expect(page.getByTestId(`preview-${channelId}`).getByRole("list", { name: "Thread" }).locator(`img[src="${src}"]`)).toHaveCount(1)

  // Reopened, the reply's tile is back on the reply.
  await page.reload()
  await expect(page.getByRole("button", { name: "Remove image 1 from reply 1" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Remove image 1", exact: true })).toHaveCount(0)
})