import type { Post } from "@postjr/domain/api"
import type { RepeatRule } from "@postjr/domain/recurrence"
import type { NonEmptyReadonlyArray } from "effect/Array"
import { api, NetworkError } from "../api.ts"
import type { Content, Session } from "./autosave.ts"

/** Resolves when the page is visible, or rejects with the signal's reason. */
export const whenVisible = (signal: AbortSignal): Promise<void> =>
  document.visibilityState === "visible"
    ? Promise.resolve()
    : new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        document.removeEventListener("visibilitychange", visible)
        signal.removeEventListener("abort", abort)
      }

      const visible = () => {
        if (document.visibilityState !== "visible") return
        cleanup()
        resolve()
      }

      const abort = () => {
        cleanup()
        reject(signal.reason)
      }

      document.addEventListener("visibilitychange", visible)
      signal.addEventListener("abort", abort, { once: true })
      visible()
    })

/**
 * Sends a create or update with the session's revision as read before each
 * attempt. A publish whose request got no answer is sent again, up to three
 * times, after the page is visible: Safari suspends requests while hidden.
 * HTTP errors are not retried; a save without a schedule is not retried.
 * `signal` only ends the visibility wait and skips the result after the
 * composer is gone; it is not passed to the request, so a response that
 * lands after cleanup still updates the session (adopt runs before the
 * aborted check).
 * `created` is whether the revision was null before the successful attempt.
 * Resolves undefined when aborted before the result could be used.
 */
export const sendPost = async (o: {
  readonly id: string
  readonly payload: Content & { readonly schedule?: { readonly channelIds: NonEmptyReadonlyArray<string>; readonly dueAt?: number; readonly repeat?: RepeatRule; readonly endSeries?: string } }
  readonly session: Pick<Session, "revision" | "adopt">
  readonly signal: AbortSignal
}): Promise<{ readonly post: Post; readonly created: boolean } | undefined> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const revision = o.session.revision()

      const post = revision !== null
        ? await api.updatePost(o.id, { ...o.payload, expectedRevision: revision })
        : await api.createPost({ ...o.payload, id: o.id })

      // Recorded even when the composer is gone, or the next save reads the old revision.
      o.session.adopt(post.revision)

      return o.signal.aborted ? undefined : { post, created: revision === null }
    } catch (e) {
      if (!o.payload.schedule || !(e instanceof NetworkError) || attempt >= 3 || o.signal.aborted) throw e

      // Resume on visibility, not a timer, and resend the captured intent with the same id/revision.
      await whenVisible(o.signal)
    }
  }
}
