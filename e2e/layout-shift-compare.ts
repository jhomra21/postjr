import { readdir, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

const [beforeLabel, afterLabel] = process.argv.slice(2)

if (!beforeLabel || !afterLabel) throw new Error("Usage: bun e2e/layout-shift-compare.ts before after")

const root = join(import.meta.dirname, "results", "layout-shift")
const before = join(root, beforeLabel)
const after = join(root, afterLabel)
const output = join(root, "compare")

await mkdir(output, { recursive: true })

const recorded = new Set(await readdir(after))

for (const file of (await readdir(before)).filter((name) => name.endsWith(".webm"))) {
  if (!recorded.has(file)) continue
  const destination = join(output, file.replace(/\.webm$/, ".mp4"))
  const result = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", join(before, file), "-i", join(after, file), "-filter_complex", "[0:v]pad=iw+24:ih:0:0:white[l];[l][1:v]hstack=inputs=2,pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", destination], { stdio: "inherit" })

  if (result.status !== 0) throw new Error(`ffmpeg failed on ${file}`)
  console.log(destination)
}
