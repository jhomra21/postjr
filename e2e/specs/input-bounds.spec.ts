/**
 * A request's free text and lists are bounded by the contract (LIMITS), so one
 * call cannot make the Worker decode, store and fan out an unbounded body. A
 * request over a bound fails to decode (400), like any other shape error.
 *
 * Failure modes guarded against:
 * - a body, a variant body or an alt text of any length is stored (a 5 MB draft is accepted)
 * - a post, a schedule or a group names any number of channels or variants, or any number of media
 * - a group or API key name is unbounded
 * - a bound is set below what a network allows: a draft of 100,000 characters, 5,000 characters of alt
 *   text or 100 channels is refused at decode instead of reaching the networks' own rules
 * - the bound is only on create: a save (PATCH) or a bulk item takes the oversized body
 * - a canvas over its 24 items is copied, sorted and hashed, or looked up in the database, before it is refused:
 *   it is refused (422) first, so an oversized canvas never reaches the replay check (409) or the asset lookup
 */
import { Invalid, Post } from "@postjr/domain/api"
import { clientId, expect, json, test } from "../support.ts"

const LIMITS = { textChars: 100_000, altChars: 5_000, media: 32, channels: 100, nameChars: 200, canvasItems: 24 }

const ids = (n: number) => Array.from({ length: n }, (_, i) => `01ARZ3NDEKTSV4RRFFQ69G5${String(i).padStart(3, "0")}`)
const refs = (n: number) => ids(n).map((assetId) => ({ assetId }))

test("text, alt text, names and lists over the contract's bounds are refused at decode", async ({ request }) => {
  const over = "x".repeat(LIMITS.textChars + 1)

  const refused = [
    request.post("/v1/posts", { data: { body: over } }),
    request.post("/v1/posts", { data: { body: "Variant", variants: [{ channelId: ids(1)[0], body: over }] } }),
    request.post("/v1/posts", { data: { body: "Alt", media: [{ assetId: ids(1)[0], alt: "x".repeat(LIMITS.altChars + 1) }] } }),
    request.post("/v1/posts", { data: { body: "Media", media: refs(LIMITS.media + 1) } }),
    request.post("/v1/posts", { data: { body: "Channels", channelIds: ids(LIMITS.channels + 1) } }),
    request.post("/v1/posts", { data: { body: "Variants", variants: ids(LIMITS.channels + 1).map((channelId) => ({ channelId, body: null })) } }),
    request.post("/v1/posts", { data: { body: "Schedule", schedule: { channelIds: ids(LIMITS.channels + 1) } } }),
    request.post("/v1/posts/bulk", { data: { posts: [{ body: over }] } }),
    request.post("/v1/groups", { data: { name: "n".repeat(LIMITS.nameChars + 1) } }),
    request.post("/v1/groups", { data: { name: "Too many", channelIds: ids(LIMITS.channels + 1) } }),
    request.post("/v1/api-keys", { data: { name: "n".repeat(LIMITS.nameChars + 1) } }),
  ]

  for (const response of await Promise.all(refused)) expect(response.status()).toBe(400)
})

test("a save over the bound is refused too, and the stored draft is untouched", async ({ request }) => {
  const created = await request.post("/v1/posts", { data: { body: "Small" } })
  expect(created.status(), await created.text()).toBe(200)
  const post = await json(created, Post)

  const saved = await request.patch(`/v1/posts/${post.id}`, { data: { body: "x".repeat(LIMITS.textChars + 1), expectedRevision: post.revision } })
  expect(saved.status()).toBe(400)
  expect(await json(await request.get(`/v1/posts/${post.id}`), Post)).toMatchObject({ body: "Small", revision: post.revision })
})

test("a canvas over its bound is refused before any replay check or asset lookup", async ({ request }) => {
  // None of these assets exist: a lookup would add "Unknown media" to the answer.
  const crowded = ids(LIMITS.canvasItems + 1).map((assetId, i) => ({ assetId, x: i, y: 0, w: 1, h: 1, z: i }))
  const only = { canvas: ["The canvas holds 24 items."] }
  const id = clientId()
  expect((await request.post("/v1/posts", { data: { id, body: "Small" } })).status()).toBe(200)

  // A create that reuses an id with other content is a conflict (409) once it gets that far.
  for (const response of [
    await request.post("/v1/posts", { data: { body: "Crowded", canvas: crowded } }),
    await request.post("/v1/posts", { data: { id, body: "Crowded", canvas: crowded } }),
  ]) {
    expect(response.status(), await response.text()).toBe(422)
    expect((await json(response, Invalid)).problems).toEqual(only)
  }

  const post = await json(await request.get(`/v1/posts/${id}`), Post)
  const saved = await request.patch(`/v1/posts/${id}`, { data: { body: "Crowded", canvas: crowded, expectedRevision: post.revision + 5 } })
  expect(saved.status(), await saved.text()).toBe(422)
  expect((await json(saved, Invalid)).problems).toEqual(only)
})

test("the bounds themselves are accepted: 100,000 characters of text, 5,000 of alt text, 100 channels", async ({ request }) => {
  const full = await request.post("/v1/posts", { data: { body: "x".repeat(LIMITS.textChars) } })
  expect(full.status(), await full.text()).toBe(200)
  expect((await json(full, Post)).body).toHaveLength(LIMITS.textChars)

  // Past decode, so these reach the handler, which refuses what does not exist (422).
  const alt = await request.post("/v1/posts", { data: { body: "Alt", media: [{ assetId: ids(1)[0], alt: "x".repeat(LIMITS.altChars) }] } })
  expect(alt.status()).toBe(422)
  const channels = await request.post("/v1/posts", { data: { body: "Channels", channelIds: ids(LIMITS.channels) } })
  expect(channels.status()).toBe(422)
  const media = await request.post("/v1/posts", { data: { body: "Media", media: refs(LIMITS.media) } })
  expect(media.status()).toBe(422)
})

test("the bounds are in the OpenAPI document, for clients and the MCP tools", async ({ request }) => {
  const text = await (await request.get("/v1/openapi.json")).text()

  expect(text).toContain(`"maxLength":${LIMITS.textChars}`)
  expect(text).toContain(`"maxLength":${LIMITS.altChars}`)
  expect(text).toContain(`"maxItems":${LIMITS.channels}`)
  expect(text).toContain(`"maxItems":${LIMITS.media}`)
})
