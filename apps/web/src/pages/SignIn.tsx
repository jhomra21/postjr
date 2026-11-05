import { createMemo, createSignal, Show } from "solid-js"
import { derivePasswordKey } from "@j-post/domain/password"
import { getHealth } from "../api.ts"
import { authClient } from "../session.ts"

/** A failed OAuth sign-in returns here as ?error=…; show it once and drop it from the address bar. */
const oauthError = () => {
  const params = new URLSearchParams(location.search)
  const code = params.get("error")
  if (!code) return null
  history.replaceState(null, "", location.pathname)
  return params.get("error_description") ?? `Sign-in did not finish (${code}). Try again.`
}

/** Sign-in and open registration, shown instead of the app while signed out. */
export const SignIn = () => {
  const health = createMemo(() => getHealth())
  const [mode, setMode] = createSignal<"sign-in" | "sign-up">("sign-in")
  const [error, setError] = createSignal<string | null>(oauthError())
  const [busy, setBusy] = createSignal(false)

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const email = String(form.get("email")).trim().toLowerCase()
    setBusy(true)
    setError(null)
    try {
      const password = await derivePasswordKey(String(form.get("password")), email, location.origin)
      const result = mode() === "sign-in"
        ? await authClient.signIn.email({ email, password })
        : await authClient.signUp.email({ email, password, name: String(form.get("name") || email) })
      if (result.error) setError(result.error.message ?? "That did not work.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.")
    } finally {
      setBusy(false)
    }
  }

  const signInPasskey = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await authClient.signIn.passkey()
      if (result.error) setError(result.error.message ?? "Passkey sign-in did not finish.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey sign-in did not finish.")
    } finally {
      setBusy(false)
    }
  }

  const social = (provider: "github" | "google") => authClient.signIn.social({ provider, callbackURL: "/" })

  return (
    <main class="mx-auto mt-24 max-w-sm px-4">
      <h1 class="mb-1 text-2xl font-semibold">J-Post</h1>
      <p class="mb-6 text-sm text-stone-600">{mode() === "sign-in" ? "Sign in to J-Post." : "Create your J-Post account."}</p>
      <form class="card space-y-4 p-5" onSubmit={submit}>
        <Show when={mode() === "sign-up"}>
          <div>
            <label class="label" for="name">Name</label>
            <input class="input" id="name" name="name" autocomplete="name" />
          </div>
        </Show>
        <div>
          <label class="label" for="email">Email</label>
          <input class="input" id="email" name="email" type="email" autocomplete="email" required />
        </div>
        <div>
          <label class="label" for="password">Password</label>
          <input
            class="input"
            id="password"
            name="password"
            type="password"
            minlength="8"
            autocomplete={mode() === "sign-in" ? "current-password" : "new-password"}
            required
          />
        </div>
        <Show when={error()}>{(message) => <p class="text-sm text-red-700" role="alert">{message()}</p>}</Show>
        <button class="btn-primary w-full" type="submit" disabled={busy()}>
          {busy() ? "Please wait…" : mode() === "sign-in" ? "Sign in" : "Create an account"}
        </button>
        <Show when={mode() === "sign-in"}>
          <button class="btn-secondary w-full" type="button" disabled={busy()} onClick={signInPasskey}>Sign in with a passkey</button>
        </Show>
        <Show when={health().signIn.github || health().signIn.google}>
          <div class="flex gap-2">
            <Show when={health().signIn.github}>
              <button class="btn-secondary flex-1" type="button" onClick={() => social("github")}>GitHub</button>
            </Show>
            <Show when={health().signIn.google}>
              <button class="btn-secondary flex-1" type="button" onClick={() => social("google")}>Google</button>
            </Show>
          </div>
        </Show>
      </form>
      <button
        class="mt-4 text-sm text-stone-600 underline"
        type="button"
        disabled={busy()}
        onClick={() => {
          setError(null)
          setMode(mode() === "sign-in" ? "sign-up" : "sign-in")
        }}
      >
        {mode() === "sign-in" ? "No account yet? Create one" : "Already have an account? Sign in"}
      </button>
    </main>
  )
}
