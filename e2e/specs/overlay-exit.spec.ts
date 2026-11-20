/**
 * Every overlay leaves as it arrives: a dialog, a sheet, a popover menu and the slash menu stay on screen with
 * data-state="closed" while their exit transition runs, then go. The command palette never animates.
 *
 * Failure modes, listed before the checks were written:
 * - the element is hidden or unmounted in the same task as the close, so nothing is seen leaving (Safari and Firefox lack CSS `overlay`)
 * - one close path (button, Escape, outside click, deleting the slash) skips the exit
 * - the browser's own Escape or light dismiss closes the element before the exit starts
 * - a reopen during the exit is cut off by the close that was waiting, or the element keeps its closed style
 * - the element stays on screen after its exit, or focus is not returned to the control that opened it
 * - reduced motion drops the fade (duration 0) or keeps the scale and slide
 * - the command palette fades or slides, or a hover transition inside it holds its close
 * - a hover fade or an infinite animation inside the element holds its close open
 *
 * A transition lasts 100 to 250 ms, shorter than a round trip from the test, so the exit is paused the moment the
 * element is marked closed: the mid-exit state is checked and photographed, then the transitions are played to their end.
 */
import { mkdir } from "node:fs/promises"
import type { Locator, Page } from "@playwright/test"
import { HOUR, dayStart } from "../dates.ts"
import { connectFake, createPost, expect, schedule, test, unique, type APIRequestContext } from "../support.ts"

test.beforeAll(async () => mkdir("results/overlay-exit", { recursive: true }))

/**
 * Waits for the element's entry to finish, then pauses its transitions a quarter of the way through, once, in the
 * microtask after it is marked closed.
 *
 * The entry comes first because a loaded machine can close an overlay before its first frame: the entry transition
 * is still pending at 0, the closed style equals its starting style, and the browser cancels it and starts no exit.
 * Nothing was painted, so nothing is missing; the app is right to remove it at once, and this test has nothing to see.
 */
const pauseOnClose = (target: Locator) =>
  target.evaluate(async (el) => {
    await Promise.all(el.getAnimations({ subtree: true }).filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity).map((animation) => animation.finished))

    const observer = new MutationObserver(() => {
      if (el.getAttribute("data-state") !== "closed") return

      observer.disconnect()
      el.getAnimations({ subtree: true }).forEach((animation) => {
        animation.pause()
        animation.currentTime = Number(animation.effect?.getComputedTiming().endTime) / 4
      })
    })

    observer.observe(el, { attributes: true, attributeFilter: ["data-state"] })
  })

const playOn = (target: Locator) => target.evaluate((el) => el.getAnimations({ subtree: true }).forEach((animation) => animation.play()))

const settled = (target: Locator) => target.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)).then(() => undefined))

/** Closes the element by `close`, shows it mid-exit, photographs it, and lets the exit finish. */
const leaves = async (page: Page, target: Locator, shot: string, close: () => Promise<void>) => {
  await pauseOnClose(target)
  await close()
  await expect(target).toHaveAttribute("data-state", "closed")
  await expect(target).toBeVisible()
  await page.screenshot({ path: `results/overlay-exit/${shot}.png` })
  await playOn(target)
  await expect(target).toBeHidden()
}

const corner = (page: Page) => page.mouse.click(4, 4)
const farCorner = (page: Page) => page.mouse.click(page.viewportSize()!.width - 4, page.viewportSize()!.height - 4)

/** A scheduled post on the agenda: its row has the "…" menu, whose "Move to…" opens a dialog. */
const agenda = async (page: Page, request: APIRequestContext) => {
  const handle = unique("exit")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Exit ${handle}`)
  await schedule(request, post.id, [channel.id], dayStart(1) + 9 * HOUR)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto("/agenda")
  const row = page.locator(`[data-testid=agenda-row][data-post="${post.id}"]`)
  await expect(row).toBeVisible()
  const trigger = row.getByRole("button", { name: /^Actions for/ })
  const menu = row.locator("[data-slot=popover-content]")

  return { row, trigger, menu }
}

const openMove = async (page: Page, trigger: Locator, menu: Locator) => {
  await trigger.click()
  await menu.getByRole("menuitem", { name: "Move to…" }).click()
  const dialog = page.getByRole("dialog", { name: "Move to" })
  await expect(dialog).toBeVisible()

  return dialog
}

const dialogCloses: ReadonlyArray<readonly [string, (page: Page, dialog: Locator) => Promise<void>]> = [
  ["the close button", (_, dialog) => dialog.getByRole("button", { name: "Close" }).click()],
  ["Escape", (page) => page.keyboard.press("Escape")],
  ["a click outside", (page) => corner(page)],
]

test("a dialog stays visible and closed while it exits, on every way to close it", async ({ page, request }) => {
  const { trigger, menu } = await agenda(page, request)

  for (const [how, close] of dialogCloses) {
    const dialog = await openMove(page, trigger, menu)
    await leaves(page, dialog, `dialog-${how.replaceAll(" ", "-")}`, () => close(page, dialog))
    await expect(page, how).toHaveURL(/\/agenda$/)
  }
})

const sheetCloses: ReadonlyArray<readonly [string, (page: Page, sheet: Locator) => Promise<void>]> = [
  ["the close button", (_, sheet) => sheet.getByRole("button", { name: "Close" }).click()],
  ["Escape", (page) => page.keyboard.press("Escape")],
  ["a click outside", (page) => corner(page)],
]

test("a sheet stays visible and closed while it exits, on every way to close it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto("/accounts")
  const trigger = page.getByRole("button", { name: "Add account" }).first()

  for (const [how, close] of sheetCloses) {
    // WebKit does not focus a button on click, so the keyboard opens it for focus to have somewhere to return.
    await trigger.focus()
    await page.keyboard.press("Enter")
    const sheet = page.getByRole("dialog", { name: "Add account" })
    await expect(sheet).toBeVisible()
    await leaves(page, sheet, `sheet-${how.replaceAll(" ", "-")}`, () => close(page, sheet))
    await expect(trigger, how).toBeFocused()
  }
})

const menuCloses: ReadonlyArray<readonly [string, (page: Page, trigger: Locator) => Promise<void>]> = [
  ["the trigger", (_, trigger) => trigger.click()],
  ["Escape", (page) => page.keyboard.press("Escape")],
  ["a click outside", (page) => farCorner(page)],
]

test("a popover menu stays visible and closed while it exits, on every way to close it", async ({ page, request }) => {
  const { trigger, menu } = await agenda(page, request)

  for (const [how, close] of menuCloses) {
    await trigger.click()
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute("data-state", "open")
    await leaves(page, menu, `menu-${how.replaceAll(" ", "-")}`, () => close(page, trigger))
    await expect(trigger, how).toHaveAttribute("aria-expanded", "false")

    if (how === "Escape") await expect(trigger).toBeFocused()
  }
})

const slashCloses: ReadonlyArray<readonly [string, (page: Page, text: Locator) => Promise<void>]> = [
  ["Escape", (page) => page.keyboard.press("Escape")],
  ["deleting the slash", (_, text) => text.fill("Done")],
]

test("the slash menu stays visible and closed while it exits, on every way to close it", async ({ page, request }) => {
  await connectFake(request, unique("exit-slash"))
  await page.goto("/compose")
  const text = page.getByLabel("Text", { exact: true })

  for (const [how, close] of slashCloses) {
    await text.fill("Hello")
    await text.pressSequentially(" /to")
    const menu = page.locator("#slash-menu")
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute("data-state", "open")
    await leaves(page, menu, `slash-${how.replaceAll(" ", "-")}`, () => close(page, text))
    await expect(text, how).toBeFocused()
  }
})

test("a menu reopened mid-exit stays open", async ({ page, request }) => {
  const { trigger, menu } = await agenda(page, request)
  await trigger.click()
  await expect(menu).toBeVisible()
  await pauseOnClose(menu)
  await page.keyboard.press("Escape")
  await expect(menu).toHaveAttribute("data-state", "closed")
  await trigger.click()
  await expect(menu).toHaveAttribute("data-state", "open")
  await settled(menu)
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute("data-state", "open")
})

test("a sheet reopened mid-exit stays open", async ({ page }) => {
  await page.goto("/accounts")
  const trigger = page.getByRole("button", { name: "Add account" }).first()
  await trigger.click()
  const sheet = page.getByRole("dialog", { name: "Add account" })
  await expect(sheet).toBeVisible()
  await pauseOnClose(sheet)
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveAttribute("data-state", "closed")
  // The page behind a modal is inert, so a click cannot reach the trigger; a script's click is what reopens it.
  await trigger.evaluate((el) => el instanceof HTMLElement && el.click())
  await expect(sheet).toHaveAttribute("data-state", "open")
  await settled(sheet)
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveAttribute("data-state", "open")
  await expect(sheet.getByRole("button", { name: "Close" })).toBeVisible()
})

test("the slash menu reopened mid-exit stays open", async ({ page, request }) => {
  await connectFake(request, unique("exit-reopen"))
  await page.goto("/compose")
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("Hello /to")
  const menu = page.locator("#slash-menu")
  await expect(menu).toBeVisible()
  await pauseOnClose(menu)
  await text.fill("Hello")
  await expect(menu).toHaveAttribute("data-state", "closed")
  await text.pressSequentially(" /to")
  await expect(menu).toHaveAttribute("data-state", "open")
  await settled(menu)
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute("data-state", "open")
})

test("under reduced motion a sheet and a menu still fade out, without the slide or the scale, and focus returns", async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto("/accounts")
  const trigger = page.getByRole("button", { name: "Add account" }).first()
  await trigger.focus()
  await page.keyboard.press("Enter")
  const sheet = page.getByRole("dialog", { name: "Add account" })
  await expect(sheet).toBeVisible()
  await pauseOnClose(sheet)
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveAttribute("data-state", "closed")
  await expect(sheet).toBeVisible()

  const style = await sheet.evaluate((el) => {
    const { transitionProperty, transitionDuration, translate } = getComputedStyle(el)

    return { transitionProperty, transitionDuration, translate }
  })

  expect(style).toEqual({ transitionProperty: "opacity", transitionDuration: "0.2s", translate: "none" })

  await playOn(sheet)
  await expect(sheet).toBeHidden()
  await expect(trigger).toBeFocused()

  const { trigger: more, menu } = await agenda(page, request)
  await more.click()
  await expect(menu).toBeVisible()
  await pauseOnClose(menu)
  await page.keyboard.press("Escape")
  await expect(menu).toHaveAttribute("data-state", "closed")
  expect(await menu.evaluate((el) => ({ duration: getComputedStyle(el).transitionDuration, scale: getComputedStyle(el).scale }))).toEqual({ duration: "0.15s, 0.15s, 0.15s", scale: "none" })
  await playOn(menu)
  await expect(menu).toBeHidden()
  await expect(more).toBeFocused()
})

test("the command palette opens and closes with no animation", async ({ page }) => {
  await page.goto("/agenda")
  const palette = page.locator("dialog[data-slot=command]")

  const motion = await palette.evaluateHandle((el) => {
    const seen: string[] = []
    const note = (event: Event) => event.target === el && seen.push(event.type)
    el.addEventListener("transitionrun", note)
    el.addEventListener("animationstart", note)

    return seen
  })

  await page.keyboard.press("Control+k")
  await expect(palette).toBeVisible()
  expect(await palette.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0)
  await page.keyboard.press("Escape")
  await expect(palette).toBeHidden({ timeout: 100 })
  expect(await motion.jsonValue()).toEqual([])
  await page.screenshot({ path: "results/overlay-exit/palette-closed.png" })
})
