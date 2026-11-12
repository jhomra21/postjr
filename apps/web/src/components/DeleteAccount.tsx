import { derivePasswordKey } from "@j-post/domain/password"
import { createMemo, createSignal, Show } from "solid-js"
import { api, getAllPublications, messageOf } from "../api.ts"
import { NETWORK_LABELS } from "../format.ts"
import { isLive, isMarkable } from "./PublicationItem.tsx"
import { SignInAgain } from "./SignInAgain.tsx"
import { authClient } from "../session.ts"
import { field } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import { SettingRow, SettingsCard } from "./SettingsCard.tsx"

/**
 * Deletes the account and everything in it. Posts already on the networks stay
 * there, and J-Post loses the credentials to remove them, so it offers deleting
 * them first. The server accepts the password, or a sign-in from the last ten
 * minutes (a passkey, GitHub or Google).
 */
export const DeleteAccount = (props: { email: string; providers: ReadonlySet<string> }) => {
  const published = createMemo(() => getAllPublications("published"))
  const live = () => published().filter(isLive)
  /** Copies on networks that cannot delete through an app (TikTok): only the owner can remove them, on the network. */
  const stranded = () => published().filter(isMarkable)
  /** The server refuses to delete the account until these finish; live events refresh the list. */
  const deleting = () => published().filter((p) => p.deletion === "pending").length
  const [confirm, setConfirm] = createSignal("")
  const [busy, setBusy] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [needsSignIn, setNeedsSignIn] = createSignal(false)
  const hasPassword = () => props.providers.has("credential")
  /** Why the button is off, written next to it. */
  const blocked = () => (deleting() > 0 ? "Posts are still being deleted." : confirm() !== "DELETE" ? "Type DELETE to enable." : null)

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label)
    setError(null)

    try {
      await work()
    } catch (e) {
      setError(messageOf(e))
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

  return (
    <SettingsCard danger heading="delete-account-heading" title="Delete account" help="Deletes your J-Post account with its channels, posts, media and API keys. This cannot be undone.">
      <Show when={live().length > 0}>
        <div class="t-meta my-3 space-y-2 rounded-field bg-notice p-3">
          <p>
            {live().length === 1 ? "1 post you published is" : `${live().length} posts you published are`} still on the networks. Deleting your
            account does not remove them, and afterwards J-Post cannot.
          </p>
          <Button variant="secondary" type="button" disabled={busy() !== null} onClick={removeLive}>Delete them from the networks first</Button>
        </div>
      </Show>
      <Show when={stranded().length > 0}>
        <p class="t-meta my-3 rounded-field bg-notice p-3">
          {stranded().length === 1 ? "1 post stays" : `${stranded().length} posts stay`} on {[...new Set(stranded().map((p) => NETWORK_LABELS[p.network]))].join(" and ")} after
          you delete your account: those networks do not let apps delete posts. Delete {stranded().length === 1 ? "it" : "them"} there first.
        </p>
      </Show>
      <Show when={deleting() > 0}>
        <p class="t-meta my-3 text-muted-foreground" role="status">
          Deleting {deleting() === 1 ? "1 post" : `${deleting()} posts`} from the networks. You can delete your account once they are gone.
        </p>
      </Show>
      <form
        class="divide-y divide-rust-line"
        onSubmit={(event) => {
          event.preventDefault()
          void remove(hasPassword() ? field(event.currentTarget, "password") : null)
        }}
      >
        <SettingRow label="Type DELETE to confirm" for="delete-confirm">
          <Input id="delete-confirm" class="md:max-w-sm" name="confirm" autocomplete="off" value={confirm()} onInput={(e) => setConfirm(e.currentTarget.value)} disabled={busy() !== null} />
        </SettingRow>
        <Show when={hasPassword()}>
          <SettingRow label="Password" for="delete-password">
            <Input id="delete-password" class="md:max-w-sm" name="password" type="password" autocomplete="current-password" required disabled={busy() !== null} />
          </SettingRow>
        </Show>
        <div class="space-y-3 py-3">
          <Show when={busy()}>{(label) => <p class="t-meta text-muted-foreground" role="status">{label()}</p>}</Show>
          <Show when={error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
          <Show when={needsSignIn() && confirm() === "DELETE"}>
            <SignInAgain email={props.email} providers={props.providers} returnTo="/settings?section=delete" then={() => remove(null)} />
          </Show>
          <div class="flex items-center justify-end gap-3">
            <Show when={blocked()}>{(why) => <p class="t-meta text-muted-foreground" id="delete-why">{why()}</p>}</Show>
            <Button variant="destructive" type="submit" disabled={busy() !== null || blocked() !== null} aria-describedby={blocked() ? "delete-why" : undefined}>Delete account</Button>
          </div>
        </div>
      </form>
    </SettingsCard>
  )
}
