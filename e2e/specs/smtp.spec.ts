/**
 * The Worker's SMTP sender against the fake network's SMTP server (e2e/fake/smtp.ts), over a real socket.
 *
 * Failure modes guarded against:
 * - the server refuses the account (Gmail answers 535 to a wrong app password): the caller must still get its answer,
 *   the Worker must keep serving, the log must name the stage and code (never a password), and a later mail must work
 * - a subject or body with accents, CJK or emoji arrives as mojibake, or a long subject is cut inside a character
 * - a body line that starts with "." ends the message early, so the rest is lost (the sender must dot-stuff)
 * - a "=" or trailing spaces in the body are changed by the transfer encoding, or a line passes 76 characters
 * - the From header is not MAIL_FROM, or the envelope sender is not the account (Gmail only keeps From for a send-as alias)
 * - a recipient carrying CR/LF injects SMTP commands, so mail goes to an address nobody asked for
 * - the Message-ID is missing or not on the sender's domain
 * - a mail goes out without authenticating first
 */
import { readFileSync } from "node:fs"
import { Schema } from "effect"
import { expect, FAKE, jsonLine, Receipt, receiptsFile, stateDir, test, unique, type APIRequestContext, SIGNED_OUT, OWNER, passwordAccount } from "../support.ts"

const Mail = Schema.Struct({
  from: Schema.String,
  envelopeFrom: Schema.String,
  to: Schema.Array(Schema.String),
  subject: Schema.String,
  text: Schema.String,
  raw: Schema.String,
  stuffedLines: Schema.Finite,
  longestLine: Schema.Finite,
})

const inbox = async (request: APIRequestContext, to: string) =>
  Schema.decodeUnknownSync(Schema.Struct({ emails: Schema.Array(Mail) }))(await (await request.get(`${FAKE()}/__emails?to=${encodeURIComponent(to)}`)).json()).emails

const send = (request: APIRequestContext, mail: { to: string; subject: string; text: string }) => request.post("/v1/__test/mail", { data: mail })

test("non-ASCII words, a line starting with a dot and the sender's headers survive the trip", async ({ request }) => {
  const to = `${unique("words")}@example.com`
  const subject = "Réinitialisez votre mot de passe 🔐 パスワードをリセット, et encore une très longue suite de mots pour passer plusieurs mots encodés"

  const text = [
    "Bonjour José, voici ton lien: café ☕ 你好 🌍",
    ".this line starts with a dot",
    "..and this one with two",
    ".",
    "a = b, and a trailing space: ",
    `a very long line ${"x".repeat(200)} ends here`,
    "last line",
  ].join("\n")

  expect((await send(request, { to, subject, text })).ok()).toBe(true)
  await expect.poll(async () => (await inbox(request, to)).length).toBe(1)
  const mail = (await inbox(request, to))[0]!

  expect(mail.subject).toBe(subject)
  expect(mail.text).toBe(text)
  expect(mail.stuffedLines).toBe(3)
  expect(mail.longestLine).toBeLessThanOrEqual(76)
  expect(mail.from).toBe("PostJr <auth@postjr.test>")
  expect(mail.envelopeFrom).toBe("postjr-sender@mail.test")
  expect(mail.raw).toMatch(/^Message-ID: <[0-9a-f-]+@postjr\.test>$/m)
  expect(mail.raw).toMatch(/^Content-Type: text\/plain; charset=utf-8$/m)
  expect(mail.raw).toMatch(/^MIME-Version: 1\.0$/m)
  expect(mail.raw).toMatch(/^Date: .* GMT$/m)
  expect(mail.raw).not.toMatch(/(?<!\r)\n/)
  expect(mail.raw).not.toContain("fake-app-password")
})

test("a refused sign-in is logged without the password, answers the caller, and the next mail still goes", async ({ request, playwright, baseURL }) => {
  const to = `${unique("refused")}@example.com`
  const accountEmail = `${unique("refused-account")}@example.com`
  const api = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT, extraHTTPHeaders: { origin: baseURL!, "cf-connecting-ip": "192.0.2.91" } })
  expect((await api.post("/api/auth/sign-up/email", { data: await passwordAccount({ ...OWNER, email: accountEmail, password: "a password for the refused test" }, baseURL!) })).status()).toBe(200)

  await request.post(`${FAKE()}/__smtp`, { data: { refuseAuth: true } })

  try {
    // Better Auth answers before it sends, so a refusal cannot reach the person; it must not become a 500 or a crash either.
    expect((await api.post("/api/auth/request-password-reset", { data: { email: accountEmail } })).ok()).toBe(true)
    expect((await send(request, { to, subject: "never arrives", text: "no" })).ok()).toBe(true)
    expect((await request.get("/v1/health")).ok()).toBe(true)

    // Earlier mails of this worker's other specs were accepted; only the refusals after the switch count.
    const refused = async () =>
      Schema.decodeUnknownSync(Schema.Struct({ attempts: Schema.Array(Schema.Struct({ user: Schema.String, accepted: Schema.Boolean })) }))(await (await request.get(`${FAKE()}/__smtp`)).json()).attempts.filter((attempt) => !attempt.accepted)

    await expect.poll(async () => (await refused()).length).toBeGreaterThanOrEqual(2)
    expect(await inbox(request, to)).toHaveLength(0)
    expect((await inbox(request, accountEmail)).filter((m) => /password/i.test(m.subject))).toHaveLength(0)

    const refusals = readFileSync(receiptsFile(), "utf8").split("\n").filter(Boolean).map(jsonLine(Receipt)).filter((r) => r.path === "AUTH" && r.status === 535)
    expect(refusals.length).toBeGreaterThanOrEqual(2)

    await expect.poll(() => readFileSync(`${stateDir()}/dev.log`, "utf8")).toContain(`sending "never arrives" failed at auth SMTP 535`)
    expect(readFileSync(`${stateDir()}/dev.log`, "utf8")).not.toContain("fake-app-password")
  } finally {
    await request.post(`${FAKE()}/__smtp`, { data: { refuseAuth: false } })
  }

  expect((await send(request, { to, subject: "arrives now", text: "yes" })).ok()).toBe(true)
  await expect.poll(async () => (await inbox(request, to)).map((m) => m.subject)).toEqual(["arrives now"])
  await api.dispose()
})

test("a recipient carrying line breaks sends no command of its own", async ({ request }) => {
  const victim = `${unique("victim")}@example.com`
  const injected = `${unique("injected")}@example.com`
  const control = `${unique("control")}@example.com`

  expect((await send(request, { to: `${victim}>\r\nRCPT TO:<${injected}`, subject: "injection", text: "no" })).ok()).toBe(true)
  // The control mail goes after, so once it is in, the injected one has had its chance.
  expect((await send(request, { to: control, subject: "control", text: "yes" })).ok()).toBe(true)
  await expect.poll(async () => (await inbox(request, control)).length).toBe(1)

  expect(await inbox(request, victim)).toHaveLength(0)
  expect(await inbox(request, injected)).toHaveLength(0)
})
