/**
 * The shared client (packages/client, docs/one-api-many-clients.md step 3),
 * derived from the API contract, against a running instance.
 *
 * Failure modes guarded against:
 * - a derived call sends a request the server reads differently (path, query encoding, payload)
 * - the API key, or a per-call Authorization, is not sent, or the wrong one wins
 * - a replacement fetch is used only for some calls (Effect reads it when each request runs), so a call leaves the process
 * - a declared error decodes as something else, or loses its status or Invalid's problems
 * - a status the contract does not declare, or a request that never got an answer, is reported as a declared error
 * - an upload loses its raw body or its media headers, or its errors do not decode as the contract declares
 * - an API key may manage API keys (the owner's rule: only a signed-in session can)
 */
import { readFileSync } from "node:fs"
import { Effect } from "effect"
import { CallerAuthorization, makeClient, type Problem, toProblem } from "@j-post/client"
import { connectFake, expect, test, unique, type APIRequestContext } from "../support.ts"

const PNG = readFileSync(new URL("../fixtures/landscape.png", import.meta.url))

const newKey = async (request: APIRequestContext) =>
  (await (await request.post("/v1/api-keys", { data: { name: unique("client") } })).json()) as { id: string; key: string }

/** Runs a call and answers its Problem when it fails, or null when it succeeds. */
const problemOf = <A, E>(effect: Effect.Effect<A, E>): Promise<Problem | null> =>
  Effect.runPromise(Effect.matchEffect(effect, { onFailure: toProblem, onSuccess: () => Effect.succeed(null) }))

test("derived calls reach the server as the contract says, with the API key or a per-call credential", async ({ request, baseURL }) => {
  const { key } = await newKey(request)
  const sent: Array<string> = []

  const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    sent.push(`${init?.method ?? (input instanceof Request ? input.method : "GET")} ${new URL(url).pathname}`)

    return globalThis.fetch(input, init)
  }) as typeof globalThis.fetch

  const client = await Effect.runPromise(makeClient({ baseUrl: baseURL, apiKey: key, fetch }))

  const channel = await connectFake(request, unique("cli"))
  const at = new Date(Math.ceil((Date.now() + 2 * 60 * 60_000) / 1000) * 1000).toISOString()
  const post = await Effect.runPromise(client.posts.create({ payload: { body: "From the client", schedule: { channelIds: [channel.id], at } } }))
  expect(post.publications.map((p) => p.dueAt)).toEqual([Date.parse(at)])
  const listed = await Effect.runPromise(client.publications.list({ query: { state: "scheduled,failed", channelId: channel.id, limit: 5 } }))
  expect(listed.map((p) => p.postId)).toContain(post.id)
  const me = await Effect.runPromise(client.account.me())
  expect(me.workspaceId).toBeTruthy()
  await Effect.runPromise(client.media.upload(new Blob([PNG]), { contentType: "image/png" }))
  // Every call went through the replacement fetch, the upload included.
  expect(sent).toEqual(["POST /v1/posts", "GET /v1/publications", "GET /v1/me", "POST /v1/media"])
  // The client's own key may not manage keys.
  expect(await problemOf(client.account.listKeys())).toMatchObject({ kind: "api", status: 403, tag: "Forbidden" })

  // A per-call Authorization wins over the client's key: a revoked one is refused.
  const other = await newKey(request)
  expect((await request.delete(`/v1/api-keys/${other.id}`)).ok()).toBe(true)
  const refused = await problemOf(client.account.me().pipe(Effect.provideService(CallerAuthorization, `Bearer ${other.key}`)))
  expect(refused).toMatchObject({ kind: "api", status: 401, tag: "Unauthorized" })
})

test("errors keep their status and problems; undeclared statuses and unanswered requests are told apart", async ({ request, baseURL }) => {
  const client = await Effect.runPromise(makeClient({ baseUrl: baseURL, apiKey: (await newKey(request)).key }))
  expect(await problemOf(client.posts.get({ params: { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV" } }))).toMatchObject({ kind: "api", status: 404, tag: "NotFound" })
  expect(await problemOf(client.posts.create({ payload: { body: "x", id: "not-a-ulid" } }))).toMatchObject({ kind: "api", status: 422, tag: "Invalid" })
  const channel = await connectFake(request, unique("cli-bad"))
  const bad = await problemOf(client.posts.create({ payload: { body: "x".repeat(501), schedule: { channelIds: [channel.id] } } }))
  expect(bad).toMatchObject({ kind: "api", status: 422, tag: "Invalid" })
  expect(bad?.kind === "api" && bad.problems && Object.keys(bad.problems)).toEqual([channel.id])

  const anonymous = await Effect.runPromise(makeClient({ baseUrl: baseURL }))
  expect(await problemOf(anonymous.account.me())).toMatchObject({ kind: "api", status: 401 })
  // An HTML error page from in front of the Worker is not shown as a message.
  const html = await Effect.runPromise(makeClient({ baseUrl: baseURL, fetch: (async () => new Response("<!doctype html><title>503</title>", { status: 503, headers: { "content-type": "text/html" } })) as unknown as typeof globalThis.fetch }))
  expect(await problemOf(html.system.health())).toEqual({ kind: "api", status: 503, tag: "HttpError", message: "Request failed (503)" })
  // A status no endpoint declares keeps its status and the body's text.
  const down = await Effect.runPromise(makeClient({ baseUrl: baseURL, fetch: (async () => new Response("Down for maintenance", { status: 503 })) as unknown as typeof globalThis.fetch }))
  expect(await problemOf(down.system.health())).toEqual({ kind: "api", status: 503, tag: "HttpError", message: "Down for maintenance" })
  // A request that gets no answer, as fetch reports a refused connection.
  const nowhere = await Effect.runPromise(makeClient({ baseUrl: baseURL, fetch: (() => Promise.reject(new TypeError("fetch failed"))) as unknown as typeof globalThis.fetch }))
  expect(await problemOf(nowhere.system.health())).toMatchObject({ kind: "network" })
})

test("an upload sends the raw file and decodes Media, or the contract's errors", async ({ request, baseURL }) => {
  const client = await Effect.runPromise(makeClient({ baseUrl: baseURL, apiKey: (await newKey(request)).key }))
  const media = await Effect.runPromise(client.media.upload(new Blob([PNG]), { contentType: "image/png" }))
  expect(media).toMatchObject({ kind: "image", mime: "image/png", bytes: PNG.byteLength })
  expect(await Effect.runPromise(client.media.get({ params: { id: media.id } }))).toMatchObject({ id: media.id })
  // With its size and length the upload reaches the file check, so the body and the headers both arrived: these bytes are no video.
  expect(await problemOf(client.media.upload(new Uint8Array(1000), { contentType: "video/mp4", width: 1080, height: 1920, durationMs: 5000 }))).toEqual({
    kind: "api", status: 422, tag: "Invalid", message: "The file is not an MP4 or QuickTime video.", problems: undefined,
  })
})
