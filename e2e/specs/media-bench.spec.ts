/**
 * Measures how fast a picked file becomes an attachment and a stored asset. Off unless MEDIA_BENCH is set, because
 * the large fixtures take minutes: `MEDIA_BENCH=<label> bun run --cwd e2e audit specs/media-bench.spec.ts`
 * (fixtures: e2e/results/media-bg/fixtures, made with ffmpeg as docs/research/media-upload.md describes).
 *
 * Failure modes the numbers can hide:
 * - timing a warmed page: every file runs in a fresh page
 * - counting the person's click on "Use video" as processing time (the old flow needs it; the click is immediate)
 * - reading the heap after the work, not during it: the peak is sampled while the page works
 * - mistaking a refusal for a fast success: the outcome is recorded with the error text
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs"
import { connectFake, expect, test, unique } from "../support.ts"

declare global {
  interface Window {
    /** The page's long-task and heap probe, set by the init script below. */
    __bench: { tasks: number; totalMs: number; maxMs: number; peakHeap: number }
  }

  interface Performance {
    /** Chromium only. */
    memory?: { usedJSHeapSize: number }
  }
}

const LABEL = process.env.MEDIA_BENCH
const DIR = `${import.meta.dirname}/../results/media-bg`
const FILES = ["photo-5mb.jpg", "large-4k.png", "phone-20mb-h264.mp4", "phone-20mb-hevc.mov", "phone-200mb-h264.mp4", "phone-200mb-hevc.mov"]
const only = process.env.MEDIA_BENCH_FILES?.split(",")

test.describe.configure({ mode: "serial" })

test.skip(!LABEL, "set MEDIA_BENCH=<label> to measure")

for (const name of FILES.filter((file) => !only || only.includes(file))) {
  test(`measure ${name}`, async ({ page, request }) => {
    test.setTimeout(900_000)
    const path = `${DIR}/fixtures/${name}`

    test.skip(!existsSync(path), `${path} is missing`)
    await connectFake(request, unique("bench"))
    await page.addInitScript(() => {
      const stats = { tasks: 0, totalMs: 0, maxMs: 0, peakHeap: 0 }
      window.__bench = stats
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          stats.tasks += 1
          stats.totalMs += entry.duration
          stats.maxMs = Math.max(stats.maxMs, entry.duration)
        }
      }).observe({ type: "longtask", buffered: true })
      // A measuring probe, not product code: samples the heap while the page works.
      setInterval(() => {
        const used = performance.memory?.usedJSHeapSize ?? 0
        stats.peakHeap = Math.max(stats.peakHeap, used)
      }, 100)
    })

    await page.goto("/compose")
    await page.locator('input[type="file"]').waitFor({ state: "attached" })
    let postStart = 0
    let postEnd = 0
    let sent = 0
    let status = 0

    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname === "/v1/media") postStart ||= Date.now()
    })

    page.on("requestfinished", async (r) => {
      if (r.method() !== "POST" || new URL(r.url()).pathname !== "/v1/media") return
      postEnd = Date.now()
      // sizes() reports 0 for a streamed body; the header is what the worker is told to expect.
      sent += Number((await r.allHeaders())["content-length"] ?? 0)
      status = (await r.response())?.status() ?? 0
    })

    const t0 = Date.now()
    await page.locator('input[type="file"]').setInputFiles(path)
    let thumb = 0
    let outcome = "timeout"
    let message = ""
    const giveUp = t0 + 800_000

    while (Date.now() < giveUp) {
      const use = page.getByRole("button", { name: "Use video" })

      // The old flow asks for a click before a video is processed; count() does not wait for a button that never comes.
      if ((await use.count()) > 0 && (await use.isEnabled({ timeout: 1000 }).catch(() => false))) await use.click({ timeout: 1000 }).catch(() => {})

      if (!thumb && (await page.locator('[aria-label="Media in the post"] li').count()) > 0) thumb = Date.now()
      const alert = page.getByRole("alert").first()

      if (await alert.isVisible().catch(() => false)) {
        message = (await alert.textContent()) ?? ""
        outcome = "error"
        break
      }

      // Stored once the upload answered and the tile has no progress or failure left on it.
      if (postEnd && thumb && (await page.getByTestId("media-work").count()) === 0) {
        outcome = status === 200 || status === 201 ? "uploaded" : `status ${status}`
        break
      }

      await page.waitForTimeout(50)
    }

    const done = Date.now()
    const stats = await page.evaluate(() => window.__bench)


    const result = {
      label: LABEL,
      file: name,
      outcome,
      message: message.slice(0, 160),
      sourceMB: +(statSync(path).size / 1e6).toFixed(1),
      sentMB: +(sent / 1e6).toFixed(2),
      thumbnailMs: thumb ? thumb - t0 : null,
      processingMs: postStart ? postStart - t0 : null,
      uploadMs: postStart && postEnd ? postEnd - postStart : null,
      uploadedMs: postEnd ? postEnd - t0 : null,
      totalMs: done - t0,
      longTasks: stats.tasks,
      longTaskTotalMs: Math.round(stats.totalMs),
      longTaskMaxMs: Math.round(stats.maxMs),
      peakHeapMB: Math.round(stats.peakHeap / 1e6),
    }

    mkdirSync(`${DIR}/bench`, { recursive: true })
    writeFileSync(`${DIR}/bench/${LABEL}-${name}.json`, JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result))
    expect(["uploaded", "error"]).toContain(outcome)
  })
}
