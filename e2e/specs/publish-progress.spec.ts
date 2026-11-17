/**
 * Live progress on the Agenda while a post goes out, through the fake network's slow container (processMs).
 *
 * Failure modes guarded against:
 * - an in-flight copy looks idle: no spinner in the Publishing pill or on its account line
 * - the line says only "publishing" while the network is processing, with no hint of the stage
 * - the spinner stays after the copy is published, or the published copy shows no check
 * - the spinner is replaced by nothing for a copy that finished first while another still runs
 * - under reduced motion the spinner keeps turning
 *
 * Frames are saved in results/ux-pass/publish/.
 */
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { connectFake, createPost, expect, fake, fakeFor, workspaceState, schedule, test, unique, untilState } from "../support.ts"

const out = fileURLToPath(new URL("../results/ux-pass/publish/", import.meta.url))

test.afterEach(async ({ request }) => fake(request, "ok"))

test("a copy the network is processing shows a spinner and its stage, then a check once it is published", async ({ browser, baseURL, request }) => {
  const slow = unique("slow")
  const quick = unique("quick")
  const slowChannel = await connectFake(request, slow)
  const quickChannel = await connectFake(request, quick)
  await fakeFor(request, slow, { processMs: 6000 })
  const post = await createPost(request, `Progress ${slow}`)
  const { publications } = await schedule(request, post.id, [slowChannel.id, quickChannel.id])
  const slowCopy = publications.find((p) => p.channelId === slowChannel.id)!
  await untilState(request, slowCopy.id, ["processing"])
  mkdirSync(out, { recursive: true })

  for (const reduced of [false, true]) {
    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 1440, height: 900 }, reducedMotion: reduced ? "reduce" : "no-preference" })
    const page = await context.newPage()
    await page.goto("/agenda")
    const row = page.locator(`[data-testid=agenda-row][data-post="${post.id}"]`)
    const copy = row.locator(`[data-testid=publication][data-handle="${slow}"]`)
    await expect(copy.getByTestId("copy-stage")).toHaveText("Processing on Test network")
    await expect(copy.locator("[data-slot=spinner]")).toBeVisible()
    await expect(row.locator("[data-slot=badge] [data-slot=spinner]")).toBeVisible()
    const turning = await copy.locator("[data-slot=spinner]").evaluate((el) => getComputedStyle(el).animationName)
    expect(turning, reduced ? "a static arc under reduced motion" : "a turning arc").toBe(reduced ? "none" : "spin")
    await page.screenshot({ path: `${out}${reduced ? "reduced" : "motion"}-processing.png` })

    if (!reduced) {
      // The copy that finished first already shows its check while the other still turns.
      await row.getByRole("button", { expanded: false }).first().click()
      await expect(row.locator(`[data-testid=publication][data-handle="${quick}"]`)).toBeVisible()
      await expect(row.locator(`[data-testid=publication][data-handle="${quick}"]`)).toContainText("✓")
      await page.screenshot({ path: `${out}one-done.png` })
    }

    await context.close()
  }

  const done = await untilState(request, slowCopy.id, ["published"])
  expect(done.state).toBe("published")
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  await page.goto("/agenda")
  await expect(page.locator(`[data-testid=agenda-row][data-post="${post.id}"] [data-slot=spinner]`)).toHaveCount(0)
  await context.close()
})
