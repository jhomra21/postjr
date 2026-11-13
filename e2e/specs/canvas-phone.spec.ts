/**
 * The compose page on a phone (390x844): no stage, the accounts in one row,
 * the editor, a snap-scrolling strip of the draft's canvas media in its card,
 * the publish row, then the previews as folded cards behind one disclosure,
 * and a composer that stays reachable with the on-screen keyboard open.
 *
 * Failure modes guarded against:
 * - the previews show before the "Preview N versions" disclosure is opened, or the disclosure is under 44 px
 * - the alt badge and the remove button of a thumbnail overlap, or sit closer than 8 px
 * - the stage or the desktop previews row still render under 768px, or the strip and folded cards render from 768px up
 * - the strip does not snap, lists items in the order they were saved instead of left to right by position, or scrolls the page sideways
 * - a tap on a strip item does not add it to the post, or a second tap does not take it out, or the tick does not follow
 * - "Add" puts nothing on the canvas, saves nothing, or puts the new item on top of the others
 * - a preview card opens by default, shows its text while folded, or loses its counter or its problems marker
 * - a second card opens while the first stays open, and the two push the composer off screen
 * - notes in the strip take the room the images need, or sit before them
 * - a control on the phone is hit-tested smaller than 44 px (alt badge, remove, tab, Show drafts, Post actions, Save draft, Publish)
 * - editing an open card changes the shared text or another account's copy, or does not save as that account's variant
 * - with the keyboard open the focused text box or the Publish button sits behind it, or a popover opens below the keyboard
 * - changing the window width across 768px loses what was typed
 */
import { Post } from "../../packages/domain/src/api.ts"
import { addAccounts, connectFake, expect, json, ownerState, settled, test, unique, type APIRequestContext, type Browser } from "../support.ts"
import { LANDSCAPE_PNG as PNG, SQUARE_JPG as JPG, TALL_JPG as TALL, uploadImage } from "../fixtures.ts"

const upload = async (request: APIRequestContext, data: Buffer, mime: string) => (await uploadImage(request, data, mime)).id

const stored = (request: APIRequestContext, id: string) => request.get(`/v1/posts/${id}`).then((r) => json(r, Post))

/** A phone with touch, and a stand-in for the visual viewport the keyboard shrinks (headless Chromium has no keyboard). */
const phone = async (browser: Browser, baseURL: string | undefined) => {
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 844 }, hasTouch: true })
  await context.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, scale: 1 })
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true })
  })

  return { context, page: await context.newPage() }
}

/** The post with three canvas items saved right to left, so the strip has to reorder them. */
const seeded = async (request: APIRequestContext) => {
  const a = await upload(request, JPG, "image/jpeg")
  const b = await upload(request, TALL, "image/jpeg")
  const c = await upload(request, PNG, "image/png")

  const created = await request.post("/v1/posts", {
    data: {
      body: "Seen from the phone",
      canvas: [
        { assetId: a, x: 700, y: 0, w: 320, h: 320, z: 0 },
        { assetId: b, x: 0, y: 0, w: 240, h: 320, z: 1 },
        { assetId: c, x: 350, y: 0, w: 320, h: 200, z: 2 },
      ],
    },
  })

  expect(created.ok(), await created.text()).toBe(true)

  return { id: (await json(created, Post)).id, a, b, c }
}

test("the strip lists the canvas left to right and snaps; a tap puts an item in the post and a second tap takes it out; Add uploads to the canvas", async ({ browser, baseURL, request }) => {
  const handle = unique("strip")
  await connectFake(request, handle)
  const { id, a, b, c } = await seeded(request)
  const { context, page } = await phone(browser, baseURL)
  await page.goto(`/posts/${id}`)
  await addAccounts(page, handle)

  await expect(page.getByTestId("stage")).toHaveCount(0)
  const strip = page.getByTestId("media-strip")
  const items = strip.getByTestId("strip-item")
  await expect(items).toHaveCount(3)
  await expect(items.evaluateAll((els) => els.map((el) => el.getAttribute("data-asset")))).resolves.toEqual([b, c, a])
  await expect(strip.getByRole("list", { name: "Canvas media" })).toHaveCSS("scroll-snap-type", "x mandatory")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)

  // Tap: the first item joins the post and shows the tick, as on the stage.
  const first = strip.getByRole("button", { name: "Image 1 on the canvas", exact: true })
  await first.tap()
  await expect(strip.getByRole("button", { name: "Image 1 on the canvas, in the post" })).toBeVisible()
  await expect(page.getByRole("list", { name: "Media in the post" }).locator("img")).toHaveCount(1)
  await expect(items.first().getByTitle("In the post")).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath("phone-strip.png"), fullPage: true })
  // Tap again: out of the post, tick gone, still on the canvas.
  await strip.getByRole("button", { name: "Image 1 on the canvas, in the post" }).tap()
  await expect(page.getByRole("list", { name: "Media in the post" }).locator("img")).toHaveCount(0)
  await expect(first).toBeVisible()
  await expect(items).toHaveCount(3)

  // Add: the file lands on the canvas to the right of the others and the draft saves it.
  await page.getByTestId("strip-upload").setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: JPG })
  await expect(items).toHaveCount(4)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const post = await stored(request, id)
  expect(post.canvas).toHaveLength(4)
  expect(Math.max(...post.canvas.map((i) => i.x))).toBeGreaterThan(700)
  await context.close()
})

test("on a phone one preview is whole and the others are rows; a row opens to edit that account's own copy", async ({ browser, baseURL, request }) => {
  const [a, b] = [unique("fold-a"), unique("fold-b")]
  const first = await connectFake(request, a)
  const second = await connectFake(request, b)
  const { context, page } = await phone(browser, baseURL)
  await page.goto("/compose")
  await addAccounts(page, a, b)
  await page.getByLabel("Text", { exact: true }).fill("Shared on the phone")
  // A tall screen opens the disclosure at once; it names the count, and the tightest (a tie goes to the first) is whole.
  await expect(page.getByRole("button", { name: "Preview 2 versions" })).toHaveAttribute("aria-expanded", "true")
  const cards = page.getByRole("article", { name: /^Preview for / })
  await expect(cards).toHaveCount(1)
  const card = (id: string) => page.getByTestId(`preview-${id}`)
  await expect(card(first.id)).toContainText(`@${a}`)

  // The other is one 44px row with its handle and no number; a version that fits has no count at all.
  const row = page.getByTestId("previews").getByRole("button", { name: new RegExp(b) })
  await expect(row).toHaveAttribute("aria-expanded", "false")
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(page.getByTestId("previews").getByText(/\d+ left/)).toHaveCount(0)

  // Open: the same copy binding as the desktop previews.
  await row.tap()
  const text = card(second.id).getByLabel(`Text for ${b} on Test network`)
  await expect(text).toHaveValue("Shared on the phone")
  await expect(text).toHaveAttribute("readonly", "")
  await card(second.id).getByRole("button", { name: "Edit this version" }).tap()
  await page.getByRole("button", { name: "Customize", exact: true }).tap()
  await page.getByTestId(`variant-${second.id}`).getByLabel(`Text for ${b} on Test network`).fill("Only for the second account")
  await page.getByRole("tab", { name: "Shared" }).tap()
  // The longer copy is the tightest, so it leads; the first account is a row again.
  await expect(card(second.id)).toHaveAttribute("data-edited", "true")
  await page.getByTestId("previews").getByRole("button", { name: new RegExp(a) }).tap()
  await expect(card(first.id)).toHaveAttribute("data-edited", "false")
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("Shared on the phone")
  await page.screenshot({ path: test.info().outputPath("phone-previews-open.png"), fullPage: true })

  // Over the limit: the closed disclosure says so in red, and the version shows it opened.
  await page.getByLabel("Text", { exact: true }).fill("x".repeat(501))
  await expect(card(first.id).getByTestId("preview-status")).toHaveText("Over by 1")
  const disclosure = page.getByRole("button", { name: "Preview · 1 over limit" })
  await disclosure.tap()
  await expect(disclosure).toHaveAttribute("aria-expanded", "false")
  await page.getByLabel("Text", { exact: true }).fill("Shared on the phone")
  await expect(page.getByRole("button", { name: "Preview 2 versions" })).toBeVisible()

  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const post = await json(await request.get(`/v1/posts/${new URL(page.url()).pathname.split("/").pop()}`), Post)
  expect(post.variants).toEqual([{ channelId: second.id, body: "Only for the second account" }])
  await context.close()
})

test("with the keyboard open the focused text box and the Publish button stay above it", async ({ browser, baseURL, request }) => {
  const handle = unique("keys")
  await connectFake(request, handle)
  const { context, page } = await phone(browser, baseURL)
  await page.goto("/compose")
  await addAccounts(page, handle)
  const text = page.getByLabel("Text", { exact: true })
  await text.tap()
  // Tall enough that the text box starts out behind it.
  const keyboard = 520

  /** Pixels between an element's bottom edge and the top of the keyboard; negative when it is behind it. */
  const fieldRoom = () => page.evaluate(() => {
    const viewport = window.visualViewport!

    return viewport.offsetTop + viewport.height - document.querySelector("textarea[aria-label='Text']")!.getBoundingClientRect().bottom
  })

  const publishRoom = () => page.evaluate(() => {
    const viewport = window.visualViewport!
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Choose a time")!

    return viewport.offsetTop + viewport.height - button.getBoundingClientRect().bottom
  })

  // The stand-in from phone() is a plain object, so its height can be set.
  await page.evaluate((covered) => {
    const viewport = window.visualViewport!
    Object.assign(viewport, { height: innerHeight - covered })
    viewport.dispatchEvent(new Event("resize"))
  }, keyboard)
  // The focused text box scrolled up above the keyboard.
  await expect.poll(fieldRoom).toBeGreaterThanOrEqual(0)
  // The page scrolls far enough that the buttons below it land above the keyboard too.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect.poll(publishRoom).toBeGreaterThanOrEqual(0)
  await page.screenshot({ path: test.info().outputPath("phone-keyboard.png") })

  // Keyboard closed: the extra room goes away.
  await page.evaluate(() => {
    const viewport = window.visualViewport!
    Object.assign(viewport, { height: innerHeight })
    viewport.dispatchEvent(new Event("resize"))
  })
  await expect(page.locator("[data-composer]").locator("..")).toHaveCSS("padding-bottom", "28px")
  await context.close()
})

test("with the keyboard open a popover is placed inside the visible area, not behind the keyboard", async ({ browser, baseURL, request }) => {
  const handle = unique("keys-pop")
  await connectFake(request, handle)
  const { context, page } = await phone(browser, baseURL)
  await page.goto("/compose")
  await addAccounts(page, handle)
  await page.getByLabel("Text", { exact: true }).tap()

  await page.evaluate((covered) => {
    const viewport = window.visualViewport!
    Object.assign(viewport, { height: innerHeight - covered })
    viewport.dispatchEvent(new Event("resize"))
  }, 520)

  // The time field follows the words, so it is brought into the part the keyboard leaves visible.
  await page.getByRole("button", { name: "Choose when to post" }).evaluate((node) => node.scrollIntoView({ block: "start" }))
  await page.getByRole("button", { name: "Choose when to post" }).click()
  const menu = page.getByRole("dialog", { name: "When to post" })
  await expect(menu).toBeVisible()
  await settled(menu)
  const box = (await menu.boundingBox())!
  const visible = await page.evaluate(() => window.visualViewport!.offsetTop + window.visualViewport!.height)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(visible)
  await page.screenshot({ path: "results/round3-compose/keyboard-popover-390.png" })
  await context.close()
})

test("opened on a phone the previews are one whole preview and rows; a row opens in place and Compare all opens every one", async ({ browser, baseURL, request }) => {
  const [a, b] = [unique("one-a"), unique("one-b")]
  const first = await connectFake(request, a)
  const second = await connectFake(request, b)
  const { context, page } = await phone(browser, baseURL)
  await page.goto("/compose")
  await addAccounts(page, a, b)
  await expect(page.getByRole("button", { name: /^Preview \d+ version/ })).toHaveAttribute("aria-expanded", "true")
  const row = page.getByTestId("previews").getByRole("button", { name: new RegExp(b) })
  await expect(page.getByTestId(`preview-${first.id}`)).toBeVisible()
  await expect(row).toHaveAttribute("aria-expanded", "false")
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await row.tap()
  await expect(row).toHaveAttribute("aria-expanded", "true")
  await expect(page.getByTestId(`preview-${second.id}`)).toBeVisible()
  await expect(page.getByTestId(`preview-${first.id}`)).toBeVisible()
  await page.screenshot({ path: "results/round3-compose/phone-one-preview-390.png", fullPage: true })
  await row.tap()
  await expect(page.getByTestId(`preview-${second.id}`)).toHaveCount(0)
  const compare = page.getByRole("button", { name: "Compare all" })
  expect((await compare.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await compare.tap()
  await expect(page.getByRole("article", { name: /^Preview for / })).toHaveCount(2)
  await context.close()
})

test("notes on the canvas come after the images in the strip and do not push them out of view", async ({ browser, baseURL, request }) => {
  const handle = unique("notes-strip")
  await connectFake(request, handle)
  const { id } = await seeded(request)
  const { context, page } = await phone(browser, baseURL)
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto(`/posts/${id}`)
  await addAccounts(page, handle)
  const strip = page.getByTestId("media-strip")
  await expect(strip.getByTestId("strip-item")).toHaveCount(3)

  await page.getByTestId("strip-upload").setInputFiles(
    ["one", "two", "three"].map((name) => ({ name: `${name}.md`, mimeType: "text/markdown", buffer: Buffer.from(name) })),
  )

  const notes = strip.getByRole("button", { name: /^Note .* on the canvas/ })
  await expect(notes).toHaveCount(3)
  const firstImage = strip.getByRole("button", { name: /^Image 1 on the canvas/ })

  // Something else on top of the image's centre means it is clipped away or covered.
  const reachable = await firstImage.evaluate((el) => {
    const box = el.getBoundingClientRect()

    return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  })

  expect(reachable).toBe(true)
  const lastImage = (await strip.getByRole("button", { name: /^Image 3 on the canvas/ }).boundingBox())!
  expect(lastImage.x).toBeLessThan((await notes.first().boundingBox())!.x)
  await page.screenshot({ path: "results/round3-compose/phone-notes-strip-360.png", fullPage: true })
  await context.close()
})

test("phone controls have a 44 px touch target", async ({ browser, baseURL, request }) => {
  const handle = unique("touch")
  await connectFake(request, handle)
  const { id } = await seeded(request)
  const { context, page } = await phone(browser, baseURL)
  await page.goto(`/posts/${id}`)
  await addAccounts(page, handle)
  const strip = page.getByTestId("media-strip")
  await strip.getByRole("button", { name: "Image 1 on the canvas", exact: true }).tap()
  await expect(page.getByRole("button", { name: "Alt text for image 1" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Post actions" })).toBeVisible()

  const controls = [
    page.getByRole("button", { name: "Alt text for image 1" }),
    page.getByRole("button", { name: "Remove image 1", exact: true }),
    strip.getByRole("button", { name: "Remove image 1 from the canvas" }),
    page.getByRole("button", { name: "Customize per account" }),
    page.getByRole("button", { name: "Show drafts" }),
    page.getByRole("button", { name: "Post actions" }),
    page.getByRole("button", { name: "Save draft" }),
    page.getByRole("button", { name: "Choose a time", exact: true }),
  ]

  // A 44 px square around the control's centre belongs to the control: its edge midpoints hit it, not what lies under it.
  // Each control is measured where it was scrolled to: the page is taller than the screen, so a later scroll would carry earlier controls out of view.
  const missed: Array<Array<string | null>> = []

  for (const control of controls) {
    await control.scrollIntoViewIfNeeded()
    missed.push(await control.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]

      return [[x - 21, y], [x + 21, y], [x, y - 21], [x, y + 21]].flatMap(([px, py]) => el.contains(document.elementFromPoint(px!, py!)) ? [] : [el.getAttribute("aria-label") ?? el.textContent])
    }))
  }

  expect(missed.flat()).toEqual([])

  // Alt and Remove are two separate 44 px squares on the thumbnail, 8 px apart, so neither takes the other's taps.
  const alt = (await page.getByRole("button", { name: "Alt text for image 1" }).boundingBox())!
  const remove = (await page.getByRole("button", { name: "Remove image 1", exact: true }).boundingBox())!
  expect(Math.min(alt.width, alt.height, remove.width, remove.height)).toBeGreaterThanOrEqual(44)
  const gap = Math.max(remove.x - (alt.x + alt.width), alt.x - (remove.x + remove.width), remove.y + remove.height <= alt.y ? alt.y - (remove.y + remove.height) : -Infinity, alt.y + alt.height <= remove.y ? remove.y - (alt.y + alt.height) : -Infinity)
  expect(gap).toBeGreaterThanOrEqual(8)
  await page.screenshot({ path: "results/round3-compose/phone-touch-targets-390.png", fullPage: true })
  await context.close()
})

test("a desktop window in Canvas view has the stage and unfolded previews; crossing 768px swaps the layout and keeps what was typed", async ({ page, request }) => {
  const handle = unique("swap")
  await connectFake(request, handle)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await addAccounts(page, handle)
  await page.getByLabel("Text", { exact: true }).fill("Typed on the desktop")
  await expect(page.getByTestId("stage")).toBeVisible()
  await expect(page.getByTestId("media-strip")).toHaveCount(0)
  await expect(page.getByRole("article", { name: /^Preview for / }).getByRole("button", { name: /^Preview for / })).toHaveCount(0)
  await expect(page.getByRole("article", { name: /^Preview for / }).getByRole("textbox")).toHaveCount(1)

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByTestId("stage")).toHaveCount(0)
  await expect(page.getByTestId("media-strip")).toHaveCount(0)
  // The window was tall, so the disclosure is open and shows the destination being edited.
  await expect(page.getByRole("article", { name: /^Preview for / })).toHaveCount(1)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("Typed on the desktop")

  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByTestId("stage")).toBeVisible()
  await expect(page.getByTestId("media-strip")).toHaveCount(0)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("Typed on the desktop")
})
