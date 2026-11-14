/**
 * What the two demo-video recordings (specs/demo-video.spec.ts) share: the seeded 2031 clock, the Corner Roast personas, the pointer and drag-ghost
 * decoration, the screencast capture of one continuous take, and the "published on time" row screenshots.
 */
import { Schema } from "effect"
import { execFileSync } from "node:child_process"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Media, Post } from "../packages/domain/src/api.ts"
import { connectFake, expect, FAKE, json, OWNER, passwordAccount, pause, SIGNED_OUT, stateDir, tick } from "./support.ts"
import type { APIRequestContext, Browser, Locator, Page } from "./support.ts"

export const NOW = Date.UTC(2031, 2, 12, 10, 0, 0)

/** The output folder of one video's footage (gitignored). */
export const outDir = (name: string) => fileURLToPath(new URL(`./results/${name}/`, import.meta.url))

/**
 * The footage is 1488x840, drawn 1:1 inside the video's window. The screencast captures CSS pixels whatever the device scale factor,
 * so the page is zoomed instead: the app lays out as 1240x700 and draws 1.2 times larger, which keeps its type sharp.
 */
export const FRAME = { width: 1488, height: 840 }
export const ZOOM = 1.2

/** A UTC time `days` from NOW's day at "HH:MM". */
export const at = (days: number, time: string) => Date.UTC(2031, 2, 12 + days, Number(time.slice(0, 2)), Number(time.slice(3)))

export const id = (n: number) => `01DM${String(n).padStart(22, "0")}`

export const HANDLES = { bluesky: "cornerroast.bsky.social", x: "cornerroast", mastodon: "cornerroast@mastodon.social", tiktok: "cornerroast.coffee" } as const

export const NETWORKS = ["bluesky", "x", "mastodon", "tiktok"] as const

export type Network = (typeof NETWORKS)[number]

export const upload = async (api: APIRequestContext, bytes: Buffer) => json(await api.post("/v1/media", { data: bytes, headers: { "content-type": "image/jpeg" } }), Media)

export const drawAs = (handle: string, network: string) =>
  execFileSync("bun", ["--no-env-file", "local-state.ts", "channel-network", handle, network], {
    cwd: import.meta.dirname,
    encoding: "utf8",
    env: { ...process.env, E2E_STATE_DIR: stateDir() },
  })

export const signUp = async (browser: Browser, baseURL: string, email: string, ip: string) => {
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { "cf-connecting-ip": ip } })
  const account = { email, password: OWNER.password, name: "Corner Roast" }
  const response = await context.request.post("/api/auth/sign-up/email", { data: await passwordAccount(account, baseURL), headers: { origin: baseURL } })
  expect(response.ok(), await response.text()).toBe(true)

  return { context, api: context.request, session: await context.storageState() }
}

export const persona = async (api: APIRequestContext, handle: string) => {
  const response = await api.post(`${FAKE()}/__persona`, { data: { handle, displayName: "Corner Roast", avatar: true } })
  expect(response.ok(), await response.text()).toBe(true)
}

/** Connects the four Corner Roast accounts to a fresh workspace and returns their channel ids by network. */
export const connectPersonas = async (api: APIRequestContext) => {
  for (const network of NETWORKS) await persona(api, HANDLES[network])

  const [bluesky, x, mastodon, tiktok] = await Promise.all(NETWORKS.map(async (network) => (await connectFake(api, HANDLES[network])).id))

  return { bluesky: bluesky!, x: x!, mastodon: mastodon!, tiktok: tiktok! }
}

/** Seeds one scheduled post with a client-chosen id, so the footage can find its card. */
export const makePost = async (api: APIRequestContext, channelIds: Array<string>, n: number, body: string, due: number, media: Array<{ assetId: string; alt: string }> = []) => {
  const response = await api.post("/v1/posts", { data: { id: id(n), body, media, channelIds, schedule: { channelIds, dueAt: due } } })
  expect(response.ok(), await response.text()).toBe(true)

  return json(response, Post)
}

/** Decoration for the take only: a pointer, a ghost of the dragged card (headless Chromium draws no drag image), and staggered arrival of the seeded cards. */
export const decorate = (ids: Array<string>) => {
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

/** The signed-in browser context both takes are recorded in: zoomed, at a fixed 2031 clock, with the decoration installed. */
export const takeContext = async (browser: Browser, origin: string, session: Awaited<ReturnType<typeof signUp>>["session"], ip: string, arrivals: Array<string>) => {
  const context = await browser.newContext({
    baseURL: origin,
    storageState: session,
    viewport: FRAME,
    deviceScaleFactor: 1,
    colorScheme: "light",
    timezoneId: "UTC",
    locale: "en-US",
    extraHTTPHeaders: { "cf-connecting-ip": ip },
  })

  await context.addInitScript((zoom) => {
    document.documentElement.style.zoom = String(zoom)
    localStorage.setItem("j-post.drag-hint-seen", "1")
    localStorage.setItem("j-post.drafts-rail", "0")
  }, ZOOM)
  await context.addInitScript(decorate, arrivals)
  await context.clock.setFixedTime(NOW)

  return context
}

/** Starts the screencast of one continuous take. `mark(name)` stamps the second of the take a scene starts at; `finish` writes clip.json. */
export const startTake = async (page: Page, out: string) => {
  await rm(out, { recursive: true, force: true })
  await mkdir(`${out}clip`, { recursive: true })
  const frames: Array<{ file: string; at: number }> = []
  let first = 0
  let firstFrameAt = 0
  const marks: Record<string, number> = {}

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
      await writeFile(`${out}clip/${file}`, data)
    },
  })

  return {
    frames: () => frames.length,
    mark: (name: string) => { marks[name] = (Date.now() - firstFrameAt) / 1000 },
    /** Stops the screencast, then checks the take did not stall (a frame count and a length) and writes clip.json. */
    finish: async (context: { close: () => Promise<void> }, minFrames: number, minSeconds: number) => {
      await screencast.dispose()
      marks.end = (Date.now() - firstFrameAt) / 1000
      await context.close()
      expect(frames.length).toBeGreaterThan(minFrames)
      expect(frames.at(-1)!.at).toBeGreaterThan(minSeconds)
      await writeFile(`${out}clip.json`, JSON.stringify({ frames, marks }, null, 1))
    },
  }
}

/** Moves the visible pointer to a control in a glide, as a hand would, before the click or hover that follows. */
export const glide = async (page: Page, target: Locator, offset = { x: 0.5, y: 0.5 }) => {
  const box = (await target.boundingBox())!
  await page.mouse.move(box.x + box.width * offset.x, box.y + box.height * offset.y, { steps: 18 })
}

/**
 * A real drag of a calendar card to another day's column, the pointer travelling sideways only so the card keeps its hour. The drop time follows
 * the pointer, so the card is held by its top edge. Stamps "drag" when the hover starts and "dragged" once the card shows in its new column.
 */
export const dragToColumn = async (page: Page, mark: (name: string) => void, card: Locator, postId: string, date: string) => {
  mark("drag")
  await card.hover({ position: { x: 60, y: 8 } })
  const box = (await card.boundingBox())!
  const from = { x: box.x, y: box.y, width: 120, height: 16 }
  const column = page.locator(`[data-testid=calendar-column][data-date='${date}']`)
  const to = (await column.boundingBox())!
  const rescheduled = page.waitForResponse((r) => new URL(r.url()).pathname === `/v1/posts/${postId}/schedule` && r.request().method() === "POST")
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
  await expect(column.locator(`[data-post="${postId}"]`)).toBeVisible()
  mark("dragged")
}

/** The last scene: a Bluesky post in a workspace of its own, so the tick that publishes it touches nothing else. Writes row-scheduled.png and row-published.png. */
export const recordPublished = async (browser: Browser, origin: string, out: string, body: string) => {
  const second = await signUp(browser, origin, "corner2@example.com", "192.0.2.82")
  await persona(second.api, HANDLES.bluesky)
  const channel = await connectFake(second.api, HANDLES.bluesky)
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
    await row.screenshot({ path: `${out}${file}`, animations: "disabled", caret: "hide" })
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
}
