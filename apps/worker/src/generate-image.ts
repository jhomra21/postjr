import { BadGateway, Invalid, NotFound, TooManyRequests, type GenerateImageInput } from "@postjr/domain/api"
import { TRIAL_DAYS } from "@postjr/domain/billing"
import { aspectFor, IMAGE_ASPECTS, IMAGE_MODELS, IMAGE_PROMPT_MAX, IMAGES_PER_DAY, type ImageAspect, type ImageModel } from "@postjr/domain/images"
import type { Network } from "@postjr/domain/networks"
import { Effect, Schema } from "effect"
import { ulid } from "ulid"
import { isEntitled } from "./billing.ts"
import { all, first, run } from "./db.ts"
import { env } from "./env.ts"
import { DAY_MS, secondsUntil, waitWords } from "./limits.ts"
import { type AssetRow, streamOf } from "./media.ts"
import { storeUpload } from "./media-upload.ts"

/** The models this install can run for the workspace: Gemini needs the install's key and a paid workspace. */
const modelsFor = (workspaceId: string) =>
  Effect.map(isEntitled(workspaceId), (paid) => IMAGE_MODELS.filter((m) => m.provider !== "gemini" || (Boolean(env.GEMINI_API_KEY) && paid)))

const limitFor = (paid: boolean) => (paid ? IMAGES_PER_DAY.paid : IMAGES_PER_DAY.free)

const usedIn = (workspaceId: string) =>
  first<{ used: number; oldest: number | null }>(
    "SELECT COALESCE(SUM(cost), 0) AS used, MIN(created_at) AS oldest FROM image_generation WHERE workspace_id = ?1 AND created_at > ?2",
    workspaceId, Date.now() - DAY_MS,
  ).pipe(Effect.map((row) => row!))

/** GET /media/models: what this workspace may ask for, and the day's count against its limit. */
export const imageModels = (workspaceId: string) =>
  Effect.gen(function* () {
    const models = yield* modelsFor(workspaceId)

    return { models: models.map(({ id, label }) => ({ id, label })), used: (yield* usedIn(workspaceId)).used, limit: limitFor(yield* isEntitled(workspaceId)) }
  })

const ChannelIds = Schema.fromJsonString(Schema.Array(Schema.String))

/** The accounts that decide the shape: the post's, and the ones named. Only this workspace's channels are looked at. */
const networksOf = (workspaceId: string, input: typeof GenerateImageInput.Type) =>
  Effect.gen(function* () {
    const post = input.postId === undefined ? null : yield* first<{ channel_ids_json: string }>("SELECT channel_ids_json FROM post WHERE workspace_id = ?1 AND id = ?2", workspaceId, input.postId)

    if (input.postId !== undefined && !post) return yield* new NotFound({ message: "Post not found." })
    const stored = post ? yield* Schema.decodeEffect(ChannelIds)(post.channel_ids_json).pipe(Effect.orDie) : []
    const ids = [...stored, ...(input.channelIds ?? [])]

    return (yield* all<{ network: Network }>("SELECT network FROM channel WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))", workspaceId, JSON.stringify(ids))).map((row) => row.network)
  })

/** Takes the model's place in the day's count with one statement, so calls at once cannot each pass a count read before any was written. */
const reserve = (workspaceId: string, model: ImageModel, paid: boolean) =>
  Effect.gen(function* () {
    const now = Date.now()
    const id = ulid()
    const limit = limitFor(paid)

    const taken = yield* run(
      `INSERT INTO image_generation (id, workspace_id, model, cost, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5
       WHERE (SELECT COALESCE(SUM(cost), 0) FROM image_generation WHERE workspace_id = ?2 AND created_at > ?6) + ?4 <= ?7`,
      id, workspaceId, model.id, model.weight, now, now - DAY_MS, limit,
    )

    if (taken === 1) return id
    const { oldest } = yield* usedIn(workspaceId)
    const retryAfter = secondsUntil((oldest ?? now) + DAY_MS, now)

    const message = paid
      ? `This workspace can make ${limit} images a day. Try again in ${waitWords(retryAfter)}.`
      : `Without a plan you can make ${limit} images a day. Try again in ${waitWords(retryAfter)}, or start your ${TRIAL_DAYS}-day free trial to make more.`

    return yield* new TooManyRequests({ message: `${message}${model.weight > 1 ? ` A ${model.label} image counts ${model.weight}.` : ""}`, retryAfter })
  })

const release = (id: string) => run("DELETE FROM image_generation WHERE id = ?1", id)

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

const Base64Image = Schema.Struct({ image: Schema.String })

type ImageInput = { readonly prompt: string; readonly steps: number } | { readonly multipart: { readonly body: ReadableStream | null; readonly contentType: string | null } }

// SAFETY: workers-types gives these two image models no input or output type; the answer is {image: base64} (developers.cloudflare.com/workers-ai/models).
const runImage = (name: string, input: ImageInput) => (env.AI.run as (name: string, input: ImageInput) => Promise<typeof Base64Image.Encoded>)(name, input)

const GeminiAnswer = Schema.Struct({
  candidates: Schema.optional(Schema.Array(Schema.Struct({ content: Schema.optional(Schema.Struct({ parts: Schema.optional(Schema.Array(Schema.Struct({ inlineData: Schema.optional(Schema.Struct({ data: Schema.String })) }))) })) }))),
})

/** The raw image from the model: a PNG or a JPEG, whatever it makes. */
const callModel = async (model: ImageModel, prompt: string, aspect: ImageAspect, workspaceId: string): Promise<Uint8Array<ArrayBuffer>> => {
  const { width, height } = IMAGE_ASPECTS[aspect]

  if (env.FAKE_PROVIDER_URL) {
    const response = await fetch(`${env.FAKE_PROVIDER_URL}/generate-image`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: model.id, prompt, width, height, workspaceId }),
    })

    if (!response.ok) throw new Error(`The image model answered ${response.status}.`)

    return new Uint8Array(await response.arrayBuffer())
  }

  if (model.provider === "gemini") {
    // https://ai.google.dev/api/generate-content: the image comes back as a base64 inlineData part.
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model.model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY! },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } } }),
    })

    if (!response.ok) throw new Error(`Gemini answered ${response.status}.`)
    const data = (await Schema.decodeUnknownPromise(GeminiAnswer)(await response.json())).candidates?.[0]?.content?.parts?.find((part) => part.inlineData)?.inlineData?.data

    if (!data) throw new Error("Gemini made no image.")

    return bytesOf(data)
  }

  if (model.id === "flux-klein") {
    // FLUX.2 takes multipart form fields (developers.cloudflare.com/workers-ai/models/flux-2-klein-4b).
    const form = new FormData()

    form.append("prompt", prompt)
    form.append("width", String(width))
    form.append("height", String(height))
    const encoded = new Response(form)
    const answer = await runImage(model.model, { multipart: { body: encoded.body, contentType: encoded.headers.get("content-type") } })

    return bytesOf((await Schema.decodePromise(Base64Image)(answer)).image)
  }

  // FLUX.1 schnell has no size input: it makes a square, which is cropped to the shape afterwards.
  const answer = await runImage(model.model, { prompt, steps: 4 })

  return bytesOf((await Schema.decodePromise(Base64Image)(answer)).image)
}

/** Every model's image becomes a JPEG of the aspect's exact size, cropped from the middle, so one stored shape fits every network. */
const toJpeg = async (raw: Uint8Array<ArrayBuffer>, aspect: ImageAspect) => {
  const { width, height } = IMAGE_ASPECTS[aspect]
  const output = await env.IMAGES.input(streamOf(raw)).transform({ width, height, fit: "cover" }).output({ format: "image/jpeg", quality: 90 })

  return new Uint8Array(await output.response().arrayBuffer())
}

/** Makes one image and stores it as an upload does, marked with the model and the prompt. The day's count is only spent when the file is stored. */
export const generateImage = (workspaceId: string, input: typeof GenerateImageInput.Type) =>
  Effect.gen(function* () {
    const prompt = input.prompt.trim()

    if (!prompt) return yield* new Invalid({ message: "Write a prompt for the image." })

    if (prompt.length > IMAGE_PROMPT_MAX) return yield* new Invalid({ message: `A prompt is at most ${IMAGE_PROMPT_MAX.toLocaleString("en-US")} characters.` })
    const model = IMAGE_MODELS.find((m) => m.id === input.model)!
    const paid = yield* isEntitled(workspaceId)

    if (model.provider === "gemini" && !env.GEMINI_API_KEY) return yield* new Invalid({ message: "Gemini images are not available on this install." })

    if (!(yield* modelsFor(workspaceId)).includes(model)) return yield* new Invalid({ message: "Gemini images are for workspaces on a paid plan." })
    const aspect = aspectFor(yield* networksOf(workspaceId, input))
    const reserved = yield* reserve(workspaceId, model, paid)

    const stored = yield* Effect.gen(function* () {
      const jpeg = yield* Effect.tryPromise({
        try: async () => toJpeg(await callModel(model, prompt, aspect, workspaceId), aspect),
        catch: () => new BadGateway({ message: `The ${model.label} image model did not answer. Nothing was counted.` }),
      })

      const row = yield* storeUpload(workspaceId, { headers: new Headers({ "content-type": "image/jpeg", "content-length": String(jpeg.length) }), body: streamOf(jpeg) }).pipe(
        Effect.catchTag("TooLarge", (e) => Effect.fail(new Invalid({ message: e.message }))),
      )

      return row
    }).pipe(Effect.tapError(() => release(reserved)))

    const marked = yield* first<AssetRow>(
      "UPDATE media_asset SET generated_model = coalesce(generated_model, ?1), generated_prompt = coalesce(generated_prompt, ?2) WHERE workspace_id = ?3 AND id = ?4 RETURNING *",
      model.id, prompt, workspaceId, stored.id,
    )

    return marked ?? stored
  })
