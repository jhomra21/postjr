/**
 * The sidebar account menu's entrance and exit, in WebKit: in the phone's sheet (above the trigger) and on desktop (beside the sidebar).
 *
 * Failure modes guarded against:
 * - it appears at full opacity and size in its first frame (an abrupt entrance)
 * - it disappears in one frame (no exit), or stays clickable while it fades
 * - in the phone's sheet, Escape or a tap outside closes the whole sheet and the menu with it instead of the menu leaving through its exit
 * - it grows from the centre instead of from the trigger's side
 * - the trigger does not follow the open state while the menu leaves
 * - movement under prefers-reduced-motion
 *
 * ACCOUNT_MENU_LABEL=before keeps frames of a run on unfixed code beside the fixed ones. The per-frame samples are saved as JSON beside the screenshots.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { devices, type Page, webkit } from "@playwright/test"
import { connectFake, expect, workspaceState, test, unique } from "../support.ts"

const label = process.env.ACCOUNT_MENU_LABEL ?? "after"
const frames = fileURLToPath(new URL("../results/compose-phone/account-menu/", import.meta.url))

interface Sample {
  readonly opacity: number
  readonly scale: string
  readonly origin: string
  readonly taps: boolean
  readonly expanded: string | null
}

/**
 * What the account panel looks like at the start and the middle of its animation. `act` makes the panel turn `state`; the moment it
 * does, its animations are paused and set to each moment in turn, so no frame has to be caught (a busy machine drops frames, never
 * animation time). They are then finished, so the panel ends where it would have.
 */
const sample = async (page: Page, state: "open" | "closed", act: () => Promise<void>): Promise<Array<Sample>> => {
  const sampled = page.evaluate(
    (wanted) =>
      new Promise<Array<Sample>>((resolve) => {
        const trigger = document.querySelector("[aria-label='Account menu']")

        const check = () => {
          const panel = document.querySelector<HTMLElement>("[data-slot=popover-content][aria-label=Account]")

          if (panel?.dataset.state !== wanted) return
          observer.disconnect()
          const animations = panel.getAnimations({ subtree: true })

          for (const animation of animations) animation.pause()
          const length = Math.max(0, ...animations.map((animation) => Number(animation.effect?.getComputedTiming().endTime ?? 0)))

          const at = (fraction: number): Sample => {
            for (const animation of animations) animation.currentTime = length * fraction
            const style = getComputedStyle(panel)

            return { opacity: Number(style.opacity), scale: style.scale, origin: style.transformOrigin, taps: style.pointerEvents !== "none", expanded: trigger?.getAttribute("aria-expanded") ?? null }
          }

          const frames = [at(0), at(0.5)]

          for (const animation of animations) animation.finish()
          resolve(frames)
        }

        const observer = new MutationObserver(check)
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state"] })
      }),
    state,
  )

  await act()

  return sampled
}

const open = async (page: Page, phone: boolean) => {
  await page.goto("/compose")

  if (phone) await page.getByRole("button", { name: "Menu", exact: true }).tap()
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible()
  const entering = await sample(page, "open", () => page.getByRole("button", { name: "Account menu" }).click())
  await expect(page.getByRole("dialog", { name: "Account" })).toHaveAttribute("data-state", "open")

  return entering
}

const phoneContext = async (baseURL: string | undefined) => {
  const browser = await webkit.launch()
  const context = await browser.newContext({ ...devices["iPhone 14"], baseURL, storageState: workspaceState(), viewport: { width: 390, height: 844 } })

  return { browser, page: await context.newPage() }
}

for (const surface of ["phone sheet", "desktop"] as const) {
  test(`the account menu in the ${surface} fades and scales in from the trigger and out again`, async ({ baseURL, request }) => {
    await connectFake(request, unique("acct"))
    const phone = surface === "phone sheet"
    const name = phone ? "phone" : "desktop"
    const browser = await webkit.launch()

    try {
      const context = await browser.newContext(
        phone
          ? { ...devices["iPhone 14"], baseURL, storageState: workspaceState(), viewport: { width: 390, height: 844 } }
          : { baseURL, storageState: workspaceState(), viewport: { width: 1440, height: 900 } },
      )

      const page = await context.newPage()
      const entering = await open(page, phone)
      await page.screenshot({ path: `${frames}${label}-${name}-open.png` })
      const panel = page.getByRole("dialog", { name: "Account" })
      await expect(panel, "it ends opaque").toHaveCSS("opacity", "1")
      const leaving = await sample(page, "closed", () => page.keyboard.press("Escape"))
      await expect(panel).toBeHidden()
      mkdirSync(frames, { recursive: true })
      writeFileSync(`${frames}${label}-${name}-samples.json`, JSON.stringify({ entering, leaving }, null, 2))

      expect(entering[0]?.opacity, "the first frame is not yet opaque").toBeLessThan(1)
      expect(Number.parseFloat(entering[0]?.scale ?? "1"), "and not yet full size").toBeLessThan(1)
      expect(leaving.length, "it is drawn while it leaves").toBeGreaterThan(0)
      expect(Math.min(...leaving.map((s) => s.opacity)), "it fades out").toBeLessThan(1)
      expect(leaving.every((s) => !s.taps), "nothing takes a tap while it leaves").toBe(true)
      expect(leaving.every((s) => s.expanded === "false"), "the trigger reads closed as it leaves").toBe(true)
      expect(entering.every((s) => s.expanded === "true"), "and open as it enters").toBe(true)
      const origin = entering[0]?.origin.split(" ") ?? []
      expect(origin[0], "grows from the trigger's side (left)").toBe("0px")
      expect(Number.parseFloat(origin[1] ?? "0"), "level with the trigger's bottom edge").toBeGreaterThan(0)
    } finally {
      await browser.close()
    }
  })
}

test("tapping outside the account menu in the phone sheet closes the menu through its exit and leaves the sheet open", async ({ baseURL, request }) => {
  await connectFake(request, unique("acct"))
  const { browser, page } = await phoneContext(baseURL)

  try {
    await open(page, true)
    const panel = page.getByRole("dialog", { name: "Account" })
    // Empty space in the sheet, above the menu (which is taller by each item): the menu closes, the sheet stays.
    const leaving = await sample(page, "closed", () => page.touchscreen.tap(200, 440))
    await expect(panel).toBeHidden()
    expect(Math.min(...leaving.map((s) => s.opacity)), "it fades out").toBeLessThan(1)
    expect(leaving.every((s) => !s.taps)).toBe(true)
    await expect(page.getByRole("button", { name: "Account menu" }), "the sheet is still open").toBeVisible()
    await page.screenshot({ path: `${frames}${label}-phone-closed.png` })
  } finally {
    await browser.close()
  }
})

test("under reduced motion the account menu only fades", async ({ baseURL, request }) => {
  await connectFake(request, unique("acct"))
  const browser = await webkit.launch()

  try {
    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })
    const page = await context.newPage()
    const entering = await open(page, false)
    const leaving = await sample(page, "closed", () => page.keyboard.press("Escape"))
    await expect(page.getByRole("dialog", { name: "Account" })).toBeHidden()

    for (const s of [...entering, ...leaving]) expect(s.scale, "no scaling").toBe("none")
  } finally {
    await browser.close()
  }
})
