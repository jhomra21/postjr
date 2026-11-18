/**
 * Client review links: a link anyone can open, comments, approval, and the approval gate on publishing.
 * Docs: docs/design/round-3/review-links.md. Screenshots: docs/design/round-2/built/review/.
 *
 * Failure modes, listed before the checks were written:
 *  F1  A guessed, altered, overlong or malformed token opens something, or answers differently from a revoked or expired one (existence leaks).
 *  F2  The token is stored readable (database dump opens every link), is short or repeats, or comes back from a later read.
 *  F3  Expiry is ignored, the default is not 14 days, 0 or more than 90 days is accepted, or an expired link still takes comments.
 *  F4  A revoked link still shows the page or takes comments or a decision; revoking deletes the comments; another workspace can revoke it.
 *  F5  The public page exposes anything else of the workspace: other posts, other accounts, ids, emails, the token's hash.
 *  F6  Size limits are missing: a name over 80, a comment over 2,000, a blank name or comment, a bad id, comment, decision or link counts past their caps.
 *  F7  Rate limits are missing, count the wrong key (one caller blocks everyone, or one link's flood blocks another link), or are bypassed by changing the token.
 *  F8  A retried comment posts twice, a concurrent retry races past, a reused id overwrites someone else's comment, a repeated decision records twice.
 *  F9  A decision counts for a revision the reviewer did not see, an edit leaves an approval standing, or a flip does not take.
 *  F10 The gate fails: a held copy publishes (due, or by tick), approval does not release it, changes requested releases it, turning the gate off does not,
 *      an edit after approval is not held again, a post without the gate is held, the held copy is not shown as waiting, or a released copy goes out twice.
 *  F11 Resolve and reopen do not stick or are not visible, the open count is wrong, brief view lists resolved comments.
 *  F12 Another workspace reads, changes or resolves a review through any workspace endpoint.
 *  F13 The workspace is not told live of a new comment or decision, or the panel needs a reload to show it.
 *  F14 MCP or CLI behave differently from REST for the same review.
 *  F15 Deleting a post or the account leaves links or comments behind, or the link still opens afterwards.
 *  F16 The page needs a session, breaks on a phone, shows a refused link without saying why, or lets a stale decision through silently.
 *  F17 The review state is not on Agenda and Calendar rows, or the held copy reads "Scheduled".
 */
import { makeClient } from "@postjr/client"
import { Client as McpClient, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Effect, Predicate, Schema } from "effect"
import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
import { Me, Media, Post, PublicReview, Review, ReviewComment, ReviewCommentInput, ReviewDecisionInput, ReviewLinkCreated, ReviewStatus } from "../../packages/domain/src/api.ts"
import { LANDSCAPE_PNG } from "../fixtures.ts"
import {
  attachReceipts, clientId, localDb, connectFake, CreatedKey, designShot, expect, fakePosts, freshUser, json, jsonLine, later, MINUTE, OWNER, pause, passwordAccount, publication, schedule, SIGNED_OUT, untilIdle,
  test, tick, unique, untilState,
} from "../support.ts"
import type { APIRequestContext, Browser, Page, Playwright } from "../support.ts"

const CLI = fileURLToPath(new URL("../../apps/cli/src/main.ts", import.meta.url))

const runCli = (args: ReadonlyArray<string>, env: Record<string, string>) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = execFile("bun", [CLI, ...args], { env: { ...process.env, ...env } }, (error, stdout, stderr) =>
      resolve({ code: error ? (Predicate.isNumber(error.code) ? error.code : 1) : 0, stdout, stderr }),
    )

    child.stdin?.end("")
  })

/** Each public request comes from its own address, so the per-caller budget never decides a test about something else. */
const ip = () => `198.51.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`
const from = (address = ip()) => ({ headers: { "cf-connecting-ip": address } })

/** A client with no cookies and no key: whoever holds a link. */
const guestOf = (playwright: Playwright, baseURL: string) => playwright.request.newContext({ baseURL, storageState: SIGNED_OUT })

const tokenOf = (url: string) => new URL(url).pathname.split("/").pop()!

const Problem = Schema.Struct({ message: Schema.String })

/** A post addressed to one account, optionally with the approval gate on. */
const draft = async (request: APIRequestContext, handle: string, body = `Review me ${handle}`, needsApproval = false) => {
  const channel = await connectFake(request, handle)
  const created = await request.post("/v1/posts", { data: { body, channelIds: [channel.id], needsApproval } })
  expect(created.ok(), await created.text()).toBe(true)

  return { post: await json(created, Post), channel }
}

const share = async (request: APIRequestContext, postId: string, input: { expiresInDays?: number; needsApproval?: boolean } = {}) => {
  const response = await request.post(`/v1/posts/${postId}/review-links`, { data: input })
  expect(response.status(), await response.text()).toBe(200)
  const link = await json(response, ReviewLinkCreated)

  return { ...link, token: tokenOf(link.url) }
}

const page = (guest: APIRequestContext, token: string, address?: string) => guest.get(`/v1/review/${token}`, from(address))
const comment = (guest: APIRequestContext, token: string, data: Partial<typeof ReviewCommentInput.Encoded>, address?: string) => guest.post(`/v1/review/${token}/comments`, { data, ...from(address) })
const decide = (guest: APIRequestContext, token: string, data: Partial<typeof ReviewDecisionInput.Encoded>, address?: string) => guest.post(`/v1/review/${token}/decision`, { data, ...from(address) })

const reviewOf = (request: APIRequestContext, postId: string) => request.get(`/v1/posts/${postId}/review`).then((r) => json(r, Review))
const postOf = (request: APIRequestContext, postId: string) => request.get(`/v1/posts/${postId}`).then((r) => json(r, Post))
const viewOf = (guest: APIRequestContext, token: string) => page(guest, token).then((r) => json(r, PublicReview))

test("F1 a guessed, altered, overlong or malformed token answers the same 404 as a revoked one", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post } = await draft(request, unique("guess"))
  const { token, id } = await share(request, post.id)
  expect((await page(guest, token)).status()).toBe(200)

  const altered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`
  const guesses = [`jpr_${"x".repeat(43)}`, altered, token.toUpperCase(), token.slice(4), "a".repeat(101), "%2e%2e%2fposts", "null", "undefined", `${token} `]

  const bodies = await Promise.all(guesses.map(async (guess) => {
    const read = await page(guest, encodeURIComponent(guess))
    const wrote = await comment(guest, encodeURIComponent(guess), { author: "Guess", body: "Hello" })
    const decided = await decide(guest, encodeURIComponent(guess), { decision: "approved", author: "Guess", revision: 1 })
    expect([read.status(), wrote.status(), decided.status()], guess).toEqual([404, 404, 404])

    const text = await read.text()

    return text === "" ? [] : [jsonLine(Problem)(text)]
  }))

  await request.delete(`/v1/review-links/${id}`)
  const revoked = await json(await page(guest, token), Problem)
  const messages = new Set([...bodies.flat(), revoked].map((b) => b.message))
  // One message for every refusal, so a refusal does not tell a guesser which part was wrong or whether the link ever existed.
  expect(messages.size).toBe(1)
  expect(bodies.flat().length).toBeGreaterThanOrEqual(guesses.length - 1)
  await guest.dispose()
})

test("F2 the token is stored only as its hash and is never returned again", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post } = await draft(request, unique("hash"))
  const first = await share(request, post.id)
  const second = await share(request, post.id)

  for (const { token, url } of [first, second]) {
    expect(token).toMatch(/^jpr_[A-Za-z0-9_-]{43}$/)
    expect(url).toBe(`${baseURL}/review/${token}`)
    expect(localDb().reviewAudit(token)).toEqual({ hashed: true, plaintext: false })
  }

  expect(first.token).not.toBe(second.token)
  const text = await (await request.get(`/v1/posts/${post.id}/review`)).text()
  expect(text).not.toContain(first.token)
  expect(text).not.toContain("url")
  const decodedLinks = (await reviewOf(request, post.id)).links
  expect(decodedLinks.map((l) => l.id).sort()).toEqual([first.id, second.id].sort())
  expect((await page(guest, first.token)).status()).toBe(200)
  await guest.dispose()
})

test("F3 a link expires in 14 days unless told otherwise, refuses 0 and 91 days, and an expired link answers 404 on every route", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post } = await draft(request, unique("expiry"))
  const standard = await share(request, post.id)
  expect(standard.expiresAt - standard.createdAt).toBe(14 * 24 * 60 * MINUTE)
  const short = await share(request, post.id, { expiresInDays: 1 })
  expect(short.expiresAt - short.createdAt).toBe(24 * 60 * MINUTE)

  for (const expiresInDays of [0, 91, -1, 1.5]) expect((await request.post(`/v1/posts/${post.id}/review-links`, { data: { expiresInDays } })).status(), String(expiresInDays)).toBe(400)
  expect((await comment(guest, short.token, { author: "Early", body: "Still fine" })).status()).toBe(200)

  expect(localDb().reviewExpire(short.token)).toBe(1)
  expect((await page(guest, short.token)).status()).toBe(404)
  expect((await comment(guest, short.token, { author: "Late", body: "Too late" })).status()).toBe(404)
  expect((await decide(guest, short.token, { decision: "approved", author: "Late", revision: 1 })).status()).toBe(404)
  // The other link of the same post is not touched.
  expect((await page(guest, standard.token)).status()).toBe(200)
  expect((await reviewOf(request, post.id)).comments.map((c) => c.body)).toEqual(["Still fine"])
  await guest.dispose()
})

test("F4 revoking stops the page, comments and decisions, keeps the comments, and only the owning workspace can revoke", async ({ browser, request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post } = await draft(request, unique("revoke"))
  const { token, id } = await share(request, post.id)
  expect((await comment(guest, token, { author: "Ana", body: "Before revoking" })).status()).toBe(200)

  const other = await freshUser(browser, baseURL!)
  expect((await other.request.delete(`/v1/review-links/${id}`)).status()).toBe(404)
  expect((await page(guest, token)).status()).toBe(200)

  expect((await request.delete(`/v1/review-links/${id}`)).status()).toBe(200)
  expect((await request.delete(`/v1/review-links/${id}`)).status()).toBe(404)
  expect((await page(guest, token)).status()).toBe(404)
  expect((await comment(guest, token, { author: "Ana", body: "After" })).status()).toBe(404)
  expect((await decide(guest, token, { decision: "approved", author: "Ana", revision: 1 })).status()).toBe(404)
  const review = await reviewOf(request, post.id)
  expect(review.comments.map((c) => c.body)).toEqual(["Before revoking"])
  expect(review.links.map((l) => l.revokedAt !== null)).toEqual([true])
  await other.context.close()
  await guest.dispose()
})

test("F5 the public page carries the post and nothing else of the workspace", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const handle = unique("expose")
  const { post, channel } = await draft(request, handle, `Public text ${handle}`)
  const bystander = await draft(request, unique("bystander"), `Not for reviewers ${unique("secret")}`)
  const upload = await request.post("/v1/media", { data: LANDSCAPE_PNG, headers: { "content-type": "image/png" } })
  const media = await json(upload, Media)
  const withMedia = await request.patch(`/v1/posts/${post.id}`, { data: { body: `Public text ${handle}`, channelIds: [channel.id], media: [{ assetId: media.id, alt: "A gradient" }], expectedRevision: post.revision } })
  expect(withMedia.ok(), await withMedia.text()).toBe(true)
  const { token } = await share(request, post.id)
  const me = await json(await request.get("/v1/me"), Me)

  const raw = await (await page(guest, token)).text()
  const view = await json(await page(guest, token), PublicReview)
  expect(Object.keys(JSON.parse(raw)).sort()).toEqual(["body", "comments", "decisions", "expiresAt", "media", "plannedAt", "revision", "sender", "state", "targets"])
  // The sender is the owner's display name, as the reviewer sees it; the email stays out (checked below against the raw body).
  expect(view.sender).toBe(me.name)
  expect(view.plannedAt).toBeNull()
  expect(view.targets).toHaveLength(1)
  expect(view.targets[0]).toMatchObject({ network: "fake", handle, text: `Public text ${handle}`, custom: false })
  expect(Object.keys(view.targets[0]!).sort()).toEqual(["avatarUrl", "custom", "displayName", "handle", "instanceDomain", "limits", "network", "text"])
  expect(view.media).toHaveLength(1)
  expect(view.media[0]).toMatchObject({ kind: "image", alt: "A gradient" })

  for (const secret of [post.id, channel.id, media.id, me.userId, me.email, me.workspaceId, bystander.post.id, bystander.post.body, bystander.channel.handle, bystander.channel.id]) expect(raw).not.toContain(secret)

  // The media link is sealed: it serves the picture to anyone, and says nothing about the workspace.
  const picture = await guest.get(view.media[0]!.url)
  expect(picture.status()).toBe(200)
  expect(picture.headers()["content-type"]).toBe("image/png")

  // No workspace route is reachable with the token, and the token is no credential.
  for (const path of [`/v1/posts/${post.id}`, "/v1/posts", "/v1/channels", `/v1/posts/${post.id}/review`]) expect((await guest.get(path, { headers: { authorization: `Bearer ${token}` } })).status(), path).toBe(401)
  await guest.dispose()
})

test("F6 names, comments, ids and counts are bounded", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post } = await draft(request, unique("limits"))
  const { token } = await share(request, post.id)

  expect((await comment(guest, token, { author: "N".repeat(81), body: "Hi" })).status()).toBe(400)
  expect((await comment(guest, token, { author: "N".repeat(80), body: "B".repeat(2001) })).status()).toBe(400)
  expect((await comment(guest, token, { author: "   ", body: "Hi" })).status()).toBe(422)
  expect((await comment(guest, token, { author: "Ana", body: " \n " })).status()).toBe(422)
  expect((await comment(guest, token, { author: "Ana", body: "Hi", id: "not-a-ulid" })).status()).toBe(422)
  expect((await comment(guest, token, { author: "Ana" })).status()).toBe(400)
  expect((await comment(guest, token, { author: "N".repeat(80), body: "B".repeat(2000) })).status()).toBe(200)
  expect((await guest.post(`/v1/review/${token}/decision`, { data: { decision: "approved", author: "Ana", revision: "1" } })).status()).toBe(400)
  expect((await guest.post(`/v1/review/${token}/decision`, { data: { decision: "maybe", author: "Ana", revision: 1 } })).status()).toBe(400)


  // A name is shown as text, never as markup.
  const markup = `<img src=x onerror=alert(1)>`
  expect((await comment(guest, token, { author: markup, body: markup })).status()).toBe(200)
  expect((await reviewOf(request, post.id)).comments.map((c) => c.author)).toContain(markup)

  // 200 comments a post: filled to 198 directly (the per-link rate limit would take ten minutes), then two more through the API.
  const before = (await reviewOf(request, post.id)).comments.length
  localDb().reviewFill(post.id, "comment", 198 - before)
  expect((await comment(guest, token, { author: "Ana", body: "The 199th" })).status()).toBe(200)
  expect((await comment(guest, token, { author: "Ana", body: "The 200th" })).status()).toBe(200)
  const over = await comment(guest, token, { author: "Ana", body: "The 201st" })
  expect(over.status()).toBe(422)
  expect((await json(over, Problem)).message).toContain("limit of 200 comments")
  expect((await reviewOf(request, post.id)).comments).toHaveLength(200)

  // 100 decisions a post.
  localDb().reviewFill(post.id, "changes_requested", 100)
  const { revision } = await viewOf(guest, token)
  const capped = await decide(guest, token, { decision: "approved", author: "Ana", revision })
  expect(capped.status()).toBe(422)
  expect((await postOf(request, post.id)).review.state).toBe("waiting")
  // The cap is per version and says what to do: an edit starts the count again.
  expect((await json(capped, Problem)).message).toContain("Ask the sender to change the post")

  // 20 live links a post; a revoked one frees its place.
  const crowded = await draft(request, unique("links"))
  const links = []

  for (let i = 0; i < 20; i++) links.push(await share(request, crowded.post.id))

  const refused = await request.post(`/v1/posts/${crowded.post.id}/review-links`, { data: {} })
  expect(refused.status()).toBe(422)
  expect((await json(refused, Problem)).message).toContain("at most 20 live")
  expect((await request.delete(`/v1/review-links/${links[0]!.id}`)).status()).toBe(200)
  await share(request, crowded.post.id)
  expect((await request.post(`/v1/posts/${crowded.post.id}/review-links`, { data: {} })).status()).toBe(422)
  await guest.dispose()
})

test("F6 a post at its decision limit takes decisions again once the owner changes it", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const handle = unique("cap-edit")
  const { post, channel } = await draft(request, handle)
  const { token } = await share(request, post.id)
  localDb().reviewFill(post.id, "changes_requested", 100)
  const { revision } = await viewOf(guest, token)
  expect((await decide(guest, token, { decision: "approved", author: "Ana", revision })).status()).toBe(422)

  const edited = await request.patch(`/v1/posts/${post.id}`, { data: { body: `Changed ${handle}`, channelIds: [channel.id], expectedRevision: post.revision } })
  expect(edited.ok(), await edited.text()).toBe(true)
  const next = await viewOf(guest, token)
  expect(next.revision).toBeGreaterThan(revision)
  expect((await decide(guest, token, { decision: "approved", author: "Ana", revision: next.revision })).status()).toBe(200)
  await guest.dispose()
})

test("F7 public requests are limited per caller and per link, by a budget that a new token does not reset", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const a = await draft(request, unique("rate-a"))
  const b = await draft(request, unique("rate-b"))
  const one = await share(request, a.post.id)
  const two = await share(request, b.post.id)

  // The counters are fixed one-minute windows: start early in one, so the 80 requests below cannot straddle its end.
  const elapsed = Date.now() % 60_000

  if (elapsed > 35_000) await pause(60_000 - elapsed + 250)

  // One caller: 60 reads in a minute, then 429, whichever token it sends. Another caller is not affected.
  const noisy = ip()
  const statuses: Array<number> = []

  for (let i = 0; i < 60; i++) statuses.push((await page(guest, one.token, noisy)).status())
  expect(new Set(statuses)).toEqual(new Set([200]))
  const blocked = await page(guest, one.token, noisy)
  expect(blocked.status()).toBe(429)
  expect((await json(blocked, Problem)).message).toMatch(/Try again in \d+ seconds/)
  expect(Number(blocked.headers()["retry-after"]), "a 429 names its wait in Retry-After").toBeGreaterThan(0)
  expect((await page(guest, `jpr_${"z".repeat(43)}`, noisy)).status()).toBe(429)
  expect((await comment(guest, two.token, { author: "Ana", body: "Blocked too" }, noisy)).status()).toBe(429)
  expect((await page(guest, one.token, ip())).status()).toBe(200)

  // One link: 20 comments a minute from any number of callers, then 429. The other link keeps working.
  const writes: Array<number> = []

  for (let i = 0; i < 20; i++) writes.push((await comment(guest, one.token, { author: `Caller ${i}`, body: `Comment ${i}` })).status())
  expect(new Set(writes)).toEqual(new Set([200]))
  expect((await comment(guest, one.token, { author: "Caller 21", body: "One too many" })).status()).toBe(429)
  expect((await decide(guest, one.token, { decision: "approved", author: "Caller 21", revision: 1 })).status()).toBe(429)
  expect((await comment(guest, two.token, { author: "Caller", body: "Fine here" })).status()).toBe(200)
  expect((await reviewOf(request, a.post.id)).comments).toHaveLength(20)
  await guest.dispose()
})

test("F8 a retried comment or decision lands once, a reused id is refused, a concurrent retry cannot double it", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post } = await draft(request, unique("again"))
  const { token } = await share(request, post.id)
  const id = clientId()

  const sends = await Promise.all(Array.from({ length: 5 }, () => comment(guest, token, { id, author: "Ana", body: "Sent five times" })))
  expect(sends.map((r) => r.status())).toEqual([200, 200, 200, 200, 200])
  expect(await Promise.all(sends.map((r) => r.json()))).toEqual(Array.from({ length: 5 }, () => ({ id })))
  expect((await reviewOf(request, post.id)).comments.map((c) => c.body)).toEqual(["Sent five times"])

  const reused = await comment(guest, token, { id, author: "Ana", body: "Another text, same id" })
  expect(reused.status()).toBe(409)
  expect((await reviewOf(request, post.id)).comments.map((c) => c.body)).toEqual(["Sent five times"])
  // Another post's link cannot overwrite or probe it either.
  const elsewhere = await draft(request, unique("elsewhere"))
  const foreign = await share(request, elsewhere.post.id)
  expect((await comment(guest, foreign.token, { id, author: "Ana", body: "Sent five times" })).status()).toBe(409)

  const { revision } = await viewOf(guest, token)
  const approvals = await Promise.all(Array.from({ length: 4 }, () => decide(guest, token, { decision: "approved", author: "Ana", revision })))
  expect(approvals.map((r) => r.status())).toEqual([200, 200, 200, 200])
  expect((await reviewOf(request, post.id)).decisions).toHaveLength(1)
  await guest.dispose()
})

test("F9 a decision binds to the revision it was made on: approve, flip, stale 409, and an edit puts an approval back to waiting", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post, channel } = await draft(request, unique("decide"))
  const { token } = await share(request, post.id)
  expect((await postOf(request, post.id)).review).toEqual({ state: "waiting", needsApproval: false, openComments: 0 })
  const seen = await viewOf(guest, token)
  expect(seen.state).toBe("waiting")

  const approved = await json(await decide(guest, token, { decision: "approved", author: "Ana", revision: seen.revision }), PublicReview)
  expect(approved.state).toBe("approved")
  expect(approved.decisions.map((d) => [d.decision, d.author])).toEqual([["approved", "Ana"]])
  const flipped = await json(await decide(guest, token, { decision: "changes_requested", author: "Ben", revision: seen.revision }), PublicReview)
  expect(flipped.state).toBe("changes_requested")
  expect((await decide(guest, token, { decision: "approved", author: "Ana", revision: seen.revision })).status()).toBe(200)
  expect((await postOf(request, post.id)).review.state).toBe("approved")

  const edited = await request.patch(`/v1/posts/${post.id}`, { data: { body: "Edited after approval", channelIds: [channel.id], expectedRevision: post.revision } })
  expect(edited.ok(), await edited.text()).toBe(true)
  expect((await postOf(request, post.id)).review.state).toBe("waiting")

  // The reviewer still looking at the old version cannot approve what they did not see.
  const stale = await decide(guest, token, { decision: "approved", author: "Ana", revision: seen.revision })
  expect(stale.status()).toBe(409)
  expect((await postOf(request, post.id)).review.state).toBe("waiting")
  const latest = await viewOf(guest, token)
  expect(latest.revision).toBe(seen.revision + 1)
  expect(latest.targets[0]!.text).toBe("Edited after approval")
  expect((await decide(guest, token, { decision: "approved", author: "Ana", revision: latest.revision })).status()).toBe(200)
  expect((await postOf(request, post.id)).review.state).toBe("approved")
  await guest.dispose()
})

test("F10 a post that needs approval is held until a reviewer approves it, then goes out once", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const handle = unique("gate")
  const { post, channel } = await draft(request, handle, `Held ${handle}`, true)
  expect(post.review).toEqual({ state: "none", needsApproval: true, openComments: 0 })

  // Scheduled to publish now, with no link shared yet: it waits, and says so.
  const scheduled = await schedule(request, post.id, [channel.id])
  const copy = scheduled.publications[0]!
  expect(copy).toMatchObject({ state: "scheduled", held: true, review: "none" })
  const { token } = await share(request, post.id)
  await tick(request, Date.now() + MINUTE)
  await untilIdle(request)
  expect(await publication(request, copy.id)).toMatchObject({ state: "scheduled", held: true, review: "waiting" })
  expect(await fakePosts(request, handle)).toHaveLength(0)

  // Asking for changes does not release it.
  const { revision } = await viewOf(guest, token)
  expect((await decide(guest, token, { decision: "changes_requested", author: "Ana", revision })).status()).toBe(200)
  await tick(request, Date.now() + 2 * MINUTE)
  await untilIdle(request)
  expect(await publication(request, copy.id)).toMatchObject({ state: "scheduled", held: true, review: "changes_requested" })
  expect(await fakePosts(request, handle)).toHaveLength(0)

  // Approval releases it, and the scheduler publishes it exactly once.
  expect((await decide(guest, token, { decision: "approved", author: "Ana", revision })).status()).toBe(200)
  const published = await untilState(request, copy.id, ["published"])
  expect(published).toMatchObject({ held: false, review: "approved" })
  await tick(request, Date.now() + 3 * MINUTE)
  await untilIdle(request)
  const receipts = (await attachReceipts(handle)).filter((r) => r.path.includes("post"))
  expect(await fakePosts(request, handle)).toHaveLength(1)
  expect(receipts.length).toBeGreaterThan(0)
  await guest.dispose()
})

test("F10 a copy scheduled for later is held at its time, released by approval, and an edit after approval holds it again", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const handle = unique("gate-later")
  const { post, channel } = await draft(request, handle, `Later ${handle}`, true)
  const dueAt = later(45)
  const copy = (await schedule(request, post.id, [channel.id], dueAt)).publications[0]!
  const { token } = await share(request, post.id)
  expect(await publication(request, copy.id)).toMatchObject({ state: "scheduled", held: true })

  // Its time comes and nothing is waiting on a reviewer's answer: it is not published.
  await tick(request, dueAt + 1000)
  await untilIdle(request)
  expect(await publication(request, copy.id)).toMatchObject({ state: "scheduled", held: true })
  expect(await fakePosts(request, handle)).toHaveLength(0)

  // Approved before its time: no longer held, still scheduled.
  const { revision } = await viewOf(guest, token)
  expect((await decide(guest, token, { decision: "approved", author: "Ana", revision })).status()).toBe(200)
  expect(await publication(request, copy.id)).toMatchObject({ held: false })

  // An edit asks again: held, and its time passing publishes nothing.
  const current = await postOf(request, post.id)
  const edited = await request.patch(`/v1/posts/${post.id}`, { data: { body: `Later, changed ${handle}`, channelIds: [channel.id], expectedRevision: current.revision } })
  expect(edited.ok(), await edited.text()).toBe(true)
  const held = (await postOf(request, post.id)).publications.find((p) => p.state === "scheduled")!
  expect(held).toMatchObject({ held: true, review: "waiting" })
  await tick(request, dueAt + 2000)
  await untilIdle(request)
  expect(await fakePosts(request, handle)).toHaveLength(0)

  // Approving the new version releases the overdue copy.
  const next = await viewOf(guest, token)
  expect(next.revision).toBe(revision + 1)
  expect((await decide(guest, token, { decision: "approved", author: "Ana", revision: next.revision })).status()).toBe(200)
  // Its time is still ahead on the real clock; the scheduler runs as if it had come.
  expect(await publication(request, held.id)).toMatchObject({ state: "scheduled", held: false })
  await tick(request, dueAt + 3000)
  await untilState(request, held.id, ["published"])
  expect((await fakePosts(request, handle)).map((p) => p.text)).toEqual([`Later, changed ${handle}`])
  await attachReceipts(handle)
  await guest.dispose()
})

test("F10 turning the gate off releases a held copy; a post without the gate publishes though a review is open", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const held = unique("gate-off")
  const free = unique("gate-free")
  const a = await draft(request, held, `Gate off ${held}`, true)
  const b = await draft(request, free, `No gate ${free}`)
  const link = await share(request, b.post.id)
  expect((await decide(guest, link.token, { decision: "changes_requested", author: "Ana", revision: b.post.revision })).status()).toBe(200)

  // Changes were requested but nothing requires approval: it goes out.
  const goes = (await schedule(request, b.post.id, [b.channel.id])).publications[0]!
  await untilState(request, goes.id, ["published"])
  expect(await fakePosts(request, free)).toHaveLength(1)

  const copy = (await schedule(request, a.post.id, [a.channel.id])).publications[0]!
  expect(copy.held).toBe(true)
  await untilIdle(request)
  expect(await fakePosts(request, held)).toHaveLength(0)
  const off = await request.patch(`/v1/posts/${a.post.id}/review`, { data: { needsApproval: false } })
  expect(await json(off, ReviewStatus)).toMatchObject({ needsApproval: false })
  await untilState(request, copy.id, ["published"])
  expect(await fakePosts(request, held)).toHaveLength(1)

  // Turning it on again holds what is scheduled next.
  const on = await json(await request.patch(`/v1/posts/${a.post.id}/review`, { data: { needsApproval: true } }), ReviewStatus)
  expect(on.needsApproval).toBe(true)
  expect((await request.patch(`/v1/posts/${a.post.id}/review`, { data: {} })).status()).toBe(400)
  await guest.dispose()
})

test("F11 comments resolve and reopen, the open count follows, and the brief view lists only what is open", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post } = await draft(request, unique("resolve"))
  const { token } = await share(request, post.id)
  const first = await json(await comment(guest, token, { author: "Ana", body: "Shorten this" }), Schema.Struct({ id: Schema.String }))
  const second = await json(await comment(guest, token, { author: "Ben", body: "Add a picture" }), Schema.Struct({ id: Schema.String }))
  expect((await postOf(request, post.id)).review.openComments).toBe(2)

  const resolved = await json(await request.post(`/v1/review-comments/${first.id}/resolve`, { data: {} }), ReviewComment)
  expect(resolved.resolvedAt).not.toBeNull()
  expect((await postOf(request, post.id)).review.openComments).toBe(1)
  expect((await viewOf(guest, token)).comments.map((c) => [c.body, c.resolved])).toEqual([["Shorten this", true], ["Add a picture", false]])
  const brief = await json(await request.get(`/v1/posts/${post.id}/review?view=brief`), Schema.Struct({ comments: Schema.Array(Schema.Struct({ id: Schema.String, body: Schema.String })), openComments: Schema.Finite }))
  expect(brief.comments.map((c) => c.id)).toEqual([second.id])
  expect(brief).not.toHaveProperty("links")

  const reopened = await json(await request.post(`/v1/review-comments/${first.id}/resolve`, { data: { resolved: false } }), ReviewComment)
  expect(reopened.resolvedAt).toBeNull()
  expect((await postOf(request, post.id)).review.openComments).toBe(2)
  // A decision row is not a comment: it cannot be resolved, and a made-up id is a 404.
  const { revision } = await viewOf(guest, token)
  await decide(guest, token, { decision: "approved", author: "Ana", revision })
  const decisionId = (await reviewOf(request, post.id)).decisions[0]!.id
  expect((await request.post(`/v1/review-comments/${decisionId}/resolve`, { data: {} })).status()).toBe(404)
  expect((await request.post(`/v1/review-comments/${clientId()}/resolve`, { data: {} })).status()).toBe(404)
  await guest.dispose()
})

test("F12 another workspace can read, change or resolve nothing of a review", async ({ browser, request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post } = await draft(request, unique("iso"))
  const { token } = await share(request, post.id)
  const written = await json(await comment(guest, token, { author: "Ana", body: "Private to the workspace" }), Schema.Struct({ id: Schema.String }))
  const other = await freshUser(browser, baseURL!)

  const attempts = [
    await other.request.get(`/v1/posts/${post.id}/review`),
    await other.request.get(`/v1/posts/${post.id}/review?view=brief`),
    await other.request.post(`/v1/posts/${post.id}/review-links`, { data: {} }),
    await other.request.patch(`/v1/posts/${post.id}/review`, { data: { needsApproval: true } }),
    await other.request.post(`/v1/review-comments/${written.id}/resolve`, { data: {} }),
  ]

  expect(attempts.map((r) => r.status())).toEqual([404, 404, 404, 404, 404])
  expect((await reviewOf(request, post.id)).comments.every((c) => c.resolvedAt === null)).toBe(true)
  expect((await postOf(request, post.id)).review.needsApproval).toBe(false)
  await other.context.close()
  await guest.dispose()
})

test("F14 REST, MCP and the CLI return the same review", async ({ request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const { post } = await draft(request, unique("parity"), `Parity ${unique("p")}`)
  const key = await json(await request.post("/v1/api-keys", { data: { name: "review parity" } }), CreatedKey)
  const rest = await Effect.runPromise(makeClient({ baseUrl: baseURL!, apiKey: key.key }))
  const mcp = new McpClient({ name: "review-parity", version: "1" })
  await mcp.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL!), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  const call = async (name: string, args: Schema.JsonObject) =>
    JSON.parse(Schema.decodeUnknownSync(Schema.Struct({ content: Schema.Array(Schema.Struct({ text: Schema.String })) }))(await mcp.callTool({ name, arguments: args })).content[0]!.text)

  const env = { JPOST_URL: baseURL!, JPOST_API_KEY: key.key, JPOST_CONFIG: `${test.info().outputDir}/absent-review.json` }

  const cli = async (...args: Array<string>) => {
    const { code, stdout, stderr } = await runCli(args, env)
    expect(code, stderr).toBe(0)

    return JSON.parse(stdout)
  }

  try {
    const viaMcp = await call("create_review_link", { postId: post.id, expiresInDays: 3, needsApproval: true })
    expect(viaMcp.url).toMatch(/\/review\/jpr_/)
    expect(viaMcp.review).toEqual({ state: "waiting", needsApproval: true, openComments: 0 })
    const viaCli = await cli("review", "link", post.id, "--days", "3")
    expect(viaCli.url).toMatch(/\/review\/jpr_/)
    expect(viaCli.expiresAt - viaCli.createdAt).toBe(3 * 24 * 60 * MINUTE)
    const viaRest = await Effect.runPromise(rest.reviews.createLink({ params: { id: post.id }, payload: { expiresInDays: 3 } }))
    expect(viaRest.expiresAt - viaRest.createdAt).toBe(viaCli.expiresAt - viaCli.createdAt)

    const token = tokenOf(viaMcp.url)
    const written = await json(await comment(guest, token, { author: "Ana", body: "From the client" }), Schema.Struct({ id: Schema.String }))
    await comment(guest, token, { author: "Ben", body: "Another" })

    const restBrief = await Effect.runPromise(rest.reviews.get({ params: { id: post.id }, query: { view: "brief" } }))
    const mcpBrief = await call("list_review", { postId: post.id, view: "brief" })
    const cliBrief = await cli("review", "show", post.id, "--brief")
    expect(mcpBrief).toEqual(restBrief)
    expect(cliBrief).toEqual(restBrief)
    expect(restBrief).toMatchObject({ state: "waiting", needsApproval: true, openComments: 2 })
    expect(Object.keys(restBrief).sort()).toEqual(["comments", "needsApproval", "openComments", "revision", "state"])

    const viaMcpResolve = await call("resolve_comment", { id: written.id })
    expect(viaMcpResolve).toMatchObject({ id: written.id, resolvedAt: expect.any(Number) })
    const open = await Effect.runPromise(rest.reviews.get({ params: { id: post.id }, query: { view: "brief" } }))
    expect(open).toMatchObject({ openComments: 1 })
    const reopened = await cli("review", "resolve", written.id, "--reopen")
    expect(reopened.resolvedAt).toBeNull()
    expect((await cli("review", "require", post.id, "--on=false")).needsApproval).toBe(false)
    expect((await cli("review", "revoke", viaCli.id)).revoked).toBe(true)
    expect((await page(guest, tokenOf(viaCli.url))).status()).toBe(404)

    // A refusal is a failure on every surface, not an empty success.
    const refused = await runCli(["review", "show", "01ARZ3NDEKTSV4RRFFQ69G5FAV"], env)
    expect(refused.code).not.toBe(0)
    expect(JSON.parse(refused.stderr)).toMatchObject({ kind: "api", status: 404 })
  } finally {
    await mcp.close()
    await request.delete(`/v1/api-keys/${key.id}`)
    await guest.dispose()
  }
})

test("F15 deleting a post, and deleting an account, removes its links and comments and closes the link", async ({ browser, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const user = await freshUser(browser, baseURL!)
  const me = await json(await user.request.get("/v1/me"), Me)
  const { post } = await draft(user.request, unique("gone"))
  const { token } = await share(user.request, post.id)
  await comment(guest, token, { author: "Ana", body: "Soon gone" })
  const { revision } = await viewOf(guest, token)
  await decide(guest, token, { decision: "approved", author: "Ana", revision })
  expect(localDb().footprint(me.userId, me.workspaceId)).toMatchObject({ post: 1, reviewLink: 1, reviewEntry: 2 })

  const removed = await user.request.delete(`/v1/posts/${post.id}`)
  expect(removed.status(), await removed.text()).toBeLessThan(300)
  expect(localDb().footprint(me.userId, me.workspaceId)).toMatchObject({ post: 0, reviewLink: 0, reviewEntry: 0 })
  expect((await page(guest, token)).status()).toBe(404)

  const kept = await draft(user.request, unique("gone-account"))
  const second = await share(user.request, kept.post.id)
  await comment(guest, second.token, { author: "Ben", body: "Goes with the account" })
  expect(localDb().footprint(me.userId, me.workspaceId)).toMatchObject({ post: 1, reviewLink: 1, reviewEntry: 1 })
  const deleted = await user.request.post("/api/auth/delete-user", { data: { password: (await passwordAccount({ ...OWNER, email: me.email, password: OWNER.password }, baseURL!)).password }, headers: { origin: baseURL! } })
  expect(deleted.status(), await deleted.text()).toBe(200)
  expect(localDb().footprint(me.userId, me.workspaceId)).toMatchObject({ user: 0, workspace: 0, post: 0, reviewLink: 0, reviewEntry: 0 })
  expect((await page(guest, second.token)).status()).toBe(404)
  await user.context.close()
  await guest.dispose()
})

// ------------------------------------------------------------------------- what people see

const reviewer = async (browser: Browser, baseURL: string, viewport: { width: number; height: number }) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, viewport, extraHTTPHeaders: { "cf-connecting-ip": ip() }, hasTouch: viewport.width < 500, isMobile: viewport.width < 500 })

  return { context, page: await context.newPage() }
}

const openReview = async (owner: Page, postId: string) => {
  await owner.goto(`/posts/${postId}`)

  // The link lives in the post actions menu at every width.
  await owner.getByRole("button", { name: "Post actions" }).click()
  await owner.getByRole("menuitem", { name: "Ask a client to approve…" }).click()
  const panel = owner.getByRole("dialog", { name: "Client review" })
  await expect(panel).toBeVisible()

  return panel
}

test("F13 F16 F17 the owner shares from the composer, a reviewer with no account comments and approves, and the owner sees it live", async ({ page: owner, request, browser, baseURL }) => {
  const handle = unique("ui")
  const { post, channel } = await draft(request, handle, `Launch day is here. Come and see what we built with ${handle}.\n\nOpen from 9:00.`, true)
  const dueAt = later(50)
  await schedule(request, post.id, [channel.id], dueAt)

  const panel = await openReview(owner, post.id)
  await expect(panel.getByTestId("review-state")).toHaveAttribute("data-state", "none")
  await expect(panel.getByRole("switch", { name: "Needs approval before publishing" })).toBeChecked()
  await panel.getByRole("button", { name: "Create link" }).click()
  const url = await panel.getByLabel("Review link").inputValue()
  expect(url).toMatch(new RegExp(`^${baseURL}/review/jpr_[A-Za-z0-9_-]{43}$`))
  await expect(panel.getByTestId("review-state")).toHaveAttribute("data-state", "waiting")
  await expect(panel.getByText("Awaiting approval", { exact: true })).toBeVisible()
  await designShot(owner, "review", "composer-panel-1440.png")

  // The reviewer has no account: a clean browser, on a phone.
  const phone = await reviewer(browser, baseURL!, { width: 390, height: 844 })
  const requests: Array<string> = []
  phone.page.on("request", (r) => requests.push(new URL(r.url()).pathname))
  await phone.page.goto(url)
  await expect(phone.page.getByRole("heading", { name: "Review this post" })).toBeVisible()
  const card = phone.page.getByTestId("review-previews").getByRole("article")
  await expect(card.getByRole("textbox")).toHaveValue(new RegExp(`Come and see what we built with ${handle}`))
  // What the decision is about: how many versions, who sent it, and when it goes out. A reviewer sees no character counter.
  await expect(phone.page.getByTestId("review-context")).toHaveText(/^Sent by .+Requested for \w{3} \w{3} \d+, \d\d:\d\d \S+$/)
  await expect(card.getByTestId("preview-counter")).toHaveCount(0)
  await expect(phone.page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer")
  expect(requests.filter((p) => p.startsWith("/v1/") && !p.startsWith("/v1/review/") && !p.startsWith("/v1/public-media/"))).toEqual([])

  // Changes need saying: with nothing written the field is asked for and no decision is sent.
  await phone.page.getByLabel("Your name").fill("Ana Reyes")
  await phone.page.getByTestId("decision-form").getByRole("button", { name: "Request changes" }).click()
  await expect(phone.page.getByRole("textbox", { name: "Comment", exact: true })).toBeFocused()
  await expect(phone.page.getByText("Say what to change, then request changes.")).toBeVisible()
  await expect(phone.page.getByTestId("review-page-state")).not.toHaveAttribute("data-state", "changes_requested")
  // A name comes first; the page says so rather than sending nothing.
  await phone.page.getByLabel("Your name").fill("")
  await phone.page.getByRole("textbox", { name: "Comment", exact: true }).fill("Could the second line be shorter?")
  await phone.page.getByTestId("decision-form").getByRole("button", { name: "Request changes" }).click()
  await expect(phone.page.getByText("Add your name first.")).toBeVisible()
  await phone.page.getByLabel("Your name").fill("Ana Reyes")
  // With a comment, the comment is sent and then the decision.
  await phone.page.getByTestId("decision-form").getByRole("button", { name: "Request changes" }).click()
  await expect(phone.page.getByTestId("review-thread-comment")).toContainText("Could the second line be shorter?")
  await expect(phone.page.getByTestId("review-page-state")).toHaveAttribute("data-state", "changes_requested")
  await designShot(phone.page, "review", "public-page-390.png", true)

  // The open composer hears of it without a reload.
  await expect(panel.getByTestId("review-comment")).toContainText("Could the second line be shorter?")
  await expect(panel.getByTestId("review-comment").getByText("Ana Reyes")).toBeVisible()
  await designShot(owner, "review", "composer-comments-1440.png")
  await expect(panel.getByTestId("review-state")).toHaveAttribute("data-state", "changes_requested")
  // The comment and the decision arrive together; the toast is one per post, so it reads as the decision.
  await expect(owner.locator('[data-slot="toast"]').filter({ hasText: "Ana Reyes asked for changes" })).toBeVisible()
  // Approving takes a comment too, but does not need one.
  await phone.page.getByRole("textbox", { name: "Comment", exact: true }).fill("Please cut the second paragraph.")
  await phone.page.getByTestId("decision-form").getByRole("button", { name: "Approve" }).click()
  await expect(phone.page.getByTestId("review-thread-comment").filter({ hasText: "Please cut the second paragraph." })).toBeVisible()
  await expect(phone.page.getByTestId("review-page-state")).toHaveAttribute("data-state", "approved")
  await expect(panel.getByTestId("review-decisions")).toContainText("Ana Reyes approved")
  await expect(panel.getByTestId("review-state")).toHaveAttribute("data-state", "approved")

  const first = panel.getByTestId("review-comment").filter({ hasText: "Could the second line be shorter?" })
  await first.getByRole("button", { name: "Resolve" }).click()
  await expect(first).toHaveAttribute("data-resolved", "true")
  await phone.page.reload()
  await expect(phone.page.getByTestId("review-thread-comment").getByText("Resolved")).toBeVisible()
  await first.getByRole("button", { name: "Reopen" }).click()
  await expect(first).toHaveAttribute("data-resolved", "false")

  // Revoke from the panel: the reviewer's next action is refused in words.
  await panel.getByRole("button", { name: "Revoke" }).click()
  await expect(panel.getByTestId("review-link")).toHaveAttribute("data-status", "Revoked")
  await phone.page.getByRole("textbox", { name: "Comment", exact: true }).fill("Anyone there?")
  // The name from the first comment is remembered for this link, so the reload kept it.
  await phone.page.getByTestId("decision-form").getByRole("button", { name: "Request changes" }).click()
  await expect(phone.page.getByRole("alert").filter({ hasText: "not valid" })).toBeVisible()
  await phone.page.reload()
  await expect(phone.page.getByTestId("review-unavailable")).toContainText("This link is not available")
  await designShot(phone.page, "review", "public-page-revoked-390.png")
  await phone.context.close()
})

test("F16 the page at 1440 shows each network's preview, handles a changed post and a link that is gone", async ({ page: owner, request, browser, baseURL }) => {
  const handle = unique("wide")
  const { post, channel } = await draft(request, handle, `Wide ${handle}: a post the client reads before it goes out.`)
  const upload = await json(await request.post("/v1/media", { data: LANDSCAPE_PNG, headers: { "content-type": "image/png" } }), Media)
  const withMedia = await request.patch(`/v1/posts/${post.id}`, { data: { body: post.body, channelIds: [channel.id], media: [{ assetId: upload.id, alt: "A gradient" }], expectedRevision: post.revision } })
  expect(withMedia.ok(), await withMedia.text()).toBe(true)
  const { token, url } = await share(request, post.id)

  const wide = await reviewer(browser, baseURL!, { width: 1440, height: 900 })
  await wide.page.goto(url)
  const preview = wide.page.getByTestId("review-previews").getByRole("article")
  await expect(preview.getByRole("textbox")).toHaveValue(new RegExp(`Wide ${handle}`))
  await expect(preview.getByRole("img", { name: "A gradient" })).toBeVisible()
  // Read-only: the text cannot be edited and there is no Reset.
  await expect(preview.getByRole("textbox")).toHaveAttribute("readonly", "")
  await expect(preview.getByRole("button", { name: /Reset/ })).toHaveCount(0)
  // Every review page credits PostJr with a link to the site, and the page sends no Referer, so the link's secret stays here.
  await expect(wide.page.getByTestId("review-credit").getByRole("link", { name: "Scheduled with PostJr" })).toHaveAttribute("href", "https://postjr.com/")
  await expect(wide.page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer")
  await designShot(wide.page, "review", "public-page-1440.png", true)

  // The post changes under the reviewer: the decision is refused, the page now shows what changed, and says why.
  const current = await postOf(request, post.id)
  await request.patch(`/v1/posts/${post.id}`, { data: { body: `Changed ${handle}`, channelIds: [channel.id], expectedRevision: current.revision } })
  await wide.page.getByLabel("Your name").fill("Ben")
  await wide.page.getByRole("button", { name: "Approve" }).click()
  await expect(wide.page.getByRole("alert").filter({ hasText: "changed while you were reading it" })).toBeVisible()
  await expect(wide.page.getByTestId("review-previews").getByRole("textbox")).toHaveValue(`Changed ${handle}`)
  await wide.page.getByRole("button", { name: "Approve" }).click()
  await expect(wide.page.getByTestId("review-page-state")).toHaveAttribute("data-state", "approved")
  await designShot(wide.page, "review", "public-page-approved-1440.png")

  // An unknown link: a clear page, not a spinner.
  await wide.page.goto(`/review/jpr_${"q".repeat(43)}`)
  await expect(wide.page.getByTestId("review-unavailable")).toHaveAttribute("data-status", "404")
  await expect(wide.page.getByText("Ask the person who sent it for a new link.")).toBeVisible()
  await expect(wide.page.getByTestId("review-credit")).toBeVisible()
  await expect(owner.locator("body")).toBeVisible()
  expect(token).toBeTruthy()
  await wide.context.close()
})

test("F16 Approve pressed twice in one tick sends one decision", async ({ request, browser, baseURL }) => {
  const handle = unique("twice")
  const { post } = await draft(request, handle, `Twice ${handle}`)
  const { url } = await share(request, post.id)
  const wide = await reviewer(browser, baseURL!, { width: 1440, height: 900 })
  let sent = 0
  wide.page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/decision")) sent += 1
  })
  await wide.page.goto(url)
  await wide.page.getByLabel("Your name").fill("Ben")
  await wide.page.getByRole("button", { name: "Approve" }).evaluate((el) => {
    if (!(el instanceof HTMLElement)) return
    el.click()
    el.click()
  })
  await expect(wide.page.getByTestId("review-sent")).toBeVisible()
  expect(sent).toBe(1)
  await wide.context.close()
})

test("F16 three accounts with two versions sit in two columns at 1440, and on a phone one can open them all or step to the next unread", async ({ request, browser, baseURL }) => {
  const handles = [unique("c1"), unique("c2"), unique("c3")]
  const channels = await Promise.all(handles.map((h) => connectFake(request, h)))
  const created = await request.post("/v1/posts", { data: { body: `Three ways ${handles[0]}`, channelIds: channels.map((c) => c.id), variants: [{ channelId: channels[1]!.id, body: `Own words ${handles[1]}` }] } })
  expect(created.ok(), await created.text()).toBe(true)
  const { url } = await share(request, (await json(created, Post)).id)

  const wide = await reviewer(browser, baseURL!, { width: 1440, height: 900 })
  await wide.page.goto(url)
  const cards = wide.page.getByTestId("review-previews").getByRole("article")
  // Two accounts post the shared text: one preview with a switcher between their networks, so three accounts make two columns.
  await expect(cards).toHaveCount(2)
  await expect(wide.page.getByRole("group", { name: "Preview appearance" })).toContainText("Preview on each network")
  const boxes = await Promise.all([0, 1].map((i) => cards.nth(i).boundingBox()))
  // The version with tabs starts its card under the tab strip, so the row is level at the cards' bottom edges.
  expect(new Set(boxes.map((b) => Math.round(b!.y + b!.height))).size, "one row").toBe(1)
  expect(Math.max(...boxes.map((b) => b!.width)) - Math.min(...boxes.map((b) => b!.width)), "equal widths").toBeLessThan(2)
  // One decision form under the thread: name, comment, then the two buttons; a press without a name asks for it in place instead of doing nothing.
  const form = wide.page.getByTestId("decision-form")
  await expect(wide.page.getByLabel("Your name")).toHaveCount(1)
  await expect(form.getByLabel("Your name")).toBeVisible()
  await expect(wide.page.getByRole("button", { name: "Send comment" })).toHaveCount(0)
  await expect(form.getByRole("button", { name: "Approve all 2 versions" })).toBeEnabled()
  await expect(form.getByRole("button", { name: "Request changes" })).toBeEnabled()
  await form.getByRole("button", { name: "Approve all 2 versions" }).click()
  await expect(form.getByText("Add your name first.")).toBeVisible()
  await expect(form.getByLabel("Your name")).toBeFocused()
  await form.getByLabel("Your name").fill("Ben")
  // The name is kept for this link in this browser.
  await wide.page.reload()
  await expect(wide.page.getByLabel("Your name")).toHaveValue("Ben")
  await wide.context.close()

  // Short enough that the form starts below the first screen, where the bar is shown.
  const phone = await reviewer(browser, baseURL!, { width: 390, height: 600 })
  await phone.page.goto(url)
  const fold = (i: number) => phone.page.getByTestId("review-previews").getByRole("button", { name: /^Preview for / }).nth(i)
  const phoneForm = phone.page.getByTestId("decision-form")
  // The two accounts with the shared text are one version, so three accounts make two versions.
  await expect(phone.page.getByTestId("review-viewed")).toHaveText("Versions · 1 of 2 viewed")
  await expect(phone.page.getByRole("button", { name: "Previous" })).toHaveCount(0)
  const sent: string[] = []
  phone.page.on("request", (r) => { if (r.method() === "POST" && /\/(decision|comment)$/.test(r.url())) sent.push(r.url()) })
  // The sticky bar takes the reviewer to the one form and focuses the name; it decides nothing.
  const bar = phone.page.getByTestId("review-bar")
  await expect(bar.getByRole("button", { name: "Approve…" })).toBeVisible()
  await bar.getByRole("button", { name: "Request changes…" }).click()
  await expect(phoneForm.getByLabel("Your name")).toBeFocused()
  // While the form is on screen the bar steps aside.
  await expect(bar).toHaveCount(0)
  await expect(phoneForm.getByText("Add your name first.")).toHaveCount(0)
  await expect(phone.page.getByRole("group", { name: "Preview appearance" })).toHaveCount(1)
  // Approving with versions unopened asks once, and a name is needed for any decision.
  await phoneForm.getByRole("button", { name: "Request changes" }).click()
  await expect(phoneForm.getByLabel("Your name")).toBeFocused()
  await expect(fold(0)).toContainText("Shared copy")
  await expect(fold(1)).toContainText("Custom copy")
  await phoneForm.getByLabel("Your name").fill("Cy")
  await phoneForm.getByRole("button", { name: "Approve all 2 versions" }).click()
  await expect(phoneForm.getByText("1 version has not been opened.")).toBeVisible()
  await phoneForm.getByRole("button", { name: "Review remaining versions" }).click()
  await expect(phone.page.getByTestId("review-viewed")).toHaveText("Versions · 2 of 2 viewed")
  await expect(fold(1)).toHaveAttribute("aria-expanded", "true")
  await phone.page.getByRole("button", { name: "Show all versions" }).click()
  await expect(phoneForm.getByRole("button", { name: "Approve all 2 versions" })).toBeEnabled()

  for (const i of [0, 1]) await expect(fold(i)).toHaveAttribute("aria-expanded", "true")

  // With a name written, each bar button keeps its intent: Approve… the approve button, Request changes… the comment field.
  await phone.page.evaluate(() => window.scrollTo(0, 0))
  await expect(bar).toBeVisible()
  await bar.getByRole("button", { name: "Approve…" }).click()
  await expect(phoneForm.getByRole("button", { name: "Approve all 2 versions" })).toBeFocused()
  await phone.page.evaluate(() => window.scrollTo(0, 0))
  await expect(bar).toBeVisible()
  await bar.getByRole("button", { name: "Request changes…" }).click()
  await expect(phoneForm.getByLabel("Comment")).toBeFocused()
  expect(sent, "neither bar button sends anything").toEqual([])
  await phone.context.close()
})

test("F17 the review state shows on Agenda rows and Calendar blocks, and a held copy does not read as Scheduled", async ({ page: owner, request, playwright, baseURL }) => {
  const guest = await guestOf(playwright, baseURL!)
  const gated = await draft(request, unique("badge-gated"), `Needs a yes ${unique("g")}`, true)
  const open = await draft(request, unique("badge-open"), `Shared only ${unique("o")}`)
  const dueAt = later(40)
  // Ten days out at midday, alone on its day: the week grid hides blocks that crowd the same slot behind "+N".
  const day = new Date(Date.now() + 10 * 86_400_000)
  day.setHours(12, 0, 0, 0)
  await schedule(request, gated.post.id, [gated.channel.id], day.getTime())
  await schedule(request, open.post.id, [open.channel.id], dueAt)
  await share(request, gated.post.id)
  const openLink = await share(request, open.post.id)
  await decide(guest, openLink.token, { decision: "changes_requested", author: "Ana", revision: open.post.revision })

  await owner.goto("/agenda")
  const gatedRow = owner.locator(`[data-testid=agenda-row][data-post="${gated.post.id}"]`)
  const openRow = owner.locator(`[data-testid=agenda-row][data-post="${open.post.id}"]`)
  await expect(gatedRow.getByTestId("review-badge")).toHaveText("Awaiting approval")
  await expect(gatedRow.getByTestId("review-badge")).toHaveAttribute("data-held", "true")
  await expect(openRow.getByTestId("review-badge")).toHaveText("Changes requested")
  await expect(openRow.getByTestId("review-badge")).toHaveAttribute("data-held", "false")
  await designShot(owner, "review", "agenda-badge-1440.png")

  await owner.setViewportSize({ width: 390, height: 844 })
  await expect(gatedRow.getByTestId("review-badge")).toBeVisible()
  await designShot(owner, "review", "agenda-badge-390.png")

  await owner.setViewportSize({ width: 1440, height: 1000 })
  await owner.goto(`/calendar/week?at=${day.toLocaleDateString("en-CA")}`)
  const block = owner.locator(`[data-testid=calendar-post][data-post="${gated.post.id}"]`)
  await expect(block.getByTestId("review-badge")).toHaveAttribute("data-held", "true")
  await expect(block.getByTestId("review-badge")).toHaveAttribute("title", "Awaiting approval")
  await designShot(owner, "review", "calendar-badge-1440.png")
  await guest.dispose()
})

test("F16 the composer's review panel on a phone: controls are reachable and nothing overflows", async ({ page: owner, request }) => {
  const { post } = await draft(request, unique("phone"), "A post reviewed from a phone")
  await owner.setViewportSize({ width: 390, height: 844 })
  const panel = await openReview(owner, post.id)
  await panel.getByRole("button", { name: "Create link" }).click()
  await expect(panel.getByLabel("Review link")).toBeVisible()
  const wide = await panel.evaluate((el) => el.scrollWidth > el.clientWidth)
  expect(wide).toBe(false)
  await designShot(owner, "review", "composer-panel-390.png")
})
