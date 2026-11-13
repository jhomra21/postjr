/**
 * Short links: a post with "Shorten links" on sends each http(s) link in its text as <APP_URL>/l/<code>, and the
 * address counts its visits.
 *
 * Failure modes guarded against:
 * - the network receives the original URL, or a short link that differs per copy or per occurrence of one URL in a post
 * - the post's own text is rewritten, so the owner no longer sees what they wrote
 * - the composer's counter and the server's length check use the long URL, so a post that fits once shortened is refused (or the reverse)
 * - the redirect goes to another address, is cached (so visits are not counted), sets a cookie, or does not count a visit
 * - an unknown or malformed code answers anything but a 404
 * - the clicks shown on the post page differ from the API's
 * - editing the post (even switching the option off) breaks links already sent out
 * - a post with the option off has its links touched
 * - a thread's later parts are counted with the long URL or sent with it, or their codes differ from part 1's
 */
import { Schema } from "effect"
import { Channel, Post } from "../../packages/domain/src/api.ts"
import { mkdir } from "node:fs/promises"
import { addAccounts, connectFake, expect, FAKE, fakePosts, fakePostsOf, json, postNow, test, unique, untilState } from "../support.ts"

const SHOTS = "results/shortlinks"
const SHORT = /\/l\/[0-9A-Za-z]{7}$/
const LONG_URL = `https://example.com/articles/${"a-long-path-".repeat(10)}end?utm_source=postjr&ref=1`

test("the network receives short links, a visit redirects and counts, and the post page shows the clicks", async ({ page, request, baseURL }) => {
  await mkdir(SHOTS, { recursive: true })
  const handle = unique("short")
  await connectFake(request, handle)
  const text = `Read ${LONG_URL} now`
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill(text)
  await addAccounts(page, handle)
  const counter = page.getByTestId("counter")
  await expect(counter).toHaveText(`${500 - text.length} left`)

  // Off, the counter reads the long URL; on, the short link's length (origin, "/l/" and 7 characters).
  const shortLength = `${baseURL}/l/`.length + 7
  await page.getByRole("switch", { name: "Shorten links" }).check()
  await expect(counter).toHaveText(`${500 - (text.length - LONG_URL.length + shortLength)} left`)
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await page.screenshot({ path: `${SHOTS}/composer-1440.png` })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole("switch", { name: "Shorten links" }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOTS}/composer-390.png` })
  await page.setViewportSize({ width: 1440, height: 900 })

  const id = new URL(page.url()).pathname.split("/").pop()!
  await postNow(page)
  await page.getByRole("button", { name: "Publish now" }).click()
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toBeVisible()
  await expect.poll(async () => (await fakePosts(request, handle)).length, { timeout: 20_000 }).toBe(1)

  const published = await json(await request.get(`/v1/posts/${id}`), Post)
  const [link] = published.shortLinks
  expect(published.shortLinks).toEqual([{ url: LONG_URL, short: expect.stringMatching(SHORT), clicks: 0 }])
  expect(link!.short.startsWith(`${baseURL}/l/`)).toBe(true)
  expect(published.body).toBe(text)
  expect(published.publications[0]!.text).toBe(text)
  expect((await fakePosts(request, handle))[0]!.text).toBe(`Read ${link!.short} now`)

  const path = new URL(link!.short).pathname
  const visit = () => request.get(path, { maxRedirects: 0 })

  for (const visits of [1, 2]) {
    const hit = await visit()
    expect(hit.status()).toBe(302)
    expect(hit.headers().location).toBe(LONG_URL)
    expect(hit.headers()["cache-control"]).toContain("no-store")
    expect(hit.headers()["set-cookie"]).toBeUndefined()
    expect((await json(await request.get(`/v1/posts/${id}`), Post)).shortLinks[0]!.clicks).toBe(visits)
  }

  for (const code of ["0000000", "x", "a".repeat(40)]) {
    const missing = await request.get(`/l/${code}`, { maxRedirects: 0 })
    expect(missing.status()).toBe(404)
    expect(missing.headers()["content-type"]).toContain("text/html")
  }

  await page.goto(`/posts/${id}`)
  await expect(page.getByRole("switch", { name: "Shorten links" })).toBeChecked()
  await expect(page.getByTestId("short-link")).toHaveCount(1)
  await expect(page.getByTestId("short-link-clicks")).toHaveText("2 clicks")
  await page.getByTestId("short-links").scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOTS}/clicks-1440.png` })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByTestId("short-links").scrollIntoViewIfNeeded()
  await expect(page.getByTestId("short-link-clicks")).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/clicks-390.png` })

  // The links stay good after the post is edited and the option is off: its copies on the networks still carry them.
  const edited = await request.patch(`/v1/posts/${id}`, { data: { body: "No links now", expectedRevision: published.revision } })
  expect(edited.ok(), await edited.text()).toBe(true)
  expect((await visit()).status()).toBe(302)
  expect((await json(await request.get(`/v1/posts/${id}`), Post)).shortLinks[0]!.clicks).toBe(3)
})

test("each distinct link has one code per post across copies, punctuation stays outside, and a post with the option off is untouched", async ({ request }) => {
  const [a, b] = [unique("short-a"), unique("short-b")]
  const channels = [await connectFake(request, a), await connectFake(request, b)]
  const first = "https://example.com/first?x=1"
  const second = "https://example.org/second/page"
  const body = `One ${first}, again ${first} and (${second}).`

  const create = async (shortenLinks?: true) => {
    const response = await request.post("/v1/posts", { data: { body, shortenLinks, schedule: { channelIds: channels.map((c) => c.id) } } })
    expect(response.ok(), await response.text()).toBe(true)

    return json(response, Post)
  }

  const plain = await create()
  await Promise.all(plain.publications.map((p) => untilState(request, p.id, ["published"])))
  expect((await json(await request.get(`/v1/posts/${plain.id}`), Post)).shortLinks).toEqual([])
  expect((await fakePosts(request, a))[0]!.text).toBe(body)

  const shortened = await create(true)
  expect(shortened.shortenLinks).toBe(true)
  await Promise.all(shortened.publications.map((p) => untilState(request, p.id, ["published"])))
  const post = await json(await request.get(`/v1/posts/${shortened.id}`), Post)
  expect(post.shortLinks.map((l) => l.url)).toEqual([first, second])
  const [one, two] = post.shortLinks.map((l) => l.short)
  const sent = [(await fakePosts(request, a)).at(-1)!.text, (await fakePosts(request, b)).at(-1)!.text]
  expect(sent).toEqual([`One ${one}, again ${one} and (${two}).`, `One ${one}, again ${one} and (${two}).`])
  expect(one).not.toBe(two)
})

test("a thread's link in part 2 is counted shortened and sent as a short link", async ({ request }) => {
  const handle = unique("short-thread")
  const created = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
  expect(created.ok(), await created.text()).toBe(true)
  const channel = await json(created, Channel)
  const first = `Part one ${LONG_URL}`
  const second = `${"b".repeat(250)} ${LONG_URL}`
  const send = (shortenLinks: boolean) => request.post("/v1/posts", { data: { body: first, thread: [{ body: second }], shortenLinks, schedule: { channelIds: [channel.id] } } })

  // Part 2 is over Bluesky's 300 characters with the long URL, and under it with the short link.
  const refused = await send(false)
  expect(refused.status()).toBe(422)
  expect(await refused.text()).toContain("Part 2")
  const accepted = await send(true)
  expect(accepted.ok(), await accepted.text()).toBe(true)
  const post = await json(accepted, Post)
  await untilState(request, post.publications[0]!.id, ["published"], 30_000)

  const { shortLinks } = await json(await request.get(`/v1/posts/${post.id}`), Post)
  expect(shortLinks).toHaveLength(1)
  const short = shortLinks[0]!.short
  expect((await fakePostsOf(request, handle, Schema.Struct({ handle: Schema.String, text: Schema.String }))).map((p) => p.text)).toEqual([`Part one ${short}`, `${"b".repeat(250)} ${short}`])
})

test("a post that fits once its link is shortened is accepted, and refused without the option", async ({ request }) => {
  const handle = unique("short-fit")
  const channel = await connectFake(request, handle)
  const body = `${"a".repeat(420)} ${LONG_URL}`
  const send = (shortenLinks: boolean) => request.post("/v1/posts", { data: { body, shortenLinks, schedule: { channelIds: [channel.id] } } })

  const refused = await send(false)
  expect(refused.status()).toBe(422)
  const accepted = await send(true)
  expect(accepted.ok(), await accepted.text()).toBe(true)
  const post = await json(accepted, Post)
  await untilState(request, post.publications[0]!.id, ["published"])
  expect((await fakePosts(request, handle))[0]!.text).toMatch(new RegExp(`^a{420} http://localhost:\\d+/l/[0-9A-Za-z]{7}$`))
})
