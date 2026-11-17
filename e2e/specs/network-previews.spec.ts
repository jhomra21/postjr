/**
 * Every network's preview drawn as that network draws a post (components/previews/NetworkMock.tsx), for a text with
 * an image, text alone, a three-part thread, a long text and a video, at 1440 and 390. Each run writes a screenshot
 * per network and a JSON receipt of what was measured to e2e/results/previews-v4/<PREVIEWS_LABEL, default "after">/, so the check repeats.
 *
 * Failure modes guarded against:
 * - a network's preview is missing, or does not name the account (its handle) as the network does
 * - a mock overflows its card or the page at 390 or 1440 (a long handle, a wide grid, a row of actions)
 * - the ALT mark is missing where a network draws one, or appears on a network that does not
 * - a thread shows fewer or more parts than the draft has, or a network without threads hides that it posts part 1 only
 * - a long text is not cut where LinkedIn and Instagram cut it, or "see more" does not open it
 * - the video network shows no video, or shows no cover for a photo post; a text-only post leaves TikTok without its empty frame
 * - a YouTube Short's mock loses the Shorts mark or the channel handle, draws an image, or asks for "who can see it" as an error line instead of in the card
 * - a Telegram channel's mock loses the channel's name or handle, or the post part 1 only note a thread needs
 * - a Pin's mock loses its title, the account's handle or the board select, or asks for the board as an error line instead of in the card
 * - a Slack message loses its channel, its PostJr APP tag, or its replies in the thread
 * - the text becomes editable inside a mock, or loses its name for assistive tech ("Text for <account>")
 */
import { Schema } from "effect"
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Channel, Post } from "../../packages/domain/src/api.ts"
import { CLIP_MP4, SQUARE_JPG, uploadImage, uploadVideo } from "../fixtures.ts"
import { connectDiscord, connectSlack, connectVia } from "../oauth.ts"
import { connectTelegram } from "../telegram.ts"
import { addAccounts, expect, FAKE, json, test, unique, type APIRequestContext } from "../support.ts"

const OUT = fileURLToPath(new URL(`../results/previews-v4/${process.env.PREVIEWS_LABEL ?? "after"}/`, import.meta.url))
const WIDTHS = [1440, 390] as const

interface Account {
  readonly network: string
  /** What the composer's picker and the preview name the account by. */
  readonly handle: string
  /** What the composer's picker is searched by, when the handle alone is not unique. */
  readonly pick?: string
  readonly channelId: string
}

const connectBluesky = async (request: APIRequestContext): Promise<Account> => {
  const handle = unique("pv-bsky")
  const response = await request.post("/v1/channels/bluesky", { data: { identifier: handle, appPassword: "app-password", service: FAKE() } })
  expect(response.ok(), await response.text()).toBe(true)

  return { network: "bluesky", handle, channelId: (await json(response, Channel)).id }
}

const connectMastodon = async (request: APIRequestContext): Promise<Account> => {
  const domain = `${unique("m")}.example`
  const handle = unique("pv-masto")
  const start = await request.post("/v1/channels/mastodon/connect", { data: { instance: domain } })
  expect(start.ok(), await start.text()).toBe(true)
  const consent = new URL((await json(start, Schema.Struct({ url: Schema.String }))).url)
  consent.searchParams.set("__handle", handle)
  const approved = await request.get(consent.toString(), { maxRedirects: 0 })
  const callback = new URL(approved.headers().location!)
  const done = await request.get(callback.pathname + callback.search, { maxRedirects: 0 })
  expect(new URL(done.headers().location!, "http://x").searchParams.get("error")).toBeNull()
  const channels = await json(await request.get("/v1/channels"), Schema.Array(Channel))

  return { network: "mastodon", handle, channelId: channels.find((c) => c.network === "mastodon" && c.handle === `@${handle}@${domain}`)!.id }
}

const connectOAuth = async (request: APIRequestContext, network: "x" | "threads" | "instagram" | "linkedin" | "tiktok" | "youtube" | "pinterest" | "reddit"): Promise<Account> => {
  const handle = unique(`pv-${network}`)

  return { network, handle, channelId: await connectVia(request, network, handle) }
}

/** A Discord account is a channel: the composer and the preview name it "#general". */
const connectDiscordChannel = async (request: APIRequestContext): Promise<Account> => {
  const server = unique("pv-discord")
  const [channelId] = await connectDiscord(request, server)

  // Every server has a #general, so the picker is told apart by the server's name.
  return { network: "discord", handle: "#general", pick: `Server ${server}`, channelId: channelId! }
}

const connectTelegramAccount = async (request: APIRequestContext): Promise<Account> => {
  const handle = unique("pv-telegram")

  return { network: "telegram", handle, channelId: await connectTelegram(request, handle) }
}

/** A Slack account is a channel the owner chose; the composer and the preview name it `#<handle>-general`. */
const connectSlackAccount = async (request: APIRequestContext): Promise<Account> => {
  const handle = unique("pv-slack")
  const [channel] = await connectSlack(request, handle)

  return { network: "slack", handle: `${handle}-general`, channelId: channel!.id }
}

const LONG = "We rebuilt the scheduler this quarter and learned three things the hard way: queues forget, clocks drift, and every retry needs a name. Read the write-up at https://example.com/scheduler and tell us what you would have done. #buildinpublic @sam"

const SCENARIOS = {
  "text-image": async (request: APIRequestContext) => ({
    body: "Harbour walk, first light.\nhttps://example.com/walk #harbour",
    media: [{ assetId: (await uploadImage(request, SQUARE_JPG, "image/jpeg")).id, alt: "The harbour at dawn" }],
  }),
  "text-only": async () => ({ body: "Three shots from the harbour walk.\n\nMore tomorrow." }),
  thread: async () => ({
    body: "A short thread on what we got wrong in the first version of the calendar.",
    thread: [{ body: "1. We drew every post as a card, so a busy week looked like a wall." }, { body: "2. Folding is better, as long as the failures never fold." }],
  }),
  long: async () => ({ body: LONG }),
  video: async (request: APIRequestContext) => ({ body: "Behind the scenes, ten seconds.", media: [{ assetId: (await uploadVideo(request, CLIP_MP4, { width: 640, height: 360, durationMs: 3000 })).id, alt: "" }] }),
} as const

/** Networks that draw the ALT mark on a described image. */
const ALT_NETWORKS = new Set(["x", "bluesky", "mastodon", "threads", "discord"])
const THREAD_NETWORKS = new Set(["x", "bluesky", "mastodon", "threads", "discord"])

for (const scenario of ["text-image", "text-only", "thread", "long", "video"] as const) {
  test(`every network's preview mirrors its post: ${scenario}`, async ({ page, request }) => {
    test.setTimeout(90_000)
    mkdirSync(OUT, { recursive: true })
    await page.addInitScript(() => localStorage.setItem("j-post.previews-compare", "1"))

    const accounts: ReadonlyArray<Account> = [
      await connectOAuth(request, "x"),
      await connectBluesky(request),
      await connectMastodon(request),
      await connectOAuth(request, "threads"),
      await connectOAuth(request, "instagram"),
      await connectOAuth(request, "linkedin"),
      await connectOAuth(request, "tiktok"),
      await connectOAuth(request, "youtube"),
      await connectDiscordChannel(request),
      await connectTelegramAccount(request),
      await connectOAuth(request, "pinterest"),
      await connectSlackAccount(request),
      await connectOAuth(request, "reddit"),
    ]

    const created = await request.post("/v1/posts", { data: await SCENARIOS[scenario](request) })
    expect(created.ok(), await created.text()).toBe(true)
    const { id } = await json(created, Post)
    const receipt: Array<{ readonly width: number; readonly network: string; readonly box: { readonly width: number; readonly height: number }; readonly overflowing: number }> = []

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/posts/${id}`)
      await addAccounts(page, ...accounts.map((a) => a.pick ?? a.handle))

      // A phone folds the previews under one button, which starts open.
      if (width < 768) await expect(page.getByRole("button", { name: /^Preview/ })).toHaveAttribute("aria-expanded", "true")
      await expect(page.getByRole("article", { name: /^Preview for / })).toHaveCount(accounts.length)

      // Far from every limit, the counter row is one line, for the nearest limit.
      if (scenario === "text-image") await expect(page.getByTestId("counter")).toHaveCount(1)

      // A phone's send bar floats over the page and would sit on the cards in their own shots.
      await page.addStyleTag({ content: "@media (width < 768px) { [class*='fixed'] { display: none !important } }" })

      for (const account of accounts) {
        const preview = page.getByTestId(`preview-${account.channelId}`)
        await preview.scrollIntoViewIfNeeded()
        await expect(preview.getByText(account.handle).first()).toBeVisible()
        // A Pin draws its title and its description as two texts; the title comes first.
        const textbox = preview.getByRole("textbox", { name: /^Text for / }).first()
        await expect(textbox).toBeVisible()
        await expect(textbox).not.toHaveAttribute("contenteditable", /.*/)

        // The ALT mark: only on the networks that draw one, and only for a described image.
        const alt = preview.getByTestId("alt-badge")
        await expect(alt).toHaveCount(scenario === "text-image" && ALT_NETWORKS.has(account.network) ? 1 : 0)

        // The preview holds no counter of its own, and the picture is drawn once: as the cover of a TikTok photo post, like the others.
        await expect(preview.getByTestId("preview-counter")).toHaveCount(0)

        if (scenario === "text-image" && ["x", "tiktok", "threads", "instagram"].includes(account.network)) await expect(preview.locator('img[alt="The harbour at dawn"]')).toHaveCount(1)

        // A thread is every part on the networks that chain them; the others say they post part 1 only.
        if (scenario === "thread") {
          if (THREAD_NETWORKS.has(account.network)) await expect(preview.getByRole("list", { name: "Thread" }).getByRole("listitem")).toHaveCount(3)
          // Instagram's and Reddit's later parts are the first comments under the post.
          else if (account.network === "instagram" || account.network === "reddit") await expect(preview.getByRole("list", { name: "Comments" }).getByRole("listitem")).toHaveCount(2)
          // Slack's later parts are replies in the message's thread.
          else if (account.network === "slack") await expect(preview.getByRole("list", { name: "Replies in the thread" }).getByRole("listitem")).toHaveCount(2)
          else await expect(preview.getByText(/posts part 1 only/)).toBeVisible()
        } else {
          await expect(preview.getByRole("list", { name: "Thread" })).toHaveCount(0)
        }

        if (scenario === "long") {
          const more = preview.getByRole("button", { name: account.network === "linkedin" ? "…more" : "… more" })
          const cuts = account.network === "linkedin" || account.network === "instagram" || account.network === "tiktok" || account.network === "pinterest"
          await expect(more).toHaveCount(cuts ? 1 : 0)

          if (account.network === "linkedin") {
            await expect(textbox).not.toContainText("tell us what you would have done")
            await more.click()
            await expect(textbox).toContainText("tell us what you would have done")
            await expect(more).toHaveCount(0)
          }
        }

        if (scenario === "video" && ["x", "instagram", "tiktok", "youtube"].includes(account.network)) {
          await expect(preview.locator("video")).toHaveCount(1)
          const video = preview.locator("video")
          const play = preview.getByRole("button", { name: /^(Play|Pause) video$/ })
          await expect(play).toHaveCount(1)
          // Never with sound: a video that is playing by itself is muted.
          expect(await video.evaluate((v: HTMLVideoElement) => v.muted || v.paused)).toBe(true)

          // A tap plays it and puts the player's controls up. At 390 this suite's Chromium refuses every media URL
          // after the second navigation ("URL safety check", also before these changes), so playback is checked at 1440.
          if (account.network === "x" && width === 1440) {
            await play.click()
            await expect(video).toHaveJSProperty("paused", false)
            await expect(video).toHaveAttribute("controls", "")
          }
        }

        if (scenario === "text-only" && account.network === "tiktok") {
          await expect(preview.getByText("No video or photos yet")).toBeVisible()
          // Who can see it is chosen in the card, not reported as an error line.
          await expect(preview.getByRole("combobox", { name: "Who can see this TikTok post" })).toBeVisible()
          await expect(preview.getByText("Choose who can see this TikTok post.")).toHaveCount(0)
          await expect(preview.getByRole("button", { name: "Add image or video" })).toBeVisible()
        }

        // A Short is one video: its card has the Shorts mark and the channel's handle, no image, and "who can see it" in the footer.
        if (account.network === "youtube") {
          await expect(preview.getByTestId("shorts-mark")).toBeVisible()
          await expect(preview.getByTestId("shorts-handle")).toContainText(account.handle)
          await expect(preview.locator("img[alt]:not([alt=''])")).toHaveCount(0)
          await expect(preview.getByRole("combobox", { name: "Who can see this YouTube Short" })).toBeVisible()
          await expect(preview.getByText("Choose who can see this YouTube Short.")).toHaveCount(0)

          if (scenario === "text-only") await expect(preview.getByText("No video or photos yet")).toBeVisible()
        }

        // A Pin has the board chosen in its card (no error line for it), and the text's first line as its title.
        if (account.network === "pinterest") {
          await expect(preview.getByTestId("pin-handle")).toContainText(account.handle)
          await expect(preview.getByRole("combobox", { name: "Board for this Pin" })).toBeVisible()
          await expect(preview.getByText("Choose a board for this Pin.")).toHaveCount(0)
          await expect(preview.getByTestId("pin-title")).toContainText(scenario === "text-image" ? "Harbour walk, first light." : /\S/)
        }

        // A Slack message is from the PostJr app, in the channel; its APP tag is drawn, and the image shows without an ALT mark.
        if (account.network === "slack") {
          await expect(preview.getByTestId("slack-channel")).toHaveText(`#${account.handle}`)
          await expect(preview.getByText("APP", { exact: true })).toBeVisible()
        }

        // A Reddit post names its subreddit (none chosen yet), the account, and asks for the subreddit in the card, not as an error line.
        if (account.network === "reddit") {
          await expect(preview.getByTestId("reddit-handle")).toContainText(account.handle)
          await expect(preview.getByTestId("reddit-subreddit")).toHaveText("Choose a subreddit")
          await expect(preview.getByRole("combobox", { name: "Subreddit for this Reddit post" })).toBeVisible()
          await expect(preview.getByTestId("reddit-title")).not.toBeEmpty()
          await expect(preview.getByText(/Choose a subreddit for this Reddit post/)).toHaveCount(0)
        }

        // TikTok draws the cover of a photo post; a post with no image draws none.
        if (scenario !== "video" && account.network === "tiktok") await expect(preview.locator("img[alt]:not([alt=''])")).toHaveCount(scenario === "text-image" ? 1 : 0)

        // Nothing sticks out of the card: not the card itself, and not a child (a horizontal strip scrolls and TikTok's sound name scrolls by design).
        const measured = await preview.evaluate((card) => {
          const edge = card.getBoundingClientRect().right
          const out = Array.from(card.querySelectorAll("*")).filter((el) => !el.closest(".overflow-x-auto, [data-marquee]") && el.getBoundingClientRect().right > edge + 1).length

          return { overflowing: out + Number(card.scrollWidth > card.clientWidth + 1), box: { width: Math.round(card.getBoundingClientRect().width), height: Math.round(card.getBoundingClientRect().height) } }
        })

        expect(measured.overflowing, `${account.network} at ${width}`).toBe(0)

        receipt.push({ width, network: account.network, ...measured })
        await preview.screenshot({ path: `${OUT}${scenario}-${account.network}-${width}.png` })
      }

      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page scrolls sideways at ${width}`).toBe(true)
      await page.screenshot({ path: `${OUT}${scenario}-all-${width}.png`, fullPage: true })
    }

    writeFileSync(`${OUT}${scenario}.json`, `${JSON.stringify(receipt, null, 2)}\n`)
  })
}
