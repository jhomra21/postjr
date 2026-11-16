/**
 * Screenshots of PostJr for the Claude and ChatGPT directory submissions (docs/directories/*.md), written to
 * e2e/results/directories/ (gitignored). Run it again whenever the app changes: `bun run --cwd e2e audit specs/directory-shots.spec.ts`.
 *
 * Failure modes: the page is captured before its data arrives (empty calendar, "Loading"), a shot comes out at a size the
 * directory refuses (Claude wants PNGs at least 1000px wide), the shots show only the empty state.
 */
import { mkdirSync } from "node:fs"
import { connectFake, createPost, expect, later, schedule, test, unique } from "../support.ts"

const OUT = `${import.meta.dirname}/../results/directories`
const SIZES = { desktop: { width: 1440, height: 900 }, wide: { width: 1920, height: 1080 } }

test("capture PostJr screenshots for the directory submissions", async ({ page, request }) => {
  mkdirSync(OUT, { recursive: true })
  const handle = unique("shots")
  const channel = await connectFake(request, handle)

  for (const [i, body] of ["We shipped dark mode today. Try it and tell us what you think.", "Three tips for a calmer posting week.", "Office hours are open on Friday."].entries()) {
    const post = await createPost(request, body)
    await schedule(request, post.id, [channel.id], later(180 + i * 240))
  }

  for (const [name, viewport] of Object.entries(SIZES)) {
    await page.setViewportSize(viewport)

    await page.goto("/calendar")
    await expect(page.getByText("We shipped dark mode today").first()).toBeVisible()
    await page.screenshot({ path: `${OUT}/calendar-${name}.png` })

    await page.goto("/agenda")
    await expect(page.getByText("Three tips for a calmer posting week.").first()).toBeVisible()
    await page.screenshot({ path: `${OUT}/agenda-${name}.png` })

    await page.goto("/settings?section=developer")
    await expect(page.getByLabel("Key name", { exact: true })).toBeVisible()
    await page.screenshot({ path: `${OUT}/settings-agents-${name}.png` })
  }
})
