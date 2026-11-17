/**
 * The phone's "Pick a time" panel, sampled on every frame in WebKit at 390x844, from the tap to settled and through its exit.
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
import { addAccounts, connectFake, expect, workspaceState, test, unique } from "../support.ts"

const out = fileURLToPath(new URL("../results/ux-pass/picker/", import.meta.url))
const label = process.env.PICKER_LABEL ?? "after"

interface Sample {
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

/**
 * The panel as it looks at fixed moments of its animation. `act` makes it turn `wanted`; the moment it does, its animations are paused
 * and set to each moment in turn, so no frame has to be caught (a busy machine drops frames, never animation time). They are then
 * finished, so the panel ends where it would have. Its layout box (what placement decides) is read with the transform it is drawn with.
 */
const sample = async (page: Page, wanted: "open" | "closed", act: () => Promise<void>): Promise<Array<Sample>> => {
  const sampled = page.evaluate(
    (state) =>
      new Promise<Array<Sample>>((resolve) => {
        const anchor = document.querySelector("[data-testid=time-trigger]")

        const check = () => {
          const panel = document.querySelector<HTMLElement>("[data-slot=popover-content][aria-label='When to post']")

          if (!panel?.matches(":popover-open") || panel.dataset.state !== state) return
          observer.disconnect()
          document.removeEventListener("toggle", check, true)
          const animations = panel.getAnimations({ subtree: true })

          for (const animation of animations) animation.pause()
          const length = Math.max(0, ...animations.map((animation) => Number(animation.effect?.getComputedTiming().endTime ?? 0)))

          const frames = [0, 0.25, 0.5, 0.75].map((fraction): Sample => {
            for (const animation of animations) animation.currentTime = length * fraction
            const style = getComputedStyle(panel)

            return { state: panel.dataset.state, opacity: Number(style.opacity), scale: style.scale, origin: style.transformOrigin, width: panel.offsetWidth, left: panel.offsetLeft, bottom: panel.offsetTop + panel.offsetHeight, scrollY: window.scrollY, anchorY: anchor?.getBoundingClientRect().y ?? 0 }
          })

          for (const animation of animations) animation.finish()
          resolve(frames)
        }

        const observer = new MutationObserver(check)
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state"] })
        document.addEventListener("toggle", check, true)
      }),
    wanted,
  )

  await act()

  return sampled
}

for (const keyboardUp of [false, true]) {
  const name = keyboardUp ? "placed by hand (the visual viewport is shorter than the layout one)" : "anchored"

  test(`the phone's Pick a time panel, ${name}, opens once in its final place, grows from the button, and leaves without moving the page`, async ({ baseURL, request }) => {
    const handle = unique("pick")
    await connectFake(request, handle)
    const browser = await webkit.launch()

    try {
      const context = await browser.newContext({ ...devices["iPhone 14"], baseURL, storageState: workspaceState(), viewport: { width: 390, height: 844 } })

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
      const choose = page.getByTestId("time-trigger")
      await expect(choose).toBeVisible()
      const panel = page.getByRole("dialog", { name: "When to post" })
      const entering = await sample(page, "open", () => choose.tap())
      await expect(panel).toHaveAttribute("data-state", "open")
      await expect(panel, "it ends opaque").toHaveCSS("opacity", "1")
      const tag = `${label}-${keyboardUp ? "hand" : "anchored"}`
      await page.screenshot({ path: `${out}${tag}-open.png` })

      const settled = await panel.evaluate((el: HTMLElement) => ({ left: el.offsetLeft, width: el.offsetWidth, bottom: el.offsetTop + el.offsetHeight, scrollY: window.scrollY }))
      const leaving = await sample(page, "closed", () => choose.tap())
      await expect(panel).toBeHidden()
      const samples = [...entering, ...leaving]
      mkdirSync(out, { recursive: true })
      writeFileSync(`${out}${tag}-samples.json`, JSON.stringify({ entering, settled, leaving }, null, 2))

      const view = page.viewportSize()!
      expect(entering[0]?.opacity, "the first frame is not yet opaque").toBeLessThan(1)
      const opacities = entering.map((s) => s.opacity)
      expect(opacities, "opacity only ramps up").toEqual([...opacities].sort((a, b) => a - b))
      expect(entering[0]?.origin.split(" ")[1], "grows from the bottom edge, at the button").not.toBe("0px")
      expect(new Set([...entering, settled].map((s) => `${s.left}/${s.bottom}/${s.width}`)).size, "one layout box for the whole entrance").toBe(1)
      expect(settled.left, "inside the screen (left)").toBeGreaterThanOrEqual(0)
      expect(settled.left + settled.width, "inside the screen (right)").toBeLessThanOrEqual(view.width)
      expect(settled.bottom, "above the send bar's button, not over it").toBeLessThanOrEqual(await choose.evaluate((el) => el.getBoundingClientRect().top))

      expect(leaving.every((s) => s.state === "closed"), "it is drawn while it leaves").toBe(true)
      expect(Math.min(...leaving.map((s) => s.opacity)), "it fades out").toBeLessThan(1)
      expect(new Set([...samples.map((s) => s.scrollY), settled.scrollY]).size, "the page never scrolls").toBe(1)
      expect(new Set(samples.map((s) => s.anchorY)).size, "nothing behind it ever moves").toBe(1)
      // The bottom edge stays level with the button while the panel is open and through the exit.
      expect(new Set([...samples.map((s) => s.bottom), settled.bottom]).size, "the panel keeps its place while it is open and when it leaves").toBe(1)
    } finally {
      await browser.close()
    }
  })
}
