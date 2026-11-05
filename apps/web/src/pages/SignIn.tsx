import { createMemo, createSignal, Show } from "solid-js"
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

/** Shown instead of the app while signed out. The first account becomes the owner; later sign-ups are refused. */
export const SignIn = () => {
  const health = createMemo(() => getHealth())
  const [mode, setMode] = createSignal<"sign-in" | "sign-up">("sign-in")
  const [error, setError] = createSignal<string | null>(oauthError())
  const [busy, setBusy] = createSignal(false)

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const email = String(form.get("email"))
    const password = String(form.get("password"))
    setBusy(true)
    setError(null)
    const result =
      mode() === "sign-in"
        ? await authClient.signIn.email({ email, password })
        : await authClient.signUp.email({ email, password, name: String(form.get("name") || email) })
    setBusy(false)
    if (result.error) setError(result.error.message ?? "That did not work.")
  }

  const social = (provider: "github" | "google") => authClient.signIn.social({ provider, callbackURL: "/" })

  return (
    <main class="mx-auto mt-24 max-w-sm px-4">
      <h1 class="mb-1 text-2xl font-semibold">J-Post</h1>
      <p class="mb-6 text-sm text-stone-600">{mode() === "sign-in" ? "Sign in to your instance." : "Create the owner account for this instance."}</p>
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
          {mode() === "sign-in" ? "Sign in" : "Create owner account"}
        </button>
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
        onClick={() => {
          setError(null)
          setMode(mode() === "sign-in" ? "sign-up" : "sign-in")
        }}
      >
        {mode() === "sign-in" ? "First time here? Create the owner account" : "Already set up? Sign in"}
      </button>
    </main>
  )
}
