/**
 * Row and block actions, Select mode and its bulk bar, the Calendar's Filter
 * popover, "+" on a day, and the page keys (round 2, phase 5).
 *
 * Failure modes, listed before the checks were written:
 * - Retry sends a time or other accounts, so it moves the post's healthy copies or publishes later than now
 * - Retry overwrites or deletes the failed copy instead of keeping it as history
 * - the actions exist only on hover: a keyboard user cannot reach them, or the "…" menu does not open from Enter, move with the arrow keys or return focus on Escape
 * - on a touch screen (no hover) the actions stay hidden
 * - Move to sends the post's other copies as well as the block's, accepts a time that has passed (the API would publish it at once), or reaches the API without the dialog
 * - Cancel on a block leaves its copies scheduled
 * - the checkboxes show outside Select mode, the bar shows with nothing selected, or Done leaves the selection behind
 * - bulk schedule from the bar schedules only some of the selected drafts, or at another time
 * - the Filter popover keeps non-matches, a group does not tick its accounts, the count is wrong, or Clear leaves a limit on
 * - "+" prefills a day that has passed (the post would go out at once), opens Compose without the day's time, or Compose accepts a past time from the URL
 * - a page key fires while a field, dialog, menu or the command palette has the keyboard, or with Ctrl/Cmd/Alt held
 */
import { fileURLToPath } from "node:url"
import { Post } from "../../packages/domain/src/api.ts"
import { connectFake, createPost, expect, fake, fakeFor, fakePosts, json, keysFree, later, ownerState, publication, schedule, test, unique, untilState } from "../support.ts"
import type { APIRequestContext, Locator, Page } from "../support.ts"

const HOUR = 3_600_000
const pad = (n: number) => String(n).padStart(2, "0")

const dateKey = (ms: number) => {
  const d = new Date(ms)

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Local midnight of the day `days` after today. */
const dayStart = (days: number) => {
  const d = new Date()

  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

/** The UTC time of a local date and time such as "2030-06-01T09:30". */
const local = (value: string) => new Date(value).getTime()

const SHOTS = new URL("../../docs/design/round-2/built/phase-5/", import.meta.url)
const shot = (page: Page, name: string, fullPage = false) => page.screenshot({ path: fileURLToPath(new URL(name, SHOTS)), fullPage })

const block = (page: Page, postId: string) => page.locator(`[data-testid=calendar-post][data-post="${postId}"]`)
const day = (page: Page, ms: number) => page.locator(`[data-testid=calendar-day][data-date="${dateKey(ms)}"]`)
const actionsOf = (scope: Locator) => scope.getByRole("button", { name: /^Actions for/ })

/** The "…" button of a calendar block: it sits beside the draggable block, in the same wrapper. */
const blockActions = (page: Page, postId: string) => actionsOf(block(page, postId).locator(".."))
const scheduleRequest = (page: Page, postId: string) => page.waitForRequest((r) => new URL(r.url()).pathname === `/v1/posts/${postId}/schedule` && r.method() === "POST")

/** Limits the calendar to the given accounts through the Filter popover, then closes it. */
const onlyAccounts = async (page: Page, ...handles: Array<string>) => {
  await page.getByRole("button", { name: /^Filter/ }).click()

  for (const handle of handles) await page.getByRole("checkbox", { name: handle }).check()
  await page.keyboard.press("Escape")
}

/** A post whose copy on `handle` failed: the fake network rejects it, then goes back to accepting. */
const failedPost = async (request: APIRequestContext, text: string, handle: string, channelId: string) => {
  await fakeFor(request, handle, { publish: "reject" })
  const post = await createPost(request, text)
  const [copy] = (await schedule(request, post.id, [channelId])).publications
  await untilState(request, copy!.id, ["failed"])
  await fakeFor(request, handle, { publish: "ok" })

  return { postId: post.id, copyId: copy!.id }
}

const copiesOf = async (request: APIRequestContext, postId: string) => (await json(await request.get(`/v1/posts/${postId}`), Post)).publications

/** A retry names the failed accounts and no time: the API plans the new copy for now. */
const expectRetry = (body: { channelIds: Array<string>; dueAt?: number | null; at?: string }, channelIds: Array<string>) => {
  expect(body.channelIds).toEqual(channelIds)
  expect(body.dueAt ?? null).toBeNull()
  expect(body.at ?? null).toBeNull()
}

test.afterEach(async ({ request }) => fake(request, "ok"))

test("Retry plans a new copy now for that account only and keeps the failed one, from the Agenda and from a Calendar block", async ({ page, request }) => {
  const [a, b] = [unique("retry-a"), unique("retry-b")]
  const [chA, chB] = await Promise.all([connectFake(request, a), connectFake(request, b)])
  await fakeFor(request, a, { publish: "reject" })
  const post = await createPost(request, `Retry me ${a}`)
  const { publications } = await schedule(request, post.id, [chA.id, chB.id])
  const failedId = publications.find((p) => p.channelId === chA.id)!.id
  await untilState(request, failedId, ["failed"])
  await untilState(request, publications.find((p) => p.channelId === chB.id)!.id, ["published"])
  await fakeFor(request, a, { publish: "ok" })

  await page.goto("/agenda")
  const row = page.getByRole("region", { name: /Needs attention/ }).locator(`[data-testid=publication][data-handle="${a}"]`)
  await expect(row).toHaveAttribute("data-state", "failed")
  // Hidden until the row is hovered or holds focus; the keyboard reaches the same button.
  const actions = row.locator("[data-slot=row-actions]")
  await expect(actions).toHaveCSS("opacity", "0")
  await row.hover()
  await expect(actions).toHaveCSS("opacity", "1")
  await page.mouse.move(0, 0)
  await expect(actions).toHaveCSS("opacity", "0")
  await row.getByRole("button", { name: "Retry", exact: true }).focus()
  await expect(actions).toHaveCSS("opacity", "1")
  await shot(page, "agenda-row-actions.png")

  const sent = scheduleRequest(page, post.id)
  await page.keyboard.press("Enter")
  // Only the failed account, and no time: the API plans the new copy for now.
  expectRetry((await sent).postDataJSON(), [chA.id])
  await expect.poll(async () => (await copiesOf(request, post.id)).map((c) => `${c.channelId === chA.id ? "a" : "b"}:${c.state}`).sort(), { timeout: 20_000 }).toEqual(["a:failed", "a:published", "b:published"])
  expect((await publication(request, failedId)).state).toBe("failed")
  expect(await fakePosts(request, a)).toHaveLength(1)
  expect(await fakePosts(request, b)).toHaveLength(1)

  // The same from a failed block on the Calendar, through its menu.
  // An account of its own, so today's cell holds this one post and nothing hides behind "+N more".
  const c = unique("retry-c")
  const chC = await connectFake(request, c)
  const second = await failedPost(request, `Retry on the calendar ${c}`, c, chC.id)
  await page.goto("/calendar")
  await onlyAccounts(page, c)
  await expect(block(page, second.postId)).toHaveAttribute("data-state", "failed")
  const trigger = blockActions(page, second.postId)
  await trigger.click()
  const menu = page.getByRole("menu", { name: /^Actions for/ })
  await expect(menu.getByRole("menuitem")).toHaveText(["Open", "Retry", "Duplicate"])
  await shot(page, "calendar-block-menu-failed.png")
  const calendarSent = scheduleRequest(page, second.postId)
  await menu.getByRole("menuitem", { name: "Retry" }).click()
  expectRetry((await calendarSent).postDataJSON(), [chC.id])
  await expect.poll(async () => (await copiesOf(request, second.postId)).map((c) => c.state).sort(), { timeout: 20_000 }).toEqual(["failed", "published"])
  expect((await publication(request, second.copyId)).state).toBe("failed")
})

test("a block's menu opens from the keyboard, Move to moves only that block's copies and refuses a past time, Cancel cancels the post", async ({ page, request }) => {
  const [a, b] = [unique("menu-a"), unique("menu-b")]
  const [chA, chB] = await Promise.all([connectFake(request, a), connectFake(request, b)])
  const post = await createPost(request, `Moved from the menu ${a}`)
  const dueA = dayStart(1) + 9 * HOUR
  const dueB = dayStart(2) + 9 * HOUR
  const [copyA] = (await schedule(request, post.id, [chA.id], dueA)).publications
  const copyB = (await schedule(request, post.id, [chB.id], dueB)).publications.find((p) => p.channelId === chB.id)
  const cancelled = await createPost(request, `Cancelled from the menu ${a}`)
  const [copyC] = (await schedule(request, cancelled.id, [chA.id], dueA + HOUR)).publications

  await page.setViewportSize({ width: 1280, height: 1100 })
  await page.goto("/calendar")
  await onlyAccounts(page, a, b)
  const trigger = blockActions(page, post.id).first()
  await expect(block(page, post.id).first()).toBeVisible()
  const target = dayStart(3)

  // Enter opens the menu on its first item; the arrows move; Escape closes it and gives focus back.
  const menu = page.getByRole("menu", { name: /^Actions for/ })
  await trigger.focus()
  await page.keyboard.press("Enter")
  await expect(menu.getByRole("menuitem")).toHaveText(["Open", "Move to…", "Duplicate", "Cancel"])
  await expect(menu.getByRole("menuitem", { name: "Open" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitem", { name: "Move to…" })).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await page.keyboard.press("ArrowUp")
  await expect(menu.getByRole("menuitem", { name: "Cancel" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
  await expect(trigger).toBeFocused()

  await page.keyboard.press("Enter")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Move to" })
  await expect(dialog).toBeVisible()
  // A page key never fires from inside the dialog.
  await page.keyboard.press("n")
  await expect(page).toHaveURL(/\/calendar$/)

  let writes = 0
  page.on("request", (r) => void (r.url().includes("/schedule") && r.method() === "POST" && writes++))
  await dialog.getByLabel("New time").fill("2020-01-01T09:00")
  await dialog.getByRole("button", { name: "Move", exact: true }).click()
  await expect(dialog.getByRole("alert")).toContainText("already passed")
  expect(writes).toBe(0)

  const moved = `${dateKey(target)}T15:30`
  const sent = scheduleRequest(page, post.id)
  await dialog.getByLabel("New time").fill(moved)
  await dialog.getByRole("button", { name: "Move", exact: true }).click()
  // Only the copy of this block: the other account's copy is not in the request.
  expect((await sent).postDataJSON()).toEqual({ channelIds: [chA.id], dueAt: local(moved) })
  await expect(dialog).toBeHidden()
  await expect.poll(async () => (await copiesOf(request, post.id)).map((c) => `${c.channelId === chA.id ? "a" : "b"}:${c.state}:${c.dueAt}`).sort(), { timeout: 20_000 })
    .toEqual([`a:cancelled:${dueA}`, `a:scheduled:${local(moved)}`, `b:scheduled:${dueB}`])
  expect((await publication(request, copyB!.id)).state).toBe("scheduled")
  expect((await publication(request, copyA!.id)).state).toBe("cancelled")
  await shot(page, "calendar-rescheduled.png")

  // Cancel, by mouse, on the other post.
  await blockActions(page, cancelled.id).click()
  await menu.getByRole("menuitem", { name: "Cancel" }).click()
  await expect(block(page, cancelled.id)).toHaveCount(0)
  expect((await publication(request, copyC!.id)).state).toBe("cancelled")
})

test("Select mode shows the checkboxes, the bar appears with the first draft chosen, and Schedule selected plans every chosen draft at one time", async ({ page, request }) => {
  const marker = unique("bar")
  const target = unique("bar-target")
  const channel = await connectFake(request, target)
  const drafts = await Promise.all([1, 2].map((n) => createPost(request, `Bar draft ${n} ${marker}`)))
  const bar = page.getByRole("toolbar", { name: "Selected drafts" })

  await page.goto("/agenda")
  const list = page.getByRole("region", { name: "Drafts" })
  const checkbox = (n: number) => list.getByRole("checkbox", { name: `Select draft: Bar draft ${n} ${marker}` })
  await expect(list.getByText(`Bar draft 1 ${marker}`)).toBeVisible()
  await expect(list.getByRole("checkbox")).toHaveCount(0)
  await list.getByRole("button", { name: "Select" }).click()
  await expect(checkbox(1)).toBeVisible()
  await expect(bar).toHaveCount(0)
  await checkbox(1).check()
  await expect(bar).toContainText("1 selected")
  await bar.getByRole("button", { name: "Clear" }).click()
  await expect(bar).toHaveCount(0)
  await expect(checkbox(1)).not.toBeChecked()
  await expect(checkbox(2)).toBeVisible()

  await checkbox(1).check()
  await checkbox(2).check()
  await expect(bar).toContainText("2 selected")
  await shot(page, "agenda-select-bar.png")
  await bar.getByRole("button", { name: "Schedule selected" }).click()
  const sheet = page.getByRole("dialog", { name: "Schedule 2 drafts" })
  await sheet.getByRole("checkbox", { name: target }).check()
  const when = `${dateKey(dayStart(5))}T10:00`
  await sheet.getByLabel("Schedule selected at").fill(when)
  await shot(page, "agenda-schedule-sheet.png")
  await sheet.getByRole("button", { name: "Schedule 2" }).click()

  for (const draft of drafts) {
    await expect.poll(async () => (await copiesOf(request, draft.id)).map((c) => `${c.channelId}:${c.state}:${c.dueAt}`), { timeout: 20_000 }).toEqual([`${channel.id}:scheduled:${local(when)}`])
  }

  // The bar goes and so does Select mode: the drafts left the list, and Done is not needed.
  await expect(bar).toHaveCount(0)
  await expect(list.getByText(marker)).toHaveCount(0)
  await expect(list.getByRole("checkbox")).toHaveCount(0)

  // Done leaves Select mode and drops what was chosen.
  const extra = await createPost(request, `Bar draft 3 ${marker}`)
  await page.reload()
  await expect(list.getByText(`Bar draft 3 ${marker}`)).toBeVisible()
  await list.getByRole("button", { name: "Select" }).click()
  await list.getByRole("checkbox", { name: `Select draft: Bar draft 3 ${marker}` }).check()
  await expect(bar).toBeVisible()
  await list.getByRole("button", { name: "Done" }).click()
  await expect(bar).toHaveCount(0)
  await expect(list.getByRole("checkbox")).toHaveCount(0)
  expect((await request.get(`/v1/posts/${extra.id}`)).ok()).toBe(true)
})

test("the Filter popover limits the calendar by group, account and state, counts what is on, and Clear brings everything back", async ({ page, request }) => {
  const [a, b] = [unique("flt-a"), unique("flt-b")]
  const [chA, chB] = await Promise.all([connectFake(request, a), connectFake(request, b)])
  const group = unique("Only A")
  expect((await request.post("/v1/groups", { data: { name: group, publishTarget: true, channelIds: [chA.id] } })).ok()).toBe(true)
  const [one, two] = await Promise.all([createPost(request, `Filter one ${a}`), createPost(request, `Filter two ${a}`)])
  await schedule(request, one.id, [chA.id], dayStart(1) + 10 * HOUR)
  await schedule(request, two.id, [chB.id], dayStart(1) + 11 * HOUR)
  const failed = await failedPost(request, `Filter failed ${a}`, b, chB.id)

  // Tall enough for a cell to hold three posts, so none hides behind "+N more".
  await page.setViewportSize({ width: 1280, height: 1100 })
  await page.goto("/calendar")
  const filter = page.getByRole("button", { name: /^Filter/ })
  const count = page.getByTestId("filter-count")
  await expect(count).toHaveCount(0)
  await filter.click()
  const popover = page.getByRole("dialog", { name: "Filter calendar" })
  await popover.getByRole("checkbox", { name: a }).check()
  await popover.getByRole("checkbox", { name: b }).check()
  await expect(count).toHaveText("2")
  await shot(page, "calendar-filter.png")
  await page.keyboard.press("Escape")

  // Other specs share this calendar; with only these two accounts on, their posts do not crowd the cells.
  for (const id of [one.id, two.id, failed.postId]) await expect(block(page, id)).toBeVisible()

  await filter.click()
  await popover.getByRole("checkbox", { name: "Failed" }).check()
  await expect(count).toHaveText("3")
  await expect(block(page, failed.postId)).toBeVisible()
  await expect(block(page, one.id)).toHaveCount(0)
  await expect(block(page, two.id)).toHaveCount(0)
  await popover.getByRole("checkbox", { name: "Failed" }).uncheck()
  await popover.getByRole("checkbox", { name: "Scheduled" }).check()
  await expect(block(page, one.id)).toBeVisible()
  await expect(block(page, two.id)).toBeVisible()
  await expect(block(page, failed.postId)).toHaveCount(0)
  await popover.getByRole("checkbox", { name: "Scheduled" }).uncheck()
  await popover.getByRole("checkbox", { name: b }).uncheck()
  await expect(block(page, one.id)).toBeVisible()
  await expect(block(page, two.id)).toHaveCount(0)

  await popover.getByRole("button", { name: "Clear filter" }).click()
  await expect(count).toHaveCount(0)
  // A group ticks its accounts, and unticks them.
  await popover.getByRole("checkbox", { name: `Group: ${group}` }).check()
  await expect(popover.getByRole("checkbox", { name: a })).toBeChecked()
  await expect(popover.getByRole("checkbox", { name: b })).not.toBeChecked()
  await expect(count).toHaveText("1")
  await expect(block(page, one.id)).toBeVisible()
  await expect(block(page, two.id)).toHaveCount(0)
  await popover.getByRole("checkbox", { name: `Group: ${group}` }).uncheck()
  await expect(popover.getByRole("checkbox", { name: a })).not.toBeChecked()
  await expect(count).toHaveCount(0)
})

test("\"+\" on a day opens Compose with that day at 09:00, a day that has passed has none, and Compose ignores a past time in the URL", async ({ page, request }) => {
  await connectFake(request, unique("plus"))
  await page.goto("/calendar")
  await expect(page.getByTestId("calendar-month")).toBeVisible()
  const target = dayStart(3)

  if ((await day(page, target).count()) === 0) await page.getByRole("button", { name: "Next" }).click()
  const cell = day(page, target)
  const add = cell.getByTestId("calendar-add")
  await expect(add).toHaveCSS("opacity", "0")
  await cell.hover()
  await expect(add).toHaveCSS("opacity", "1")
  await shot(page, "calendar-add-day.png")
  await add.click()
  await expect(page).toHaveURL(/\/compose\?at=/)
  expect(new URL(page.url()).searchParams.get("at")).toBe(new Date(local(`${dateKey(target)}T09:00`)).toISOString())
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Choose when to post" }).click()
  await expect(page.getByRole("radio", { name: "Schedule…" })).toBeChecked()
  await expect(page.getByLabel("Publish at")).toHaveValue(`${dateKey(target)}T09:00`)
  await shot(page, "compose-from-day.png")

  // Nothing before now: yesterday has no "+", and a past time in the URL leaves Compose on "Post now".
  await page.goto("/calendar")
  await expect(page.getByTestId("calendar-month")).toBeVisible()
  const yesterday = day(page, dayStart(-1))

  if ((await yesterday.count()) > 0) await expect(yesterday.getByTestId("calendar-add")).toHaveCount(0)
  await page.goto("/compose?at=2020-01-01T09:00:00.000Z")
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Schedule", exact: true })).toHaveCount(0)
})

test("page keys move through the Calendar and go to the other pages, and never fire from a field, a dialog, the palette or with a modifier", async ({ page, request }) => {
  await connectFake(request, unique("keys"))
  await page.goto("/calendar")
  const title = page.getByRole("heading", { level: 1 })

  const month = (offset: number) => {
    const d = new Date()

    return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(new Date(d.getFullYear(), d.getMonth() + offset, 1))
  }

  await expect(title).toHaveText(month(0))
  await page.keyboard.press("ArrowRight")
  await expect(title).toHaveText(month(1))
  await page.keyboard.press("ArrowRight")
  await expect(title).toHaveText(month(2))
  await page.keyboard.press("ArrowLeft")
  await expect(title).toHaveText(month(1))
  await page.keyboard.press("t")
  await expect(title).toHaveText(month(0))

  // A held modifier is the shell's: Ctrl+ArrowRight and Alt+n do nothing here.
  await page.keyboard.press("Control+ArrowRight")
  await page.keyboard.press("Alt+n")
  await expect(title).toHaveText(month(0))
  await expect(page).toHaveURL(/\/calendar$/)

  // The palette keeps its own keys: Ctrl+K opens it, and "n" is text in its input.
  await page.keyboard.press("Control+k")
  const palette = page.getByRole("dialog", { name: "Command palette" })
  await expect(palette).toBeVisible()
  await page.keyboard.press("n")
  await expect(palette.getByRole("combobox")).toHaveValue("n")
  await expect(page).toHaveURL(/\/calendar$/)
  await page.keyboard.press("Escape")
  await expect(palette).toBeHidden()

  // An open menu keeps the arrows.
  await page.getByRole("button", { name: /^Filter/ }).click()
  await page.keyboard.press("ArrowRight")
  await expect(title).toHaveText(month(0))
  await page.keyboard.press("Escape")
  await keysFree(page)

  await page.keyboard.press("w")
  await expect(page).toHaveURL(/\/calendar\/week$/)
  await page.keyboard.press("m")
  await expect(page).toHaveURL(/\/calendar$/)
  await page.keyboard.press("a")
  await expect(page).toHaveURL(/\/agenda$/)
  await page.keyboard.press("n")
  await expect(page).toHaveURL(/\/compose$/)
})

test("on a touch screen the actions are always shown, and the phone's calendar, menu and bulk bar fit", async ({ browser, baseURL, request }) => {
  const handle = unique("touch")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Seen on a phone ${handle}`)
  await schedule(request, post.id, [channel.id], dayStart(1) + 10 * HOUR)
  const draft = await createPost(request, `Phone draft ${handle}`)
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()

  await page.goto("/agenda")
  const row = page.locator(`[data-testid=agenda-row][data-post="${post.id}"]`)
  await expect(row).toBeVisible()
  await expect(row.locator("[data-slot=row-actions]")).toHaveCSS("opacity", "1")
  await actionsOf(row).tap()
  const menu = page.getByRole("menu", { name: /^Actions for/ })
  await expect(menu.getByRole("menuitem")).toHaveText(["Open", "Move to…", "Duplicate", "Cancel"])
  await shot(page, "phone-agenda-menu.png")
  await page.keyboard.press("Escape")

  const list = page.getByRole("region", { name: "Drafts" })
  await list.getByRole("button", { name: "Select" }).tap()
  await list.getByRole("checkbox", { name: `Select draft: Phone draft ${handle}` }).check()
  const bar = page.getByRole("toolbar", { name: "Selected drafts" })
  await expect(bar).toBeVisible()
  const box = (await bar.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  await shot(page, "phone-agenda-select-bar.png")
  expect((await request.get(`/v1/posts/${draft.id}`)).ok()).toBe(true)

  await page.goto("/calendar")
  await expect(page.locator(`[data-testid=calendar-post][data-post="${post.id}"]`)).toBeVisible()
  await expect(actionsOf(page.locator(`[data-testid=calendar-post][data-post="${post.id}"]`).locator(".."))).toBeVisible()
  await shot(page, "phone-calendar.png", true)
  await context.close()
})

test("Open in a row's menu goes to the post and leaves its copy scheduled", async ({ page, request }) => {
  const handle = unique("quiet")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Quiet ${handle}`)
  const due = later()
  const [copy] = (await schedule(request, post.id, [channel.id], due)).publications
  await page.goto("/agenda")
  const row = page.locator(`[data-testid=agenda-row][data-post="${post.id}"]`)
  await actionsOf(row).click()
  await page.getByRole("menuitem", { name: "Open" }).click()
  await expect(page).toHaveURL(new RegExp(`/posts/${post.id}$`))
  expect((await publication(request, copy!.id)).state).toBe("scheduled")
  expect(await fakePosts(request, handle)).toHaveLength(0)
})
