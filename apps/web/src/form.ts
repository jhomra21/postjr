import { Predicate } from "effect"
import { createSignal } from "solid-js"
import { messageOf } from "./api.ts"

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
      setError(messageOf(e))

      return false
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, run }
}
