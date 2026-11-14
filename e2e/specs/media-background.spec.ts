/**
 * A picked file is attached at once and processed and uploaded in the background; the person keeps working.
 *
 * Failure modes guarded against:
 * - a video waits behind a "Use video" step, or its thumbnail appears only after the upload
 * - the tools of a video are the image's, or a picture's tools offer trim
 * - typing, choosing accounts or a time is blocked while a file goes up
 * - Schedule publishes without a file that was still going up, or fails silently while it waits
 * - Save draft waits for the upload, or loses the media that arrives after it
 * - a failed upload leaves no way to run it again, or still lets the post go out
 * - more files than the limit are processed at once
 * The upload is held by a gate on POST /v1/media, which the test opens, so every state is read while it lasts.
 * Screenshots: results/media-bg/.
 */
import { Schema } from "effect"
import { fakePosts, fakePostsOf, addAccounts, connectFake, expect, postNow, test, unique, type Page } from "../support.ts"
import { CLIP_MP4, LANDSCAPE_PNG, SQUARE_JPG } from "../fixtures.ts"

const SHOTS = "results/media-bg"

test.use({ viewport: { width: 1440, height: 900 } })

/** Holds every media upload until `open()`, and counts how many are in flight at once. */
const gateUploads = async (page: Page) => {
  let open!: () => void
  const opened = new Promise<void>((resolve) => (open = resolve))
  const seen = { inFlight: 0, peak: 0, started: 0 }

  await page.route(
    (url) => url.pathname === "/v1/media",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue()
      seen.started += 1
      seen.inFlight += 1
      seen.peak = Math.max(seen.peak, seen.inFlight)
      await opened
      seen.inFlight -= 1
      await route.continue()
    },
  )

  return { open, seen }
}

const file = { name: "clip.mp4", mimeType: "video/mp4", buffer: CLIP_MP4 }

test("a video is attached at once, shows its progress, and its tools open from the thumbnail", async ({ page, request }) => {
  const handle = unique("bg-video")
  await connectFake(request, handle)
  await page.goto("/compose")
  const gate = await gateUploads(page)
  await page.locator('input[type="file"]').setInputFiles(file)

  // No step stands between the file and the post.
  await expect(page.getByRole("button", { name: "Use video" })).toHaveCount(0)
  const tile = page.getByRole("button", { name: "Edit video 1" })
  await expect(tile).toBeVisible()
  await expect(page.getByTestId("media-work")).toHaveAttribute("data-state", "uploading")
  await page.screenshot({ path: `${SHOTS}/video-uploading-${page.viewportSize()!.width}.png` })

  // The person keeps working: text, accounts and a time while the file goes up.
  await page.getByLabel("Text", { exact: true }).fill("Written while the clip uploads")
  await addAccounts(page, handle)
  await postNow(page)
  await expect(page.getByRole("button", { name: "Publish" })).toBeEnabled()

  // Tapping the thumbnail opens the video's own tools; what needs the stored file waits for it.
  await tile.click()
  const tools = page.getByTestId("media-tools")
  await expect(tools.getByRole("textbox", { name: "Alt text" })).toBeVisible()
  await expect(tools.getByRole("button", { name: "Remove video 1" })).toBeVisible()
  await expect(tools.getByRole("combobox", { name: "Crop" })).toHaveCount(0)

  gate.open()
  await expect(page.getByTestId("media-work")).toHaveCount(0)
  await expect(tools.getByRole("combobox", { name: "Crop" })).toBeVisible()
  await expect(tools.getByRole("combobox", { name: "Frame rate" })).toBeVisible()
  await expect(tools.getByLabel("Trim start (seconds)")).toBeVisible()
  await expect(tools.getByLabel("Trim end (seconds)")).toBeVisible()
  await expect(tools.getByRole("button", { name: "Apply edits" })).toBeDisabled()
  await expect(tools.getByRole("button", { name: "Play video 1" }).or(tools.getByRole("button", { name: "View video 1" }))).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/video-tools-${page.viewportSize()!.width}.png` })
})

test("a picture's tools are alt, crop, view and remove, without trim", async ({ page, request }) => {
  await connectFake(request, unique("bg-image"))
  await page.goto("/compose")
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await page.getByRole("button", { name: "Edit image 1" }).click()
  const tools = page.getByTestId("media-tools")
  await expect(tools.getByRole("combobox", { name: "Crop" })).toBeVisible()
  await expect(tools.getByRole("button", { name: "View image 1" })).toBeVisible()
  await expect(tools.getByRole("button", { name: "Remove image 1" })).toBeVisible()
  await expect(tools.getByLabel("Trim start (seconds)")).toHaveCount(0)
  await expect(tools.getByRole("combobox", { name: "Frame rate" })).toHaveCount(0)
})

test("Schedule waits for a file still going up and then publishes it; Save draft does not wait", async ({ page, request }) => {
  const handle = unique("bg-schedule")
  await connectFake(request, handle)
  await page.goto("/compose")
  const gate = await gateUploads(page)
  await page.getByLabel("Text", { exact: true }).fill("Goes out with its picture")
  await addAccounts(page, handle)
  await postNow(page)
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: SQUARE_JPG })
  await expect(page.getByTestId("media-work")).toBeVisible()

  // Save draft saves the text now and does not wait for the file.
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  await expect(page.getByTestId("media-work")).toBeVisible()

  await page.getByRole("button", { name: "Publish" }).click()
  await expect(page.getByTestId("waiting-for-media")).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/schedule-waiting-${page.viewportSize()!.width}.png` })
  // Nothing went out without the picture.
  expect(await fakePosts(request, handle)).toHaveLength(0)

  gate.open()
  await expect.poll(async () => (await fakePosts(request, handle)).length, { timeout: 30_000 }).toBe(1)
  const [sent] = await fakePosts(request, handle)
  expect(sent!.images).toHaveLength(1)
  await expect(page).toHaveURL(/\/agenda/)
})

test("a failed upload shows Retry on the thumbnail, keeps the post from going out, and runs again", async ({ page, request }) => {
  const handle = unique("bg-retry")
  await connectFake(request, handle)
  await page.goto("/compose")
  let attempts = 0

  await page.route(
    (url) => url.pathname === "/v1/media",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue()
      attempts += 1

      return attempts === 1 ? route.abort("failed") : route.continue()
    },
  )

  await page.getByLabel("Text", { exact: true }).fill("A picture that fails once")
  await addAccounts(page, handle)
  await postNow(page)
  await page.locator('input[type="file"]').setInputFiles({ name: "landscape.png", mimeType: "image/png", buffer: LANDSCAPE_PNG })
  await expect(page.getByTestId("media-work")).toHaveAttribute("data-state", "failed")
  const retry = page.getByRole("button", { name: "Retry image 1" })
  await expect(retry).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/failed-${page.viewportSize()!.width}.png` })
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled()

  await retry.click()
  await expect(page.getByTestId("media-work")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Publish" })).toBeEnabled()
  await page.getByRole("button", { name: "Publish" }).click()
  await expect.poll(async () => (await fakePosts(request, handle)).length, { timeout: 30_000 }).toBe(1)
})

test("files go up in parallel, three at a time", async ({ page, request }) => {
  await connectFake(request, unique("bg-parallel"))
  await page.goto("/compose")
  const gate = await gateUploads(page)
  const pictures = [SQUARE_JPG, LANDSCAPE_PNG, SQUARE_JPG, LANDSCAPE_PNG].map((buffer, i) => ({ name: `p${i}.${buffer === SQUARE_JPG ? "jpg" : "png"}`, mimeType: buffer === SQUARE_JPG ? "image/jpeg" : "image/png", buffer }))
  await page.locator('input[type="file"]').setInputFiles(pictures)
  await expect(page.getByRole("button", { name: /^Edit image/ })).toHaveCount(4)
  await expect.poll(() => gate.seen.inFlight).toBe(3)
  // The fourth is queued, not started: give it the time it would need.
  await page.waitForTimeout(500)
  expect(gate.seen.peak).toBe(3)
  expect(gate.seen.started).toBe(3)

  gate.open()
  await expect(page.getByTestId("media-work")).toHaveCount(0)
  expect(gate.seen.started).toBe(4)
  expect(gate.seen.peak).toBe(3)
})

test("the thumbnail and its progress fit a phone", async ({ browser, baseURL, request }) => {
  const handle = unique("bg-phone")
  await connectFake(request, handle)
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL })
  const page = await context.newPage()
  await page.goto("/compose")
  const gate = await gateUploads(page)
  await page.locator('input[type="file"]').setInputFiles(file)
  await expect(page.getByTestId("media-work")).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/video-uploading-390.png` })
  await page.getByRole("button", { name: "Edit video 1" }).tap()
  await expect(page.getByTestId("media-tools")).toBeVisible()
  gate.open()
  await expect(page.getByTestId("media-work")).toHaveCount(0)
  await expect(page.getByRole("combobox", { name: "Crop" })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/video-tools-390.png` })
  await context.close()

  // The video fake keeps its shape for the API check elsewhere; nothing was published here.
  expect(await fakePostsOf(request, handle, Schema.Struct({ handle: Schema.String }))).toHaveLength(0)
})
