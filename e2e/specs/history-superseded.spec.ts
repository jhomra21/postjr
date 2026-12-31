/**
 * History leaves out a copy that a newer copy replaced; copies the person cancelled, or that Retry cancelled, stay.
 *
 * Failure modes, listed before the checks were written:
 * - the cancelled copies that rescheduling and editing used to leave (production still holds them) show in History's All and Cancelled tabs, or in their counts
 * - the rule hides a copy the person cancelled with nothing after it, or only the latest of a post cancelled twice
 * - the rule hides a failed copy that Retry cancelled, so its reason is lost
 * - the list endpoint and History disagree (MCP list_publications, REST), or paging counts hidden rows
 * - the header or the tab still says "deliveries", or the tab is not called "All"
 *
 * `returnsToDrafts` answers the same everywhere it appears, for every copy of a post with many of them:
 * - it is true while another time is still scheduled, or false because of the copies due at the same time as this one
 * - on a post to many accounts, one account moved to another time changes the answer only for its own copy
 * - an old cancelled or failed copy counts as something sent, or a copy deleted from its network counts as nothing sent
 * - it is false on a post whose copies are all cancelled, or true on an occurrence of a repeating post
 * - the post, the posts list, the publications list and the single publication disagree about one copy
 * - the publications list shows a replaced copy, or hides one nothing replaced, once a post has many of them
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { Post, Publication } from "../../packages/domain/src/api.ts"
import { type APIRequestContext, clientId, connectFake, CreatedKey, createPost, expect, fake, fakeFor, json, later, localDb, MINUTE, publication, schedule, test, unique, untilState } from "../support.ts"

const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })
const Listed = Schema.Array(Schema.Struct({ id: Schema.String, state: Schema.String }))

test.afterEach(async ({ request }) => fake(request, "ok"))

/**
 * The rows a reschedule used to leave behind, one per time in `dues`: cancelled, never tried, and older than the account's waiting copy
 * that replaced them. A save now changes the waiting copy itself, so they are written straight to the database.
 */
const leaveReplaced = (postId: string, channelId: string, dues: ReadonlyArray<number>) => {
  const rows = dues.map((due, n) => ({ id: clientId(), due, age: (dues.length - n) * MINUTE }))
  localDb().sql(`INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, created_at, updated_at)
    SELECT r.value ->> 'id', workspace_id, post_id, channel_id, revision, snapshot_json, r.value ->> 'due', 'cancelled', created_at - (r.value ->> 'age'), created_at - (r.value ->> 'age')
    FROM json_each('${JSON.stringify(rows)}') r JOIN publication ON post_id = '${postId}' AND channel_id = '${channelId}' AND state = 'scheduled'`)
}

test("History and list_publications skip replaced copies, and keep user-cancelled and retried ones", async ({ page, request, baseURL }) => {
  const [handle, marker] = [unique("super"), unique("hist-super")]
  const channel = await connectFake(request, handle)

  // Rescheduled twice before copies were changed in place: three copies, two replaced.
  const moved = await createPost(request, `Moved ${marker}`)
  await schedule(request, moved.id, [channel.id], later(240))
  leaveReplaced(moved.id, channel.id, [later(120), later(180)])

  // Cancelled by the person with nothing after it.
  const called = await createPost(request, `Dropped ${marker}`)
  await schedule(request, called.id, [channel.id], later())
  expect((await request.post(`/v1/posts/${called.id}/cancel`)).ok()).toBe(true)

  // Cancelled, scheduled again and cancelled again: the last copy is the post's last word, so it alone stays.
  const both = await createPost(request, `Shifted then withdrawn ${marker}`)
  await schedule(request, both.id, [channel.id], later(120))
  expect((await request.post(`/v1/posts/${both.id}/cancel`)).ok()).toBe(true)
  await schedule(request, both.id, [channel.id], later(180))
  expect((await request.post(`/v1/posts/${both.id}/cancel`)).ok()).toBe(true)

  // Failed, then retried: the failed copy is cancelled with its reason and stays.
  await fakeFor(request, handle, { publish: "reject" })
  const retried = await createPost(request, `Retried ${marker}`)
  const [bad] = (await schedule(request, retried.id, [channel.id])).publications
  await untilState(request, bad!.id, ["failed"])
  await fakeFor(request, handle, { publish: "ok" })
  await page.goto("/history")
  const search = page.getByRole("searchbox", { name: "Search history" })
  await search.fill(marker)
  const failedRow = page.getByTestId("publication").and(page.locator("[data-state=failed]"))
  await failedRow.getByRole("button", { name: /^Actions for/ }).click()
  await failedRow.getByRole("menuitem", { name: "Retry" }).click()
  await untilState(request, bad!.id, ["cancelled"])

  const rows = page.getByTestId("publication")
  const cancelled = rows.and(page.locator("[data-state=cancelled]"))
  const count = (id: string) => page.getByTestId(`count-${id}`).textContent()
  // The retried post's new copy may already be published; the cancelled copies are the three kept ones.
  await expect(cancelled).toHaveCount(3)
  await expect(cancelled.filter({ hasText: `Moved ${marker}` })).toHaveCount(0)
  await expect(cancelled.filter({ hasText: `Dropped ${marker}` })).toHaveCount(1)
  await expect(cancelled.filter({ hasText: `Shifted then withdrawn ${marker}` })).toHaveCount(1)
  await expect(cancelled.filter({ hasText: `Retried ${marker}` })).toContainText("rejected this post")
  expect(await count("cancelled")).toBe("3")

  const tab = (name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) })
  await expect(tab("All")).toBeVisible()
  await expect(page.getByRole("tab", { name: /deliveries/i })).toHaveCount(0)
  await tab("All").click()
  const shown = await rows.count()
  await expect(page.getByRole("list", { name: "Facts" })).toContainText(new RegExp(`${shown} copies from 3 posts`))
  await expect(page.getByText(/deliver(y|ies)/i)).toHaveCount(0)
  await tab("Cancelled").click()
  await expect(rows).toHaveCount(3)

  // The same list over REST and MCP.
  const key = await json(await request.post("/v1/api-keys", { data: { name: "superseded" } }), CreatedKey)
  const client = new Client({ name: "e2e", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))
  const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name: "list_publications", arguments: { state: "cancelled", channelId: channel.id } }))
  expect(result.isError, result.content[0]!.text).toBeFalsy()
  const viaMcp = Schema.decodeUnknownSync(Listed)(JSON.parse(result.content[0]!.text))
  const viaRest = await json(await request.get(`/v1/publications?state=cancelled&channelId=${channel.id}&limit=500`), Schema.Array(Publication))
  expect(viaRest.map((p) => p.postId).toSorted()).toEqual([called.id, both.id, retried.id].toSorted())
  expect(viaMcp.map((p) => p.id).toSorted()).toEqual(viaRest.map((p) => p.id).toSorted())
  expect(viaRest.find((p) => p.postId === retried.id)!.id).toBe(bad!.id)
})

interface Copy {
  readonly id: string
  readonly channel_id: string
  readonly state: string
  readonly deletion: string | null
  readonly due_at: number
  readonly attempt_count: number
  readonly error_message: string | null
}

/** The field's meaning: with the copies scheduled for this one's time cancelled, nothing of the post is sent, on its way or repeating. */
const becomesDraft = (copy: Copy, copies: ReadonlyArray<Copy>, repeats: boolean) =>
  !repeats && copies.filter((c) => !(c.state === "scheduled" && c.due_at === copy.due_at)).every((c) => (c.state === "failed" || c.state === "cancelled") && c.deletion === null)

/** Cancelled before it was ever tried, with a newer copy for the same account; `copies` are oldest first. */
const isReplaced = (copy: Copy, copies: ReadonlyArray<Copy>) =>
  copy.state === "cancelled" && copy.attempt_count === 0 && copy.error_message === null && copy.deletion === null
  && copies.slice(copies.indexOf(copy) + 1).some((c) => c.channel_id === copy.channel_id)

/** Reads every copy of the post from every endpoint that shows it and compares each with what the stored rows mean. */
const checkCopies = async (request: APIRequestContext, stage: string, postId: string, repeats = false) => {
  const copies = localDb().sql<Copy>(`SELECT id, channel_id, state, deletion, due_at, attempt_count, error_message FROM publication WHERE post_id = '${postId}' ORDER BY created_at, id`)
  const expected = new Map(copies.map((c) => [c.id, becomesDraft(c, copies, repeats)]))
  const agrees = (where: string, shown: ReadonlyArray<Publication>) => expect(shown.map((p) => [p.id, p.returnsToDrafts]), `${stage}: ${where}`).toEqual(shown.map((p) => [p.id, expected.get(p.id)]))

  const single = await Promise.all(copies.map((c) => publication(request, c.id)))
  agrees("single publication", single)
  expect(single).toHaveLength(copies.length)

  const post = await json(await request.get(`/v1/posts/${postId}`), Post)
  agrees("post", post.publications)
  // No stage edits the post, so every copy is of its current revision.
  expect(post.publications.map((p) => p.id).toSorted()).toEqual(copies.map((c) => c.id).toSorted())
  const inList = (await json(await request.get("/v1/posts?limit=200"), Schema.Array(Post))).find((p) => p.id === postId)!
  agrees("posts list", inList.publications)
  expect(inList.publications).toHaveLength(copies.length)

  const listed = (await json(await request.get("/v1/publications?limit=500"), Schema.Array(Publication))).filter((p) => p.postId === postId)
  agrees("publications list", listed)
  expect(listed.map((p) => p.id).toSorted(), `${stage}: the list hides exactly the replaced copies`).toEqual(copies.filter((c) => !isReplaced(c, copies)).map((c) => c.id).toSorted())

  // A wait answers with each copy's state and leaves this field out.
  const final = copies.filter((c) => c.state !== "scheduled").slice(0, 50)

  if (final.length > 0) {
    const waited = await json(await request.post("/v1/publications/wait", { data: { ids: final.map((c) => c.id), timeoutMs: 1_000 } }), Schema.Struct({ done: Schema.Boolean, publications: Listed }))
    expect(waited).toEqual({ done: true, publications: final.map((c) => ({ id: c.id, state: c.state })) })
  }

  const of = (value: boolean) => copies.filter((c) => expected.get(c.id) === value).length

  return { stage, toDrafts: of(true), stays: of(false), listed: listed.length, copies: copies.map((c) => ({ ...c, returnsToDrafts: expected.get(c.id) })) }
}

test("returnsToDrafts says the same for every copy on every endpoint, with many replaced copies and in every state", async ({ request }) => {
  const [first, second] = [unique("drafts-a"), unique("drafts-b")]
  const [a, b] = [(await connectFake(request, first)).id, (await connectFake(request, second)).id]
  const [soon, late] = [later(120), later(240)]
  const stages: Array<Awaited<ReturnType<typeof checkCopies>>> = []
  const check = async (stage: string, postId: string, repeats?: boolean) => stages.push(await checkCopies(request, stage, postId, repeats))

  const moved = await createPost(request, "Moved many times")
  await schedule(request, moved.id, [a, b], soon)

  // With the two waiting ones, 40 copies: 20 at each time.
  for (const channelId of [a, b]) leaveReplaced(moved.id, channelId, Array.from({ length: 19 }, (_, i) => (i % 2 === 0 ? late : soon)))
  await check("both accounts at one time", moved.id)
  await schedule(request, moved.id, [b], late)
  await check("one account at each time", moved.id)
  expect((await request.post(`/v1/posts/${moved.id}/cancel`)).ok()).toBe(true)
  await check("every copy cancelled", moved.id)

  const live = (await schedule(request, moved.id, [a])).publications.find((p) => p.state !== "cancelled")!
  await untilState(request, live.id, ["published"])
  await schedule(request, moved.id, [b], soon)
  await check("one published, one scheduled", moved.id)
  expect((await request.post(`/v1/publications/${live.id}/delete`)).ok()).toBe(true)
  await expect.poll(async () => (await publication(request, live.id)).deletion).toBe("deleted")
  expect((await request.post(`/v1/posts/${moved.id}/cancel`)).ok()).toBe(true)
  await check("one deleted from its network, the rest cancelled", moved.id)

  const accounts = [a, b, ...(await Promise.all(Array.from({ length: 10 }, (_, i) => connectFake(request, unique(`drafts-many-${i}`))))).map((c) => c.id)]
  const many = await createPost(request, "On twelve accounts")
  await schedule(request, many.id, accounts, soon)
  await check("twelve accounts at one time", many.id)
  await schedule(request, many.id, [accounts[5]!], late)
  await check("one of twelve accounts moved", many.id)

  await fakeFor(request, first, { publish: "reject" })
  const refused = await createPost(request, "Refused by one network")
  await untilState(request, (await schedule(request, refused.id, [a])).publications[0]!.id, ["failed"])
  await check("one failed", refused.id)
  await schedule(request, refused.id, [b], soon)
  await check("one failed, one scheduled", refused.id)

  const response = await request.post("/v1/posts", { data: { body: "Repeats", schedule: { channelIds: [b], dueAt: soon, repeat: { frequency: "daily", time: "09:00", timeZone: "UTC" } } } })
  expect(response.ok(), await response.text()).toBe(true)
  const repeating = await json(response, Post)
  await check("an occurrence of a repeating post", repeating.id, true)
  expect((await request.post(`/v1/posts/${repeating.id}/cancel`)).ok()).toBe(true)
  await check("a skipped occurrence", repeating.id, true)

  await test.info().attach("returns-to-drafts.json", { body: JSON.stringify(stages, null, 2), contentType: "application/json" })
  // The reference itself, by hand: 40 copies, of which the 20 at `soon` go back to drafts; then none, all, and none again.
  expect(stages.map((s) => [s.stage, s.toDrafts, s.stays])).toEqual([
    ["both accounts at one time", 20, 20],
    ["one account at each time", 0, 40],
    ["every copy cancelled", 40, 0],
    ["one published, one scheduled", 0, 42],
    ["one deleted from its network, the rest cancelled", 0, 42],
    ["twelve accounts at one time", 12, 0],
    ["one of twelve accounts moved", 0, 12],
    ["one failed", 1, 0],
    ["one failed, one scheduled", 1, 1],
    ["an occurrence of a repeating post", 0, 1],
    ["a skipped occurrence", 0, 1],
  ])
})
