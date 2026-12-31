/**
 * An agent with no public URL for its file asks for an upload link (create_media_upload) and sends the raw file to it; several public
 * links are fetched in one call (upload_media_from_urls). Transcripts go to e2e/results/tiktok-fixes/.
 *
 * Failure modes guarded against:
 * - the link needs an Authorization header or cookie (an agent's shell has the link, not the key), or opens another workspace's storage
 * - an altered, truncated or foreign link stores a file or answers anything but 404; an expired one still works
 * - the link skips the upload rules: a non-image, an image over 20 MB or a video with no size headers is stored
 * - the link is logged or echoed back in an error
 * - the stored file is not what was sent, or not the one get_media returns
 * - the tool's answer claims the link is one-time (it is stateless: it expires, and may be used for several files until then)
 * - upload_media_from_urls answers in another order than it was given, one bad link fails the rest, or it takes more than 10 links
 * - the per-item results hide why a link failed, or a failed link counts as stored
 * - REST, MCP and the CLI disagree, or a new endpoint has no parity decision
 * - `postjr media upload-urls` answers other ids, another order or other per-item error codes than MCP for the same links, drops a link, or exits non-zero because one link failed
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Media } from "../../packages/domain/src/api.ts"
import { LANDSCAPE_PNG, LOCATION_PNG, SQUARE_JPG } from "../fixtures.ts"
import { CreatedKey, expect, FAKE, json, runCli, setTimings, SIGNED_OUT, test, unique } from "../support.ts"

const PROOF = fileURLToPath(new URL("../results/tiktok-fixes/", import.meta.url))
const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })
const Link = Schema.Struct({ uploadUrl: Schema.String, expiresAt: Schema.Finite })
const BatchResult = Schema.Struct({ results: Schema.Array(Schema.Struct({ index: Schema.Finite, media: Schema.optional(Media), error: Schema.optional(Schema.Struct({ code: Schema.String, message: Schema.String })) })) })

test("an upload link takes a raw file with no credentials, for a few minutes, and nothing else", async ({ request, baseURL, playwright }) => {
  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("upload link") } }), CreatedKey)
  const client = new Client({ name: "e2e", version: "1" })

  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  const call = async (name: string, args: NonNullable<Parameters<Client["callTool"]>[0]["arguments"]>) => {
    const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name, arguments: args }))

    return { isError: Boolean(result.isError), text: result.content[0]!.text }
  }

  const before = Date.now()
  const created = await call("create_media_upload", {})

  expect(created.isError, created.text).toBe(false)

  const link = Schema.decodeSync(Schema.fromJsonString(Link))(created.text)

  expect(link.expiresAt).toBeGreaterThan(before + 9 * 60_000)
  expect(link.expiresAt).toBeLessThanOrEqual(Date.now() + 10 * 60_000)
  expect(new URL(link.uploadUrl).origin).toBe(new URL(baseURL!).origin)

  // The agent's shell has the link and nothing else: no key, no cookie.
  const bare = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })
  const sent = await bare.post(link.uploadUrl, { data: LANDSCAPE_PNG, headers: { "content-type": "image/png" } })

  expect(sent.status(), await sent.text()).toBe(200)

  const media = await json(sent, Media)
  const read = Schema.decodeSync(Schema.fromJsonString(Media))((await call("get_media", { id: media.id })).text)

  expect(media).toMatchObject({ kind: "image", mime: "image/png", bytes: LANDSCAPE_PNG.length })
  expect(read).toEqual(media)
  expect((await (await request.get(media.url)).body()).length).toBe(media.bytes)

  // The link is for the workspace that made it: the file is in that workspace, and the link may carry more than one file until it expires.
  const second = await json(await bare.post(link.uploadUrl, { data: SQUARE_JPG, headers: { "content-type": "image/jpeg" } }), Media)

  expect(second.id).not.toBe(media.id)

  // Anything that is not a file PostJr takes is refused by the upload rules, and says nothing about the link.
  const text = await bare.post(link.uploadUrl, { data: "not an image", headers: { "content-type": "text/plain" } })

  expect(text.ok()).toBe(false)
  expect(await text.text()).not.toContain(new URL(link.uploadUrl).pathname)
  const noSizes = await bare.post(link.uploadUrl, { data: Buffer.from("x"), headers: { "content-type": "video/mp4" } })

  expect(noSizes.ok()).toBe(false)

  // An altered, cut or invented link is a plain 404 and stores nothing.
  const { pathname } = new URL(link.uploadUrl)
  const flip = (s: string) => s.slice(0, -2) + (s.at(-2) === "A" ? "B" : "A") + s.slice(-1)

  const bad = [
    flip(pathname),
    pathname.slice(0, -10),
    pathname.replace(/[^/]+$/, "x".repeat(60)),
    pathname.replace(/[^/]+$/, ""),
  ]

  const refusals = await Promise.all(bad.map(async (path) => (await bare.post(path, { data: LOCATION_PNG, headers: { "content-type": "image/png" } })).status()))

  expect(refusals).toEqual([404, 404, 404, 404])
  expect((await bare.get(pathname)).status()).toBeGreaterThanOrEqual(400)

  // The link ends: a short life, set for this workspace only, shows an expired link is a 404 too.
  await setTimings(request, { uploadLinkTtlMs: 1_500 })

  const brief = Schema.decodeSync(Schema.fromJsonString(Link))((await call("create_media_upload", {})).text)

  expect(brief.expiresAt - Date.now()).toBeLessThanOrEqual(1_500)
  await expect.poll(async () => (await bare.post(brief.uploadUrl, { data: LOCATION_PNG, headers: { "content-type": "image/png" } })).status(), { timeout: 15_000 }).toBe(404)
  await setTimings(request, {})

  const tools = await client.listTools()
  const description = tools.tools.find((t) => t.name === "create_media_upload")!.description!

  expect(description).toContain("not one-time")
  expect(description).toContain("10 minutes")

  mkdirSync(PROOF, { recursive: true })

  writeFileSync(
    `${PROOF}create-media-upload.json`,
    JSON.stringify(
      {
        create_media_upload: { arguments: {}, result: { uploadUrl: `${new URL(link.uploadUrl).origin}/…(sealed, ${link.uploadUrl.length} characters)`, expiresInSeconds: Math.round((link.expiresAt - before) / 1000) } },
        postWithoutCredentials: { status: sent.status(), media },
        get_media: read,
        secondFileOnSameLink: { id: second.id, mime: second.mime },
        refused: { notAnImage: text.status(), videoWithoutSizes: noSizes.status(), alteredOrInventedLinks: refusals },
        expiredLink: 404,
        toolDescription: description,
      },
      null,
      2,
    ),
  )

  await bare.dispose()
  await client.close()
})

test("upload_media_from_urls stores up to ten links in order and answers each one", async ({ request, baseURL }) => {
  const key = await json(await request.post("/v1/api-keys", { data: { name: unique("from urls") } }), CreatedKey)
  const client = new Client({ name: "e2e", version: "1" })

  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  const call = async (args: NonNullable<Parameters<Client["callTool"]>[0]["arguments"]>) => {
    const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name: "upload_media_from_urls", arguments: args }))

    return { isError: Boolean(result.isError), text: result.content[0]!.text }
  }

  const remote = (path: string) => `${FAKE()}/__url/${path}`
  const urls = [remote("jpeg"), remote("png"), remote("no-such-file"), "http://example.com/plain-http.png", remote("jpeg")]
  const answered = await call({ urls })

  expect(answered.isError, answered.text).toBe(false)

  const { results } = Schema.decodeSync(Schema.fromJsonString(BatchResult))(answered.text)

  expect(results.map((r) => r.index)).toEqual([0, 1, 2, 3, 4])
  expect(results[0]!.media).toMatchObject({ kind: "image", mime: "image/jpeg" })
  expect(results[1]!.media).toMatchObject({ kind: "image", mime: "image/png" })
  // One bad link does not fail the others, and says why.
  expect(results[2]!.media).toBeUndefined()
  expect(results[2]!.error!.code).toBe("Invalid")
  expect(results[3]!.error!.code).toBe("Invalid")
  // The same file twice is the same asset.
  expect(results[4]!.media!.id).toBe(results[0]!.media!.id)

  // REST answers the same.
  const rest = await json(await request.post("/v1/media/from-urls", { data: { urls: [remote("jpeg")] } }), BatchResult)

  expect(rest.results[0]!.media!.id).toBe(results[0]!.media!.id)

  // The CLI answers the same ids, order and per-item errors as MCP.
  const viaCli = await runCli(["media", "upload-urls", ...urls], { JPOST_URL: baseURL!, JPOST_API_KEY: key.key, JPOST_CONFIG: `${test.info().outputDir}/absent.json` })

  expect(viaCli.code, viaCli.stderr).toBe(0)

  const cliResults = Schema.decodeUnknownSync(BatchResult)(JSON.parse(viaCli.stdout)).results

  expect(cliResults).toEqual(results)
  expect(cliResults.map((r) => r.error?.code ?? "stored")).toEqual(["stored", "stored", "Invalid", "Invalid", "stored"])

  // More than ten is refused whole; none is empty.
  expect((await call({ urls: Array.from({ length: 11 }, () => remote("jpeg")) })).isError).toBe(true)
  expect((await call({ urls: [] })).isError).toBe(true)
  expect((await request.post("/v1/media/from-urls", { data: { urls: Array.from({ length: 11 }, () => remote("jpeg")) } })).status()).toBeGreaterThanOrEqual(400)

  mkdirSync(PROOF, { recursive: true })
  writeFileSync(`${PROOF}upload-media-from-urls.json`, JSON.stringify({ arguments: { urls }, result: JSON.parse(answered.text) }, null, 2))
  await client.close()
})
