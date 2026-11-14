/**
 * Failure modes guarded against:
 * - a second sign-up is refused or reuses the first account's workspace
 * - session or API-key callers can list, read or mutate another workspace's data
 * - foreign channels, variants or media can be attached to a local post
 * - MCP tools bypass the REST workspace checks
 * - publication events reach another workspace's WebSocket
 * - duplicate email sign-up replaces an existing account
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { type APIRequestContext, type APIResponse, expect, test } from "../support.ts"
import { connectFake, createPost, later, OWNER, passwordAccount, schedule, SIGNED_OUT, unique, untilState } from "../support.ts"
import { LANDSCAPE_PNG } from "../fixtures.ts"

/** The window of the page below, once its script opened the events socket. */
type Instrumented = Window & { tenantEvents?: Array<{ publicationId: string }> }

test("each account has a private workspace across REST, MCP and live events", async ({ request, playwright, browser, baseURL }) => {
  const checks: Array<{ caller: string; endpoint: string; status?: number; isError?: boolean }> = []

  const checked = async (caller: string, endpoint: string, response: APIResponse, status: number) => {
    checks.push({ caller, endpoint, status: response.status() })
    expect(response.status(), `${caller}: ${endpoint}`).toBe(status)

    return response
  }

  const userB = await playwright.request.newContext({
    baseURL,
    storageState: SIGNED_OUT,
    extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.88" },
  })

  const client = new Client({ name: "tenant-e2e", version: "1" })
  const sockets = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  let keyed: APIRequestContext | undefined

  try {
    const signup = await checked("B", "POST /api/auth/sign-up/email", await userB.post("/api/auth/sign-up/email", {
      data: await passwordAccount({ email: `${unique("tenant")}@example.com`, password: OWNER.password, name: "Tenant B" }, baseURL!),
      headers: { origin: baseURL! },
    }), 200)

    expect((await signup.json()).user.emailVerified).toBe(false)
    const a = await (await request.get("/v1/me")).json()
    const b = await (await checked("B", "GET /v1/me", await userB.get("/v1/me"), 200)).json()
    expect(b.workspaceId).toBeTruthy()
    expect(b.workspaceId).not.toBe(a.workspaceId)
    expect(b.userId).not.toBe(a.userId)

    const channel = await connectFake(request, unique("tenant-a"))

    const media = await (await checked("A", "POST /v1/media", await request.post("/v1/media", {
      data: LANDSCAPE_PNG, headers: { "content-type": "image/png" },
    }), 200)).json()

    const post = await createPost(request, "Private tenant A", [{ assetId: media.id, alt: "Private image" }])
    const { publications } = await schedule(request, post.id, [channel.id], later())
    const publicationId = publications[0]!.id
    const keyA = await (await request.post("/v1/api-keys", { data: { name: "Tenant A isolation" } })).json()

    // An API key may not manage API keys at all (403), so a keyed caller is refused there before any workspace check.
    const hidden = async (context: APIRequestContext, caller: string, byKey = false) => {
      for (const endpoint of ["/v1/posts", "/v1/channels", "/v1/publications", "/v1/api-keys"]) {
        if (byKey && endpoint === "/v1/api-keys") {
          await checked(caller, `GET ${endpoint}`, await context.get(endpoint), 403)
          continue
        }

        const rows = await (await checked(caller, `GET ${endpoint}`, await context.get(endpoint), 200)).json()
        expect(rows.map((row: { id: string }) => row.id)).toEqual([])
      }

      for (const endpoint of [`/v1/posts/${post.id}`, `/v1/publications/${publicationId}`, `/v1/media/${media.id}`, `/v1/media/${media.id}/file`, `/v1/media/${media.id}/describe`]) {
        await checked(caller, `GET ${endpoint}`, await context.get(endpoint), 404)
      }

      await checked(caller, "POST /v1/media/:id/describe", await context.post(`/v1/media/${media.id}/describe`), 404)
      await checked(caller, "PATCH /v1/posts/:id", await context.patch(`/v1/posts/${post.id}`, { data: { body: "Stolen" } }), 404)
      await checked(caller, "POST /v1/posts/:id/schedule", await context.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id] } }), 404)
      await checked(caller, "POST /v1/posts/:id/cancel", await context.post(`/v1/posts/${post.id}/cancel`), 404)
      await checked(caller, "POST /v1/publications/:id/resolve", await context.post(`/v1/publications/${publicationId}/resolve`, { data: { cancel: true } }), 404)
      await checked(caller, "POST /v1/channels/:id/check", await context.post(`/v1/channels/${channel.id}/check`), 404)
      await checked(caller, "DELETE /v1/channels/:id", await context.delete(`/v1/channels/${channel.id}`), 404)
      await checked(caller, "DELETE /v1/api-keys/:id", await context.delete(`/v1/api-keys/${keyA.id}`), byKey ? 403 : 404)
    }

    await hidden(userB, "B session")
    const activeKey = await (await userB.post("/v1/api-keys", { data: { name: "Tenant B active" } })).json()
    keyed = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { authorization: `Bearer ${activeKey.key}` } })
    expect((await (await checked("B key", "GET /v1/me", await keyed.get("/v1/me"), 200)).json()).workspaceId).toBe(b.workspaceId)
    await hidden(keyed, "B key", true)

    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${activeKey.key}` } } }))

    const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })

    const call = async (name: string, args: Record<string, string | ReadonlyArray<string> | ReadonlyArray<{ channelId: string; body: string }>>) => {
      const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name, arguments: args }))
      checks.push({ caller: "B key", endpoint: `MCP ${name}`, isError: Boolean(result.isError) })

      return { ...result, value: JSON.parse(result.content[0]!.text) }
    }

    expect((await call("list_channels", {})).value).toEqual([])
    expect((await call("list_publications", {})).value).toEqual([])
    const denied = await call("get_publication", { id: publicationId })
    expect(denied.isError).toBe(true)
    expect(denied.value.message).toBe("Publication not found.")
    expect((await call("schedule_post", { postId: post.id, channelIds: [channel.id] })).isError).toBe(true)
    expect((await call("cancel_post", { postId: post.id })).isError).toBe(true)
    expect((await call("create_post", { body: "Foreign variant", variants: [{ channelId: channel.id, body: "Secret" }] })).isError).toBe(true)

    await checked("B", "POST /v1/posts (foreign media)", await userB.post("/v1/posts", {
      data: { body: "Foreign image", media: [{ assetId: media.id, alt: "Stolen" }] },
    }), 422)
    await checked("B", "POST /v1/posts (foreign variant)", await userB.post("/v1/posts", {
      data: { body: "Foreign variant", variants: [{ channelId: channel.id, body: "Stolen" }] },
    }), 422)
    const ownPost = await createPost(userB, "Private tenant B")
    await checked("B", "PATCH /v1/posts/:id (foreign variant)", await userB.patch(`/v1/posts/${ownPost.id}`, {
      data: { body: "Foreign variant", variants: [{ channelId: channel.id, body: "Stolen" }] },
    }), 422)
    await checked("B", "POST /v1/posts/:id/schedule (foreign channel)", await userB.post(`/v1/posts/${ownPost.id}/schedule`, {
      data: { channelIds: [channel.id], dueAt: later() },
    }), 422)
    const ownMedia = await (await userB.post("/v1/media", { data: LANDSCAPE_PNG, headers: { "content-type": "image/png" } })).json()
    expect(ownMedia.id).not.toBe(media.id)
    await checked("B", "GET /v1/media/:id/file (own)", await userB.get(`/v1/media/${ownMedia.id}/file`), 200)

    await sockets.addCookies((await userB.storageState()).cookies)
    const page = await sockets.newPage()
    await page.goto("/")
    await page.evaluate(async () => {
      const state: Instrumented = window
      const events: Array<{ publicationId: string }> = []
      state.tenantEvents = events
      const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/v1/events`)
      // The first message on every socket names the Worker's build; only publication events carry tenant data.
      socket.onmessage = (event) => events.push(...JSON.parse(event.data).filter((e: { type: string }) => e.type === "publication"))
      await new Promise<void>((resolve, reject) => {
        socket.onopen = () => resolve()
        socket.onerror = () => reject(new Error("Tenant socket failed"))
      })
    })
    // Exercise the publisher too, then use B's own event as a positive delivery check.
    const immediate = await schedule(request, post.id, [channel.id])
    await untilState(request, immediate.publications[0]!.id, ["published"])
    const ownChannel = await connectFake(userB, unique("tenant-b"))
    const ownSchedule = await schedule(userB, ownPost.id, [ownChannel.id], later())
    await userB.post(`/v1/posts/${ownPost.id}/cancel`)

    const events = () =>
      page.evaluate(() => {
        const state: Instrumented = window

        return state.tenantEvents!
      })


    await expect.poll(async () => (await events()).map((e) => e.publicationId)).toContain(ownSchedule.publications[0]!.id)
    expect((await events()).every((e) => e.publicationId === ownSchedule.publications[0]!.id)).toBe(true)
    checks.push({ caller: "B socket", endpoint: "GET /v1/events (only own publication updates)", status: 101 })
    expect((await (await request.get(`/v1/posts/${post.id}`)).json()).body).toBe("Private tenant A")
    expect((await (await request.get("/v1/api-keys")).json()).some((k: { id: string }) => k.id === keyA.id)).toBe(true)

    const duplicate = await userB.post("/api/auth/sign-up/email", {
      data: await passwordAccount({ ...OWNER, name: "Duplicate" }, baseURL!), headers: { origin: baseURL! },
    })

    await checked("B", "POST /api/auth/sign-up/email (existing email)", duplicate, 422)
    expect((await duplicate.json()).code).toBe("USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL")
    await request.delete(`/v1/api-keys/${keyA.id}`)
    await userB.delete(`/v1/api-keys/${activeKey.id}`)
  } finally {
    await test.info().attach("tenant-isolation.json", { body: JSON.stringify(checks, null, 2), contentType: "application/json" })
    await client.close()
    await sockets.close()
    await keyed?.dispose()
    await userB.dispose()
  }
})
