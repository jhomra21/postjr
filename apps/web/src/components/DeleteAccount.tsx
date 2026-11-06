import { derivePasswordKey } from "@j-post/domain/password"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getPublications } from "../api.ts"
import { isLive } from "./PublicationItem.tsx"
import { authClient } from "../session.ts"
import { field } from "../form.ts"

type Provider = "github" | "google"
const PROVIDER_LABELS: Record<Provider, string> = { github: "GitHub", google: "Google" }

/**
 * Deletes the account and everything in it. Posts already on the networks stay
 * there, and J-Post loses the credentials to remove them, so it offers deleting
 * them first. The server accepts the password, or a sign-in from the last ten
 * minutes (a passkey, GitHub or Google).
 */
export const DeleteAccount = (props: { email: string; providers: ReadonlySet<string> }) => {
  const published = createMemo(() => getPublications("published"))
  const live = () => published().filter(isLive)
  /** The server refuses to delete the account until these finish; live events refresh the list. */
  const deleting = () => published().filter((p) => p.deletion === "pending").length
  const [confirm, setConfirm] = createSignal("")
  const [busy, setBusy] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [needsSignIn, setNeedsSignIn] = createSignal(false)
  const hasPassword = () => props.providers.has("credential")
  const social = () => (["github", "google"] as const).filter((p) => props.providers.has(p))

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const removeLive = () =>
    run("Deleting posts from the networks…", async () => {
      for (const p of live()) await api.deletePublication(p.id)
    })

  /** Signs out locally once the server has deleted the account; the sign-in screen follows. */
  const remove = (password: string | null) =>
    run("Deleting your account…", async () => {
      const result = await authClient.deleteUser(password ? { password: await derivePasswordKey(password, props.email, location.origin) } : {})
      if (result.error) {
        if (result.error.code === "SIGN_IN_AGAIN") setNeedsSignIn(true)
        throw new Error(result.error.message ?? "The account was not deleted. Try again.")
      }
      location.assign("/")
    })

  const passkeyThenDelete = () =>
    run("Waiting for your passkey…", async () => {
      const signedIn = await authClient.signIn.passkey()
      if (signedIn.error) throw new Error(signedIn.error.message ?? "Passkey sign-in did not finish.")
      setBusy(null)
      await remove(null)
    })

  return (
    <section class="card space-y-4 border-red-200 p-4" aria-labelledby="delete-account-heading">
      <div>
        <h2 class="font-semibold text-red-800" id="delete-account-heading">Delete account</h2>
        <p class="text-sm text-stone-600">
          Deletes your J-Post account with its channels, posts, media and API keys. This cannot be undone.
        </p>
      </div>
      <Show when={live().length > 0}>
        <div class="space-y-2 rounded-md bg-amber-50 p-3 text-sm">
          <p>
            {live().length === 1 ? "1 post you published is" : `${live().length} posts you published are`} still on the networks. Deleting your
            account does not remove them, and afterwards J-Post cannot.
          </p>
          <button class="btn-secondary" type="button" disabled={busy() !== null} onClick={removeLive}>Delete them from the networks first</button>
        </div>
      </Show>
      <Show when={deleting() > 0}>
        <p class="text-sm text-stone-600" role="status">
          Deleting {deleting() === 1 ? "1 post" : `${deleting()} posts`} from the networks. You can delete your account once they are gone.
        </p>
      </Show>
      <form
        class="grid gap-3 sm:max-w-sm"
        onSubmit={(event) => {
          event.preventDefault()
          void remove(hasPassword() ? field(event.currentTarget, "password") : null)
        }}
      >
        <label class="text-sm">
          <span class="label">Type DELETE to confirm</span>
          <input class="input" name="confirm" autocomplete="off" value={confirm()} onInput={(e) => setConfirm(e.currentTarget.value)} disabled={busy() !== null} />
        </label>
        <Show when={hasPassword()}>
          <label class="text-sm">
            <span class="label">Password</span>
            <input class="input" name="password" type="password" autocomplete="current-password" required disabled={busy() !== null} />
          </label>
        </Show>
        <Show when={busy()}>{(label) => <p class="text-sm text-stone-600" role="status">{label()}</p>}</Show>
        <Show when={error()}>{(message) => <p class="text-sm text-red-700" role="alert">{message()}</p>}</Show>
        <Show when={needsSignIn() && confirm() === "DELETE"}>
          <div class="flex flex-wrap gap-2">
            <button class="btn-secondary" type="button" disabled={busy() !== null} onClick={passkeyThenDelete}>Confirm with a passkey</button>
            <For each={social()}>
              {(provider) => (
                <button class="btn-secondary" type="button" disabled={busy() !== null}
                  onClick={() => authClient.signIn.social({ provider, callbackURL: "/settings" })}>
                  Sign in again with {PROVIDER_LABELS[provider]}
                </button>
              )}
            </For>
          </div>
        </Show>
        <button class="btn-danger justify-self-start" type="submit" disabled={busy() !== null || deleting() > 0 || confirm() !== "DELETE"}>Delete account</button>
      </form>
    </section>
  )
}
