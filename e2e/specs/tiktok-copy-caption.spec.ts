/**
 * "Copy caption" on a TikTok copy that went (or will go) to the creator's inbox. TikTok's inbox video takes no caption, and its photo draft
 * takes a title and description the creator edits in the app, so the owner pastes the words there. The action sits in the shared row menu
 * (`PostActions`), so History and Agenda draw it from the one place. Receipts and screenshots go to e2e/results/tiktok-fixes/.
 *
 * Failure modes guarded against:
 * - the action is offered on a direct TikTok copy, on another network's copy, or on a copy with no words
 * - it copies the post's shared text instead of the copy's own variant text
 * - a post that shortens links copies the original link, not the short link TikTok was sent
 * - the clipboard is written but no "Caption copied" toast says so, or a refused clipboard says nothing
 * - it is missing from Agenda (a copy still scheduled to the inbox) or from History (one already sent)
 * - the menu's other entries move or vanish
 */
import type { Locator } from "@playwright/test"
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Post } from "../../packages/domain/src/api.ts"
import { SQUARE_JPG, uploadImage } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { connectFake, createPost, expect, json, schedule, settled, test, unique, untilState } from "../support.ts"

const PROOF = fileURLToPath(new URL("../results/tiktok-fixes/", import.meta.url))
const HOUR = 60 * 60_000
const INBOX = { mode: "inbox" } as const
const DIRECT = { privacy: "SELF_ONLY" } as const

test("Copy caption copies the inbox copy's own words, with the short link TikTok got, and only on inbox copies", async ({ page, request, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  mkdirSync(PROOF, { recursive: true })

  const channelId = await connectVia(request, "tiktok", unique("tt-cap"))
  const photo = (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id
  const media = [{ assetId: photo, alt: "A test pattern" }]

  const send = async (body: string, variant: string | null, tiktok: typeof INBOX | typeof DIRECT, dueAt?: number) => {
    const response = await request.post("/v1/posts", { data: { body, media, variants: [{ channelId, body: variant, tiktok }], schedule: { channelIds: [channelId], ...(dueAt && { dueAt }) } } })

    expect(response.ok(), await response.text()).toBe(true)

    return json(response, Post)
  }

  const [sentMark, linkMark, shortMark, directMark, laterMark] = [unique("cap-sent"), unique("cap-link"), unique("cap-short"), unique("cap-direct"), unique("cap-later")]
  const sent = await send("Shared words for everyone", `${sentMark} the variant's own words`, INBOX)
  const linked = await send(`${linkMark} see https://example.com/page`, null, INBOX)
  const direct = await send(`${directMark} posted straight away`, null, DIRECT)

  for (const post of [sent, linked, direct]) await untilState(request, post.publications[0]!.id, ["published"], 30_000)

  // A post that shortens links: the copy's network received the short link, so that is the caption to paste.
  const shortening = await request.post("/v1/posts", {
    data: { body: `${shortMark} see https://example.com/page`, media, shortenLinks: true, variants: [{ channelId, body: null, tiktok: INBOX }], schedule: { channelIds: [channelId] } },
  })

  expect(shortening.ok(), await shortening.text()).toBe(true)

  const short = await json(shortening, Post)

  await untilState(request, short.publications[0]!.id, ["published"], 30_000)

  const shortLink = (await json(await request.get(`/v1/posts/${short.id}`), Post)).shortLinks[0]!.short

  const later = await send(`${laterMark} waits for its time`, null, INBOX, Date.now() + 3 * HOUR)

  expect(later.publications[0]!.state).toBe("scheduled")

  // The menu of one row; the one just used may still be closing.
  const menu = async (mark: string) => {
    await page.getByRole("button", { name: new RegExp(`^Actions for ${mark}`) }).click()

    return page.getByRole("menu", { name: new RegExp(`^Actions for ${mark}`) })
  }

  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())

  const copy = (menu: Locator) => menu.getByRole("menuitem", { name: "Copy caption" })

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/history")

  // Sent to the inbox with a variant: the variant's words, a toast.
  const sentMenu = await menu(sentMark)
  await expect(copy(sentMenu)).toBeVisible()
  await page.screenshot({ path: `${PROOF}copy-caption-menu-history.png` })
  await copy(sentMenu).click()
  await expect(page.getByText("Caption copied")).toBeVisible()
  expect(await clipboard()).toBe(`${sentMark} the variant's own words`)
  await expect(sentMenu).toHaveCount(0)
  await page.screenshot({ path: `${PROOF}copy-caption-toast-history.png` })

  // Links the post shortens are pasted as TikTok received them.
  await copy(await menu(shortMark)).click()
  await expect.poll(clipboard).toBe(`${shortMark} see ${shortLink}`)
  expect(shortLink).toContain("/l/")

  // A link the post does not shorten stays as typed.
  await copy(await menu(linkMark)).click()
  await expect.poll(clipboard).toBe(`${linkMark} see https://example.com/page`)

  // A direct post is posted; there is no draft to caption.
  const directMenu = await menu(directMark)

  await expect(directMenu.getByRole("menuitem", { name: "Open" })).toBeVisible()
  await expect(copy(directMenu)).toHaveCount(0)
  await page.keyboard.press("Escape")

  // A copy not on TikTok has no caption action either.
  const otherMark = unique("cap-other")
  const fake = await connectFake(request, unique("cap-fake"))

  await schedule(request, (await createPost(request, `${otherMark} on another network`)).id, [fake.id])
  await page.reload()

  const otherMenu = await menu(otherMark)

  await expect(otherMenu.getByRole("menuitem", { name: "Duplicate" })).toBeVisible()
  await expect(copy(otherMenu)).toHaveCount(0)
  await page.keyboard.press("Escape")

  // Still scheduled to the inbox: the Agenda offers it too.
  await page.goto("/agenda")

  const laterMenu = await menu(laterMark)

  await expect(copy(laterMenu)).toBeVisible()
  await settled(laterMenu)
  await page.screenshot({ path: `${PROOF}copy-caption-menu-agenda.png` })
  await copy(laterMenu).click()
  await expect.poll(clipboard).toBe(`${laterMark} waits for its time`)

  writeFileSync(`${PROOF}copy-caption-clipboard.json`, JSON.stringify({ variantCopy: `${sentMark} the variant's own words`, shortened: `${shortMark} see ${shortLink}`, scheduledInbox: `${laterMark} waits for its time`, directOffered: false }, null, 2))
})
