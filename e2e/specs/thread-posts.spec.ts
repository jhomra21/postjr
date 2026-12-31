/**
 * Threaded posts (a chain of replies by one account) on X, Bluesky, Mastodon and Threads, through PostJr's real adapters talking
 * to the fake network's copies of each (e2e/fake/x.ts, bluesky.ts, mastodon.ts), which model replies: a reply must name
 * a post that exists, and each post lists what it answers.
 *
 * Failure modes guarded against:
 * - the parts go out of order, or a part is not a reply to the one before it (a thread of three loose posts)
 * - a retry after part 2 failed posts part 1 again, or restarts the thread, or skips part 2
 * - a retry of several accounts at once mixes up where each one stopped
 * - a part's remote id is not kept, so a partial failure is invisible
 * - deleting a thread leaves a part on the network
 * - a part over its network's limit is only found at publish time, or check_post does not name the part
 * - a network without threads posts the later parts anyway, or does not say that only part 1 goes out
 * - a retry of a create with a thread makes a second post
 * - the composer drops, reorders or mislabels the parts, or its previews and lists do not show the chain
 */
import { Schema } from "effect"
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Channel, Post } from "../../packages/domain/src/api.ts"
import { addAccounts, clientId, connectFake, expect, FAKE, fakeFor, fakePostsOf, json, later, workspaceState, publication, test, unique, untilState, type APIRequestContext } from "../support.ts"
import { connectVia } from "../oauth.ts"

/** What each fake lists of a post: the text as PostJr sent it, and the post it answers. */
const Sent = Schema.Struct({ id: Schema.String, handle: Schema.String, text: Schema.String, replyTo: Schema.NullOr(Schema.String), rootId: Schema.optional(Schema.NullOr(Schema.String)) })

const sentBy = (request: APIRequestContext, handle: string) => fakePostsOf(request, handle, Sent)

interface Account {
  /** The name the fake keeps posts and behavior under. */
  readonly handle: string
  readonly channelId: string
}

const connectX = async (request: APIRequestContext): Promise<Account> => {
  const handle = unique("thread-x")

  return { handle, channelId: await connectVia(request, "x", handle) }
}

const connectBluesky = async (request: APIRequestContext): Promise<Account> => {
  const handle = unique("thread-bsky")
  const response = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
  expect(response.ok(), await response.text()).toBe(true)

  return { handle, channelId: (await json(response, Channel)).id }
}

const connectMastodon = async (request: APIRequestContext): Promise<Account> => {
  const domain = `${unique("m")}.example`
  const handle = unique("thread-masto")
  const start = await request.post("/v1/channels/mastodon/connect", { data: { instance: domain } })
  expect(start.ok(), await start.text()).toBe(true)
  const consent = new URL((await json(start, Schema.Struct({ url: Schema.String }))).url)
  consent.searchParams.set("__handle", handle)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  const done = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })
  expect(new URL(done.headers().location!, "http://x").searchParams.get("error")).toBeNull()
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))

  return { handle, channelId: channels.find((c) => c.network === "mastodon" && c.handle === `@${handle}@${domain}`)!.id }
}

const connectThreads = async (request: APIRequestContext): Promise<Account> => {
  const handle = unique("thread-th")

  return { handle, channelId: await connectVia(request, "threads", handle) }
}

const NETWORKS = [["X", connectX], ["Bluesky", connectBluesky], ["Mastodon", connectMastodon], ["Threads", connectThreads]] as const

const createThread = async (request: APIRequestContext, body: string, thread: ReadonlyArray<string>) => {
  const response = await request.post("/v1/posts", { data: { body, thread: thread.map((part) => ({ body: part })) } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

/** Publishes now, as the composer does, and answers the copy's id. A retry of a failed copy is this again. */
const publishNow = async (request: APIRequestContext, postId: string, channelId: string) => {
  const response = await request.post(`/v1/posts/${postId}/schedule`, { data: { channelIds: [channelId] } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Post)).publications.filter((p) => p.channelId === channelId).at(-1)!.id
}

for (const [label, connect] of NETWORKS) {
  test(`${label}: a 3-part thread publishes in order, each part a reply to the one before`, async ({ request }) => {
    const account = await connect(request)
    const tag = unique("t")
    const post = await createThread(request, `One ${tag}`, [`Two ${tag}`, `Three ${tag}`])
    expect(post.thread.map((part) => part.body)).toEqual([`Two ${tag}`, `Three ${tag}`])
    const id = await publishNow(request, post.id, account.channelId)
    const done = await untilState(request, id, ["published", "failed"], 30_000)
    expect(done.state, done.errorMessage ?? "").toBe("published")

    const posts = await sentBy(request, account.handle)
    expect(posts.map((p) => p.text)).toEqual([`One ${tag}`, `Two ${tag}`, `Three ${tag}`])
    expect(posts.map((p) => p.replyTo)).toEqual([null, posts[0]!.id, posts[1]!.id])

    // Bluesky names the thread's first post as the root of every reply, not only the parent.
    if (label === "Bluesky") expect(posts.map((p) => p.rootId ?? null)).toEqual([null, posts[0]!.id, posts[0]!.id])

    // Every part's remote id is kept, in order, and the copy's own address is the first part's.
    expect(done.partCount).toBe(3)
    expect(done.parts.map((p) => [p.index, p.externalId])).toEqual(posts.map((p, i) => [i + 1, p.id]))
    expect(done.externalId).toBe(posts[0]!.id)
    expect(done.parts.every((p) => p.externalUrl !== null && p.externalUrl !== "")).toBe(true)
  })

  test(`${label}: part 2 fails, then a retry sends parts 2 and 3 and never part 1 again`, async ({ request }) => {
    const account = await connect(request)
    const tag = unique("t")
    await fakeFor(request, account.handle, { rejectNth: 2 })
    const post = await createThread(request, `One ${tag}`, [`Two ${tag}`, `Three ${tag}`])
    const failed = await untilState(request, await publishNow(request, post.id, account.channelId), ["failed"], 30_000)

    // The failure names the part, and the part that did go out is on the copy.
    expect(failed.errorMessage).toMatch(/^Part 2 of 3: /)
    expect(failed.parts.map((p) => p.index)).toEqual([1])
    expect((await sentBy(request, account.handle)).map((p) => p.text)).toEqual([`One ${tag}`])

    await fakeFor(request, account.handle, { rejectNth: 0 })
    const retried = await untilState(request, await publishNow(request, post.id, account.channelId), ["published", "failed"], 30_000)
    expect(retried.state, retried.errorMessage ?? "").toBe("published")
    expect(retried.id).not.toBe(failed.id)

    // One post of part 1 in all, and the chain is whole: part 2 answers the part 1 of the first try.
    const posts = await sentBy(request, account.handle)
    expect(posts.map((p) => p.text)).toEqual([`One ${tag}`, `Two ${tag}`, `Three ${tag}`])
    expect(posts.map((p) => p.replyTo)).toEqual([null, posts[0]!.id, posts[1]!.id])
    expect(retried.parts.map((p) => p.externalId)).toEqual(posts.map((p) => p.id))
    expect(retried.externalId).toBe(posts[0]!.id)
  })

  test(`${label}: deleting from the network removes every part`, async ({ request }) => {
    const account = await connect(request)
    const tag = unique("t")
    const post = await createThread(request, `One ${tag}`, [`Two ${tag}`, `Three ${tag}`])
    const id = await publishNow(request, post.id, account.channelId)
    await untilState(request, id, ["published"], 30_000)
    expect(await sentBy(request, account.handle)).toHaveLength(3)

    expect((await request.post(`/v1/publications/${id}/delete`)).ok()).toBe(true)
    await expect.poll(async () => (await publication(request, id)).deletion, { timeout: 30_000 }).toBe("deleted")
    expect(await sentBy(request, account.handle)).toHaveLength(0)
  })
}

test("one retry of several accounts resumes each where its own thread stopped, and starts a new account from part 1", async ({ request }) => {
  const [second, third, fresh] = [await connectBluesky(request), await connectMastodon(request), await connectX(request)]
  const tag = unique("t")
  const texts = [`One ${tag}`, `Two ${tag}`, `Three ${tag}`]
  await fakeFor(request, second.handle, { rejectNth: 2 })
  await fakeFor(request, third.handle, { rejectNth: 3 })
  const post = await createThread(request, texts[0]!, texts.slice(1))

  const publishTo = async (accounts: ReadonlyArray<Account>) => {
    const response = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: accounts.map((a) => a.channelId) } })
    expect(response.ok(), await response.text()).toBe(true)
    const { publications } = await json(response, Post)

    return accounts.map((a) => publications.filter((p) => p.channelId === a.channelId && p.state !== "cancelled").at(-1)!.id)
  }

  const failed = await Promise.all((await publishTo([second, third])).map((id) => untilState(request, id, ["failed"], 30_000)))
  expect(failed.map((copy) => copy.parts.length)).toEqual([1, 2])

  await fakeFor(request, second.handle, { rejectNth: 0 })
  await fakeFor(request, third.handle, { rejectNth: 0 })
  const retried = await Promise.all((await publishTo([second, third, fresh])).map((id) => untilState(request, id, ["published", "failed"], 30_000)))
  expect(retried.map((copy) => copy.state)).toEqual(["published", "published", "published"])

  for (const [i, account] of [second, third, fresh].entries()) {
    const posts = await sentBy(request, account.handle)
    expect(posts.map((p) => p.text)).toEqual(texts)
    expect(posts.map((p) => p.replyTo)).toEqual([null, posts[0]!.id, posts[1]!.id])
    expect(retried[i]!.parts.map((p) => p.externalId)).toEqual(posts.map((p) => p.id))
  }

  // Both failed copies were replaced, and their parts moved to the copies that went on.
  const replaced = await Promise.all(failed.map((copy) => publication(request, copy.id)))
  expect(replaced.map((copy) => [copy.state, copy.parts.length])).toEqual([["cancelled", 0], ["cancelled", 0]])
})

test("check_post names the part with a problem, and says plainly that a network without threads posts part 1 only", async ({ request }) => {
  const x = await connectX(request)
  const plain = await connectFake(request, unique("thread-plain"))
  const long = "x".repeat(281)

  const response = await request.post("/v1/posts/check", { data: { body: "A fine first part", thread: [{ body: "Fine too" }, { body: long }], channelIds: [x.channelId, plain.id] } })
  expect(response.ok(), await response.text()).toBe(true)

  const { channels } = await json(response, Schema.Struct({
    channels: Schema.Array(Schema.Struct({ channelId: Schema.String, problems: Schema.Array(Schema.String), notes: Schema.Array(Schema.String), parts: Schema.Array(Schema.Struct({ index: Schema.Finite, length: Schema.Finite, limit: Schema.Finite, problems: Schema.Array(Schema.String) })) })),
  }))

  const forX = channels.find((c) => c.channelId === x.channelId)!
  expect(forX.parts.map((p) => [p.index, p.problems.length])).toEqual([[1, 0], [2, 0], [3, 1]])
  expect(forX.parts[2]).toMatchObject({ length: 281, limit: 280 })
  expect(forX.problems).toHaveLength(1)
  expect(forX.problems[0]).toMatch(/^Part 3: /)
  expect(forX.notes).toEqual([])

  // The network without threads is judged on part 1 alone, so the long part is not its problem; it is told only part 1 goes out.
  const forPlain = channels.find((c) => c.channelId === plain.id)!
  expect(forPlain.problems).toEqual([])
  expect(forPlain.parts.map((p) => p.index)).toEqual([1])
  expect(forPlain.notes).toEqual(["Test network does not send threads, so only part 1 is posted and the other 2 parts are left out."])

  // Scheduling it is refused for the account whose part is too long, with the same words.
  const post = await createThread(request, "A fine first part", ["Fine too", long])
  const refused = await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [x.channelId] } })
  expect(refused.status()).toBe(422)
  expect(await refused.text()).toContain("Part 3: ")
})

test("a network without threads publishes part 1 only, and a retried create with a thread is one post", async ({ request }) => {
  const plain = unique("thread-plain")
  const channel = await connectFake(request, plain)
  const key = clientId()
  const data = { id: key, body: `Only ${plain}`, thread: [{ body: "Left out" }] }
  const first = await json(await request.post("/v1/posts", { data }), Post)
  const again = await json(await request.post("/v1/posts", { data }), Post)
  expect([again.id, again.revision, again.thread.map((p) => p.body)]).toEqual([first.id, first.revision, ["Left out"]])

  const done = await untilState(request, await publishNow(request, first.id, channel.id), ["published"], 30_000)
  expect(done.partCount).toBe(1)
  expect((await fakePostsOf(request, plain, Schema.Struct({ handle: Schema.String, text: Schema.String }))).map((p) => p.text)).toEqual([`Only ${plain}`])
})

test("the composer adds parts to a thread, lists them numbered, previews the chain, and the lists show the part count", async ({ browser, baseURL, request }) => {
  const x = await connectX(request)
  const mastodon = await connectMastodon(request)
  const dir = fileURLToPath(new URL("../results/threads/", import.meta.url))
  mkdirSync(dir, { recursive: true })
  const tag = unique("ui")

  for (const [name, viewport] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
    const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport })
    const page = await context.newPage()
    const reply = (n: number) => page.getByRole("textbox", { name: `Reply ${n}`, exact: true })

    try {
      await page.goto("/compose")
      await addAccounts(page, x.handle, mastodon.handle)
      await page.getByLabel("Text", { exact: true }).fill(`The launch, in three parts ${tag} ${name}`)
      await page.getByRole("button", { name: "Add reply" }).click()
      await expect(reply(1)).toBeFocused()
      await reply(1).fill("First, the calendar now shows a week at a glance.")
      // The phone's send bar is out of sight while a field has focus, and covers the button once it blurs mid-click.
      await page.locator(":focus").blur()
      await page.getByRole("button", { name: "Add reply" }).click()
      await reply(2).fill("Last, every part posts as a reply, in order.")

      const parts = page.getByTestId("thread-part")
      await expect(parts).toHaveCount(2)

      // The preview shows the chain as the network does: part 1, then each reply under it, in order.
      const preview = page.getByTestId(/^preview-/).first().getByRole("list", { name: "Thread" })
      await expect(preview.getByRole("listitem")).toHaveText([/The launch, in three parts/, /First, the calendar/, /Last, every part/])

      // The phone's send bar is out of sight while a field has focus.
      await page.locator(":focus").blur()
      await page.getByRole("button", { name: "Save draft" }).click()
      await expect(page.getByText("Draft saved")).toBeVisible()
      const saved = await json(await request.get(`/v1/posts/${new URL(page.url()).pathname.split("/").at(-1)}`), Post)
      expect(saved.thread.map((p) => p.body)).toEqual(["First, the calendar now shows a week at a glance.", "Last, every part posts as a reply, in order."])

      await page.screenshot({ path: `${dir}/composer-${name}.png`, fullPage: name === "390" })

      // A part can be taken out again; the numbers close up.
      await page.getByRole("button", { name: "Remove reply 1" }).click()
      await expect(parts).toHaveCount(1)
      await expect(reply(1)).toHaveValue("Last, every part posts as a reply, in order.")
      // Lists show the first part and a quiet count.
      const scheduled = await createThread(request, `Scheduled thread ${tag} ${name}`, ["Two", "Three"])
      expect((await request.post(`/v1/posts/${scheduled.id}/schedule`, { data: { channelIds: [x.channelId], dueAt: later() } })).ok()).toBe(true)
      await page.goto("/agenda")
      const row = page.locator(`[data-testid="agenda-row"][data-post="${scheduled.id}"]`)
      await expect(row).toContainText(`Scheduled thread ${tag} ${name}`)
      await expect(row.getByTestId("part-count")).toHaveText("Thread · 3 parts")
      await row.scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${dir}/agenda-${name}.png` })
    } finally {
      await context.close()
    }
  }
})
