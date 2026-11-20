/**
 * History: tabs with counts, search, row actions and page keys.
 *
 * Failure modes, listed before the checks were written:
 * - a tab lists copies of another state, or its count differs from the rows it lists
 * - the counts ignore the search, so a tab promises rows the search hides
 * - the search misses the account handle or the text, is case sensitive, or leaves the tab strip on a stale count
 * - a search with no match shows the empty first-run line instead of saying nothing matches
 * - the arrow keys do not move between tabs, or an unselected tab stays in the Tab order
 * - a row hidden by the search stays selected, so "Delete selected from networks" acts on rows nobody can see
 * - the row menu offers an action the copy cannot take (Delete from a network for a failed or cancelled copy) or lacks Open and Duplicate
 * - J and K skip the rows, run off the ends, or fire from the search field; X ticks a row that has no checkbox; Enter opens a row when a button inside it has focus
 * - "/" types a slash into the search, or does nothing from the page
 * - an open menu loses its arrow keys or its focus to the page keys
 * - Retry leaves the failed copy active, so it can be retried again
 * - a search that only saw the first page says nothing matches, with no word that more copies are not loaded
 * - a long handle runs past the card on a phone, or leaves the row actions on a line of their own
 */
import { connectFake, createPost, designShot, expect, fake, fakeFor, later, workspaceState, schedule, test, unique, untilState } from "../support.ts"
import type { APIRequestContext, Page } from "../support.ts"

const search = (page: Page) => page.getByRole("searchbox", { name: "Search history" })
const rows = (page: Page) => page.getByTestId("publication")
const counts = (page: Page) => Promise.all(["all", "published", "failed", "cancelled"].map((id) => page.getByTestId(`count-${id}`).textContent()))

/** One published copy and one cancelled copy on `a`, one failed copy on `b`, all sharing a marker in their text. */
const history = async (request: APIRequestContext, a: string, b: string, marker: string) => {
  const [chA, chB] = await Promise.all([connectFake(request, a), connectFake(request, b)])
  const published = await createPost(request, `Went out ${marker}`)
  const [copy] = (await schedule(request, published.id, [chA.id])).publications
  await untilState(request, copy!.id, ["published"])
  await fakeFor(request, b, { publish: "reject" })
  const failed = await createPost(request, `Did not go ${marker}`)
  const [bad] = (await schedule(request, failed.id, [chB.id])).publications
  await untilState(request, bad!.id, ["failed"])
  await fakeFor(request, b, { publish: "ok" })
  const cancelled = await createPost(request, `Called off ${marker}`)
  await schedule(request, cancelled.id, [chA.id], later())
  expect((await request.post(`/v1/posts/${cancelled.id}/cancel`)).ok()).toBe(true)

  return { published: published.id, failed: failed.id, cancelled: cancelled.id }
}

test.afterEach(async ({ request }) => fake(request, "ok"))

test("tabs count what they list, the search narrows the counts by text and account, and the arrow keys move between tabs", async ({ page, request }) => {
  const [a, b, marker] = [unique("hist-a"), unique("hist-b"), unique("hist")]
  await history(request, a, b, marker)

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto("/history")
  const searchBox = search(page)
  const aside = page.getByTestId("history-accounts")
  await expect(aside).toBeVisible()
  const [searchBounds, asideBounds] = await Promise.all([searchBox.boundingBox(), aside.boundingBox()])
  expect(searchBounds).not.toBeNull()
  expect(asideBounds).not.toBeNull()
  expect(Math.abs(searchBounds!.x - asideBounds!.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(searchBounds!.x + searchBounds!.width - (asideBounds!.x + asideBounds!.width))).toBeLessThanOrEqual(1)
  await search(page).fill(marker)
  await expect(rows(page)).toHaveCount(3)
  expect(await counts(page)).toEqual(["3", "1", "1", "1"])
  await designShot(page, "history", "history-tabs.png")

  const tab = (name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) })
  await tab("Failed").click()
  await expect(tab("Failed")).toHaveAttribute("aria-selected", "true")
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toHaveAttribute("data-state", "failed")
  await expect(page.getByTestId("post-block").first()).toContainText(`Did not go ${marker}`)
  await expect(page.getByTestId("post-summary").first()).toContainText("Failed")
  expect(await counts(page)).toEqual(["3", "1", "1", "1"])

  // The account narrows the same list: a's two copies, none failed. The Failed tab is empty and says nothing matches.
  await search(page).fill(a)
  expect(await counts(page)).toEqual(["2", "1", "0", "1"])
  await expect(page.getByText("Nothing matches.")).toBeVisible()
  await tab("All").click()
  await expect(rows(page)).toHaveCount(2)
  await expect(page.getByRole("list", { name: "Facts" })).toContainText(/2 deliveries from \d+ posts?/)

  // The other account, typed in capitals; then text that nothing holds.
  await search(page).fill(b.toUpperCase())
  await expect(rows(page)).toHaveCount(1)
  expect(await counts(page)).toEqual(["1", "0", "1", "0"])
  await search(page).fill(`${marker}-nothing`)
  await expect(rows(page)).toHaveCount(0)
  expect(await counts(page)).toEqual(["0", "0", "0", "0"])
  await expect(page.getByText("Nothing matches.")).toBeVisible()
  await expect(page.getByText("Nothing here yet.")).toHaveCount(0)

  // Left and Right move the selection, and only the selected tab is in the Tab order.
  await search(page).fill(marker)
  await tab("All").focus()
  await expect(tab("Published")).toHaveAttribute("tabindex", "-1")
  await page.keyboard.press("ArrowRight")
  await expect(tab("Published")).toHaveAttribute("aria-selected", "true")
  await expect(tab("Published")).toBeFocused()
  await expect(rows(page)).toHaveCount(1)
  await page.keyboard.press("End")
  await expect(tab("Cancelled")).toHaveAttribute("aria-selected", "true")
  await expect(rows(page).first()).toHaveAttribute("data-state", "cancelled")
  await page.keyboard.press("ArrowRight")
  await expect(tab("All")).toHaveAttribute("aria-selected", "true")
  await expect(rows(page)).toHaveCount(3)
})

test("the row menu offers what each copy can take, and a search that hides a selected row drops it from the selection", async ({ page, request }) => {
  const [a, b, marker] = [unique("menu-a"), unique("menu-b"), unique("hist-menu")]
  await history(request, a, b, marker)
  await page.goto("/history")
  await search(page).fill(marker)
  await expect(rows(page)).toHaveCount(3)

  const labels = async (state: string) => {
    const row = rows(page).and(page.locator(`[data-state=${state}]`))
    await row.getByRole("button", { name: /^Actions for/ }).click()
    const found = (await row.getByRole("menuitem").allTextContents()).filter((l) => l !== "View post")
    await page.keyboard.press("Escape")

    return found
  }

  expect(await labels("published")).toEqual(["Open", "Duplicate", "Delete from Test network", "Delete"])
  expect(await labels("failed")).toEqual(["Open", "Edit post", "Retry", "Duplicate", "Delete"])
  expect(await labels("cancelled")).toEqual(["Open", "Duplicate", "Delete"])

  const published = rows(page).and(page.locator("[data-state=published]"))
  // The checkboxes wait behind Select; Done hides them again.
  await expect(page.getByRole("checkbox")).toHaveCount(0)
  await page.getByRole("button", { name: "Select", exact: true }).click()
  await published.getByRole("checkbox").check()
  const bulk = page.getByRole("button", { name: /^Delete selected from networks/ })
  await expect(bulk).toHaveText("Delete selected from networks (1)")
  await designShot(page, "history", "history-selected.png")
  await search(page).fill(b)
  await expect(rows(page)).toHaveCount(1)
  await expect(bulk).toHaveCount(0)
})

test("page keys: / finds the search, J and K move the focus ring, X ticks a row that has a checkbox, Enter opens a row, and fields, menus and buttons keep their keys", async ({ page, request }) => {
  const [a, b, marker] = [unique("keys-a"), unique("keys-b"), unique("hist-keys")]
  const ids = await history(request, a, b, marker)
  await page.goto("/history")
  await expect(rows(page).first()).toBeVisible()

  // "/" moves to the search and is not typed into it; typing "j" there is text.
  await page.keyboard.press("/")
  await expect(search(page)).toBeFocused()
  await expect(search(page)).toHaveValue("")
  await page.keyboard.type(`${a}j`)
  await expect(search(page)).toHaveValue(`${a}j`)
  await search(page).fill(a)
  await expect(rows(page)).toHaveCount(2)
  await search(page).blur()

  const states = await rows(page).evaluateAll((els: Array<HTMLElement>) => els.map((el) => el.dataset.state))
  const live = states.indexOf("published")
  const dead = states.indexOf("cancelled")
  expect(live).toBeGreaterThanOrEqual(0)
  expect(dead).toBeGreaterThanOrEqual(0)

  // K from nothing lands on the first row, J walks down, and neither runs off an end.
  await page.keyboard.press("k")
  await expect(rows(page).nth(0)).toBeFocused()
  await page.keyboard.press("j")
  await expect(rows(page).nth(1)).toBeFocused()
  await page.keyboard.press("j")
  await expect(rows(page).nth(1)).toBeFocused()
  await page.keyboard.press("k")
  await expect(rows(page).nth(0)).toBeFocused()
  await designShot(page, "history", "history-focus-ring.png")

  // X: outside Select mode no row has a checkbox, so X does nothing. A copy that cannot be deleted from its network never has one, and X leaves it alone.
  await rows(page).nth(live).focus()
  await page.keyboard.press("x")
  await expect(page.getByRole("checkbox")).toHaveCount(0)
  await page.getByRole("button", { name: "Select", exact: true }).click()
  await rows(page).nth(dead).focus()
  await page.keyboard.press("x")
  await expect(page.getByRole("checkbox")).toHaveCount(1)
  await expect(page.getByRole("checkbox")).not.toBeChecked()
  await rows(page).nth(live).focus()
  await page.keyboard.press("x")
  await expect(page.getByRole("checkbox")).toBeChecked()
  await expect(page.getByRole("button", { name: /^Delete selected from networks/ })).toHaveText("Delete selected from networks (1)")
  await page.keyboard.press("x")
  await expect(page.getByRole("checkbox")).not.toBeChecked()

  // An open menu keeps its arrows: J does not take the focus away from the item.
  const row = rows(page).nth(live)
  await row.getByRole("button", { name: /^Actions for/ }).focus()
  await page.keyboard.press("Enter")
  await expect(row.getByRole("menuitem", { name: "Open" })).toBeFocused()
  await page.keyboard.press("j")
  await expect(row.getByRole("menuitem", { name: "Open" })).toBeFocused()
  await page.keyboard.press("Escape")
  // Enter on the "…" button opened the menu, not the post.
  await expect(page).toHaveURL(/\/history$/)

  // Enter on the row itself opens its post.
  await rows(page).nth(live).focus()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(new RegExp(`/posts/${ids.published}$`))
})

test("Retry cancels its failed copy, so History keeps the reason but offers no second Retry", async ({ page, request }) => {
  const handle = unique("again")
  const marker = unique("hist-again")
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { publish: "reject" })
  const post = await createPost(request, `Did not go ${marker}`)
  const [copy] = (await schedule(request, post.id, [channel.id])).publications
  await untilState(request, copy!.id, ["failed"])
  await fakeFor(request, handle, { publish: "ok" })
  await page.goto("/history")
  await search(page).fill(marker)
  await expect(rows(page)).toHaveCount(1)
  const failed = rows(page).and(page.locator("[data-state=failed]"))

  const labels = async () => {
    await failed.getByRole("button", { name: /^Actions for/ }).click()
    const found = await failed.getByRole("menuitem").allTextContents()
    await page.keyboard.press("Escape")

    return found
  }

  expect(await labels()).toEqual(["Open", "Edit post", "Retry", "Duplicate", "Delete"])
  await failed.getByRole("button", { name: /^Actions for/ }).click()
  await failed.getByRole("menuitem", { name: "Retry" }).click()
  await untilState(request, copy!.id, ["cancelled"])

  const cancelled = rows(page).and(page.locator("[data-state=cancelled]"))
  await expect(cancelled).toHaveCount(1)
  await expect(cancelled).toContainText("rejected this post")
  await cancelled.getByRole("button", { name: /^Actions for/ }).click()
  await expect(cancelled.getByRole("menuitem")).toHaveText(["Open", "Duplicate", "Delete"])
})

test("a search that has only the first page to read says so, and offers the rest", async ({ page, request }) => {
  const [a, b, marker] = [unique("page-a"), unique("page-b"), unique("hist-page")]
  await history(request, a, b, marker)
  // The server names a next page, as it does past 200 copies; "Load more" is only looked at, not used.
  await page.route((url) => url.pathname === "/v1/publications" && url.searchParams.get("state") === "published,failed,cancelled" && !url.searchParams.has("cursor"), async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), "x-next-cursor": "more" } })
  })

  await page.goto("/history")
  await expect(rows(page).first()).toBeVisible()
  await expect(page.getByTestId("search-partial")).toHaveCount(0)
  await search(page).fill(`${marker}-not-loaded-yet`)
  await expect(rows(page)).toHaveCount(0)
  await expect(page.getByText("No match yet.")).toBeVisible()
  await expect(page.getByText("Nothing matches.")).toHaveCount(0)
  await expect(page.getByTestId("search-partial")).toContainText("Load more to search older ones")
  await expect(page.getByRole("button", { name: "Load more" })).toBeVisible()
  await designShot(page, "round-3", "history-search-partial.png")
})

test("on a phone a long handle wraps whole beside its row actions, and nothing reaches past the card", async ({ browser, baseURL, request }) => {
  const handle = `${unique("hist-long")}-${"m".repeat(70)}`
  const channel = await connectFake(request, handle)
  await fakeFor(request, handle, { publish: "reject" })
  const post = await createPost(request, `Long handle ${handle}`)
  const [copy] = (await schedule(request, post.id, [channel.id])).publications
  await untilState(request, copy!.id, ["failed"])
  await fakeFor(request, handle, { publish: "ok" })
  const context = await browser.newContext({ baseURL, storageState: workspaceState(), viewport: { width: 360, height: 740 } })
  const phone = await context.newPage()

  await phone.goto("/history")
  await search(phone).fill(handle)
  const row = rows(phone).first()
  await expect(row).toHaveAttribute("data-state", "failed")
  expect(await phone.evaluate(() => document.querySelector("main")!.scrollWidth)).toBeLessThanOrEqual(360)
  const [rowBox, actions, name, badge] = [(await row.boundingBox())!, (await row.locator("[data-slot=row-actions]").boundingBox())!, row.getByText(handle, { exact: true }).first(), row.getByText("Failed", { exact: true })]
  expect(actions.x + actions.width).toBeLessThanOrEqual(rowBox.x + rowBox.width)
  // The words wrap at any point, so the unbroken handle inside them never runs sideways.
  expect(await row.getByRole("link", { name: /^Long handle/ }).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  // The handle is never cut (DESIGN.md): it wraps in the header, breaking only where it alone is wider than the row. The state sits in the footer under the words, and the actions (an edit and a Retry, for a refused post) take a row of their own under the error after it.
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect((await name.boundingBox())!.x + (await name.boundingBox())!.width).toBeLessThanOrEqual(rowBox.x + rowBox.width)
  expect(await badge.isVisible()).toBe(true)
  const badgeBox = (await badge.boundingBox())!
  expect(actions.y).toBeGreaterThanOrEqual(badgeBox.y + badgeBox.height - 1)
  await designShot(phone, "round-3", "history-phone-long-handle.png")
  await context.close()
})