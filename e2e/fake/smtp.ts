/**
 * The fake network's SMTP server, the mail server behind the Worker's
 * `cloudflare:sockets` sender (apps/worker/src/mail.ts). It speaks the same
 * subset (greeting, EHLO, AUTH PLAIN, MAIL FROM, RCPT TO, DATA, QUIT) in plain
 * text, checks the account, and keeps every accepted message decoded
 * (From, To, Subject, text) plus the raw bytes and what it saw on the wire.
 *
 * GET /__emails?to= lists what one address received; GET /__smtp answers the
 * authentication attempts; POST /__smtp { refuseAuth } makes AUTH answer 535
 * like Gmail refusing a wrong app password.
 */
import type { ReceiptEntry } from "./meta.ts"

/** What the e2e Worker is configured to sign in with (e2e/start-worker.ts). */
export const SMTP_ACCOUNT = { user: "postjr-sender@mail.test", password: "fake-app-password" }

export interface ReceivedMail {
  readonly id: string
  /** The From header as written; the envelope sender is `envelopeFrom`. */
  readonly from: string
  readonly envelopeFrom: string
  readonly to: ReadonlyArray<string>
  readonly subject: string
  readonly text: string
  /** The message after the server removed dot-stuffing. */
  readonly raw: string
  /** Lines that arrived starting "..", i.e. stuffed by the sender. */
  readonly stuffedLines: number
  readonly longestLine: number
  readonly receivedAt: number
}

const qpDecode = (body: string) =>
  Buffer.from(
    body.replaceAll("=\r\n", "").replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
    "latin1",
  ).toString("utf8").replaceAll("\r\n", "\n")

const subjectDecode = (value: string) =>
  value.replace(/\r\n[ \t]+/g, " ").replace(/\?=\s+=\?/g, "?==?").replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, data: string) => Buffer.from(data, "base64").toString("utf8"))

const parse = (message: string, envelopeFrom: string, rcpt: ReadonlyArray<string>, stuffedLines: number, id: string): ReceivedMail => {
  const split = message.indexOf("\r\n\r\n")
  const head = message.slice(0, split)
  const header = (name: string) => head.match(new RegExp(`^${name}: (.*(?:\\r\\n[ \\t].*)*)`, "im"))?.[1] ?? ""

  return {
    id,
    from: header("From"),
    envelopeFrom,
    to: rcpt,
    subject: subjectDecode(header("Subject")),
    text: qpDecode(message.slice(split + 4)),
    raw: message,
    stuffedLines,
    longestLine: Math.max(...message.split("\r\n").map((line) => line.length)),
    receivedAt: Date.now(),
  }
}

interface Session {
  buffer: string
  authed: boolean
  data: boolean
  envelopeFrom: string
  rcpt: Array<string>
}

export const smtpFake = (receipt: (entry: ReceiptEntry) => void) => {
  let mails: Array<ReceivedMail> = []
  let refuseAuth = false
  let attempts: Array<{ user: string; accepted: boolean }> = []
  const sessions = new Map<object, Session>()

  const handleLine = (socket: Bun.Socket, session: Session, line: string) => {
    const reply = (text: string) => socket.write(`${text}\r\n`)
    const verb = line.slice(0, 4).toUpperCase()

    if (verb === "EHLO" || verb === "HELO") return reply("250-fake.smtp\r\n250-AUTH PLAIN\r\n250 8BITMIME")

    if (verb === "AUTH") {
      const [user = "", password = ""] = Buffer.from(line.split(" ")[2] ?? "", "base64").toString("utf8").split("\0").slice(1)
      const accepted = !refuseAuth && user === SMTP_ACCOUNT.user && password === SMTP_ACCOUNT.password
      attempts.push({ user, accepted })
      receipt({ method: "SMTP", path: "AUTH", status: accepted ? 235 : 535, user })

      if (!accepted) return reply("535-5.7.8 Username and Password not accepted.\r\n535 5.7.8 Learn more at the fake server")

      session.authed = true

      return reply("235 2.7.0 Accepted")
    }

    if (verb === "QUIT") {
      reply("221 bye")

      return socket.end()
    }

    if (!session.authed) return reply("530 5.7.0 Authentication required")

    if (line.toUpperCase().startsWith("MAIL FROM:")) {
      session.envelopeFrom = line.slice(10).replace(/[<>]/g, "")

      return reply("250 OK")
    }

    if (line.toUpperCase().startsWith("RCPT TO:")) {
      session.rcpt.push(line.slice(8).replace(/[<>]/g, ""))

      return reply("250 OK")
    }

    if (verb === "DATA") {
      session.data = true

      return reply("354 go ahead")
    }

    return reply("502 not implemented")
  }

  const handleData = (socket: Bun.Socket, session: Session) => {
    const end = session.buffer.indexOf("\r\n.\r\n")

    if (end < 0) return false

    const wire = session.buffer.slice(0, end)
    session.buffer = session.buffer.slice(end + 5)
    session.data = false
    const id = `mail_${mails.length + 1}`
    const stuffed = (wire.match(/(^|\r\n)\.\./g) ?? []).length
    const mail = parse(wire.replace(/(^|\r\n)\.\./g, "$1."), session.envelopeFrom, [...session.rcpt], stuffed, id)
    mails.push(mail)
    receipt({ method: "SMTP", path: "DATA", status: 250, to: [...session.rcpt], subject: mail.subject })
    session.rcpt = []
    socket.write("250 2.0.0 queued\r\n")

    return true
  }

  return {
    listen: (port: number) =>
      Bun.listen<undefined>({
        hostname: "127.0.0.1",
        port,
        socket: {
          open(socket) {
            sessions.set(socket, { buffer: "", authed: false, data: false, envelopeFrom: "", rcpt: [] })
            socket.write("220 fake.smtp ESMTP ready\r\n")
          },
          data(socket, chunk) {
            const session = sessions.get(socket)!
            session.buffer += chunk.toString("utf8")

            for (;;) {
              if (session.data) {
                if (!handleData(socket, session)) return

                continue
              }

              const end = session.buffer.indexOf("\r\n")

              if (end < 0) return

              const line = session.buffer.slice(0, end)
              session.buffer = session.buffer.slice(end + 2)
              handleLine(socket, session, line)
            }
          },
          close(socket) {
            sessions.delete(socket)
          },
          error() {},
        },
      }),
    inbox: (to: string) => mails.filter((mail) => mail.to.includes(to)),
    attempts: () => attempts,
    refuseAuth: (refuse: boolean) => {
      refuseAuth = refuse
    },
    reset: () => {
      mails = []
      attempts = []
      refuseAuth = false
    },
  }
}
