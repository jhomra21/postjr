/**
 * Failure modes this spec guards against:
 * - slash inside URLs, words, or an @mention opens the menu
 * - an unrecognized slash command leaves Enter available for a newline
 * - a copy-tab textarea accidentally triggers composer commands
 * - commands remain in the saved body or Escape removes typed text
 * - schedules use UTC, accept invalid or past input, or disagree with PublishButton
 * - account and group commands skip selection, reconnect rules, or copy-tab routing
 * - attach, note, draft, and publish-now commands do not invoke their real composer actions
 * - the scrolling composer dock clips the menu, cutting off its top row
 * - a long handle and its detail run into each other or past the menu's edge
 * - with a long text the menu is pinned to the top of the whole text box and ends up off screen, instead of by the caret line
 * - Tab leaves the text box and the menu stays open over the next control
 * - a reply card ignores slash commands, or a command typed in it edits or leaves its text in the post's body
 * - a reply is offered /note, which would attach a post-level note from a card that cannot hold one
 * - a command run from a reply leaves the typed command in the reply, jumps the cursor to the post's card, or saves it
 */
import { mkdir } from "node:fs/promises"
import { addAccounts, customizeFor, connectFake, designShot, expect, json, workspaceState, settled, test, unique } from "../support.ts"
import { Post, Group } from "../../packages/domain/src/api.ts"

test.beforeEach(async () => mkdir("../docs/design/round-2/built/slash", { recursive: true }))

test("slash commands search and add accounts, then keep command text out of the post", async ({ page, request }) => {
  const handle = unique("slash-account")
  const channel = await connectFake(request, handle)
  const second = await connectFake(request, `${handle}-second`)
  await page.goto("/compose")
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("Keep this")
  await text.pressSequentially(` /to ${handle}`)
  await expect(page.getByRole("listbox", { name: "Composer commands" })).toBeVisible()
  await expect(page.getByRole("option")).toHaveCount(2)

  // A clipped row is not what the page shows at its own top edge: the dock (or whatever clips it) is.
  await expect.poll(() => page.getByRole("option").evaluateAll((rows) => rows.every((el) => {
    const r = el.getBoundingClientRect()

    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 2))
  }))).toBe(true)

  await designShot(page, "slash", "menu-two-accounts.png")
  await page.keyboard.press("ArrowUp")
  await page.keyboard.press("Space")
  await expect(page.getByRole("option").filter({ hasText: handle }).first()).toHaveAttribute("aria-selected", "true")
  await designShot(page, "slash", "ticked-rows.png")
  await page.keyboard.press("Shift+ArrowDown")
  await page.keyboard.press("Enter")
  const to = page.getByTestId("to-row")
  await expect(to.locator("[data-recipient-chip]").getByText(handle, { exact: true })).toHaveCount(1)
  await expect(to.locator("[data-recipient-chip]").getByText(`${handle}-second`, { exact: true })).toHaveCount(1)
  await expect(to.getByRole("button", { name: /^\d+ more accounts?$/ })).toBeVisible()
  await expect(text).toHaveValue("Keep this ")
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  const id = new URL(page.url()).pathname.split("/").at(-1)!
  const saved = await json(await request.get(`/v1/posts/${id}`), Post)
  expect(saved.body).toBe("Keep this ")
  expect(saved.channelIds).toEqual([channel.id, second.id])
})

test("on a phone a long handle is cut short and its detail keeps its place", async ({ browser, baseURL, request }) => {
  const long = unique("bartholomew.fitzgerald@very.long.instance.social")
  await connectFake(request, long)
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 360, height: 800 } })
  const page = await context.newPage()
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("/to ")
  const menu = page.getByRole("listbox", { name: "Composer commands" })
  await expect(menu).toBeVisible()
  const row = menu.getByRole("option").filter({ hasText: long })
  await expect(row).toHaveCount(1)
  await settled(menu)
  const menuWidth = await menu.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, children: [...el.querySelectorAll("[role=option]")].map((child) => ({ scroll: child.scrollWidth, client: child.clientWidth, text: child.textContent, rect: child.getBoundingClientRect().toJSON(), style: getComputedStyle(child).cssText })) }))
  expect(menuWidth.scroll <= menuWidth.client, JSON.stringify(menuWidth)).toBe(true)

  const edges = await row.evaluate((el) => {
    const [label, detail] = [...el.querySelectorAll(":scope > span")].slice(-2).map((span) => span.getBoundingClientRect())

    return { label: label!.right, detailStart: detail!.left, detailEnd: detail!.right, row: el.getBoundingClientRect().right }
  })

  expect(edges.label).toBeLessThanOrEqual(edges.detailStart)
  expect(edges.detailEnd).toBeLessThanOrEqual(edges.row)
  await page.screenshot({ path: "results/round3-compose/slash-long-360.png" })
  await context.close()
})

test("with a long text the menu sits by the caret line, inside the screen", async ({ page, request }) => {
  await connectFake(request, unique("slash-tall"))
  await page.setViewportSize({ width: 1024, height: 420 })
  await page.goto("/compose")
  const text = page.getByLabel("Text", { exact: true })
  await text.fill(`${Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join("\n")}\n`)
  await text.pressSequentially("/")
  const menu = page.getByRole("listbox", { name: "Composer commands" })
  await expect(menu).toBeVisible()
  await settled(menu)
  const [box, field] = [(await menu.boundingBox())!, (await text.boundingBox())!]
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(420)
  // The caret is on the last line, far below the text box's top edge, which is off screen.
  expect(Math.abs(box.y + box.height - (field.y + field.height))).toBeLessThan(80)
  await page.screenshot({ path: "results/round3-compose/slash-long-text-1024x420.png" })
})

test("slash commands work in a reply card and keep their text out of it", async ({ page, request }) => {
  const handle = unique("slash-reply")
  const channel = await connectFake(request, handle)
  await page.goto("/compose")
  const body = page.getByLabel("Text", { exact: true })
  await body.fill("First post")
  await page.getByRole("button", { name: "Add reply" }).click()
  const reply = page.getByLabel("Reply 1", { exact: true })
  await reply.pressSequentially("Reply words /to " + handle)
  await expect(page.getByRole("listbox", { name: "Composer commands" })).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(page.getByTestId("to-row").getByText(handle).first()).toBeVisible()
  await expect(reply).toHaveValue("Reply words ")
  await expect(reply).toBeFocused()
  await expect(body).toHaveValue("First post")

  // A note belongs to the post, so a reply is not offered /note and typing it does nothing.
  await reply.pressSequentially("/")
  await expect(page.getByRole("option", { name: "/reply" })).toBeVisible()
  await expect(page.getByRole("option", { name: "/note" })).toHaveCount(0)
  await reply.pressSequentially("note")
  await expect(page.getByRole("listbox", { name: "Composer commands" })).toHaveCount(0)
  await expect(page.getByTestId("note-tile")).toHaveCount(0)
  await reply.fill("Reply words ")
  await body.press("End")
  await body.pressSequentially(" /")
  await expect(page.getByRole("option", { name: "/note" })).toBeVisible()
  await page.keyboard.press("Escape")
  await body.fill("First post")
  await reply.focus()

  await reply.pressSequentially("/reply")
  await page.keyboard.press("Enter")
  await expect(page.getByTestId("thread-part")).toHaveCount(2)
  await expect(reply).toHaveValue("Reply words ")

  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  const saved = await json(await request.get(`/v1/posts/${new URL(page.url()).pathname.split("/").at(-1)!}`), Post)
  expect(saved.body).toBe("First post")
  expect(saved.thread.map((part) => part.body)).toEqual(["Reply words ", ""])
  expect(saved.channelIds).toEqual([channel.id])
  expect(saved.notes).toHaveLength(0)
})

test("the menu closes when focus leaves the text box", async ({ page }) => {
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("/")
  await expect(page.getByRole("listbox", { name: "Composer commands" })).toBeVisible()
  await page.keyboard.press("Tab")
  await expect(page.getByRole("button", { name: "Attach media" })).toBeFocused()
  await expect(page.getByRole("listbox", { name: "Composer commands" })).toHaveCount(0)
})

test("slash activates only at whitespace, Escape preserves text, and command modes apply", async ({ page, request }) => {
  const handle = unique("slash-actions")
  await connectFake(request, handle)
  const otherHandle = unique("slash-actions-other")
  await connectFake(request, otherHandle)
  const groupName = unique("slash-group")
  const groupMember = await connectFake(request, unique("slash-group-member"))
  const groupResponse = await request.post("/v1/groups", { data: { name: groupName, publishTarget: true, channelIds: [groupMember.id] } })
  const group = await json(groupResponse, Group)
  expect(group.name).toBe(groupName)
  await page.goto("/compose")
  await addAccounts(page, handle, otherHandle)
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("https://a/b and/or @name")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await text.fill("check /r/programming")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await page.keyboard.press("Enter")
  await expect(text).toHaveValue("check /r/programming\n")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await text.fill("/usr/bin")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await text.fill("/now later")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await text.fill("/to ")
  await expect(page.getByRole("listbox")).toBeVisible()
  await page.keyboard.press("Space")
  await expect(text).toHaveValue("/to  ")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Space")
  await expect(page.getByRole("option").filter({ hasText: otherHandle })).toHaveAttribute("aria-selected", "true")
  await expect(text).toHaveValue("/to  ")
  await page.keyboard.press("Escape")
  await text.fill("https://a/b and/or @name")
  await text.pressSequentially(" /to")
  await expect(page.getByRole("listbox")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(text).toHaveValue("https://a/b and/or @name /to")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await text.fill("/")
  await page.keyboard.type("now")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: "Post now", exact: true })).toBeVisible()
  await expect(text).toHaveValue("")

  await text.fill("/schedule tomorrow 9am")
  await designShot(page, "slash", "schedule-preview.png")
  await page.keyboard.press("Enter")
  await expect(page.getByTestId("send-time")).toContainText("09:00")
  await text.fill("/schedule not-a-time")
  await expect(page.getByRole("option").filter({ hasText: "Use a time" })).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(text).toHaveValue("/schedule not-a-time\n")
  await expect(page.getByRole("listbox")).toHaveCount(0)

  await text.fill("Draft body /draft")
  await page.keyboard.press("Enter")
  await expect(page.getByText("Draft saved")).toBeVisible()
  await expect(text).toHaveValue("Draft body ")

  const chooser = page.waitForEvent("filechooser")
  await text.fill("/attach")
  await page.keyboard.press("Enter")
  await chooser

  await text.fill("/note")
  await page.keyboard.press("Enter")
  await expect(page.getByLabel("Text of note.txt")).toBeFocused()
  await page.getByLabel("Text", { exact: true }).fill("/copy slash")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("tab", { name: new RegExp(handle) })).toHaveAttribute("aria-selected", "true")
  // /copy only picks the account's tab; its text stays the shared text until "Customize text".
  await expect(page.getByText("Posts the shared text and media.")).toBeVisible()
  await page.getByRole("tab", { name: "Shared" }).click()

  await text.fill("/")
  await page.keyboard.press("Backspace")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(text).toHaveValue("")

  await customizeFor(page, new RegExp(handle))
  const accountCopy = page.getByRole("tabpanel").getByLabel(new RegExp(`^Text for .*${handle}`))
  await accountCopy.fill("/now")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(accountCopy).toHaveValue("/now")

  await page.getByRole("tab", { name: "Shared" }).click()
  await text.fill(`/group ${groupName}`)
  await page.keyboard.press("Enter")
  // The row shows a chip for each of up to six accounts; the group's member is the third.
  await expect(page.getByTestId("to-row").locator("[data-recipient-chip]").getByText(groupMember.handle, { exact: true })).toHaveCount(1)
})
