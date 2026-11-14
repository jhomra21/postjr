import { connect } from "cloudflare:sockets"
import { Data, Effect } from "effect"
import { env } from "./env.ts"

export interface Mail {
  readonly to: string
  readonly subject: string
  readonly text: string
  /** Where a reply goes; must be a plain address (checked before sending, so it cannot carry a header line). */
  readonly replyTo?: string
}

/** The server answered with a code the step does not accept (535 is a refused password). The reply text is the server's, never ours. */
export class SmtpRejected extends Data.TaggedError("SmtpRejected")<{ readonly stage: string; readonly code: number; readonly reply: string }> {}

/** No usable answer: the connection failed or closed, a read timed out, or the recipient is not an address. */
export class SmtpTransport extends Data.TaggedError("SmtpTransport")<{ readonly stage: string; readonly cause: unknown }> {}

const encoder = new TextEncoder()

/** PostJr sends mail only with a sender, an account to authenticate as and its password; without them it offers no reset or verification. */
export const mailEnabled = () => Boolean(env.MAIL_FROM && env.SMTP_USER && env.SMTP_PASSWORD)

const base64 = (text: string) => btoa(String.fromCharCode(...encoder.encode(text)))

/** RFC 2047 encoded words of at most 30 UTF-8 bytes each (52 characters), so a header line stays under 76 and no word splits a character. */
const encodedSubject = (subject: string) => {
  if (/^[\x20-\x7e]*$/.test(subject)) return subject

  const words: Array<string> = []
  let word = ""

  for (const char of subject) {
    if (encoder.encode(word + char).length > 30) {
      words.push(word)
      word = ""
    }

    word += char
  }

  return [...words, word].map((chunk) => `=?UTF-8?B?${base64(chunk)}?=`).join("\r\n ")
}

const quotedPrintableLine = (line: string) => {
  const bytes = encoder.encode(line)
  const rows: Array<string> = []
  let row = ""

  bytes.forEach((byte, index) => {
    const literal = (byte >= 33 && byte <= 126 && byte !== 61) || ((byte === 32 || byte === 9) && index < bytes.length - 1)
    const token = literal ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, "0")}`

    if (row.length + token.length > 75) {
      rows.push(`${row}=`)
      row = ""
    }

    row += token
  })

  return [...rows, row].join("\r\n")
}

/** RFC 2045 quoted-printable: every line stays under 77 characters and an encoded byte never splits. */
const quotedPrintable = (text: string) => text.replaceAll("\r\n", "\n").split("\n").map(quotedPrintableLine).join("\r\n")

const addressOf = (sender: string) => sender.match(/<([^>]+)>/)?.[1] ?? sender

/** The whole RFC 5322 message with CRLF line endings and no final CRLF. */
const compose = (mail: Mail, from: string) =>
  [
    `From: ${from}`,
    `To: ${mail.to}`,
    ...(mail.replyTo ? [`Reply-To: ${mail.replyTo}`] : []),
    `Subject: ${encodedSubject(mail.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${addressOf(from).split("@")[1]}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    quotedPrintable(mail.text),
  ].join("\r\n")

/** A line that starts with "." would end the message early; the server removes the extra one (RFC 5321 4.5.2). */
const dotStuffed = (message: string) => message.replace(/^\./gm, "..")

const READ_TIMEOUT = "15 seconds"

/**
 * One SMTP conversation (RFC 5321) over Cloudflare's TCP sockets
 * (https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/):
 * greeting, EHLO, AUTH PLAIN (RFC 4954), MAIL FROM, RCPT TO, DATA, QUIT.
 * Gmail listens for implicit TLS on 465 (`secureTransport: "on"`), so the
 * credentials never cross in the clear. End-to-end runs (FAKE_PROVIDER_URL)
 * talk plain text to the fake server on 127.0.0.1. Every read has a timeout,
 * and the socket closes when the conversation ends, whatever the outcome.
 */
const deliver = (mail: Mail, from: string, user: string, password: string) =>
  Effect.acquireUseRelease(
    Effect.try({
      try: () =>
        connect(
          { hostname: env.SMTP_HOST || "smtp.gmail.com", port: Number(env.SMTP_PORT || 465) },
          { secureTransport: env.FAKE_PROVIDER_URL ? "off" : "on", allowHalfOpen: false },
        ),
      catch: (cause) => new SmtpTransport({ stage: "connect", cause }),
    }),
    (socket) =>
      Effect.gen(function* () {
        const reader = socket.readable.getReader()
        const writer = socket.writable.getWriter()
        const decoder = new TextDecoder()
        let buffer = ""

        const io = <A>(stage: string, run: () => Promise<A>) =>
          Effect.tryPromise({ try: run, catch: (cause) => new SmtpTransport({ stage, cause }) }).pipe(
            Effect.timeoutOrElse({ duration: READ_TIMEOUT, orElse: () => Effect.fail(new SmtpTransport({ stage, cause: "timed out" })) }),
          )

        const line = async () => {
          for (;;) {
            const end = buffer.indexOf("\r\n")

            if (end >= 0) {
              const next = buffer.slice(0, end)
              buffer = buffer.slice(end + 2)

              return next
            }

            const chunk = await reader.read()

            if (chunk.done) throw new Error("connection closed")

            buffer += decoder.decode(chunk.value, { stream: true })
          }
        }

        /** A reply is every line up to the first whose fourth character is not "-" (RFC 5321 4.2.1). */
        const reply = (stage: string, accepted: number) =>
          io(stage, async () => {
            let last = await line()

            while (last[3] === "-") last = await line()

            return last
          }).pipe(
            Effect.flatMap((text) => (Number(text.slice(0, 3)) === accepted ? Effect.void : Effect.fail(new SmtpRejected({ stage, code: Number(text.slice(0, 3)) || 0, reply: text.slice(4, 200) })))),
          )

        const command = (stage: string, text: string, accepted: number) =>
          io(stage, () => writer.write(encoder.encode(`${text}\r\n`))).pipe(Effect.andThen(reply(stage, accepted)))

        yield* reply("greeting", 220)
        yield* command("ehlo", "EHLO postjr.com", 250)
        yield* command("auth", `AUTH PLAIN ${base64(`\0${user}\0${password}`)}`, 235)
        yield* command("mail from", `MAIL FROM:<${user}>`, 250)
        yield* command("rcpt to", `RCPT TO:<${mail.to}>`, 250)
        yield* command("data", "DATA", 354)
        yield* command("message", `${dotStuffed(compose(mail, from))}\r\n.`, 250)
        // The message is already accepted; whether the server answers QUIT does not matter.
        yield* command("quit", "QUIT", 221).pipe(Effect.ignore)
      }),
    (socket) => Effect.promise(() => socket.close().catch(() => undefined)),
  )

const validRecipient = (to: string) => /^[^\s<>"]+@[^\s<>"]+$/.test(to)

/**
 * Sends one plain-text mail and answers whether the server accepted it. It never
 * fails its caller: Better Auth runs it after answering, so a failure is logged
 * (stage and SMTP code, never the address, credentials or body) and the person asks again.
 */
export const sendMail = (mail: Mail) =>
  (validRecipient(mail.to) && (mail.replyTo === undefined || validRecipient(mail.replyTo))
    ? deliver(mail, env.MAIL_FROM!, env.SMTP_USER!, env.SMTP_PASSWORD!)
    : Effect.fail(new SmtpTransport({ stage: "recipient", cause: "not an address" }))
  ).pipe(
    Effect.as(true),
    Effect.catch((error) =>
      Effect.sync(() => {
        console.error(`sending "${mail.subject}" failed at ${error.stage}`, error instanceof SmtpRejected ? `SMTP ${error.code} ${error.reply}` : String(error.cause))

        return false
      }),
    ),
  )

/** The link carries the address: it is part of the password key's salt, so the browser derives the new key for it. */
export const resetMail = (to: string, token: string): Mail => ({
  to,
  subject: "Choose a new PostJr password",
  text: [
    "Someone asked to reset the password of your PostJr account. Choose a new one here; the link works once, for an hour:",
    `${env.APP_URL}/reset-password?token=${encodeURIComponent(token)}&email=${encodeURIComponent(to)}`,
    "If it was not you, ignore this email. Your password stays as it is.",
  ].join("\n\n"),
})

/** Results land on Settings, which shows them; the link only works while signed in to the account. */
export const verifyMail = (to: string, url: string): Mail => {
  const link = new URL(url)
  link.searchParams.set("callbackURL", "/settings")

  return {
    to,
    subject: "Verify your email for PostJr",
    text: [
      "Open this link, in a browser where you are signed in to PostJr, to verify the address of your account. It works for an hour:",
      link.href,
      "A verified address lets you sign in with GitHub or Google under the same email. If you did not create the account, ignore this email.",
    ].join("\n\n"),
  }
}
