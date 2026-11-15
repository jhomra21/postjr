import { Invalid, SUPPORT, type SupportRequestInput, TooManyRequests } from "@postjr/domain/api"
import { Effect } from "effect"
import { ulid } from "ulid"
import { first, run } from "./db.ts"
import { env } from "./env.ts"
import { mailEnabled, sendMail } from "./mail.ts"

const HOUR_MS = 3_600_000
const SUBJECT_CHARS = 60

const supportInbox = () => env.SUPPORT_EMAIL || "support@postjr.com"

/** One line for the subject: a message's own line breaks would otherwise reach a header. */
const subjectOf = (kind: string, message: string) => `[PostJr ${kind}] ${message.replace(/\s+/g, " ").trim().slice(0, SUBJECT_CHARS)}`

/** What the reader needs to answer and to find the problem. Never a token, cookie or credential: nothing of the sort is read here. */
const bodyOf = (row: { id: string; kind: string; message: string; email: string; workspaceId: string; page: string | null; build?: string; userAgent?: string; viewport?: string }) =>
  [
    `Kind: ${row.kind}`,
    `From: ${row.email}`,
    `Workspace: ${row.workspaceId}`,
    `Page: ${row.page ?? "-"}`,
    `Build: ${row.build ?? "-"}`,
    `Browser: ${row.userAgent ?? "-"}`,
    `Viewport: ${row.viewport ?? "-"}`,
    `Request: ${row.id}`,
    "",
    row.message,
  ].join("\n")

/**
 * Stores the request, then mails it to the support inbox. The mail is best effort: it is logged and `emailed_at` stays empty
 * when it cannot be sent, and the person is still answered, because the stored request is not lost.
 */
export const sendSupportRequest = (workspaceId: string, userId: string, input: typeof SupportRequestInput.Type) =>
  Effect.gen(function* () {
    const message = input.message.trim()

    if (!message) return yield* new Invalid({ message: "Write a message first." })

    const user = (yield* first<{ email: string }>("SELECT email FROM user WHERE id = ?1", userId))!
    const id = ulid()
    const receivedAt = Date.now()
    const context = input.context ?? {}

    // One statement counts and inserts, so two requests at the limit cannot both get in.
    const inserted = yield* run(
      `INSERT INTO support_request (id, workspace_id, user_id, email, kind, message, page, context, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
       WHERE (SELECT COUNT(*) FROM support_request WHERE user_id = ?3 AND created_at > ?9 - ?10) < ?11`,
      id, workspaceId, userId, user.email, input.kind, message, input.page ?? null, JSON.stringify(context), receivedAt, HOUR_MS, SUPPORT.perHour,
    )

    if (inserted === 0) {
      const oldest = (yield* first<{ at: number }>("SELECT MIN(created_at) AS at FROM support_request WHERE user_id = ?1 AND created_at > ?2 - ?3", userId, receivedAt, HOUR_MS))!
      const retryAfter = Math.max(1, Math.ceil((oldest.at + HOUR_MS - receivedAt) / 1000))
      const minutes = Math.ceil(retryAfter / 60)

      return yield* new TooManyRequests({ message: `You have sent ${SUPPORT.perHour} requests in the last hour. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`, retryAfter })
    }

    if (mailEnabled()) {
      const sent = yield* sendMail({
        to: supportInbox(),
        replyTo: user.email,
        subject: subjectOf(input.kind, message),
        text: bodyOf({ id, kind: input.kind, message, email: user.email, workspaceId, page: input.page ?? null, ...context }),
      })

      if (sent) yield* run("UPDATE support_request SET emailed_at = ?2 WHERE id = ?1", id, Date.now())
    } else {
      console.error("support request stored; mail is not configured, so it was not emailed")
    }

    return { id, receivedAt }
  })
