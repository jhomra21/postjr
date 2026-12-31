/**
 * Live updates. Failure modes covered:
 * - the events socket opens without a session, or from another site
 * - the queue only changes after a reload or navigation
 * - an event that lands during the first load refetches every list, all answer, and the page and sidebar still draw the old ones
 */
import type { Response, WebSocketRoute } from "@playwright/test"
import { expect, test } from "../support.ts"
import { connectFake, createPost, holdRequests, later, schedule, SIGNED_OUT, tick, unique } from "../support.ts"

const isUpcoming = (response: Response) => new URL(response.url()).searchParams.get("state") === "scheduled,claimed,publishing,processing"

test("the events endpoint needs a session, our origin and a WebSocket upgrade", async ({ playwright, request, baseURL }) => {
  const anonymous = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })
  expect((await anonymous.get("/v1/events", { headers: { upgrade: "websocket" } })).status()).toBe(401)
  await anonymous.dispose()
  expect((await request.get("/v1/events", { headers: { upgrade: "websocket", origin: "https://evil.example" } })).status()).toBe(403)
  expect((await request.get("/v1/events")).status()).toBe(426)
})

test("the queue shows a publication's result without reloading", async ({ page, request }) => {
  const handle = unique("live")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, "Watch this land")
  const due = later()
  await schedule(request, post.id, [channel.id], due)
  await page.goto("/agenda")
  const item = page.locator(`[data-testid=publication][data-handle="${handle}"]`)
  await expect(item).toHaveAttribute("data-state", "scheduled")
  let navigations = 0
  page.on("framenavigated", () => navigations++)
  await tick(request, due)
  await expect(item).toHaveAttribute("data-state", "published")
  expect(navigations).toBe(0)
  await page.screenshot({ path: test.info().outputPath("live-published.png"), fullPage: true })
})

test("live updates do not throw away unsaved edits in the editor", async ({ page, request }) => {
  const handle = unique("edit")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, "Original text")
  const due = later()
  await schedule(request, post.id, [channel.id], due)
  // A second post whose result lands while the first is open in the editor.
  const other = await createPost(request, "Lands meanwhile")
  const otherDue = later(150)
  const { publications } = await schedule(request, other.id, [channel.id], otherDue)
  await page.goto(`/posts/${post.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).toHaveValue("Original text")
  await text.fill("Unsaved draft text")

  const refetched = page.waitForResponse(async (response) =>
    new URL(response.url()).pathname === `/v1/posts/${post.id}` &&
    response.request().method() === "GET" &&
    (await response.json()).publications.some((p: { state: string }) => p.state === "published"),
  )

  await tick(request, otherDue)
  await expect.poll(async () => (await (await request.get(`/v1/publications/${publications[0]!.id}`)).json()).state).toBe("published")
  await (await refetched).finished()
  await expect(text).toHaveValue("Unsaved draft text")
})

test("an event during the first load shows once its lists answer, whichever answers first", async ({ page, request }) => {
  const channel = await connectFake(request, unique("early"))
  const post = await createPost(request, "Scheduled while the Agenda loads")
  let socket: WebSocketRoute | undefined
  await page.routeWebSocket("**/v1/events", (ws) => void (socket = ws))

  // The sidebar reads the upcoming list while the plan is still loading, and the Agenda under it mounts after the post was scheduled:
  // the page starts from the old upcoming list beside new posts, so it says "Nothing scheduled".
  const plan = await holdRequests(page, (_method, path) => path === "/v1/billing")
  const firstUpcoming = page.waitForResponse(isUpcoming)
  await page.goto("/agenda")
  await (await firstUpcoming).finished()
  await expect(page.getByTestId("next-departure")).toContainText("Nothing scheduled")
  await schedule(request, post.id, [channel.id], later())
  plan.release()
  const main = page.getByRole("main")
  await expect(main.getByText("Nothing scheduled.")).toBeVisible()

  // The event refetches the upcoming copies and both posts lists. The copies answer first, while the posts are still out.
  const posts = await holdRequests(page, (method, path) => method === "GET" && path === "/v1/posts")
  const upcoming = page.waitForResponse(isUpcoming)
  socket!.send(JSON.stringify([{ type: "publication", state: "claimed", publicationId: "any" }]))
  await (await upcoming).finished()
  await expect.poll(() => posts.seen.length).toBe(2)
  posts.release()

  await expect(main.getByText("1 post in the next 14 days")).toBeVisible()
  await expect(main.getByText("Nothing scheduled.")).toHaveCount(0)
  await expect(page.getByTestId("next-departure")).toContainText("Scheduled while the Agenda loads")
})
