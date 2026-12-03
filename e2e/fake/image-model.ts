import { deflateSync } from "node:zlib"
import { Schema } from "effect"
import type { ReceiptEntry } from "./meta.ts"

const Input = Schema.Struct({ model: Schema.String, prompt: Schema.String, width: Schema.Finite, height: Schema.Finite, workspaceId: Schema.String })

/** A solid PNG: models answer PNGs here, so the Worker's re-encoding to JPEG is what a spec sees. */
const solidPng = (width: number, height: number, [r, g, b]: readonly [number, number, number]) => {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(12 + data.length)

    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(Bun.hash.crc32(body), 8 + data.length)

    return out
  }

  const header = Buffer.alloc(13)

  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.alloc(1 + width * 3)

  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3)

  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk("IEND", Buffer.alloc(0))])
}

/**
 * The image models (Workers AI and Gemini) as one fake: POST /generate-image {model, prompt, width, height, workspaceId} answers a PNG
 * whose colour follows the prompt and the call's number, so no two answers are the same bytes (the Worker stores an image once per
 * workspace by its bytes, and a slideshow needs different pictures). FLUX.1 schnell answers a square, as the real model does, to
 * keep the crop to the aspect in play. A prompt containing FAIL-MODEL is answered 503, once the call is receipted. A prompt
 * containing HOLD-MODEL is parked after its receipt until `release`, so a spec can look at the tile while it generates.
 */
export const imageModelFake = (deps: { readonly receipt: (entry: ReceiptEntry) => void }) => {
  let calls = 0
  let gate = Promise.withResolvers<void>()

  const call = async (req: Request, url: URL) => {
    const input = Schema.decodeUnknownSync(Input)(await req.json())
    const status = input.prompt.includes("FAIL-MODEL") ? 503 : 200

    deps.receipt({ method: req.method, path: url.pathname, model: input.model, prompt: input.prompt, width: input.width, height: input.height, workspaceId: input.workspaceId, status })

    if (status !== 200) return Response.json({ error: "model_unavailable" }, { status })

    if (input.prompt.includes("HOLD-MODEL")) await gate.promise
    const n = ++calls
    const hash = Bun.hash.crc32(`${input.prompt}${n}`)
    const [width, height] = input.model === "flux-schnell" ? [512, 512] : [input.width, input.height]

    return new Response(solidPng(width, height, [hash & 255, (hash >> 8) & 255, (hash >> 16) & 255]), { headers: { "content-type": "image/png" } })
  }

  const release = () => {
    gate.resolve()
    gate = Promise.withResolvers<void>()
  }

  return { call, release }
}
