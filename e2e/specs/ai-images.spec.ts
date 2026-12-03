/**
 * AI image generation (docs/plans/ai-images.md, owner decisions of 2026-12-02): a prompt becomes a stored JPEG in the
 * workspace's media, through the same storeUpload path as a file. The image model is the fake network's
 * (FAKE_PROVIDER_URL/generate-image), which returns a fixed-colour PNG, so no run calls Workers AI or Gemini.
 * Receipts go to e2e/results/ai-images/.
 *
 * Failure modes, listed before the tests were written:
 * - the answer is not a JPEG (a PNG model result stored as it came), or is not 9:16 for a post that has a TikTok account, or not 4:5 for the rest
 * - generated.model / generated.prompt are missing from the media, or the prompt is cut or changed
 * - the model is asked the wrong id, the wrong prompt, or a size other than the aspect's
 * - the post's accounts are ignored (postId, channelIds), or another workspace's channel decides the shape
 * - an empty prompt, one over 2,048 characters, or an unknown model is accepted
 * - Gemini is listed or accepted without GEMINI_API_KEY, or on a workspace with no plan, or its refusal is not plain words
 * - a Gemini image counts 1 instead of 5, or the day's count leaks between workspaces
 * - the 11th image of a free workspace is made, the refusal omits when it frees up (retryAfter), or the paid limit is not 100
 * - a failed model call is counted, or leaves a media row, or answers as success
 * - calls made at once pass a count read before any of them was written (more than 10 succeed)
 * - the media list endpoint answers 404 or a media id (the static "models" path loses to /media/:id)
 * - a MCP tool description tells the model to call another tool; a signed-out call is answered
 * - a generated image on a TikTok post goes out with is_aigc false, an explicit "not AI" is overridden, or an uploaded photo is flagged
 * - three generated images of different prompts collapse into one asset (a slideshow of three needs three)
 * - the CLI's `media models` or `media generate` answers another list, shape, size or model than REST and MCP, or ignores --channel
 * - a failed `media generate` (a paid model on a free workspace, a day past the cap) exits 0, prints to stdout, or leaves the problem off stderr
 */
import { Client as McpClient, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Media, Post } from "@postjr/domain/api"
import { Schema } from "effect"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { SQUARE_JPG, uploadImage } from "../fixtures.ts"
import { instance } from "../instance.ts"
import { connectVia } from "../oauth.ts"
import { connectFake, CreatedKey, expect, FAKE, json, jsonLine, newAccount, Receipt, receiptsFile, runCli, SIGNED_OUT, signUp, test, unique, untilState, type APIRequestContext } from "../support.ts"

const PROOF = fileURLToPath(new URL("../results/ai-images/", import.meta.url))

const Generated = Schema.Struct({ ...Media.fields, generated: Schema.Struct({ model: Schema.String, prompt: Schema.String }) })
const Models = Schema.Struct({ models: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })), used: Schema.Finite, limit: Schema.Finite })
const Made = Schema.Struct({ ...Receipt.fields, model: Schema.optional(Schema.String), prompt: Schema.optional(Schema.String), width: Schema.optional(Schema.Finite), height: Schema.optional(Schema.Finite) })
const Init = Schema.Struct({ ...Receipt.fields, isAigc: Schema.optional(Schema.Boolean), photoUrls: Schema.optional(Schema.Array(Schema.String)) })

const Problem = Schema.Struct({ kind: Schema.String, status: Schema.Finite, message: Schema.String, retryAfter: Schema.optional(Schema.Finite) })

/** `postjr` against one instance with a key of its own: a script's view, config from the environment only. */
const cliFor = (base: string, key: string) => (...args: Array<string>) => runCli(args, { JPOST_URL: base, JPOST_API_KEY: key, JPOST_CONFIG: `${PROOF}absent.json` })

const save = <A>(name: string, value: A) => {
  mkdirSync(PROOF, { recursive: true })
  writeFileSync(`${PROOF}${name}.json`, JSON.stringify(value, null, 2))
}

const receipts = <S extends Schema.ConstraintDecoder<{ readonly path?: string | undefined }>>(schema: S): Array<S["Type"]> =>
  readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(schema))

const generate = (request: APIRequestContext, data: { prompt: string; model: string; postId?: string; channelIds?: Array<string> }) => request.post("/v1/media/generate", { data })

const ratio = (m: { width: number; height: number }) => m.width / m.height

/** The 9:16 and 4:5 shapes the fake was asked for. */
const NINE_SIXTEEN = 9 / 16
const FOUR_FIFTH = 4 / 5

const draftFor = async (request: APIRequestContext, channelIds: Array<string>) => {
  const response = await request.post("/v1/posts", { data: { body: unique("slides"), channelIds } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

const connectMcp = async (request: APIRequestContext, baseURL: string) => {
  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("ai images") } }), CreatedKey)
  const client = new McpClient({ name: "ai-images", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  const call = async (name: string, args: Schema.JsonObject) => {
    const result = Schema.decodeUnknownSync(Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) }))(await client.callTool({ name, arguments: args }))

    return { isError: result.isError ?? false, value: Schema.decodeSync(Schema.fromJsonString(Schema.Json))(result.content[0]!.text) }
  }

  return { client, call, close: async () => { await client.close(); await request.delete(`/v1/api-keys/${key.id}`) } }
}

test("MCP generate_image on a post with a TikTok account stores a 9:16 JPEG that says how it was made and attaches to the post", async ({ playwright, request, baseURL }) => {
  const handle = unique("ai-tt")
  const tiktok = await connectVia(request, "tiktok", handle)
  const other = await connectFake(request, unique("ai-other"))
  const post = await draftFor(request, [tiktok])
  const plain = await draftFor(request, [other.id])
  const mcp = await connectMcp(request, baseURL)

  try {
    const tools = (await mcp.client.listTools()).tools
    const tool = tools.find((t) => t.name === "generate_image")!
    expect(tool, "generate_image is listed").toBeDefined()
    expect(tool._meta).toMatchObject({ "postjr/endpoint": "media.generate" })

    for (const sibling of tools.filter((t) => t.name !== "generate_image")) expect(tool.description ?? "", `it names ${sibling.name}`).not.toContain(sibling.name)

    const prompt = "A lighthouse at dusk, flat illustration"
    const answer = await mcp.call("generate_image", { prompt, model: "flux-schnell", postId: post.id })
    expect(answer.isError, JSON.stringify(answer.value)).toBe(false)
    const media = Schema.decodeUnknownSync(Generated)(answer.value)

    expect(media.mime).toBe("image/jpeg")
    expect(media.kind).toBe("image")
    expect(ratio(media)).toBeCloseTo(NINE_SIXTEEN, 2)
    expect(media.generated).toEqual({ model: "flux-schnell", prompt })

    const stored = await (await request.get(media.url)).body()
    expect([stored[0], stored[1]]).toEqual([0xff, 0xd8])
    expect(stored.length).toBe(media.bytes)

    // Attached like any upload: the post keeps it, and the media's own facts still say generated.
    const attached = await request.post("/v1/posts", { data: { body: "With a generated picture", media: [{ assetId: media.id, alt: "A lighthouse" }] } })
    expect(attached.ok(), await attached.text()).toBe(true)
    expect((await json(attached, Post)).media[0]!.assetId).toBe(media.id)
    expect(await json(await request.get(`/v1/media/${media.id}`), Generated)).toEqual(media)

    // The same prompt for a post whose accounts take 4:5 (no TikTok) is not 9:16.
    const square = Schema.decodeUnknownSync(Generated)((await mcp.call("generate_image", { prompt, model: "flux-klein", postId: plain.id })).value)
    expect(ratio(square)).toBeCloseTo(FOUR_FIFTH, 2)
    expect(square.mime).toBe("image/jpeg")

    // No post, no accounts: 4:5. Channel ids alone decide too.
    expect(ratio(await json(await generate(request, { prompt: "No post", model: "flux-schnell" }), Generated))).toBeCloseTo(FOUR_FIFTH, 2)
    expect(ratio(await json(await generate(request, { prompt: "By channel", model: "flux-schnell", channelIds: [tiktok] }), Generated))).toBeCloseTo(NINE_SIXTEEN, 2)

    // What the model was asked.
    const asked = receipts(Made).filter((r) => r.path === "/generate-image" && r.prompt === prompt)
    expect(asked.map((r) => [r.model, r.width, r.height])).toEqual([["flux-schnell", 720, 1280], ["flux-klein", 896, 1120]])

    // Bad input is refused and nothing is made.
    // Prompts are refused in words (422); a model id the contract does not list is refused by its schema (400, no body).
    for (const [data, words] of [
      [{ prompt: "", model: "flux-schnell" }, "write a prompt"],
      [{ prompt: "   ", model: "flux-schnell" }, "write a prompt"],
      [{ prompt: "x".repeat(2049), model: "flux-schnell" }, "at most 2,048 characters"],
    ] as const) {
      const refused = await generate(request, data)
      expect(refused.status(), JSON.stringify(data).slice(0, 60)).toBe(422)
      expect(JSON.stringify(await refused.json()).toLowerCase()).toContain(words)
    }

    expect((await generate(request, { prompt: "ok", model: "not-a-model" })).status()).toBe(400)
    expect((await generate(request, { prompt: "x".repeat(2048), model: "flux-schnell" })).ok(), "2,048 characters fit").toBe(true)

    const signedOut = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })
    expect((await generate(signedOut, { prompt: "x", model: "flux-schnell" })).status()).toBe(401)
    await signedOut.dispose()

    save("mcp-generate-image", { tool: { name: tool.name, description: tool.description, endpoint: tool._meta }, answer: answer.value, square: { ratio: ratio(square), media: square }, modelAsked: asked })
  } finally {
    await mcp.close()
  }
})

test("the CLI lists the models and makes an image like REST and MCP do, with the shape the post's accounts choose", async ({ request, baseURL }) => {
  const tiktok = await connectVia(request, "tiktok", unique("ai-cli-tt"))
  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("ai images cli") } }), CreatedKey)
  const cli = cliFor(baseURL!, key.key)
  const mcp = await connectMcp(request, baseURL!)

  try {
    const listed = await cli("media", "models")
    expect(listed.code, listed.stderr).toBe(0)
    const models = JSON.parse(listed.stdout)
    expect(models).toEqual(await json(await request.get("/v1/media/models"), Models))
    expect(models).toEqual((await mcp.call("list_image_models", {})).value)

    const prompt = "A harbour at dawn from the CLI"
    const made = await cli("media", "generate", prompt, "--model", "flux-schnell", "--channel", tiktok)
    expect(made.code, made.stderr).toBe(0)
    const media = Schema.decodeUnknownSync(Generated)(JSON.parse(made.stdout))
    const viaMcp = Schema.decodeUnknownSync(Generated)((await mcp.call("generate_image", { prompt, model: "flux-schnell", channelIds: [tiktok] })).value)

    expect(media).toMatchObject({ kind: "image", mime: "image/jpeg", width: 720, height: 1280, generated: { model: "flux-schnell", prompt } })
    expect([media.kind, media.mime, media.width, media.height, media.generated]).toEqual([viaMcp.kind, viaMcp.mime, viaMcp.width, viaMcp.height, viaMcp.generated])
    expect(await json(await request.get(`/v1/media/${media.id}`), Generated)).toEqual(media)

    // Without --channel or --post the shape is 4:5, as through REST.
    const plain = await cli("media", "generate", "No accounts from the CLI", "--model", "flux-schnell")
    expect(plain.code, plain.stderr).toBe(0)
    expect(ratio(Schema.decodeUnknownSync(Generated)(JSON.parse(plain.stdout)))).toBeCloseTo(FOUR_FIFTH, 2)

    save("cli-generate-image", { models, made: media })
  } finally {
    await mcp.close()
    await request.delete(`/v1/api-keys/${key.id}`)
  }
})

test("the model list carries Gemini with the key and a paid workspace, without it when the install has no key; a Gemini image counts 5", async ({ playwright, request }) => {
  const withKey = await json(await request.get("/v1/media/models"), Models)
  expect(withKey.models.map((m) => [m.id, m.label])).toEqual([["flux-schnell", "Fast"], ["flux-klein", "Better"], ["gemini", "Gemini"]])
  expect(withKey).toMatchObject({ used: 0, limit: 100 })

  const made = await json(await generate(request, { prompt: "Text that must read: OPEN", model: "gemini" }), Generated)
  expect(made.generated.model).toBe("gemini")
  expect((await json(await request.get("/v1/media/models"), Models)).used).toBe(5)
  await generate(request, { prompt: "One more, cheap", model: "flux-schnell" })
  expect((await json(await request.get("/v1/media/models"), Models)).used).toBe(6)

  const inst = instance("ai-images-nokey", 4)
  const worker = await inst.start({ stage: `e2e-ai-nokey-${test.info().parallelIndex}`, env: { FAKE_PROVIDER_URL: FAKE(), E2E_GEMINI_API_KEY: "" } })

  try {
    const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })
    await signUp(api, inst.base, newAccount("nokey"))
    const without = await json(await api.get("/v1/media/models"), Models)
    expect(without.models.map((m) => m.id)).toEqual(["flux-schnell", "flux-klein"])

    const refused = await generate(api, { prompt: "Anything", model: "gemini" })
    expect(refused.status()).toBe(422)
    expect(JSON.stringify(await refused.json())).toContain("not available on this install")
    expect((await json(await api.get("/v1/media/models"), Models)).used, "a refusal costs nothing").toBe(0)

    save("model-list-with-key", withKey)
    save("model-list-without-key", { without, geminiAsked: await refused.json() })
    await api.dispose()
  } finally {
    await inst.stop(worker)
  }
})

test("a free workspace gets 10 images a day with the time it frees up, no Gemini, no charge for a failed call, and no more than 10 when calls arrive at once", async ({ playwright }) => {
  const inst = instance("ai-images-free", 3)
  const worker = await inst.start({ stage: `e2e-ai-free-${test.info().parallelIndex}`, env: { FAKE_PROVIDER_URL: FAKE(), E2E_STRIPE_SECRET_KEY: "sk_test_e2e", E2E_STRIPE_WEBHOOK_SECRET: "whsec_ai_images" } })

  try {
    const tenant = async (label: string) => {
      const api = await playwright.request.newContext({ baseURL: inst.base, storageState: SIGNED_OUT })
      await signUp(api, inst.base, newAccount(label))

      return api
    }

    const api = await tenant("free")
    const models = await json(await api.get("/v1/media/models"), Models)
    expect(models.models.map((m) => m.id), "Gemini is for paid workspaces").toEqual(["flux-schnell", "flux-klein"])
    expect(models).toMatchObject({ used: 0, limit: 10 })

    const gemini = await generate(api, { prompt: "Gemini on a free plan", model: "gemini" })
    expect(gemini.status()).toBe(422)
    expect(JSON.stringify(await gemini.json())).toContain("paid plan")

    // A model that fails answers an error, is not counted, and stores nothing.
    const failed = await generate(api, { prompt: "FAIL-MODEL please", model: "flux-schnell" })
    expect(failed.status()).toBe(502)
    expect((await json(await api.get("/v1/media/models"), Models)).used).toBe(0)

    for (let i = 1; i <= 10; i++) expect((await generate(api, { prompt: `Picture ${i}`, model: i % 2 ? "flux-schnell" : "flux-klein" })).ok(), `image ${i}`).toBe(true)

    const eleventh = await generate(api, { prompt: "Picture 11", model: "flux-schnell" })
    expect(eleventh.status()).toBe(429)
    const refusal = await eleventh.json()
    expect(refusal._tag).toBe("TooManyRequests")
    expect(refusal.retryAfter).toEqual(expect.any(Number))
    expect(refusal.retryAfter).toBeGreaterThan(23 * 3600)
    expect(refusal.retryAfter).toBeLessThanOrEqual(24 * 3600)
    expect(refusal.message).toMatch(/10 images/)
    expect(refusal.message).toMatch(/Try again in \d+ hours?/)
    expect((await json(await api.get("/v1/media/models"), Models)).used).toBe(10)

    // The CLI carries both refusals on stderr only, with a non-zero exit.
    const key = await json(await api.post("/v1/api-keys", { data: { name: unique("ai images free") } }), CreatedKey)
    const cli = cliFor(inst.base, key.key)
    const capped = await cli("media", "generate", "Picture 12", "--model", "flux-schnell")
    const paid = await cli("media", "generate", "Gemini from the CLI", "--model", "gemini")

    for (const run of [capped, paid]) {
      expect(run.code).toBe(1)
      expect(run.stdout).toBe("")
    }

    const cappedProblem = jsonLine(Problem)(capped.stderr)
    expect(cappedProblem).toMatchObject({ kind: "api", status: 429 })
    expect(cappedProblem.retryAfter).toBeGreaterThan(23 * 3600)
    expect(cappedProblem.message).toMatch(/10 images/)
    expect(jsonLine(Problem)(paid.stderr)).toMatchObject({ kind: "api", status: 422 })
    expect(paid.stderr).toContain("paid plan")

    // Another workspace is not held back by this one.
    const second = await tenant("free-two")
    expect((await generate(second, { prompt: "Mine", model: "flux-schnell" })).ok()).toBe(true)

    // Twelve calls at once: ten pass.
    const racer = await tenant("free-race")
    const statuses = (await Promise.all(Array.from({ length: 12 }, (_, i) => generate(racer, { prompt: `Race ${i}`, model: "flux-schnell" })))).map((r) => r.status())
    expect(statuses.filter((s) => s === 200)).toHaveLength(10)
    expect(statuses.filter((s) => s === 429)).toHaveLength(2)

    save("cap-refusal", { limit: models.limit, eleventhStatus: eleventh.status(), refusal, concurrentStatuses: statuses })
    await Promise.all([api.dispose(), second.dispose(), racer.dispose()])
  } finally {
    await inst.stop(worker)
  }
})

test("a slideshow of three generated images goes to TikTok with is_aigc true, unless the person turned the label off, and an uploaded photo is not flagged", async ({ request }) => {
  const send = async (handle: string, ids: ReadonlyArray<string>, tiktok: { privacy: string; aiGenerated?: boolean }) => {
    const channelId = await connectVia(request, "tiktok", handle)

    const response = await request.post("/v1/posts", {
      data: { body: "Slides", media: ids.map((assetId) => ({ assetId, alt: "A generated slide" })), variants: [{ channelId, body: null, tiktok }], schedule: { channelIds: [channelId] } },
    })

    expect(response.ok(), await response.text()).toBe(true)
    await untilState(request, (await json(response, Post)).publications[0]!.id, ["published"], 30_000)

    return receipts(Init).find((r) => r.handle === handle && r.path === "/tiktok/init" && r.status === 200)!
  }

  const slides = []

  for (const scene of ["a harbour", "a market", "a night train"]) slides.push(await json(await generate(request, { prompt: `Slide: ${scene}`, model: "flux-schnell", channelIds: [] }), Generated))
  expect(new Set(slides.map((s) => s.id)).size, "three prompts, three assets").toBe(3)
  const uploaded = await uploadImage(request, SQUARE_JPG, "image/jpeg")

  const ids = slides.map((s) => s.id)
  const byDefault = await send(unique("aigc-default"), ids, { privacy: "SELF_ONLY" })
  const off = await send(unique("aigc-off"), ids, { privacy: "SELF_ONLY", aiGenerated: false })
  const plain = await send(unique("aigc-upload"), [uploaded.id], { privacy: "SELF_ONLY" })

  expect(byDefault.photoUrls).toHaveLength(3)
  expect(byDefault.isAigc).toBe(true)
  expect(off.isAigc).toBe(false)
  expect(plain.isAigc).toBe(false)

  save("tiktok-aigc", { slideshowDefault: { photos: byDefault.photoUrls?.length, is_aigc: byDefault.isAigc }, labelTurnedOff: { is_aigc: off.isAigc }, uploadedPhoto: { is_aigc: plain.isAigc }, initReceipt: byDefault })
})
