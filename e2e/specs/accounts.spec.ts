/**
 * The Accounts page: the Add account Sheet, where Reconnect sits, the
 * Disconnect confirmation and the group cards. Every test signs in as a new
 * user, so the page holds only what the test made.
 *
 * Failure modes guarded against:
 * - the Sheet opens on the last network's form instead of the list, or stays open after the account is connected
 * - an OAuth network's own step lacks its note, or Back does not return to the list
 * - Reconnect is a card button on a healthy account, or missing from a broken one; a healthy account cannot reconnect at all
 * - the menu lacks Check or Disconnect
 * - a broken account does not say how many scheduled copies will not go out
 * - the Disconnect dialog counts or names another account's copies, lists a cancelled one, or says nothing when nothing is scheduled
 * - disconnecting leaves the named copies scheduled, or cancels another account's
 * - a group card shows the wrong members, Edit members or the switch does not save, or Delete leaves the card
 * - on a phone the page runs past the screen edge
 */
import { Schema } from "effect"
import { readFileSync } from "node:fs"
import { Channel, Group, Media } from "../../packages/domain/src/api.ts"
import { connectFake, ConsentUrl, createPost, expect, fakeFor, freshUser, json, later, publication, schedule, settled, test, unique, type APIRequestContext, type Page } from "../support.ts"

const CLIP = readFileSync(new URL("../fixtures/clip.mp4", import.meta.url))

const connectTikTok = async (request: APIRequestContext, handle: string) => {
  const start = await request.post("/v1/channels/oauth/tiktok/connect")
  expect(start.ok(), await start.text()).toBe(true)
  const consent = new URL((await json(start, ConsentUrl)).url)
  consent.searchParams.set("__handle", handle)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  const done = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })

  return new URL(done.headers().location!, "http://x").searchParams.get("connected")!
}

const scheduleVideo = async (request: APIRequestContext, channelId: string, body: string) => {
  const media = await request.post("/v1/media", { data: CLIP, headers: { "content-type": "video/mp4", "x-media-width": "640", "x-media-height": "360", "x-media-duration-ms": "3000" } })
  expect(media.ok(), await media.text()).toBe(true)
  const assetId = (await json(media, Media)).id

  const response = await request.post("/v1/posts", {
    data: { body, media: [{ assetId, alt: "A test pattern" }], variants: [{ channelId, body: null, tiktok: { privacy: "SELF_ONLY" } }], schedule: { channelIds: [channelId], dueAt: later() } },
  })

  expect(response.ok(), await response.text()).toBe(true)
}

const makeGroup = async (request: APIRequestContext, name: string, channelIds: Array<string>, publishTarget: boolean) => {
  const response = await request.post("/v1/groups", { data: { name, channelIds, publishTarget } })
  expect(response.ok(), await response.text()).toBe(true)

  return (await json(response, Group)).id
}

/** One test account, a healthy TikTok account, and a TikTok account that needs reconnecting with two copies waiting; two groups. */
const scenario = async (request: APIRequestContext) => {
  const [fakeHandle, healthy, aging] = [unique("acc-test"), unique("acc-ok"), unique("acc-old")]
  const testId = (await connectFake(request, fakeHandle)).id
  const healthyId = await connectTikTok(request, healthy)
  // A refresh token that lapses within days is what TikTok's six-month limit looks like; a check marks the account.
  await fakeFor(request, aging, { refreshTtlS: 3 * 24 * 60 * 60 })
  const agingId = await connectTikTok(request, aging)

  for (const body of ["Waiting one", "Waiting two"]) await scheduleVideo(request, agingId, `${body} ${aging}`)
  expect((await json(await request.post(`/v1/channels/${agingId}/check`), Channel)).status).toBe("needs_reconnect")
  await makeGroup(request, "Personal", [testId], true)
  await makeGroup(request, "Video", [healthyId, agingId], false)

  return { fakeHandle, healthy: `@${healthy}`, aging: `@${aging}` }
}

const row = (page: Page, handle: string) => page.getByTestId("channel").filter({ hasText: handle })

const menuOf = async (page: Page, handle: string) => {
  await row(page, handle).getByRole("button", { name: `More actions for ${handle}` }).click()

  return page.getByRole("dialog", { name: `Actions for ${handle}` })
}

test("Add account opens on the networks, connects the test network and closes; the next opening starts at the list", async ({ browser, baseURL }) => {
  const { context, page } = await freshUser(browser, baseURL!)
  await page.goto("/accounts")
  await expect(page.getByText("No accounts yet.")).toBeVisible()
  await page.getByRole("button", { name: "Add account" }).click()
  const sheet = page.getByRole("dialog", { name: "Add account" })
  await expect(sheet.getByRole("button", { name: "Bluesky", exact: true })).toBeVisible()

  // An OAuth network's step says what will happen; Back returns to the list.
  await sheet.getByRole("button", { name: "X", exact: true }).click()
  await expect(sheet).toContainText("X connects the account signed in on x.com in this browser.")
  await expect(sheet.getByRole("button", { name: "Continue to X" })).toBeVisible()
  await sheet.getByRole("button", { name: "Back" }).click()
  await expect(sheet.getByRole("button", { name: "Bluesky", exact: true })).toBeVisible()

  await sheet.getByRole("button", { name: "Test network", exact: true }).click()
  const handle = unique("sheet")
  await sheet.getByLabel("Test handle").fill(handle)
  await sheet.getByRole("button", { name: "Connect test channel" }).click()
  await expect(sheet).toBeHidden()
  await expect(row(page, handle)).toBeVisible()

  await page.getByRole("button", { name: "Add account" }).click()
  await expect(sheet.getByRole("button", { name: "Bluesky", exact: true })).toBeVisible()
  await expect(sheet.getByLabel("Test handle")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(sheet).toBeHidden()
  await context.close()
})

test("Reconnect is the card's button only for an account that needs it; a healthy account reconnects from its menu", async ({ browser, baseURL }) => {
  const { context, page, request } = await freshUser(browser, baseURL!)
  const { healthy, aging } = await scenario(request)
  await page.goto("/accounts")
  await expect(page.getByTestId("channel")).toHaveCount(3)
  // Exact: the sidebar notice reads "@<handle> needs reconnecting", and a random handle can end in 1.
  await expect(page.getByText("1 needs reconnecting", { exact: true })).toBeVisible()

  const broken = row(page, aging)
  await expect(broken.getByRole("button", { name: "Reconnect" })).toBeVisible()
  await expect(broken).toContainText("Needs reconnecting")
  await expect(broken).toContainText("2 scheduled copies will not go out.")
  await expect(row(page, healthy).getByRole("button", { name: "Reconnect" })).toHaveCount(0)

  const healthyMenu = await menuOf(page, healthy)
  await expect(healthyMenu.getByRole("button")).toHaveText(["Check", "Reconnect", "Disconnect"])
  await page.keyboard.press("Escape")
  const brokenMenu = await menuOf(page, aging)
  await expect(brokenMenu.getByRole("button")).toHaveText(["Check", "Disconnect"])
  await page.screenshot({ path: test.info().outputPath("accounts.png"), fullPage: true })
  await context.close()
})

test("Disconnect names the copies it will cancel, and only this account's scheduled ones", async ({ browser, baseURL }) => {
  const { context, page, request } = await freshUser(browser, baseURL!)
  const [mine, other, idle] = [unique("dis-a"), unique("dis-b"), unique("dis-c")]
  const [a, b] = [(await connectFake(request, mine)).id, (await connectFake(request, other)).id]
  await connectFake(request, idle)
  const copies = []

  for (const body of ["Goes at noon", "Goes at night"]) {
    const post = await createPost(request, `${body} ${mine}`)
    copies.push((await schedule(request, post.id, [a], later())).publications[0]!.id)
  }

  const theirs = await createPost(request, `Belongs to the other ${other}`)
  const theirCopy = (await schedule(request, theirs.id, [b], later())).publications[0]!.id
  const cancelled = await createPost(request, `Already cancelled ${mine}`)
  await schedule(request, cancelled.id, [a], later())
  expect((await request.post(`/v1/posts/${cancelled.id}/cancel`)).ok()).toBe(true)

  await page.goto("/accounts")
  await (await menuOf(page, mine)).getByRole("button", { name: "Disconnect" }).click()
  const dialog = page.getByRole("alertdialog", { name: `Disconnect ${mine} on Test network?` })
  await expect(dialog).toHaveAccessibleDescription("2 scheduled copies will be cancelled. J-Post forgets its sign-in.")
  const listed = dialog.getByTestId("cancelled-copy")
  await expect(listed).toHaveCount(2)
  await expect(listed.filter({ hasText: `Goes at noon ${mine}` })).toHaveCount(1)
  await expect(listed.filter({ hasText: `Goes at night ${mine}` })).toHaveCount(1)
  await expect(dialog).not.toContainText(other)
  await expect(dialog).not.toContainText("Already cancelled")
  await settled(dialog)
  await page.screenshot({ path: test.info().outputPath("disconnect-dialog.png") })

  await dialog.getByRole("button", { name: "Disconnect" }).click()
  await expect(row(page, mine)).toHaveCount(0)

  for (const id of copies) expect((await publication(request, id)).state).toBe("cancelled")
  expect((await publication(request, theirCopy)).state).toBe("scheduled")

  // Nothing scheduled: the dialog says so and lists nothing.
  await (await menuOf(page, idle)).getByRole("button", { name: "Disconnect" }).click()
  const quiet = page.getByRole("alertdialog", { name: `Disconnect ${idle} on Test network?` })
  await expect(quiet).toHaveAccessibleDescription("Nothing is scheduled for it. J-Post forgets its sign-in.")
  await expect(quiet.getByTestId("cancelled-copy")).toHaveCount(0)
  await quiet.getByRole("button", { name: "Keep" }).click()
  await expect(row(page, idle)).toBeVisible()
  await context.close()
})

test("a group is a card: members, Edit members and the Offered switch save, and Delete removes it", async ({ browser, baseURL }) => {
  const { context, page, request } = await freshUser(browser, baseURL!)
  const { fakeHandle, healthy, aging } = await scenario(request)
  await page.goto("/accounts")
  const groups = page.getByRole("region", { name: "Groups" })
  const video = groups.getByTestId("group").filter({ has: page.getByLabel("Group name: Video") })
  const personal = groups.getByTestId("group").filter({ has: page.getByLabel("Group name: Personal") })
  await expect(groups.getByTestId("group")).toHaveCount(2)
  await expect(video.getByTestId("group-members")).toHaveText(`${healthy}, ${aging}`)
  await expect(personal.getByTestId("group-members")).toHaveText(fakeHandle)
  await expect(personal.getByRole("switch", { name: "Offered when composing" })).toBeChecked()
  await expect(video.getByRole("switch", { name: "Offered when composing" })).not.toBeChecked()
  await page.screenshot({ path: test.info().outputPath("accounts-groups.png"), fullPage: true })

  const saved = async () => (await json(await request.get("/v1/groups"), Schema.Array(Group))).find((g) => g.name === "Video")!
  await video.getByRole("switch", { name: "Offered when composing" }).check()
  await expect.poll(async () => (await saved()).publishTarget).toBe(true)
  await video.getByRole("button", { name: "Edit members" }).click()
  await video.getByRole("checkbox", { name: new RegExp(`^Video: ${aging}`) }).uncheck()
  await expect.poll(async () => (await saved()).channelIds.length).toBe(1)
  await expect(video.getByTestId("group-members")).toHaveText(healthy)
  await page.screenshot({ path: test.info().outputPath("accounts-members.png"), fullPage: true })
  await page.keyboard.press("Escape")

  await video.getByRole("button", { name: "Delete group Video" }).click()
  await expect(groups.getByTestId("group")).toHaveCount(1)
  await context.close()
})

test("on a phone the accounts, groups and Sheet fit the screen", async ({ browser, baseURL }) => {
  const { context, page, request } = await freshUser(browser, baseURL!, { width: 390, height: 844 })
  await scenario(request)
  await page.goto("/accounts")
  await expect(page.getByTestId("channel")).toHaveCount(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("phone-accounts.png"), fullPage: true })
  await page.getByRole("button", { name: "Add account" }).click()
  // The Sheet slides in for 250 ms; its resting place is what has to fit.
  const sheet = page.getByRole("dialog", { name: "Add account" })
  await expect.poll(async () => ((await sheet.boundingBox())?.x ?? 0) + ((await sheet.boundingBox())?.width ?? 0)).toBeLessThanOrEqual(390)
  await settled(sheet)
  await page.screenshot({ path: test.info().outputPath("phone-add-account-networks.png") })
  await context.close()
})
