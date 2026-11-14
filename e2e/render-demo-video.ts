/**
 * Renders the homepage's Agentic video: apps/site/public/demos/postjr-agentic.mp4 (1920x1080, 30 fps), postjr-agentic-1280.mp4 and postjr-agentic-poster.png.
 * Re-render with `bun e2e/render-demo-video.ts`; add `--skip-record` to reuse the footage in e2e/results/demo-video/ and only compose and encode.
 *
 * 1. Footage: specs/demo-video.spec.ts records the real app (the week calendar with the posts arriving, a real drag, the composer and its previews)
 *    on a local instance with the fake network, plus screenshots of a real agenda row and history row.
 * 2. Frames: the footage's screencast frames, which arrive when the page changes, are resampled to 30 fps.
 * 3. Scenes: tools/demo-video/scenes.html (the ChatGPT and terminal mocks, titles, the window around the footage, the last scene and the end card)
 *    is stepped one frame at a time in Chromium, so the result does not depend on how fast the machine is.
 * 4. Encode: H.264 with ffmpeg, raising the CRF until each file is under its size budget. ffmpeg and ffprobe must be on PATH.
 *
 * Also writes e2e/results/demo-video/contact-sheet.png (one frame every 2 s) to read the whole video at once.
 */
import { chromium } from "@playwright/test"
import { spawnSync } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

interface SceneConfig {
  readonly durations: Record<"chat" | "term" | "cal" | "drag" | "compose" | "sent" | "end", number>
  /** Where in the take each footage scene starts, in seconds. */
  readonly marks: Record<"cal" | "drag" | "compose", number>
  readonly frames: number
}

interface Timeline {
  readonly length: number
  readonly at: Record<string, number>
}

declare global {
  interface Window {
    setup: (config: SceneConfig) => Timeline
    seek: (seconds: number) => Promise<void>
  }
}

const here = fileURLToPath(new URL(".", import.meta.url))
const site = fileURLToPath(new URL("../apps/site/public/", import.meta.url))
const scenes = fileURLToPath(new URL("../tools/demo-video/scenes.html", import.meta.url))
const results = `${here}results/demo-video/`
const FPS = 30
const MEGABYTE = 1024 * 1024

/** The scenes that are not footage, in seconds. The footage scenes last as long as the take's own marks. */
const FIXED = { chat: 8, term: 9.4, sent: 6.2, end: 3.4 }

const run = (command: string, args: Array<string>, cwd: string, env: Record<string, string> = {}) => {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } })

  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed (${result.status})`)
}

if (!process.argv.includes("--skip-record")) {
  run("bunx", ["playwright", "test", "specs/demo-video.spec.ts"], here, { DEMO_VIDEO: "1", E2E_WORKERS: "1", E2E_PORT_SHIFT: process.env.E2E_PORT_SHIFT ?? "400" })
}

const take: { frames: Array<{ file: string; at: number }>; marks: Record<string, number> } = JSON.parse(readFileSync(`${results}clip.json`, "utf8"))

// Frames come when the page changes: each one lasts until the next (times are in milliseconds).
rmSync(`${results}clip30`, { recursive: true, force: true })

mkdirSync(`${results}clip30`, { recursive: true })

const list = take.frames.map((frame, i) => {
  const next = take.frames[i + 1]?.at ?? frame.at + 300

  return `file 'clip/${frame.file}'\nduration ${((next - frame.at) / 1000).toFixed(4)}`
})

writeFileSync(`${results}clip.txt`, `${list.join("\n")}\nfile 'clip/${take.frames.at(-1)!.file}'\n`)

run("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", "clip.txt", "-vf", `fps=${FPS}`, "-q:v", "2", "clip30/%05d.jpg"], results)

const frameCount = readdirSync(`${results}clip30`).length

const marks = take.marks

const durations = {
  chat: FIXED.chat,
  term: FIXED.term,
  cal: marks.drag! - marks.calendar!,
  drag: marks.click! - marks.drag!,
  compose: marks.end! - marks.click!,
  sent: FIXED.sent,
  end: FIXED.end,
}

const sprite = /<svg class="sprite"[\s\S]*?<\/svg>/.exec(readFileSync(`${site}index.html`, "utf8"))![0]

const server = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const { pathname } = new URL(request.url)

    if (pathname === "/") return new Response((await Bun.file(scenes).text()).replace("<!--SPRITE-->", sprite), { headers: { "content-type": "text/html; charset=utf-8" } })
    const file = Bun.file(/^\/(clip30|row-)/.test(pathname) ? `${results}${pathname}` : `${site}${pathname}`)

    return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 })
  },
})

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {})
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })

await page.goto(server.url.href)

await page.evaluate(() => document.fonts.ready)

const config: SceneConfig = { durations, marks: { cal: marks.calendar!, drag: marks.drag!, compose: marks.click! }, frames: frameCount }
const timeline = await page.evaluate((c) => window.setup(c), config)
const total = Math.round(timeline.length * FPS)

rmSync(`${results}frames`, { recursive: true, force: true })

mkdirSync(`${results}frames`, { recursive: true })

for (let frame = 0; frame < total; frame++) {
  await page.evaluate((t) => window.seek(t), frame / FPS)
  writeFileSync(`${results}frames/${String(frame + 1).padStart(5, "0")}.jpg`, await page.screenshot({ type: "jpeg", quality: 96 }))
}

await browser.close()

await server.stop()

mkdirSync(`${site}demos`, { recursive: true })

/** Encodes the frames, raising the CRF in steps of two until the file fits `budget` bytes. */
const encode = (name: string, filters: string, budget: number) => {
  for (let crf = 24; crf <= 40; crf += 2) {
    run("ffmpeg", ["-v", "error", "-y", "-framerate", String(FPS), "-i", "frames/%05d.jpg", "-vf", filters, "-c:v", "libx264", "-preset", "slow", "-crf", String(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", `${site}demos/${name}`], results)
    const size = statSync(`${site}demos/${name}`).size

    if (size <= budget) return console.log(`${name}: ${(size / MEGABYTE).toFixed(2)} MB at CRF ${crf}`)
  }

  throw new Error(`${name} does not fit ${budget} bytes`)
}

encode("postjr-agentic.mp4", "format=yuv420p", 3.9 * MEGABYTE)

encode("postjr-agentic-1280.mp4", "scale=1280:-2:flags=lanczos,format=yuv420p", 2.5 * MEGABYTE)

// The poster is the calendar once its last card has landed.
const posterAt = timeline.at.cal! + durations.cal - 0.15

run("ffmpeg", ["-v", "error", "-y", "-ss", posterAt.toFixed(2), "-i", `${site}demos/postjr-agentic.mp4`, "-frames:v", "1", "-vf", "scale=1600:-2:flags=lanczos", `${site}demos/postjr-agentic-poster.png`], results)

run("ffmpeg", ["-v", "error", "-y", "-i", `${site}demos/postjr-agentic.mp4`, "-vf", "fps=1/2,scale=480:-1,tile=6x4", "-frames:v", "1", "contact-sheet.png"], results)

console.log(`${timeline.length.toFixed(1)} s, ${total} frames; contact sheet: ${results}contact-sheet.png`)
