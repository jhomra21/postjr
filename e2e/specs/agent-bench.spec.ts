import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { BulkCreateBriefResult, Channel, Media, PostBrief, WaitForPublicationsBrief } from "../../packages/domain/src/api.ts"
import { execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { expect, test } from "../support.ts"
import { clientId, connectFake, CreatedKey, FAKE, fakePosts, json, unique } from "../support.ts"

type Measure = { requests: number; requestBytes: number; responseBytes: number }

const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })

const CheckResult = Schema.Struct({
  channels: Schema.Array(Schema.Struct({ length: Schema.Finite })),
  problems: Schema.Record(Schema.String, Schema.Array(Schema.String)),
})

interface TaskResult {
  readonly postId?: string
  readonly posts?: number
  readonly rule?: string
  readonly states?: ReadonlyArray<string>
}

interface TaskRow {
  readonly name: string
  readonly calls: number
  readonly requestBytes: number
  readonly responseBytes: number
  readonly approxTokens: number
  readonly wallMs: number
  readonly result: TaskResult
}

type JsonInput = string | number | boolean | null | ReadonlyArray<JsonInput> | { readonly [key: string]: JsonInput }

type ToolArguments = { readonly [key: string]: JsonInput }

class ActiveMeasure {
  measure: Measure | undefined
}

const timed = async <A>(measure: Measure, run: () => Promise<A>) => {
  const start = performance.now()
  const value = await run()

  return { value, wallMs: Math.round(performance.now() - start), measure: { ...measure } }
}

test("measure representative agent work over MCP", async ({ request, baseURL }) => {
  test.setTimeout(120_000)
  const handles = Array.from({ length: 3 }, (_, i) => unique(`bench-${i}`))
  const channels = await Promise.all(handles.map((handle) => connectFake(request, handle)))
  const key = await json(await request.post("/v1/api-keys", { data: { name: "agent benchmark" } }), CreatedKey)

  // Count the actual MCP HTTP bodies, not SDK object sizes. The harness is
  // serial for this spec, so the temporary fetch wrapper has one owner.
  const originalFetch = globalThis.fetch
  const current = new ActiveMeasure()

  const measuredFetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    const outgoing = new Request(input, init)
    const measure = current.measure
    const body = measure && outgoing.url.includes("/mcp") ? await outgoing.clone().text() : ""
    const response = await originalFetch(outgoing)

    if (measure && outgoing.url.includes("/mcp")) {
      measure.requests += 1
      measure.requestBytes += new TextEncoder().encode(body).byteLength
      measure.responseBytes += new TextEncoder().encode(await response.clone().text()).byteLength
    }

    return response
  }, { preconnect: originalFetch.preconnect })

  globalThis.fetch = measuredFetch

  const client = new Client({ name: "agent-bench", version: "1" })
  const tasks: Array<TaskRow> = []
  const newMeasure = (): Measure => ({ requests: 0, requestBytes: 0, responseBytes: 0 })

  const call = async <S extends Schema.ConstraintDecoder<unknown>>(
    name: string,
    args: ToolArguments,
    schema: S,
  ): Promise<S["Type"]> => {
    const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name, arguments: args }))

    if (result.isError) throw new Error(`${name}: ${result.content[0]?.text}`)

    return Schema.decodeUnknownSync(schema)(JSON.parse(result.content[0]!.text))
  }

  const measured = async (name: string, run: () => Promise<TaskResult>): Promise<TaskRow> => {
    const measure = newMeasure()
    current.measure = measure
    const result = await timed(measure, run)
    current.measure = undefined
    const calls = result.measure.requests
    const requestBytes = result.measure.requestBytes
    const responseBytes = result.measure.responseBytes

    return {
      name,
      calls,
      requestBytes,
      responseBytes,
      approxTokens: Math.round((requestBytes + responseBytes) / 4),
      wallMs: result.wallMs,
      result: result.value,
    }
  }

  try {
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))
    const listingMeasure = newMeasure()
    current.measure = listingMeasure
    const listed = await client.listTools()
    current.measure = undefined

    const toolsList = {
      bytes: listingMeasure.responseBytes,
      approxTokens: Math.round(listingMeasure.responseBytes / 4),
      tools: listed.tools.length,
    }

    const publicationTask = await measured("publish_text_to_three_accounts", async () => {
      const available = await call("list_channels", {}, Schema.Array(Channel))
      const ids = channels.map((channel) => channel.id)
      expect(available.map((channel: { id: string }) => channel.id)).toEqual(expect.arrayContaining(ids))
      const post = await call("create_post", { body: `Benchmark text ${unique("publish")}`, schedule: { channelIds: ids }, view: "brief" }, PostBrief)
      const waited = await call("wait_for_publications", { ids: post.publications.map((publication) => publication.id), timeoutMs: 20_000, view: "brief" }, WaitForPublicationsBrief)
      expect(waited.done).toBe(true)
      expect(waited.publications.every((publication) => publication.state === "published")).toBe(true)

      for (const handle of handles) expect(await fakePosts(request, handle)).toHaveLength(1)

      return { postId: post.id, states: waited.publications.map((publication) => publication.state) }
    })

    tasks.push(publicationTask)

    const planTask = await measured("plan_seven_posts", async () => {
      const now = Date.now()

      const posts = Array.from({ length: 7 }, (_, i) => ({
        id: clientId(),
        body: `Planned post ${i + 1}`,
        schedule: { channelIds: [channels[0]!.id], at: new Date(now + (i + 1) * 86_400_000).toISOString() },
      }))

      const result = await call("create_posts", { posts, view: "brief" }, BulkCreateBriefResult)
      expect(result.results).toHaveLength(7)
      expect(result.results.every((item) => item.post && !item.error), JSON.stringify(result.results)).toBe(true)

      return { posts: result.results.length }
    })

    tasks.push(planTask)

    const fixTask = await measured("fix_overlong_x_post", async () => {
      const original = `${"This is an overlong post. ".repeat(20)}`
      const checked = await call("check_post", { body: original, channelIds: [channels[0]!.id] }, CheckResult)
      const xLikeLimit = 280
      expect(checked.channels[0]!.length).toBeGreaterThan(xLikeLimit)
      const post = await call("create_post", { body: "Shortened post that fits the fake-account limit.", view: "brief" }, PostBrief)
      expect("Shortened post that fits the fake-account limit.".length).toBeLessThanOrEqual(xLikeLimit)
      expect(post.id).toBeTruthy()

      return { rule: "X-like 280-character limit applied to the fake account; check_post supplied the measured length", postId: post.id }
    })

    tasks.push(fixTask)

    const mediaTask = await measured("attach_url_image_and_publish", async () => {
      const mediaUrl = `${FAKE()}/__url/agent-bench/${unique("media")}`
      const media = await call("upload_media_from_url", { url: mediaUrl, alt: "Benchmark image" }, Media)
      const post = await call("create_post", { body: "Image benchmark", media: [{ assetId: media.id }], schedule: { channelIds: [channels[1]!.id] }, view: "brief" }, PostBrief)
      const waited = await call("wait_for_publications", { ids: post.publications.map((publication) => publication.id), timeoutMs: 20_000, view: "brief" }, WaitForPublicationsBrief)
      expect(waited.done).toBe(true)
      expect(waited.publications[0]?.state).toBe("published")

      return { postId: post.id, state: waited.publications[0]?.state }
    })

    tasks.push(mediaTask)

    const confirmTask = await measured("confirm_post_went_live", async () => {
      const postId = publicationTask.result.postId

      if (!postId) throw new Error("The publication scenario did not return its post id.")
      const post = await call("get_post", { id: postId, view: "brief" }, PostBrief)
      expect(post.publications.some((publication) => publication.state === "published")).toBe(true)

      return { states: post.publications.map((publication) => publication.state) }
    })

    tasks.push(confirmTask)

    const summarize = ({ name, calls, requestBytes, responseBytes, approxTokens, wallMs }: (typeof tasks)[number]) =>
      ({ name, calls, requestBytes, responseBytes, approxTokens, wallMs })

    const rows = tasks.map(summarize)

    const totals = rows.reduce((total, row) => ({
      calls: total.calls + Number(row.calls),
      requestBytes: total.requestBytes + Number(row.requestBytes),
      responseBytes: total.responseBytes + Number(row.responseBytes),
      approxTokens: total.approxTokens + Number(row.approxTokens),
      wallMs: total.wallMs + Number(row.wallMs),
    }), { calls: 0, requestBytes: 0, responseBytes: 0, approxTokens: 0, wallMs: 0 })

    const report = { when: new Date().toISOString(), commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), toolsList, tasks: rows, totals }
    await mkdir("results", { recursive: true })
    await writeFile("results/agent-bench.json", JSON.stringify(report, null, 2))
    await test.info().attach("agent-bench.json", { body: JSON.stringify(report, null, 2), contentType: "application/json" })
  } finally {
    current.measure = undefined
    globalThis.fetch = originalFetch
    await client.close()
  }
})
