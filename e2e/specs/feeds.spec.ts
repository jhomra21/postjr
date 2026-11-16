/**
 * RSS and Atom feeds that become drafts (docs/design/round-3/rss-to-drafts.md), through the API, the workspace
 * alarm, D1 and the fake network together. The UI has its own spec (feeds-ui.spec.ts).
 *
 * Feeds are checked by the workspace alarm; there is no feed cron. A spec makes a feed due by
 * writing its next check into D1 with no alarm armed (`backdate`, as if the alarm were lost), then runs the daily
 * maintenance, whose re-arm is the only thing that can wake the workspace for it. Where the alarm is armed a minute or
 * more ahead (resuming a feed, a post due in a few seconds), the spec moves it there with fireAlarm instead of waiting:
 * the moved clock is one alarm run in this tenant's workspace, so no other feed or test sees it, and a feed that is
 * backed off to a day is still not read by a run a few seconds on.
 *
 * Failure modes, written before the specs:
 * 0. Feeds are never checked without a cron; a lost alarm is never recovered by the daily run; a feed that is not due
 *    (or paused) is read by it anyway; a failing feed is read more often than its backoff, e.g. when a publication
 *    wakes the workspace; a publication is delayed by a slow feed read in the same wake, or the read is lost;
 *    resuming a paused feed arms nothing, so it waits for the daily run; FEEDS_CRON or CLEANUP_CRON is still deployed
 *    (the alchemy file lists MAINTENANCE_CRON alone).
 * 1. A URL that is not a feed (HTML, garbage, 404, 500) is saved as a feed, or answers something other than 422.
 * 2. An unsafe URL is fetched: http, credentials, a custom port, localhost, a private literal, a redirect to a private
 *    host, a redirect loop, or a body over 1 MiB.
 * 3. A feed with a backlog floods the drafts: the first read imports more than the newest item, or older items come later.
 * 4. The same item becomes two drafts: a later read, a retitled item, a retried follow, three cron runs at once,
 *    a manual check racing the cron.
 * 5. A feed publishes: a draft has a publication, or the fake network receives a post.
 * 6. A read ignores the interval (a run before 30 minutes fetches) or the validators (no If-None-Match; a 304 is an error).
 * 7. A failing feed hammers its origin, never shows why, never recovers, or a paused feed is checked.
 * 8. The drafts lose their label (feed name, item link), their text template, or their accounts; a group or a
 *    disconnected account is addressed wrongly.
 * 9. A workspace reads, edits, checks or removes another's feed, or addresses another's account or group.
 * 10. The 20-feed limit is passed by requests at the boundary, or a cron run checks more feeds than it may.
 * 11. The parser fails on what feeds really contain (CDATA, escaped HTML, entities, Atom link rels, RSS 1.0, stray
 *     ampersands, a javascript: link), expands a DOCTYPE entity, or sorts items wrongly.
 * 12. Removing a feed takes its drafts with it, or removing twice succeeds.
 * 13. MCP and the CLI follow, list and remove feeds differently from the API; the brief view carries the full one.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { execFile, execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { Conflict, CreateFeedInput, Feed, FeedBrief, FeedPreview, FEED_INTERVAL_MS, FEED_PAUSE_AFTER, Group, Invalid } from "../../packages/domain/src/api.ts"
import { backdate, entries, feedDrafts, feedHits, feedUrl, maintenance, rss, runDue, setFeed } from "../feed-fixtures.ts"
import type { APIRequestContext, Playwright } from "../support.ts"
import { armedAlarm, connectFake, createPost, CreatedKey, expect, fireAlarm, fakePosts, json, MINUTE, OWNER, passwordAccount, pause, receiptsFor, schedule, SIGNED_OUT, stateDir, test, tick, unique, untilState } from "../support.ts"

const Feeds = Schema.Array(Feed)

/** A workspace of its own, so feed counts and drafts are exactly this test's. */
const tenant = async (playwright: Playwright, baseURL: string) => {
  const request = await playwright.request.newContext({
    baseURL,
    storageState: SIGNED_OUT,
    extraHTTPHeaders: { origin: baseURL, "cf-connecting-ip": `192.0.2.${100 + Math.floor(Math.random() * 150)}` },
  })

  const signUp = await request.post("/api/auth/sign-up/email", { data: await passwordAccount({ ...OWNER, email: `${unique("feeds")}@example.com` }, baseURL) })
  expect(signUp.status(), await signUp.text()).toBe(200)

  return request
}

const follow = async (request: APIRequestContext, data: typeof CreateFeedInput.Type) => {
  const response = await request.post("/v1/feeds", { data })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Feed)
}

const feeds = (request: APIRequestContext) => request.get("/v1/feeds").then((r) => json(r, Feeds))

/** Removes the workspace's feeds, so a later test's cron run finds none of them due. */
const clear = async (request: APIRequestContext) => {
  for (const feed of await feeds(request)) await request.delete(`/v1/feeds/${feed.id}`)
}

const feedOf = async (request: APIRequestContext, id: string) => (await feeds(request)).find((f) => f.id === id)!

/** Makes the feeds due, lets the daily run arm their workspace, and waits for the alarm's read of each to be recorded (a 304 counts). */
const readDue = async (api: APIRequestContext, ids: ReadonlyArray<string>) => {
  const since = Date.now()
  await runDue(api, ids)

  for (const id of ids) {
    await expect.poll(async () => (await feedOf(api, id)).lastSuccessAt ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(since)
  }
}

const titles = async (request: APIRequestContext) => (await feedDrafts(request)).map((p) => p.body).sort()

test("the parser reads RSS 2.0, Atom and RSS 1.0 as feeds really write them, and expands nothing a DOCTYPE defines", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const name = unique("parse")

  const preview = async (body: string) => {
    await setFeed(request, name, { body })
    const response = await api.post("/v1/feeds/preview", { data: { url: feedUrl(name) } })
    expect(response.ok(), await response.text()).toBe(true)

    return json(response, FeedPreview)
  }

  const mixed = await preview(`<?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE rss [<!ENTITY a "aaaa"> <!ENTITY lol "&a;&a;&a;&a;">]>
    <rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Mixed &amp; Matched</title>
      <item><title>Entity &a; &lol; &#8217; &#x1F600; Fish & chips</title><link>javascript:alert(1)</link><guid>g-2</guid><pubDate>Mon, 09 Nov 2026 10:00:00 GMT</pubDate></item>
      <item><title>No guid</title><link>https://example.com/p/3</link><pubDate>Sun, 08 Nov 2026 10:00:00 GMT</pubDate></item>
      <item><title><![CDATA[Cats &amp; dogs <b>bold</b>]]></title><link>https://example.com/p/1</link><guid isPermaLink="false">g-1</guid><pubDate>Tue, 10 Nov 2026 10:00:00 GMT</pubDate><dc:creator>Ann</dc:creator>
        <description>&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;</description></item>
    </channel></rss>`)

  expect(mixed.title).toBe("Mixed & Matched")
  // Newest first by date, though the document lists them otherwise.
  expect(mixed.items.map((i) => i.title)).toEqual(["Cats & dogs bold", "Entity &a; &lol; ’ 😀 Fish & chips", "No guid"])
  expect(mixed.items.map((i) => i.link)).toEqual(["https://example.com/p/1", null, "https://example.com/p/3"])
  expect(mixed.items[0]!.publishedAt).toBe(Date.parse("2026-11-10T10:00:00Z"))

  const atom = await preview(`<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom Feed</title>
    <entry><title type="html">Atom &lt;i&gt;one&lt;/i&gt;</title><link rel="self" href="https://example.com/self"/><link rel="alternate" href="https://example.com/a/1"/>
      <id>urn:uuid:1</id><updated>2026-11-10T10:00:00Z</updated><summary>Sum</summary><author><name>Bob</name></author></entry>
    <entry><title>Atom two</title><link href="https://example.com/a/2"/><id>urn:uuid:2</id><published>2026-11-09T10:00:00Z</published></entry></feed>`)

  expect(atom).toEqual({
    title: "Atom Feed",
    items: [
      { title: "Atom one", link: "https://example.com/a/1", publishedAt: Date.parse("2026-11-10T10:00:00Z") },
      { title: "Atom two", link: "https://example.com/a/2", publishedAt: Date.parse("2026-11-09T10:00:00Z") },
    ],
  })

  const rdf = await preview(`<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">
    <channel rdf:about="https://example.com/"><title>RDF Feed</title></channel>
    <item rdf:about="https://example.com/r/1"><title>RDF one</title><link>https://example.com/r/1</link></item></rdf:RDF>`)

  expect(rdf).toEqual({ title: "RDF Feed", items: [{ title: "RDF one", link: "https://example.com/r/1", publishedAt: null }] })
  await test.info().attach("parsed-feeds.json", { body: JSON.stringify({ mixed, atom, rdf }, null, 2), contentType: "application/json" })
  await clear(api)
  await api.dispose()
})

test("what is not a feed, or not safe to fetch, is refused with 422 and saves nothing", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const refusals: Array<{ url: string; message: string }> = []

  const refuse = async (url: string, message: RegExp) => {
    const response = await api.post("/v1/feeds", { data: { url } })
    expect(response.status(), url).toBe(422)
    const body = await json(response, Invalid)
    expect(body.message, url).toMatch(message)
    refusals.push({ url: url.slice(0, 80), message: body.message })
  }

  for (const url of ["http://example.com/feed.xml", "https://user:pw@example.com/feed.xml", "https://localhost/feed", "https://127.0.0.1/feed", "https://[::1]/feed", "https://169.254.169.254/latest", "https://example.com:8443/feed", "ftp://example.com/feed", "not a url"]) {
    await refuse(url, /Use an HTTPS feed URL on a public host/)
  }

  const html = unique("html")
  await setFeed(request, html, { body: "<html><body><p>hello</p></body></html>", contentType: "text/html" })
  await refuse(feedUrl(html), /not an RSS or Atom feed/)
  const garbage = unique("garbage")
  await setFeed(request, garbage, { body: "\u0000\u0001 not xml at all" })
  await refuse(feedUrl(garbage), /not an RSS or Atom feed/)
  await refuse(feedUrl(unique("missing")), /answered 404/)
  const broken = unique("broken")
  await setFeed(request, broken, { status: 500, body: "boom" })
  await refuse(feedUrl(broken), /answered 500/)
  const toPrivate = unique("private")
  await setFeed(request, toPrivate, { redirect: "http://127.0.0.1/secret" })
  await refuse(feedUrl(toPrivate), /Use an HTTPS feed URL on a public host/)
  const loop = unique("loop")
  await setFeed(request, loop, { redirect: feedUrl(loop) })
  await refuse(feedUrl(loop), /too many redirects/)
  const huge = unique("huge")
  await setFeed(request, huge, { body: rss("Huge", entries("huge", 1, 1)), padBytes: 1_100_000 })
  await refuse(feedUrl(huge), /over 1 MiB/)

  expect(await feeds(api)).toEqual([])
  expect((await api.post("/v1/feeds/preview", { data: { url: "https://127.0.0.1/feed" } })).status()).toBe(422)
  await test.info().attach("refusals.json", { body: JSON.stringify(refusals, null, 2), contentType: "application/json" })
  await clear(api)
  await api.dispose()
})

test("a new feed drafts only its newest item, labelled, from the template, to its accounts, and never publishes", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const handle = unique("feed-acct")
  const channel = await connectFake(api, handle)
  const name = unique("daily")
  await setFeed(request, name, { body: rss("Daily Notes", entries("b", 5, 5)) })

  const feed = await follow(api, { url: feedUrl(name), template: "{feed}: {title} {link}", channelIds: [channel.id] })
  expect(feed).toMatchObject({ name: "Daily Notes", status: "active", firstFetch: "latest", drafts: 1, failures: 0, lastError: null, channelIds: [channel.id], groupId: null })
  expect(feed.latest.map((i) => i.title)).toEqual(["b 5", "b 4", "b 3", "b 2", "b 1"])
  expect(feed.nextCheckAt - feed.lastCheckedAt!).toBe(FEED_INTERVAL_MS)

  const [draft, ...others] = await feedDrafts(api)
  expect(others).toEqual([])
  expect(draft).toMatchObject({
    body: "Daily Notes: b 5 https://example.com/b/5",
    channelIds: [channel.id],
    publications: [],
    attachedNotes: [],
    notes: [{ name: "Feed: Daily Notes", text: "https://example.com/b/5" }],
  })
  expect(draft!.canvas).toEqual([expect.objectContaining({ noteId: draft!.notes[0]!.id })])

  // Time passes, the publisher's catch-up and a feed check run: a draft stays a draft, and the network hears nothing.
  await tick(api, Date.now() + 3 * 60 * MINUTE)
  await readDue(api, [feed.id])
  expect((await feedDrafts(api))[0]!.publications).toEqual([])
  expect(await fakePosts(request, handle)).toEqual([])

  // firstFetch "none" drafts nothing at first, then the next new item.
  const quiet = unique("quiet")
  await setFeed(request, quiet, { body: rss("Quiet", entries("q", 3, 3)) })
  const none = await follow(api, { url: feedUrl(quiet), firstFetch: "none" })
  expect(none).toMatchObject({ drafts: 0, firstFetch: "none", template: "{title} {link}", channelIds: [] })
  await setFeed(request, quiet, { body: rss("Quiet", [...entries("q", 4, 1, Date.now() + 3_600_000), ...entries("q", 3, 3)]) })
  await readDue(api, [none.id])
  expect(await feedOf(api, none.id)).toMatchObject({ drafts: 1 })
  expect(await titles(api)).toEqual(["Daily Notes: b 5 https://example.com/b/5", "q 4 https://example.com/q/4"])

  // Removing the feed keeps its drafts; removing again is a 404.
  expect((await api.delete(`/v1/feeds/${feed.id}`)).ok()).toBe(true)
  expect((await feeds(api)).map((f) => f.id)).toEqual([none.id])
  expect(await feedDrafts(api)).toHaveLength(2)
  expect((await api.delete(`/v1/feeds/${feed.id}`)).status()).toBe(404)
  await test.info().attach("first-fetch-draft.json", { body: JSON.stringify({ feed, draft }, null, 2), contentType: "application/json" })
  await clear(api)
  await api.dispose()
})

test("a group addresses the drafts to its connected members, and a disconnected account is left out", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const [a, b] = await Promise.all([connectFake(api, unique("fg-a")), connectFake(api, unique("fg-b"))])
  const group = await json(await api.post("/v1/groups", { data: { name: "Everywhere", channelIds: [a.id, b.id] } }), Group)
  const name = unique("group")
  await setFeed(request, name, { body: rss("Grouped", entries("g", 2, 2)) })
  expect((await api.post("/v1/feeds", { data: { url: feedUrl(name), channelIds: [a.id], groupId: group.id } })).status()).toBe(422)
  const feed = await follow(api, { url: feedUrl(name), groupId: group.id })
  expect(feed).toMatchObject({ groupId: group.id, channelIds: [] })
  expect((await feedDrafts(api))[0]!.channelIds).toEqual([a.id, b.id])

  expect((await api.delete(`/v1/channels/${b.id}`)).ok()).toBe(true)
  await setFeed(request, name, { body: rss("Grouped", [...entries("g", 3, 1, Date.now() + 3_600_000), ...entries("g", 2, 2)]) })
  await readDue(api, [feed.id])
  const newest = (await feedDrafts(api)).find((p) => p.body.includes("g 3"))!
  expect(newest.channelIds).toEqual([a.id])

  // Accounts chosen directly: a disconnected one is refused when chosen, and left out when it disconnects later.
  const named = await api.patch(`/v1/feeds/${feed.id}`, { data: { channelIds: [a.id, b.id] } })
  expect(named.status()).toBe(422)
  const moved = await json(await api.patch(`/v1/feeds/${feed.id}`, { data: { channelIds: [a.id] } }), Feed)
  expect(moved).toMatchObject({ channelIds: [a.id], groupId: null })
  await clear(api)
  await api.dispose()
})

test("the alarm reads a due feed with the validators; a feed not due is left alone, a lost alarm waits for the daily run, and an item is never drafted twice, even from three wakes at once", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const name = unique("alarm")
  await setFeed(request, name, { body: rss("Alarm", entries("c", 3, 3)), etag: '"v1"' })
  const feed = await follow(api, { url: feedUrl(name) })
  expect(await feedHits(request, name)).toHaveLength(1)

  // Not due: the daily run arms nothing for it and no request is made.
  await maintenance(request)
  await pause(2500)
  expect(await feedHits(request, name)).toHaveLength(1)

  // Due with its alarm lost: nothing reads it, there is no cron and no timer, until the daily run re-arms the workspace.
  const since = Date.now()
  await backdate(api, [feed.id])
  await pause(2500)
  expect(await feedHits(request, name)).toHaveLength(1)
  await maintenance(request)
  await expect.poll(async () => (await feedOf(api, feed.id)).lastSuccessAt ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(since)

  // The validator goes along; the 304 changes nothing and is a success, and the next check is an interval out.
  const hits = await feedHits(request, name)
  expect(hits).toHaveLength(2)
  expect(hits[1]!.ifNoneMatch).toBe('"v1"')
  const read = await feedOf(api, feed.id)
  expect(read).toMatchObject({ drafts: 1, failures: 0, lastError: null })
  expect(read.lastSuccessAt).toBe(read.lastCheckedAt)
  expect(read.nextCheckAt - read.lastCheckedAt!).toBe(FEED_INTERVAL_MS)

  // Three new items: exactly those become drafts, once each, and the old newest stays one draft.
  await setFeed(request, name, { body: rss("Alarm", entries("c", 6, 6)), etag: '"v2"' })
  await readDue(api, [feed.id])
  expect(await titles(api)).toEqual(["c 3 https://example.com/c/3", "c 4 https://example.com/c/4", "c 5 https://example.com/c/5", "c 6 https://example.com/c/6"])

  // The same guid retitled is the same item.
  await setFeed(request, name, { body: rss("Alarm", [{ ...entries("c", 6, 1)[0]!, title: "Edited title" }, ...entries("c", 5, 5)]), etag: '"v3"' })
  await readDue(api, [feed.id])
  expect(await feedDrafts(api)).toHaveLength(4)

  // One new item, three maintenance runs at the same instant arm the workspace three times: one fetch, one draft.
  const before = (await feedHits(request, name)).length
  await setFeed(request, name, { body: rss("Alarm", [...entries("c", 7, 1), ...entries("c", 6, 6)]), etag: '"v4"' })
  const third = Date.now()
  await backdate(api, [feed.id])
  await Promise.all([maintenance(request), maintenance(request), maintenance(request)])
  await expect.poll(async () => (await feedOf(api, feed.id)).lastSuccessAt ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(third)
  await pause(2500)
  expect((await feedHits(request, name)).length).toBe(before + 1)
  expect(await titles(api)).toContain("c 7 https://example.com/c/7")
  expect(await feedDrafts(api)).toHaveLength(5)
  await test.info().attach("alarm-hits.json", { body: JSON.stringify({ hits: await feedHits(request, name), feed: await feedOf(api, feed.id) }, null, 2), contentType: "application/json" })
  await clear(api)
  await api.dispose()
})

test("a manual check is once a minute, and racing the alarm still reads once and drafts an item once", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const name = unique("manual")
  await setFeed(request, name, { body: rss("Manual", entries("m", 2, 2)) })
  const feed = await follow(api, { url: feedUrl(name) })
  const tooSoon = await api.post(`/v1/feeds/${feed.id}/check`)
  expect(tooSoon.status()).toBe(409)
  expect((await json(tooSoon, Conflict)).message).toMatch(/less than a minute/)

  // Due and checked long ago, so the manual check and the alarm both want it. Both claim the same row: one reads.
  await setFeed(request, name, { body: rss("Manual", [...entries("m", 3, 1, Date.now() + 3_600_000), ...entries("m", 2, 2)]) })
  const before = (await feedHits(request, name)).length
  await backdate(api, [feed.id])
  const [manual] = await Promise.all([api.post(`/v1/feeds/${feed.id}/check`), maintenance(request)])
  expect([200, 409]).toContain(manual.status())
  await expect.poll(async () => (await feedOf(api, feed.id)).drafts, { timeout: 30_000 }).toBe(2)
  await pause(2500)
  expect((await feedHits(request, name)).length).toBe(before + 1)
  expect(await titles(api)).toEqual(["m 2 https://example.com/m/2", "m 3 https://example.com/m/3"])
  await clear(api)
  await api.dispose()
})

test("a feed read and a publication due in the same wake do not wait for each other", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const handle = unique("wake-acct")
  const channel = await connectFake(api, handle)
  const name = unique("slow")
  await setFeed(request, name, { body: rss("Slow", entries("w", 2, 2)) })
  const feed = await follow(api, { url: feedUrl(name) })
  await setFeed(request, name, { body: rss("Slow", [...entries("w", 3, 1, Date.now() + 3_600_000), ...entries("w", 2, 2)]), delayMs: 4000 })

  // The post's alarm is armed for its time; the feed is due at the same moment, with no alarm of its own.
  const due = Date.now() + 5000
  const post = await createPost(api, "Due with a feed read")
  const { publications } = await schedule(api, post.id, [channel.id], due)
  await backdate(api, [feed.id], due)
  await untilState(api, publications[0]!.id, ["published"])
  const published = receiptsFor([handle]).filter((r) => r.path === "/posts" && r.status === 200).map((r) => r.receivedAt)
  expect(published).toHaveLength(1)
  // A read that took the four seconds first would have held the post back by that much.
  expect(published[0]! - due).toBeLessThan(3000)
  expect((await feedHits(request, name)).length).toBeLessThanOrEqual(2)

  await expect.poll(async () => (await feedOf(api, feed.id)).drafts, { timeout: 30_000 }).toBe(2)
  expect((await feedHits(request, name)).length).toBe(2)
  await clear(api)
  await api.dispose()
})

test("a failing feed shows its error, backs off to a day, recovers, a paused feed is left alone, and resuming it arms the alarm", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const handle = unique("flaky-acct")
  const channel = await connectFake(api, handle)
  const name = unique("flaky")
  await setFeed(request, name, { body: rss("Flaky", entries("f", 2, 2)) })
  const feed = await follow(api, { url: feedUrl(name) })
  await setFeed(request, name, { status: 503, body: "down" })
  const waits: Array<number> = []

  for (let failures = 1; failures <= 8; failures++) {
    await runDue(api, [feed.id])
    await expect.poll(async () => (await feedOf(api, feed.id)).failures, { timeout: 30_000 }).toBe(failures)
    const failing = await feedOf(api, feed.id)
    const wait = Math.min(FEED_INTERVAL_MS * 2 ** (failures - 1), 24 * 60 * MINUTE)
    expect(failing, `failure ${failures}`).toMatchObject({ failures, lastError: "The feed answered 503.", status: "active" })
    expect(failing.nextCheckAt - failing.lastCheckedAt!).toBe(wait)
    expect(failing.latest.map((i) => i.title)).toEqual(["f 2", "f 1"])
    waits.push(wait / MINUTE)
  }

  expect(waits).toEqual([30, 60, 120, 240, 480, 960, 1440, 1440])

  // Backed off, the feed is not read when the workspace wakes for something else, or when the daily run passes.
  const hitsBefore = (await feedHits(request, name)).length
  const post = await createPost(api, "Wakes the workspace")
  const wake = Date.now() + 3000
  const { publications } = await schedule(api, post.id, [channel.id], wake)
  await fireAlarm(api, wake)
  await untilState(api, publications[0]!.id, ["published"])
  await maintenance(request)
  await pause(2500)
  expect(await feedHits(request, name)).toHaveLength(hitsBefore)

  // Paused: due, and not read, even when the daily run re-arms the workspace for everything else.
  const stale = await api.patch(`/v1/feeds/${feed.id}`, { data: { status: "paused", expectedRevision: 99 } })
  expect(stale.status()).toBe(409)
  const paused = await json(await api.patch(`/v1/feeds/${feed.id}`, { data: { status: "paused", expectedRevision: 1 } }), Feed)
  expect(paused).toMatchObject({ status: "paused", revision: 2, failures: 8 })
  await runDue(api, [feed.id])
  await pause(2500)
  expect(await feedHits(request, name)).toHaveLength(hitsBefore)

  // Resumed and recovered with a new item: resuming arms the alarm itself (no maintenance run here) for about a minute on,
  // and the alarm moved there reads it, the error cleared, the item drafted.
  await setFeed(request, name, { body: rss("Flaky", [...entries("f", 3, 1, Date.now() + 3_600_000), ...entries("f", 2, 2)]) })
  const resumed = await json(await api.patch(`/v1/feeds/${feed.id}`, { data: { status: "active", name: "Flaky renamed", template: "{title}!" } }), Feed)
  // Resuming starts the count again; the read that follows clears the old error.
  expect(resumed).toMatchObject({ status: "active", name: "Flaky renamed", template: "{title}!", revision: 3, failures: 0 })
  expect(await armedAlarm(api)).toBeLessThanOrEqual(Date.now() + 2 * MINUTE)
  await fireAlarm(api)
  await expect.poll(async () => (await feedOf(api, feed.id)).lastError, { timeout: 15_000 }).toBeNull()
  expect(await feedOf(api, feed.id)).toMatchObject({ failures: 0, lastError: null, drafts: 2 })
  expect(await titles(api)).toEqual(["f 2 https://example.com/f/2", "f 3!"])
  await test.info().attach("backoff.json", { body: JSON.stringify({ waitsInMinutes: waits }, null, 2), contentType: "application/json" })
  await clear(api)
  await api.dispose()
})

test("a feed that fails ten checks in a row is paused, says so, is left alone, and resuming it starts clean; a rename keeps the next check", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const name = unique("dead")
  await setFeed(request, name, { body: rss("Dead", entries("d", 2, 2)) })
  const feed = await follow(api, { url: feedUrl(name) })
  await setFeed(request, name, { status: 503, body: "down" })

  // A rename is not a check: the next check stays where the last one put it.
  const before = await feedOf(api, feed.id)
  const renamed = await json(await api.patch(`/v1/feeds/${feed.id}`, { data: { name: "Dead renamed", expectedRevision: before.revision } }), Feed)
  expect(renamed.nextCheckAt).toBe(before.nextCheckAt)

  // Nine failures are on record; the tenth ends it.
  execFileSync("bun", ["--no-env-file", "local-state.ts", "sql", `UPDATE feed SET failures = ${FEED_PAUSE_AFTER - 1} WHERE id = '${feed.id}'`], { cwd: `${import.meta.dirname}/..`, env: { ...process.env, E2E_STATE_DIR: stateDir() } })
  await runDue(api, [feed.id])
  await expect.poll(async () => (await feedOf(api, feed.id)).status, { timeout: 30_000 }).toBe("paused")
  expect(await feedOf(api, feed.id)).toMatchObject({ failures: FEED_PAUSE_AFTER, lastError: "The feed answered 503." })

  const hits = (await feedHits(request, name)).length
  await runDue(api, [feed.id])
  await pause(2500)
  expect(await feedHits(request, name)).toHaveLength(hits)

  // Resumed once the address works: the count starts again and the next check is now.
  await setFeed(request, name, { body: rss("Dead", entries("d", 3, 3)) })
  const resumed = await json(await api.patch(`/v1/feeds/${feed.id}`, { data: { status: "active" } }), Feed)
  expect(resumed).toMatchObject({ status: "active", failures: 0 })
  expect(await armedAlarm(api)).toBeLessThanOrEqual(Date.now() + 2 * MINUTE)
  await fireAlarm(api)
  await expect.poll(async () => (await feedOf(api, feed.id)).lastError, { timeout: 15_000 }).toBeNull()
  await clear(api)
  await api.dispose()
})

test("feeds are private to their workspace, followed once per URL, and limited to twenty even at the boundary", async ({ request, playwright, baseURL }) => {
  const [mine, theirs] = await Promise.all([tenant(playwright, baseURL!), tenant(playwright, baseURL!)])
  const shared = unique("shared")
  await setFeed(request, shared, { body: rss("Shared", entries("s", 2, 2)) })
  const [first, second] = await Promise.all([follow(mine, { url: feedUrl(shared) }), follow(mine, { url: feedUrl(shared) })])
  expect(second.id).toBe(first.id)
  expect(await feeds(mine)).toHaveLength(1)
  expect(await feedDrafts(mine)).toHaveLength(1)

  // The other workspace sees nothing, touches nothing, and follows the same URL as its own feed.
  expect(await feeds(theirs)).toEqual([])
  expect((await theirs.patch(`/v1/feeds/${first.id}`, { data: { name: "Stolen" } })).status()).toBe(404)
  expect((await theirs.post(`/v1/feeds/${first.id}/check`)).status()).toBe(404)
  expect((await theirs.delete(`/v1/feeds/${first.id}`)).status()).toBe(404)
  const channel = await connectFake(mine, unique("private-acct"))
  const group = await json(await mine.post("/v1/groups", { data: { name: "Mine", channelIds: [channel.id] } }), Group)
  expect((await theirs.post("/v1/feeds", { data: { url: feedUrl(shared), channelIds: [channel.id] } })).status()).toBe(422)
  expect((await theirs.post("/v1/feeds", { data: { url: feedUrl(shared), groupId: group.id } })).status()).toBe(422)
  expect((await feeds(theirs))).toEqual([])
  const own = await follow(theirs, { url: feedUrl(shared) })
  expect(own.id).not.toBe(first.id)
  expect(await feedDrafts(mine)).toHaveLength(1)
  expect(await feedDrafts(theirs)).toHaveLength(1)
  expect((await mine.patch(`/v1/feeds/${first.id}`, { data: { groupId: "01HZZZZZZZZZZZZZZZZZZZZZZZ" } })).status()).toBe(422)

  // Twenty feeds fill a workspace; at the boundary only the ones that fit are followed.
  const names = Array.from({ length: 22 }, () => unique("limit"))
  await Promise.all(names.map((n, i) => setFeed(request, n, { body: rss(`Limit ${i}`, entries(`l${i}`, 1, 1)) })))

  for (const n of names.slice(0, 16)) await follow(mine, { url: feedUrl(n) })
  expect(await feeds(mine)).toHaveLength(17)
  const crowd = await Promise.all(names.slice(16).map((n) => mine.post("/v1/feeds", { data: { url: feedUrl(n) } })))
  expect(crowd.filter((r) => r.ok())).toHaveLength(3)
  const refused = crowd.find((r) => r.status() === 422)!
  expect((await json(refused, Invalid)).message).toMatch(/up to 20 feeds/)
  expect(await feeds(mine)).toHaveLength(20)
  expect((await feeds(theirs))).toHaveLength(1)

  // One wake checks ten feeds at most, the oldest due first; the alarm re-arms itself a second later for the rest.
  // Only this workspace's twenty are due, so each is read exactly once, and the eleventh read comes a wake later.
  const mineNow = await feeds(mine)
  const urls = mineNow.map((f) => f.url.split("/").pop()!)
  const since = Date.now()
  await runDue(mine)

  await expect.poll(async () => (await Promise.all(urls.map((n) => feedHits(request, n)))).flat().filter((h) => h.at >= since).length, { timeout: 60_000 }).toBe(20)
  await pause(2500)
  const reads = (await Promise.all(urls.map((n) => feedHits(request, n)))).flat().filter((h) => h.at >= since).map((h) => h.at).sort((a, b) => a - b)
  expect(reads).toHaveLength(20)
  expect(reads[10]! - reads[9]!).toBeGreaterThanOrEqual(900)
  await clear(mine)
  await clear(theirs)
  await Promise.all([mine.dispose(), theirs.dispose()])
})

test("MCP and the CLI follow, list and remove feeds like the API, and the brief view is brief", async ({ request, playwright, baseURL }) => {
  const api = await tenant(playwright, baseURL!)
  const key = await json(await api.post("/v1/api-keys", { data: { name: unique("feeds tools") } }), CreatedKey)
  const name = unique("tools")
  await setFeed(request, name, { body: rss("Tools", entries("t", 2, 2)) })
  const client = new Client({ name: "e2e", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))
  const Result = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })

  const call = async (toolName: string, args: Record<string, string>) => {
    const result = Schema.decodeUnknownSync(Result)(await client.callTool({ name: toolName, arguments: args }))

    return { isError: Boolean(result.isError), value: JSON.parse(result.content[0]!.text) }
  }

  try {
    const { tools } = await client.listTools()
    expect(tools.filter((t) => /feed/.test(t.name)).map((t) => t.name).sort()).toEqual(["add_feed", "check_feed", "list_feeds", "preview_feed", "remove_feed", "update_feed"])
    const added = await call("add_feed", { url: feedUrl(name), name: "Tools feed", view: "brief" })
    expect(Schema.decodeUnknownSync(FeedBrief)(added.value)).toEqual({ id: added.value.id, name: "Tools feed", url: feedUrl(name), status: "active", failures: 0, lastError: null, drafts: 1 })
    const listed = await call("list_feeds", { view: "brief" })
    expect(listed.value).toEqual([added.value])
    expect((await call("list_feeds", {})).value[0]).toHaveProperty("template")
    expect(await call("add_feed", { url: "https://127.0.0.1/feed" })).toMatchObject({ isError: true })

    const env = { JPOST_URL: baseURL!, JPOST_API_KEY: key.key, JPOST_CONFIG: `${test.info().outputDir}/absent.json` }

    const cli = (...args: Array<string>) =>
      new Promise<unknown>((resolve, reject) => {
        const cliMain = fileURLToPath(new URL("../../apps/cli/src/main.ts", import.meta.url))
        execFile("bun", [cliMain, "feeds", ...args], { env: { ...process.env, ...env } }, (error, stdout, stderr) => (error ? reject(new Error(stderr || error.message)) : resolve(JSON.parse(stdout))))
      })

    expect(await cli("preview", feedUrl(name))).toMatchObject({ title: "Tools", items: [{ title: "t 2" }, { title: "t 1" }] })
    expect(await cli("list", "--brief")).toEqual([added.value])
    expect(await cli("update", added.value.id, "--pause")).toMatchObject({ id: added.value.id, status: "paused" })
    await expect(cli("check", added.value.id)).rejects.toThrow(/paused/)
    expect(await cli("remove", added.value.id)).toEqual({ id: added.value.id, removed: true })
    expect((await call("remove_feed", { id: added.value.id })).isError).toBe(true)
    expect(await feeds(api)).toEqual([])
    expect(await feedDrafts(api)).toHaveLength(1)
  } finally {
    await client.close()
    await clear(api)
  await api.dispose()
  }
})
