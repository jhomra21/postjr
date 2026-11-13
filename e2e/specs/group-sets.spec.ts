/**
 * Groups that carry starting content: optional text, and an own text for some members. Choosing the group in the
 * composer fills a draft that has no text yet; a draft with text keeps it and is offered the group's text.
 *
 * Failure modes guarded against:
 * - a starting text for a channel that is not a member is stored, or kept after the member leaves
 * - an edit that does not name the starting text clears it, or null does not clear it
 * - the Manage group dialog does not save the starting text, or one account's text replaces another's
 * - two fields left in quick succession send the second edit on the revision the first made stale (409)
 * - choosing a group overwrites words already typed, or an own text of an account
 * - choosing a group on an empty draft leaves it empty, or the accounts' own texts missing
 * - a group without starting text offers a text, or an offer outlives its use
 * - the filled draft is not saved: the starting text is on screen but not in the post
 */
import { Schema } from "effect"
import { mkdir } from "node:fs/promises"
import { Group, Post } from "../../packages/domain/src/api.ts"
import { connectFake, expect, json, test, unique, type Page } from "../support.ts"

const SHOTS = "results/group-sets"

test.beforeAll(async () => mkdir(SHOTS, { recursive: true }))

const pickGroup = async (page: Page, name: string) => {
  const menu = page.getByRole("dialog", { name: "Accounts and groups" })

  if (!(await menu.isVisible())) await page.getByRole("button", { name: /Choose accounts|Add recipient/ }).click()
  await menu.getByRole("checkbox", { name: `Group: ${name}` }).check()
  await page.keyboard.press("Escape")
}

test("a group stores starting text for itself and for its members only", async ({ request }) => {
  const [a, b, outsider] = await Promise.all([connectFake(request, unique("gs-a")), connectFake(request, unique("gs-b")), connectFake(request, unique("gs-o"))])
  const created = await request.post("/v1/groups", { data: { name: unique("Launch"), channelIds: [a.id, b.id], startingText: "Launch day!", startingVariants: [{ channelId: b.id, body: "Launch day, B edition" }] } })
  expect(created.ok(), await created.text()).toBe(true)
  const group = await json(created, Group)
  expect(group).toMatchObject({ startingText: "Launch day!", startingVariants: [{ channelId: b.id, body: "Launch day, B edition" }], revision: 1 })

  // Only members have their own text.
  const refused = await request.patch(`/v1/groups/${group.id}`, { data: { startingVariants: [{ channelId: outsider.id, body: "Nope" }] } })
  expect(refused.status()).toBe(422)
  expect((await refused.json()).problems).toEqual({ [outsider.id]: ["Not a member of this group."] })

  // An edit that does not name the text keeps it; null clears the shared one only.
  const renamed = await json(await request.patch(`/v1/groups/${group.id}`, { data: { name: `${group.name} 2` } }), Group)
  expect(renamed).toMatchObject({ startingText: "Launch day!", startingVariants: group.startingVariants })
  const cleared = await json(await request.patch(`/v1/groups/${group.id}`, { data: { startingText: null } }), Group)
  expect(cleared).toMatchObject({ startingText: null, startingVariants: group.startingVariants })

  // A member that leaves takes its own text with it.
  const left = await json(await request.patch(`/v1/groups/${group.id}`, { data: { channelIds: [a.id] } }), Group)
  expect(left.startingVariants).toEqual([])
  await test.info().attach("group-starting.json", { body: JSON.stringify({ group, cleared, left }, null, 2), contentType: "application/json" })

  const plain = await json(await request.post("/v1/groups", { data: { name: unique("Plain") } }), Group)
  expect(plain).toMatchObject({ startingText: null, startingVariants: [] })
})

test("Manage group saves the starting text, and choosing the group fills an empty draft but never typed words", async ({ page, request }) => {
  const a = unique("gsui-a")
  const b = unique("gsui-b")
  const [first, second] = [await connectFake(request, a), await connectFake(request, b)]
  const name = unique("Launch crew")
  const group = await json(await request.post("/v1/groups", { data: { name, publishTarget: true, channelIds: [first.id, second.id] } }), Group)

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/accounts")
  await page.getByRole("button", { name: `Manage group ${name}` }).click()
  const dialog = page.getByRole("dialog", { name: `Manage group ${name}` })
  const shared = dialog.getByRole("textbox", { name: `Starting text for ${name}` })
  await shared.fill("We launch today. Come and see.")
  await shared.blur()
  const savedGroup = async () => (await json(await request.get("/v1/groups"), Schema.Array(Group))).find((g) => g.id === group.id)
  await expect.poll(async () => (await savedGroup())?.startingText).toBe("We launch today. Come and see.")
  const own = dialog.getByRole("textbox", { name: new RegExp(`${name} starting text for .*${b}`) })
  await own.fill("Launch day for the B crowd.")
  await own.blur()
  await expect.poll(async () => (await savedGroup())?.startingVariants).toEqual([{ channelId: second.id, body: "Launch day for the B crowd." }])
  const saved = (await savedGroup())!
  expect(saved.startingText).toBe("We launch today. Come and see.")
  await page.screenshot({ path: `${SHOTS}/manage-group-1440.png` })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: `${SHOTS}/manage-group-390.png` })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press("Escape")

  // An empty draft: choosing the group brings the accounts, the text and the second account's own text.
  await page.goto("/compose")
  await pickGroup(page, name)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).toHaveValue("We launch today. Come and see.")
  await expect(page.getByRole("button", { name: `Remove ${a}` })).toBeVisible()
  await expect(page.getByTestId("group-starting-offer")).toHaveCount(0)
  await expect(page.getByRole("tab", { name: new RegExp(b) })).toContainText("Custom copy")
  await page.getByRole("tab", { name: new RegExp(b) }).click()
  await expect(page.getByTestId("variant-" + second.id).getByRole("textbox", { name: new RegExp(`Text for ${b}`) })).toHaveValue("Launch day for the B crowd.")
  await page.screenshot({ path: `${SHOTS}/filled-1440.png` })
  await expect(page.getByTestId("save-state")).toHaveText("All changes saved")
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  const post = await json(await request.get(`/v1/posts/${new URL(page.url()).pathname.split("/").pop()}`), Post)
  expect(post.body).toBe("We launch today. Come and see.")
  expect(post.variants).toEqual([{ channelId: second.id, body: "Launch day for the B crowd." }])

  // Typed words stay. The group's text waits as an action.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("My own words")
  await pickGroup(page, name)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("My own words")
  const offer = page.getByTestId("group-starting-offer")
  await expect(offer).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/offer-390.png`, fullPage: true })
  await offer.getByRole("button", { name: "Use group's starting text" }).click()
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("We launch today. Come and see.")
  await expect(offer).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/used-390.png`, fullPage: true })

  // A group with no starting text changes nothing and offers nothing.
  const plainName = unique("No text")
  await request.post("/v1/groups", { data: { name: plainName, publishTarget: true, channelIds: [first.id] } })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Typed first")
  await pickGroup(page, plainName)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("Typed first")
  await expect(page.getByTestId("group-starting-offer")).toHaveCount(0)
})
