/**
 * Failure modes: timing warmed code instead of first calls, excluding the largest
 * allowed media or metadata, losing stream bytes, or confusing Bun CPU with workerd CPU.
 * Run each mode in a fresh process: bun --no-env-file e2e/measure-location.ts <mode>.
 */
import { stripImageLocation, stripVideoLocation } from "../packages/image/src/metadata.ts"
import { mkdirSync } from "node:fs"

const mode = Bun.argv[2] ?? "video"
const image = mode === "image"
const fixture = new Uint8Array(await Bun.file(new URL(`fixtures/location.${image ? "jpg" : "mp4"}`, import.meta.url)).arrayBuffer())
const bytes = new Uint8Array(image ? 20 * 1024 * 1024 : 95_000_000)

bytes.set(fixture)

if (!image) {
  const d = new DataView(bytes.buffer)
  let p = fixture.length

  if (mode === "metadata") {
    const size = 16 * 1024 * 1024
    d.setUint32(p, size)
    bytes.set(new TextEncoder().encode("meta"), p + 4)
    d.setUint32(p + 8, size - 8)
    bytes.set(new TextEncoder().encode("free"), p + 12)
    p += size
  }

  d.setUint32(p, bytes.length - p)
  bytes.set(new TextEncoder().encode("mdat"), p + 4)
}

let received = 0
const before = process.cpuUsage()
const start = performance.now()

if (image) received = stripImageLocation(bytes, "image/jpeg").length
else {
  let p = 0

  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (p === bytes.length) {
        controller.close()

        return
      }

      const end = Math.min(p + 64 * 1024, bytes.length)
      controller.enqueue(bytes.subarray(p, end))
      p = end
    },
  })

  await source.pipeThrough(stripVideoLocation()).pipeTo(new WritableStream({ write(chunk) { received += chunk.length } }))
}

const cpu = process.cpuUsage(before)
const result = { runtime: `Bun ${Bun.version}, not workerd`, mode, bytes: bytes.length, received, wallMs: performance.now() - start, cpuMs: (cpu.user + cpu.system) / 1000 }

if (received !== bytes.length) throw new Error("Stream length changed")

mkdirSync(new URL("results/location/", import.meta.url), { recursive: true })

await Bun.write(new URL(`results/location/cpu-${mode}.json`, import.meta.url), JSON.stringify(result, null, 2))

console.log(JSON.stringify(result))
