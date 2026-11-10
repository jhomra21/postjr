import { readFileSync } from "node:fs"
import { videoFactsFixture } from "../video-facts-fixtures.ts"
import { locationVideo } from "../location-video-fixtures.ts"

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url))
const JPEG = fixture("square.jpg")
const PNG = fixture("location.png")
const MP4 = fixture("clip.mp4")
const IMAGE_MAX = 20 * 1024 * 1024
const VIDEO_MAX = 95_000_000

/** Adversarial origins for media-from-url.spec.ts. No real network or user content. */
export const mediaUrl = (url: URL) => {
  const name = url.pathname.slice("/__url/".length)

  if (name.startsWith("facts/")) return new Response(videoFactsFixture(name.slice(6)))

  if (name === "dedupe-ai" || name === "dedupe-empty") return new Response(Buffer.concat([JPEG, Buffer.from(name)]))

  if (name.startsWith("agent-bench/")) return new Response(Buffer.concat([JPEG, Buffer.from(name)]))

  if (name === "tail-video" || name === "large-header-video") return new Response(locationVideo(name === "tail-video" ? "tail" : "large"))

  if (name === "video-no-length") return new Response(new ReadableStream({
    start(controller) { controller.enqueue(MP4); controller.close() },
  }))

  if (name === "jpeg") return new Response(JPEG, { headers: { "content-type": "text/html" } })

  if (name === "png") return new Response(PNG, { headers: { "content-type": "application/octet-stream" } })

  if (name === "mp4") return new Response(MP4, { headers: { "content-type": "image/jpeg" } })

  if (name === "html.jpg") return new Response("<html>private fetched body marker</html>", { headers: { "content-type": "image/jpeg" } })

  if (name === "svg") return new Response("<svg xmlns='http://www.w3.org/2000/svg'/>", { headers: { "content-type": "image/png" } })

  if (name === "pdf") return new Response("%PDF-1.7 private fetched body marker", { headers: { "content-type": "video/mp4" } })

  if (name === "broken-image") return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0]))

  if (name === "broken-video") return new Response(new TextEncoder().encode("\0\0\0\x10ftypisom\0\0\0\0"))

  if (name === "error") return new Response("private fetched body marker", { status: 500 })

  if (name.startsWith("redirect/")) {
    const count = Number(name.split("/")[1])

    return Response.redirect(new URL(count <= 1 ? "/__url/jpeg" : `/__url/redirect/${count - 1}`, url), 302)
  }

  if (name === "private-redirect") return Response.redirect("http://127.0.0.1/", 302)

  if (name === "credential-redirect") return new Response(null, { status: 302, headers: { location: "https://user:pass@example.com/image" } })

  if (name === "missing-location") return new Response(null, { status: 302 })

  if (name === "port-redirect") return Response.redirect("https://example.com:8443/image", 302)

  if (name === "scheme-redirect") return new Response(null, { status: 302, headers: { location: "file:///etc/passwd" } })

  if (name === "slow-headers" || name.startsWith("slow-redirect/")) {
    // Bun.sleep is a single fake-origin delay, not polling; it settles even if the client leaves.
    return Bun.sleep(name === "slow-headers" ? 7500 : 2500).then(() => {
      if (name === "slow-headers") return new Response(JPEG)
      const count = Number(name.split("/")[1])

      return Response.redirect(new URL(count <= 1 ? "/__url/slow" : `/__url/slow-redirect/${count - 1}`, url), 302)
    })
  }

  if (name === "slow") {
    // One controllable delay models a slow origin. Cancellation clears the timer deterministically.
    let timer: ReturnType<typeof setTimeout> | undefined

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(JPEG.subarray(0, 16))
        timer = setTimeout(() => { controller.enqueue(JPEG.subarray(16)); controller.close() }, 7500)
      },
      cancel() { clearTimeout(timer) },
    })

    return new Response(body)
  }

  if (name.startsWith("large-") || name.endsWith("-limit")) {
    const video = name.includes("video")
    const limit = video ? VIDEO_MAX : IMAGE_MAX
    const size = limit + (name.endsWith("-limit") ? 0 : 1)
    const prefix = video ? MP4 : JPEG

    // Bun sends ReadableStream responses chunked. A byte body gives these cases
    // a real Content-Length; only the fake origin allocates the large fixture.
    if (name.endsWith("-length") || name === "video-limit") {
      const bytes = Buffer.alloc(size)
      bytes.set(prefix)

      if (video) {
        bytes.writeUInt32BE(size - MP4.length, MP4.length)
        bytes.write("free", MP4.length + 4)
      }

      return new Response(bytes)
    }

    let written = 0

    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = new Uint8Array(Math.min(64 * 1024, size - written))

        if (written < prefix.length) chunk.set(prefix.subarray(written, written + chunk.length))

        if (video && written <= MP4.length && written + chunk.length >= MP4.length + 8) {
          const tail = MP4.length - written
          const view = new DataView(chunk.buffer)
          view.setUint32(tail, size - MP4.length)
          chunk.set(new TextEncoder().encode("free"), tail + 4)
        }

        written += chunk.length
        controller.enqueue(chunk)

        if (written === size) controller.close()
      },
    })

    return new Response(body)
  }

  return new Response("missing", { status: 404 })
}
