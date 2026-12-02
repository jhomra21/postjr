/**
 * Measures load-time and interaction-time layout shifts across PostJr's app and public site.
 * Run with `SHIFT_LABEL=before bun run --cwd e2e audit specs/layout-shift.spec.ts`; writes
 * `e2e/results/layout-shift/<label>/report.json`, `report.md`, and one WebM per target/width.
 * Failure modes, listed before the spec was written:
 * - Cache or network throttling is missing, or mobile CPU throttling is not applied.
 * - A route fails to load or authentication/data is missing, making the report look deceptively clean.
 * - The observer starts after initial paint, misses buffered shifts, or counts user-requested flow movement as load CLS.
 * - Video finalization fails on context close, or a navigation cancels work before its settle window ends.
 * - An unavailable control prevents a flow step and silently leaves part of the interaction unaudited.
 * Measurement approach credited to Emil Kowalski's fix-layout-shift skill (MIT).
 */
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"
import { pages } from "../../apps/site/src/pages.ts"
import { serveDist } from "../../apps/site/src/serve.ts"
import { connectFake, createPost, fake, schedule, test, tick, unique, workspaceState } from "../support.ts"
import type { Browser, Locator, Page } from "../support.ts"

const LABEL = process.env.SHIFT_LABEL

test.skip(!LABEL, "Set SHIFT_LABEL to run the layout-shift audit")

const OUT = fileURLToPath(new URL("../results/layout-shift/", import.meta.url))
const DIST = fileURLToPath(new URL("../../apps/site/dist/", import.meta.url))

const WIDTHS = [
  { name: "desktop", width: 1440, height: 900, mobile: false },
  { name: "mobile", width: 390, height: 844, mobile: true },
] as const

const SLOW_4G = { latency: 562.5, downloadThroughput: 1.6 * 1024 * 1024 * 0.9 / 8, uploadThroughput: 750 * 1024 * 0.9 / 8 }

type Shift = { t: number; value: number; afterInput: boolean; phase: "load" | "flow"; sources: Array<{ node: string; interactive: boolean; from: object | null; to: object | null }> }

type Result = { name: string; route: string; width: string; video: string; error: string | null; cls: number; shifts: Array<Shift> }

const observe = (outline: boolean) => {
  window.__layoutShifts = []
  window.__layoutShiftPhase = "load"

  const describe = (node: Node | null) => {
    if (!node) return "(removed)"
    const el = node instanceof Element ? node : node.parentElement

    if (!el) return node.nodeName
    const classes = [...el.classList].slice(0, 3)
    const text = ((el instanceof HTMLElement ? el.innerText : el.textContent) || "").trim().replace(/\s+/g, " ").slice(0, 40)

    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${classes.length ? `.${classes.join(".")}` : ""}${text ? ` "${text}"` : ""}`
  }

  const rect = (r: DOMRectReadOnly | null) => r && ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) })

  const flash = (r: DOMRectReadOnly) => {
    if (!outline || !document.documentElement) return
    const box = document.createElement("div")
    box.style.cssText = `position:fixed;left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;outline:3px solid #ff2d2d;background:rgba(255,45,45,.15);pointer-events:none;z-index:2147483647`
    document.documentElement.appendChild(box)
    requestAnimationFrame(() => requestAnimationFrame(() => { box.style.opacity = "0" }))
    setTimeout(() => box.remove(), 1200)
  }

  new PerformanceObserver((list) => {
    // SAFETY: this observer is registered only for the layout-shift entry type.
    for (const entry of list.getEntries() as Array<LayoutShift>) {
      window.__layoutShifts.push({
        t: Math.round(entry.startTime), value: Number(entry.value.toFixed(4)), afterInput: entry.hadRecentInput,
        phase: window.__layoutShiftPhase,
        sources: (entry.sources ?? []).map((source) => {
          const el = source.node && (source.node instanceof Element ? source.node : source.node.parentElement)

          flash(source.currentRect)

          return {
            node: describe(source.node),
            interactive: !!el?.closest("a,button,input,select,textarea,[role=button],[role=tab],[role=link]"),
            from: rect(source.previousRect), to: rect(source.currentRect),
          }
        }),
      })
    }
  }).observe({ type: "layout-shift", buffered: true })
}

declare global {
  interface Window { __layoutShifts: Array<Shift>; __layoutShiftPhase: "load" | "flow" }

  interface LayoutShift extends PerformanceEntry { value: number; hadRecentInput: boolean; sources?: Array<{ node: Node; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }> }
}

const cls = (shifts: Array<Shift>) => {
  let best = 0
  let sum = 0
  let start = -Infinity
  let last = -Infinity

  // Only load-phase shifts reach here, and nothing is pressed while a page loads; touch emulation still flags some of them hadRecentInput.
  for (const shift of shifts) {
    if (shift.t - last > 1000 || shift.t - start > 5000) { sum = 0; start = shift.t }

    sum += shift.value
    last = shift.t
    best = Math.max(best, sum)
  }

  return Number(best.toFixed(4))
}

const settle = async (page: Page) => {
  await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {})
  await page.waitForTimeout(3_000)
}

const clickIfPresent = async (locator: Locator) => {
  if (await locator.count()) await locator.click({ timeout: 2_000 }).catch(() => {})
}

const fillIfPresent = async (locator: Locator, value: string) => {
  if (await locator.count()) await locator.fill(value, { timeout: 2_000 }).catch(() => {})
}

const flow = async (page: Page, route: string) => {
  await page.evaluate(() => { window.__layoutShiftPhase = "flow" })

  if (route === "/compose") {
    await fillIfPresent(page.locator("[contenteditable=true]").first(), "Layout shift audit draft")
    await clickIfPresent(page.getByRole("button", { name: "Add recipient" }))
    await clickIfPresent(page.getByRole("checkbox", { name: /layout-x/ }).first())
    await clickIfPresent(page.getByRole("button", { name: "Pick a time" }))
  } else if (route.startsWith("/calendar")) {
    await clickIfPresent(page.getByRole("tab", { name: "Month" }))
    await clickIfPresent(page.getByRole("tab", { name: "Week" }))
    await clickIfPresent(page.getByRole("button", { name: /next week|next/i }).first())
  } else if (route === "/history") {
    const tabs = page.getByRole("tab")

    if (await tabs.count() > 1) await clickIfPresent(tabs.nth(1))
    await fillIfPresent(page.getByRole("searchbox").first(), "Launch")
  } else if (route.startsWith("/settings")) {
    const tabs = page.getByRole("tab")

    for (let i = 1; i < await tabs.count(); i++) await clickIfPresent(tabs.nth(i))
  } else if (route === "/accounts") {
    await clickIfPresent(page.getByRole("button", { name: /new group/i }))
  } else if (route === "/agenda") {
    await clickIfPresent(page.getByRole("button", { name: /^Actions for/ }).first())
    await page.keyboard.press("Control+k").catch(() => {})
    await fillIfPresent(page.getByRole("searchbox").first(), "Launch")
  } else if (route === "/tools/mastodon-server-limits") {
    await fillIfPresent(page.locator("input").first(), "mastodon.social")
  } else if (route === "/pricing") {
    await clickIfPresent(page.locator("button,input,[role=tab]").first())
  }

  await settle(page)
}

const measure = async (browser: Browser, origin: string, storageState: Awaited<ReturnType<typeof workspaceState>>, target: { name: string; route: string; flow?: boolean }, width: typeof WIDTHS[number], dir: string): Promise<Result> => {
  const context = await browser.newContext({
    viewport: { width: width.width, height: width.height }, isMobile: width.mobile, hasTouch: width.mobile,
    deviceScaleFactor: 1, storageState, recordVideo: { dir: join(dir, ".video"), size: { width: width.width, height: width.height } },
  })

  const page = await context.newPage()
  page.setDefaultTimeout(2_500)

  await page.addInitScript(observe, process.env.NO_OUTLINES !== "1")
  const cdp = await context.newCDPSession(page)
  await cdp.send("Network.enable")
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true })
  await cdp.send("Network.emulateNetworkConditions", { offline: false, ...SLOW_4G })

  if (width.mobile) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
  let error: string | null = null

  try {
    await page.goto(new URL(target.route, origin).href, { waitUntil: "load", timeout: 60_000 })
    await settle(page)

    if (target.flow) await flow(page, target.route)
  } catch (cause) {
    error = cause instanceof Error ? cause.message.split("\n")[0]! : String(cause)
  }

  const shifts = await page.evaluate(() => window.__layoutShifts ?? []).catch(() => [])
  const video = page.video()
  await context.close()
  const file = `${target.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase()}-${width.name}.webm`

  if (video) await video.saveAs(join(dir, file))

  return { name: target.name, route: target.route, width: width.name, video: file, error, cls: cls(shifts.filter((item) => item.phase === "load")), shifts }
}

const appTargets = ["/agenda", "/calendar", "/calendar/month", "/calendar/week", "/compose", "/history", "/analytics", "/accounts",
    "/settings", ...["security", "publishing", "billing", "developer", "help"].map((s) => `/settings?section=${s}`), "/posts/01HC0000000000000000000001"].map((route) => ({ name: `app-${route.replace(/[/?=]/g, "-")}`, route, flow: ["/agenda", "/calendar/month", "/history", "/settings", "/accounts", "/compose"].includes(route) }))

const sitePaths = new Set(pages().map((page) => page.path))

const siteRoutes = [
  "/", "/pricing", "/agents", "/privacy", "/schedule-x-posts", "/vs/buffer", "/compare/mcp-schedulers",
  "/guides/announce-github-releases", "/playbooks/daily-linkedin-habit", "/tools/mastodon-server-limits",
  "/mcp/mastodon", "/api", "/cli",
].filter((path) => sitePaths.has(path))

const targets = appTargets.concat(siteRoutes.map((route) => ({
  name: `site-${route.replace(/\//g, "-") || "home"}`,
  route,
  flow: route === "/pricing" || route === "/tools/mastodon-server-limits",
})))

const seedWorkspace = async (request: Parameters<typeof connectFake>[0]) => {
  const channels = await Promise.all(["layout-x", "layout-blue", "layout-masto"].map((handle) => connectFake(request, `${handle}-${unique("audit")}`)))
  const scheduled = await createPost(request, "Scheduled layout audit post")
  await schedule(request, scheduled.id, [channels[0]!.id], Date.now() + 86_400_000)
  const published = await createPost(request, "Published layout audit post")
  const publishedAt = Date.now() + 60_000
  await schedule(request, published.id, [channels[1]!.id], publishedAt)
  await tick(request, publishedAt)
  await fake(request, "reject")
  const failed = await createPost(request, "Failed layout audit post")
  const failedAt = publishedAt + 60_000
  await schedule(request, failed.id, [channels[2]!.id], failedAt)
  await tick(request, failedAt)
  await fake(request, "ok")
  await createPost(request, "Draft for layout audit")

  return published.id
}

for (const target of targets) {
  for (const width of WIDTHS) {
    test(`layout shift ${target.name} ${width.name}`, async ({ browser, baseURL, request }) => {
      const dir = join(OUT, LABEL!)
      await mkdir(dir, { recursive: true })
      let route = target.route
      let origin = baseURL!
      let server: Awaited<ReturnType<typeof serveDist>> | undefined

      if (target.name.startsWith("site-")) {
        server = await serveDist(DIST)
        // SAFETY: serveDist listens on an ephemeral TCP port and returns its AddressInfo.
        origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      } else {
        const postId = await seedWorkspace(request)

        if (route.startsWith("/posts/")) route = `/posts/${postId}`
      }

      try {
        const result = await measure(browser, origin, workspaceState(), { ...target, route }, width, dir)
        const resultFile = `${result.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase()}-${width.name}.json`
        await writeFile(join(dir, resultFile), JSON.stringify(result, null, 2))
        console.log(`${result.name} ${width.name}: ${result.shifts.length} shifts, CLS ${result.cls}${result.error ? ` (${result.error})` : ""}`)
      } finally {
        if (server) await new Promise<void>((resolve) => server!.close(() => resolve()))
      }
    })
  }
}
