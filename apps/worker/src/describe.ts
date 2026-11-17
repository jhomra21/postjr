import { Invalid, NO_ALT_TEXT } from "@postjr/domain/api"
import { DESCRIBE_MAX_SIDE } from "@postjr/domain/networks"
import { Effect, Schema } from "effect"
import { run } from "./db.ts"
import { env } from "./env.ts"
import { type AssetRow, fetchObject, problem, streamOf } from "./media.ts"

const noAltText = () => new Invalid({ message: NO_ALT_TEXT })

const base64 = (bytes: Uint8Array) => {
  let binary = ""

  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))

  return btoa(binary)
}

export const MAX_FRAME_BYTES = 2 * 1024 * 1024

/**
 * The JPEG frame a describe request carries, or undefined when its body is not
 * declared image/jpeg (such a body is ignored, not refused). Checked in this
 * order, as the handler always has: declared length, actual length, JPEG magic.
 */
export const readFrame = (request: Request) =>
  Effect.gen(function* () {
    if (Number(request.headers.get("content-length")) > MAX_FRAME_BYTES) return yield* new Invalid({ message: "Description frames must be 2 MB or smaller." })

    const input = request.headers.get("content-type")?.split(";")[0] === "image/jpeg"
      ? new Uint8Array(yield* Effect.promise(() => request.arrayBuffer()))
      : undefined

    if (input && input.length > MAX_FRAME_BYTES) return yield* new Invalid({ message: "Description frames must be 2 MB or smaller." })

    if (input && (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8)) return yield* new Invalid({ message: "Send a JPEG frame." })

    return input
  })

export const describeAsset = (row: AssetRow, frame?: Uint8Array<ArrayBuffer>, language = "en") =>
  Effect.gen(function* () {
    if (row.description?.trim()) return row.description

    if (row.kind === "video" && !frame) return yield* problem("Invalid", NO_ALT_TEXT)

    const jpegInfo = yield* Effect.tryPromise({
      try: async () => env.IMAGES.info(frame ? streamOf(frame) : (await fetchObject(row.r2_key)).body),
      catch: noAltText,
    })

    if (!("width" in jpegInfo)) return yield* problem("Invalid", NO_ALT_TEXT)
    const scale = Math.min(1, DESCRIBE_MAX_SIDE / Math.max(jpegInfo.width, jpegInfo.height))
    const width = Math.max(1, Math.round(jpegInfo.width * scale))
    const height = Math.max(1, Math.round(jpegInfo.height * scale))

    // A supplied frame is a JPEG (readFrame checked its magic) that the composer already sized for the model, so resizing it again is a billed Images transformation for nothing.
    const jpeg = frame && scale === 1
      ? frame
      : yield* Effect.tryPromise({
        try: async () => {
          const input = env.IMAGES.input(frame ? streamOf(frame) : (await fetchObject(row.r2_key)).body)
          const output = await input.transform({ width, height, fit: "scale-down" }).output({ format: "image/jpeg" })

          return new Uint8Array(await output.response().arrayBuffer())
        },
        catch: noAltText,
      })

    const dimensions = { width, height }
    let alt: string

    if (env.FAKE_PROVIDER_URL) {
      alt = yield* Effect.tryPromise({
        try: async () => {
          const response = await fetch(`${env.FAKE_PROVIDER_URL}/describe`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ image: `data:image/jpeg;base64,${base64(jpeg)}`, language, assetId: row.id, workspaceId: row.workspace_id, ...dimensions }),
          })

          if (!response.ok) throw new Error("Description failed")

          return (await Schema.decodeUnknownPromise(Schema.Struct({ alt: Schema.String }))(await response.json())).alt
        },
        catch: noAltText,
      })
    } else {
      alt = yield* Effect.tryPromise({
        try: async () => {
          const result = await env.AI.run("@cf/google/gemma-4-26b-a4b-it", {
            messages: [{
              role: "user",
              content: [
                { type: "text", text: `Write one plain sentence of alt text describing what matters to someone who cannot see this image. Do not say "image of". Use ${language}. Keep it under 150 characters.` },
                { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64(jpeg)}`, detail: "low" } },
              ],
            }],
            max_completion_tokens: 100,
            chat_template_kwargs: { enable_thinking: false, clear_thinking: true },
            temperature: 0.2,
            store: false,
          })

          // SAFETY: the model answers in the OpenAI chat shape (Workers AI docs); workers-types gives the call no answer type.
          const choices = (result as { choices?: Array<{ message?: { content?: string | null } }> }).choices

          const answer = choices?.[0]?.message?.content?.trim().replace(/^["']|["']$/g, "").slice(0, 150)

          if (!answer) throw new Error("No description")

          return answer
        },
        catch: noAltText,
      })
    }

    alt = alt.trim().slice(0, 150)

    if (!alt) return yield* problem("Invalid", NO_ALT_TEXT)
    yield* run("UPDATE media_asset SET description = ?1 WHERE workspace_id = ?2 AND id = ?3", alt, row.workspace_id, row.id)

    return alt
  })
