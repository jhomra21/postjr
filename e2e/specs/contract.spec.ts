/**
 * The API contract every client reads (docs/one-api-many-clients.md, step 2):
 * a schedule's time as `dueAt` or `at`, and the endpoint docs in the OpenAPI
 * document.
 *
 * Failure modes guarded against:
 * - a schedule written with `at` is refused, or lands at another time than the same `dueAt`
 * - a schedule with both `dueAt` and `at`, or an `at` that is not an exact time, is accepted (and publishes now) instead of refused as Invalid:
 *   Date.parse alone reads "tomorrow 9" as a time in 2001, rolls 30 February over, and reads a time without an offset on the local clock
 * - a retried create that writes the same time as `at` instead of `dueAt` is taken for a different save (409)
 * - an endpoint reaches the OpenAPI document without a summary or description, so clients and the MCP tools have no text for it
 */
import { expect, test, type APIRequestContext } from "../support.ts"
import { clientId, connectFake, createPost, unique } from "../support.ts"

const HOUR = 60 * 60_000

const dueOf = (post: { publications: Array<{ dueAt: number }> }) => post.publications.map((p) => p.dueAt)

const invalid = async (response: Awaited<ReturnType<APIRequestContext["post"]>>, message: string) => {
  expect(response.status()).toBe(422)
  expect(((await response.json()) as { _tag: string; message: string })).toMatchObject({ _tag: "Invalid", message })
}

test("a schedule takes dueAt or at, never both, and an unreadable at is refused", async ({ request }) => {
  const channel = await connectFake(request, unique("when"))
  const due = Math.ceil((Date.now() + 2 * HOUR) / 1000) * 1000
  const at = new Date(due).toISOString()

  const viaAt = await request.post("/v1/posts", { data: { body: "Scheduled with at", schedule: { channelIds: [channel.id], at } } })
  expect(viaAt.ok(), await viaAt.text()).toBe(true)
  expect(dueOf(await viaAt.json())).toEqual([due])

  const post = await createPost(request, "Scheduled later with at")
  const scheduled = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], at: new Date(due + HOUR).toISOString() } })
  expect(scheduled.ok(), await scheduled.text()).toBe(true)
  expect(dueOf(await scheduled.json())).toEqual([due + HOUR])

  await invalid(await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], dueAt: due, at } }), "Send dueAt or at, not both.")
  for (const bad of ["tomorrow 9", "2026-02-30T00:00:00Z", at.replace("Z", "")]) {
    await invalid(
      await request.post("/v1/posts", { data: { body: "Never sent", schedule: { channelIds: [channel.id], at: bad } } }),
      `Cannot read the time "${bad}". Send an ISO 8601 time with an offset or Z, such as 2026-11-07T09:30:00Z.`,
    )
  }
  const revision = ((await (await request.get(`/v1/posts/${post.id}`)).json()) as { revision: number }).revision
  await invalid(
    await request.patch(`/v1/posts/${post.id}`, { data: { body: "Edited", expectedRevision: revision, schedule: { channelIds: [channel.id], dueAt: due, at } } }),
    "Send dueAt or at, not both.",
  )
  // An offset other than Z names the same instant.
  const edited = await request.patch(`/v1/posts/${post.id}`, {
    data: { body: "Edited", expectedRevision: revision, schedule: { channelIds: [channel.id], at: new Date(due + 2 * HOUR).toISOString().replace("Z", "+00:00") } },
  })
  expect(edited.ok(), await edited.text()).toBe(true)
  expect(dueOf(await edited.json()).filter((d) => d !== due + HOUR)).toEqual([due + 2 * HOUR])

  // In bulk, each item reads its own time; a bad one fails alone.
  const bulk = (await (await request.post("/v1/posts/bulk", {
    data: { posts: [{ body: "Bulk at", schedule: { channelIds: [channel.id], at } }, { body: "Bulk bad", schedule: { channelIds: [channel.id], at: "1" } }] },
  })).json()) as { results: Array<{ index: number; post?: { publications: Array<{ dueAt: number }> }; error?: { code: string } }> }
  expect(dueOf(bulk.results[0]!.post!)).toEqual([due])
  expect(bulk.results[1]!.error?.code).toBe("Invalid")
})

test("a create retried with the same time written as at replays instead of conflicting", async ({ request }) => {
  const channel = await connectFake(request, unique("replay"))
  const due = Math.ceil((Date.now() + 3 * HOUR) / 1000) * 1000
  const id = clientId()
  const first = await request.post("/v1/posts", { data: { id, body: "Same save", schedule: { channelIds: [channel.id], dueAt: due } } })
  expect(first.ok(), await first.text()).toBe(true)
  const again = await request.post("/v1/posts", { data: { id, body: "Same save", schedule: { channelIds: [channel.id], at: new Date(due).toISOString() } } })
  expect(again.status(), await again.text()).toBe(200)
  expect(((await again.json()) as { id: string; revision: number })).toMatchObject({ id, revision: 1 })
  const later = await request.post("/v1/posts", { data: { id, body: "Same save", schedule: { channelIds: [channel.id], at: new Date(due + HOUR).toISOString() } } })
  expect(later.status()).toBe(409)
})

test("a negative limit answers one row, not every row", async ({ request }) => {
  const channel = await connectFake(request, unique("limit"))
  for (const body of ["Limit one", "Limit two"]) {
    const post = await createPost(request, body)
    expect((await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], dueAt: Date.now() + 2 * HOUR } })).ok()).toBe(true)
  }
  // SQLite reads LIMIT -1 as no limit.
  expect(((await (await request.get(`/v1/publications?channelId=${channel.id}&limit=-1`)).json()) as Array<unknown>)).toHaveLength(1)
  expect(((await (await request.get("/v1/posts?limit=-1")).json()) as Array<unknown>)).toHaveLength(1)
})

test("every endpoint in the OpenAPI document has a summary", async ({ request }) => {
  const spec = (await (await request.get("/v1/openapi.json")).json()) as { paths: Record<string, Record<string, { summary?: string; description?: string }>> }
  const operations = Object.entries(spec.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => ({ at: `${method.toUpperCase()} ${path}`, ...op })))
  expect(operations.length).toBeGreaterThanOrEqual(35)
  expect(operations.filter((op) => !op.summary || !op.description).map((op) => op.at)).toEqual([])
  expect(spec.paths["/v1/publications"]!.get!.description).toContain("separated by commas")
})
