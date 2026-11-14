/**
 * Renders a homepage video: `bun e2e/render-demo-video.ts [agentic|classic]` (Agentic by default) writes apps/site/public/demos/postjr-<name>.mp4 (1920x1080, 30 fps),
 * postjr-<name>-1280.mp4 and postjr-<name>-poster.png. Add `--skip-record` to reuse the footage in e2e/results/ and only compose and encode.
 *
 * 1. Footage: specs/demo-video.spec.ts records the real app on a local instance with the fake network (Agentic: the week calendar with the posts arriving, a real drag,
 *    the composer and its previews; Classic: a person opening New post, choosing accounts, typing, attaching a photo, choosing a time, then the calendar and a real drag),
 *    plus screenshots of a real agenda row and history row.
 * 2. Frames: the footage's screencast frames, which arrive when the page changes, are resampled to 30 fps.
 * 3. Scenes: tools/demo-video/scenes.html (the ChatGPT and terminal mocks, titles, the window around the footage, the last scene and the end card)
 *    is stepped one frame at a time in Chromium, from the scene list below, so the result does not depend on how fast the machine is.
 * 4. Encode: H.264 with ffmpeg, raising the CRF until each file is under its size budget. ffmpeg and ffprobe must be on PATH.
 *
 * Also writes e2e/results/demo-video[-classic]/contact-sheet.png (one frame every 2 s) to read the whole video at once.
 */
import { chromium } from "@playwright/test"
import { spawnSync } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

interface Scene {
  readonly key: string
  readonly duration: number
  /** Footage scenes start at this second of the take. */
  readonly mark?: number
  readonly title?: readonly [string, string]
}

interface SceneConfig {
  readonly scenes: ReadonlyArray<Scene>
  readonly intro?: readonly [string, string]
  readonly tag: readonly [string, string]
  readonly note: string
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

type Marks = Record<string, number>

type Take = { frames: Array<{ file: string; at: number }>; marks: Marks }

interface Video {
  /** The footage folder under e2e/results/. */
  readonly folder: string
  /** The scene list, from the take's marks. The scenes that are not footage have fixed lengths, in seconds. */
  readonly scenes: (marks: Marks) => Array<Scene>
  readonly intro?: readonly [string, string]
  readonly tag: readonly [string, string]
  readonly note: string
  /** The poster is the frame this scene ends with. */
  readonly poster: string
}

const SENT: Pick<Scene, "key" | "duration" | "title"> = { key: "sent", duration: 6.2, title: ["It goes out on time, with nothing open", "Published to Bluesky"] }
const END: Pick<Scene, "key" | "duration"> = { key: "end", duration: 3.4 }

const VIDEOS = {
  agentic: {
    folder: "demo-video",
    scenes: (m) => [
      { key: "chat", duration: 8, title: ["Tell your agent what to post", "In ChatGPT"] },
      { key: "term", duration: 9.4, title: ["Or from your terminal", "Claude Code, Codex and others"] },
      { key: "cal", duration: m.drag! - m.calendar!, mark: m.calendar!, title: ["It lands on your calendar", "The real PostJr week view"] },
      { key: "drag", duration: m.click! - m.drag!, mark: m.drag!, title: ["Move a post with a drag", "It keeps its accounts and its hour"] },
      { key: "compose", duration: m.end! - m.click!, mark: m.click!, title: ["See each network's version", "Bluesky, X and Mastodon each get their own preview"] },
      SENT,
      END,
    ],
    tag: ["Your social posts, handled.", "By you or your AI agent."],
    note: "Your laptop can be shut. Your agent can be done.",
    poster: "cal",
  },
  classic: {
    folder: "demo-video-classic",
    scenes: (m) => [
      { key: "intro", duration: 2.4 },
      { key: "compose", duration: m.check! - m.compose!, mark: m.compose!, title: ["Write it once, pick your accounts", "Type the post, choose where it goes, add a photo"] },
      { key: "check", duration: m.calendar! - m.check!, mark: m.check!, title: ["See each network's version", "Then choose a time and press Schedule"] },
      { key: "cal", duration: m.drag! - m.calendar!, mark: m.calendar!, title: ["It lands on your calendar", "The real PostJr month and week views"] },
      { key: "drag", duration: m.end! - m.drag!, mark: m.drag!, title: ["Move a post with a drag", "It keeps its accounts and its hour"] },
      SENT,
      END,
    ],
    intro: ["Write it once. Schedule it everywhere.", "PostJr, in your browser"],
    tag: ["Your social posts, handled.", "Written once, sent everywhere."],
    note: "Your laptop can be shut. It goes out on time.",
    poster: "compose",
  },
} satisfies Record<string, Video>

const name = process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? "agentic"

if (!(name in VIDEOS)) throw new Error(`Unknown video "${name}"; use ${Object.keys(VIDEOS).join(" or ")}`)

// SAFETY: `name in VIDEOS` was checked above.
const video: Video = VIDEOS[name as keyof typeof VIDEOS]

const here = fileURLToPath(new URL(".", import.meta.url))
const site = fileURLToPath(new URL("../apps/site/public/", import.meta.url))
const scenes = fileURLToPath(new URL("../tools/demo-video/scenes.html", import.meta.url))
const results = `${here}results/${video.folder}/`
const FPS = 30
const MEGABYTE = 1024 * 1024

const run = (command: string, args: Array<string>, cwd: string, env: Record<string, string> = {}) => {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } })

  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed (${result.status})`)
}

if (!process.argv.includes("--skip-record")) {
  run("bunx", ["playwright", "test", "specs/demo-video.spec.ts"], here, { DEMO_VIDEO: name, E2E_WORKERS: "1", E2E_PORT_SHIFT: process.env.E2E_PORT_SHIFT ?? "400" })
}

const take: Take = JSON.parse(readFileSync(`${results}clip.json`, "utf8"))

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

// The network marks are the built homepage's SVG sprite (`bun run --cwd apps/site build`, which the e2e run also does).
const sprite = /<svg class="sprite"[\s\S]*?<\/svg>/.exec(readFileSync(`${site}../dist/index.html`, "utf8"))![0]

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

const config: SceneConfig = { scenes: video.scenes(take.marks), intro: video.intro, tag: video.tag, note: video.note, frames: frameCount }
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
const encode = (file: string, filters: string, budget: number) => {
  for (let crf = 24; crf <= 40; crf += 2) {
    run("ffmpeg", ["-v", "error", "-y", "-framerate", String(FPS), "-i", "frames/%05d.jpg", "-vf", filters, "-c:v", "libx264", "-preset", "slow", "-crf", String(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", `${site}demos/${file}`], results)
    const size = statSync(`${site}demos/${file}`).size

    if (size <= budget) return console.log(`${file}: ${(size / MEGABYTE).toFixed(2)} MB at CRF ${crf}`)
  }

  throw new Error(`${file} does not fit ${budget} bytes`)
}

const base = `postjr-${name}`

encode(`${base}.mp4`, "format=yuv420p", 3.9 * MEGABYTE)

encode(`${base}-1280.mp4`, "scale=1280:-2:flags=lanczos,format=yuv420p", 2.5 * MEGABYTE)

// The poster is the last moment of its scene, once the scene's cards have landed.
const posterAt = timeline.at[video.poster]! + config.scenes.find((s) => s.key === video.poster)!.duration - 0.15

run("ffmpeg", ["-v", "error", "-y", "-ss", posterAt.toFixed(2), "-i", `${site}demos/${base}.mp4`, "-frames:v", "1", "-vf", "scale=1600:-2:flags=lanczos", `${site}demos/${base}-poster.png`], results)

run("ffmpeg", ["-v", "error", "-y", "-i", `${site}demos/${base}.mp4`, "-vf", "fps=1/2,scale=480:-1,tile=6x4", "-frames:v", "1", "contact-sheet.png"], results)

console.log(`${timeline.length.toFixed(1)} s, ${total} frames; contact sheet: ${results}contact-sheet.png`)
