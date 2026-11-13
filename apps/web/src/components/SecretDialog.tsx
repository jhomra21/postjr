import { createEffect, createSignal, Show } from "solid-js"
import { Button } from "../ui/button.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx"

/** A secret the server shows once (an API key, a webhook signing secret): copy it here, and it is cleared when the dialog closes. */
export const SecretDialog = (props: { title: string; testid: string; secret: string | null; onClose: () => void }) => {
  const [copied, setCopied] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  createEffect(
    () => props.secret,
    () => {
      setCopied(false)
    },
  )

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.secret ?? "")
      setFailed(false)
      setCopied(true)
    } catch {
      setFailed(true)
    }
  }

  return (
    <Dialog open={props.secret !== null} onOpenChange={(open) => open || props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>Copy it now. It is not shown again.</DialogDescription>
        </DialogHeader>
        <code class="t-body rounded-field bg-moss-soft p-3 break-all" data-testid={props.testid}>{props.secret}</code>
        <Show when={failed()}>
          <p class="t-meta text-rust-ink" role="alert">Could not copy. Select the text and copy it by hand.</p>
        </Show>
        <DialogFooter>
          <Button variant="secondary" onClick={copy}>{copied() ? "Copied" : "Copy"}</Button>
          <DialogClose>Done</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
