/**
 * Which networks are live. A second instance runs with META_APPS_LIVE=false (the main stack has it on, so the Meta
 * specs connect against the fake network); there Threads, Instagram and Facebook show "Coming soon" and the API
 * refuses to start a connect for them. X and TikTok connect as normal.
 *
 * Failure modes guarded against:
 * - /v1/health says Meta is live when the switch is off, or offers Threads or Instagram as connectable
 * - Add account (Accounts page list, or its sheet) shows a Meta network as a button, or leaves one out, or shows Facebook nowhere
 * - "Coming soon" is drawn as a pill, or in the failure colour, or a row overlaps or overflows at 390px
 * - starting a connect for Threads or Instagram (also by CLI or agent, which use the same endpoint) is answered with a consent URL, or with a refusal that does not say why
 * - the refusal leaks into X or TikTok, which stay connectable
 * - the main stack stops offering Meta networks, which the Meta specs need
 */
import { mkdir } from "node:fs/promises"
import type { ChildProcess } from "node:child_process"
import { Schema } from "effect"
import { Health } from "../../packages/domain/src/api.ts"
import { type Instance, instance } from "../instance.ts"
import { connectFake, expect, FAKE, freshUser, json, parallelIndex, pause, test } from "../support.ts"

const Refusal = Schema.Struct({ message: Schema.String })

const SHOTS = "results/networks"

test.describe.serial("networks that are not live yet", () => {
  let inst: Instance
  let worker: ChildProcess | undefined

  test.beforeAll(async () => {
    inst = instance("networks", 4)
    worker = await inst.start({ stage: `e2e-networks-${parallelIndex()}`, env: { FAKE_PROVIDER_URL: FAKE(), META_APPS_LIVE: "false" } })
    await mkdir(SHOTS, { recursive: true })
  })

  test.afterAll(async () => {
    if (worker) await inst.stop(worker)
  })

  test("the main stack has Meta live and this one does not", async ({ request }) => {
    const main = await json(await request.get("/v1/health"), Health)
    expect(main.metaLive).toBe(true)
    expect(main.networks).toEqual({ threads: true, instagram: true, tiktok: true, x: true, linkedin: true, youtube: true, discord: true, telegram: true, pinterest: true, slack: true, reddit: true })

    const here = await json(await request.get(`${inst.base}/v1/health`), Health)
    expect(here.metaLive).toBe(false)
    expect(here.networks).toEqual({ threads: false, instagram: false, tiktok: true, x: true, linkedin: true, youtube: true, discord: true, telegram: true, pinterest: true, slack: true, reddit: true })
  })

  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`Add an account shows Coming soon for the Meta networks at ${viewport.width}px`, async ({ browser }) => {
      const { context, request, page } = await freshUser(browser, inst.base, viewport)
      await connectFake(request, "networks-fixture")
      await page.goto("/accounts")

      const list = page.getByRole("region", { name: "Add an account" })
      const soon = list.getByTestId("coming-soon")
      await expect(soon).toHaveText([/Threads\s*Coming soon/, /Instagram\s*Coming soon/, /Facebook\s*Coming soon/])
      // Live networks keep their buttons; the Meta ones have none.
      await expect(list.getByRole("button", { name: "Connect X" })).toBeVisible()
      await expect(list.getByRole("button", { name: "Connect TikTok" })).toBeVisible()
      await expect(list.getByRole("button", { name: /Connect (Threads|Instagram|Facebook)/ })).toHaveCount(0)
      // Quiet text, not a pill: no background, border or failure colour.
      const label = soon.first().getByText("Coming soon")

      const look = await label.evaluate((el) => {
        const s = getComputedStyle(el)

        return [s.backgroundColor, s.borderTopWidth]
      })

      expect(look).toEqual(["rgba(0, 0, 0, 0)", "0px"])
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await list.scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${SHOTS}/accounts-${viewport.width}.png`, fullPage: true })

      await page.getByRole("button", { name: "Add account" }).first().click()
      const sheet = page.getByRole("dialog", { name: "Add account" })
      await expect(sheet.getByTestId("coming-soon")).toHaveCount(3)
      await expect(sheet.getByRole("button", { name: "X" })).toBeVisible()
      await expect(sheet.getByRole("button", { name: /Threads|Instagram|Facebook/ })).toHaveCount(0)
      // The sheet slides in; a fixed wait lets it settle before the picture.
      await pause(500)
      await page.screenshot({ path: `${SHOTS}/sheet-${viewport.width}.png` })
      await context.close()
    })
  }

  test("the API refuses to start a connect for a Meta network, and still starts X, TikTok, LinkedIn, YouTube, Discord, Pinterest, Slack and Reddit", async ({ browser }) => {
    const { context, request } = await freshUser(browser, inst.base)

    for (const network of ["threads", "instagram"]) {
      const response = await request.post(`/v1/channels/oauth/${network}/connect`)
      expect(response.status()).toBe(400)
      expect((await json(response, Refusal)).message).toMatch(/coming soon.*Meta's app review/)
    }

    for (const network of ["x", "tiktok", "linkedin", "youtube", "discord", "pinterest", "slack", "reddit"]) {
      const response = await request.post(`/v1/channels/oauth/${network}/connect`)
      expect(response.ok(), await response.text()).toBe(true)
    }

    // Telegram has no sign-in page: its connect answers a code and the bot to add it to.
    const telegram = await request.post("/v1/channels/telegram/connect", { data: {} })
    expect(telegram.ok(), await telegram.text()).toBe(true)
    await context.close()
  })
})
