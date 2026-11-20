/**
 * "Move to drafts" and "Send as draft instead", both from the menu of a scheduled post (Agenda row), through PostJr's real TikTok and
 * YouTube adapters against the fake network. Screenshots of the menus and the rows go to e2e/results/send-as-draft/.
 *
 * Failure modes guarded against:
 * - Move to drafts is still called Cancel, or calls a post it leaves scheduled (another time, a repeating series) a draft
 * - a series occurrence loses its Cancel wording and dialog, or becomes a draft
 * - the moved post loses its text or media, is sent at its time anyway, or is not in Drafts
 * - Send as draft changes the copy's time, touches the post's other copy, or sends the other copy as a draft too
 * - the action is offered for a copy that cannot take a draft (a plain network), or enabled for a TikTok account without video.upload,
 *   or disabled without saying why
 * - the TikTok copy reaches TikTok as a direct post, or the YouTube upload as public, after the action
 * - a copy that goes as a draft reads "Scheduled" before and "Published" after, instead of "Scheduled · as draft" and "Sent as draft" / "Private on YouTube"
 * - the way back loses the privacy the person chose, or leaves the copy as a draft
 * - a post edited elsewhere since the menu was drawn is overwritten (the save is refused as any stale edit)
 */
import { Schema } from "effect"
import { mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Post } from "../../packages/domain/src/api.ts"
import { TIKTOK_INBOX_UNAVAILABLE_SHORT } from "../../packages/domain/src/networks.ts"
import { CLIP_MP4, SQUARE_JPG, uploadImage, uploadVideo } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { addAccounts, connectFake, createPost, expect, fakeFor, fakePosts, fakePostsOf, json, later, test, tick, unique, untilState } from "../support.ts"
import type { APIRequestContext, Locator, Page } from "../support.ts"

const SHOTS = fileURLToPath(new URL("../results/send-as-draft/", import.meta.url))

mkdirSync(SHOTS, { recursive: true })

const TikTokPost = Schema.Struct({ handle: Schema.String, mode: Schema.Literals(["direct", "inbox"]) })
const YouTubeVideo = Schema.Struct({ handle: Schema.String, privacy: Schema.String })

/** The fixture clip with a unique tail: PostJr keeps one asset per file, and its facts come from whoever uploaded it first. */
const clip = async (request: APIRequestContext) => {
  const tail = Buffer.alloc(8 + Math.floor(Math.random() * 100_000))
  tail.writeUInt32BE(tail.length, 0)
  tail.write("free", 4, "latin1")

  return (await uploadVideo(request, Buffer.concat([CLIP_MP4, tail]), { width: 360, height: 640, durationMs: 3000 })).id
}

const settingsOf = (channelId: string, network: "tiktok" | "youtube") =>
  network === "tiktok" ? { channelId, body: null, tiktok: { privacy: "SELF_ONLY" } } : { channelId, body: null, youtube: { privacy: "public", madeForKids: false } }

/** A post of one video to these channels, scheduled for `due`. */
const scheduled = async (request: APIRequestContext, body: string, due: number, channels: ReadonlyArray<{ id: string; network?: "tiktok" | "youtube" }>) => {
  const response = await request.post("/v1/posts", {
    data: {
      body,
      media: [{ assetId: await clip(request), alt: "A test pattern" }],
      variants: channels.flatMap((c) => (c.network ? [settingsOf(c.id, c.network)] : [])),
      schedule: { channelIds: channels.map((c) => c.id), dueAt: due },
    },
  })

  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

const postOf = async (request: APIRequestContext, id: string) => json(await request.get(`/v1/posts/${id}`), Post)
const copyOf = async (request: APIRequestContext, postId: string, channelId: string) => (await postOf(request, postId)).publications.find((p) => p.channelId === channelId && p.state !== "cancelled")!

const row = (page: Page, postId: string) => page.locator(`[data-testid=agenda-row][data-post="${postId}"]`)

const menuOf = async (page: Page, scope: Locator) => {
  await scope.getByRole("button", { name: /^Actions for/ }).click()
  const menu = page.getByRole("menu", { name: /^Actions for/ })
  // The open animation has to end before a screenshot of it.
  await expect(menu).toHaveCSS("opacity", "1")

  return menu
}

/** Chooses an entry of a row's menu. A save refreshes the row, which closes a menu opened a moment before, so a closed menu is opened again. */
const choose = (page: Page, scope: Locator, name: string | RegExp) =>
  expect(async () => {
    const menu = page.getByRole("menu", { name: /^Actions for/ })

    const trigger = scope.getByRole("button", { name: /^Actions for/ })
    // A menu still closing after the last choice must be gone first.
    await expect(menu).toBeHidden({ timeout: 5000 })
    await trigger.click()
    await menu.getByRole("menuitem", { name }).click({ timeout: 3000 })
  }).toPass({ timeout: 30_000 })

const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true })

test("Move to drafts keeps the post's text and media and sends nothing; a repeating post's occurrence still says Cancel", async ({ page, request }) => {
  const handle = unique("draft-move")
  const channel = await connectFake(request, handle)
  const due = later(120)
  const image = (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id
  const plain = await request.post("/v1/posts", { data: { body: `Back to drafts ${handle}`, media: [{ assetId: image, alt: "A test pattern" }], schedule: { channelIds: [channel.id], dueAt: due } } })
  const post = await json(plain, Post)
  const series = await request.post("/v1/posts", { data: { body: `Repeating ${handle}`, schedule: { channelIds: [channel.id], dueAt: due + 60_000, repeat: { frequency: "daily", time: "09:00", timeZone: "UTC" } } } })
  const repeating = await json(series, Post)

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto("/agenda")
  const menu = await menuOf(page, row(page, post.id))
  await expect(menu.getByRole("menuitem", { name: "Move to drafts" })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "Cancel", exact: true })).toHaveCount(0)
  await shot(page, "move-to-drafts-menu-1440")
  await menu.getByRole("menuitem", { name: "Move to drafts" }).click()
  await expect(page.getByText("Moved to drafts")).toBeVisible()
  await expect(row(page, post.id)).toHaveCount(0)
  await expect(page.getByRole("region", { name: /^Drafts/ }).getByText(`Back to drafts ${handle}`)).toBeVisible()
  await shot(page, "move-to-drafts-done-1440")

  const saved = await postOf(request, post.id)
  expect(saved.body).toBe(`Back to drafts ${handle}`)
  expect(saved.media.map((m) => m.assetId)).toEqual([image])
  expect(saved.publications.map((p) => p.state)).toEqual(["cancelled"])
  // Nothing goes at the time it had.
  await tick(request, due + 1000)
  expect(await fakePosts(request, handle)).toHaveLength(0)

  // An occurrence of a series is never a draft: it keeps Cancel and its own dialog.
  await page.goto("/agenda")
  const seriesMenu = await menuOf(page, row(page, repeating.id))
  await expect(seriesMenu.getByRole("menuitem", { name: "Move to drafts" })).toHaveCount(0)
  await seriesMenu.getByRole("menuitem", { name: "Cancel", exact: true }).click()
  await expect(page.getByRole("alertdialog", { name: "Cancel this repeating post?" })).toBeVisible()
})

test("a post with another time still scheduled says Cancel, because cancelling one time leaves it scheduled", async ({ page, request }) => {
  const [a, b] = [unique("draft-two-a"), unique("draft-two-b")]
  const [chA, chB] = await Promise.all([connectFake(request, a), connectFake(request, b)])
  const post = await json(await request.post("/v1/posts", { data: { body: `Two times ${a}` } }), Post)
  await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [chA.id], dueAt: later(120) } })
  await request.post(`/v1/posts/${post.id}/schedule`, { data: { channelIds: [chB.id], dueAt: later(240) } })
  await page.goto("/agenda")
  const menu = await menuOf(page, row(page, post.id).first())
  await expect(menu.getByRole("menuitem", { name: "Cancel", exact: true })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "Move to drafts" })).toHaveCount(0)
})

test("Send to TikTok as a draft changes only that copy: it goes to the inbox at its time while the other copy publishes, and the way back restores direct posting", async ({ page, request }) => {
  const [tt, other] = [unique("draft-tt"), unique("draft-fake")]
  const [ttId, otherId] = [await connectVia(request, "tiktok", tt), (await connectFake(request, other)).id]
  const due = later(120)
  const post = await scheduled(request, `Half a draft ${tt}`, due, [{ id: ttId, network: "tiktok" }, { id: otherId }])

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto("/agenda")
  const menu = await menuOf(page, row(page, post.id))
  // The plain network has no such entry; TikTok's is enabled once TikTok has said the account can send drafts.
  await expect(menu.getByRole("menuitem", { name: /Send to TikTok as a draft/ })).toBeEnabled()
  await expect(menu.getByRole("menuitem", { name: /as private/ })).toHaveCount(0)
  await shot(page, "tiktok-menu-1440")
  await menu.getByRole("menuitem", { name: "Send to TikTok as a draft" }).click()

  await expect.poll(async () => (await copyOf(request, post.id, ttId)).sendsAsDraft).toBe(true)
  const set = await postOf(request, post.id)
  expect(Object.fromEntries(set.publications.filter((p) => p.state === "scheduled").map((p) => [p.channelId, [p.dueAt, p.sendsAsDraft]]))).toEqual({ [ttId]: [due, true], [otherId]: [due, false] })
  await expect(row(page, post.id).getByTestId("publication").filter({ hasText: tt })).toContainText("Scheduled · as draft")
  await row(page, post.id).getByRole("button", { name: /accounts, show each account's state/ }).click()
  await expect(row(page, post.id).getByTestId("publication").filter({ hasText: tt }).getByText("Scheduled · as draft")).toBeVisible()
  await shot(page, "tiktok-scheduled-as-draft-1440")
  await page.setViewportSize({ width: 390, height: 900 })
  await shot(page, "tiktok-scheduled-as-draft-390")
  await page.setViewportSize({ width: 1440, height: 1000 })

  // Back to a direct post: the privacy the person chose is still there.
  await choose(page, row(page, post.id), "Publish on TikTok instead")
  await expect.poll(async () => (await copyOf(request, post.id, ttId)).sendsAsDraft).toBe(false)
  expect((await postOf(request, post.id)).variants.find((v) => v.channelId === ttId)!.tiktok).toMatchObject({ mode: "direct", privacy: "SELF_ONLY" })
  await expect(row(page, post.id).getByTestId("publication").filter({ hasText: tt })).not.toContainText("as draft")

  // Draft again, then its time comes.
  await choose(page, row(page, post.id), "Send to TikTok as a draft")
  await expect.poll(async () => (await copyOf(request, post.id, ttId)).sendsAsDraft).toBe(true)
  await tick(request, due + 1000)
  const sent = await untilState(request, (await copyOf(request, post.id, ttId)).id, ["published"], 30_000)
  expect(sent.inbox).toBe(true)
  await untilState(request, (await copyOf(request, post.id, otherId)).id, ["published"], 30_000)
  expect((await fakePostsOf(request, tt, TikTokPost)).map((p) => p.mode)).toEqual(["inbox"])
  expect(await fakePosts(request, other)).toHaveLength(1)

  await page.goto("/history")
  const item = page.getByTestId("post-block").filter({ hasText: `Half a draft ${tt}` })
  await expect(item).toContainText("1 published · 1 sent as draft")
  await expect(item.locator("[data-testid=publication][data-state=published]").filter({ hasText: tt }).last()).toContainText("Sent as draft")
  await shot(page, "tiktok-sent-as-draft-1440")
  await page.setViewportSize({ width: 390, height: 900 })
  await page.reload()
  await expect(item).toContainText("1 published · 1 sent as draft")
  await shot(page, "tiktok-sent-as-draft-390")
})

test("a TikTok account without video.upload is offered the draft disabled, with the reason", async ({ page, request }) => {
  const handle = unique("draft-noscope")
  await fakeFor(request, handle, { scopes: "user.info.basic,video.publish" })
  const channelId = await connectVia(request, "tiktok", handle)
  const post = await scheduled(request, `No upload scope ${handle}`, later(120), [{ id: channelId, network: "tiktok" }])

  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto("/agenda")
  const menu = await menuOf(page, row(page, post.id))
  const entry = menu.getByRole("menuitem", { name: /Send to TikTok as a draft/ })
  await expect(entry).toBeDisabled()
  await expect(entry).toContainText(TIKTOK_INBOX_UNAVAILABLE_SHORT)
  await shot(page, "tiktok-no-scope-menu-390")
  expect((await copyOf(request, post.id, channelId)).sendsAsDraft).toBe(false)
})

test("Upload to YouTube as private uploads it private at its time and reads Private on YouTube; the way back uploads it public", async ({ page, request }) => {
  const [first, second] = [unique("draft-yt"), unique("draft-yt-back")]
  const [firstId, secondId] = [await connectVia(request, "youtube", first), await connectVia(request, "youtube", second)]
  const due = later(120)
  const kept = await scheduled(request, `Private first ${first}`, due, [{ id: firstId, network: "youtube" }])
  const back = await scheduled(request, `Public again ${second}`, due, [{ id: secondId, network: "youtube" }])

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto("/agenda")
  const menu = await menuOf(page, row(page, kept.id))
  await shot(page, "youtube-menu-1440")
  await menu.getByRole("menuitem", { name: "Upload to YouTube as private" }).click()
  await expect.poll(async () => (await copyOf(request, kept.id, firstId)).sendsAsDraft).toBe(true)
  await expect(row(page, kept.id).getByTestId("state-chip")).toHaveText("Scheduled · private")
  await shot(page, "youtube-scheduled-private-1440")
  await page.setViewportSize({ width: 390, height: 900 })
  await shot(page, "youtube-scheduled-private-390")
  await page.setViewportSize({ width: 1440, height: 1000 })

  await choose(page, row(page, back.id), "Upload to YouTube as private")
  await expect.poll(async () => (await copyOf(request, back.id, secondId)).sendsAsDraft).toBe(true)
  await expect(row(page, back.id).getByTestId("state-chip")).toHaveText("Scheduled · private")
  await choose(page, row(page, back.id), "Publish on YouTube as public")
  await expect.poll(async () => (await copyOf(request, back.id, secondId)).sendsAsDraft).toBe(false)

  await tick(request, due + 1000)
  await untilState(request, (await copyOf(request, kept.id, firstId)).id, ["published"], 60_000)
  await untilState(request, (await copyOf(request, back.id, secondId)).id, ["published"], 60_000)
  expect((await fakePostsOf(request, first, YouTubeVideo)).map((v) => v.privacy)).toEqual(["private"])
  expect((await fakePostsOf(request, second, YouTubeVideo)).map((v) => v.privacy)).toEqual(["public"])

  await page.goto("/history")
  const item = page.getByTestId("post-block").filter({ hasText: `Private first ${first}` })
  await expect(item.getByTestId("post-summary")).toHaveText("Private on YouTube")
  await expect(item.getByText("Published")).toHaveCount(0)
  await shot(page, "youtube-private-history-1440")
  await page.setViewportSize({ width: 390, height: 900 })
  await page.reload()
  await expect(item.getByTestId("post-summary")).toHaveText("Private on YouTube")
  await shot(page, "youtube-private-history-390")
})

/** The composer's own words for a copy that goes as a draft, from a post with one video and these accounts added in the page. */
const composeWith = async (page: Page, request: APIRequestContext, body: string, ...handles: Array<string>) => {
  const post = await createPost(request, body, [{ assetId: await clip(request), alt: "A test pattern" }])
  await page.goto(`/posts/${post.id}`)
  await addAccounts(page, ...handles)
}

const chipOf = (page: Page, handle: string) => page.getByTestId("to-row").locator("span.t-meta").filter({ hasText: handle }).first()

test("a composer with one TikTok account says it goes as a draft on the chip, the tab, above the send control and on the button", async ({ page, request }) => {
  const handle = unique("draft-compose-tt")
  await connectVia(request, "tiktok", handle)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await composeWith(page, request, `One draft ${handle}`, handle)

  // Direct posting first: nothing says draft.
  const chip = page.getByTestId("to-row").getByTestId("draft-mark")
  await expect(chip).toHaveCount(0)
  await expect(page.getByTestId("draft-line")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Post now", exact: true })).toBeVisible()

  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  await page.getByTestId("tiktok-settings").getByRole("radio", { name: "Send to your TikTok inbox as a draft" }).check()
  // The shared view (the Shared tab), not the account's own: this is where a person looks.
  await page.getByRole("tab", { name: "Shared" }).click()

  await expect(page.getByTestId("to-row").getByTestId("draft-mark")).toHaveText("Draft")
  await expect(page.getByRole("tablist", { name: "Versions" }).getByTestId("draft-mark")).toHaveText("Draft")
  await expect(page.getByTestId("draft-line")).toHaveText(`@${handle} gets this as a TikTok draft`)
  await expect(page.getByRole("button", { name: "Send draft now", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Post now", exact: true })).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}composer-one-tiktok-draft-1440.png`, fullPage: true })

  await page.getByRole("button", { name: "In 1 hour" }).click()
  await expect(page.getByRole("button", { name: /^Schedule draft · / })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}composer-one-tiktok-scheduled-draft-1440.png`, fullPage: true })

  await page.setViewportSize({ width: 390, height: 900 })
  await expect(page.getByTestId("draft-line")).toBeVisible()
  const toRow = page.getByTestId("to-row")

  if (!(await toRow.getByTestId("draft-mark").isVisible())) await expect(toRow.getByRole("button", { name: "1 more account" })).toBeVisible()

  await expect(page.getByRole("button", { name: /^Schedule draft · / })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}composer-one-tiktok-scheduled-draft-390.png` })

  // The marker follows the choice: back to a direct post, it goes.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  await page.getByTestId("tiktok-settings").getByRole("radio", { name: "Post to your profile" }).check()
  await expect(page.getByTestId("draft-mark")).toHaveCount(0)
  await expect(page.getByTestId("draft-line")).toHaveCount(0)
})

test("a mixed composer marks only the chips and tabs that go as drafts and counts them above the send control", async ({ page, request }) => {
  const [tt, yt, plain] = [unique("draft-mix-tt"), unique("draft-mix-yt"), unique("draft-mix-fake")]
  await connectVia(request, "tiktok", tt)
  await connectVia(request, "youtube", yt)
  await connectFake(request, plain)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await composeWith(page, request, `Mixed drafts ${tt}`, tt, yt, plain)

  await page.getByRole("tab", { name: new RegExp(tt) }).click()
  await page.getByTestId("tiktok-settings").getByRole("radio", { name: "Send to your TikTok inbox as a draft" }).check()
  await page.getByRole("tab", { name: "Shared" }).click()
  await expect(page.getByTestId("draft-line")).toHaveText(`1 of 3 accounts get a draft: @${tt} on TikTok`)

  await page.getByRole("tab", { name: new RegExp(yt) }).click()
  await page.getByRole("combobox", { name: "Who can see this YouTube Short" }).first().selectOption("private")
  await page.getByRole("tab", { name: "Shared" }).click()
  await expect(page.getByTestId("draft-line")).toHaveText(`2 of 3 accounts get a draft: @${tt} on TikTok, @${yt} on YouTube (private)`)

  // The marker sits on the two draft chips and tabs, not on the plain account's.
  await expect(page.getByTestId("to-row").getByTestId("draft-mark")).toHaveCount(2)
  await expect(page.getByRole("tablist", { name: "Versions" }).getByTestId("draft-mark")).toHaveCount(2)
  await expect(page.getByRole("tab", { name: new RegExp(plain) }).getByTestId("draft-mark")).toHaveCount(0)
  await expect(chipOf(page, plain).getByTestId("draft-mark")).toHaveCount(0)
  // A plain account still posts, so the control does not call the whole post a draft.
  await expect(page.getByRole("button", { name: "Post now", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Send draft now" })).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}composer-mixed-drafts-1440.png`, fullPage: true })

  await page.setViewportSize({ width: 390, height: 900 })
  await expect(page.getByTestId("draft-line")).toBeVisible()
  await page.screenshot({ path: `${SHOTS}composer-mixed-drafts-390.png` })
})
