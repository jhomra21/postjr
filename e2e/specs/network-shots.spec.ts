/**
 * Pictures of each network's Add account sheet, composer tab and preview, at 1440 and 390, for design review. They run only with E2E_AUDITS
 * (auditSpecs in playwright.config.ts): network-previews.spec.ts checks every network's preview at three widths on every run.
 * Pictures are saved in results/<network>/.
 */
import { mkdirSync } from "node:fs"
import { Schema } from "effect"
import { Channel, Post } from "../../packages/domain/src/api.ts"
import { CLIP_MP4 as CLIP, fixture, LANDSCAPE_PNG, SQUARE_JPG, uploadImage, uploadVideo } from "../fixtures.ts"
import { connectVia } from "../oauth.ts"
import { connectTelegram } from "../telegram.ts"
import { addAccounts, connectFake, createPost, expect, freshUser, json, pause, postNowButton, schedule, test, unique, untilState, type APIRequestContext } from "../support.ts"

const shotsIn = (network: string) => {
  const folder = new URL(`../results/${network}/`, import.meta.url)
  mkdirSync(folder, { recursive: true })

  return (name: string) => decodeURIComponent(new URL(name, folder).pathname.replace(/^\//, ""))
}

test.describe("reddit", () => {
  const shot = shotsIn("reddit")

  test("screenshots: Add an account, the composer's Reddit tab and the Reddit preview, at 1440 and 390", async ({ browser, baseURL }) => {
    for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
      const { context, request, page } = await freshUser(browser, baseURL!, size)
      const handle = unique("rd-shot")
      const channelId = await connectVia(request, "reddit", handle)
      // A second account, so the composer shows its version tabs beside the Reddit one.
      const other = unique("x-shot")
      await connectVia(request, "x", other)
      const draft = await json(await request.post("/v1/posts", { data: { body: "How we cut our build from ten minutes to one\nThe write-up, with the three changes that mattered most, is at https://example.com/build #buildinpublic" } }), Post)

      await page.goto("/accounts")
      await page.getByRole("button", { name: "Add account" }).first().click()
      await expect(page.getByRole("button", { name: "Reddit", exact: true })).toBeVisible()
      // The sheet slides in; a fixed wait lets it settle before the picture.
      await pause(500)
      await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
      await page.keyboard.press("Escape")

      await page.goto(`/posts/${draft.id}`)
      await addAccounts(page, handle, other)
      // On a phone the previews sit behind a disclosure, which starts open.
      const card = page.getByTestId(`preview-${channelId}`).first()
      await expect(card).toBeVisible()
      await expect(card.getByTestId("reddit-handle")).toContainText(handle)
      await expect(card.getByTestId("reddit-title")).toHaveText("How we cut our build from ten minutes to one")
      await expect(card.getByRole("combobox", { name: "Subreddit for this Reddit post" })).toBeVisible()
      await page.getByRole("tab", { name: new RegExp(handle) }).click()
      await page.screenshot({ path: shot(`composer-reddit-tab-${label}.png`), fullPage: true })

      const subreddit = card.getByRole("combobox", { name: "Subreddit for this Reddit post" })
      await subreddit.fill("r/flair_needed")
      await subreddit.press("Tab")
      await card.getByRole("combobox", { name: "Flair for this Reddit post" }).selectOption({ label: "Ask" })
      await card.scrollIntoViewIfNeeded()
      await card.screenshot({ path: shot(`reddit-preview-${label}.png`) })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

      await context.close()
    }
  })
})

test.describe("discord", () => {
  const shot = shotsIn("discord")

  test("screenshots: Add an account, the channel choice, the composer's Discord tab and its preview, at 1440 and 390", async ({ browser, baseURL }) => {
    for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
      const { context, request, page } = await freshUser(browser, baseURL!, size)
      const handle = unique("dc-shot")

      await page.goto("/accounts")
      await page.getByRole("button", { name: "Add account" }).first().click()
      await expect(page.getByRole("button", { name: "Discord", exact: true })).toBeVisible()
      // The sheet slides in; a fixed wait lets it settle before the picture.
      await pause(500)
      await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
      await page.getByRole("button", { name: "Discord", exact: true }).click()
      await page.getByLabel("Discord handle").fill(handle)
      await page.getByRole("button", { name: "Approve" }).click()
      const dialog = page.getByRole("dialog", { name: "Choose Discord channels" })
      await expect(dialog.getByRole("checkbox", { name: "#general" })).toBeVisible()
      await dialog.getByRole("checkbox", { name: "#general" }).check()
      await pause(500)
      await page.screenshot({ path: shot(`channel-choice-${label}.png`) })
      await dialog.getByRole("button", { name: "Connect channel" }).click()
      await expect(dialog).toBeHidden()

      const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))
      const channelId = channels.find((c) => c.handle === "#general")!.id
      const draft = await createPost(request, `Release notes, version 4\nThe write-up is at https://example.com/notes and the changes are small.`, [{ assetId: (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id, alt: "A test pattern" }])

      await page.goto(`/posts/${draft.id}`)
      await addAccounts(page, "#general")
      const card = page.getByTestId(`preview-${channelId}`).first()
      await expect(card).toBeVisible()
      await expect(card.getByTestId("discord-channel")).toContainText(`#general`)
      await expect(card.getByTestId("discord-channel")).toContainText(`Server ${handle}`)
      await expect(card.getByText("PostJr", { exact: true }).first()).toBeVisible()
      await expect(postNowButton(page)).toBeEnabled()
      await page.screenshot({ path: shot(`composer-discord-${label}.png`), fullPage: true })

      await card.scrollIntoViewIfNeeded()
      await card.screenshot({ path: shot(`discord-preview-${label}.png`) })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

      await context.close()
    }
  })
})

test.describe("slack", () => {
  const shot = shotsIn("slack")

  const photo = async (request: APIRequestContext) => (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id

  test("screenshots: Add an account, the channel picker, the composer's Slack tab and the Slack preview, at 1440 and 390", async ({ browser, baseURL }) => {
    for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
      const { context, request, page } = await freshUser(browser, baseURL!, size)
      // A second account on another network, so the composer shows its version tabs beside the Slack one.
      const other = unique("x-shot")
      await connectFake(request, other)
      const handle = unique("slk-shot")
      const draft = await createPost(request, `Release 2.4 is out\nThe changelog, with the three fixes that mattered most, is at https://example.com/changelog #release`, [{ assetId: await photo(request), alt: "The new dashboard" }])

      await page.goto("/accounts")
      await page.getByRole("button", { name: "Add account" }).first().click()
      await expect(page.getByRole("button", { name: "Slack", exact: true })).toBeVisible()
      // The sheet slides in; a fixed wait lets it settle before the picture.
      await pause(500)
      await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
      await page.getByRole("button", { name: "Slack", exact: true }).click()
      await page.getByLabel("Slack handle").fill(handle)
      await page.getByRole("button", { name: "Approve" }).click()
      const picker = page.getByRole("dialog", { name: "Choose Slack channels" })
      await expect(picker.getByRole("checkbox", { name: new RegExp(`#${handle}-general`) })).toBeVisible()
      await picker.getByRole("checkbox", { name: new RegExp(`#${handle}-general`) }).check()
      await pause(300)
      await page.screenshot({ path: shot(`channel-picker-${label}.png`) })
      await picker.getByRole("button", { name: "Connect channel" }).click()
      await expect(picker).toBeHidden()
      const channelId = (await json(await request.get("/v1/channels"), Schema.Array(Channel))).find((c) => c.handle === `#${handle}-general`)!.id

      await page.goto(`/posts/${draft.id}`)
      await addAccounts(page, `${handle}-general`, other)
      await page.getByRole("tab", { name: "Slack" }).click()
      const card = page.getByTestId(`preview-${channelId}`).first()
      await expect(card).toBeVisible()
      await expect(card.getByTestId("slack-channel")).toHaveText(`#${handle}-general`)
      await expect(card).toContainText("Release 2.4 is out")
      await page.screenshot({ path: shot(`composer-slack-tab-${label}.png`), fullPage: true })

      await card.scrollIntoViewIfNeeded()
      await card.screenshot({ path: shot(`slack-preview-${label}.png`) })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

      await context.close()
    }
  })
})

test.describe("linkedin", () => {
  const shot = shotsIn("linkedin")

  const uploadMedia = async (request: APIRequestContext, data: Buffer, mime: string) => (await uploadImage(request, data, mime)).id

  test("screenshots: the add-account list, the composer preview and a history row, at 1440 and 390", async ({ page, request }) => {
    const handle = unique("li-shot")
    const channelId = await connectVia(request, "linkedin", handle)
    const image = await uploadMedia(request, fixture("square.jpg"), "image/jpeg")
    const text = `Excited to share what we shipped this week (and what's next).\n\nThree things we learned:\n1. Ship small\n2. Write it down\n3. Say thanks #${handle.replace(/\W/g, "")}`
    const post = await createPost(request, text, [{ assetId: image, alt: "A square" }])
    await untilState(request, (await schedule(request, post.id, [channelId])).publications[0]!.id, ["published"])
    const draft = await createPost(request, text, [{ assetId: image, alt: "A square" }])

    for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
      await page.setViewportSize(size)
      await page.goto("/channels")
      await page.getByRole("button", { name: "Add account" }).click()
      await expect(page.getByRole("button", { name: "LinkedIn", exact: true })).toBeVisible()
      await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
      await page.keyboard.press("Escape")

      await page.goto(`/posts/${draft.id}`)
      await addAccounts(page, handle)
      await page.keyboard.press("Escape")
      // On a phone the previews sit behind a disclosure.
      const disclosure = page.getByRole("button", { name: /^Preview \d+ version/ })

      if ((await disclosure.count()) > 0 && (await disclosure.getAttribute("aria-expanded")) === "false") await disclosure.click()
      const card = page.getByTestId(`preview-${channelId}`).first()
      await expect(card).toBeVisible()
      await expect(card).toContainText("Public")
      await card.scrollIntoViewIfNeeded()
      await page.screenshot({ path: shot(`composer-preview-${label}.png`), fullPage: label === "390" })

      await page.goto("/history")
      await expect(page.getByText("Excited to share").first()).toBeVisible()
      await page.screenshot({ path: shot(`history-row-${label}.png`) })
    }

    expect((await request.delete(`/v1/posts/${draft.id}`)).status()).toBe(200)
  })
})

test.describe("telegram", () => {
  const shot = shotsIn("telegram")

  const photo = async (request: APIRequestContext, bytes: Buffer, mime = "image/jpeg") => ({ assetId: (await uploadImage(request, bytes, mime)).id, alt: "A test pattern" })

  test("screenshots: Add an account, the code steps, the composer with Telegram and its preview, at 1440 and 390", async ({ browser, baseURL }) => {
    for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
      const { context, request, page } = await freshUser(browser, baseURL!, size)
      const handle = unique("tg-shot")
      const channelId = await connectTelegram(request, handle, { title: "Build in public" })
      const other = unique("x-shot")
      await request.post("/v1/channels/fake", { data: { handle: other } })
      const draft = await createPost(request, `We shipped the new scheduler today.\nThe write-up, with the three changes that mattered most, is at https://example.com/build #buildinpublic`, [await photo(request, SQUARE_JPG)])

      await page.goto("/accounts")
      await page.getByRole("button", { name: "Add account" }).first().click()
      await expect(page.getByRole("button", { name: "Telegram", exact: true })).toBeVisible()
      // The sheet slides in; a fixed wait lets it settle before the picture.
      await pause(500)
      await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
      await page.getByRole("button", { name: "Telegram", exact: true }).click()
      await page.getByRole("button", { name: "Get a code" }).click()
      await expect(page.getByTestId("telegram-steps")).toBeVisible()
      await pause(300)
      await page.screenshot({ path: shot(`accounts-code-${label}.png`) })
      await page.keyboard.press("Escape")

      // Every account's preview open at once, as the "Compare all" switch does, so the Telegram card is drawn beside the other.
      await page.addInitScript(() => localStorage.setItem("j-post.previews-compare", "1"))
      await page.goto(`/posts/${draft.id}`)
      await addAccounts(page, handle, other)
      const card = page.getByTestId(`preview-${channelId}`).first()
      await expect(card).toBeVisible()
      await expect(card).toContainText("Build in public")
      await expect(card.locator("img[alt]:not([alt=''])")).toHaveCount(1)
      await page.screenshot({ path: shot(`composer-telegram-${label}.png`), fullPage: true })
      // A phone's send bar floats over the page and would sit on the card in its own shot.
      await page.addStyleTag({ content: "@media (width < 768px) { [class*='fixed'] { display: none !important } }" })
      await card.scrollIntoViewIfNeeded()
      await card.screenshot({ path: shot(`telegram-preview-${label}.png`) })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

      await context.close()
    }
  })
})

test.describe("pinterest", () => {
  const shot = shotsIn("pinterest")

  const image = async (request: APIRequestContext, bytes: Buffer = SQUARE_JPG, mime = "image/jpeg") => (await uploadImage(request, bytes, mime)).id

  test("screenshots: Add an account, the composer's Pinterest tab and the Pin preview, at 1440 and 390", async ({ browser, baseURL }) => {
    for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
      const { context, request, page } = await freshUser(browser, baseURL!, size)
      const handle = unique("pin-shot")
      const channelId = await connectVia(request, "pinterest", handle)
      // A second account, so the composer shows its version tabs beside the Pinterest one.
      const other = unique("x-shot")
      await connectVia(request, "x", other)

      const draft = await createPost(
        request,
        `Weeknight pasta in 20 minutes\nBoil the pasta, save a cup of the water and finish it in the pan. Full recipe at https://example.com/pasta #dinner`,
        [{ assetId: await image(request, LANDSCAPE_PNG, "image/png"), alt: "A bowl of pasta" }],
      )

      await page.goto("/accounts")
      await page.getByRole("button", { name: "Add account" }).first().click()
      await expect(page.getByRole("button", { name: "Pinterest", exact: true })).toBeVisible()
      // The sheet slides in; a fixed wait lets it settle before the picture.
      await pause(500)
      await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
      await page.keyboard.press("Escape")

      await page.goto(`/posts/${draft.id}`)
      await addAccounts(page, handle, other)
      // On a phone the previews sit behind a disclosure, which starts open.
      const card = page.getByTestId(`preview-${channelId}`).first()
      await expect(card).toBeVisible()
      await expect(card.getByTestId("pin-title")).toContainText("Weeknight pasta in 20 minutes")
      await expect(card.getByTestId("pin-site")).toHaveText("example.com")
      await expect(card.getByTestId("pin-handle")).toContainText(handle)
      await expect(card.getByRole("combobox", { name: "Board for this Pin" })).toBeVisible()
      await expect(card.getByText("Choose a board for this Pin.")).toHaveCount(0)
      await page.getByRole("tab", { name: new RegExp(handle) }).click()
      await page.screenshot({ path: shot(`composer-pinterest-tab-${label}.png`), fullPage: true })

      await card.getByRole("combobox", { name: "Board for this Pin" }).selectOption({ label: "Dinner ideas" })
      await expect(card.getByRole("combobox", { name: "Board section for this Pin" })).toBeVisible()
      await card.scrollIntoViewIfNeeded()
      await card.screenshot({ path: shot(`pin-preview-${label}.png`) })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

      await context.close()
    }
  })
})

test.describe("youtube", () => {
  const shot = shotsIn("youtube")

  /** The fixture clip with a unique tail: PostJr keeps one asset per file, so the same bytes would come back with the facts of whoever uploaded them first. */
  const vertical = async (request: APIRequestContext) => {
    const box = Buffer.alloc(8 + Math.floor(Math.random() * 150_000))
    box.writeUInt32BE(box.length, 0)
    box.write("free", 4, "latin1")

    return (await uploadVideo(request, Buffer.concat([CLIP, box]), { width: 360, height: 640, durationMs: 3000 })).id
  }

  test("screenshots: Add an account, the composer's YouTube tab and the Shorts preview, at 1440 and 390", async ({ browser, baseURL }) => {
    for (const [label, size] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
      const { context, request, page } = await freshUser(browser, baseURL!, size)
      const handle = unique("yt-shot")
      const channelId = await connectVia(request, "youtube", handle)
      // A second account, so the composer shows its version tabs beside the YouTube one.
      const other = unique("x-shot")
      await connectVia(request, "x", other)
      const draft = await createPost(request, `How we cut our build from ten minutes to one\nThe write-up, with the three changes that mattered most, is at https://example.com/build #buildinpublic`, [{ assetId: await vertical(request), alt: "A test pattern" }])

      await page.goto("/accounts")
      await page.getByRole("button", { name: "Add account" }).first().click()
      await expect(page.getByRole("button", { name: "YouTube Shorts", exact: true })).toBeVisible()
      // The sheet slides in; a fixed wait lets it settle before the picture.
      await pause(500)
      await page.screenshot({ path: shot(`accounts-add-${label}.png`) })
      await page.keyboard.press("Escape")

      await page.goto(`/posts/${draft.id}`)
      await addAccounts(page, handle, other)
      // On a phone the previews sit behind a disclosure, which starts open.
      const card = page.getByTestId(`preview-${channelId}`).first()
      await expect(card).toBeVisible()
      await expect(card.getByTestId("shorts-mark")).toBeVisible()
      await expect(card.getByTestId("shorts-handle")).toContainText(handle)
      await expect(card.getByTestId("shorts-title")).toContainText("How we cut our build from ten minutes to one")
      await expect(card.getByTestId("shorts-title")).not.toContainText("write-up")
      await expect(card.getByRole("combobox", { name: "Who can see this YouTube Short" })).toBeVisible()
      await expect(card.getByText("Who can see it")).toHaveCount(1)
      await expect(card.getByRole("textbox", { name: "YouTube title" })).toHaveValue("How we cut our build from ten minutes to one")
      await expect(page.getByTestId("youtube-certification")).toBeVisible()
      await expect(card.getByRole("combobox", { name: "Is this YouTube Short made for kids?" })).toBeVisible()
      await expect(page.getByText("YouTube needs your choices")).toHaveCount(0)
      await page.getByRole("tab", { name: new RegExp(handle) }).click()
      await page.screenshot({ path: shot(`composer-youtube-tab-${label}.png`), fullPage: true })

      await card.getByRole("combobox", { name: "Who can see this YouTube Short" }).selectOption({ label: "Public" })
      await card.getByRole("combobox", { name: "Is this YouTube Short made for kids?" }).selectOption({ label: "No" })
      await page.screenshot({ path: shot(`composer-certification-${label}.png`), fullPage: true })
      await card.scrollIntoViewIfNeeded()
      await card.screenshot({ path: shot(`shorts-preview-${label}.png`) })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${label}`).toBe(true)

      await context.close()
    }
  })
})
