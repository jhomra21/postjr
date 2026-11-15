import { Predicate } from "effect"
import { createSignal, onCleanup } from "solid-js"
import { ApiError, messageOf, NetworkError } from "./api.ts"

/** A refusal for want of a plan: 402, with the message to show. */
export const isPlanRefusal = (cause: unknown) => cause instanceof ApiError && cause.status === 402

/** What each browser throws when fetch gets no answer: Chrome "Failed to fetch", Safari "Load failed", Firefox "NetworkError when attempting to fetch resource". */
const FETCH_FAILED = /failed to fetch|load failed|networkerror/i

/** A message a person can act on: no answer from the server reads as a connection problem, not the browser's own wording. `other` says what anything else is called. */
export const friendlyError = (cause: unknown, other = messageOf(cause)) =>
  cause instanceof NetworkError || (cause instanceof TypeError && FETCH_FAILED.test(cause.message)) ? "Can't reach PostJr. Check your connection." : other

/** A text field's value. A file input or a missing field gives "", never "[object File]" or "null". */
export const field = (form: HTMLFormElement | FormData, name: string) => {
  const value = (form instanceof FormData ? form : new FormData(form)).get(name)

  return Predicate.isString(value) ? value : ""
}

/**
 * Runs `reset` when the browser shows this page again from its back-forward cache: after leaving for a consent page or
 * Checkout, Back restores the page exactly as it was left, busy buttons included, and no code runs to clear them.
 */
export const onPageRestored = (reset: () => void) => {
  const shown = (e: PageTransitionEvent) => e.persisted && reset()
  window.addEventListener("pageshow", shown)
  onCleanup(() => window.removeEventListener("pageshow", shown))
}

/** Which button is leaving the page (for a provider's consent page); it stays set until the page is gone, or until Back brings it back. */
export const useLeaving = <T>() => {
  const [leaving, setLeaving] = createSignal<T | null>(null)
  onPageRestored(() => setLeaving(null))

  return [leaving, setLeaving] as const
}

/** Runs one request at a time for a control, keeping its busy flag and the message of a refusal. `run` answers whether it succeeded. `leaving` is for an action that ends by leaving the page (Checkout, a consent page): the control stays busy after success, until the browser is gone. */
export const useAction = () => {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  /** The refusal was the plan's (402): the message is shown with a link to Billing. */
  const [refused, setRefused] = createSignal(false)
  /** A plain flag beside `busy`: a signal write is read back only after it flushes, so a second call in the same task would still see "idle". */
  let running = false

  // A page shown again from the cache starts the control over: not busy, and without the refusal it showed when it was left.
  onPageRestored(() => {
    running = false
    setBusy(false)
    setError(null)
    setRefused(false)
  })

  const run = async <A>(action: () => Promise<A>, leaving = false) => {
    if (running) return false
    let ok = false
    running = true
    setBusy(true)
    setError(null)
    setRefused(false)

    try {
      await action()
      ok = true

      return true
    } catch (e) {
      setError(friendlyError(e))
      setRefused(isPlanRefusal(e))

      return false
    } finally {
      if (!(leaving && ok)) {
        running = false
        setBusy(false)
      }
    }
  }

  return { busy, error, refused, run }
}
