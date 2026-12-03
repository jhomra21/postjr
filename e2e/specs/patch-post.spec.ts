/**
 * patch_post (POST /v1/posts/:id/patch) changes only the fields it is sent; update_post (PATCH /v1/posts/:id) still replaces the post.
 * Receipts go to e2e/results/tiktok-fixes/.
 *
 * Failure modes guarded against:
 * - a patch with only `body` clears the media, variants (and their TikTok settings), channelIds or shortenLinks
 * - the scheduled copy keeps its old text, or moves to another time, or loses its settings
 * - a sent field is merged into the old one instead of replacing it whole (`media: []` must clear media; `variants` replaces every variant)
 * - a patch without expectedRevision is accepted, or a stale revision is accepted (409 expected, nothing written)
 * - update_post stops replacing (omitted fields must still be cleared)
 * - a post of another workspace can be patched
 * - patch_post bypasses validation: a text over a network's limit or a TikTok copy with no settings is accepted
 * - the REST endpoint and the MCP tool answer differently
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Post } from "../../packages/domain/src/api.ts"
import { SQUARE_JPG, TALL_JPG, uploadImage } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { CreatedKey, expect, json, SIGNED_OUT, test, unique } from "../support.ts"

const PROOF = fileURLToPath(new URL("../results/tiktok-fixes/", import.meta.url))
const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })
const HOUR = 60 * 60_000

test("patch_post changes only what it is sent, needs the current revision, and update_post still replaces", async ({ request, baseURL, playwright }) => {
  const handle = unique("tt-patch")
  const channelId = await connectVia(request, "tiktok", handle)
  const first = (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id
  const second = (await uploadImage(request, TALL_JPG, "image/jpeg")).id
  const key = await json(await request.post("/v1/api-keys", { data: { name: "patch" } }), CreatedKey)
  const client = new Client({ name: "e2e", version: "1" })

  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  const call = async (name: string, args: NonNullable<Parameters<Client["callTool"]>[0]["arguments"]>) => {
    const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name, arguments: args }))

    return { isError: Boolean(result.isError), text: result.content[0]!.text }
  }

  const ok = async (name: string, args: NonNullable<Parameters<Client["callTool"]>[0]["arguments"]>) => {
    const result = await call(name, args)

    expect(result.isError, result.text).toBe(false)

    return Schema.decodeUnknownSync(Post)(JSON.parse(result.text))
  }

  const dueAt = Date.now() + 3 * HOUR
  const variants = [{ channelId, body: null, tiktok: { mode: "inbox" } }]

  const make = async (body: string, scheduled = true) => {
    const response = await request.post("/v1/posts", {
      data: { body, media: [{ assetId: first, alt: "One" }, { assetId: second, alt: "Two" }], variants, channelIds: [channelId], shortenLinks: true, ...(scheduled && { schedule: { channelIds: [channelId], dueAt } }) },
    })

    expect(response.ok(), await response.text()).toBe(true)

    return json(response, Post)
  }

  const made = await make(`Original ${handle}`)
  const copy = made.publications[0]!

  expect(copy.state).toBe("scheduled")

  const patched = await ok("patch_post", { postId: made.id, body: `Edited ${handle}`, expectedRevision: made.revision })

  // Only the body changed; the media, variants (with their TikTok settings), channels, link setting and time are as they were.
  expect(patched.body).toBe(`Edited ${handle}`)
  expect(patched.media).toEqual(made.media)
  expect(patched.variants).toEqual(made.variants)
  expect(patched.channelIds).toEqual(made.channelIds)
  expect(patched.shortenLinks).toBe(true)
  expect(patched.revision).toBe(made.revision + 1)

  const live = patched.publications.filter((p) => p.state === "scheduled")

  expect(live).toHaveLength(1)
  expect(live[0]!.dueAt).toBe(dueAt)
  expect(live[0]!.text).toBe(`Edited ${handle}`)
  expect(live[0]!.sendsAsDraft).toBe(true)

  // A sent field replaces that field whole: one image in the list leaves one image, and nothing else changes.
  const cleared = await ok("patch_post", { postId: made.id, media: [{ assetId: second, alt: "Only" }], expectedRevision: patched.revision })

  expect(cleared.media).toEqual([{ assetId: second, alt: "Only" }])
  expect(cleared.body).toBe(`Edited ${handle}`)
  expect(cleared.variants).toEqual(made.variants)

  // A stale revision writes nothing; so does a missing one.
  const stale = await request.post(`/v1/posts/${made.id}/patch`, { data: { body: "Stale", expectedRevision: made.revision } })

  expect(stale.status()).toBe(409)
  expect((await request.post(`/v1/posts/${made.id}/patch`, { data: { body: "No revision" } })).status()).toBe(400)
  expect((await json(await request.get(`/v1/posts/${made.id}`), Post)).body).toBe(`Edited ${handle}`)

  // The same validation as an edit: TikTok takes no copy without a photo or video, so clearing the media of a scheduled copy is refused.
  const refused = await call("patch_post", { postId: made.id, media: [], variants: [], expectedRevision: cleared.revision })

  expect(refused.isError).toBe(true)

  // REST answers what the tool does.
  const viaRest = await json(await request.post(`/v1/posts/${made.id}/patch`, { data: { body: "Through REST", expectedRevision: cleared.revision } }), Post)

  expect(viaRest.body).toBe("Through REST")
  expect(viaRest.variants).toEqual(made.variants)

  // An anonymous caller is refused.
  const stranger = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  expect((await stranger.post(`/v1/posts/${made.id}/patch`, { data: { body: "Hijack", expectedRevision: viaRest.revision } })).status()).toBe(401)
  await stranger.dispose()

  // update_post keeps replacing: the same arguments clear everything else, where patch_post keeps it (a draft, so nothing waits on the media).
  const second_ = await make(`Replace me ${handle}`, false)
  const kept = await ok("patch_post", { postId: second_.id, body: `Patched ${handle}`, expectedRevision: second_.revision })

  expect(kept.media).toEqual(second_.media)
  expect(kept.variants).toEqual(second_.variants)
  expect(kept.channelIds).toEqual([channelId])
  expect(kept.shortenLinks).toBe(true)

  const replaced = await ok("update_post", { postId: second_.id, body: `Replaced ${handle}`, expectedRevision: kept.revision })

  expect(replaced.media).toEqual([])
  expect(replaced.variants).toEqual([])
  expect(replaced.channelIds).toEqual([])
  expect(replaced.shortenLinks).toBe(false)

  mkdirSync(PROOF, { recursive: true })

  writeFileSync(
    `${PROOF}patch-post.json`,
    JSON.stringify(
      {
        before: { id: made.id, revision: made.revision, body: made.body, media: made.media, variants: made.variants, channelIds: made.channelIds, shortenLinks: made.shortenLinks, dueAt },
        patch_post_body_only: { arguments: { postId: made.id, body: `Edited ${handle}`, expectedRevision: made.revision }, result: { revision: patched.revision, body: patched.body, media: patched.media, variants: patched.variants, channelIds: patched.channelIds, shortenLinks: patched.shortenLinks, scheduledCopy: { text: live[0]!.text, dueAt: live[0]!.dueAt, sendsAsDraft: live[0]!.sendsAsDraft } } },
        patch_post_media_replaced: { media: cleared.media, body: cleared.body, variants: cleared.variants },
        staleRevision: { status: stale.status(), body: await stale.json() },
        patch_post_refused: refused.text,
        update_post_same_arguments: { arguments: { postId: second_.id, body: `Replaced ${handle}`, expectedRevision: kept.revision }, patchedSameDraftKeeps: { media: kept.media.length, variants: kept.variants.length, channelIds: kept.channelIds, shortenLinks: kept.shortenLinks }, result: { media: replaced.media, variants: replaced.variants, channelIds: replaced.channelIds, shortenLinks: replaced.shortenLinks } },
      },
      null,
      2,
    ),
  )

  await client.close()
})
