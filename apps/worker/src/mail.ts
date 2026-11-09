import { Data, Effect } from "effect"
import { env } from "./env.ts"

export interface Mail {
  readonly to: string
  readonly subject: string
  readonly text: string
}

class MailRefused extends Data.TaggedError("MailRefused")<{ readonly status: number }> {}

/**
 * Mail goes out through Resend's HTTP API. End-to-end runs send the same
 * request to the fake network's outbox. Choosing another service changes only
 * this module.
 */
const endpoint = () => (env.FAKE_PROVIDER_URL ? `${env.FAKE_PROVIDER_URL}/emails` : "https://api.resend.com/emails")
const apiKey = () => env.RESEND_API_KEY || (env.FAKE_PROVIDER_URL ? "fake" : "")

/** J-Post sends mail only with a sender address and a way to deliver it; without them it offers no reset or verification. */
export const mailEnabled = () => Boolean(env.MAIL_FROM && apiKey())

/**
 * Sends one plain-text mail. It never fails its caller: Better Auth runs it
 * after answering, so a failure is logged (by subject, never the address)
 * and the person asks again.
 */
export const sendMail = (mail: Mail) =>
  Effect.tryPromise(() =>
    fetch(endpoint(), {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey()}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text }),
    }),
  ).pipe(
    Effect.filterOrFail((response) => response.ok, (response) => new MailRefused({ status: response.status })),
    Effect.timeout("10 seconds"),
    Effect.asVoid,
    Effect.catchCause((cause) => Effect.sync(() => console.error(`sending "${mail.subject}" failed`, cause))),
  )

/** The link carries the address: it is part of the password key's salt, so the browser derives the new key for it. */
export const resetMail = (to: string, token: string): Mail => ({
  to,
  subject: "Choose a new J-Post password",
  text: [
    "Someone asked to reset the password of your J-Post account. Choose a new one here; the link works once, for an hour:",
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
    subject: "Verify your email for J-Post",
    text: [
      "Open this link, in a browser where you are signed in to J-Post, to verify the address of your account. It works for an hour:",
      link.href,
      "A verified address lets you sign in with GitHub or Google under the same email. If you did not create the account, ignore this email.",
    ].join("\n\n"),
  }
}
