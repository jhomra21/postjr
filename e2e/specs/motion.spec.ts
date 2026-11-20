/**
 * Motion of the shell: the account menu, the sidebar column, the phone's menu sheet and the drafts rail.
 * Every run writes per-frame measurements and a video per scenario to results/motion/<MOTION_LABEL, default "after">/.
 *
 * Failure modes, listed before the checks were written:
 * - the account menu opens at one origin and side, then another (data-side set after the first style), so its edge jumps during the open
 * - the account menu is wider or narrower than its trigger, or its left edge differs from the trigger's, so the card behind peeks out
 * - the sidebar column snaps between 220px and 48px instead of easing, or the labels wrap/stack while it narrows
 * - the main content is thrown past its column (page scrolls sideways) mid-transition
 * - the phone sheet appears in place instead of sliding from the left edge
 * - the drafts rail snaps open or closed, or stays in the page after closing
 * - with prefers-reduced-motion the column still moves frame by frame
 * - a full-width row (the account menu's trigger) shrinks under the press dip meant for compact buttons, so it and its menu jump
 */
import { mkdirSync, writeFileSync } from "node:fs"
import type { Browser, Page } from "@playwright/test"
import { connectFake, expect, workspaceState, test, unique } from "../support.ts"

const label = process.env.MOTION_LABEL ?? "after"
const dir = `results/motion/${label}`

mkdirSync(dir, { recursive: true })

type Measure = "menu" | "column" | "sheet" | "rail"

type Frame = Record<"t" | "left" | "right" | "bottom" | "width" | "opacity" | "trigger" | "triggerLeft" | "column" | "linkMax" | "overflow", number>

const STEPS = 20

/**
 * Clicks `target`, pauses the animations it starts and reads `measure` at STEPS + 1 evenly spaced moments of them (then lets them run on),
 * so no frame has to be caught: a busy machine drops frames, never animation time. Under reduced motion nothing animates and the
 * read is the same at every moment.
 */
const sample = (page: Page, target: string, measure: Measure): Promise<Frame[]> =>
  page.evaluate(
    ([selector, kind, steps]) =>
      new Promise<Frame[]>((resolve) => {
        const rect = (query: string) => document.querySelector(query)?.getBoundingClientRect()

        const read = (): Partial<Frame> => {
          if (kind === "menu") {
            const panel = document.querySelector("[data-slot=popover-content][aria-label=Account]")
            const m = panel?.getBoundingClientRect()
            // The phone's sheet holds its own copy of the row; the docked sidebar's is hidden behind it.
            const s = rect('[data-slot=sheet-content] [aria-label="Account menu"]') ?? rect('[aria-label="Account menu"]')
            const opacity = panel?.matches(":popover-open") ? Number(getComputedStyle(panel).opacity) : 0

            return { left: m?.left ?? 0, right: m?.right ?? 0, bottom: m?.bottom ?? 0, width: m?.width ?? 0, opacity, trigger: s?.width ?? 0, triggerLeft: s?.left ?? 0 }
          }

          if (kind === "column") {
            const heights = [...document.querySelectorAll("aside[data-state] nav a")].map((n) => n.getBoundingClientRect().height)

            return { column: document.querySelector("aside[data-state]")?.parentElement?.getBoundingClientRect().width ?? 0, linkMax: Math.max(...heights), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }
          }

          if (kind === "sheet") {
            const d = rect("[data-slot=sheet-content]")

            return { left: d?.left ?? 0, right: d?.right ?? 0 }
          }

          return { width: document.querySelector("[data-testid=drafts-rail]")?.parentElement?.getBoundingClientRect().width ?? 0 }
        }

        const blank = { left: 0, right: 0, bottom: 0, width: 0, opacity: 0, trigger: 0, triggerLeft: 0, column: 0, linkMax: 0, overflow: 0 }

        const measure = async () => {
          const frames: Frame[] = []
          const animations = document.getAnimations().filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))

          for (const animation of animations) animation.pause()
          const length = Math.max(0, ...animations.map((a) => Number(a.effect?.getComputedTiming().endTime)))

          for (let step = 0; step <= steps; step++) {
            const t = (length * step) / steps

            for (const animation of animations) animation.currentTime = t
            frames.push({ t, ...blank, ...read() })
          }

          for (const animation of animations) animation.play()
          await Promise.allSettled(animations.map((animation) => animation.finished))
          resolve(frames)
        }

        document.querySelector<HTMLElement>(selector)?.click()
        // Timer justified: two frames let the click's update reach the DOM and start its transitions; they measure nothing.
        requestAnimationFrame(() => requestAnimationFrame(measure))
      }),
    [target, measure, STEPS] as const,
  )

const save = (name: string, frames: readonly Frame[]) => writeFileSync(`${dir}/${name}.json`, JSON.stringify(frames, null, 1))

const scenario = async (browser: Browser, baseURL: string | undefined, viewport: { width: number; height: number }, name: string, run: (page: Page) => Promise<void>, reducedMotion: "reduce" | "no-preference" = "no-preference") => {
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport, reducedMotion, recordVideo: { dir: `${dir}/raw`, size: viewport } })
  const page = await context.newPage()
  await run(page)
  const video = page.video()
  await context.close()
  await video?.saveAs(`${dir}/${name}.webm`)
}

const TOGGLE = '[aria-label="Toggle sidebar"]'

test("pressing the account row keeps its size, while a compact button still dips", async ({ page, request }) => {
  await connectFake(request, unique("motion"))
  await page.goto("/calendar")
  const row = page.getByRole("button", { name: "Account menu" })
  await expect(row).toContainText("@")

  // A touch holds :active for the whole press, but a mouse press on a menu trigger loses it as the menu opens, so the state is forced.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("DOM.enable")
  await cdp.send("CSS.enable")
  const { root } = await cdp.send("DOM.getDocument")

  const pressed = async (selector: string) => {
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector })
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["active"] })
    const scale = await page.locator(selector).evaluate((el) => getComputedStyle(el).scale)
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] })

    return scale
  }

  expect(await pressed('[aria-label="Account menu"]'), "the account row under a press").toMatch(/^(none|1)$/)
  expect(await pressed(TOGGLE), "a compact button under a press").toBe("0.97")
})

test("the account menu opens in its final place, beside its trigger, with only a short fade and scale", async ({ browser, baseURL, request }) => {
  await connectFake(request, unique("motion"))
  await scenario(browser, baseURL, { width: 1440, height: 900 }, "account-menu-1440", async (page) => {
    await page.goto("/calendar")
    await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")
    const frames = (await sample(page, '[aria-label="Account menu"]', "menu")).filter((f) => f.width > 0)
    save("account-menu-1440", frames)
    expect(frames.length).toBeGreaterThan(5)
    const last = frames.at(-1)!
    // Beside the sidebar, never over it.
    expect(last.left).toBeGreaterThanOrEqual(last.triggerLeft + last.trigger)

    for (const f of frames) {
      // The menu is a card of its own: it travels 10px toward the trigger and grows from 92%, nothing more.
      expect(Math.abs(f.left - last.left), `left at ${f.t}`).toBeLessThanOrEqual(11)
      expect(Math.abs(f.bottom - last.bottom), `bottom at ${f.t}`).toBeLessThanOrEqual(5)
      expect(f.width / last.width).toBeGreaterThan(0.9)
    }

    expect(frames.filter((f) => f.opacity > 0.05 && f.opacity < 0.95).length, "frames mid-fade").toBeGreaterThanOrEqual(3)

    await page.screenshot({ path: `${dir}/account-menu-1440.png` })
  })
})

test("the sidebar column eases between 220px and 48px with its labels clipped, not wrapped, and the calendar never overflows", async ({ browser, baseURL, request }) => {
  await connectFake(request, unique("motion"))
  await scenario(browser, baseURL, { width: 1440, height: 900 }, "sidebar-1440", async (page) => {
    await page.goto("/calendar")
    await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")
    const collapse = await sample(page, TOGGLE, "column")
    const expand = await sample(page, TOGGLE, "column")
    save("sidebar-1440-collapse", collapse)
    save("sidebar-1440-expand", expand)

    for (const [frames, from, to] of [[collapse, 220, 48], [expand, 48, 220]] as const) {
      const widths = frames.map((f) => f.column)
      const between = widths.filter((w) => w > Math.min(from, to) + 4 && w < Math.max(from, to) - 4)
      expect(between.length, "frames spent between the two widths").toBeGreaterThanOrEqual(4)
      expect(Math.abs(widths.at(-1)! - to)).toBeLessThan(1)
      expect(Math.max(...frames.map((f) => f.linkMax)), "a nav label wrapped").toBeLessThanOrEqual(36)
      expect(Math.max(...frames.map((f) => f.overflow)), "page scrolled sideways").toBeLessThanOrEqual(0)
    }

    await page.screenshot({ path: `${dir}/sidebar-1440-expanded.png` })
  })
})

test("the phone's menu sheet slides in from the left edge and out again", async ({ browser, baseURL, request }) => {
  await connectFake(request, unique("motion"))
  await scenario(browser, baseURL, { width: 390, height: 800 }, "sheet-390", async (page) => {
    await page.goto("/calendar")
    await expect(page.getByRole("button", { name: "Menu", exact: true })).toBeVisible()
    const open = await sample(page, "[aria-label=Menu]", "sheet")
    save("sheet-390-open", open)
    expect(open[0]!.right).toBeLessThanOrEqual(1)
    expect(open.at(-1)!.left).toBeGreaterThan(-1)
    expect(open.filter((f) => f.left < -10 && f.left > -250).length, "frames mid-slide").toBeGreaterThanOrEqual(3)
    await page.screenshot({ path: `${dir}/sheet-390-open.png` })
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden()
  })
})

test("in the phone's sheet the account menu fits the sheet, as wide as its row, and fades in and out", async ({ browser, baseURL, request }) => {
  await connectFake(request, unique("motion"))
  await scenario(browser, baseURL, { width: 390, height: 800 }, "account-menu-390", async (page) => {
    await page.goto("/calendar")
    await page.getByRole("button", { name: "Menu", exact: true }).click()
    const sheet = page.getByRole("dialog", { name: "Menu" })
    await expect(sheet.getByRole("button", { name: "Account menu" })).toContainText("@")
    await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime))).map((a) => a.finished)))
    const edge = (await page.locator("[data-slot=sheet-content]").boundingBox())!
    const row = '[data-slot=sheet-content] [aria-label="Account menu"]'
    const raw = await sample(page, row, "menu")
    const opening = raw.filter((f) => f.width > 0)
    save("account-menu-390-open", opening)
    const open = opening.at(-1)!
    expect(open.right, "the menu's right edge inside the sheet").toBeLessThanOrEqual(edge.x + edge.width)
    expect(Math.abs(open.width - open.trigger), "the menu as wide as its row").toBeLessThanOrEqual(1)
    expect(Math.abs(open.left - open.triggerLeft)).toBeLessThanOrEqual(1)
    expect(opening.filter((f) => f.opacity > 0.05 && f.opacity < 0.95).length, "frames mid-fade in").toBeGreaterThanOrEqual(3)
    await page.screenshot({ path: `${dir}/account-menu-390.png` })
    const closing = await sample(page, row, "menu")
    save("account-menu-390-close", closing)
    // One animation run both ways: each moment of the close matches the open's mirror moment in place, size and fade. The two runs start a
    // frame or so apart from their samples, worth about 1px of the 10px travel; two different animations differ by several.
    expect(raw.length, "open and close sampled at the same moments").toBe(closing.length)

    for (const [i, out] of closing.entries()) {
      const into = raw[closing.length - 1 - i]!
      expect(Math.abs(out.opacity - into.opacity), `opacity at close step ${i}`).toBeLessThan(0.06)
      expect(Math.abs(out.bottom - into.bottom), `bottom at close step ${i}`).toBeLessThan(2.5)
      expect(Math.abs(out.width - into.width), `width at close step ${i}`).toBeLessThan(2.5)
    }

    expect(closing.filter((f) => f.opacity > 0.05 && f.opacity < 0.95).length, "frames mid-fade out").toBeGreaterThanOrEqual(3)
    // Still mostly there halfway through its exit, so the leaving is seen and not a blink.
    expect(closing[Math.floor(closing.length / 2)]!.opacity, "opacity halfway out").toBeGreaterThan(0.5)
    await expect(page.locator("[data-slot=popover-content][aria-label=Account]")).toBeHidden()
  })
})

test("the drafts rail eases its width open and shut and leaves the page once closed", async ({ browser, baseURL, request }) => {
  await connectFake(request, unique("motion"))
  await scenario(browser, baseURL, { width: 1440, height: 900 }, "drafts-1440", async (page) => {
    await page.addInitScript(() => localStorage.setItem("j-post.drafts-rail", "0"))
    await page.goto("/compose")
    await expect(page.getByRole("button", { name: "Show drafts" })).toBeVisible()
    const open = await sample(page, '[aria-label="Show drafts"]', "rail")
    await expect(page.getByRole("button", { name: "Hide drafts" })).toBeVisible()
    const shut = await sample(page, '[aria-label="Hide drafts"]', "rail")
    save("drafts-1440-open", open)
    save("drafts-1440-close", shut)
    expect(open.filter((f) => f.width > 10 && f.width < 262).length, "open frames mid-width").toBeGreaterThanOrEqual(3)
    expect(shut.filter((f) => f.width > 10 && f.width < 262).length, "close frames mid-width").toBeGreaterThanOrEqual(3)
    await expect(page.getByTestId("drafts-rail")).toHaveCount(0)
  })
})

test("with reduced motion the sidebar column changes in at most one frame", async ({ browser, baseURL, request }) => {
  await connectFake(request, unique("motion"))
  await scenario(
    browser,
    baseURL,
    { width: 1440, height: 900 },
    "reduced-1440",
    async (page) => {
      await page.goto("/calendar")
      await expect(page.getByRole("button", { name: "Account menu" })).toContainText("@")
      const frames = await sample(page, TOGGLE, "column")
      save("reduced-sidebar", frames)
      expect(frames.filter((f) => f.column > 52 && f.column < 216).length).toBeLessThanOrEqual(1)
      expect(frames.at(-1)!.column).toBeLessThan(52)
    },
    "reduce",
  )
})
