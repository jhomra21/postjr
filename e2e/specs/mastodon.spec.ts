/**
 * The Mastodon connect flow, through PostJr's real Mastodon adapter talking to
 * the fake network's Mastodon servers (e2e/fake/mastodon.ts), one fake server
 * per domain. It pins the callback's answers (/accounts redirect and its
 * `connected`, `reconnected` and `error` keys), so a change to their branch
 * order or wording fails here.
 *
 * Failure modes guarded against:
 * - PostJr registers with a server on every connect, or not once per server, or reuses one server's app for another
 * - the consent URL loses its redirect URI, scope, state or PKCE challenge, or asks a first account to sign in again
 * - a second account on a server is not asked to sign in again, so the browser's account is connected a second time
 * - a denied consent, a code-less callback or a refused exchange connects an account
 * - a callback that carries both a code and error=access_denied exchanges the code before it reads the error
 * - an unknown or already used state connects, or is answered as a denial or a refusal (the state is read first)
 * - a refused exchange or a wrong account is reported as success, or changes the channel it was meant to reconnect
 * - a reconnect adds a second channel, or a different account overwrites the channel
 * - a server that is down or that is not Mastodon starts a connect
 * - the access token or the app's client secret reaches the browser (a redirect, an answer, the cookies)
 */
import { Schema } from "effect"
import { Channel } from "../../packages/domain/src/api.ts"
import { type APIRequestContext, ConsentUrl, expect, FAKE, json, receiptsFor, test, unique } from "../support.ts"

const EXPIRED = "The sign-in link expired. Try connecting again."
const DENIED = "Mastodon did not grant access."
const HINT = "Mastodon connects the account signed in on that server in this browser. For another account, sign out there first."
const SCOPE = "read:accounts read:statuses write:statuses write:media"

/** What a browser must never see: the fake's access tokens (`masto-<handle>-<n>`) and client secrets (`secret-<n>`). */
const SECRETS = /masto-|secret-/

const newDomain = () => `${unique("m")}.example`

const startAt = async (request: APIRequestContext, domain: string) => {
  const start = await request.post("/v1/channels/mastodon/connect", { data: { instance: domain } })
  expect(start.status(), await start.text()).toBe(200)
  const body = await start.text()
  expect(body).not.toMatch(SECRETS)

  return new URL((await json(start, ConsentUrl)).url)
}

/** Approves at the server's consent page as `account` and answers the callback's address. */
const approve = async (request: APIRequestContext, consent: URL, account: string) => {
  consent.searchParams.set("__handle", account)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  expect(approved.status()).toBe(302)

  return new URL(approved.headers().location!)
}

/** Follows the callback once and answers where /accounts was asked to look, as query keys. */
const follow = async (request: APIRequestContext, callback: URL) => {
  const done = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })
  expect(done.status()).toBe(302)
  const location = done.headers().location!
  expect(location).not.toMatch(SECRETS)
  const back = new URL(location, "http://x")
  expect(back.pathname).toBe("/accounts")

  return Object.fromEntries(back.searchParams)
}

const connect = async (request: APIRequestContext, domain: string, account: string) => follow(request, await approve(request, await startAt(request, domain), account))

const channels = async (request: APIRequestContext) => {
  const response = await request.get("/v1/channels")
  expect(await response.text()).not.toMatch(SECRETS)

  return json(response, Schema.Array(Channel))
}

const mastodonChannels = async (request: APIRequestContext, domain: string) => (await channels(request)).filter((c) => c.network === "mastodon" && c.handle.endsWith(`@${domain}`))

const reconnectUrl = async (request: APIRequestContext, channelId: string) => {
  const start = await request.post(`/v1/channels/${channelId}/reconnect`)
  expect(start.status(), await start.text()).toBe(200)

  return new URL((await json(start, ConsentUrl)).url)
}

const registrations = (domain: string) => receiptsFor([domain]).filter((r) => r.path.endsWith("/api/v1/apps"))

test("PostJr registers once per server, sends the consent URL it needs, and reuses the app on the next connect", async ({ request, baseURL }) => {
  const domain = newDomain()
  const consent = await startAt(request, domain)
  expect(`${consent.origin}${consent.pathname}`).toBe(`${FAKE()}/mastodon/${domain}/oauth/authorize`)
  const query = Object.fromEntries(consent.searchParams)

  expect(query).toEqual({
    response_type: "code",
    client_id: expect.stringMatching(/^app-/),
    redirect_uri: `${baseURL}/v1/channels/mastodon/callback`,
    scope: SCOPE,
    state: expect.stringMatching(/^.{20,}$/),
    code_challenge: expect.stringMatching(/^.{40,}$/),
    code_challenge_method: "S256",
  })

  expect(registrations(domain)).toHaveLength(1)

  // A second connect to the same server, left unfinished, registers nothing and gets the same app and a fresh state.
  const again = await startAt(request, domain)
  expect(again.searchParams.get("client_id")).toBe(query.client_id)
  expect(again.searchParams.get("state")).not.toBe(query.state)
  expect(registrations(domain)).toHaveLength(1)

  // Another server is another app.
  const other = newDomain()
  expect((await startAt(request, other)).searchParams.get("client_id")).not.toBe(query.client_id)
  expect(registrations(other)).toHaveLength(1)
  expect(registrations(domain)).toHaveLength(1)
})

test("an approved consent connects the account, and the same account again is a reconnect of the same channel", async ({ request }) => {
  const domain = newDomain()
  const account = unique("alice")
  const back = await connect(request, domain, account)
  expect(Object.keys(back)).toEqual(["connected"])
  const [channel] = await mastodonChannels(request, domain)
  expect(back.connected).toBe(channel!.id)
  expect(channel).toMatchObject({ network: "mastodon", handle: `@${account}@${domain}`, displayName: `Fake ${account}`, status: "active" })
  // The server's limits are stored with the channel.
  expect(channel!.limits).toMatchObject({ maxChars: 777, maxImages: 3 })

  // The first account on a server is not asked to sign in again; nor is its own reconnect.
  const consent = await reconnectUrl(request, channel!.id)
  expect(consent.searchParams.has("prompt")).toBe(false)
  expect(consent.searchParams.has("force_login")).toBe(false)
  expect(await follow(request, await approve(request, consent, account))).toEqual({ reconnected: channel!.id })
  expect(await mastodonChannels(request, domain)).toHaveLength(1)
  expect(registrations(domain)).toHaveLength(1)
})

test("a second account on a server asks it to sign in again and is its own channel", async ({ request }) => {
  const domain = newDomain()
  const [first, second] = [unique("first"), unique("second")]
  expect(await connect(request, domain, first)).toEqual({ connected: expect.any(String) })
  const consent = await startAt(request, domain)
  expect(consent.searchParams.get("prompt")).toBe("login")
  expect(consent.searchParams.get("force_login")).toBe("true")
  expect(await follow(request, await approve(request, consent, second))).toEqual({ connected: expect.any(String) })
  expect((await mastodonChannels(request, domain)).map((c) => c.handle).sort()).toEqual([`@${first}@${domain}`, `@${second}@${domain}`].sort())
  expect(registrations(domain)).toHaveLength(1)
})

test("a reconnect that signs in a different account is refused and changes nothing", async ({ request }) => {
  const domain = newDomain()
  const [account, stranger] = [unique("alice"), unique("bob")]
  await connect(request, domain, account)
  const [before] = await mastodonChannels(request, domain)
  const callback = await approve(request, await reconnectUrl(request, before!.id), stranger)
  const back = await follow(request, callback)

  expect(back).toEqual({ error: `You signed in to Mastodon as @${stranger}@${domain}, not @${account}@${domain}. Nothing changed. ${HINT}` })
  expect(await mastodonChannels(request, domain)).toEqual([before])
})

test("a denied consent, a callback without a code and an unknown or used state each connect nothing, in that order of precedence", async ({ page, request }) => {
  const domain = newDomain()

  // Denied at the server's consent page, in the browser.
  await page.goto((await startAt(request, domain)).toString())
  await page.getByLabel("Mastodon handle").fill(unique("denied"))
  await page.getByRole("button", { name: "Deny" }).click()
  await page.waitForURL(/\/accounts\?/)
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ error: DENIED })
  expect(JSON.stringify(await page.context().storageState())).not.toMatch(SECRETS)
  expect(await mastodonChannels(request, domain)).toEqual([])

  // An approved code that comes with error=access_denied is a denial: the error is read before the code is exchanged.
  const denied = await approve(request, await startAt(request, domain), unique("replay"))
  const replayState = denied.searchParams.get("state")!
  expect(denied.searchParams.get("code")).toEqual(expect.any(String))
  denied.searchParams.set("error", "access_denied")
  expect(await follow(request, denied)).toEqual({ error: DENIED })
  expect(await mastodonChannels(request, domain)).toEqual([])

  // The denial spends the state, so the same callback again is an expired link, not a second denial.
  expect(await follow(request, denied)).toEqual({ error: EXPIRED })

  // No code and no error is a denial too.
  const bare = await approve(request, await startAt(request, domain), unique("bare"))
  bare.searchParams.delete("code")
  expect(await follow(request, bare)).toEqual({ error: DENIED })

  // An unknown state is expired even when the query says denied: the state is read first.
  expect(await follow(request, new URL(`${denied.origin}${denied.pathname}?state=${replayState}x&error=access_denied`))).toEqual({ error: EXPIRED })
  expect(await follow(request, new URL(`${denied.origin}${denied.pathname}?state=unknown&code=whatever`))).toEqual({ error: EXPIRED })
  expect(await mastodonChannels(request, domain)).toEqual([])
})

test("a code the server refuses is reported with its message and connects nothing, new or reconnect", async ({ request }) => {
  const domain = newDomain()
  const refused = `Mastodon refused the connection: The provided authorization grant is invalid, expired, revoked, or does not match the redirect URI.`
  const callback = await approve(request, await startAt(request, domain), unique("bad"))
  callback.searchParams.set("code", "not-a-code")
  expect(await follow(request, callback)).toEqual({ error: refused })
  expect(await mastodonChannels(request, domain)).toEqual([])

  // A code spent once is refused the second time, on a fresh state.
  const account = unique("alice")
  await connect(request, domain, account)
  const [channel] = await mastodonChannels(request, domain)
  const used = await approve(request, await reconnectUrl(request, channel!.id), account)
  const spent = new URL(used)
  expect(await follow(request, used)).toEqual({ reconnected: channel!.id })
  spent.searchParams.set("state", (await approve(request, await reconnectUrl(request, channel!.id), account)).searchParams.get("state")!)
  expect(await follow(request, spent)).toEqual({ error: refused })
  expect((await mastodonChannels(request, domain)).map((c) => [c.id, c.handle])).toEqual([[channel!.id, channel!.handle]])
})

test("a server that is down or not a server stops the connect before any consent", async ({ request }) => {
  const down = newDomain()
  await request.post(`${FAKE()}/__mastodon/down?domain=${down}`)
  const start = await request.post("/v1/channels/mastodon/connect", { data: { instance: down } })
  expect(start.status()).toBe(400)
  expect(await start.json()).toMatchObject({ message: `${down} did not answer as a Mastodon server (503).` })
  expect(registrations(down)).toHaveLength(0)

  const invalid = await request.post("/v1/channels/mastodon/connect", { data: { instance: "not a server" } })
  expect(invalid.status()).toBe(400)
  expect(await invalid.json()).toMatchObject({ message: "Enter a Mastodon server, such as mastodon.social." })
})
