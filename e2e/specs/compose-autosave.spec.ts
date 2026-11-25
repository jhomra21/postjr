/**
 * The composer saves on its own: text, per-account copies, media and the
 * chosen accounts, after a short pause; a new composer creates its draft on
 * the first save and takes the id in the URL without remounting. Save draft
 * stays as an explicit action.
 *
 * Failure modes guarded against:
 * - choosing accounts alone, with nothing written or attached, creates an empty draft
 * - typing never creates a post, or the first save remounts the composer and loses the chosen accounts, or leaves /compose in the URL
 * - a change to the accounts, a per-account copy or an attachment waits for Save draft
 * - the indicator says Saved while a save is still owed, or never settles on Saved
 * - a draft reopened in another browser shows other accounts than the ones chosen
 * - a post edited elsewhere is overwritten instead of stopping with "edited elsewhere", or typing after that keeps sending
 * - Save draft no longer answers with its toast
 * - leaving a draft with an edit still pending and coming straight back opens it at the old revision, so the next save is refused as edited elsewhere
 * - leaving while a save is in flight and another edit waits: the follow-up save reads the revision from before the first landed and is refused (409), so the newest edit is lost without a word
 * - the same for a new draft: its second save creates the post again under the same id
 * - opening a draft from the rail while a save is in flight and another edit waits does nothing, because the wait ends at the first save
 * - an autosave refetches the open post, the publications and the posts list, three or four requests per pause, where only the drafts list changed
 * - a draft autosaved, left and reopened within moments shows the text from before the save
 * - Save draft clicked while an autosave is in flight and another waits, then a further edit: the explicit save carries the text from the click and lands last, so the server keeps an older draft while the indicator says Saved
 * - a session that ended leaves a cached copy of the post from before its saves, and reopening the draft shows that text, or the next save is refused as edited elsewhere
 * - the same for Schedule: it must send the text the user saw, and the later edit must still be saved after it
 * - after that race the scheduled copy, the saved draft or the editor holds a different text from the others
 * - an autosave lands while an explicit save of newer text is queued, the explicit save fails, and the indicator keeps saying Saved while the server holds the older text
 * - an edit made within the debounce before a reload or a closed tab is lost, for a saved draft and for a new one
 * - a failed autosave stays "Not saved" with the edit only on the page, until the user types again
 * - a publish the server refuses leaves the indicator on "Not saved" though the draft saved
 * - slash command text ("/to editor") is saved to the post before Enter runs it
 * - a draft emptied again stays as an empty row with its menu, or one cleared and retyped within the pause, or still addressed to an account, is deleted
 * - discarding remounts the composer and drops the focus, or typing again afterwards does not bring the post back
 */
import type { Request } from "@playwright/test"
import { Schema } from "effect"
import { Post } from "../../packages/domain/src/api.ts"
import { addAccounts, customizeFor, connectFake, createPost, expect, json, workspaceState, scheduleAt, test, unique, type APIRequestContext, type Page } from "../support.ts"
import { SQUARE_JPG as JPG } from "../fixtures.ts"

const saved = (request: APIRequestContext, id: string) => request.get(`/v1/posts/${id}`).then((r) => json(r, Post))
const state = (page: Page) => page.getByTestId("save-state")

/** Collects every write the composer sends from now on. */
const writes = (page: Page) => {
  const seen: Array<string> = []
  page.on("request", (r) => {
    if (["POST", "PATCH"].includes(r.method()) && new URL(r.url()).pathname.startsWith("/v1/posts")) seen.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })

  return seen
}

/** Holds the first write matching `url` and `method` until released; `started` answers with that request once it is held. */
const holdFirst = async (page: Page, url: string, method: string) => {
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  let started!: (request: Request) => void
  const first = new Promise<Request>((resolve) => (started = resolve))
  let taken = false

  await page.route(url, async (route) => {
    if (route.request().method() !== method || taken) return route.fallback()
    taken = true
    started(route.request())
    await gate
    await route.fallback()
  })

  return { started: first, release }
}

test("typing, copies, media and accounts autosave; the first save gives the draft its id in place", async ({ page, request, browser, baseURL }) => {
  const a = unique("auto-a")
  const b = unique("auto-b")
  const first = await connectFake(request, a)
  const second = await connectFake(request, b)
  await page.goto("/compose")
  const sent = writes(page)
  await page.clock.install()
  await addAccounts(page, a, b)
  // Accounts alone are not a draft: nothing is written while the composer is empty.
  await expect(state(page)).toHaveCount(0)
  // Negative: nothing is written in the 1.2 s after that, which outlasts the 800 ms autosave debounce (IDLE_MS).
  await page.clock.fastForward(1200)
  expect(sent).toEqual([])
  await expect(page).toHaveURL(/\/compose$/)

  const text = page.getByLabel("Text", { exact: true })
  await text.fill("Saved as I write")
  await expect(state(page)).toHaveText("Saving…")
  await expect(state(page)).toHaveText("All changes saved")
  await expect(page).toHaveURL(/\/posts\/[0-9A-Z]{26}$/)
  const id = new URL(page.url()).pathname.split("/").pop()!
  expect(sent).toEqual(["POST /v1/posts"])
  // No remount: the text box kept focus and the accounts stayed chosen.
  await expect(text).toBeFocused()
  await expect(page.getByTestId("to-row").getByRole("button", { name: `Remove ${a}` })).toBeVisible()
  expect(await saved(request, id)).toMatchObject({ body: "Saved as I write", channelIds: [first.id, second.id], revision: 1 })
  await page.screenshot({ path: test.info().outputPath("autosave-saved.png") })

  // A per-account copy.
  await customizeFor(page, new RegExp(b))
  await page.getByRole("tabpanel").getByLabel(`Text for ${b} on Test network`).fill("Only for the second")
  await expect(state(page)).toHaveText("Saving…")
  await expect(state(page)).toHaveText("All changes saved")
  expect((await saved(request, id)).variants).toEqual([{ channelId: second.id, body: "Only for the second" }])

  // An attachment, once its alt text has arrived.
  await page.locator('input[type="file"]').setInputFiles({ name: "square.jpg", mimeType: "image/jpeg", buffer: JPG })
  await page.getByRole("button", { name: "Edit image 1" }).click()
  await expect(page.getByRole("textbox", { name: "Alt text" })).toHaveValue("A fake description of the image.")
  await expect(state(page)).toHaveText("All changes saved")
  expect((await saved(request, id)).media).toHaveLength(1)

  // Removing an account.
  await page.getByTestId("to-row").getByRole("button", { name: `Remove ${a}` }).click()
  await expect(state(page)).toHaveText("Saving…")
  await expect(state(page)).toHaveText("All changes saved")
  expect((await saved(request, id)).channelIds).toEqual([second.id])
  expect(sent.filter((w) => w.startsWith("POST"))).toEqual(["POST /v1/posts"])

  // Another browser opens the draft with the same account chosen.
  const elsewhere = await browser.newContext({ baseURL, storageState: workspaceState() })
  const other = await elsewhere.newPage()
  await other.goto(`/posts/${id}`)
  await expect(other.getByTestId("to-row").getByRole("button", { name: `Remove ${b}` })).toBeVisible()
  await expect(other.getByTestId("to-row").getByRole("button", { name: `Remove ${a}` })).toHaveCount(0)
  await expect(other.getByLabel("Text", { exact: true })).toHaveValue("Saved as I write")
  await elsewhere.close()

  // Save draft is still a button, with its own answer.
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.locator("[data-slot=toast-title]", { hasText: "Draft saved" })).toBeVisible()
})

test("a post edited elsewhere stops the autosave with a message, and typing after that sends nothing more", async ({ page, request }) => {
  const handle = unique("auto-conflict")
  const channel = await connectFake(request, handle)
  const created = await request.post("/v1/posts", { data: { body: "Mine", channelIds: [channel.id] } })
  const post = await json(created, Post)
  await page.goto(`/posts/${post.id}`)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("Mine")
  // Edited elsewhere: the revision the page holds is stale.
  const edited = await request.patch(`/v1/posts/${post.id}`, { data: { body: "Theirs", channelIds: [channel.id], expectedRevision: post.revision } })
  expect(edited.ok(), await edited.text()).toBe(true)
  const sent = writes(page)
  await page.clock.install()
  await page.getByLabel("Text", { exact: true }).fill("Mine, revised")
  await expect(page.getByRole("alert")).toHaveText("This post was edited elsewhere. Reload it to keep editing.")
  await expect(state(page)).toHaveText("Edited elsewhere")
  await page.getByLabel("Text", { exact: true }).fill("Mine, revised again")
  // Negative: no PATCH fires in the 1.2 s after the edit, which outlasts the 800 ms autosave debounce (IDLE_MS).
  await page.clock.fastForward(1200)
  expect(sent).toEqual([`PATCH /v1/posts/${post.id}`])
  expect((await saved(request, post.id)).body).toBe("Theirs")
  await page.screenshot({ path: test.info().outputPath("autosave-conflict.png") })
  // The way out: the page loads the post as the other edit left it, and saving works again.
  await page.getByRole("button", { name: "Reload latest" }).click()
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("Theirs")
  await page.getByLabel("Text", { exact: true }).fill("Theirs, then mine")
  await expect(state(page)).toHaveText("All changes saved")
})

test("a save the server keeps failing stops retrying, says so, and Try again sends it once more", async ({ page, request }) => {
  const draft = await createPost(request, unique("Stuck"))
  await page.clock.install()
  await page.goto(`/posts/${draft.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).toHaveValue(draft.body)
  let attempts = 0
  let failing = true

  await page.route(`**/v1/posts/${draft.id}`, (route) => {
    if (route.request().method() !== "PATCH" || !failing) return route.fallback()
    attempts += 1

    return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "Broken." }) })
  })

  await text.fill("Never lands")

  // The pause before the first send, then every back-off up to the cap.
  // Each answer arrives over the real network, so the page's clock is advanced until the state settles.
  await expect
    .poll(async () => {
      await page.clock.runFor(30_000)

      return state(page).getAttribute("data-state")
    })
    .toBe("stuck")
  const tried = attempts
  expect(tried, "the tries are bounded").toBeLessThanOrEqual(6)
  // Negative: another ten minutes of the page's clock sends nothing.
  await page.clock.runFor(600_000)
  expect(attempts).toBe(tried)
  await page.screenshot({ path: test.info().outputPath("autosave-stuck.png") })
  failing = false
  await page.getByRole("button", { name: "Try again" }).click()
  await expect(state(page)).toHaveText("All changes saved")
  expect((await saved(request, draft.id)).body).toBe("Never lands")
})

test("leaving the composer while a save is failing keeps retrying it until it lands", async ({ page, request }) => {
  const draft = await createPost(request, unique("Leave"))
  await page.goto(`/posts/${draft.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).toHaveValue(draft.body)
  let failing = 1

  await page.route(`**/v1/posts/${draft.id}`, (route) => {
    if (route.request().method() === "PATCH" && failing > 0) {
      failing -= 1

      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Unavailable." }) })
    }

    return route.fallback()
  })

  await text.fill("Sent after leaving")
  await expect(state(page)).toHaveText("Not saved")
  await page.getByRole("link", { name: "History" }).click()
  await page.waitForURL("**/history")
  await expect.poll(async () => (await saved(request, draft.id)).body, { timeout: 10_000 }).toBe("Sent after leaving")
})

test("leaving a draft with an edit pending and coming straight back keeps saving", async ({ page, request }) => {
  const handle = unique("auto-back")
  await connectFake(request, handle)
  await page.goto("/compose")
  await addAccounts(page, handle)
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("First words")
  await expect(state(page)).toHaveText("All changes saved")
  const id = new URL(page.url()).pathname.split("/").pop()!

  // The save sent as the composer closes is slow, so the reopened composer loads before it lands.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(`**/v1/posts/${id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    await held
    await route.fallback()
  })
  await text.fill("Second words")
  await page.getByRole("link", { name: "New post" }).click()
  await expect(page).toHaveURL(/\/compose$/)
  await page.goBack()
  await expect(text).toBeVisible()
  release()
  await page.unrouteAll({ behavior: "wait" }).catch(() => {})

  // The reopened composer waited for that save: it shows it, and its own next save is not refused.
  await expect(text).toHaveValue("Second words")
  await text.fill("Third words")
  await expect(state(page)).toHaveText("All changes saved")
  await expect(page.getByText("edited elsewhere")).toHaveCount(0)
  await expect.poll(async () => (await saved(request, id)).body).toBe("Third words")
})

test("leaving while a save is in flight and another edit waits: the newer text still lands, and reopening shows it", async ({ page, request }) => {
  const handle = unique("auto-race")
  await connectFake(request, handle)
  await page.goto("/compose")
  await addAccounts(page, handle)
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("First words")
  await expect(state(page)).toHaveText("All changes saved")
  const id = new URL(page.url()).pathname.split("/").pop()!

  const hold = await holdFirst(page, `**/v1/posts/${id}`, "PATCH")
  await text.fill("Second words")
  await hold.started
  // The second save is on its way and held; this edit waits behind it, and the composer goes before either lands.
  await text.fill("Third words")
  await page.getByRole("link", { name: "New post" }).click()
  await expect(page).toHaveURL(/\/compose$/)
  hold.release()
  await page.unrouteAll({ behavior: "wait" })

  await expect.poll(async () => (await saved(request, id)).body).toBe("Third words")
  expect((await saved(request, id)).revision).toBe(3)
  await page.goBack()
  await expect(text).toHaveValue("Third words")
  await text.fill("Fourth words")
  await expect(state(page)).toHaveText("All changes saved")
  await expect(page.getByText("edited elsewhere")).toHaveCount(0)
  await expect.poll(async () => (await saved(request, id)).body).toBe("Fourth words")
  await page.screenshot({ path: test.info().outputPath("autosave-race.png") })
})

test("a new draft leaves while its first save is in flight: the newer text lands on that post, not a second one", async ({ page, request }) => {
  const handle = unique("auto-new")
  await connectFake(request, handle)
  await page.goto("/compose")
  await addAccounts(page, handle)
  const text = page.getByLabel("Text", { exact: true })

  const hold = await holdFirst(page, "**/v1/posts", "POST")
  await text.fill("First words")
  const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))((await hold.started).postDataJSON())
  await text.fill("Second words")
  await page.getByRole("link", { name: "Calendar", exact: true }).click()
  await expect(page).toHaveURL(/\/calendar/)
  hold.release()
  await page.unrouteAll({ behavior: "wait" })

  // The released create may not have landed yet: until it does the post is a 404, which is not yet the answer.
  await expect.poll(async () => {
    const response = await request.get(`/v1/posts/${id}`)

    return response.ok() ? (await json(response, Post)).body : null
  }).toBe("Second words")
  await page.goto(`/posts/${id}`)
  await expect(text).toHaveValue("Second words")
  await text.fill("Third words")
  await expect(state(page)).toHaveText("All changes saved")
  await expect(page.getByText("edited elsewhere")).toHaveCount(0)
  await expect.poll(async () => (await saved(request, id)).body).toBe("Third words")
})

test("opening a draft from the rail while a save is in flight and another edit waits saves both first", async ({ page, request }) => {
  const marker = unique("Rail race")
  const mine = await createPost(request, `${marker} mine`)
  const other = await createPost(request, `${marker} other`)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/posts/${mine.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).toHaveValue(`${marker} mine`)

  const hold = await holdFirst(page, `**/v1/posts/${mine.id}`, "PATCH")
  await text.fill(`${marker} mine, second`)
  await hold.started
  await text.fill(`${marker} mine, third`)
  await page.getByTestId("drafts-rail").locator(`[data-post="${other.id}"]`).click()
  hold.release()
  await page.unrouteAll({ behavior: "wait" })

  await expect(page).toHaveURL(new RegExp(`/posts/${other.id}$`))
  await expect(text).toHaveValue(`${marker} other`)
  expect((await saved(request, mine.id)).body).toBe(`${marker} mine, third`)
})

test("an autosave refetches the drafts list, and no other list or the open post", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const draft = await createPost(request, unique("Quiet save"))
  await page.goto(`/posts/${draft.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).not.toHaveValue("")
  await expect(page.getByTestId("drafts-rail").locator(`[data-post="${draft.id}"]`)).toBeVisible()
  await page.waitForLoadState("networkidle")

  const reads: Array<string> = []
  page.on("request", (r) => {
    if (r.method() === "GET" && new URL(r.url()).pathname.startsWith("/v1/")) reads.push(new URL(r.url()).pathname)
  })

  await page.clock.install()
  await text.fill("Quiet save, revised")
  await expect(state(page)).toHaveText("All changes saved")
  await expect.poll(() => reads.filter((p) => p === "/v1/posts")).toHaveLength(1)
  // Negative: nothing else is read in the 500 ms after the save.
  await page.clock.fastForward(500)
  await page.waitForLoadState("networkidle")
  expect(reads).toEqual(["/v1/posts"])
})

test("a draft autosaved, left and reopened at once shows what was saved, and keeps saving", async ({ page, request }) => {
  const marker = unique("Reopen")
  const mine = await createPost(request, `${marker} mine`)
  const other = await createPost(request, `${marker} other`)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/posts/${mine.id}`)
  const text = page.getByLabel("Text", { exact: true })
  const rail = page.getByTestId("drafts-rail")
  await text.fill(`${marker} mine, saved`)
  await expect(state(page)).toHaveText("All changes saved")

  await rail.locator(`[data-post="${other.id}"]`).click()
  await expect(text).toHaveValue(`${marker} other`)
  await rail.locator(`[data-post="${mine.id}"]`).click()
  await expect(text).toHaveValue(`${marker} mine, saved`)
  await text.fill(`${marker} mine, saved again`)
  await expect(state(page)).toHaveText("All changes saved")
  await expect(page.getByText("edited elsewhere")).toHaveCount(0)
  await expect.poll(async () => (await saved(request, mine.id)).body).toBe(`${marker} mine, saved again`)
})

/** Holds a first autosave, queues a second, clicks `button`, then edits once more while both wait; answers once every request has settled. */
const raceExplicitSave = async (page: Page, id: string, button: string | RegExp) => {
  const text = page.getByLabel("Text", { exact: true })
  const hold = await holdFirst(page, `**/v1/posts/${id}`, "PATCH")
  const bodies: Array<string> = []
  await page.clock.install()
  page.on("request", (r) => {
    if (r.method() === "PATCH" && new URL(r.url()).pathname === `/v1/posts/${id}`) bodies.push(r.postDataJSON().body)
  })
  await text.fill("Words A")
  await hold.started
  await text.fill("Words B")
  // The debounce for B expires while A is held, so an autosave is queued behind it. The 1.1 s wait outlasts IDLE_MS (800 ms).
  await page.clock.fastForward(1_100)
  await page.getByRole("button", { name: button, exact: true }).click()
  await text.fill("Words C")
  // C's debounce fires while B waits behind A; the 1.1 s wait outlasts IDLE_MS (800 ms).
  await page.clock.fastForward(1_100)
  hold.release()
  await page.unrouteAll({ behavior: "wait" })

  return bodies
}

test("Save draft pressed with an autosave in flight and another queued never overwrites a later edit", async ({ page, request }) => {
  const draft = await createPost(request, unique("Explicit race"))
  await page.goto(`/posts/${draft.id}`)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue(draft.body)

  await raceExplicitSave(page, draft.id, "Save draft")

  // Wait for the explicit save to finish first: polling alone could read C between the autosave and the save that follows it.
  await expect(page.getByText("Draft saved")).toBeVisible()
  await expect(state(page)).toHaveText("All changes saved")
  expect((await saved(request, draft.id)).body).toBe("Words C")
  await expect(page.getByText("edited elsewhere")).toHaveCount(0)
})

test("Schedule with an autosave in flight sends the text from the click, and a later edit saves after it", async ({ page, request }) => {
  const handle = unique("explicit-publish")
  await connectFake(request, handle)
  const draft = await createPost(request, unique("Publish race"))
  await page.goto(`/posts/${draft.id}`)
  await addAccounts(page, handle)
  await scheduleAt(page, "2027-12-01T09:00")
  await expect(state(page)).toHaveText("All changes saved")

  const bodies = await raceExplicitSave(page, draft.id, /^Schedule · /)

  await expect.poll(() => bodies).toContain("Words B")
  await expect.poll(async () => (await saved(request, draft.id)).body).toBe("Words C")

  // Once everything has settled, what is scheduled, what is saved and what the editor shows are one text.
  await expect.poll(async () => (await saved(request, draft.id)).publications.filter((p) => p.state === "scheduled").map((p) => p.text)).toEqual(["Words C"])
  const final = await saved(request, draft.id)
  expect(final.body).toBe("Words C")
  await page.goto(`/posts/${draft.id}`)
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("Words C")
  expect(final.publications.every((p) => p.text === final.body)).toBe(true)
})

test("an explicit save that fails after an autosave landed does not leave the indicator on Saved", async ({ page, request }) => {
  const draft = await createPost(request, unique("Explicit failure"))
  await page.goto(`/posts/${draft.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).toHaveValue(draft.body)

  const hold = await holdFirst(page, `**/v1/posts/${draft.id}`, "PATCH")
  let failing = true

  await page.route(`**/v1/posts/${draft.id}`, (route) => {
    if (failing && route.request().method() === "PATCH" && route.request().postDataJSON().body === "Words B") {
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "The server failed." }) })
    }

    return route.fallback()
  })

  await text.fill("Words A")
  await hold.started
  // Save draft before B's pause ends: the explicit save takes B and waits for A.
  await text.fill("Words B")
  await page.getByRole("button", { name: "Save draft", exact: true }).click()
  hold.release()

  await expect(state(page)).toHaveText("Not saved")
  expect((await saved(request, draft.id)).body).toBe("Words A")
  await page.screenshot({ path: test.info().outputPath("explicit-save-failed.png") })

  // The edit stays owed: the next save carries it.
  failing = false
  await page.getByRole("button", { name: "Save draft", exact: true }).click()
  await expect(state(page)).toHaveText("All changes saved")
  expect((await saved(request, draft.id)).body).toBe("Words B")
})

test("a draft saved, left for another page and reopened later opens at the saved text and keeps saving", async ({ page, request }) => {
  const draft = await createPost(request, unique("Later reopen"))
  await page.goto(`/posts/${draft.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await text.fill("Saved before leaving")
  await expect(state(page)).toHaveText("All changes saved")

  await page.getByRole("link", { name: "Calendar", exact: true }).click()
  await expect(page).toHaveURL(/\/calendar/)
  await page.waitForLoadState("networkidle")
  await page.goBack()
  await expect(text).toHaveValue("Saved before leaving")
  await text.fill("Saved after returning")
  await expect(state(page)).toHaveText("All changes saved")
  await expect(page.getByText("edited elsewhere")).toHaveCount(0)
  await expect.poll(async () => (await saved(request, draft.id)).body).toBe("Saved after returning")
})

test("an edit made just before a reload is flushed on pagehide, for a saved draft and for a new one", async ({ page, request }) => {
  const draft = await createPost(request, unique("Before reload"))
  await page.goto(`/posts/${draft.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).toHaveValue(draft.body)
  await text.fill("Edited and closed within 800 ms")
  await page.reload()
  await expect.poll(async () => (await saved(request, draft.id)).body).toBe("Edited and closed within 800 ms")
  await expect(text).toHaveValue("Edited and closed within 800 ms")

  const fresh = unique("New and reloaded")
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill(fresh)
  await page.reload()
  await expect.poll(async () => (await json(await request.get(`/v1/posts?q=${fresh}`), Schema.Array(Post))).map((p) => p.body)).toEqual([fresh])
})

test("a failed autosave retries on its own after a pause, and at once when the browser comes back online", async ({ page, request }) => {
  const draft = await createPost(request, unique("Retry"))
  await page.goto(`/posts/${draft.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).toHaveValue(draft.body)
  let failing = 1

  await page.route(`**/v1/posts/${draft.id}`, (route) => {
    if (route.request().method() === "PATCH" && failing > 0) {
      failing -= 1

      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Unavailable." }) })
    }

    return route.fallback()
  })

  await text.fill("Retried by itself")
  await expect(state(page)).toHaveText("Not saved")
  await expect(state(page)).toHaveText("All changes saved", { timeout: 10_000 })
  expect((await saved(request, draft.id)).body).toBe("Retried by itself")

  // Offline: every write is refused until the network is back, then the online event sends the edit at once.
  let offline = true

  await page.route(`**/v1/posts/${draft.id}`, (route) => (offline && route.request().method() === "PATCH" ? route.abort() : route.fallback()))
  await text.fill("Sent when online again")
  await expect(state(page)).toHaveText("Not saved")
  offline = false
  await page.evaluate(() => window.dispatchEvent(new Event("online")))
  await expect(state(page)).toHaveText("All changes saved", { timeout: 1_500 })
  expect((await saved(request, draft.id)).body).toBe("Sent when online again")
})

test("a refused publish does not leave the indicator on Not saved", async ({ page, request }) => {
  const handle = unique("refused")
  await connectFake(request, handle)
  // The field refuses a past time, so the page's clock runs behind the server's: 2020 looks like the future here and is refused there.
  await page.clock.setFixedTime(new Date("2019-12-31T09:00:00"))
  await page.goto("/compose")
  await page.getByLabel("Text", { exact: true }).fill("Refused for its time")
  await addAccounts(page, handle)
  await expect(state(page)).toHaveText("All changes saved")
  await scheduleAt(page, "2020-01-01T09:00")
  await page.getByRole("button", { name: /^Schedule · / }).click()
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(state(page)).toHaveText("All changes saved")
})

test("command text is not autosaved while the slash menu is open, and is once it closes", async ({ page, request }) => {
  const draft = await createPost(request, "Original")
  await page.goto(`/posts/${draft.id}`)
  const text = page.getByLabel("Text", { exact: true })
  await expect(text).toHaveValue("Original")
  await page.clock.install()
  await text.fill("Ready for tomorrow /to editor")
  await expect(page.getByRole("listbox")).toBeVisible()
  // Negative: nothing is written in the 1.5 s after that, which outlasts the 800 ms autosave debounce (IDLE_MS).
  await page.clock.fastForward(1500)
  expect((await saved(request, draft.id)).body).toBe("Original")
  await page.keyboard.press("Escape")
  await expect(state(page)).toHaveText("All changes saved")
  expect((await saved(request, draft.id)).body).toBe("Ready for tomorrow /to editor")
})

test("a draft emptied again is discarded and the page returns to a fresh composer; one cleared and retyped, or with an account chosen, stays", async ({ page, request }) => {
  await page.goto("/compose")
  const text = page.getByLabel("Text", { exact: true })
  await text.fill(unique("Soon gone"))
  await expect(page).toHaveURL(/\/posts\/\w+$/)
  const id = page.url().split("/").pop()!
  await expect(page.getByRole("button", { name: "Post actions" })).toBeVisible()

  // Cleared and retyped within the pause: the draft is still the same row.
  await text.fill("")
  await text.fill("Back again")
  await expect(state(page)).toHaveText("All changes saved")
  expect((await saved(request, id)).body).toBe("Back again")

  // Cleared for good: the row goes, the menu with it, and the URL no longer names it. The composer stays, so the field keeps focus.
  await text.evaluate((el) => el.setAttribute("data-marked", ""))
  await text.fill("")
  await expect(page).toHaveURL(/\/compose$/)
  await expect(page.getByRole("button", { name: "Post actions" })).toHaveCount(0)
  expect((await request.get(`/v1/posts/${id}`)).status()).toBe(404)
  await expect(page.getByRole("button", { name: "Save draft", exact: true })).toBeDisabled()
  await expect(text).toBeFocused()
  await expect(text, "the composer was not remounted").toHaveAttribute("data-marked", "")

  // Typing again brings the same post back.
  await page.keyboard.type("Returned")
  await expect(page).toHaveURL(new RegExp(`/posts/${id}$`))
  await expect(state(page)).toHaveText("All changes saved")
  expect((await saved(request, id)).body).toBe("Returned")
  await expect(page.getByRole("button", { name: "Post actions" })).toBeVisible()
  await text.fill("")
  await expect(page).toHaveURL(/\/compose$/)

  // A draft addressed to an account is not empty: clearing its words keeps it.
  const handle = unique("kept")
  await connectFake(request, handle)
  await page.reload()
  await addAccounts(page, handle)
  await text.fill("Words to clear")
  await expect(page).toHaveURL(/\/posts\/\w+$/)
  const kept = page.url().split("/").pop()!
  await text.fill("")
  await expect(state(page)).toHaveText("All changes saved")
  await expect(page).toHaveURL(new RegExp(`/posts/${kept}$`))
  expect((await saved(request, kept)).body).toBe("")
})
