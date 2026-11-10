import { Predicate } from "effect"
import { createSignal } from "solid-js"
import { messageOf, NetworkError } from "./api.ts"

/** What each browser throws when fetch gets no answer: Chrome "Failed to fetch", Safari "Load failed", Firefox "NetworkError when attempting to fetch resource". */
const FETCH_FAILED = /failed to fetch|load failed|networkerror/i

/** A message a person can act on: no answer from the server reads as a connection problem, not the browser's own wording. `other` says what anything else is called. */
export const friendlyError = (cause: unknown, other = messageOf(cause)) =>
  cause instanceof NetworkError || (cause instanceof TypeError && FETCH_FAILED.test(cause.message)) ? "Can't reach J-Post. Check your connection." : other

/** A text field's value. A file input or a missing field gives "", never "[object File]" or "null". */
export const field = (form: HTMLFormElement | FormData, name: string) => {
  const value = (form instanceof FormData ? form : new FormData(form)).get(name)

  return Predicate.isString(value) ? value : ""
}

/** Runs one request at a time for a control, keeping its busy flag and the message of a refusal. `run` answers whether it succeeded. */
export const useAction = () => {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const run = async <A>(action: () => Promise<A>) => {
    setBusy(true)
    setError(null)

    try {
      await action()

      return true
    } catch (e) {
      setError(friendlyError(e))

      return false
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, run }
}
