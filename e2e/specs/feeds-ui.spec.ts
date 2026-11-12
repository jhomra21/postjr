/**
 * The Feeds section of Settings (docs/design/round-3/rss-to-drafts.md), driven in a browser against the real worker,
 * the workspace alarm and the fake network. The backend has its own spec (feeds.spec.ts).
 *
 * Failure modes, written before the spec:
 * 1. Empty state is blank, or the first feed cannot be added from it.
 * 2. Preview fetches nothing, shows more than five items, or leaves a stale preview after the address changes;
 *    a refused address (not a feed, unsafe) shows no reason, or the raw error.
 * 3. Following a feed drafts the newest item only, but the Agenda's drafts do not show it, or it is published.
 * 4. A failing feed shows no reason, no "Failing" mark, no next check, or the mark stays after recovery.
 * 5. Pause leaves the feed checked, Resume does not schedule a check, Remove has no confirmation or takes drafts with it.
 * 6. Edit saves a stale revision over a newer one, or an edit of the name/template does not reach the next draft.
 * 7. The twentieth feed can be exceeded from the UI: the Add button stays enabled at 20.
 * 8. A very long name, URL or error breaks the layout (horizontal scroll), at 1440 or on a 390 px phone; touch targets
 *    under 44 px; inputs under 16 px (iOS zooms them).
 * 9. A second workspace sees the first one's feeds.
 */
import { Schema } from "effect"
import { Feed } from "../../packages/domain/src/api.ts"
import { entries, feedDrafts, feedUrl, rss, runDue, setFeed } from "../feed-fixtures.ts"
import type { APIRequestContext, Page } from "../support.ts"
import { connectFake, designShot, expect, fakePosts, freshUser, json, pause, test, unique } from "../support.ts"

const FOLDER = "feeds"

const section = (page: Page) => page.locator("#feeds")

const feeds = async (request: APIRequestContext) => json(await request.get("/v1/feeds"), Schema.Array(Feed))

const clear = async (request: APIRequestContext) => {
  for (const feed of await feeds(request)) await request.delete(`/v1/feeds/${feed.id}`)
}

test("follow, preview, pause, edit, fail, recover and remove a feed from Settings", async ({ browser, baseURL }) => {
  const { context, request, page } = await freshUser(browser, baseURL!)
  const name = unique("ui")
  const handle = unique("feedui")

  try {
    await connectFake(request, handle)
    await setFeed(request, name, { body: rss("Ferry Notes", entries(name, 6, 6)), contentType: "application/rss+xml" })

    await page.goto("/settings?section=publishing")
    await expect(section(page).getByTestId("feeds-empty")).toHaveText("No feeds yet.")
    await designShot(page, FOLDER, "feeds-empty-1440.png")

    // Preview: five of the six items, then the address changes and the preview goes.
    await section(page).getByRole("button", { name: "Add feed" }).click()
    const dialog = page.getByRole("dialog", { name: "Add a feed" })
    await dialog.getByLabel("Feed address").fill(feedUrl(name))
    await dialog.getByRole("button", { name: "Preview" }).click()
    await expect(dialog.getByTestId("feed-preview")).toContainText("Ferry Notes")
    await expect(dialog.getByTestId("preview-items").locator("li")).toHaveCount(5)
    await designShot(page, FOLDER, "feeds-add-preview-1440.png")
    await dialog.getByLabel("Feed address").fill(`${feedUrl(name)}x`)
    await expect(dialog.getByTestId("feed-preview")).toHaveCount(0)

    // A refused address says why and saves nothing.
    await dialog.getByLabel("Feed address").fill("http://example.com/feed.xml")
    await dialog.getByRole("button", { name: "Preview" }).click()
    await expect(dialog.getByTestId("preview-error")).not.toBeEmpty()
    await expect(dialog.getByTestId("preview-error")).not.toContainText("Error:")

    await dialog.getByLabel("Feed address").fill(feedUrl(name))
    await dialog.getByLabel("Draft text").fill("{feed}: {title} {link}")
    await dialog.getByRole("checkbox", { name: handle }).check()
    await dialog.getByRole("button", { name: "Follow feed" }).click()
    await expect(page.getByRole("dialog", { name: "Add a feed" })).toBeHidden()

    const row = section(page).getByTestId("feed")
    await expect(row).toHaveCount(1)
    await expect(row.getByTestId("feed-name")).toHaveText("Ferry Notes")
    await expect(row).toContainText("1 draft")
    await expect(row).toContainText("1 account")
    await row.getByText("Latest items").click()
    await expect(row.getByTestId("latest-items").locator("li")).toHaveCount(5)
    await section(page).scrollIntoViewIfNeeded()
    await designShot(page, FOLDER, "feeds-list-1440.png")

    // Only the newest item was drafted; it shows in the Agenda's drafts and nothing reached the network.
    const drafts = await feedDrafts(request)
    expect(drafts.map((d) => d.body)).toEqual([`Ferry Notes: ${name} 6 https://example.com/${name}/6`])
    expect(await fakePosts(request, handle)).toHaveLength(0)
    await page.goto("/")
    await expect(page.getByText(`Ferry Notes: ${name} 6`)).toBeVisible()
    await designShot(page, FOLDER, "feeds-draft-in-drafts-1440.png")

    // Pause stops the check; Resume brings it back.
    await page.goto("/settings?section=publishing")
    await row.getByRole("button", { name: "Pause" }).click()
    await expect(row).toHaveAttribute("data-status", "paused")
    await expect(row).toContainText("Paused")
    await expect(row.getByRole("button", { name: "Check now" })).toHaveCount(0)
    await setFeed(request, name, { body: rss("Ferry Notes", entries(name, 7, 7)), contentType: "application/rss+xml" })
    await runDue(request)
    await pause(2500)
    expect(await feedDrafts(request)).toHaveLength(1)
    await row.getByRole("button", { name: "Resume" }).click()
    await expect(row).toHaveAttribute("data-status", "active")

    // Edit the name and the text; the next draft uses them.
    await row.getByRole("button", { name: /^Edit / }).click()
    const edit = page.getByRole("dialog", { name: /^Edit / })
    await edit.getByLabel("Name").fill("Renamed feed")
    await edit.getByLabel("Draft text").fill("NEW {title}")
    await edit.getByRole("button", { name: "Save" }).click()
    await expect(row.getByTestId("feed-name")).toHaveText("Renamed feed")

    await runDue(request)
    await expect.poll(async () => (await feedDrafts(request)).map((d) => d.body), { timeout: 30_000 }).toContain(`NEW ${name} 7`)

    // A failing feed shows why and when it tries again; recovery clears it.
    await setFeed(request, name, { status: 500, body: "broken" })
    await runDue(request)
    await expect.poll(async () => (await feeds(request))[0]!.failures, { timeout: 30_000 }).toBe(1)
    await page.reload()
    await expect(row).toHaveAttribute("data-failures", "1")
    await expect(row).toContainText("Failing")
    await expect(row.getByTestId("feed-last-error")).not.toBeEmpty()
    await section(page).scrollIntoViewIfNeeded()
    await designShot(page, FOLDER, "feeds-failing-1440.png")
    await setFeed(request, name, { body: rss("Ferry Notes", entries(name, 7, 7)), contentType: "application/rss+xml" })
    // A check a minute after the last is refused in words; the alarm recovers it once the backoff is over.
    await row.getByRole("button", { name: "Check now" }).click()
    await expect(row.getByRole("alert")).not.toBeEmpty()
    await runDue(request)
    await expect.poll(async () => (await feeds(request))[0]!.failures, { timeout: 30_000 }).toBe(0)
    await page.reload()
    await expect(row).toHaveAttribute("data-failures", "0")
    await expect(row).not.toContainText("Failing")

    // Remove asks first, keeps the drafts.
    const before = (await feedDrafts(request)).length
    await row.getByRole("button", { name: /^Remove / }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep" }).click()
    await expect(row).toHaveCount(1)
    await row.getByRole("button", { name: /^Remove / }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click()
    await expect(section(page).getByTestId("feeds-empty")).toBeVisible()
    expect(await feedDrafts(request)).toHaveLength(before)
  } finally {
    await clear(request)
    await context.close()
  }
})

test("the Add button stops at 20 feeds, long text stays inside a 390 px phone, and feeds are per workspace", async ({ browser, baseURL }) => {
  const { context, request, page } = await freshUser(browser, baseURL!, { width: 390, height: 844 })
  const other = await freshUser(browser, baseURL!)
  const name = unique("many")
  const long = "A".repeat(120)

  try {
    await setFeed(request, name, { body: rss(long, entries(name, 2, 2)), contentType: "application/rss+xml" })

    // Nineteen quiet feeds, then one with a very long title: the twentieth.
    for (let i = 1; i < 20; i++) {
      await setFeed(request, `${name}-${i}`, { body: rss(`Feed ${i}`, entries(name, 2, 2)), contentType: "application/rss+xml" })
      expect((await request.post("/v1/feeds", { data: { url: feedUrl(`${name}-${i}`), firstFetch: "none" } })).ok()).toBe(true)
    }

    await page.goto("/settings?section=publishing")
    await expect(section(page).getByRole("button", { name: "Add feed" })).toBeEnabled()
    expect((await request.post("/v1/feeds", { data: { url: feedUrl(name), firstFetch: "none" } })).ok()).toBe(true)
    await page.reload()
    await expect(section(page).getByTestId("feed")).toHaveCount(20)
    await expect(section(page).getByRole("button", { name: "Add feed" })).toBeDisabled()
    await expect(section(page).getByTestId("feeds-full")).toBeVisible()

    // Phone: no sideways scroll, targets of 44 px, the dialog's inputs at 16 px.
    await section(page).scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    const longRow = section(page).getByTestId("feed").filter({ hasText: long })
    await longRow.scrollIntoViewIfNeeded()

    for (const button of await longRow.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)

    await designShot(page, FOLDER, "feeds-list-390.png")
    await longRow.getByRole("button", { name: /^Edit / }).click()
    const edit = page.getByRole("dialog", { name: /^Edit / })
    await expect(edit.getByLabel("Name")).toBeVisible()
    expect(await edit.getByLabel("Name").evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px")
    expect((await edit.boundingBox())!.width).toBeLessThanOrEqual(390)
    await designShot(page, FOLDER, "feeds-edit-390.png")
    await page.keyboard.press("Escape")

    // Another workspace sees none of them.
    await other.page.goto("/settings?section=publishing")
    await expect(section(other.page).getByTestId("feeds-empty")).toBeVisible()
    expect(await json(await other.request.get("/v1/feeds"), Schema.Array(Feed))).toHaveLength(0)
  } finally {
    // The feed cron reads every workspace's due feeds, ten per run: leftovers would starve other specs' feeds.
    await clear(request)
    await context.close()
    await other.context.close()
  }
})
