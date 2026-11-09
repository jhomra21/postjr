/**
 * An image upload is capped while its body streams in, so the size limit does
 * not depend on a Content-Length header the client may leave out.
 *
 * Failure modes guarded against:
 * - a chunked upload with no Content-Length is buffered whole before its size is checked, so one request can hold
 *   far more than the 20 MB limit in the Worker's memory (here the server keeps reading long after the limit)
 * - a streamed upload over the limit is accepted, or answered with a defect (500) instead of 413
 * - a streamed upload under the limit is refused, or stored differently from one sent with a length
 */
import { readFileSync } from "node:fs"
import { Media } from "@j-post/domain/api"
import { CreatedKey, expect, json, test, unique } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/landscape.png", import.meta.url))
const MB = 1024 * 1024

/** Sends a body with no Content-Length (chunked), pulling `chunks` pieces of `size` bytes as the server reads. Counts the pieces the server asked for. */
const streamed = async (baseURL: string, key: string, chunks: number, size: number, first?: Uint8Array) => {
  let pulled = 0

  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= chunks) return controller.close()
      controller.enqueue(pulled === 0 && first ? first : new Uint8Array(size))
      pulled += 1
    },
  })

  // Node's fetch needs duplex for a streamed body; the DOM typings do not know it.
  const init: RequestInit & { duplex: "half" } = { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "image/png" }, body, duplex: "half" }
  // A server that stops reading may also close the connection under a client still writing, which fetch reports as a failure.
  const response = await fetch(`${baseURL}/v1/media`, init).catch(() => null)

  return { response, pulled: () => pulled }
}

test("an image streamed without a Content-Length is stopped at the limit, and one under it is stored", async ({ request, baseURL }) => {
  const { key } = await json(await request.post("/v1/api-keys", { data: { name: unique("upload-limit") } }), CreatedKey)

  const over = await streamed(baseURL!, key, 400, MB)
  expect(over.response?.status ?? 413).toBe(413)
  // The server stopped reading near the limit; a buffered body would have taken all 400 MB.
  expect(over.pulled()).toBeLessThan(80)

  const fits = await streamed(baseURL!, key, 1, PNG.length, new Uint8Array(PNG))
  expect(fits.response?.status).toBe(200)
  expect((await json(fits.response!, Media)).bytes).toBe(PNG.length)

  // With a length, the header refuses it before any byte is read.
  const declared = await request.post("/v1/media", { data: Buffer.alloc(21 * MB), headers: { "content-type": "image/png" } })
  expect(declared.status()).toBe(413)
})
