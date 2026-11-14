import { derivePasswordKey } from "@postjr/domain/password"
import { createSignal, For, Show } from "solid-js"
import { messageOf } from "../api.ts"
import { field } from "../form.ts"
import { authClient } from "../session.ts"
import { Button } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"

type Provider = "github" | "google"

const PROVIDER_LABELS: Record<Provider, string> = { github: "GitHub", google: "Google" }

/**
 * Shown when the server answers SIGN_IN_AGAIN: the action needs a sign-in
 * from the last 10 minutes. Each way of signing in makes a fresh session,
 * then `then` retries the action. GitHub and Google leave the page, so they
 * come back to `returnTo` and the person repeats the action there.
 */
export const SignInAgain = (props: { email: string; providers: ReadonlySet<string>; returnTo: string; then: () => Promise<void> }) => {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  /** The provider whose consent page is opening; it stays set until the page is gone. */
  const [leaving, setLeaving] = createSignal<string | null>(null)

  const leave = async (provider: "github" | "google") => {
    setLeaving(provider)

    try {
      const result = await authClient.signIn.social({ provider, callbackURL: props.returnTo })

      if (result?.error) throw new Error(result.error.message ?? "That did not work. Try again.")
    } catch (e) {
      setLeaving(null)
      setError(messageOf(e))
    }
  }

  const social = () => (["github", "google"] as const).filter((p) => props.providers.has(p))

  const confirm = async (signIn: () => Promise<{ error: { message?: string } | null }>) => {
    setBusy(true)
    setError(null)

    try {
      const result = await signIn()

      if (result.error) return setError(result.error.message ?? "That did not work. Try again.")
      await props.then()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="space-y-2 rounded-field bg-accent p-3 t-meta" role="group" aria-label="Sign in again">
      <p>For your safety, confirm it is you first.</p>
      <Show when={props.providers.has("credential")}>
        <form class="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault()
          const password = field(event.currentTarget, "password")
          void confirm(async () => authClient.signIn.email({ email: props.email, password: await derivePasswordKey(password, props.email, location.origin) }))
        }}>
          <label class="min-w-0 flex-1">
            <span class="label">Your password</span>
            <Input name="password" type="password" autocomplete="current-password" required disabled={busy()} />
          </label>
          <Button type="submit" pending={busy()}>Confirm</Button>
        </form>
      </Show>
      <div class="flex flex-wrap gap-2">
        <Button variant="secondary" type="button" disabled={busy()} onClick={() => confirm(() => authClient.signIn.passkey())}>Confirm with a passkey</Button>
        <For each={social()}>
          {(provider) => (
            <Button variant="secondary" type="button" pending={leaving() === provider} disabled={busy() || leaving() !== null} onClick={() => void leave(provider)}>
              Sign in again with {PROVIDER_LABELS[provider]}
            </Button>
          )}
        </For>
      </div>
      <Show when={error()}>{(message) => <p class="text-rust-ink" role="alert">{message()}</p>}</Show>
    </div>
  )
}
