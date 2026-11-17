import { readFileSync } from "node:fs"
import { Media } from "../packages/domain/src/api.ts"
import { expect, json, type APIRequestContext, type APIResponse } from "./support.ts"

/** Bytes of a file in e2e/fixtures, for the specs that pick a file by name. */
export const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))

/** One constant per fixture file, so a spec names the file it sends. */
export const LANDSCAPE_PNG = fixture("landscape.png")
export const LOCATION_PNG = fixture("location.png")
export const LOCATION_JPG = fixture("location.jpg")
export const LOCATION_GIF = fixture("location.gif")
export const SQUARE_JPG = fixture("square.jpg")
export const TALL_JPG = fixture("tall.jpg")
export const CLIP_MP4 = fixture("clip.mp4")
export const LARGE_SQUARE_WEBM = fixture("large-square.webm")

/** Drawn photo stand-ins for the hill-climb capture (read when an audit spec asks, not by every spec that imports this file); see e2e/render-hill-climb-photos.ts. */
export const HILL_CLIMB_PHOTOS = {
  get hills() {
    return fixture("hill-climb-hills.jpg")
  },
  get desk() {
    return fixture("hill-climb-desk.jpg")
  },
  get skyline() {
    return fixture("hill-climb-skyline.jpg")
  },
  get coast() {
    return fixture("hill-climb-coast.jpg")
  },
}

/** The raw response, for specs that assert a refusal or read headers. */
export const uploadRaw = (request: APIRequestContext, data: Buffer, headers: Record<string, string>): Promise<APIResponse> =>
  // The local runtime resets the connection when a large body arrives while it is already refusing the upload (production answers
  // the 413); Playwright sends the request again on a reset, and one on the last try fails the test.
  request.post("/v1/media", { data, headers, maxRetries: 3 })

const upload = async (request: APIRequestContext, data: Buffer, headers: Record<string, string>) => {
  const response = await uploadRaw(request, data, headers)
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Media)
}

/** Uploads an image and decodes the Media it answers; fails the test on any other status. */
export const uploadImage = (request: APIRequestContext, data: Buffer, mime: string) => upload(request, data, { "content-type": mime })

/** Uploads a video with the three x-media-* headers spelled out by the caller; no defaults, so a spec that omits one is sending a malformed request on purpose through uploadRaw instead. */
export const uploadVideo = (request: APIRequestContext, data: Buffer, facts: { width: number; height: number; durationMs: number }, mime = "video/mp4") =>
  upload(request, data, {
    "content-type": mime,
    "x-media-width": String(facts.width),
    "x-media-height": String(facts.height),
    "x-media-duration-ms": String(facts.durationMs),
  })
