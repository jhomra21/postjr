/**
 * Failure modes (written before implementation):
 * 1. A 401 omits resource discovery or metadata advertises unusable endpoints/scopes.
 * 2. Registration accepts unsafe redirects or unbounded anonymous registrations.
 * 3. Authorization accepts a different redirect, missing/plain PKCE, or another resource.
 * 4. Sign-in loses the authorization request; consent misidentifies the client/workspace.
 * 5. Deny issues credentials instead of access_denied; forged consent bypasses approval.
 * 6. Code exchange accepts a wrong verifier/redirect/resource or replays a code.
 * 7. An access token crosses workspaces/audiences or cannot run real MCP tools.
 * 8. Refresh does not rotate, accepts an old token, or widens the resource.
 * 9. Settings revoke leaves an access/refresh token usable, including concurrent issuance.
 * 10. API keys regress, cookies reach MCP, or bearer credentials manage credentials.
 * 11. Expired tokens remain usable or secrets are persisted without hashing.
 * 12. A browser session lifetime incorrectly limits offline OAuth tokens.
 * 13. Static SPA HTML can be framed, exposing consent/sign-in to clickjacking.
 * 14. Duplicate client names collapse together, use dates sort incorrectly, or bulk revoke includes a recently used grant.
 * 15. A delayed Developer access card hides the other cards or the list makes per-consent client lookups.
 * 16. A client that asks for "mcp" alone (OpenAI's plugin scanner) gets a one-hour token and no refresh token, so it loses access the next day.
 * 17. The daily cleanup deletes a live access token, directly or through the cascade from its dead refresh token.
 * 18. The cleanup deletes a recently rotated refresh token, so replaying it no longer signs the agent out.
 * 19. The cleanup deletes an idle grant's newest token, so Settings shows an earlier last use or "Never used".
 * 20. The cleanup never runs, or stops after its first chunk, and dead tokens pile up.
 */
import { auth, Client, type FetchLike, type OAuthClientProvider, type OAuthDiscoveryState, type StoredOAuthClientInformation, type StoredOAuthTokens, StreamableHTTPClientTransport, UnauthorizedError } from "@modelcontextprotocol/client"
import { execFileSync } from "node:child_process"
import { Schema } from "effect"
import { type APIRequestContext, connectFake, CreatedKey, designShot, expect, fakePosts, FAKE, freshUser, json, OWNER, type Page, SIGNED_OUT, stateDir, test, unique, untilState, signUp } from "../support.ts"
import { maintain } from "../oauth.ts"

const callback = "http://127.0.0.1:19876/callback"
const Token = Schema.Struct({ access_token: Schema.String, refresh_token: Schema.String, token_type: Schema.String, expires_in: Schema.Finite })
const Registration = Schema.Struct({ client_id: Schema.String })
const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })

const ConnectedAgents = Schema.Array(Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  approvedAt: Schema.Finite,
  lastUsedAt: Schema.NullOr(Schema.Finite),
}))

/** Whether each token of a pair still has its row. */
const StoredPair = Schema.Struct({ access: Schema.Boolean, refresh: Schema.Boolean })

const QueryPlan = Schema.Array(Schema.Struct({ id: Schema.Finite, parent: Schema.Finite, notused: Schema.Finite, detail: Schema.String }))

const localState = (action: string, tokens?: StoredOAuthTokens, args: ReadonlyArray<string> = []) => execFileSync("bun", ["mcp-oauth-state.ts", action, ...args], {
  cwd: `${import.meta.dirname}/..`,
  env: { ...process.env, E2E_STATE_DIR: stateDir() },
  input: tokens ? JSON.stringify({ access: tokens.access_token, refresh: tokens.refresh_token }) : "",
  encoding: "utf8",
})

/** Memory-only official SDK provider. Browser interaction is the real app. */
const sdkFlow = async (baseURL: string, name: string) => {
  let client: StoredOAuthClientInformation | undefined
  let tokens: StoredOAuthTokens | undefined
  let discovery: OAuthDiscoveryState | undefined
  let verifier = ""
  let authorize: URL | undefined
  const ip = `192.0.2.${10 + Math.floor(Math.random() * 80)}`

  const provider: OAuthClientProvider = {
    redirectUrl: callback,
    clientMetadata: { client_name: name, client_uri: "https://agent.example", software_version: "1.2", redirect_uris: [callback], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
    state: () => name,
    clientInformation: () => client,
    saveClientInformation: (value) => { client = value },
    tokens: () => tokens,
    saveTokens: (value) => { tokens = value },
    saveCodeVerifier: (value) => { verifier = value },
    codeVerifier: () => verifier,
    redirectToAuthorization: (url) => { authorize = url },
    saveDiscoveryState: (value) => { discovery = value },
    discoveryState: () => discovery,
  }

  const fetchFn: FetchLike = (input, init) => {
    const headers = new Headers(init?.headers)
    headers.set("cf-connecting-ip", ip)

    return fetch(input, { ...init, headers })
  }

  const options = { serverUrl: `${baseURL}/mcp`, fetchFn }
  const initial = new Client({ name: "oauth-discovery", version: "1" })

  try {
    // No preselected scope or metadata URL: the real 401 drives discovery,
    // DCR, S256 and offline-access selection through the official transport.
    await expect(initial.connect(new StreamableHTTPClientTransport(new URL(options.serverUrl), { authProvider: provider, fetch: fetchFn }))).rejects.toBeInstanceOf(UnauthorizedError)
  } finally {
    await initial.close()
  }

  expect(authorize).toBeDefined()
  expect(authorize!.searchParams.get("scope")?.split(" ")).toEqual(expect.arrayContaining(["mcp", "offline_access"]))

  return { provider, options, authorize: authorize!, client: () => client!, tokens: () => tokens!, verifier: () => verifier }
}

const consent = async (page: Page, url: URL, approve = true) => {
  await page.route(`${callback}**`, (route) => route.fulfill({ contentType: "text/plain", body: "Returned to the MCP client." }))
  await page.goto(url.href)
  await expect(page.getByRole("heading", { name: "Connect an agent" })).toBeVisible()
  await page.getByRole("button", { name: approve ? "Approve" : "Deny", exact: true }).click()
  await page.waitForURL(`${callback}**`)

  return new URL(page.url())
}

const exchange = async (page: Page, flow: Awaited<ReturnType<typeof sdkFlow>>) => {
  const returned = await consent(page, flow.authorize)
  expect(returned.searchParams.get("state")).toBe(flow.authorize.searchParams.get("state"))
  expect(returned.searchParams.get("iss")).toBe(`${new URL(flow.options.serverUrl).origin}/api/auth`)
  expect(await auth(flow.provider, { ...flow.options, authorizationCode: returned.searchParams.get("code")!, iss: returned.searchParams.get("iss")! })).toBe("AUTHORIZED")

  return flow.tokens()
}

const mcpRequest = (request: APIRequestContext, token?: string) => request.post("/mcp", {
  headers: { accept: "application/json, text/event-stream", ...(token && { authorization: `Bearer ${token}` }) },
  data: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "oauth-guard", version: "1" } } },
})

test("OAuth discovery, real consent, official SDK tools, refresh, and Settings revoke", async ({ request, page, baseURL, playwright }) => {
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  try {
    const denied = await mcpRequest(anonymous)
    expect(denied.status()).toBe(401)
    expect(denied.headers()["www-authenticate"]).toContain(`resource_metadata="${baseURL}/.well-known/oauth-protected-resource"`)
    // ChatGPT requests exactly the challenge's scope; without offline_access it gets no refresh token and asks to reconnect every hour.
    expect(denied.headers()["www-authenticate"]).toContain('scope="mcp offline_access"')
    const metadata = await (await anonymous.get("/.well-known/oauth-protected-resource")).json()
    expect(metadata.resource).toBe(`${baseURL}/mcp`)
    expect(metadata.authorization_servers).toEqual([`${baseURL}/api/auth`])
    expect(metadata.scopes_supported).toEqual(["mcp", "offline_access"])
    const server = await (await anonymous.get("/.well-known/oauth-authorization-server/api/auth")).json()
    expect(server.issuer).toBe(`${baseURL}/api/auth`)
    expect(server.code_challenge_methods_supported).toEqual(["S256"])
    expect(server.registration_endpoint).toBe(`${baseURL}/api/auth/oauth2/register`)
    expect(server.scopes_supported).toEqual(expect.arrayContaining(["mcp", "offline_access"]))
    // Directories probe the domain root; it answers the same document.
    const root = await anonymous.get("/.well-known/oauth-authorization-server")
    expect(root.status()).toBe(200)
    expect(await root.json()).toEqual(server)

    for (const path of ["/agent-consent", "/"]) {
      const response = await anonymous.get(path)
      expect(response.headers()["content-security-policy"]).toContain("frame-ancestors 'none'")
      expect(response.headers()["x-frame-options"]).toBe("DENY")
    }

    const name = unique("Claude")
    const flow = await sdkFlow(baseURL!, name)
    await page.goto(flow.authorize.href)
    await expect(page.getByText(name, { exact: true })).toBeVisible()
    await expect(page.getByText("Owner's workspace", { exact: true })).toBeVisible()
    await designShot(page, "mcp-oauth", "consent.png")
    const tokens = await exchange(page, flow)
    expect(tokens.expires_in).toBe(3600)
    const channel = await connectFake(request, unique("oauth"))
    const client = new Client({ name: "oauth-e2e", version: "1" })
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { authProvider: flow.provider }))

    try {
      expect((await client.listTools()).tools.map((tool) => tool.name)).toContain("create_post")
      const created = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name: "create_post", arguments: { body: "OAuth publication through the shared API" } }))
      expect(created.isError).toBe(false)
      const post = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(JSON.parse(created.content[0]!.text))
      const scheduled = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name: "schedule_post", arguments: { postId: post.id, channelIds: [channel.id] } }))
      const published = Schema.decodeUnknownSync(Schema.Struct({ publications: Schema.Array(Schema.Struct({ id: Schema.String })) }))(JSON.parse(scheduled.content[0]!.text))
      await untilState(request, published.publications[0]!.id, ["published"])
      expect(await fakePosts(request, channel.handle)).toHaveLength(1)
      expect((await anonymous.get("/v1/api-keys", { headers: { authorization: `Bearer ${tokens.access_token}` } })).status()).toBe(403)
      expect((await anonymous.get("/api/auth/oauth2/get-consents", { headers: { authorization: `Bearer ${tokens.access_token}` } })).status()).toBe(401)

      expect(await auth(flow.provider, flow.options)).toBe("AUTHORIZED")
      const rotated = flow.tokens()
      expect(rotated.refresh_token).not.toBe(tokens.refresh_token)
      expect((await mcpRequest(anonymous, rotated.access_token)).status()).toBe(200)
      await page.goto("/settings?section=developer")
      const section = page.getByRole("region", { name: "Connected agent apps" })
      await expect(section.getByText(name, { exact: true })).toBeVisible()
      await designShot(page, "mcp-oauth-agent-grants", "settings-single.png", true)
      await section.getByRole("button", { name: new RegExp(`^Revoke ${name}`) }).click()
      await expect(section.getByText(name, { exact: true })).toHaveCount(0)
      expect((await mcpRequest(anonymous, rotated.access_token)).status()).toBe(401)
      expect((await mcpRequest(anonymous, tokens.access_token)).status()).toBe(401)
      const refresh = await anonymous.post("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", client_id: flow.client().client_id, refresh_token: rotated.refresh_token!, resource: `${baseURL}/mcp` } })
      expect(refresh.status()).toBe(400)
      const key = await json(await page.request.post("/v1/api-keys", { data: { name: "OAuth coexistence" } }), CreatedKey)
      expect((await mcpRequest(anonymous, key.key)).status()).toBe(200)
      expect((await mcpRequest(request)).status()).toBe(401)
      await test.info().attach("oauth-receipt.json", { body: JSON.stringify({ client: name, workspace: "Owner's workspace", accessLifetimeSeconds: tokens.expires_in, tools: true, publishedPost: post.id, refreshRotated: true, revoked: true }), contentType: "application/json" })
    } finally {
      await client.close()
    }
  } finally {
    await anonymous.dispose()
  }
})

test("Settings distinguishes duplicate agent grants and revokes only unused apps", async ({ page, baseURL }) => {
  const name = unique("Codex")
  const used = await sdkFlow(baseURL!, name)
  const usedTokens = await exchange(page, used)
  expect((await mcpRequest(page.request, usedTokens.access_token)).status()).toBe(200)

  const oldName = unique("Factory Droid")
  const old = await sdkFlow(baseURL!, oldName)
  const oldTokens = await exchange(page, old)
  expect(oldTokens.access_token).toBeTruthy()
  localState("age-consent-tokens", undefined, [oldName])

  const neverUsed = await sdkFlow(baseURL!, name)
  await consent(page, neverUsed.authorize)

  // The unused approvals have no token rows. Age only those rows so this test
  // covers the real 24-hour eligibility threshold without waiting a day.
  localState("age-unused-consents")

  const clientRequests: Array<string> = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname

    if (path.includes("oauth2/get-consents") || path.includes("oauth2/public-client")) clientRequests.push(path)
  })

  const responsePromise = page.waitForResponse((response) => new URL(response.url()).pathname === "/v1/connected-agents")
  const keysResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/v1/api-keys")
  const webhooksResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/v1/webhooks")
  let releaseWebhooks!: () => void
  const slowWebhooks = new Promise<void>((resolve) => { releaseWebhooks = resolve })

  await page.route("**/v1/webhooks", async (route) => {
    await slowWebhooks
    await route.continue()
  })

  await page.setViewportSize({ width: 1440, height: 1000 })
  const started = Date.now()
  await page.goto("/settings?section=developer")
  const response = await responsePromise
  await keysResponse
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Connected agent apps" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Connected agent apps" }).getByTestId("connected-agent")).toHaveCount(3)
  await expect(page.getByRole("heading", { name: "Webhooks" })).toBeHidden()

  releaseWebhooks()
  await webhooksResponse
  const agents = Schema.decodeUnknownSync(ConnectedAgents)(await response.json())
  await expect(page.getByRole("region", { name: "Connected agent apps" }).getByTestId("connected-agent")).toHaveCount(3)
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Webhooks" })).toBeVisible()
  const elapsed = Date.now() - started

  // SAFETY: one fresh grant is used, a second client's issued tokens are aged 31 days, and one grant has no tokens; sorted time values are checked below.
  expect(agents).toHaveLength(3)
  expect(agents.filter((agent) => agent.name === name)).toHaveLength(2)
  expect(agents.filter((agent) => agent.name === oldName)).toHaveLength(1)
  expect(agents[0]!.lastUsedAt).toBeGreaterThan(Date.now() - 60_000)
  expect(agents[1]!.lastUsedAt).toBeLessThan(Date.now() - 30 * 24 * 60 * 60 * 1000)
  expect(agents[2]!.lastUsedAt).toBeNull()
  expect(clientRequests).toEqual([])

  const queryPlan = Schema.decodeUnknownSync(QueryPlan)(JSON.parse(localState("explain-connected-agents")))
  const planText = queryPlan.map((step) => step.detail).join("\n")
  expect(planText).toContain("oauthConsent_userId_idx")
  expect(planText).toContain("oauthAccessToken_clientId_idx")
  expect(planText).toContain("oauthRefreshToken_clientId_idx")
  expect(planText).toContain("sqlite_autoindex_oauthClient_2")

  const section = page.getByRole("region", { name: "Connected agent apps" })

  for (const agent of agents) {
    const row = section.locator(`[data-agent-id="${agent.id}"]`)

    await expect(row).toContainText(`Approved ${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(agent.approvedAt)}`)
    await expect(row).toContainText(agent.lastUsedAt === null ? "Never used" : "Last used")
    await expect(row).toContainText("1.2")
    await expect(row).toContainText("agent.example")
  }

  await expect(section.getByRole("button", { name: "Revoke 2 unused" })).toBeVisible()

  await designShot(page, "mcp-oauth-agent-grants", "settings-1440.png", true)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(section.getByTestId("connected-agent")).toHaveCount(3)

  await designShot(page, "mcp-oauth-agent-grants", "settings-390.png", true)

  await section.getByRole("button", { name: "Revoke 2 unused" }).click()
  const confirmation = page.getByRole("alertdialog")

  await expect(confirmation.locator("li")).toHaveCount(2)
  await confirmation.getByRole("button", { name: "Revoke 2", exact: true }).click()
  await expect(section.getByTestId("connected-agent")).toHaveCount(1)
  expect((await mcpRequest(page.request, usedTokens.access_token)).status()).toBe(200)

  const remaining = agents[0]!
  const row = section.locator(`[data-agent-id="${remaining.id}"]`)
  const ariaName = await row.getByRole("button", { name: /^Revoke / }).getAttribute("aria-label")

  expect(ariaName).toContain("Approved")
  expect(ariaName).toContain("Last used")
  await row.getByRole("button", { name: /^Revoke / }).click()
  await expect(section.getByTestId("connected-agent")).toHaveCount(0)
  expect((await mcpRequest(page.request, usedTokens.access_token)).status()).toBe(401)

  await test.info().attach("agent-grants-timing.json", { body: JSON.stringify({ developerCardsVisibleMs: elapsed }), contentType: "application/json" })
})

test("OAuth refresh remains usable after its browser session is deleted", async ({ page, playwright, baseURL }) => {
  const flow = await sdkFlow(baseURL!, unique("offline-session"))
  const tokens = await exchange(page, flow)
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  try {
    localState("delete-session", tokens)
    expect((await mcpRequest(anonymous, tokens.access_token)).status()).toBe(200)
    const response = await anonymous.post("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", client_id: flow.client().client_id, refresh_token: tokens.refresh_token!, resource: `${baseURL}/mcp` } })
    expect(response.ok(), await response.text()).toBe(true)
    const refreshed = await json(response, Token)
    expect((await mcpRequest(anonymous, refreshed.access_token)).status()).toBe(200)

    const tools = await anonymous.post("/mcp", {
      headers: { accept: "application/json, text/event-stream", authorization: `Bearer ${refreshed.access_token}` },
      data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    })

    const body = await tools.text()
    expect(tools.ok(), body).toBe(true)
    expect(body).toContain("create_post")
  } finally {
    await anonymous.dispose()
  }
})

test("OAuth revoke-all-sessions also revokes offline grants", async ({ page, request, playwright, baseURL }) => {
  const flow = await sdkFlow(baseURL!, unique("revoke-sessions"))
  const tokens = await exchange(page, flow)
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  try {
    const revoked = await request.post("/api/auth/revoke-sessions", { data: {}, headers: { origin: baseURL! } })
    expect(revoked.ok(), await revoked.text()).toBe(true)
    expect((await mcpRequest(anonymous, tokens.access_token)).status()).toBe(401)
    const refresh = await anonymous.post("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", client_id: flow.client().client_id, refresh_token: tokens.refresh_token!, resource: `${baseURL}/mcp` } })
    expect(refresh.status()).toBe(400)
  } finally {
    await anonymous.dispose()
  }
})

test("OAuth password reset revokes access and offline refresh tokens", async ({ browser, request, baseURL }) => {
  const email = `${unique("oauth-reset")}@example.com`
  const password = "the password before oauth reset"
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.201" } })
  const page = await context.newPage()
  const anonymousContext = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.202" } })
  const anonymous = anonymousContext.request

  try {
    await signUp(anonymous, baseURL!, { ...OWNER, email, password }, { address: "192.0.2.202" })

    await page.goto("/")
    await page.getByLabel("Email", { exact: true }).fill(email)
    await page.getByLabel("Password", { exact: true }).fill(password)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()

    const getMailLink = async (subject: RegExp) => {
      const { emails } = await (await request.get(`${FAKE()}/__emails?to=${encodeURIComponent(email)}`)).json()
      const message = emails.find((mail: { subject: string }) => subject.test(mail.subject))

      return message?.text.match(/https?:\/\/\S+/)?.[0]
    }

    await expect.poll(() => getMailLink(/verify/i)).toBeTruthy()
    const verificationLink = new URL((await getMailLink(/verify/i))!)
    await page.goto(`${verificationLink.pathname}${verificationLink.search}`)
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
    expect((await (await page.request.get("/v1/me")).json()).emailVerified).toBe(true)

    const flow = await sdkFlow(baseURL!, unique("reset"))
    const tokens = await exchange(page, flow)
    const clientId = flow.client().client_id
    expect((await mcpRequest(anonymous, tokens.access_token)).status()).toBe(200)

    expect((await anonymous.post("/api/auth/request-password-reset", { data: { email } })).ok()).toBe(true)

    await expect.poll(() => getMailLink(/password/i)).toBeTruthy()
    const link = new URL((await getMailLink(/password/i))!)
    expect(link.pathname).toBe("/reset-password")
    await page.goto(`${link.pathname}${link.search}`)
    await page.getByLabel("New password").fill("the replacement oauth password")
    await page.getByRole("button", { name: "Save and sign in" }).click()
    await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()

    expect((await mcpRequest(anonymous, tokens.access_token)).status()).toBe(401)
    const refresh = await anonymous.post("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", client_id: clientId, refresh_token: tokens.refresh_token!, resource: `${baseURL}/mcp` } })
    expect(refresh.status()).toBe(400)
  } finally {
    await context.close()
    await anonymousContext.close()
  }
})

test("OAuth rejects redirect substitution, weak PKCE, resource widening, and forged consent", async ({ request, page, baseURL }) => {
  const flow = await sdkFlow(baseURL!, unique("validation"))

  for (const changes of [
    { redirect_uri: "https://evil.example/callback" },
    { code_challenge: "", code_challenge_method: "" },
    { code_challenge_method: "plain" },
    { resource: "https://other.example/mcp" },
  ]) {
    const bad = new URL(flow.authorize)

    for (const [key, value] of Object.entries(changes)) {
      if (value === "") bad.searchParams.delete(key)
      else bad.searchParams.set(key, value)
    }

    const response = await request.get(bad.href, { maxRedirects: 0 })
    expect(response.status()).toBeLessThan(500)
    const location = response.headers().location
    expect(response.status() >= 400 || (location && new URL(location, baseURL).searchParams.has("error"))).toBeTruthy()
    expect(location ?? "").not.toContain("/agent-consent")
  }

  await page.goto(flow.authorize.href)
  const signed = new URL(page.url())
  signed.searchParams.set("client_id", "forged")
  expect((await request.get(`/api/agent-consent${signed.search}`)).status()).toBe(400)
  expect((await request.post("/api/auth/oauth2/consent", { headers: { origin: baseURL! }, data: { accept: true, oauth_query: signed.search.slice(1) } })).status()).toBe(400)
  const result = await consent(page, flow.authorize, false)
  expect(result.searchParams.get("error")).toBe("access_denied")
  expect(result.searchParams.has("code")).toBe(false)
  expect(result.searchParams.get("iss")).toBe(`${baseURL}/api/auth`)
})

test("a client that sends no resource indicator (Codex CLI) gets a token for /mcp", async ({ page, baseURL, playwright }) => {
  const flow = await sdkFlow(baseURL!, unique("no-resource"))
  const authorize = new URL(flow.authorize)
  authorize.searchParams.delete("resource")
  const returned = await consent(page, authorize)
  const code = returned.searchParams.get("code")
  expect(code, returned.href).toBeTruthy()
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  try {
    const issued = await anonymous.post("/api/auth/oauth2/token", { form: { grant_type: "authorization_code", client_id: flow.client().client_id, code: code!, code_verifier: flow.verifier(), redirect_uri: callback } })
    expect(issued.ok(), await issued.text()).toBe(true)
    const tokens = await json(issued, Token)
    expect((await mcpRequest(anonymous, tokens.access_token)).status()).toBe(200)
    const refreshed = await anonymous.post("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", client_id: flow.client().client_id, refresh_token: tokens.refresh_token } })
    expect(refreshed.ok(), await refreshed.text()).toBe(true)
    expect((await mcpRequest(anonymous, (await json(refreshed, Token)).access_token)).status()).toBe(200)
  } finally {
    await anonymous.dispose()
  }
})

test("OAuth exchanges bind code, redirect, verifier and resource; refresh tokens are single use", async ({ page, request, baseURL, playwright }) => {
  const flow = await sdkFlow(baseURL!, unique("rotation"))
  const returned = await consent(page, flow.authorize)
  const code = returned.searchParams.get("code")!
  const form = { grant_type: "authorization_code", client_id: flow.client().client_id, code, code_verifier: flow.verifier(), redirect_uri: callback, resource: `${baseURL}/mcp` }
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  try {
    for (const change of [{ resource: "https://other.example/mcp" }, { redirect_uri: `${callback}/different` }, { code_verifier: "a".repeat(43) }]) {
      const fresh = await consent(page, flow.authorize)
      const response = await anonymous.post("/api/auth/oauth2/token", { form: { ...form, code: fresh.searchParams.get("code")!, ...change } })
      expect(response.status()).toBe(400)
      expect((await response.json()).error).toMatch(/invalid_target|invalid_grant/)
    }

    // Providers may consume a code on a failed proof. Use a new approval.
    flow.authorize.searchParams.set("prompt", "consent")
    const fresh = await consent(page, flow.authorize)
    const valid = { ...form, code: fresh.searchParams.get("code")! }
    const issued = await anonymous.post("/api/auth/oauth2/token", { form: valid })
    expect(issued.ok(), await issued.text()).toBe(true)
    const tokens = await json(issued, Token)
    const refreshForm = { grant_type: "refresh_token", client_id: form.client_id, refresh_token: tokens.refresh_token, resource: form.resource }
    expect((await anonymous.post("/api/auth/oauth2/token", { form: { ...refreshForm, resource: "https://other.example/mcp" } })).status()).toBe(400)
    const refreshed = await anonymous.post("/api/auth/oauth2/token", { form: refreshForm })
    expect(refreshed.ok(), await refreshed.text()).toBe(true)
    const rotated = await json(refreshed, Token)
    expect(rotated.refresh_token).not.toBe(tokens.refresh_token)
    expect((await mcpRequest(anonymous, rotated.access_token)).status()).toBe(200)
    expect((await anonymous.post("/api/auth/oauth2/token", { form: refreshForm })).status()).toBe(400)
    // Reuse tears down the family, not just the old refresh row.
    expect((await mcpRequest(anonymous, rotated.access_token)).status()).toBe(401)
    expect((await anonymous.post("/api/auth/oauth2/token", { form: valid })).status()).toBe(400)
    expect((await mcpRequest(request)).status()).toBe(401)
  } finally {
    await anonymous.dispose()
  }
})

test("OAuth daily cleanup deletes dead tokens and keeps live ones, reuse detection and each agent's last use", async ({ page, request, baseURL, playwright }) => {
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.244" } })
  const stored = (tokens: StoredOAuthTokens) => Schema.decodeUnknownSync(StoredPair)(JSON.parse(localState("stored", tokens)))
  const agents = async () => Schema.decodeUnknownSync(ConnectedAgents)(await (await request.get("/v1/connected-agents")).json())

  /** Hours from now, negative for the past. */
  const age = (tokens: StoredOAuthTokens, hours: { created: number; accessExpires: number; refreshExpires: number; revoked: number | null }) =>
    localState("age-pair", tokens, [JSON.stringify(hours)])

  try {
    const busy = await sdkFlow(baseURL!, unique("cleanup-busy"))

    const renew = (flow: typeof busy, tokens: StoredOAuthTokens) =>
      anonymous.post("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", client_id: flow.client().client_id, refresh_token: tokens.refresh_token!, resource: `${baseURL}/mcp` } })

    const longRevoked = await exchange(page, busy)
    const liveAccess = await json(await renew(busy, longRevoked), Token)
    const revokedDaysAgo = await json(await renew(busy, liveAccess), Token)
    const revokedHourAgo = await json(await renew(busy, revokedDaysAgo), Token)
    const live = await json(await renew(busy, revokedHourAgo), Token)

    age(longRevoked, { created: -9 * 24, accessExpires: -9 * 24, refreshExpires: 21 * 24, revoked: -8 * 24 })
    // Its refresh token is due to go, but deleting that would take this usable access token with it.
    age(liveAccess, { created: -9 * 24, accessExpires: 1, refreshExpires: 21 * 24, revoked: -8 * 24 })
    age(revokedDaysAgo, { created: -3 * 24, accessExpires: -3 * 24, refreshExpires: 27 * 24, revoked: -2 * 24 })
    age(revokedHourAgo, { created: -2, accessExpires: -2, refreshExpires: 30 * 24, revoked: -1 })

    const idleName = unique("cleanup-idle")
    const idle = await sdkFlow(baseURL!, idleName)
    const idleOlder = await exchange(page, idle)
    const idleNewest = await json(await renew(idle, idleOlder), Token)
    age(idleOlder, { created: -41 * 24, accessExpires: -41 * 24, refreshExpires: -11 * 24, revoked: null })
    age(idleNewest, { created: -40 * 24, accessExpires: -40 * 24, refreshExpires: -10 * 24, revoked: null })
    localState("fill-dead", idleOlder, ["2500"])
    expect(JSON.parse(localState("count-dead"))).toEqual({ access: 2500, refresh: 2500 })

    const before = await agents()
    expect(before.find((agent) => agent.name === idleName)!.lastUsedAt).toBeLessThan(Date.now() - 39 * 24 * 60 * 60 * 1000)

    await maintain(request, Date.now())

    expect(JSON.parse(localState("count-dead"))).toEqual({ access: 0, refresh: 0 })
    expect(stored(longRevoked)).toEqual({ access: false, refresh: false })
    expect(stored(liveAccess)).toEqual({ access: true, refresh: true })
    expect(stored(revokedDaysAgo)).toEqual({ access: false, refresh: true })
    expect(stored(revokedHourAgo)).toEqual({ access: true, refresh: true })
    expect(stored(live)).toEqual({ access: true, refresh: true })
    expect(stored(idleOlder)).toEqual({ access: false, refresh: false })
    expect(stored(idleNewest)).toEqual({ access: true, refresh: true })
    expect(await agents()).toEqual(before)

    // A replay of a token whose row is gone is refused, and signs nobody out.
    expect((await renew(busy, longRevoked)).status()).toBe(400)
    expect((await mcpRequest(anonymous, liveAccess.access_token)).status()).toBe(200)
    expect((await mcpRequest(anonymous, live.access_token)).status()).toBe(200)
    const renewed = await json(await renew(busy, live), Token)
    expect((await mcpRequest(anonymous, renewed.access_token)).status()).toBe(200)

    // A replay of one revoked an hour ago still signs the whole family out.
    expect((await renew(busy, revokedHourAgo)).status()).toBe(400)
    expect((await mcpRequest(anonymous, renewed.access_token)).status()).toBe(401)
    expect((await renew(busy, renewed)).status()).toBe(400)
    await test.info().attach("oauth-cleanup.json", { body: JSON.stringify({ deadPairsDeleted: 2500, lastUsedUnchanged: true, recentReplaySignedOut: true }), contentType: "application/json" })
  } finally {
    await anonymous.dispose()
  }
})

test("OAuth a client that asks for mcp alone still gets a refresh token", async ({ page, baseURL, playwright }) => {
  const flow = await sdkFlow(baseURL!, unique("scanner"))
  flow.authorize.searchParams.set("scope", "mcp")
  const returned = await consent(page, flow.authorize)
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  try {
    const form = { grant_type: "authorization_code", client_id: flow.client().client_id, code: returned.searchParams.get("code")!, code_verifier: flow.verifier(), redirect_uri: callback, resource: `${baseURL}/mcp` }
    const issued = await anonymous.post("/api/auth/oauth2/token", { form })
    expect(issued.ok(), await issued.text()).toBe(true)
    const tokens = await json(issued, Token)
    const refreshed = await anonymous.post("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", client_id: form.client_id, refresh_token: tokens.refresh_token, resource: form.resource } })
    expect(refreshed.ok(), await refreshed.text()).toBe(true)
    expect((await mcpRequest(anonymous, (await json(refreshed, Token)).access_token)).status()).toBe(200)
  } finally {
    await anonymous.dispose()
  }
})

test("OAuth signed-out clients resume from the real password sign-in page", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const page = await context.newPage()

  try {
    const flow = await sdkFlow(baseURL!, unique("signin"))
    await page.goto(flow.authorize.href)
    await expect(page).toHaveURL(/\/agent-sign-in\?/)
    await page.getByLabel("Email", { exact: true }).fill(OWNER.email)
    await page.getByLabel("Password", { exact: true }).fill(OWNER.password)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Connect an agent" })).toBeVisible()
    await expect(page.getByText("Owner's workspace", { exact: true })).toBeVisible()
    await page.route(`${callback}**`, (route) => route.fulfill({ body: "Denied" }))
    await page.getByRole("button", { name: "Deny", exact: true }).click()
    await page.waitForURL(`${callback}**`)
    expect(new URL(page.url()).searchParams.get("error")).toBe("access_denied")
  } finally {
    await context.close()
  }
})

test("OAuth registration accepts HTTPS and exact loopback callbacks, rejects unsafe schemes, and rate limits", async ({ playwright, baseURL }) => {
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.240" } })
  const register = (uri: string) => anonymous.post("/api/auth/oauth2/register", { data: { client_name: "Registration validation", redirect_uris: [uri], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] } })

  try {
    for (const uri of ["https://client.example/callback", "http://localhost:19999/callback", callback]) {
      const response = await register(uri)
      expect(response.status(), await response.text()).toBe(201)
      expect((await json(response, Registration)).client_id).toBeTruthy()
    }

    for (const uri of ["http://evil.example/callback", "javascript:alert(1)", "file:///tmp/client", "https://client.example/callback#fragment", "https://user:pass@client.example/callback", "myapp:/callback"]) {
      expect((await register(uri)).status()).toBe(400)
    }

    // Exactly ten requests per hour, including rejected attempts.
    expect((await register(callback)).status()).toBe(201)
    expect((await register(callback)).status()).toBe(429)
  } finally {
    await anonymous.dispose()
  }
})

test("OAuth registration accepts the callbacks Claude, Claude Code and ChatGPT send", async ({ playwright, baseURL }) => {
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.243" } })

  try {
    for (const uri of [
      "https://claude.ai/api/mcp/auth_callback",
      "https://claude.com/api/mcp/auth_callback",
      "http://localhost:54321/callback",
      "http://127.0.0.1:54321/callback",
      "https://chatgpt.com/connector_platform_oauth_redirect",
      "https://chatgpt.com/connector/oauth/abc123def456",
    ]) {
      const response = await anonymous.post("/api/auth/oauth2/register", { data: { client_name: "Directory client", redirect_uris: [uri], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] } })
      expect(response.status(), `${uri}: ${await response.text()}`).toBe(201)
    }
  } finally {
    await anonymous.dispose()
  }
})

test("OpenAI's domain challenge is the configured token as plain text and nothing else", async ({ playwright, baseURL }) => {
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  try {
    const response = await anonymous.get("/.well-known/openai-apps-challenge")

    expect(response.status()).toBe(200)
    expect(response.headers()["content-type"]).toBe("text/plain")
    expect(await response.text()).toBe("e2e-openai-challenge-token")
  } finally {
    await anonymous.dispose()
  }
})

test("OAuth registration enforces the callback count and length boundaries", async ({ playwright, baseURL }) => {
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.242" } })
  const registration = (redirects: Array<string>, name = "Callback limits") => ({ client_name: name, redirect_uris: redirects, token_endpoint_auth_method: "none" })
  const register = (redirects: Array<string>) => anonymous.post("/api/auth/oauth2/register", { data: registration(redirects) })
  const redirects = Array.from({ length: 128 }, (_, index) => `https://client.example/callback/${index}`)
  const prefix = "https://client.example/"
  const longest = prefix + "a".repeat(2048 - prefix.length)

  try {
    const most = await register(redirects)
    expect(most.status(), await most.text()).toBe(201)
    expect((await register([...redirects, "https://client.example/one-more"])).status()).toBe(400)
    const maxLength = await register([longest])
    expect(maxLength.status(), await maxLength.text()).toBe(201)
    expect((await register([`${longest}a`])).status()).toBe(400)
    const overhead = new TextEncoder().encode(JSON.stringify(registration([callback], ""))).byteLength
    const maxName = "a".repeat(32 * 1024 - overhead)
    const maxMetadata = await anonymous.post("/api/auth/oauth2/register", { data: registration([callback], maxName) })
    expect(maxMetadata.status(), await maxMetadata.text()).toBe(201)
    expect((await anonymous.post("/api/auth/oauth2/register", { data: registration([callback], `${maxName}a`) })).status()).toBe(400)
  } finally {
    await anonymous.dispose()
  }
})

test("OAuth stores only hashes, isolates workspaces, and refuses wrong-audience and expired tokens", async ({ page, browser, request, baseURL, playwright }) => {
  const flow = await sdkFlow(baseURL!, unique("storage"))
  const tokens = await exchange(page, flow)
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })
  const other = await freshUser(browser, baseURL!)

  try {
    const audit = JSON.parse(localState("audit", tokens))
    const me = await (await request.get("/v1/me")).json()
    expect(audit).toEqual({ hashedAccess: true, hashedRefresh: true, plaintext: false, workspace: me.workspaceId, resources: [`${baseURL}/mcp`], scopes: expect.arrayContaining(["mcp", "offline_access"]) })
    const otherPost = await (await other.request.post("/v1/posts", { data: { body: "Not the OAuth caller's workspace" } })).json()
    expect((await anonymous.get(`/v1/posts/${otherPost.id}`, { headers: { authorization: `Bearer ${tokens.access_token}` } })).status()).toBe(404)
    localState("wrong-resource", tokens)
    expect((await mcpRequest(anonymous, tokens.access_token)).status()).toBe(401)
    expect(await auth(flow.provider, flow.options)).toBe("AUTHORIZED")
    const refreshed = flow.tokens()
    expect((await mcpRequest(anonymous, refreshed.access_token)).status()).toBe(200)
    localState("expire-access", refreshed)
    expect((await mcpRequest(anonymous, refreshed.access_token)).status()).toBe(401)
    localState("expire-refresh", refreshed)
    expect((await anonymous.post("/api/auth/oauth2/token", { form: { client_id: flow.client().client_id, grant_type: "refresh_token", refresh_token: refreshed.refresh_token!, resource: `${baseURL}/mcp` } })).status()).toBe(400)
    expect(JSON.parse(localState("revocation-fence", refreshed))).toEqual({ accessFenced: true, refreshFenced: true })
    await test.info().attach("oauth-storage.json", { body: JSON.stringify(audit), contentType: "application/json" })
  } finally {
    await anonymous.dispose()
    await other.context.close()
  }
})

test("OAuth bounds DCR at 1000 clients and reclaims unused registrations after 24 hours", async ({ playwright, baseURL }) => {
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.241" } })
  const register = () => anonymous.post("/api/auth/oauth2/register", { data: { client_name: "Capacity check", redirect_uris: [callback], token_endpoint_auth_method: "none" } })

  try {
    expect(JSON.parse(localState("cap-fill"))).toEqual({ capped: true, count: 1000 })
    expect((await register()).status()).toBe(429)
    localState("cap-age")
    const accepted = await register()
    expect(accepted.status(), await accepted.text()).toBe(201)
  } finally {
    localState("cap-clean")
    await anonymous.dispose()
  }
})
