import { expect, test } from "@playwright/test"
import { connectFake, fakePosts, SIGNED_OUT, unique, untilState } from "../support.ts"

test("an API key works from a client with no session, until it is revoked", async ({ page, request, playwright, baseURL }) => {
  const handle = unique("key")
  const channel = await connectFake(request, handle)
  await page.goto("/settings")
  await page.getByLabel("Key name").fill("e2e script")
  await page.getByRole("button", { name: "Create key" }).click()
  const key = (await page.getByTestId("new-api-key").textContent())!.trim()
  expect(key).toMatch(/^jp_/)
  await page.screenshot({ path: test.info().outputPath("api-key.png"), fullPage: true })

  const script = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { authorization: `Bearer ${key}` } })
  const post = (await (await script.post("/v1/posts", { data: { body: "Posted with an API key" } })).json()) as { id: string }
  const scheduled = (await (await script.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id] } })).json()) as {
    publications: Array<{ id: string }>
  }
  await untilState(script, scheduled.publications[0]!.id, ["published"])
  expect(await fakePosts(request, handle)).toHaveLength(1)

  const keys = (await (await request.get("/v1/api-keys")).json()) as Array<{ id: string; name: string }>
  expect((await request.delete(`/v1/api-keys/${keys.find((k) => k.name === "e2e script")!.id}`)).ok()).toBe(true)
  expect((await script.get("/v1/me")).status()).toBe(401)
  await script.dispose()
})

test("an MCP client lists tools, drafts and schedules a post, and reads its status", async ({ request, playwright, baseURL }) => {
  const handle = unique("mcp")
  const channel = await connectFake(request, handle)
  const created = (await (await request.post("/v1/api-keys", { data: { name: "mcp" } })).json()) as { key: string }
  const mcp = await playwright.request.newContext({
    baseURL,
    storageState: SIGNED_OUT,
    extraHTTPHeaders: { authorization: `Bearer ${created.key}`, accept: "application/json, text/event-stream" },
  })
  let id = 0
  const rpc = async (method: string, params?: unknown) => {
    const response = await mcp.post("/mcp", { data: { jsonrpc: "2.0", id: ++id, method, params } })
    expect(response.ok(), await response.text()).toBe(true)
    return ((await response.json()) as { result: any }).result
  }
  const call = async (name: string, args: unknown) => {
    const result = await rpc("tools/call", { name, arguments: args })
    expect(result.isError, result.content[0].text).toBe(false)
    return JSON.parse(result.content[0].text)
  }

  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } })
  expect(init.protocolVersion).toBe("2025-06-18")
  expect((await mcp.post("/mcp", { data: { jsonrpc: "2.0", method: "notifications/initialized" } })).status()).toBe(202)
  const { tools } = await rpc("tools/list")
  expect(tools.map((t: { name: string }) => t.name)).toEqual(
    expect.arrayContaining(["list_channels", "create_post", "schedule_post", "list_publications", "get_publication", "cancel_post"]),
  )
  expect(tools.find((t: { name: string }) => t.name === "create_post").inputSchema.properties.body).toBeDefined()

  const channels = await call("list_channels", {})
  expect(channels.some((c: { id: string }) => c.id === channel.id)).toBe(true)
  const post = await call("create_post", { body: "Drafted by an agent" })
  const scheduled = await call("schedule_post", { postId: post.id, channelIds: [channel.id] })
  const publicationId = scheduled.publications[0].id
  await expect.poll(async () => (await call("get_publication", { id: publicationId })).state).toBe("published")
  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual(["Drafted by an agent"])

  const bad = await rpc("tools/call", { name: "schedule_post", arguments: { postId: post.id } })
  expect(bad.isError).toBe(true)
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })
  expect((await anonymous.post("/mcp", { data: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status()).toBe(401)
  await anonymous.dispose()
  await mcp.dispose()
})
