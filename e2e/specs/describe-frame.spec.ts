/**
 * Failure modes guarded against (pins today's behavior of POST /v1/media/:id/describe):
 * - A body that is not declared image/jpeg stops being ignored, or a video with no frame gets described.
 * - A declared image/jpeg body that is not a JPEG reaches the image model.
 * - An oversized frame is read, or refused with another status or message, whether it is
 *   caught by the declared length or by the actual length.
 * - The declared-length check starts reading the body, or a mismatched header slips past it.
 * - Frame validation runs before the asset lookup, so an unknown id answers 422 instead of 404.
 * - A valid frame on a video asset is refused or the model never sees it.
 */
import type { APIRequestContext } from "@playwright/test"
import http from "node:http"
import { CreatedKey, expect, FAKE, json, test, unique } from "../support.ts"
import { CLIP_MP4, LANDSCAPE_PNG, LOCATION_JPG as JPEG, uploadImage, uploadVideo } from "../fixtures.ts"

const FACTS = { width: 640, height: 360, durationMs: 3000 }
const MAX_FRAME = 2 * 1024 * 1024
const TOO_LARGE = "Description frames must be 2 MB or smaller."
const ALT = "A fake description of the image."

type Client = APIRequestContext

const describe = (request: Client, id: string, data: Buffer, headers: Record<string, string>) =>
  request.post(`/v1/media/${id}/describe`, { data, headers })

const apiKey = async (request: Client) => (await json(await request.post("/v1/api-keys", { data: { name: unique("describe-frame") } }), CreatedKey)).key

test("a non-JPEG body is ignored and the stored image is described", async ({ request }) => {
  const image = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const response = await describe(request, image.id, Buffer.from("not a frame"), { "content-type": "text/plain" })
  expect(response.status(), await response.text()).toBe(200)
  expect(await response.json()).toEqual({ alt: ALT })
  // The fake's list is shared by every worker, so pick this asset's own call by id.
  const own = (await (await request.get(`${FAKE()}/__descriptions`)).json()).descriptions.filter((d: { assetId: string }) => d.assetId === image.id)
  expect(own).toHaveLength(1)
  expect(own[0]).toMatchObject({ mime: "image/jpeg", width: 1024, height: 512, status: 200 })
})

test("a video with no JPEG frame is refused", async ({ request }) => {
  const video = await uploadVideo(request, CLIP_MP4, FACTS)
  const response = await describe(request, video.id, Buffer.from("not a frame"), { "content-type": "text/plain" })
  expect(response.status()).toBe(422)
  expect(await response.json()).toMatchObject({ message: "Every image and video needs alt text." })
})

test("an image/jpeg body that is not a JPEG is refused", async ({ request }) => {
  const image = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const response = await describe(request, image.id, Buffer.from("definitely not a jpeg"), { "content-type": "image/jpeg" })
  expect(response.status()).toBe(422)
  expect(await response.json()).toMatchObject({ message: "Send a JPEG frame." })
})

test("a declared length over 2 MiB is refused before the body is read", async ({ request, baseURL }) => {
  const image = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const key = await apiKey(request)
  const url = new URL(`/v1/media/${image.id}/describe`, baseURL)

  // Playwright's request client replaces a content-length that does not match the body, so the
  // check never sees the lie. Node's http client sends it as written: a small JPEG, declared as 2 MiB + 1.
  const { status, text } = await new Promise<{ status: number | undefined; text: string }>((resolve, reject) => {
    const req = http.request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "image/jpeg", "content-length": String(MAX_FRAME + 1) },
    }, (res) => {
      res.setEncoding("utf8")
      let text = ""
      res.on("data", (chunk: string) => { text += chunk })
      res.on("end", () => resolve({ status: res.statusCode, text }))
    })

    req.on("error", reject)
    req.write(JPEG)
    // The body is never finished: only a server that answers without reading it can reply.
  })

  expect(status, text).toBe(422)
  expect(JSON.parse(text)).toMatchObject({ message: TOO_LARGE })
})

test("a JPEG frame over 2 MiB sent without a length is refused after it is read", async ({ request, baseURL }) => {
  const image = await uploadImage(request, LANDSCAPE_PNG, "image/png")
  const key = await apiKey(request)
  // A matching content-length is answered by the declared-length check, which replies while the client
  // is still writing and so resets the connection about half the time. Chunked needs the actual-length check.
  const chunks = [Buffer.concat([JPEG, Buffer.alloc(MAX_FRAME - JPEG.length)]), Buffer.alloc(1)]

  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.shift()

      if (next) controller.enqueue(new Uint8Array(next))
      else controller.close()
    },
  })

  // Node's fetch needs duplex for a streamed body; the DOM typings do not know it.
  const init: RequestInit & { duplex: "half" } = { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "image/jpeg" }, body, duplex: "half" }
  const response = await fetch(`${baseURL}/v1/media/${image.id}/describe`, init)
  expect(response.status).toBe(422)
  expect(await response.json()).toMatchObject({ message: TOO_LARGE })
})

test("an unknown asset id answers 404 before the frame is validated", async ({ request }) => {
  const response = await describe(request, "missing-asset", Buffer.from("definitely not a jpeg"), { "content-type": "image/jpeg" })
  expect(response.status()).toBe(404)
  expect(await response.json()).toMatchObject({ message: "Media not found." })
})

test("a valid JPEG frame describes a video", async ({ request }) => {
  const video = await uploadVideo(request, CLIP_MP4, FACTS)
  const response = await describe(request, video.id, JPEG, { "content-type": "image/jpeg" })
  expect(response.status(), await response.text()).toBe(200)
  expect(await response.json()).toEqual({ alt: ALT })
})
