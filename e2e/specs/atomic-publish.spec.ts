/**
 * The composer autosaves a draft as it is written, so publishing from it is
 * one revision-checked update that carries the schedule.
 *
 * Failure modes guarded against:
 * - saving succeeds but a separate schedule request never reaches the server
 * - sequential or overlapping retries create duplicate posts/publications
 * - a committed response is dropped while hidden and the composer never resumes
 * - validation writes a draft, variants or publications before returning 422
 * - stale edits overwrite content, or replayed edits replace publications again
 * - removed targets retain a live schedule after an edit
 * - a supplied id exposes or changes another workspace's post
 * - HTTP errors are retried, or network failures retry without a bound
 * - keepalive is omitted or the retry changes the captured payload
 * - a retry of a create or edit that arrives after its scheduled time is refused as past instead of answering the saved post, or a new
 *   request with a past time is accepted or writes something
 */
import { Schema } from "effect"
import { Post, Publication } from "../../packages/domain/src/api.ts"
import { addAccounts, expect, test, type APIRequestContext, type Page, signUp, newAccount } from "../support.ts"
import { attachReceipts, clientId, connectFake, fakePosts, json, later, pause, SIGNED_OUT, tick, unique, untilState } from "../support.ts"

const postId = clientId

const receipt = <A>(name: string, value: A) =>
  test.info().attach(`${name}.json`, { body: JSON.stringify(value, null, 2), contentType: "application/json" })

/** A post as these tests write it: what POST and PATCH /v1/posts take, with the schedule's channels as a plain list. */
interface SaveInput {
  readonly id?: string
  readonly body: string
  readonly media?: ReadonlyArray<{ readonly assetId: string; readonly alt?: string }>
  readonly variants?: ReadonlyArray<{ readonly channelId: string; readonly body: string | null }>
  readonly channelIds?: ReadonlyArray<string>
  readonly schedule?: { readonly channelIds: ReadonlyArray<string>; readonly dueAt?: number }
  readonly expectedRevision?: number
}

const save = async (request: APIRequestContext, data: SaveInput, id?: string): Promise<Post> => {
  const response = id ? await request.patch(`/v1/posts/${id}`, { data }) : await request.post("/v1/posts", { data })
  expect(response.status(), await response.text()).toBe(200)

  return json(response, Post)
}

/** The window of a page whose init script in the first test records the writes the client makes. */
type Instrumented = Window & { __postRequests?: Array<{ method: string; path: string; keepalive: boolean }> }

/** A written draft, autosaved, with its publish still to come. */
const prepare = async (page: Page, handle: string) => {
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Atomic publish")
  await addAccounts(page, handle)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
}

const visibility = (page: Page, state: string) => page.evaluate((state) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state })
  document.dispatchEvent(new Event("visibilitychange"))
}, state)

test("composer publishes in one keepalive request without a schedule call", async ({ page, request }) => {
  const handle = unique("atomic-ui")
  await connectFake(request, handle)
  // Before the page loads: the client keeps the fetch it finds first.
  await page.addInitScript(() => {
    const original = window.fetch
    const requests: Array<{ method: string; path: string; keepalive: boolean }> = []
    Object.defineProperty(window, "__postRequests", { value: requests })
    Object.defineProperty(window, "fetch", { value: (input: RequestInfo | URL, init?: RequestInit) => {
      // The client calls fetch with the whole URL.
      const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname

      if ((init?.method === "POST" || init?.method === "PATCH") && path.startsWith("/v1/posts")) {
        requests.push({ method: init.method, path, keepalive: init?.keepalive ?? false })
      }

      return original(input, init)
    } })
  })
  await prepare(page, handle)
  const writes: string[] = []
  page.on("request", (r) => { if (["POST", "PATCH"].includes(r.method()) && r.url().includes("/v1/posts")) writes.push(`${r.method()} ${new URL(r.url()).pathname}`) })
  await page.getByRole("button", { name: "Post now", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toBeVisible()
  await expect.poll(() => fakePosts(request, handle)).toHaveLength(1)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatch(/^PATCH \/v1\/posts\/[0-9A-Z]{26}$/)
  // The autosaves went out plainly; the publish alone asked to outlive the page.

  const sent = await page.evaluate(() => {
    const instrumented: Instrumented = window

    return instrumented.__postRequests!
  })

  expect(sent.filter((s) => s.keepalive)).toEqual([{ method: "PATCH", path: expect.stringMatching(/^\/v1\/posts\/[0-9A-Z]{26}$/), keepalive: true }])
  await receipt("one-request", { writes, sent })
  await attachReceipts(handle)
})

test("identical create retries, including overlapping requests, publish once per channel", async ({ request }) => {
  const handles = [unique("atomic-a"), unique("atomic-b")]
  const channels = await Promise.all(handles.map((handle) => connectFake(request, handle)))
  const data = { id: postId(), body: "One intent", variants: [{ channelId: channels[0]!.id, body: "Variant" }], schedule: { channelIds: channels.map((c) => c.id) } }
  const [a, b] = await Promise.all([save(request, data), save(request, data)])
  const c = await save(request, data)
  expect(a.id).toBe(data.id)
  expect(b.id).toBe(a.id)
  expect(c.publications.map((p) => p.id)).toEqual(a.publications.map((p) => p.id))
  expect(a.publications).toHaveLength(2)
  expect(c.variants).toEqual(data.variants)

  for (const pub of c.publications) await untilState(request, pub.id, ["published"])
  const publishedReplay = await save(request, data)
  expect(publishedReplay.publications.map((p) => p.id)).toEqual(c.publications.map((p) => p.id))

  for (const handle of handles) {
    expect(await fakePosts(request, handle)).toHaveLength(1)
    await attachReceipts(handle)
  }

  const rows = await json(await request.get("/v1/posts?limit=200"), Schema.Array(Post))
  expect(rows.filter((p) => p.id === data.id)).toHaveLength(1)
  const pubs = await json(await request.get("/v1/publications?limit=500"), Schema.Array(Publication))
  expect(pubs.filter((p) => p.postId === data.id)).toHaveLength(2)
  expect((await request.post("/v1/posts", { data: { ...data, body: "Different intent" } })).status()).toBe(409)
  await receipt("create-replays", { a, b, c, publishedReplay })
})

test("a dropped committed response retries the identical request after becoming visible", async ({ page, request }) => {
  const handle = unique("atomic-dropped")
  await connectFake(request, handle)
  await prepare(page, handle)
  const bodies: string[] = []
  let committed: Post | undefined
  await page.route("**/v1/posts/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue()
    bodies.push(route.request().postData()!)

    if (bodies.length > 1) return route.continue()
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    committed = await response.json()
    await visibility(page, "hidden")
    await route.abort("failed")
  })
  await page.getByRole("button", { name: "Post now", exact: true }).click()
  await expect.poll(() => committed?.id).toBeTruthy()
  // The composer's own status; the sidebar can carry a reconnect notice (role status) from an earlier test's channel.
  await expect(page.getByRole("main").getByRole("status").filter({ hasText: "Publishing" })).toHaveText("Publishing…")
  expect(bodies).toHaveLength(1)
  await page.screenshot({ path: test.info().outputPath("retry-hidden.png") })
  await visibility(page, "visible")
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toBeVisible()
  expect(bodies).toHaveLength(2)
  expect(bodies[1]).toBe(bodies[0])
  await untilState(request, committed!.publications[0]!.id, ["published"])
  expect(await fakePosts(request, handle)).toHaveLength(1)
  const saved = await json(await request.get(`/v1/posts/${committed!.id}`), Post)
  expect(saved.publications.map((p) => p.id)).toEqual(committed!.publications.map((p) => p.id))
  await receipt("dropped-response", { bodies, committed, saved })
  await attachReceipts(handle)
})

test("invalid create and update schedules write nothing", async ({ request }) => {
  const handle = unique("atomic-invalid")
  const channel = await connectFake(request, handle)
  const checks = []

  for (const input of [
    { body: "Missing channel", schedule: { channelIds: ["missing"] } },
    { body: "x".repeat(501), schedule: { channelIds: [channel.id] } },
    { body: "Missing media", media: [{ assetId: "missing", alt: "Alt" }], schedule: { channelIds: [channel.id] } },
    { body: "Bad variant", variants: [{ channelId: "missing", body: "Variant" }], schedule: { channelIds: [channel.id] } },
  ]) {
    const id = postId()
    const response = await request.post("/v1/posts", { data: { ...input, id } })
    expect(response.status()).toBe(422)
    expect((await request.get(`/v1/posts/${id}`)).status()).toBe(404)
    const pubs = await json(await request.get("/v1/publications?limit=500"), Schema.Array(Publication))
    expect(pubs.filter((p) => p.postId === id)).toEqual([])
    checks.push({ id, status: response.status(), error: await response.json() })
  }

  const original = await save(request, { body: "Preserve me", schedule: { channelIds: [channel.id], dueAt: later() } })
  const response = await request.patch(`/v1/posts/${original.id}`, { data: { body: "Invalid edit", expectedRevision: original.revision, schedule: { channelIds: ["missing"] } } })
  expect(response.status()).toBe(422)
  expect(await (await request.get(`/v1/posts/${original.id}`)).json()).toEqual(original)
  expect((await request.post("/v1/posts", { data: { id: "invalid", body: "Invalid id" } })).status()).toBe(422)
  expect(await fakePosts(request, handle)).toEqual([])
  await receipt("validation-no-writes", checks)
})

test("edit and reschedule retries keep one current revision and cancel removed targets", async ({ request }) => {
  const handles = [unique("atomic-edit"), unique("atomic-removed")]
  const channels = await Promise.all(handles.map((h) => connectFake(request, h)))
  const original = await save(request, { body: "Original", schedule: { channelIds: channels.map((c) => c.id), dueAt: later() } })

  const data = { body: "Edited", expectedRevision: original.revision, variants: [{ channelId: channels[0]!.id, body: "Edited variant" }],
    schedule: { channelIds: [channels[0]!.id], dueAt: later(180) } }

  const [a, b] = await Promise.all([save(request, data, original.id), save(request, data, original.id)])
  const c = await save(request, data, original.id)
  expect(a.revision).toBe(2)
  expect(b).toEqual(a)
  expect(c).toEqual(a)
  expect(c.publications).toHaveLength(1)

  // The account that stays keeps its copy, and only the removed one's is cancelled.
  expect(await Promise.all(channels.map(async (channel) => {
    const { id } = original.publications.find((p) => p.channelId === channel.id)!

    return (await (await request.get(`/v1/publications/${id}`)).json()).state
  }))).toEqual(["scheduled", "cancelled"])
  expect(c.publications[0]!.id).toBe(original.publications.find((p) => p.channelId === channels[0]!.id)!.id)
  const all = await json(await request.get("/v1/publications?limit=500"), Schema.Array(Publication))
  // The removed account's cancelled copy has no newer one, so the list keeps it.
  expect(all.filter((p) => p.postId === original.id).map((p) => [p.channelId, p.state])).toEqual(expect.arrayContaining([[channels[1]!.id, "cancelled"], [channels[0]!.id, "scheduled"]]))
  expect(all.filter((p) => p.postId === original.id)).toHaveLength(2)
  expect((await request.patch(`/v1/posts/${original.id}`, { data: { ...data, body: "Stale edit" } })).status()).toBe(409)
  expect((await request.patch(`/v1/posts/${original.id}`, { data: { ...data, expectedRevision: undefined } })).status()).toBe(422)
  await tick(request, c.publications[0]!.dueAt)
  await untilState(request, c.publications[0]!.id, ["published"])
  const publishedReplay = await save(request, data, original.id)
  expect(publishedReplay.revision).toBe(2)
  expect(publishedReplay.publications.map((p) => p.id)).toEqual(c.publications.map((p) => p.id))
  expect((await fakePosts(request, handles[0]!)).map((p) => p.text)).toEqual(["Edited variant"])
  expect(await fakePosts(request, handles[1]!)).toEqual([])
  await receipt("edit-replays", { original, a, b, c, publishedReplay })
  await attachReceipts(handles[0]!)
})

test("the same create or edit sent again after its time has passed answers the saved post", async ({ request }) => {
  const channel = await connectFake(request, unique("atomic-late"))
  const draft = await save(request, { body: "Draft" })
  const dueAt = Date.now() + 5000
  const created = { id: postId(), body: "Late create", schedule: { channelIds: [channel.id], dueAt } }
  const edited = { body: "Late edit", expectedRevision: draft.revision, schedule: { channelIds: [channel.id], dueAt } }
  const first = [await save(request, created), await save(request, edited, draft.id)]
  await pause(dueAt - Date.now() + 500)

  const replays = [await request.post("/v1/posts", { data: created }), await request.patch(`/v1/posts/${draft.id}`, { data: edited })]

  for (const [i, replay] of replays.entries()) {
    expect.soft(replay.status(), await replay.text()).toBe(200)

    if (replay.ok()) expect.soft((await json(replay, Post)).publications.map((p) => p.id)).toEqual(first[i]!.publications.map((p) => p.id))
  }

  // Anything else with a past time is refused as before, and writes nothing.
  const fresh = postId()

  const refused = [
    await request.post("/v1/posts", { data: { ...created, id: fresh } }),
    await request.post("/v1/posts", { data: { ...created, body: "Another request, same id" } }),
    await request.patch(`/v1/posts/${draft.id}`, { data: { ...edited, body: "Stale and different" } }),
    await request.post(`/v1/posts/${draft.id}/schedule`, { data: edited.schedule }),
  ]

  for (const response of refused) {
    expect(response.status()).toBe(422)
    expect(await response.text()).toContain("Schedule time must be in the future.")
  }

  expect((await request.get(`/v1/posts/${fresh}`)).status()).toBe(404)
  expect((await request.post("/v1/posts", { data: { ...created, body: "Another request, same id", schedule: { ...created.schedule, dueAt: later() } } })).status()).toBe(409)
  await receipt("late-replays", { first, refused: refused.map((r) => r.status()) })
})

test("composer publishes an existing draft with one revision-checked update", async ({ page, request }) => {
  const handle = unique("atomic-edit-ui")
  await connectFake(request, handle)
  const draft = await save(request, { body: "Draft" })
  await page.goto(`/posts/${draft.id}`)
  await page.getByLabel("Text", { exact: true }).fill("Published edit")
  await addAccounts(page, handle)
  // The edit autosaved; the publish edits the revision that left.
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  const current = await json(await request.get(`/v1/posts/${draft.id}`), Post)
  expect(current).toMatchObject({ body: "Published edit", channelIds: expect.arrayContaining([expect.any(String)]) })
  const writes: { url: string; method: string; data: SaveInput }[] = []
  page.on("request", (r) => {
    if (["PATCH", "POST"].includes(r.method()) && r.url().includes("/v1/posts")) {
      writes.push({ url: r.url(), method: r.method(), data: r.postDataJSON() })
    }
  })
  await page.getByRole("button", { name: "Post now", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toBeVisible()
  expect(writes).toHaveLength(1)
  expect(writes[0]!.method).toBe("PATCH")
  expect(writes[0]!.url).toMatch(new RegExp(`/v1/posts/${draft.id}$`))
  expect(writes[0]!.data.expectedRevision).toBe(current.revision)
  const post = await json(await request.get(`/v1/posts/${draft.id}`), Post)
  expect(post.revision).toBe(current.revision + 1)
  expect(post.publications).toHaveLength(1)
  await untilState(request, post.publications[0]!.id, ["published"])
  const replay = await save(request, writes[0]!.data, draft.id)
  expect(replay.publications.map((p) => p.id)).toEqual(post.publications.map((p) => p.id))
  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual(["Published edit"])
  await receipt("composer-edit", { writes, post, replay })
  await attachReceipts(handle)
})

test("create refuses another workspace's id without exposing its post", async ({ request, playwright, baseURL }) => {
  const original = await save(request, { id: postId(), body: "Private content" })
  const other = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

  try {
    await signUp(other, baseURL!, newAccount("atomic-tenant", { name: "Other workspace" }), { quick: true })
    const response = await other.post("/v1/posts", { data: { id: original.id, body: original.body } })
    expect(response.status()).toBe(409)
    expect(await response.text()).not.toContain(original.body)
    expect((await other.get(`/v1/posts/${original.id}`)).status()).toBe(404)
    expect(await (await other.get("/v1/posts")).json()).toEqual([])
    expect(await (await other.get("/v1/publications")).json()).toEqual([])
    expect(await (await request.get(`/v1/posts/${original.id}`)).json()).toEqual(original)
    await receipt("foreign-id", { status: response.status(), error: await response.json() })
  } finally {
    await other.dispose()
  }
})

for (const status of [422, 503]) {
  test(`composer does not retry an HTTP ${status} response`, async ({ page, request }) => {
    const handle = unique("atomic-http")
    await connectFake(request, handle)
    await prepare(page, handle)
    let calls = 0
    await page.route("**/v1/posts/*", (route) => {
      calls++

      return route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ message: "Server refused" }) })
    })
    await page.getByRole("button", { name: "Post now", exact: true }).click()
    await expect(page.getByRole("alert")).toHaveText("Server refused")
    expect(calls).toBe(1)
    await receipt("http-no-retry", { status, calls })
  })
}

test("composer stops after three network retries", async ({ page, request }) => {
  const handle = unique("atomic-limit")
  await connectFake(request, handle)
  await prepare(page, handle)
  const bodies: string[] = []
  await page.route("**/v1/posts/*", (route) => {
    bodies.push(route.request().postData()!)

    return route.abort("failed")
  })
  await page.getByRole("button", { name: "Post now", exact: true }).click()
  await expect(page.getByRole("alert")).toBeVisible()
  expect(bodies).toHaveLength(4)
  expect(new Set(bodies).size).toBe(1)
  expect(await fakePosts(request, handle)).toEqual([])
  await receipt("bounded-network-retries", bodies)
})
