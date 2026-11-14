/**
 * Records the real-app footage for the homepage's two videos: the Agentic one (DEMO_VIDEO=agentic) and the Classic one (DEMO_VIDEO=classic), where a person
 * uses the UI. Run it through `bun e2e/render-demo-video.ts [agentic|classic]`, which also composes and encodes the video; on its own the spec is skipped,
 * so `bun run e2e` never rewrites the footage. Output in e2e/results/demo-video/ (Agentic) or demo-video-classic/ (gitignored):
 * - clip/<n>.jpg and clip.json: one continuous take of the real app, frames with their times, and the marks each scene starts at.
 * - row-scheduled.png, row-published.png: the real agenda row of a Bluesky post before and after the fake network published it.
 *
 * Failure modes, listed before the spec was written:
 * - the seeded posts land in the wrong week or on a day the calendar scrolled away from, so a card is out of view: the spec asserts each card is visible
 * - the drag does nothing (a card pressed while a live update moves it): the spec waits for the schedule request and the card in its new column
 * - the Worker's alarm publishes a seeded post on the real clock: every post is due in 2031, after it
 * - the second workspace's tick publishes the first one's posts: footage of the first is finished before the tick
 * - the screencast delivers no frames, or too few to cover the take: the spec asserts a frame rate and a minimum length
 * - a decoration (cursor, drag ghost, arrival animation) stays on the page after its moment and shows in a later scene: each is removed or ends with the take
 * - Classic: TikTok is picked and asks for a privacy choice, which holds Schedule: the take picks the three networks that need nothing more
 * - Classic: an account's checkbox matches several handles ("cornerroast" is inside the others), so the wrong account is picked: each is matched by its whole handle
 * - Classic: Schedule is pressed before the photo has gone up, or while the draft is unsaved, so the post lands without its photo: the spec waits for the saved state and the tile
 * - Classic: the composer picks a time of its own, or the clock is the real one, so the post is due now and publishes: the time is chosen from the fixed 2031 clock
 */
import { HILL_CLIMB_PHOTOS } from "../fixtures.ts"
import { at, connectPersonas, dragToColumn, drawAs, glide, HANDLES, id, makePost, NETWORKS, outDir, recordPublished, signUp, startTake, takeContext, upload } from "../demo-video-support.ts"
import type { Network } from "../demo-video-support.ts"
import { expect, pause, test } from "../support.ts"

// The trace's own screencast would start first and fix the frame size at 800px for ours too.
test.use({ trace: "off", screenshot: "off" })

const PUBLISHED_POST = "Harbor Blend is on the shelf. Come by before the first batch is gone."

test("record the real-app footage for the Agentic video", async ({ browser, baseURL }) => {
  test.skip(process.env.DEMO_VIDEO !== "agentic", "Run through e2e/render-demo-video.ts")
  test.setTimeout(600_000)
  const OUT = outDir("demo-video")
  const origin = baseURL!

  const { context: setup, api, session } = await signUp(browser, origin, "corner@example.com", "192.0.2.81")
  const channels = await connectPersonas(api)
  const desk = await upload(api, HILL_CLIMB_PHOTOS.desk)
  const ch = (...networks: Array<Network>) => networks.map((n) => channels[n])
  const photo = [{ assetId: desk.id, alt: "A desk with a laptop, a notebook and a mug of coffee" }]
  await makePost(api, ch("bluesky", "x", "mastodon"), 1, "Meet Harbor Blend, our new espresso: dark cocoa, orange peel and a slow, sweet finish. On the shelf Friday.", at(1, "08:30"), photo)
  await makePost(api, ch("x"), 2, "Harbor Blend took us 40 test roasts. Friday at 8am you can taste number 41.", at(1, "14:00"))
  await makePost(api, ch("mastodon"), 3, "Small batches, roasted in our own shop. Harbor Blend is the first one we would drink every day.", at(2, "09:00"))
  await makePost(api, ch("tiktok"), 4, "The first shot of Harbor Blend. Sound on.", at(3, "10:30"))

  for (const network of NETWORKS) drawAs(HANDLES[network], network)

  await setup.close()

  const context = await takeContext(browser, origin, session, "192.0.2.81", [1, 2, 3, 4].map(id))
  const page = await context.newPage()
  const take = await startTake(page, OUT)
  const card = (n: number) => page.locator(`[data-testid=calendar-post][data-post="${id(n)}"]`)
  await page.goto("/calendar/week?at=2031-03-12")
  await expect.poll(() => take.frames()).toBeGreaterThan(0)
  await expect(card(1)).toBeVisible()
  await expect(card(4)).toBeVisible()
  take.mark("calendar")
  // The cards arrive one after another; the take holds until the last has landed and been looked at.
  await pause(4200)
  await page.evaluate(() => delete document.documentElement.dataset.demoArrive)

  // Thursday 14:00 on X moves to Friday, the same hour.
  await dragToColumn(page, take.mark, card(2), id(2), "2031-03-14")
  await pause(1800)

  // Back in the calendar's own words: open the first post and read its versions.
  await card(1).getByRole("link").first().hover()
  await pause(600)
  take.mark("click")
  await card(1).getByRole("link").first().click()
  const text = page.locator("[data-composer]").getByRole("textbox", { name: "Text", exact: true })
  await expect(text).toBeVisible()
  await expect(page.locator("[data-testid^=preview-]").first()).toBeVisible()
  // A lazy image inside a hidden box never loads, so only drawn images are waited for.
  await page.waitForFunction(() => [...document.images].every((img) => img.complete || !img.checkVisibility()), undefined, { timeout: 8000 })
  take.mark("composer")
  await pause(2000)
  await text.click()
  await page.keyboard.press("Control+End")
  await page.keyboard.type(" Bring a friend.", { delay: 70 })
  take.mark("typed")
  await pause(1200)

  // The other networks' versions: each row opens its own preview.
  for (const network of ["Bluesky", "Mastodon"]) {
    await page.getByRole("button", { name: new RegExp(`^${network} · `) }).click()
    take.mark(network.toLowerCase())
    await pause(1700)
  }

  // The frame count and length guard against a take that stalled.
  await take.finish(context, 150, 14)
  await recordPublished(browser, origin, OUT, PUBLISHED_POST)
})

test("record the real-app footage for the Classic video", async ({ browser, baseURL }) => {
  test.skip(process.env.DEMO_VIDEO !== "classic", "Run through e2e/render-demo-video.ts")
  test.setTimeout(240_000)
  const OUT = outDir("demo-video-classic")
  const origin = baseURL!

  const { context: setup, api, session } = await signUp(browser, origin, "corner@example.com", "192.0.2.81")
  const channels = await connectPersonas(api)
  const ch = (...networks: Array<Network>) => networks.map((n) => channels[n])
  // Two earlier posts, so the week is not empty when the new one lands. Friday's column stays free for the drag.
  await makePost(api, ch("bluesky", "mastodon"), 1, "Roasting day: forty kilos of Ethiopian beans, and the whole shop smells like blueberries.", at(0, "15:00"))
  await makePost(api, ch("x"), 2, "Saturday hours: open at 8, first pour-over on the house.", at(3, "11:00"))

  for (const network of NETWORKS) drawAs(HANDLES[network], network)

  await setup.close()

  const context = await takeContext(browser, origin, session, "192.0.2.81", [1, 2].map(id))
  const page = await context.newPage()
  const take = await startTake(page, OUT)
  await page.goto("/calendar/week?at=2031-03-12")
  await expect.poll(() => take.frames()).toBeGreaterThan(0)
  await expect(page.locator(`[data-testid=calendar-post][data-post="${id(1)}"]`)).toBeVisible()
  await pause(2000)
  await page.evaluate(() => delete document.documentElement.dataset.demoArrive)

  // New post: choose the recipients.
  take.mark("compose")
  const newPost = page.getByRole("link", { name: "New post" }).first()
  await glide(page, newPost)
  await pause(300)
  await newPost.click()
  const text = page.locator("[data-composer]").getByRole("textbox", { name: "Text", exact: true })
  await expect(text).toBeVisible()
  await pause(900)
  const picker = page.getByTestId("to-row").getByRole("button", { name: /Choose accounts|Add recipient/ })
  await glide(page, picker)
  await picker.click()
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })

  for (const network of ["bluesky", "x", "mastodon"] as const) {
    const box = menu.getByRole("checkbox", { name: new RegExp(`^${HANDLES[network].replaceAll(".", "\\.")} `) })
    await glide(page, box)
    await box.check()
    await pause(450)
  }

  await page.keyboard.press("Escape")
  await pause(600)

  // The words, typed at a hand's pace.
  await glide(page, text)
  await text.click()
  await page.keyboard.type(PUBLISHED_POST, { delay: 55 })
  await pause(600)

  // A photo, which lands right under the text.
  const attach = page.getByRole("button", { name: "Attach media" })
  await glide(page, attach)
  const chooser = page.waitForEvent("filechooser")
  await attach.click()
  await (await chooser).setFiles({ name: "desk.jpg", mimeType: "image/jpeg", buffer: HILL_CLIMB_PHOTOS.desk })
  await expect(page.locator('[aria-label="Media in the post"] li').first()).toBeVisible()
  await page.waitForFunction(() => [...document.images].every((img) => img.complete || !img.checkVisibility()), undefined, { timeout: 8000 })
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const postId = new URL(page.url()).pathname.split("/").pop()!
  await pause(1500)

  // Each network's version.
  take.mark("check")

  for (const network of ["Bluesky", "Mastodon"]) {
    const row = page.getByRole("button", { name: new RegExp(`^${network} · `) })
    await glide(page, row)
    await row.click()
    await pause(1300)
  }

  // A time, chosen from the fixed clock: tomorrow at 9.
  const choose = page.getByRole("button", { name: "Choose a time", exact: true })
  await glide(page, choose)
  await choose.click()
  const tomorrow = page.getByRole("button", { name: "Tomorrow 9:00" })
  await glide(page, tomorrow)
  await pause(400)
  await tomorrow.click()
  await pause(1100)
  await page.keyboard.press("Escape")
  await pause(500)
  const send = page.getByRole("button", { name: /^Schedule · / })
  await expect(send).toBeEnabled()
  await glide(page, send)
  await pause(400)
  await send.click()
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toBeVisible()
  await pause(1000)

  // The post on the calendar: the month first, then the week, where only the new card arrives.
  take.mark("calendar")
  const calendar = page.getByRole("link", { name: "Calendar", exact: true }).first()
  await glide(page, calendar)
  await calendar.click()
  const week = page.getByRole("link", { name: "Week", exact: true })
  await expect(week).toBeVisible()
  await pause(900)
  await glide(page, week)
  await page.evaluate((post) => {
    const style = document.createElement("style")
    style.textContent = `
      [data-demo-arrive] div:has(> [data-row] > [data-testid=calendar-post]:not([data-post="${post}"])) { animation: none }
      [data-demo-arrive] div:has(> [data-row] > [data-post="${post}"]) { animation-delay: 500ms }
    `
    document.head.appendChild(style)
    document.documentElement.dataset.demoArrive = ""
  }, postId)
  await week.click()
  const landed = page.locator(`[data-testid=calendar-post][data-post="${postId}"]`)
  await expect(landed).toBeVisible()
  await pause(2800)
  await page.evaluate(() => delete document.documentElement.dataset.demoArrive)

  // Thursday 09:00 moves to Friday, the same hour.
  await dragToColumn(page, take.mark, landed, postId, "2031-03-14")
  await pause(1800)

  await take.finish(context, 150, 20)
  await recordPublished(browser, origin, OUT, PUBLISHED_POST)
})
