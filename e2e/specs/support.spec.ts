/**
 * "Help and feedback": a request from the account menu (web), stored, then mailed to the support inbox through the fake SMTP server.
 *
 * Failure modes guarded against:
 * - the dialog is not reachable from the account menu at 1440 (the sidebar) or 390 (the phone's menu sheet)
 * - Settings has no Help section, a kind's button opens the dialog on another kind, or the email and guides are not links
 * - Send works with an empty or blank message, in the UI or in the API (which must refuse with 400 or 422)
 * - the success toast does not show, or the dialog stays open after a send
 * - no mail reaches the support inbox, or it goes to someone else, or it lacks the message, the person's address (also as Reply-To),
 *   the page path, the build and the browser
 * - the mail or the stored row carries a cookie, a token or another credential
 * - a message with line breaks injects a header into the subject
 * - the request is not stored, or `emailed_at` is set although the mail was refused
 * - mail failing (the SMTP server refuses the sign-in) turns the answer into an error, or loses the request
 * - the 11th request in an hour goes through, the limit counts another person's requests, or the refusal is not readable in the dialog
 * - the refused request still sends a mail
 */
import { mkdirSync } from "node:fs"
import { Schema } from "effect"
import { Me, SUPPORT } from "../../packages/domain/src/api.ts"
import { localDb, expect, FAKE, freshUser, json, settled, test, unique, type APIRequestContext, type Page } from "../support.ts"

const SUPPORT_INBOX = "support@postjr.com"

/** The subject keeps the first 60 characters of the message, on one line. */
const SUPPORT_SUBJECT_CHARS = 60

const SHOTS = `${import.meta.dirname}/../results/support`

const Mail = Schema.Struct({ to: Schema.Array(Schema.String), subject: Schema.String, text: Schema.String, raw: Schema.String })
const Receipt = Schema.Struct({ id: Schema.String, receivedAt: Schema.Finite })

const Row = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  kind: Schema.String,
  message: Schema.String,
  page: Schema.NullOr(Schema.String),
  context: Schema.String,
  emailedAt: Schema.NullOr(Schema.Finite),
})

const inbox = async (request: APIRequestContext, needle: string) =>
  (await json(await request.get(`${FAKE()}/__emails?to=${encodeURIComponent(SUPPORT_INBOX)}`), Schema.Struct({ emails: Schema.Array(Mail) }))).emails.filter((m) => m.text.includes(needle))

const rows = (workspaceId: string) =>
  Schema.decodeUnknownSync(Schema.Array(Row))(
    localDb().supportRows(workspaceId),
  )

const dialogOf = (page: Page) => page.getByRole("dialog", { name: "Help and feedback" })

/** The account menu holds the item on both layouts; the phone reaches the menu through its sheet. */
const openDialog = async (page: Page, phone: boolean) => {
  if (phone) await page.getByRole("button", { name: "Menu" }).click()
  await page.getByRole("button", { name: "Account menu" }).click()
  await page.getByRole("button", { name: "Help and feedback" }).click()
  await expect(dialogOf(page)).toBeVisible()
}

for (const [label, viewport] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]] as const) {
  test(`a bug report from the account menu at ${label} is stored and mailed to support with the person's address as Reply-To`, async ({ page, request }) => {
    mkdirSync(SHOTS, { recursive: true })
    await page.setViewportSize(viewport)
    const me = await json(await request.get("/v1/me"), Me)
    const marker = unique("support-marker")
    const message = `The calendar froze ${marker}\nSecond line of the report`

    await page.goto("/")
    await expect(page).toHaveURL(/\/agenda$/)
    await openDialog(page, label === "390")

    const dialog = dialogOf(page)
    const send = dialog.getByRole("button", { name: "Send" })
    await expect(dialog.getByLabel("What is it about?")).toHaveValue("bug")
    await expect(dialog.getByText(`We reply to ${me.email}.`)).toBeVisible()
    await expect(dialog.getByText("Includes the page you're on and your browser version.")).toBeVisible()
    await expect(dialog.getByRole("link", { name: SUPPORT_INBOX })).toHaveAttribute("href", `mailto:${SUPPORT_INBOX}`)
    // Nothing to send yet, and a blank message is nothing.
    await expect(send).toBeDisabled()
    await dialog.getByLabel("Message").fill("   ")
    await expect(send).toBeDisabled()
    await dialog.getByLabel("Message").fill(message)
    await expect(send).toBeEnabled()
    await settled(dialog)
    await page.screenshot({ path: `${SHOTS}/dialog-${label}.png` })

    await send.click()
    await expect(page.getByText("Thanks, we got it. We'll reply by email.")).toBeVisible()
    await expect(dialog).toBeHidden()

    await expect.poll(async () => (await inbox(request, marker)).length).toBe(1)
    const mail = (await inbox(request, marker))[0]!
    expect(mail.to).toEqual([SUPPORT_INBOX])
    expect(mail.subject).toBe(`[PostJr bug] The calendar froze ${marker} Second line of the report`.slice(0, "[PostJr bug] ".length + SUPPORT_SUBJECT_CHARS))
    expect(mail.text).toContain(message)
    expect(mail.text).toContain(`From: ${me.email}`)
    expect(mail.text).toContain(`Workspace: ${me.workspaceId}`)
    expect(mail.text).toContain("Page: /agenda")
    expect(mail.text).toMatch(/Browser: .*(Chrome|Chromium)/)
    expect(mail.text).toContain(`Viewport: ${viewport.width}x`)
    expect(mail.raw).toContain(`Reply-To: ${me.email}`)
    expect(mail.raw).not.toMatch(/cookie|bearer|authorization|better-auth|session|jp_/i)
    expect(mail.text).not.toMatch(/cookie|bearer|authorization|better-auth|session|jp_/i)

    const [row] = rows(me.workspaceId)
    expect(row).toMatchObject({ email: me.email, kind: "bug", message, page: "/agenda" })
    expect(row!.emailedAt).not.toBeNull()
    expect(mail.text).toContain(`Request: ${row!.id}`)
    expect(row!.context).not.toMatch(/cookie|bearer|authorization|better-auth|session|jp_/i)

    // Closing keeps nothing: the next opening is empty.
    await openDialog(page, label === "390")
    await expect(dialogOf(page).getByLabel("Message")).toHaveValue("")
    await page.keyboard.press("Escape")
    await expect(dialogOf(page)).toBeHidden()
  })
}

test("the command palette opens the same dialog on the kind it names", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/")
  await page.getByRole("button", { name: "Search" }).click()
  await page.getByRole("combobox").fill("feedback")
  await page.keyboard.press("Enter")
  await expect(dialogOf(page)).toBeVisible()
  await expect(dialogOf(page).getByLabel("What is it about?")).toHaveValue("idea")
  await page.keyboard.press("Escape")
  await expect(dialogOf(page)).toBeHidden()
})

test("an empty or blank message is refused by the API", async ({ request }) => {
  expect([400, 422]).toContain((await request.post("/v1/support", { data: { kind: "bug", message: "" } })).status())
  const blank = await request.post("/v1/support", { data: { kind: "bug", message: "   \n " } })
  expect(blank.status()).toBe(422)
  expect([400, 422]).toContain((await request.post("/v1/support", { data: { kind: "rant", message: "x" } })).status())
  expect([400, 422]).toContain((await request.post("/v1/support", { data: { kind: "bug", message: "x".repeat(SUPPORT.messageChars + 1) } })).status())
})

test("the 11th request in an hour is refused with a readable message, sends no mail, and another person is not affected", async ({ browser, baseURL, request, page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const other = await freshUser(browser, baseURL!)
  const marker = unique("limit-marker")

  for (let i = 1; i <= SUPPORT.perHour; i++) {
    const response = await request.post("/v1/support", { data: { kind: "question", message: `${marker} number ${i}` } })
    expect(response.status(), await response.text()).toBe(200)
    expect((await json(response, Receipt)).id).toMatch(/^[0-9A-Z]{26}$/)
  }

  const refused = await request.post("/v1/support", { data: { kind: "question", message: `${marker} number 11` } })
  expect(refused.status()).toBe(429)
  expect((await refused.json()).message).toMatch(/10 requests in the last hour\. Try again in \d+ minutes?\./)
  expect(Number(refused.headers()["retry-after"]), "a 429 names its wait in Retry-After").toBeGreaterThan(0)

  await page.goto("/")
  await openDialog(page, false)
  await dialogOf(page).getByLabel("Message").fill(`${marker} typed in the dialog`)
  await dialogOf(page).getByRole("button", { name: "Send" }).click()
  await expect(dialogOf(page).getByRole("alert")).toContainText("Try again in")
  await expect(dialogOf(page)).toBeVisible()
  await settled(dialogOf(page))
  await page.screenshot({ path: `${SHOTS}/dialog-limit.png` })

  await expect.poll(async () => (await inbox(request, marker)).length).toBe(SUPPORT.perHour)
  expect(await inbox(request, "typed in the dialog")).toHaveLength(0)
  expect((await other.request.post("/v1/support", { data: { kind: "idea", message: `${marker} someone else` } })).status()).toBe(200)

  await other.context.close()
})

test("with mail failing the request is still stored and answered 200, and emailed_at stays empty", async ({ request }) => {
  const me = await json(await request.get("/v1/me"), Me)
  const marker = unique("mail-down")

  await request.post(`${FAKE()}/__smtp`, { data: { refuseAuth: true } })

  try {
    const response = await request.post("/v1/support", { data: { kind: "idea", message: `${marker} please add dark mode`, page: "/settings", context: { build: "test-build", viewport: "1x1" } } })
    expect(response.status()).toBe(200)
    const receipt = await json(response, Receipt)
    const [row] = rows(me.workspaceId)
    expect(row).toMatchObject({ id: receipt.id, kind: "idea", page: "/settings", emailedAt: null })
    expect(JSON.parse(row!.context)).toEqual({ build: "test-build", viewport: "1x1" })
    expect(await inbox(request, marker)).toHaveLength(0)
  } finally {
    await request.post(`${FAKE()}/__smtp`, { data: { refuseAuth: false } })
  }

})

test("Settings has a Help section: each kind opens the dialog on it, and the email and guides are links", async ({ page, request }) => {
  mkdirSync(SHOTS, { recursive: true })
  await page.setViewportSize({ width: 1440, height: 900 })
  const me = await json(await request.get("/v1/me"), Me)
  await page.goto("/settings")
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Help" }).click()
  await expect(page).toHaveURL(/\/settings\?section=help$/)
  const card = page.getByRole("region", { name: "Get help" })
  await expect(card).toContainText(`We reply by email to ${me.email}.`)
  await expect(card.getByRole("link", { name: SUPPORT_INBOX })).toHaveAttribute("href", `mailto:${SUPPORT_INBOX}`)
  await expect(card.getByRole("link", { name: /guides/ })).toHaveAttribute("href", "https://postjr.com/guides")
  await page.screenshot({ path: `${SHOTS}/settings-help-1440.png` })

  for (const [kind, label] of [["bug", "Report a problem"], ["question", "Ask a question"], ["idea", "Suggest an idea"]] as const) {
    await card.getByText(label, { exact: true }).locator("xpath=ancestor::div[contains(@class,'grid')][1]").getByRole("button", { name: "Write to us" }).click()
    await expect(dialogOf(page).getByLabel("What is it about?")).toHaveValue(kind)
    await dialogOf(page).getByRole("button", { name: "Cancel" }).click()
    await expect(dialogOf(page)).toBeHidden()
  }
})
