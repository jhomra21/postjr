/**
 * The sticky page header morphs from its full look to its compact one as the page scrolls.
 *
 * Failure modes, listed before the checks were written:
 * - the header never sticks, or sticks without a title (the title scrolls off while its controls stay)
 * - the compact look arrives as a toggle (a fade or slide that plays on its own) instead of following the scroll position
 * - the morph moves the content under the header: the first row's document position changes, or the browser reports a layout shift
 * - History's tabs and search, or Settings' section tabs, become a second bar stacked under the title with its own divider
 * - rows show through the compact header (no ground), or the hairline is missing once it is compact
 * - a phone shows two titles (the bar's "PostJr" and the page title), or the title stops short of the bar, or the page's controls leave the screen
 * - reduced motion plays an in-between state instead of the two end states
 * - the calendar, which scrolls inside its own frame, gets the sticky morph
 */
import { mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { connectFake, createPost, designShot, expect, later, pause, schedule, test, unique, workspaceState } from "../support.ts"
import type { APIRequestContext, Locator, Page } from "../support.ts"

const VIDEOS = fileURLToPath(new URL("../results/design/sticky-header/", import.meta.url))
const COLLAPSE = 28

const seed = async (request: APIRequestContext, accounts = 3, posts = 18) => {
  const channels = await Promise.all(Array.from({ length: accounts }, (_, i) => connectFake(request, unique("sticky-" + i))))

  for (let i = 0; i < posts; i++) {
    const post = await createPost(request, "Sticky header row " + i + " " + "words ".repeat(8))
    await schedule(request, post.id, [channels[i % channels.length]!.id], later(60 + i * 90))
  }

  // History lists what is done, so some copies are cancelled.
  for (let i = 0; i < 14; i++) {
    const post = await createPost(request, "Cancelled sticky row " + i + " " + "words ".repeat(8))
    await schedule(request, post.id, [channels[i % channels.length]!.id], later(30 + i))
    expect((await request.post("/v1/posts/" + post.id + "/cancel")).ok()).toBe(true)
  }

  await createPost(request, "A draft for the Drafts control")
}

const frames = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

const scrollTo = async (page: Page, y: number) => {
  await page.evaluate((top) => window.scrollTo(0, top), y)
  await frames(page)
}

declare global {
  interface Window { __stickyShifts: Array<number> }

  interface LayoutShift extends PerformanceEntry { value: number }
}

const watchShifts = (page: Page) =>
  page.addInitScript(() => {
    window.__stickyShifts = []
    new PerformanceObserver((list) => {
      // SAFETY: this observer is registered only for the layout-shift entry type.
      for (const entry of list.getEntries() as Array<LayoutShift>) window.__stickyShifts.push(entry.value)
    }).observe({ type: "layout-shift", buffered: true })
  })

const shifts = (page: Page) => page.evaluate(() => window.__stickyShifts.filter((v) => v > 0))

const docTop = (el: Locator) => el.evaluate((node) => node.getBoundingClientRect().top + window.scrollY)

const pseudo = (el: Locator, which: "::before" | "::after") => el.evaluate((node, p) => Number(getComputedStyle(node, p).opacity), which)

const style = (el: Locator, prop: "opacity" | "scale") => el.evaluate((node, p) => getComputedStyle(node)[p], prop)

const head = (page: Page) => page.locator("[data-head]")
const title = (page: Page) => page.locator("[data-head] h1")
const wave = (page: Page) => page.locator("[data-head-wave]")

const scale = async (page: Page) => {
  const value = await style(title(page), "scale")

  return value === "none" ? 1 : Number.parseFloat(value)
}

const range = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)

type Target = { path: string; row: (page: Page) => Locator; control: (page: Page) => Locator }

const TARGETS: Array<[string, Target]> = [
  ["History", { path: "/history", row: (p) => p.getByTestId("publication").first(), control: (p) => p.getByRole("searchbox", { name: "Search history" }) }],
  ["Agenda", { path: "/agenda", row: (p) => p.getByTestId("agenda-row").first(), control: (p) => p.getByRole("button", { name: "Select" }).first() }],
  ["Accounts", { path: "/accounts", row: (p) => p.getByTestId("channel").first(), control: (p) => p.getByRole("button", { name: "Add account" }) }],
  ["Settings", { path: "/settings", row: (p) => p.getByRole("heading", { name: "Profile" }), control: (p) => p.getByRole("link", { name: "Security" }) }],
]

for (const [name, target] of TARGETS) {
  test(name + " at 1440: the header follows the scroll, and nothing under it moves", async ({ page, request }) => {
    await seed(request, name === "Accounts" ? 9 : 3)
    await page.setViewportSize({ width: 1440, height: 420 })
    await watchShifts(page)
    await page.goto(target.path)
    const row = target.row(page)
    await expect(row).toBeVisible()
    await expect(head(page)).toHaveCount(1)
    const room = await range(page)
    expect(room, "the page must scroll past the collapse").toBeGreaterThan(COLLAPSE * 3)

    const top = await docTop(row)
    const full = await scale(page)
    expect(await style(wave(page), "opacity")).not.toBe("0")
    expect(await pseudo(head(page), "::before")).toBe(0)

    for (let step = 1; step <= 8; step++) {
      await scrollTo(page, Math.round((COLLAPSE * 3 * step) / 8))
      expect(await docTop(row), "step " + step + ": the first row moved").toBe(top)
      const box = (await title(page).boundingBox())!
      expect(box.y, "step " + step + ": the title left the top of the screen").toBeGreaterThanOrEqual(0)
      expect(box.y + box.height).toBeLessThanOrEqual(80)
    }

    await scrollTo(page, COLLAPSE / 2)
    const opacity = Number(await style(wave(page), "opacity"))
    const middle = await scale(page)
    expect(opacity).toBeGreaterThan(0)
    expect(opacity).toBeLessThan(0.45)
    expect(middle).toBeLessThan(full)
    expect(middle).toBeGreaterThan(0.8)
    expect(await pseudo(head(page), "::before")).toBeGreaterThan(0)
    expect(await pseudo(head(page), "::before")).toBeLessThan(1)
    await designShot(page, "sticky-header", name.toLowerCase() + "-1440-mid.png")

    await scrollTo(page, COLLAPSE * 3)
    expect(Number(await style(wave(page), "opacity"))).toBe(0)
    expect(await scale(page)).toBeCloseTo(0.8, 2)
    expect(await pseudo(head(page), "::before")).toBe(1)
    expect(await pseudo(head(page), "::after")).toBe(1)
    await expect(target.control(page)).toBeVisible()
    await target.control(page).click({ trial: true })
    await designShot(page, "sticky-header", name.toLowerCase() + "-1440-compact.png")

    await scrollTo(page, 0)
    expect(await scale(page)).toBe(full)
    expect(await docTop(row)).toBe(top)
    await designShot(page, "sticky-header", name.toLowerCase() + "-1440-top.png")
    expect(await shifts(page), "the browser reported a layout shift").toEqual([])
  })
}

for (const [name, path] of [["History", "/history"], ["Agenda", "/agenda"]] as const) {
  test(name + " at 390: the title morphs up into the bar", async ({ page, request }) => {
    await seed(request)
    await page.setViewportSize({ width: 390, height: 700 })
    await watchShifts(page)
    await page.goto(path)
    const row = (name === "History" ? page.getByTestId("publication") : page.getByTestId("agenda-row")).first()
    await expect(row).toBeVisible()
    const bar = page.locator("[data-app-bar]")
    const word = page.locator("[data-bar-name]")
    const top = await docTop(row)
    const full = await scale(page)
    expect(Number(await style(word, "opacity"))).toBe(1)
    await designShot(page, "sticky-header", name.toLowerCase() + "-390-top.png")

    for (let step = 1; step <= 8; step++) {
      await scrollTo(page, step * 16)
      expect(await docTop(row), "step " + step + ": the first row moved").toBe(top)
      expect((await bar.boundingBox())!.y, "the bar left the top").toBe(0)
    }

    await scrollTo(page, 24)
    const partial = await scale(page)
    const fading = Number(await style(word, "opacity"))
    expect(partial).toBeLessThan(full)
    expect(partial).toBeGreaterThan(2 / 3 - 0.001)
    expect(fading).toBeGreaterThan(0)
    expect(fading).toBeLessThan(1)
    await designShot(page, "sticky-header", name.toLowerCase() + "-390-mid.png")

    await scrollTo(page, 400)
    expect(await scale(page)).toBeCloseTo(2 / 3, 2)
    expect(Number(await style(word, "opacity"))).toBe(0)
    const [barBox, titleBox] = [(await bar.boundingBox())!, (await title(page).boundingBox())!]
    expect(titleBox.y).toBeGreaterThanOrEqual(barBox.y)
    expect(titleBox.y + titleBox.height).toBeLessThanOrEqual(barBox.y + barBox.height)
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1)
    await expect(page.getByRole("link", { name: "New post" })).toBeVisible()

    if (name === "Agenda") {
      const drafts = page.getByRole("button", { name: /^Drafts/ })
      await expect(drafts).toBeVisible()
      await drafts.click({ trial: true })
      expect((await drafts.boundingBox())!.y).toBeGreaterThanOrEqual(barBox.y + barBox.height - 1)
    }

    await designShot(page, "sticky-header", name.toLowerCase() + "-390-compact.png")
    expect(await shifts(page), "the browser reported a layout shift").toEqual([])
  })
}

/** Pages whose head is checked on a phone: [name, path, viewport height]. A short page gets a short screen so it still scrolls. */
const PHONE_PAGES: Array<[string, string, number]> = [
  ["Accounts", "/accounts", 600],
  ["Analytics", "/analytics", 420],
  ["Settings account", "/settings", 380],
  ["Settings security", "/settings?section=security", 380],
  ["Settings publishing", "/settings?section=publishing", 380],
  ["Settings developer", "/settings?section=developer", 380],
  ["Settings help", "/settings?section=help", 380],
  ["Not found", "/nowhere-here", 300],
]

const slug = (name: string) => name.toLowerCase().replaceAll(" ", "-")

/** Scroll down and back on a phone and check the title lands in the bar, once, clear of the buttons, with nothing under it moving. */
const checkPhoneHead = async (page: Page, name: string, path: string, height: number) => {
  await page.setViewportSize({ width: 390, height })
  await watchShifts(page)
  await page.goto(path)
  await expect(head(page)).toHaveCount(1)
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1)
  const bar = page.locator("[data-app-bar]")
  const word = page.locator("[data-bar-name]")
  const content = page.locator("main > :not([data-head]) , main [data-head] ~ *").first()
  const top = await docTop(content)
  const full = await scale(page)
  const room = await range(page)
  expect(Number(await style(word, "opacity"))).toBe(1)
  await designShot(page, "sticky-header", slug(name) + "-390-top.png")

  // A page too short to scroll keeps its full head; the morph is checked on every page that does.
  if (room < 40) {
    expect(await shifts(page)).toEqual([])

    return
  }

  for (let step = 1; step <= 8; step++) {
    await scrollTo(page, Math.min(room, step * 12))
    expect(await docTop(content), name + " step " + step + ": the content moved").toBe(top)
    expect((await bar.boundingBox())!.y).toBe(0)
  }

  await scrollTo(page, Math.min(room, 20))
  expect(await scale(page)).toBeLessThan(full)
  expect(Number(await style(word, "opacity"))).toBeLessThan(1)
  await designShot(page, "sticky-header", slug(name) + "-390-mid.png")

  await scrollTo(page, room)
  const [barBox, titleBox, actions] = [(await bar.boundingBox())!, (await title(page).boundingBox())!, (await page.locator("[data-bar-actions]").boundingBox())!]
  expect(Number(await style(word, "opacity"))).toBe(0)
  expect(titleBox.y).toBeGreaterThanOrEqual(barBox.y)
  expect(titleBox.y + titleBox.height).toBeLessThanOrEqual(barBox.y + barBox.height)
  expect(titleBox.x + titleBox.width, name + ": the title runs under New post").toBeLessThanOrEqual(actions.x)
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1)
  await designShot(page, "sticky-header", slug(name) + "-390-compact.png")

  await scrollTo(page, 0)
  expect(await scale(page)).toBe(full)
  expect(await docTop(content)).toBe(top)
  expect(await shifts(page), "the browser reported a layout shift").toEqual([])
}

for (const [name, path, height] of PHONE_PAGES) {
  test(name + " at 390: the title lands in the bar", async ({ page, request }) => {
    await seed(request, 6, 18)
    await checkPhoneHead(page, name, path, height)
  })
}

test("a long title at 390 ends in an ellipsis before New post and keeps its full name", async ({ page, request }) => {
  await seed(request)
  await page.setViewportSize({ width: 390, height: 380 })
  await page.goto("/settings?section=help")
  await expect(title(page)).toBeVisible()
  const long = "Start your 14-day free trial of every network at once"
  await title(page).evaluate((h1, text) => { h1.textContent = text }, long)
  await scrollTo(page, await range(page))
  const [box, actions] = [(await title(page).boundingBox())!, (await page.locator("[data-bar-actions]").boundingBox())!]
  expect(box.x + box.width).toBeLessThanOrEqual(actions.x)
  expect(await title(page).evaluate((h1) => h1.scrollWidth > h1.clientWidth && getComputedStyle(h1).textOverflow === "ellipsis")).toBe(true)
  await expect(page.getByRole("heading", { level: 1, name: long })).toHaveCount(1)
  await designShot(page, "sticky-header", "long-title-390-compact.png")
})

test("the phone composer keeps the bar and one title while it scrolls", async ({ page, request }) => {
  await seed(request)
  await page.setViewportSize({ width: 390, height: 500 })
  await watchShifts(page)
  const post = await createPost(request, "Composer row " + "words ".repeat(40))

  for (const [name, path] of [["composer", "/compose"], ["post", "/posts/" + post.id]] as const) {
    await page.goto(path)
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1)
    await expect(head(page)).toHaveCount(0)
    await designShot(page, "sticky-header", name + "-390-top.png")
    // The composer fills in as it loads; only what scrolling does counts here.
    await frames(page)
    await page.evaluate(() => { window.__stickyShifts.length = 0 })
    await scrollTo(page, Math.min(await range(page), 300))
    const bar = (await page.locator("[data-app-bar]").boundingBox())!
    expect(bar.y).toBe(0)
    expect(Number(await style(page.locator("[data-bar-name]"), "opacity")), name + ": the bar lost its name").toBe(1)
    await designShot(page, "sticky-header", name + "-390-scrolled.png")
    await scrollTo(page, 0)
  }

  expect(await shifts(page), "the browser reported a layout shift").toEqual([])
})

test.describe("without scroll-driven animations", () => {
  // The stylesheet's @supports query is what decides; rewriting it makes Chromium take the fallback path.
  const withoutTimelines = (page: Page) =>
    page.route("**/*.css*", async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replace(/animation-timeline:\s*scroll\(\)/g, "animation-timeline: unsupported-in-this-test()")

      await route.fulfill({ response, body })
    })

  test("desktop: full at the top, compact once scrolled, nothing moves", async ({ page, request }) => {
    await seed(request)
    await withoutTimelines(page)
    await page.setViewportSize({ width: 1440, height: 420 })
    await watchShifts(page)
    await page.goto("/history")
    const row = page.getByTestId("publication").first()
    await expect(row).toBeVisible()
    expect(await page.evaluate(() => CSS.supports("animation-timeline: scroll()"))).toBe(true)
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("[data-head]")!, "::before").animationName), "the fallback is not in force").toBe("none")
    const top = await docTop(row)
    const full = await scale(page)
    expect(await pseudo(head(page), "::before")).toBe(0)

    await scrollTo(page, COLLAPSE * 3)
    await expect.poll(() => scale(page)).toBeCloseTo(0.8, 2)
    await expect.poll(() => pseudo(head(page), "::before")).toBe(1)
    expect(Number(await style(wave(page), "opacity"))).toBe(0)
    expect(await docTop(row)).toBe(top)
    await designShot(page, "sticky-header", "fallback-history-1440-compact.png")

    await scrollTo(page, 0)
    await expect.poll(() => scale(page)).toBe(full)
    await expect.poll(() => pseudo(head(page), "::before")).toBe(0)
    expect(await shifts(page)).toEqual([])
  })

  test("phone: full at the top, in the bar once scrolled, nothing moves", async ({ page, request }) => {
    await seed(request)
    await withoutTimelines(page)
    await page.setViewportSize({ width: 390, height: 700 })
    await watchShifts(page)
    await page.goto("/agenda")
    const row = page.getByTestId("agenda-row").first()
    await expect(row).toBeVisible()
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("[data-head]")!, "::before").animationName), "the fallback is not in force").toBe("none")
    const top = await docTop(row)
    const full = await scale(page)
    const word = page.locator("[data-bar-name]")
    expect(Number(await style(word, "opacity"))).toBe(1)

    await scrollTo(page, 400)
    await expect.poll(() => scale(page)).toBeCloseTo(2 / 3, 2)
    await expect.poll(async () => Number(await style(word, "opacity"))).toBe(0)
    expect(await docTop(row)).toBe(top)
    const [barBox, titleBox] = [(await page.locator("[data-app-bar]").boundingBox())!, (await title(page).boundingBox())!]
    expect(titleBox.y).toBeGreaterThanOrEqual(barBox.y)
    expect(titleBox.y + titleBox.height).toBeLessThanOrEqual(barBox.y + barBox.height)
    await designShot(page, "sticky-header", "fallback-agenda-390-compact.png")

    await scrollTo(page, 0)
    await expect.poll(() => scale(page)).toBe(full)
    await expect.poll(async () => Number(await style(word, "opacity"))).toBe(1)
    expect(await shifts(page)).toEqual([])
  })
})

test("reduced motion: the header is full at the top and compact once scrolled, with nothing in between", async ({ page, request }) => {
  await seed(request)
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize({ width: 1440, height: 560 })
  await page.goto("/history")
  await expect(page.getByTestId("publication").first()).toBeVisible()
  const full = await scale(page)
  expect(Number(await style(wave(page), "opacity"))).toBeGreaterThan(0)
  expect(await pseudo(head(page), "::before")).toBe(0)

  for (const y of [2, COLLAPSE / 2, COLLAPSE * 3]) {
    await scrollTo(page, y)
    expect(await scale(page), "scale at " + y).toBeCloseTo(0.8, 2)
    expect(Number(await style(wave(page), "opacity")), "wave at " + y).toBe(0)
    expect(await pseudo(head(page), "::before"), "ground at " + y).toBe(1)
  }

  await scrollTo(page, 0)
  expect(await scale(page)).toBe(full)
  expect(await pseudo(head(page), "::before")).toBe(0)
})

test("the calendar keeps its header as it was", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 })
  await page.goto("/calendar")
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await expect(head(page)).toHaveCount(0)
})

for (const [width, height] of [[1440, 560], [390, 700]] as const) {
  test("a slow scroll down and back up at " + width + ", recorded", async ({ browser, baseURL, request }) => {
    await seed(request)
    await mkdir(VIDEOS, { recursive: true })
    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width, height }, recordVideo: { dir: VIDEOS, size: { width, height } } })
    const page = await context.newPage()
    await page.goto(width > 800 ? "/agenda" : "/history")
    await expect(page.locator("[data-head] h1")).toBeVisible()
    const room = Math.min(260, await range(page))

    for (const direction of [1, -1]) {
      for (let y = 0; y <= room; y += 4) {
        await page.evaluate((top) => window.scrollTo(0, top), direction > 0 ? y : room - y)
        await pause(16)
      }
    }

    const video = page.video()!
    await context.close()
    console.log("VIDEO " + width + " " + (await video.path()))
  })
}
