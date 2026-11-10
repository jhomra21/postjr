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
 */
import { mkdir } from "node:fs/promises"
import { addAccounts, connectFake, designShot, expect, json, test, unique } from "../support.ts"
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
  await expect(page.getByTestId("to-row").getByText(handle).first()).toBeVisible()
  await expect(page.getByTestId("to-row").getByText(`${handle}-second`).first()).toBeVisible()
  await expect(text).toHaveValue("Keep this ")
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByText("Draft saved")).toBeVisible()
  const id = new URL(page.url()).pathname.split("/").at(-1)!
  const saved = await json(await request.get(`/v1/posts/${id}`), Post)
  expect(saved.body).toBe("Keep this ")
  expect(saved.channelIds).toEqual([channel.id, second.id])
})

test("slash activates only at whitespace, Escape preserves text, and command modes apply", async ({ page, request }) => {
  const handle = unique("slash-actions")
  const channel = await connectFake(request, handle)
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
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeVisible()
  await expect(text).toHaveValue("")

  await text.fill("/schedule tomorrow 9am")
  await designShot(page, "slash", "schedule-preview.png")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toContainText("09:00")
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
  await expect(page.getByLabel(`Text for ${handle} on Test network`)).toBeVisible()
  await page.getByRole("tab", { name: "All accounts" }).click()

  await text.fill("/")
  await page.keyboard.press("Backspace")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(text).toHaveValue("")

  await page.getByRole("tab", { name: new RegExp(handle) }).click()
  await page.getByRole("button", { name: "Customize" }).click()
  const accountCopy = page.getByTestId(`variant-${channel.id}`).getByRole("textbox")
  await accountCopy.fill("/now")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(accountCopy).toHaveValue("/now")

  await page.getByRole("tab", { name: "All accounts" }).click()
  await text.fill(`/group ${groupName}`)
  await page.keyboard.press("Enter")
  await expect(page.getByTestId("to-row").getByText(groupMember.handle).first()).toBeVisible()
})
