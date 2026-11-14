/**
 * Records the real-app footage for the homepage's Agentic video. Run it through `bun e2e/render-demo-video.ts`, which also composes and encodes the
 * video; on its own the spec is skipped, so `bun run e2e` never rewrites the footage. Output in e2e/results/demo-video/ (gitignored):
 * - clip/<n>.jpg and clip.json: one continuous take of the real week calendar (cards arriving, a real drag) and composer, frames with their times, and the marks the composer's scenes start at.
 * - row-scheduled.png, row-published.png: the real agenda row of a Bluesky post before and after the fake network published it, and avatar.svg.
 *
 * Failure modes, listed before the spec was written:
 * - the seeded posts land in the wrong week or on a day the calendar scrolled away from, so a card is out of view: the spec asserts each card is visible
 * - the drag does nothing (a card pressed while a live update moves it): the spec waits for the schedule request and the card in its new column
 * - the Worker's alarm publishes a seeded post on the real clock: every post is due in 2031, after it
 * - the second workspace's tick publishes the first one's posts: footage of the first is finished before the tick
 * - the screencast delivers no frames, or too few to cover the take: the spec asserts a frame rate and a minimum length
 * - a decoration (cursor, drag ghost, arrival animation) stays on the page after its moment and shows in a later scene: each is removed or ends with the take
 */
import { Schema } from "effect"
import { execFileSync } from "node:child_process"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Media, Post } from "../../packages/domain/src/api.ts"
import { HILL_CLIMB_PHOTOS } from "../fixtures.ts"
import { connectFake, expect, FAKE, json, OWNER, pause, passwordAccount, SIGNED_OUT, stateDir, test, tick } from "../support.ts"
import type { APIRequestContext, Browser } from "../support.ts"

test.skip(!process.env.DEMO_VIDEO, "Run through e2e/render-demo-video.ts")

// The trace's own screencast would start first and fix the frame size at 800px for ours too.
test.use({ trace: "off", screenshot: "off" })

const NOW = Date.UTC(2031, 2, 12, 10, 0, 0)
const OUT = fileURLToPath(new URL("../results/demo-video/", import.meta.url))
/**
 * The footage is 1488x840, drawn 1:1 inside the video's window. The screencast captures CSS pixels whatever the device scale factor,
 * so the page is zoomed instead: the app lays out as 1240x700 and draws 1.2 times larger, which keeps its type sharp.
 */

const FRAME = { width: 1488, height: 840 }
const ZOOM = 1.2

/** A UTC time `days` from NOW's day at "HH:MM". */
const at = (days: number, time: string) => Date.UTC(2031, 2, 12 + days, Number(time.slice(0, 2)), Number(time.slice(3)))

const id = (n: number) => `01DM${String(n).padStart(22, "0")}`

const HANDLES = { bluesky: "cornerroast.bsky.social", x: "cornerroast", mastodon: "cornerroast@mastodon.social", tiktok: "cornerroast.coffee" } as const

const upload = async (api: APIRequestContext, bytes: Buffer) => json(await api.post("/v1/media", { data: bytes, headers: { "content-type": "image/jpeg" } }), Media)

const drawAs = (handle: string, network: string) =>
  execFileSync("bun", ["--no-env-file", "local-state.ts", "channel-network", handle, network], {
    cwd: `${import.meta.dirname}/..`,
    encoding: "utf8",
    env: { ...process.env, E2E_STATE_DIR: stateDir() },
  })

const signUp = async (browser: Browser, baseURL: string, email: string, ip: string) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": ip } })
  const account = { email, password: OWNER.password, name: "Corner Roast" }
  const response = await context.request.post("/api/auth/sign-up/email", { data: await passwordAccount(account, baseURL), headers: { origin: baseURL } })
  expect(response.ok(), await response.text()).toBe(true)

  return { context, api: context.request, session: await context.storageState() }
}

const persona = async (api: APIRequestContext, handle: string) => {
  const response = await api.post(`${FAKE()}/__persona`, { data: { handle, displayName: "Corner Roast", avatar: true } })
  expect(response.ok(), await response.text()).toBe(true)
}

/** Decoration for the take only: a pointer, a ghost of the dragged card (headless Chromium draws no drag image), and staggered arrival of the seeded cards. */
const decorate = (ids: Array<string>) => {
  const style = document.createElement("style")
  style.textContent = `
    @keyframes demo-in { from { opacity: 0; translate: 0 -36px; scale: 0.94 } }
    [data-slot=toaster] { display: none }
    [data-demo-arrive] div:has(> [data-row] > [data-testid=calendar-post]) { animation: demo-in 620ms cubic-bezier(0.23, 1, 0.32, 1) both }
    ${ids.map((post, i) => `[data-demo-arrive] div:has(> [data-row] > [data-post="${post}"]) { animation-delay: ${700 + i * 450}ms }`).join("\n")}
    #demo-pointer { position: fixed; z-index: 2147483647; left: 0; top: 0; width: 28px; height: 28px; pointer-events: none; filter: drop-shadow(0 2px 3px rgb(0 0 0 / 0.35)); opacity: 0; transition: opacity 200ms }
    #demo-ghost { position: fixed; z-index: 2147483646; pointer-events: none; rotate: 2deg; scale: 1.03; box-shadow: 0 18px 40px rgb(31 42 55 / 0.28); border-radius: 8px; opacity: 0.96 }
  `
  document.addEventListener("DOMContentLoaded", () => {
    document.head.appendChild(style)
    document.documentElement.dataset.demoArrive = ""
    const pointer = document.createElement("div")
    pointer.id = "demo-pointer"
    pointer.innerHTML = `<svg viewBox="0 0 28 28" width="28" height="28"><path d="M5 3l16 10.5-7 1.5 4 8-3.2 1.5-4-8L5 22z" fill="#1f2a37" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`
    document.body.appendChild(pointer)
    let ghost: HTMLElement | null = null
    let grab = { x: 0, y: 0 }

    const move = (event: MouseEvent) => {
      pointer.style.opacity = "1"
      pointer.style.translate = `${event.clientX - 5}px ${event.clientY - 3}px`

      if (ghost) ghost.style.translate = `${event.clientX - grab.x}px ${event.clientY - grab.y}px`
    }

    document.addEventListener("mousemove", move, true)
    document.addEventListener("dragover", move, true)
    document.addEventListener("dragstart", (event) => {
      // SAFETY: a dragstart on a card is dispatched on an element, never on the document.
      const card = (event.target as Element).closest("[data-testid=calendar-post]")

      if (!card) return
      const box = card.getBoundingClientRect()
      grab = { x: event.clientX - box.left, y: event.clientY - box.top }
      // SAFETY: cloning an element gives an element.
      ghost = card.cloneNode(true) as HTMLElement
      ghost.id = "demo-ghost"
      ghost.removeAttribute("data-testid")
      Object.assign(ghost.style, { width: `${box.width}px`, height: `${box.height}px`, left: "0", top: "0", position: "fixed", translate: `${box.left}px ${box.top}px`, animation: "none", opacity: "0.96" })
      document.body.appendChild(ghost)
    }, true)
    const drop = () => { ghost?.remove(); ghost = null }

    document.addEventListener("dragend", drop, true)
    document.addEventListener("drop", drop, true)
  })
}

test("record the real-app footage for the Agentic video", async ({ browser, baseURL }) => {
  test.setTimeout(600_000)
  await rm(OUT, { recursive: true, force: true })
  await mkdir(`${OUT}clip`, { recursive: true })
  const origin = baseURL!

  const { context: setup, api, session } = await signUp(browser, origin, "corner@example.com", "192.0.2.81")

  for (const handle of Object.values(HANDLES)) await persona(api, handle)

  const channels = Object.fromEntries(await Promise.all(Object.entries(HANDLES).map(async ([network, handle]) => [network, (await connectFake(api, handle)).id] as const)))
  const desk = await upload(api, HILL_CLIMB_PHOTOS.desk)
  const ch = (...networks: Array<keyof typeof HANDLES>) => networks.map((n) => channels[n]!)

  const make = async (n: number, body: string, networks: Array<keyof typeof HANDLES>, due: number, media: Array<{ assetId: string; alt: string }> = []) => {
    const response = await api.post("/v1/posts", { data: { id: id(n), body, media, channelIds: ch(...networks), schedule: { channelIds: ch(...networks), dueAt: due } } })
    expect(response.ok(), await response.text()).toBe(true)

    return json(response, Post)
  }

  const photo = [{ assetId: desk.id, alt: "A desk with a laptop, a notebook and a mug of coffee" }]
  await make(1, "Meet Harbor Blend, our new espresso: dark cocoa, orange peel and a slow, sweet finish. On the shelf Friday.", ["bluesky", "x", "mastodon"], at(1, "08:30"), photo)
  await make(2, "Harbor Blend took us 40 test roasts. Friday at 8am you can taste number 41.", ["x"], at(1, "14:00"))
  await make(3, "Small batches, roasted in our own shop. Harbor Blend is the first one we would drink every day.", ["mastodon"], at(2, "09:00"))
  await make(4, "The first shot of Harbor Blend. Sound on.", ["tiktok"], at(3, "10:30"))

  for (const network of ["bluesky", "x", "mastodon", "tiktok"] as const) drawAs(HANDLES[network], network)

  await setup.close()

  const context = await browser.newContext({
    baseURL: origin,
    storageState: session,
    viewport: FRAME,
    deviceScaleFactor: 1,
    colorScheme: "light",
    timezoneId: "UTC",
    locale: "en-US",
    extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.81" },
  })

  await context.addInitScript((zoom) => {
    document.documentElement.style.zoom = String(zoom)
    localStorage.setItem("j-post.drag-hint-seen", "1")
    localStorage.setItem("j-post.drafts-rail", "0")
  }, ZOOM)
  await context.addInitScript(decorate, [1, 2, 3, 4].map(id))
  await context.clock.setFixedTime(NOW)
  const page = await context.newPage()

  const frames: Array<{ file: string; at: number }> = []
  let first = 0
  let firstFrameAt = 0
  const marks: Record<string, number> = {}
  const mark = (name: string) => { marks[name] = (Date.now() - firstFrameAt) / 1000 }

  const screencast = await page.screencast.start({
    quality: 92,
    fps: 30,
    size: FRAME,
    onFrame: async ({ data, timestamp }) => {
      if (frames.length === 0) {
        first = timestamp
        firstFrameAt = Date.now()
      }

      const file = `${String(frames.length).padStart(5, "0")}.jpg`
      frames.push({ file, at: timestamp - first })
      await writeFile(`${OUT}clip/${file}`, data)
    },
  })

  const card = (n: number) => page.locator(`[data-testid=calendar-post][data-post="${id(n)}"]`)
  await page.goto("/calendar/week?at=2031-03-12")
  await expect.poll(() => frames.length).toBeGreaterThan(0)
  await expect(card(1)).toBeVisible()
  await expect(card(4)).toBeVisible()
  mark("calendar")
  // The cards arrive one after another; the take holds until the last has landed and been looked at.
  await pause(4200)
  await page.evaluate(() => delete document.documentElement.dataset.demoArrive)

  // Thursday 14:00 on X moves to Friday, the same hour: the pointer only travels sideways.
  mark("drag")
  // The drop time follows the pointer, so the card is held by its top edge to keep 14:00.
  const move = card(2)
  await move.hover({ position: { x: 60, y: 8 } })
  const box = (await move.boundingBox())!
  const from = { x: box.x, y: box.y, width: 120, height: 16 }
  const column = page.locator("[data-testid=calendar-column][data-date='2031-03-14']")
  const to = (await column.boundingBox())!
  const rescheduled = page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/posts/${id(2)}/schedule` && r.request().method() === "POST")
  await pause(500)
  await page.mouse.down()
  const targetX = to.x + to.width / 2
  const steps = 36

  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const eased = t * t * (3 - 2 * t)
    await page.mouse.move(from.x + from.width / 2 + (targetX - from.x - from.width / 2) * eased, from.y + from.height / 2 - 2 * Math.sin(Math.PI * t), { steps: 1 })
    await pause(22)
  }

  await pause(450)
  await page.mouse.up()
  expect((await rescheduled).status()).toBe(200)
  await expect(column.locator(`[data-post="${id(2)}"]`)).toBeVisible()
  mark("dragged")
  await pause(1800)

  // Back in the calendar's own words: open the first post and read its versions.
  await card(1).getByRole("link").first().hover()
  await pause(600)
  mark("click")
  await card(1).getByRole("link").first().click()
  const text = page.locator("[data-composer]").getByRole("textbox", { name: "Text", exact: true })
  await expect(text).toBeVisible()
  await expect(page.locator("[data-testid^=preview-]").first()).toBeVisible()
  // A lazy image inside a hidden box never loads, so only drawn images are waited for.
  await page.waitForFunction(() => [...document.images].every((img) => img.complete || !img.checkVisibility()), undefined, { timeout: 8000 })
  mark("composer")
  await pause(2000)
  await text.click()
  await page.keyboard.press("Control+End")
  await page.keyboard.type(" Bring a friend.", { delay: 70 })
  mark("typed")
  await pause(1200)

  // The other networks' versions: each row opens its own preview.
  for (const network of ["Bluesky", "Mastodon"]) {
    await page.getByRole("button", { name: new RegExp(`^${network} · `) }).click()
    mark(network.toLowerCase())
    await pause(1700)
  }

  await screencast.dispose()
  mark("end")
  await context.close()

  // The frame count and length guard against a take that stalled.
  expect(frames.length).toBeGreaterThan(150)
  expect(frames.at(-1)!.at).toBeGreaterThan(14)
  await writeFile(`${OUT}clip.json`, JSON.stringify({ frames, marks }, null, 1))

  // Scene 6: a Bluesky post in a workspace of its own, so the tick that publishes it touches nothing above.
  const second = await signUp(browser, origin, "corner2@example.com", "192.0.2.82")
  await persona(second.api, HANDLES.bluesky)
  const channel = await connectFake(second.api, HANDLES.bluesky)
  const body = "Harbor Blend is on the shelf. Come by before the first batch is gone."
  const scheduled = await second.api.post("/v1/posts", { data: { id: id(5), body, channelIds: [channel.id], schedule: { channelIds: [channel.id], dueAt: NOW } } })
  expect(scheduled.ok(), await scheduled.text()).toBe(true)

  // A published copy leaves the agenda for History: the row is read from the page that lists it.
  const rowShot = async (clock: number, file: string, path: string, testId: string) => {
    const shotContext = await browser.newContext({ baseURL: origin, storageState: second.session, viewport: { width: 1000, height: 600 }, deviceScaleFactor: 2, timezoneId: "UTC", locale: "en-US", reducedMotion: "reduce", extraHTTPHeaders: { "cf-connecting-ip": "192.0.2.82" } })
    await shotContext.addInitScript(() => localStorage.setItem("j-post.drag-hint-seen", "1"))
    await shotContext.clock.setFixedTime(clock)
    const shotPage = await shotContext.newPage()
    await shotPage.goto(path)
    const row = shotPage.getByTestId(testId).first()
    await expect(row).toBeVisible()
    await shotPage.evaluate(() => document.fonts.ready)
    await row.screenshot({ path: `${OUT}${file}`, animations: "disabled", caret: "hide" })
    await shotContext.close()
  }

  // The fake network publishes only for its own channels: the account is a Bluesky one for the shots and a fake one while the tick runs.
  drawAs(HANDLES.bluesky, "bluesky")
  await rowShot(NOW - 60_000, "row-scheduled.png", "/agenda", "agenda-row")
  drawAs(HANDLES.bluesky, "fake")

  const published = Schema.Array(Schema.Unknown)
  await expect.poll(async () => {
    await tick(second.api, NOW + 60_000)

    return Schema.decodeUnknownSync(published)(await (await second.api.get("/v1/publications?state=published")).json()).length
  }, { timeout: 60_000, intervals: [500] }).toBeGreaterThan(0)
  drawAs(HANDLES.bluesky, "bluesky")
  await rowShot(NOW + 60_000, "row-published.png", "/history", "publication")
  await second.context.close()
})
