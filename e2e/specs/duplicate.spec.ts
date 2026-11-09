/**
 * Duplicate in a post's "…" menu (round 2, phase 5).
 *
 * Failure modes, listed before the checks were written:
 * - the copy loses the shared text, the media or its alt text, or the per-account copy, or keeps the original's schedule and goes out twice
 * - Duplicate changes the original (a new revision, a cancelled copy, a moved time)
 * - it saves a second post but stays on the list, so the person does not know where it went
 * - the menu offers it only on some surfaces (Agenda, Calendar, History must all have it)
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { connectFake, createPost, expect, schedule, test, unique, untilState } from "../support.ts"
import type { APIRequestContext, Page } from "../support.ts"

const HOUR = 3_600_000
const PNG = readFileSync(new URL("../fixtures/landscape.png", import.meta.url))

const dayStart = (days: number) => {
  const d = new Date()

  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

const SHOTS = new URL("../../docs/design/round-2/built/duplicate/", import.meta.url)
const shot = (page: Page, name: string) => page.screenshot({ path: fileURLToPath(new URL(name, SHOTS)) })

interface SavedPost {
  id: string
  body: string
  revision: number
  media: Array<{ assetId: string; alt?: string }>
  variants: Array<{ channelId: string; body: string | null }>
  publications: Array<{ channelId: string; state: string; dueAt: number }>
}

const get = async (request: APIRequestContext, id: string) => (await (await request.get(`/v1/posts/${id}`)).json()) as SavedPost

/** A post with text, a picture with alt text and its own copy for one account, scheduled tomorrow on that account. */
const original = async (request: APIRequestContext, handle: string) => {
  const channel = await connectFake(request, handle)
  const upload = await request.post("/v1/media", { data: PNG, headers: { "content-type": "image/png" } })
  expect(upload.ok(), await upload.text()).toBe(true)
  const assetId = ((await upload.json()) as { id: string }).id

  const created = await request.post("/v1/posts", {
    data: { body: `Shared text ${handle}`, media: [{ assetId, alt: "A landscape" }], variants: [{ channelId: channel.id, body: `Own text ${handle}` }] },
  })

  expect(created.ok(), await created.text()).toBe(true)
  const post = (await created.json()) as { id: string }
  const dueAt = dayStart(1) + 10 * HOUR
  await schedule(request, post.id, [channel.id], dueAt)

  return { post: await get(request, post.id), channelId: channel.id, dueAt, assetId }
}

/** The copy is a draft with the same content, opened for editing, and the original is as it was. */
const expectDuplicate = async (page: Page, request: APIRequestContext, source: Awaited<ReturnType<typeof original>>, handle: string) => {
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  const id = page.url().split("/").pop()!
  expect(id).not.toBe(source.post.id)
  const copy = await get(request, id)
  expect(copy.body).toBe(`Shared text ${handle}`)
  expect(copy.media).toEqual([{ assetId: source.assetId, alt: "A landscape" }])
  expect(copy.variants).toEqual([{ channelId: source.channelId, body: `Own text ${handle}` }])
  // A draft: nothing planned, so nothing goes out twice.
  expect(copy.publications).toEqual([])
  expect(await get(request, source.post.id)).toEqual(source.post)

  return id
}

const duplicateFrom = async (page: Page, row: ReturnType<Page["locator"]>) => {
  await row.getByRole("button", { name: /^Actions for/ }).click()
  await page.getByRole("menuitem", { name: "Duplicate" }).click()
}

test("Duplicate from an Agenda row saves a draft with the same text, picture and per-account copy, opens it, and leaves the original alone", async ({ page, request }) => {
  const handle = unique("dup")
  const source = await original(request, handle)
  await page.goto("/agenda")
  const row = page.locator(`[data-testid=agenda-row][data-post="${source.post.id}"]`)
  await expect(row).toBeVisible()
  await row.getByRole("button", { name: /^Actions for/ }).click()
  await shot(page, "menu.png")
  await page.getByRole("menuitem", { name: "Duplicate" }).click()
  const id = await expectDuplicate(page, request, source, handle)
  await expect(page.locator("textarea").first()).toHaveValue(`Shared text ${handle}`)
  await shot(page, "duplicate-opened.png")

  // It is a draft of its own: the Agenda lists it among the drafts, beside the original's scheduled row.
  await page.goto("/agenda")
  await expect(page.getByRole("region", { name: "Drafts" }).locator(`a[href="/posts/${id}"]`)).toBeVisible()
  await expect(row).toBeVisible()
})

test("Duplicate is in the menu of a Calendar block and of a History row too", async ({ page, request }) => {
  const handle = unique("dup-all")
  const source = await original(request, handle)
  await page.setViewportSize({ width: 1280, height: 1100 })
  await page.goto("/calendar")
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.getByRole("checkbox", { name: handle }).check()
  await page.keyboard.press("Escape")
  const block = page.locator(`[data-testid=calendar-post][data-post="${source.post.id}"]`)
  await expect(block).toBeVisible()
  await duplicateFrom(page, block.locator(".."))
  await expectDuplicate(page, request, source, handle)

  // History lists published copies: publish one more post and duplicate it from there.
  const published = unique("dup-hist")
  const channel = await connectFake(request, published)
  const post = await createPost(request, `Went out ${published}`)
  const [copy] = (await schedule(request, post.id, [channel.id])).publications
  await untilState(request, copy!.id, ["published"])
  await page.goto("/history")
  await page.getByRole("searchbox", { name: "Search history" }).fill(published)
  const row = page.getByTestId("publication").filter({ hasText: `Went out ${published}` })
  await expect(row).toBeVisible()
  await duplicateFrom(page, row)
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  expect(page.url().endsWith(post.id)).toBe(false)
  const duplicate = await get(request, page.url().split("/").pop()!)
  expect(duplicate.body).toBe(`Went out ${published}`)
  expect(duplicate.publications).toEqual([])
})
