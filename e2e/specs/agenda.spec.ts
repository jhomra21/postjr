/**
 * The shell and the agenda: the sidebar's accounts and warnings, the agenda's
 * "Needs attention", groups on the Accounts page and
 * in the composer, and the phone layout.
 *
 * Failure modes guarded against:
 * - a failed copy is listed under its day instead of under Needs attention, or not at all
 * - an account that needs reconnecting gets no warning card, or the card does not say which account
 * - the sidebar lists a connected account as missing, or a missing network without a way to connect it
 * - a group made on the Accounts page does not reach the composer, or choosing it does not choose its accounts
 * - on a phone the sidebar covers the page, or the menu does not open it
 */
import { expect, ownerState, test } from "../support.ts"
import { connectFake, createPost, fake, later, schedule, unique, untilState } from "../support.ts"

test.afterEach(async ({ request }) => fake(request, "ok"))

test("a failed copy needs attention, and an account that needs reconnecting gets a card in the sidebar", async ({ page, request }) => {
  const handle = unique("attn")
  const channel = await connectFake(request, handle)
  const rejected = await createPost(request, `Rejected copy ${handle}`)
  await fake(request, "reject")
  const failed = await schedule(request, rejected.id, [channel.id])
  await untilState(request, failed.publications[0]!.id, ["failed"])
  await fake(request, "ok")
  const upcoming = await createPost(request, `Still to go ${handle}`)
  // Sooner than the two hours other specs of this worker plan for, so it is the sidebar's next departure.
  await schedule(request, upcoming.id, [channel.id], later(30))

  await page.goto("/")
  await expect(page).toHaveURL(/\/agenda$/)
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible()
  const attention = page.getByRole("region", { name: /Needs attention/ })
  const row = attention.locator(`[data-testid=publication][data-handle="${handle}"]`)
  await expect(row).toHaveAttribute("data-state", "failed")
  await expect(row).toContainText("rejected this post")
  await expect(page.locator(`[data-testid=agenda-row][data-post="${upcoming.id}"] [data-testid=publication]`)).toHaveAttribute("data-state", "scheduled")
  await expect(page.getByTestId("next-departure")).toContainText("Still to go")
  await expect(page.locator(`[data-testid=sidebar-account]`).filter({ hasText: handle })).toHaveAttribute("data-status", "active")
  await expect(page.getByTestId("reconnect-notice")).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("agenda.png"), fullPage: true })

  // A 401 from the network marks the account; the warning moves into the sidebar, with the copies at risk.
  const breaking = await createPost(request, `Breaks the account ${handle}`)
  await fake(request, "unauthorized")
  const broken = await schedule(request, breaking.id, [channel.id])
  await untilState(request, broken.publications[0]!.id, ["failed"])
  const notice = page.getByRole("status")
  await expect(notice).toContainText(`${handle} needs reconnecting. 1 scheduled copy will fail without it.`)
  await expect(notice.getByRole("link", { name: "Reconnect" })).toHaveAttribute("href", "/accounts")
  await expect(page.locator(`[data-testid=sidebar-account]`).filter({ hasText: handle })).toHaveAttribute("data-status", "needs_reconnect")
  await expect(page.locator(`[data-testid=agenda-row][data-post="${upcoming.id}"]`)).toContainText("needs reconnect")
  await page.screenshot({ path: test.info().outputPath("agenda-reconnect.png"), fullPage: true })
})

test("groups are made on the Accounts page, and a group is one choice in the composer", async ({ page, request }) => {
  const handles = [unique("grp-a"), unique("grp-b")]
  const [a, b] = (await Promise.all(handles.map(async (handle) => ({ handle, id: (await connectFake(request, handle)).id })))) as [{ handle: string; id: string }, { handle: string; id: string }]
  const name = unique("Personal")
  await page.goto("/accounts")
  await expect(page.getByRole("heading", { name: "Accounts" })).toBeVisible()
  // The sidebar shows the networks this instance offers but has no account on yet.
  await expect(page.getByRole("link", { name: /Bluesky\s+Connect/ })).toHaveAttribute("href", "/accounts")

  const groups = page.getByRole("region", { name: "Groups" })
  await groups.getByRole("button", { name: "New group" }).click()
  await groups.getByLabel("New group name").fill(name)
  await groups.getByRole("button", { name: "Create group" }).click()
  const group = groups.getByTestId("group").filter({ has: page.getByLabel(`Group name: ${name}`) })
  await expect(group).toBeVisible()
  await group.getByRole("button", { name: "Edit members" }).click()
  await group.getByRole("checkbox", { name: `${name}: ${a.handle} on Test network` }).check()
  await group.getByRole("checkbox", { name: `${name}: ${b.handle} on Test network` }).check()
  await page.keyboard.press("Escape")
  await group.getByRole("switch", { name: "Offered when composing" }).check()
  await expect.poll(async () => ((await (await request.get("/v1/groups")).json()) as Array<{ name: string; channelIds: Array<string>; publishTarget: boolean }>).find((g) => g.name === name))
    .toEqual(expect.objectContaining({ channelIds: [a.id, b.id], publishTarget: true }))
  await page.screenshot({ path: test.info().outputPath("accounts-groups.png"), fullPage: true })

  await page.goto("/compose")
  await page.getByRole("button", { name: "Account or group" }).click()
  const choice = page.getByRole("checkbox", { name: `Group: ${name}` })
  await choice.check()

  for (const c of [a, b]) await expect(page.getByRole("checkbox", { name: new RegExp(c.handle) })).toBeChecked()
  await choice.uncheck()

  for (const c of [a, b]) await expect(page.getByRole("checkbox", { name: new RegExp(c.handle) })).not.toBeChecked()
  await page.getByRole("checkbox", { name: new RegExp(a.handle) }).check()
  await expect(choice).not.toBeChecked()
  await page.getByRole("checkbox", { name: new RegExp(b.handle) }).check()
  await expect(choice).toBeChecked()
})

test("on a phone the sidebar folds into a menu, and the month is a list of days", async ({ browser, baseURL, request }) => {
  const handle = unique("phone")
  const channel = await connectFake(request, handle)
  const post = await createPost(request, `Seen on a phone ${handle}`)
  await schedule(request, post.id, [channel.id], later())
  const context = await browser.newContext({ baseURL, storageState: ownerState(), viewport: { width: 390, height: 800 } })
  const page = await context.newPage()
  await page.goto("/agenda")
  const menu = page.getByRole("button", { name: "Menu" })
  await expect(menu).toBeVisible()
  await expect(page.getByRole("link", { name: "Calendar" })).toBeHidden()
  await menu.click()
  await expect(page.getByRole("link", { name: "Calendar" })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("phone-menu.png") })
  await page.getByRole("link", { name: "Calendar" }).click()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(page.getByRole("link", { name: "Calendar" })).toBeHidden()
  await expect(page.getByTestId("calendar-month")).toBeHidden()
  await expect(page.locator(`[data-testid=calendar-post][data-post="${post.id}"]`)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("phone-calendar.png"), fullPage: true })
  await context.close()
})
