/**
 * History leaves out a copy that a newer copy replaced; copies the person cancelled, or that Retry cancelled, stay.
 *
 * Failure modes, listed before the checks were written:
 * - rescheduling or editing leaves its old cancelled copies in History's All and Cancelled tabs, or in their counts
 * - the rule hides a copy the person cancelled with nothing after it, or only the latest of a rescheduled-then-cancelled post
 * - the rule hides a failed copy that Retry cancelled, so its reason is lost
 * - the list endpoint and History disagree (MCP list_publications, REST), or paging counts hidden rows
 * - the header or the tab still says "deliveries", or the tab is not called "All"
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { Publication } from "../../packages/domain/src/api.ts"
import { connectFake, CreatedKey, createPost, expect, fake, fakeFor, json, later, schedule, test, unique, untilState } from "../support.ts"

const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })
const Listed = Schema.Array(Schema.Struct({ id: Schema.String, state: Schema.String }))

test.afterEach(async ({ request }) => fake(request, "ok"))

test("History and list_publications skip replaced copies, and keep user-cancelled and retried ones", async ({ page, request, baseURL }) => {
  const [handle, marker] = [unique("super"), unique("hist-super")]
  const channel = await connectFake(request, handle)

  // Rescheduled twice: three copies, two replaced.
  const moved = await createPost(request, `Moved ${marker}`)
  await schedule(request, moved.id, [channel.id], later(120))
  await schedule(request, moved.id, [channel.id], later(180))
  await schedule(request, moved.id, [channel.id], later(240))

  // Cancelled by the person with nothing after it.
  const called = await createPost(request, `Dropped ${marker}`)
  await schedule(request, called.id, [channel.id], later())
  expect((await request.post(`/v1/posts/${called.id}/cancel`)).ok()).toBe(true)

  // Rescheduled, then cancelled: the last copy is the one the person cancelled, so it alone stays.
  const both = await createPost(request, `Shifted then withdrawn ${marker}`)
  await schedule(request, both.id, [channel.id], later(120))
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
