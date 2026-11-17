/**
 * The owner's scenario: posts go to ten channels at the same moment, some with an
 * image, some slow, one failing, one processed by the network first. Each
 * result must appear on its own as soon as it happens. Failure modes covered:
 * - the page waits for the slowest channel before showing anything
 * - one failure hides or delays the other results
 * - a processing network blocks the rest
 * - any channel gets the post twice
 */
import { expect, test } from "../support.ts"
import { Media } from "../../packages/domain/src/api.ts"
import { connectFake, createPost, fake, fakeFor, json, receiptsFor, unique } from "../support.ts"
import { LANDSCAPE_PNG } from "../fixtures.ts"

/** The window of the agenda page, once the script below starts logging publication states. */
type Instrumented = Window & { stateLog?: Array<{ handle: string; state: string; t: number }> }

test.afterEach(async ({ request }) => fake(request, "ok"))

test("ten channels finish independently in the browser", async ({ page, request }) => {
  test.setTimeout(120_000)
  const handles = Array.from({ length: 10 }, (_, i) => unique(`f${String(i + 1).padStart(2, "0")}`))
  const channels = await Promise.all(handles.map((h) => connectFake(request, h)))
  const rejected = handles[2]!
  const processing = handles[5]!

  for (const [i, h] of handles.entries()) {
    await fakeFor(request, h, h === rejected ? { publish: "reject", delayMs: 300 } : h === processing ? { processMs: 6000 } : { delayMs: 300 + i * 500 })
  }

  // Three channels get a post with an image, seven get text only.
  const withImage = new Set(handles.filter((_, i) => i === 1 || i === 4 || i === 7))
  const media = await json(await request.post("/v1/media", { data: LANDSCAPE_PNG, headers: { "content-type": "image/png" } }), Media)
  const imagePost = await createPost(request, "Fan-out with an image", [{ assetId: media.id, alt: "A colour gradient" }])
  const textPost = await createPost(request, "Fan-out text")

  const opened = new Promise<unknown>((resolve) =>
    page.on("websocket", (ws) => {
      if (ws.url().includes("/v1/events")) ws.on("framereceived", resolve)
    }),
  )

  await page.goto("/agenda")
  // The Worker's first frame, the build, arrives when the socket opens. A copy that finishes before then is never announced to this
  // page, which does not refetch after its first connection (apps/web/src/events.ts:76-77, 109), so it would never show.
  await opened
  // Record every state each publication shows, with the time it appeared.
  await page.evaluate(() => {
    const log: Array<{ handle: string; state: string; t: number }> = []
    const last = new Map<string, string>()

    const scan = () => {
      for (const el of document.querySelectorAll<HTMLElement>("[data-testid=publication]")) {
        const handle = el.dataset.handle!
        const state = el.dataset.state!

        if (last.get(handle) !== state) {
          last.set(handle, state)
          log.push({ handle, state, t: Date.now() })
        }
      }
    }

    new MutationObserver(scan).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state"] })
    const instrumented: Instrumented = window
    instrumented.stateLog = log
  })
  let navigations = 0
  page.on("framenavigated", () => navigations++)

  await Promise.all([
    request.post(`/v1/posts/${imagePost.id}/schedule`, { data: { channelIds: channels.filter((_, i) => withImage.has(handles[i]!)).map((c) => c.id) } }),
    request.post(`/v1/posts/${textPost.id}/schedule`, { data: { channelIds: channels.filter((_, i) => !withImage.has(handles[i]!)).map((c) => c.id) } }),
  ])

  const terminal = new Set(["published", "failed"])

  type Entry = { handle: string; state: string; t: number }

  const log = () =>
    page.evaluate(() => {
      const instrumented: Instrumented = window

      return instrumented.stateLog!
    })

  const finalStates = async () => {
    const entries = await log()

    return new Map(handles.map((h) => [h, entries.filter((e: Entry) => e.handle === h).at(-1)?.state]))
  }

  await expect
    .poll(async () => [...(await finalStates()).values()].filter((s) => s && terminal.has(s)).length, { timeout: 60_000 })
    .toBe(10)
  await page.screenshot({ path: test.info().outputPath("fanout-done.png"), fullPage: true })

  const entries: Array<Entry> = await log()
  const finishedAt = (h: string) => entries.find((e) => e.handle === h && terminal.has(e.state))!.t
  const states = await finalStates()
  expect(states.get(rejected)).toBe("failed")

  for (const h of handles.filter((h) => h !== rejected)) expect(states.get(h), h).toBe("published")

  // Results arrive one by one, not all at once at the end.
  const times = handles.map(finishedAt).sort((a, b) => a - b)
  expect(times.at(-1)! - times[0]!).toBeGreaterThan(3000)
  // The failure showed up while other channels were still working.
  expect(handles.filter((h) => finishedAt(h) > finishedAt(rejected)).length).toBeGreaterThanOrEqual(5)
  // The processing channel showed its own state while others finished.
  const processingSeen = entries.find((e) => e.handle === processing && e.state === "processing")
  expect(processingSeen).toBeDefined()
  expect(handles.some((h) => h !== processing && finishedAt(h) > processingSeen!.t && finishedAt(h) < finishedAt(processing))).toBe(true)

  // Each result reached the page shortly after the network answered.
  const receipts = receiptsFor(handles)

  for (const h of handles) {
    const answered = receipts.filter((r) => r.handle === h).at(-1)!.receivedAt
    expect(finishedAt(h) - answered, h).toBeLessThan(1500)
  }

  // Nobody got the post twice: one publish receipt per channel (plus the 202 for the processing one).
  for (const h of handles) expect(receipts.filter((r) => r.handle === h && r.status !== 202), h).toHaveLength(1)
  expect(navigations).toBe(0)
})
