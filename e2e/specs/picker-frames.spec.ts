/**
 * The phone's "Choose a time" panel, sampled on every frame in WebKit at 390x844, from the tap to settled and through its exit.
 *
 * Failure modes guarded against:
 * - the panel is placed from a measure taken while it is scaled down for its entrance, so it settles a few pixels off its place (and past the screen's right edge)
 * - the panel is drawn at one place for a frame and then another (position computed after first paint)
 * - the panel does not keep its place when a choice inside it makes it taller
 * - the page behind it scrolls or shifts while it opens or closes
 * - it appears at full opacity (no entrance) or vanishes in one frame (no exit)
 * - it grows from the centre instead of from the button (origin bottom)
 *
 * Safari on a phone reports a visual viewport shorter than the layout viewport (its toolbar), which moves the panel from CSS anchoring to placing by hand;
 * the second case makes WebKit report that, so the hand placement is sampled too. Samples are saved as JSON beside the screenshots in results/ux-pass/picker/.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { devices, type Page, webkit } from "@playwright/test"
import { addAccounts, connectFake, expect, ownerState, test, unique } from "../support.ts"

const out = fileURLToPath(new URL("../results/ux-pass/picker/", import.meta.url))
const label = process.env.PICKER_LABEL ?? "after"

interface Sample {
  readonly phase: string
  readonly state: string | undefined
  readonly opacity: number
  readonly scale: string
  readonly origin: string
  readonly width: number
  readonly left: number
  readonly bottom: number
  readonly scrollY: number
  readonly anchorY: number
}

declare global {
  interface Window {
    pickerSamples: Array<Sample>
    pickerPhase: string
  }
}

/** Samples the panel on every frame: its layout box (what placement decides) and the transform it is drawn with. */
const record = (page: Page) =>
  page.evaluate(() => {
    window.pickerSamples = []
    window.pickerPhase = "idle"
    const anchor = document.querySelector("[data-testid=send-time]")

    const tick = () => {
      const panel = document.querySelector("[data-slot=popover-content][aria-label='When to post']")

      if (panel instanceof HTMLElement && panel.matches(":popover-open")) {
        const style = getComputedStyle(panel)
        window.pickerSamples.push({ phase: window.pickerPhase, state: panel.dataset.state, opacity: Number(style.opacity), scale: style.scale, origin: style.transformOrigin, width: panel.offsetWidth, left: panel.offsetLeft, bottom: panel.offsetTop + panel.offsetHeight, scrollY: window.scrollY, anchorY: anchor?.getBoundingClientRect().y ?? 0 })
      }

      requestAnimationFrame(tick)
    }

    requestAnimationFrame(tick)
  })

const mark = (page: Page, phase: string) => page.evaluate((p) => void (window.pickerPhase = p), phase)

for (const keyboardUp of [false, true]) {
  const name = keyboardUp ? "placed by hand (the visual viewport is shorter than the layout one)" : "anchored"

  test(`the phone's Choose a time panel, ${name}, opens once in its final place, grows from the button, and leaves without moving the page`, async ({ baseURL, request }) => {
    const handle = unique("pick")
    await connectFake(request, handle)
    const browser = await webkit.launch()

    try {
      const context = await browser.newContext({ ...devices["iPhone 14"], baseURL, storageState: ownerState(), viewport: { width: 390, height: 844 } })

      if (keyboardUp) {
        await context.addInitScript(() => {
          const viewport = window.visualViewport

          if (viewport) Object.defineProperty(viewport, "height", { get: () => window.innerHeight - 40 })
        })
      }

      const page = await context.newPage()
      await page.goto("/compose")
      await page.getByLabel("Text", { exact: true }).fill(Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n"))
      await addAccounts(page, handle)
      // The first save moves the route to the new draft, which resets the scroll; sample after it.
      await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const choose = page.getByRole("button", { name: "Choose a time", exact: true })
      await expect(choose).toBeVisible()
      mkdirSync(out, { recursive: true })
      await record(page)
      await page.waitForTimeout(300)
      await mark(page, "enter")
      await choose.tap()
      const panel = page.getByRole("dialog", { name: "When to post" })
      await expect(panel).toHaveAttribute("data-state", "open")
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
      await page.waitForTimeout(300)
      await mark(page, "open")
      const tag = `${label}-${keyboardUp ? "hand" : "anchored"}`
      await page.screenshot({ path: `${out}${tag}-open.png` })
      // A choice inside the panel makes it taller; the panel keeps its place against the button.
      await page.getByRole("radio", { name: "Schedule…" }).tap()
      await expect(page.getByLabel("Publish at")).toBeVisible()
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${out}${tag}-scheduled.png` })
      await mark(page, "exit")
      await choose.tap()
      await expect(panel).toBeHidden()
      await page.waitForTimeout(100)
      const samples = (await page.evaluate(() => window.pickerSamples)).filter((s) => s.phase !== "idle")
      writeFileSync(`${out}${tag}-samples.json`, JSON.stringify(samples, null, 2))

      const entering = samples.filter((s) => s.phase === "enter")
      const view = page.viewportSize()!
      expect(entering[0]?.opacity, "the first frame is not yet opaque").toBeLessThan(1)
      expect(entering.at(-1)?.opacity).toBe(1)
      const opacities = entering.map((s) => s.opacity)
      expect(opacities, "opacity only ramps up").toEqual([...opacities].sort((a, b) => a - b))
      expect(entering[0]?.origin.split(" ")[1], "grows from the bottom edge, at the button").not.toBe("0px")
      expect(new Set(entering.map((s) => `${s.left}/${s.bottom}/${s.width}`)).size, "one layout box for the whole entrance").toBe(1)
      const settled = entering.at(-1)!
      expect(settled.left, "inside the screen (left)").toBeGreaterThanOrEqual(0)
      expect(settled.left + settled.width, "inside the screen (right)").toBeLessThanOrEqual(view.width)
      expect(settled.bottom, "above the send bar's button, not over it").toBeLessThanOrEqual(await choose.evaluate((el) => el.getBoundingClientRect().top))

      const leaving = samples.filter((s) => s.phase === "exit" && s.state === "closed")
      expect(leaving.length, "it is drawn while it leaves").toBeGreaterThan(0)
      expect(Math.min(...leaving.map((s) => s.opacity)), "it fades out").toBeLessThan(1)
      expect(new Set(samples.map((s) => s.scrollY)).size, "the page never scrolls").toBe(1)
      expect(new Set(samples.map((s) => s.anchorY)).size, "nothing behind it ever moves").toBe(1)
      // The bottom edge stays level with the button through the choice that grows the panel and through the exit.
      expect(new Set(samples.map((s) => s.bottom)).size, "the panel keeps its place when it grows and when it leaves").toBe(1)
    } finally {
      await browser.close()
    }
  })
}
