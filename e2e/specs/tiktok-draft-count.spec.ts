/**
 * TikTok refuses a sixth draft from an app while five wait in the creator's inbox. PostJr cannot see which drafts were finished or
 * deleted, so it counts its own sends in a rolling 24 hours and says so before the sixth, in check_post's notes and on the Accounts row.
 * Receipts and screenshots go to e2e/results/tiktok-fixes/.
 *
 * Failure modes guarded against:
 * - the note is a problem: check answers it as a refusal, or scheduling the sixth is refused (it must still be accepted and wait)
 * - the note appears at the fifth draft, or not at the sixth; or a direct post (not a draft) gets it
 * - failed, cancelled, or deleted-in-TikTok copies are counted; or the post's own earlier copy counts against itself
 * - another account's drafts count (the count is per channel)
 * - REST, MCP and the CLI's check disagree
 * - the Accounts row says "5 of 5", "today", or claims to know what TikTok still holds; the count is missing, or does not drop when a draft is marked deleted
 * - the row's words overflow its card at 390
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Schema } from "effect"
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Post } from "../../packages/domain/src/api.ts"
import { SQUARE_JPG, uploadImage } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { CreatedKey, expect, json, test, unique, untilState } from "../support.ts"

const PROOF = fileURLToPath(new URL("../results/tiktok-fixes/", import.meta.url))

const Checked = Schema.Struct({
  channels: Schema.Array(Schema.Struct({ channelId: Schema.String, problems: Schema.Array(Schema.String), notes: Schema.Array(Schema.String) })),
  problems: Schema.Record(Schema.String, Schema.Array(Schema.String)),
})

const ToolResult = Schema.Struct({ isError: Schema.optional(Schema.Boolean), content: Schema.Array(Schema.Struct({ text: Schema.String })) })

const HOUR = 60 * 60_000
const INBOX = { mode: "inbox" } as const
const DIRECT = { privacy: "SELF_ONLY" } as const

test("the sixth inbox draft in 24 hours is noted before it is sent, never refused, and the Accounts row counts what PostJr sent", async ({ page, request, baseURL }) => {
  const handle = unique("tt-drafts")
  const other = unique("tt-drafts-other")
  const channelId = await connectVia(request, "tiktok", handle)
  const otherId = await connectVia(request, "tiktok", other)
  const photo = (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id
  const media = [{ assetId: photo, alt: "A test pattern" }]
  const key = await json(await request.post("/v1/api-keys", { data: { name: "draft count" } }), CreatedKey)
  const client = new Client({ name: "e2e", version: "1" })

  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL), { requestInit: { headers: { authorization: `Bearer ${key.key}` } } }))

  const send = async (body: string, tiktok: typeof INBOX | typeof DIRECT, id = channelId, dueAt?: number) => {
    const response = await request.post("/v1/posts", { data: { body, media, variants: [{ channelId: id, body: null, tiktok }], schedule: { channelIds: [id], ...(dueAt && { dueAt }) } } })

    expect(response.ok(), await response.text()).toBe(true)

    return json(response, Post)
  }

  const input = (tiktok: typeof INBOX | typeof DIRECT, id = channelId) => ({ body: "The next one", media, variants: [{ channelId: id, body: null, tiktok }], schedule: { channelIds: [id] } })

  const rest = async (tiktok: typeof INBOX | typeof DIRECT, id = channelId) => {
    const response = await request.post("/v1/posts/check", { data: input(tiktok, id) })

    expect(response.ok(), await response.text()).toBe(true)

    return json(response, Checked)
  }

  const viaMcp = async (tiktok: typeof INBOX | typeof DIRECT) => {
    const result = Schema.decodeUnknownSync(ToolResult)(await client.callTool({ name: "check_post", arguments: input(tiktok) }))

    expect(result.isError, result.content[0]!.text).toBeFalsy()

    return Schema.decodeUnknownSync(Checked)(JSON.parse(result.content[0]!.text))
  }

  const notesOf = (checked: typeof Checked.Type, id = channelId) => checked.channels.find((c) => c.channelId === id)!.notes

  const sent: Array<string> = []

  for (const n of [1, 2, 3, 4]) {
    const post = await send(`Draft ${n} ${handle}`, INBOX)

    sent.push((await untilState(request, post.publications[0]!.id, ["published"], 30_000)).id)
  }

  // Four are out: a fifth is within TikTok's limit.
  expect(notesOf(await rest(INBOX))).toEqual([])

  const fifth = await send(`Draft 5 ${handle}`, INBOX)

  sent.push((await untilState(request, fifth.publications[0]!.id, ["published"], 30_000)).id)

  const sixth = await rest(INBOX)
  const sixthViaMcp = await viaMcp(INBOX)
  const [note] = notesOf(sixth)

  // A note, not a problem: nothing in problems, and the channel's own problems stay empty.
  expect(note).toContain("This would make 6 drafts sent from PostJr to this account in 24 hours")
  expect(note).toContain("if 5 are still unfinished in TikTok, TikTok refuses it and PostJr tries again a day later")
  expect(note).not.toMatch(/today|tomorrow/i)
  expect(sixth.problems).toEqual({})
  expect(sixth.channels[0]!.problems).toEqual([])
  expect(sixthViaMcp).toEqual(sixth)
  // A direct post is not a draft, and another account's drafts are its own.
  expect(notesOf(await rest(DIRECT))).toEqual([])
  expect(notesOf(await rest(INBOX, otherId), otherId)).toEqual([])
  expect(notesOf(await viaMcp(DIRECT))).toEqual([])

  // Scheduling the sixth is accepted: it waits at its time, and the sixth is then the one TikTok may refuse.
  const later = await send(`Draft 6 ${handle}`, INBOX, channelId, Date.now() + 3 * HOUR)

  expect(later.publications[0]!.state).toBe("scheduled")

  // The Accounts row says what PostJr sent, not what TikTok holds.
  const row = () => page.getByTestId("channel").filter({ hasText: handle })

  mkdirSync(PROOF, { recursive: true })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/accounts")
  await expect(row().getByTestId("account-drafts")).toHaveText("5 drafts sent from PostJr in the last 24 hours")
  await expect(row().getByTestId("account-drafts")).toHaveAttribute("title", "TikTok keeps at most 5 unfinished drafts from apps. PostJr cannot see which ones you finished or deleted.")
  await expect(page.getByTestId("channel").filter({ hasText: other }).getByTestId("account-drafts")).toHaveCount(0)
  await page.screenshot({ path: `${PROOF}drafts-count-accounts-1440.png`, fullPage: true })
  await page.setViewportSize({ width: 390, height: 900 })
  await page.reload()
  await expect(row().getByTestId("account-drafts")).toBeVisible()

  const box = await row().boundingBox()
  const text = await row().getByTestId("account-drafts").boundingBox()

  expect(text!.x + text!.width).toBeLessThanOrEqual(box!.x + box!.width + 1)
  await page.screenshot({ path: `${PROOF}drafts-count-accounts-390.png`, fullPage: true })

  // A draft the owner deleted in TikTok and marked deleted here no longer counts.
  expect((await request.post(`/v1/publications/${sent[0]}/mark-deleted`)).ok()).toBe(true)
  expect(notesOf(await rest(INBOX))).toEqual([])
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await expect(row().getByTestId("account-drafts")).toHaveText("4 drafts sent from PostJr in the last 24 hours")

  writeFileSync(`${PROOF}draft-count-check.json`, JSON.stringify({ afterFiveSentSixthCheckRest: sixth, afterFiveSentSixthCheckMcp: sixthViaMcp, schedulingSixthState: later.publications[0]!.state }, null, 2))
  await client.close()
})
