import { expect, test } from "../support.ts"
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { ApiKey, Invalid, Post } from "../../packages/domain/src/api.ts"
import { connectFake, CreatedKey, fakeFor, fakePosts, json, jsonLine, SIGNED_OUT, unique, untilState } from "../support.ts"

test("an API key works from a client with no session, until it is revoked", async ({ page, request, playwright, baseURL }) => {
  const handle = unique("key")
  const channel = await connectFake(request, handle)
  await page.goto("/settings?section=developer")
  await page.getByLabel("Key name", { exact: true }).fill("e2e script")
  await page.getByRole("button", { name: "Create key" }).click()
  // The new key opens in a dialog; its text arrives with the server's answer.
  await expect(page.getByTestId("new-api-key")).toHaveText(/^jp_/)
  const key = (await page.getByTestId("new-api-key").textContent())!.trim()
  expect(key).toMatch(/^jp_/)
  await page.screenshot({ path: test.info().outputPath("api-key.png"), fullPage: true })

  const script = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { authorization: `Bearer ${key}` } })
  const post = await json(await script.post("/v1/posts", { data: { body: "Posted with an API key" } }), Post)
  const scheduled = await json(await script.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id] } }), Post)
  await untilState(script, scheduled.publications[0]!.id, ["published"])
  expect(await fakePosts(request, handle)).toHaveLength(1)

  const keys = await json(await request.get("/v1/api-keys"), Schema.Array(ApiKey))
  expect((await request.delete(`/v1/api-keys/${keys.find((k) => k.name === "e2e script")!.id}`)).ok()).toBe(true)
  expect((await script.get("/v1/me")).status()).toBe(401)
  await script.dispose()
})

/**
 * MCP through Cloudflare's official handler, driven by the official client.
 * Failure modes covered: the client rejects our tool list, a newer client
 * cannot negotiate, bad arguments crash instead of returning an error, a
 * browser cookie or another site's origin reaches the tools.
 */
for (const mode of ["legacy", "auto"] as const) {
  test(`the official MCP client (${mode} negotiation) drafts, schedules and follows posts`, async ({ request, baseURL }) => {
    const handles = [unique("mcpa"), unique("mcpb"), unique("mcpc")]
    const channels = await Promise.all(handles.map((h) => connectFake(request, h)))
    await Promise.all(handles.map((h, i) => fakeFor(request, h, { delayMs: 300 + i * 700 })))
    const created = await json(await request.post("/v1/api-keys", { data: { name: `mcp ${mode}` } }), CreatedKey)
    const client = new Client({ name: "e2e", version: "1" }, { versionNegotiation: { mode } })
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${created.key}` } } }))
    const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })

    const call = async (name: string, args: Record<string, string | ReadonlyArray<string> | ReadonlyArray<{ body: string }>>) => {
      const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name, arguments: args }))

      return { isError: Boolean(result.isError), value: result.isError ? result.content[0]!.text : JSON.parse(result.content[0]!.text) }
    }

    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual([
      "add_feed", "cancel_post", "cancel_series", "check_channel", "check_feed", "check_post", "contact_support", "create_group", "create_media_upload", "create_post", "create_posts", "create_review_link", "create_webhook", "delete_from_networks", "delete_group", "delete_posts", "delete_publication", "delete_webhook",
      "describe_media", "disconnect_channel", "generate_image", "get_analytics", "get_billing", "get_media", "get_post", "get_publication", "get_tiktok_options", "list_channels", "list_feeds", "list_groups", "list_image_models", "list_pinterest_boards", "list_posts", "list_publications", "list_review", "list_series", "list_webhooks",
      "mark_publication_deleted", "patch_post", "preview_feed", "refresh_publication_metrics", "remove_feed", "resolve_comment", "resolve_publication", "revoke_review_link", "schedule_post", "set_review_requirement", "test_webhook", "update_feed", "update_group", "update_post", "upload_media_from_url", "upload_media_from_urls", "wait_for_publications", "whoami",
    ])

    // Claude's and ChatGPT's directories reject a tool with no title or with a missing hint.
    for (const t of tools) {
      expect(t.title, t.name).toBeTruthy()
      expect(t.name.length, t.name).toBeLessThanOrEqual(64)
      expect(t.description, t.name).toBeTruthy()
      expect(t.annotations, t.name).toEqual({ title: t.title, readOnlyHint: expect.any(Boolean), destructiveHint: expect.any(Boolean), idempotentHint: expect.any(Boolean), openWorldHint: expect.any(Boolean) })

      // A read changes nothing, so it is neither destructive nor repeated for effect.
      if (t.annotations!.readOnlyHint) expect(t.annotations, t.name).toMatchObject({ destructiveHint: false, idempotentHint: true })

      if (/^(list|get|check_post|preview|wait)/.test(t.name)) expect(t.annotations!.readOnlyHint, t.name).toBe(true)

      if (/^(delete|cancel|disconnect|remove|revoke)/.test(t.name)) expect(t.annotations, t.name).toMatchObject({ readOnlyHint: false, destructiveHint: true })
    }

    // Tools that publish or reach another network or address say so.
    const hints = new Map(tools.map((t) => [t.name, t.annotations!]))

    for (const name of ["create_post", "schedule_post", "delete_publication", "upload_media_from_url", "create_webhook"]) expect(hints.get(name)!.openWorldHint, name).toBe(true)

    for (const name of ["create_post", "schedule_post"]) expect(hints.get(name)!.destructiveHint, name).toBe(true)

    for (const name of ["list_channels", "list_posts", "whoami"]) expect(hints.get(name)!.openWorldHint, name).toBe(false)

    expect((await call("list_channels", {})).value.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(channels.map((c) => c.id)))

    const post = (await call("create_post", { body: `Drafted by an agent (${mode})` })).value
    const scheduled = (await call("schedule_post", { postId: post.id, channelIds: channels.map((c) => c.id) })).value
    // Each publication can be followed on its own; the fastest finishes first.
    const finishedOrder: Array<string> = []
    await expect
      .poll(
        async () => {
          for (const p of scheduled.publications) {
            if (finishedOrder.includes(p.handle)) continue

            if ((await call("get_publication", { id: p.id })).value.state === "published") finishedOrder.push(p.handle)
          }

          return finishedOrder.length
        },
        { timeout: 20_000, intervals: [200] },
      )
      .toBe(3)
    expect(finishedOrder[0]).toBe(handles[0])

    for (const h of handles) expect(await fakePosts(request, h)).toHaveLength(1)

    expect((await call("schedule_post", { postId: post.id })).isError).toBe(true)
    expect((await call("schedule_post", { postId: post.id, channelIds: [channels[0]!.id], at: "not a time" })).value).toContain("Cannot read the time")
    // A choice the contract's union cannot refuse cleanly is refused by the tool, as Invalid.
    expect(jsonLine(Invalid)((await call("resolve_publication", { id: scheduled.publications[0].id })).value).message).toBe("Send exactly one of url, retry or cancel.")

    // Batch: two drafts in one call, then a post still on the networks is refused,
    // removed from the networks, and deleted with the drafts.
    const { results } = (await call("create_posts", { posts: [{ body: `Batch draft one (${mode})` }, { body: `Batch draft two (${mode})` }] })).value
    const drafts = results.map((r: { post: { id: string } }) => r.post.id)
    const refused = (await call("delete_posts", { postIds: [post.id, ...drafts] })).value.results
    expect(refused.map((r: { status: string }) => r.status)).toEqual(["refused", "removed", "removed"])
    const pending = (await call("delete_from_networks", { postIds: [post.id] })).value.results
    expect(pending.map((r: { status: string }) => r.status)).toEqual(["pending", "pending", "pending"])

    for (const h of handles) await expect.poll(async () => (await fakePosts(request, h)).length, { timeout: 20_000 }).toBe(0)
    expect((await call("delete_posts", { postIds: [post.id] })).value.results[0].status).toBe("removed")
    expect((await request.get(`/v1/posts/${post.id}`)).status()).toBe(404)
    await client.close()
  })
}

test("the MCP endpoint refuses cookies, other sites and anonymous callers", async ({ request, playwright, baseURL }) => {
  const created = await json(await request.post("/v1/api-keys", { data: { name: "mcp guard" } }), CreatedKey)
  const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } }
  const headers = { accept: "application/json, text/event-stream", "content-type": "application/json" }
  // The owner's session cookie is not enough.
  expect((await request.post("/mcp", { data: initialize, headers })).status()).toBe(401)
  const keyed = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { authorization: `Bearer ${created.key}` } })
  expect((await keyed.post("/mcp", { data: initialize, headers: { ...headers, origin: "https://evil.example" } })).status()).toBe(403)
  const ok = await keyed.post("/mcp", { data: initialize, headers })
  expect(ok.status()).toBe(200)
  await keyed.dispose()
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })
  expect((await anonymous.post("/mcp", { data: initialize, headers })).status()).toBe(401)
  await anonymous.dispose()
})
