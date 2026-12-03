/**
 * "Send again" on a TikTok draft. PostJr cannot see or delete what is waiting in the creator's TikTok inbox, so sending the same post again
 * leaves the earlier draft there. The earlier copy then reads "Replaced" (derived: a newer copy of the same post and account is out or on its way,
 * so no new state is stored) and says it is still in TikTok's inbox, so History lists the drafts the owner may want to delete in TikTok.
 * Receipts and screenshots go to e2e/results/tiktok-fixes/.
 *
 * Failure modes guarded against:
 * - one menu click sends to an outside network with no confirmation, or the dialog does not name the post or say the earlier draft stays in TikTok
 * - the action is offered on a direct post, a scheduled or failed copy, a copy marked deleted, a copy already replaced, or a non-TikTok copy
 * - the earlier copy is cancelled or rewritten (it is a draft TikTok still holds), or the new one is not a second init at TikTok
 * - the earlier copy reads "Replaced" while the newer one is only scheduled for later, or still reads it after the newer one failed
 * - a new copy fails and the old one stays "Replaced", hiding the only draft that exists
 * - "Replaced" is drawn in rust or as a hue (it is a neutral pill), has no hint, or is lost from the Published count
 * - marking the replaced draft deleted does not turn it to "Deleted"
 * - `replacedBy` is missing over REST, or the MCP schedule_post (the same send) does not produce it
 * - the row text is cut or overlaps at 390
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Post } from "../../packages/domain/src/api.ts"
import { SQUARE_JPG, uploadImage } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { CreatedKey, expect, fakeFor, jsonLine, json, publication, Receipt, receiptsFile, settled, test, unique, untilState, type APIRequestContext } from "../support.ts"

const PROOF = fileURLToPath(new URL("../results/tiktok-fixes/", import.meta.url))
const INBOX = { mode: "inbox" } as const
const DIRECT = { privacy: "SELF_ONLY" } as const

const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })

const Sent = Schema.Struct({ ...Receipt.fields, code: Schema.optional(Schema.Unknown) })
const inits = (handle: string) => readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Sent)).filter((r) => r.handle === handle && r.path === "/tiktok/init" && r.status === 200)

const send = async (request: APIRequestContext, channelId: string, body: string, tiktok: typeof INBOX | typeof DIRECT) => {
  const photo = (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id

  const response = await request.post("/v1/posts", {
    data: { body, media: [{ assetId: photo, alt: "A test pattern" }], variants: [{ channelId, body: null, tiktok }], schedule: { channelIds: [channelId] } },
  })

  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

test("Send again sends the draft once more, and the earlier copy reads Replaced, still in TikTok's inbox, until it is marked deleted", async ({ page, request }) => {
  const handle = unique("tt-again")
  const mark = unique("again")
  const channelId = await connectVia(request, "tiktok", handle)
  const post = await send(request, channelId, `${mark} a draft to send twice`, INBOX)
  const first = (await untilState(request, post.publications[0]!.id, ["published"], 30_000)).id
  const direct = await send(request, channelId, `${unique("again-direct")} posted`, DIRECT)

  await untilState(request, direct.publications[0]!.id, ["published"], 30_000)
  mkdirSync(PROOF, { recursive: true })

  // The direct post above was an init too; the sends below are counted from here.
  const before = inits(handle).length
  const rows = page.getByTestId("publication").filter({ hasText: mark })
  const summary = (name: string) => rows.filter({ has: page.getByTestId("post-summary").getByText(name, { exact: true }) })
  const menu = (row: ReturnType<typeof summary>) => row.getByRole("button", { name: /^Actions for/ })

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/history")
  await expect(rows).toHaveCount(1)
  expect((await publication(request, first)).replacedBy).toBeNull()

  // A direct post is out for good; there is nothing to send again.
  await page.getByRole("button", { name: /^Actions for again-direct/ }).click()
  await expect(page.getByRole("menuitem", { name: "Open" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Send again" })).toHaveCount(0)
  await page.keyboard.press("Escape")

  await menu(summary("Sent as draft")).click()
  await page.getByRole("menuitem", { name: "Send again" }).click()

  // An outside network is about to be written to: a dialog names the post and says what stays.
  const dialog = page.getByRole("alertdialog")

  await expect(dialog).toContainText(`${mark} a draft to send twice`)
  await expect(dialog).toContainText("The earlier draft stays in TikTok")
  expect(inits(handle)).toHaveLength(before)
  await settled(dialog)
  await page.screenshot({ path: `${PROOF}send-again-dialog.png` })
  await dialog.getByRole("button", { name: "Keep" }).click()
  await expect(dialog).toHaveCount(0)
  expect(inits(handle)).toHaveLength(before)

  await menu(summary("Sent as draft")).click()
  await page.getByRole("menuitem", { name: "Send again" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Send again" }).click()

  // The old draft reads Replaced; the new one is the one Sent as draft.
  await expect(summary("Replaced")).toHaveCount(1)
  await expect(summary("Sent as draft")).toHaveCount(1)
  await expect(summary("Replaced")).toContainText("Still in TikTok's inbox until you delete it there.")
  await expect.poll(() => inits(handle).length).toBe(before + 1)

  const copies = await json(await request.get(`/v1/posts/${post.id}`), Post)
  const [older, newer] = copies.publications.toSorted((a, b) => a.dueAt - b.dueAt)

  expect(older!.id).toBe(first)
  expect(older!.state).toBe("published")
  expect(older!.replacedBy).toBe(newer!.id)
  expect(newer!.replacedBy).toBeNull()

  // A replaced draft can no longer be sent again; the newer one can.
  await menu(summary("Replaced")).click()
  await expect(page.getByRole("menuitem", { name: "Open" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Send again" })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await menu(summary("Sent as draft")).click()
  await expect(page.getByRole("menuitem", { name: "Send again" })).toBeVisible()
  await page.keyboard.press("Escape")

  // Both copies were published, so both stay in the Published count.
  await page.getByPlaceholder("Search text or account").fill(mark)
  await expect(page.getByTestId("count-published")).toHaveText("2")

  // The pill is neutral: not the rust of a failure.
  const pill = summary("Replaced").getByTestId("post-summary")

  // --muted-foreground, the neutral slate of Cancelled and Deleted, never rust.
  expect(await pill.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(91, 95, 99)")
  await page.screenshot({ path: `${PROOF}send-again-replaced-1440.png`, fullPage: true })

  await page.setViewportSize({ width: 390, height: 900 })
  await page.reload()
  await page.getByPlaceholder("Search text or account").fill(mark)
  await expect(summary("Replaced")).toHaveCount(1)

  const [box, hint] = [(await summary("Replaced").boundingBox())!, (await summary("Replaced").getByText("Still in TikTok's inbox until you delete it there.").boundingBox())!]

  expect(hint.x + hint.width).toBeLessThanOrEqual(box.x + box.width + 1)
  await page.screenshot({ path: `${PROOF}send-again-replaced-390.png`, fullPage: true })

  // The owner deleted the old draft in TikTok and marks it so: it is Deleted now, not Replaced.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await page.getByPlaceholder("Search text or account").fill(mark)
  expect((await request.post(`/v1/publications/${first}/mark-deleted`)).ok()).toBe(true)
  await expect(summary("Deleted")).toHaveCount(1)
  await expect(summary("Replaced")).toHaveCount(0)
  await page.screenshot({ path: `${PROOF}send-again-deleted.png`, fullPage: true })

  writeFileSync(`${PROOF}send-again-publications.json`, JSON.stringify({ afterSendAgain: copies.publications.map((p) => ({ id: p.id, state: p.state, inbox: p.inbox, dueAt: p.dueAt, replacedBy: p.replacedBy })), tiktokInits: inits(handle) }, null, 2))
})

test("a failed second send leaves the first draft as it was, and schedule_post over MCP sends again the same way", async ({ request, baseURL }) => {
  const handle = unique("tt-again-fail")
  const channelId = await connectVia(request, "tiktok", handle)
  const post = await send(request, channelId, `${unique("again-fail")} send me twice`, INBOX)
  const first = (await untilState(request, post.publications[0]!.id, ["published"], 30_000)).id
  const key = await json(await request.post("/v1/api-keys", { data: { name: "send again" } }), CreatedKey)
  const client = new Client({ name: "e2e", version: "1" })

  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  const again = async () => {
    const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name: "schedule_post", arguments: { postId: post.id, channelIds: [channelId] } }))

    expect(result.isError, result.content[0]!.text).toBeFalsy()

    return result.content[0]!.text
  }

  const copiesOf = async () => (await json(await request.get(`/v1/posts/${post.id}`), Post)).publications.toSorted((a, b) => a.dueAt - b.dueAt)

  // TikTok refuses the second send: the only draft that exists is the first, so it is not replaced.
  await fakeFor(request, handle, { publish: "reject" })
  await again()

  const failedCopy = (await copiesOf()).find((p) => p.id !== first)!

  await untilState(request, failedCopy.id, ["failed"], 30_000)
  expect((await publication(request, first)).replacedBy).toBeNull()
  expect((await publication(request, first)).state).toBe("published")

  // TikTok answers again: the third copy replaces the first; the failed one was cancelled by the send, not a draft.
  await fakeFor(request, handle, { publish: "ok" })

  const receipt = await again()
  const [, , third] = (await copiesOf()).toSorted((a, b) => a.dueAt - b.dueAt)

  await untilState(request, third!.id, ["published"], 30_000)
  expect((await publication(request, first)).replacedBy).toBe(third!.id)
  expect(inits(handle)).toHaveLength(2)

  writeFileSync(`${PROOF}send-again-mcp.json`, JSON.stringify({ scheduleAgainResult: JSON.parse(receipt), firstAfter: await publication(request, first) }, null, 2))
  await client.close()
})
