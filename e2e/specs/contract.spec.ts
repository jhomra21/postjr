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
 * - a post's canvas is not read back as sent (items reordered), a stale revision still writes it, an asset of another workspace or a 25th item is accepted,
 *   or omitting it on an edit keeps the old one (it must clear, like media)
 * - the channels a draft is addressed to are not read back as sent, a stale revision still writes them, another workspace's channel is accepted,
 *   an account that needs reconnecting cannot stay chosen on a draft, or one can be scheduled to
 * - a save answers the name an account had before it was disconnected under it, so an erased name is shown again
 */
import { Schema } from "effect"
import { BulkCreateResult, Invalid, Post } from "@postjr/domain/api"
import { expect, test, type APIRequestContext } from "../support.ts"
import { clientId, connectFake, createPost, fake, json, localDb, unique, untilState } from "../support.ts"
import { LANDSCAPE_PNG as PNG, SQUARE_JPG as JPG, uploadImage } from "../fixtures.ts"

const HOUR = 60 * 60_000

const dueOf = (post: { publications: ReadonlyArray<{ dueAt: number }> }) => post.publications.map((p) => p.dueAt)

const invalid = async (response: Awaited<ReturnType<APIRequestContext["post"]>>, message: string) => {
  expect(response.status()).toBe(422)
  expect((await json(response, Invalid)).message).toBe(message)
}

/** The problems a 422 lists, by field. */
const problemsOf = async (response: Awaited<ReturnType<APIRequestContext["post"]>>) => {
  expect(response.status()).toBe(422)

  return (await json(response, Invalid)).problems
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

  const revision = (await json(await request.get(`/v1/posts/${post.id}`), Post)).revision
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
  const bulk = await json(await request.post("/v1/posts/bulk", {
    data: { posts: [{ body: "Bulk at", schedule: { channelIds: [channel.id], at } }, { body: "Bulk bad", schedule: { channelIds: [channel.id], at: "1" } }] },
  }), BulkCreateResult)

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
  expect(await json(again, Post)).toMatchObject({ id, revision: 1 })
  const later = await request.post("/v1/posts", { data: { id, body: "Same save", schedule: { channelIds: [channel.id], at: new Date(due + HOUR).toISOString() } } })
  expect(later.status()).toBe(409)
})

test("an account disconnected right after a save is answered as it is now", async ({ request }) => {
  const channel = await connectFake(request, unique("erased"))
  const post = await createPost(request, "Disconnected under the save")
  const dueAt = Date.now() + 2 * HOUR
  const scheduled = await json(await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], dueAt } }), Post)
  const copy = scheduled.publications[0]!.id
  const name = `e2e_disconnect_${copy}`

  // What a disconnect that erases the account's name commits, landing after the save's own write of the copy and before its answer is read.
  localDb().sql(`CREATE TRIGGER ${name} AFTER UPDATE ON publication WHEN NEW.id = '${copy}' AND NEW.state = 'scheduled' BEGIN
    UPDATE channel SET status = 'disconnected', handle = 'Deleted account' WHERE id = '${channel.id}';
    UPDATE publication SET state = 'cancelled' WHERE id = NEW.id;
  END`)

  try {
    const moved = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], dueAt: dueAt + HOUR } })
    expect((await json(moved, Post)).publications).toMatchObject([{ id: copy, state: "cancelled", handle: "Deleted account" }])
  } finally {
    localDb().sql(`DROP TRIGGER ${name}`)
  }
})

test("a negative limit answers one row, not every row", async ({ request }) => {
  const channel = await connectFake(request, unique("limit"))

  for (const body of ["Limit one", "Limit two"]) {
    const post = await createPost(request, body)
    expect((await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [channel.id], dueAt: Date.now() + 2 * HOUR } })).ok()).toBe(true)
  }

  // SQLite reads LIMIT -1 as no limit.
  expect(await json(await request.get(`/v1/publications?channelId=${channel.id}&limit=-1`), Schema.Array(Schema.Unknown))).toHaveLength(1)
  expect(await json(await request.get("/v1/posts?limit=-1"), Schema.Array(Schema.Unknown))).toHaveLength(1)
})

test("every endpoint in the OpenAPI document has a summary", async ({ request }) => {
  const Operation = Schema.Struct({ summary: Schema.optional(Schema.String), description: Schema.optional(Schema.String) })
  const spec = await json(await request.get("/v1/openapi.json"), Schema.Struct({ paths: Schema.Record(Schema.String, Schema.Record(Schema.String, Operation)) }))
  const operations = Object.entries(spec.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => ({ at: `${method.toUpperCase()} ${path}`, ...op })))
  expect(operations.length).toBeGreaterThanOrEqual(35)
  expect(operations.filter((op) => !op.summary || !op.description).map((op) => op.at)).toEqual([])
  expect(spec.paths["/v1/publications"]!.get!.description).toContain("separated by commas")
  expect(spec.paths["/v1/posts"]!.post!.description).toContain("`canvas`")
  expect(spec.paths["/v1/posts/{id}"]!.patch!.description).toContain("`canvas`")
  expect(spec.paths["/v1/posts"]!.post!.description).toContain("`channelIds` lists")
  expect(spec.paths["/v1/posts/{id}"]!.patch!.description).toContain("`channelIds` lists")
})

const upload = async (request: APIRequestContext, bytes: Buffer, type: string) => (await uploadImage(request, bytes, type)).id

test("a post's canvas round-trips, moves with the revision fence, and refuses foreign assets and more than 24 items", async ({ request }) => {
  // The later id first, so a canvas stored in id order instead of the order sent would come back changed.
  const [first, second] = (await Promise.all([upload(request, PNG, "image/png"), upload(request, JPG, "image/jpeg")])).sort().reverse()

  const items = [
    { assetId: first, x: 10, y: 20, w: 320, h: 160, z: 0 },
    { assetId: second, x: 400, y: 20, w: 200, h: 200, z: 1 },
  ]

  // The same image may sit on the canvas and in the post: the canvas is scratch space, the post is the selection.
  const created = await request.post("/v1/posts", { data: { body: "With a canvas", media: [{ assetId: first, alt: "A gradient" }], canvas: items } })
  expect(created.ok(), await created.text()).toBe(true)
  const post = await json(created, Post)
  expect(post.canvas).toEqual(items)
  expect((await json(await request.get(`/v1/posts/${post.id}`), Post)).canvas).toEqual(items)

  const moved = [{ ...items[0]!, x: 50, y: 60 }, items[1]!]
  const edited = await request.patch(`/v1/posts/${post.id}`, { data: { body: "With a canvas", media: [{ assetId: first, alt: "A gradient" }], canvas: moved, expectedRevision: post.revision } })
  expect(edited.ok(), await edited.text()).toBe(true)
  expect(await json(edited, Post)).toMatchObject({ revision: post.revision + 1, canvas: moved })
  // A stale revision loses, and the canvas it carried is not written.
  expect((await request.patch(`/v1/posts/${post.id}`, { data: { body: "With a canvas", canvas: [], expectedRevision: post.revision } })).status()).toBe(409)
  expect((await json(await request.get(`/v1/posts/${post.id}`), Post)).canvas).toEqual(moved)
  // Omitting the canvas clears it, like media.
  const cleared = await request.patch(`/v1/posts/${post.id}`, { data: { body: "With a canvas", expectedRevision: post.revision + 1 } })
  expect(cleared.ok(), await cleared.text()).toBe(true)
  expect((await json(cleared, Post)).canvas).toEqual([])

  const foreign = await request.post("/v1/posts", { data: { body: "Foreign", canvas: [{ assetId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", x: 0, y: 0, w: 1, h: 1, z: 0 }] } })
  expect(await problemsOf(foreign)).toEqual({ canvas: ["Unknown media 01ARZ3NDEKTSV4RRFFQ69G5FAV."] })
  const crowded = await request.post("/v1/posts", { data: { body: "Crowded", canvas: Array.from({ length: 25 }, (_, i) => ({ assetId: first, x: i, y: 0, w: 1, h: 1, z: i })) } })
  expect(await problemsOf(crowded)).toEqual({ canvas: ["The canvas holds 24 items."] })
  // Shape errors are the contract's: a missing size is refused before the handler runs.
  expect((await request.post("/v1/posts", { data: { body: "Short", canvas: [{ assetId: first, x: 0, y: 0 }] } })).status()).toBe(400)
})

test("notes and canvas note references round-trip and invalid note references are refused", async ({ request }) => {
  const note = { id: "note-one", name: "notes.md", text: "line one\nline two" }
  const canvas = [{ noteId: note.id, x: 10, y: 20, w: 300, h: 220, z: 0 }]
  const created = await request.post("/v1/posts", { data: { body: "Body", notes: [note], attachedNotes: [note.id], canvas } })
  expect(created.ok(), await created.text()).toBe(true)
  const post = await json(created, Post)
  expect(post).toMatchObject({ notes: [note], attachedNotes: [note.id], canvas })
  const edited = await request.patch(`/v1/posts/${post.id}`, { data: { body: "Body edit", notes: [note], attachedNotes: [note.id], canvas, expectedRevision: post.revision } })
  expect(await json(edited, Post)).toMatchObject({ notes: [note], attachedNotes: [note.id], canvas })

  const duplicate = await request.post("/v1/posts", { data: { body: "Bad", notes: [note, note] } })
  expect(await problemsOf(duplicate)).toEqual({ notes: [`Duplicate note id ${note.id}.`] })
  const missingAttached = await request.post("/v1/posts", { data: { body: "Bad", attachedNotes: ["missing"] } })
  expect(await problemsOf(missingAttached)).toEqual({ attachedNotes: ["Attached note missing does not exist."] })
  const missingCanvas = await request.post("/v1/posts", { data: { body: "Bad", canvas: [{ ...canvas[0]!, noteId: "missing" }] } })
  expect(await problemsOf(missingCanvas)).toEqual({ canvas: ["Canvas note missing does not exist."] })
  const tooMany = await request.post("/v1/posts", { data: { body: "Bad", notes: Array.from({ length: 25 }, (_, i) => ({ ...note, id: `note-${i}` })) } })
  expect(await problemsOf(tooMany)).toEqual({ notes: ["A post can keep up to 24 notes."] })
  const longName = await request.post("/v1/posts", { data: { body: "Bad", notes: [{ ...note, name: `${"n".repeat(200)}.md` }] } })
  expect((await problemsOf(longName))?.notes?.[0]).toContain("name over 200 characters")
  const longText = await request.post("/v1/posts", { data: { body: "Bad", notes: [{ ...note, text: "x".repeat(10_001) }] } })
  expect((await problemsOf(longText))?.notes?.[0]).toContain("over 10000 characters")
})

test("a post keeps the channels it is addressed to, refuses another workspace's, and keeps one that needs reconnecting without scheduling it", async ({ request }) => {
  const first = await connectFake(request, unique("addr-a"))
  const second = await connectFake(request, unique("addr-b"))
  // The later id first, so a selection stored in id order would come back changed.
  const chosen = [second.id, first.id].sort().reverse()
  const created = await request.post("/v1/posts", { data: { body: "Addressed", channelIds: chosen } })
  expect(created.ok(), await created.text()).toBe(true)
  const post = await json(created, Post)
  expect(post.channelIds).toEqual(chosen)
  expect((await json(await request.get(`/v1/posts/${post.id}`), Post)).channelIds).toEqual(chosen)
  expect((await json(await request.get("/v1/posts"), Schema.Array(Post))).find((p) => p.id === post.id)!.channelIds).toEqual(chosen)

  // The revision fence: a stale save does not write its selection, and a repeated id is stored once.
  const edited = await request.patch(`/v1/posts/${post.id}`, { data: { body: "Addressed", channelIds: [first.id, first.id], expectedRevision: post.revision } })
  expect(edited.ok(), await edited.text()).toBe(true)
  expect(await json(edited, Post)).toMatchObject({ revision: post.revision + 1, channelIds: [first.id] })
  expect((await request.patch(`/v1/posts/${post.id}`, { data: { body: "Addressed", channelIds: chosen, expectedRevision: post.revision } })).status()).toBe(409)
  expect((await json(await request.get(`/v1/posts/${post.id}`), Post)).channelIds).toEqual([first.id])
  // Omitting the selection clears it, like media and the canvas.
  const cleared = await request.patch(`/v1/posts/${post.id}`, { data: { body: "Addressed", expectedRevision: post.revision + 1 } })
  expect(cleared.ok(), await cleared.text()).toBe(true)
  expect((await json(cleared, Post)).channelIds).toEqual([])

  const foreign = await request.post("/v1/posts", { data: { body: "Foreign", channelIds: [first.id, "01ARZ3NDEKTSV4RRFFQ69G5FAV"] } })
  expect(await problemsOf(foreign)).toEqual({ channelIds: ["Unknown channel 01ARZ3NDEKTSV4RRFFQ69G5FAV."] })

  // A 401 from the network marks the account; a draft may still be addressed to it, but it cannot be scheduled until it is reconnected.
  const breaking = await createPost(request, "Breaks the account")
  await fake(request, "unauthorized")
  const broken = await json(await request.post(`/v1/posts/${breaking.id}/schedule`, { data: { channelIds: [second.id] } }), Post)
  await untilState(request, broken.publications[0]!.id, ["failed"])
  await fake(request, "ok")
  const kept = await request.post("/v1/posts", { data: { body: "Kept while reconnecting", channelIds: [second.id] } })
  expect(kept.ok(), await kept.text()).toBe(true)
  const keptPost = await json(kept, Post)
  expect(keptPost.channelIds).toEqual([second.id])
  const scheduled = await request.patch(`/v1/posts/${keptPost.id}`, { data: { body: "Kept while reconnecting", channelIds: [second.id], expectedRevision: keptPost.revision, schedule: { channelIds: [second.id], dueAt: Date.now() + 2 * HOUR } } })
  expect(await problemsOf(scheduled)).toEqual({ [second.id]: [expect.stringContaining("needs reconnecting")] })
})
