import { derivePasswordKey } from "@postjr/domain/password"
import { createMemo, createSignal, Show } from "solid-js"
import { api, getAllPublications, messageOf } from "../api.ts"
import { NETWORK_LABELS } from "../format.ts"
import { isLive, isMarkable } from "./DeletePost.tsx"
import { SignInAgain } from "./SignInAgain.tsx"
import { authClient } from "../session.ts"
import { field, onPageRestored } from "../form.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"

/**
 * Deletes the account and everything in it. Posts already on the networks stay
 * there, and PostJr loses the credentials to remove them, so it offers deleting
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
  const [open, setOpen] = createSignal(false)
  const [confirm, setConfirm] = createSignal("")
  const [busy, setBusy] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [needsSignIn, setNeedsSignIn] = createSignal(false)
  const hasPassword = () => props.providers.has("credential")
  /** Why the button is off, written next to it. */
  const blocked = () => (deleting() > 0 ? "Posts are still being deleted." : confirm() !== "DELETE" ? "Type DELETE to enable." : null)

  /** `leaving` is for the call that ends by leaving the page: the dialog stays busy after it succeeds, until the browser is gone. */
  const run = async (label: string, work: () => Promise<void>, leaving = false) => {
    let ok = false
    setBusy(label)
    setError(null)

    try {
      await work()
      ok = true
    } catch (e) {
      setError(messageOf(e))
    } finally {
      if (!(leaving && ok)) setBusy(null)
    }
  }

  onPageRestored(() => setBusy(null))

  /** Every copy is tried, so one the network refuses does not keep the rest from going. */
  const removeLive = () =>
    run("Deleting posts from the networks…", async () => {
      const copies = live()
      const refusals: Array<string> = []

      for (const p of copies) {
        try {
          await api.deletePublication(p.id)
        } catch (e) {
          refusals.push(messageOf(e))
        }
      }

      if (refusals.length > 0) throw new Error(`${refusals.length} of ${copies.length} posts could not be deleted from the networks. ${refusals[0]}`)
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
    }, true)

  /** Closing starts the next opening clean: nothing typed or failed carries over. */
  const onOpenChange = (open: boolean) => {
    setOpen(open)

    if (open) return
    setConfirm("")
    setError(null)
    setNeedsSignIn(false)
  }

  return (
    <>
    {/* The heading's 16px of padding joins the stack's 16px gap: 32px from the routine settings above. */}
    <h3 class="t-head pt-4" id="danger-zone-heading">Danger zone</h3>
    <section id="danger-zone" class="card flex flex-wrap items-center justify-between gap-x-6 gap-y-3 scroll-mt-4" aria-labelledby="delete-account-heading">
      <div class="min-w-0 flex-1 basis-64">
        <h4 class="t-task" id="delete-account-heading">Delete account</h4>
        <p class="t-meta text-muted-foreground">Removes your accounts, posts, media and API keys for good.</p>
      </div>
      <Dialog open={open()} onOpenChange={onOpenChange}>
        <DialogTrigger class={buttonVariants({ variant: "destructive" })}>Delete account</DialogTrigger>
        <DialogContent role="alertdialog" class="overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>Delete your account?</DialogTitle>
            <DialogDescription>Deleting your account removes its channels, posts, media and API keys. This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Show when={live().length > 0}>
              <div class="t-meta space-y-2 rounded-field bg-notice p-3">
                <p>
                  {live().length === 1 ? "1 post you published is" : `${live().length} posts you published are`} still on the networks. Deleting your
                  account does not remove them, and afterwards PostJr cannot.
                </p>
                <Button variant="secondary" type="button" pending={busy() !== null} onClick={removeLive}>Delete them from the networks first</Button>
              </div>
            </Show>
            <Show when={stranded().length > 0}>
              <p class="t-meta rounded-field bg-notice p-3">
                {stranded().length === 1 ? "1 post stays" : `${stranded().length} posts stay`} on {[...new Set(stranded().map((p) => NETWORK_LABELS[p.network]))].join(" and ")} after
                you delete your account: those networks do not let apps delete posts. Delete {stranded().length === 1 ? "it" : "them"} there first.
              </p>
            </Show>
            <Show when={deleting() > 0}>
              <p class="t-meta text-muted-foreground" role="status">
                Deleting {deleting() === 1 ? "1 post" : `${deleting()} posts`} from the networks. You can delete your account once they are gone.
              </p>
            </Show>
            <form
              class="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                void remove(hasPassword() ? field(event.currentTarget, "password") : null)
              }}
            >
              <label class="block">
                <span class="label">Type DELETE to confirm</span>
                <Input name="confirm" autocomplete="off" value={confirm()} onInput={(e) => setConfirm(e.currentTarget.value)} disabled={busy() !== null} />
              </label>
              <Show when={hasPassword()}>
                <label class="block">
                  <span class="label">Password</span>
                  <Input name="password" type="password" autocomplete="current-password" required disabled={busy() !== null} />
                </label>
              </Show>
              <Show when={busy()}>{(label) => <p class="t-meta text-muted-foreground" role="status">{label()}</p>}</Show>
              <Show when={error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
              <Show when={needsSignIn() && confirm() === "DELETE"}>
                <SignInAgain email={props.email} providers={props.providers} returnTo="/settings" then={() => remove(null)} />
              </Show>
              <Show when={blocked()}>{(why) => <p class="t-meta text-muted-foreground" id="delete-why">{why()}</p>}</Show>
              <DialogFooter>
                <DialogClose variant="secondary" disabled={busy() !== null}>Keep my account</DialogClose>
                <Button variant="destructive" type="submit" pending={busy() !== null} disabled={blocked() !== null} aria-describedby={blocked() ? "delete-why" : undefined}>Delete account</Button>
              </DialogFooter>
            </form>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </section>
    </>
  )
}
