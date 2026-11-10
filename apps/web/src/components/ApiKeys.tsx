import type { ApiKey } from "@j-post/domain/api"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { api, getApiKeys } from "../api.ts"
import { formatDateTime } from "../format.ts"
import { field, useAction } from "../form.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"

/** The secret is shown once, here, and cleared when the dialog closes: the server cannot show it again. */
const NewKey = (props: { secret: string | null; onClose: () => void }) => {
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
          <DialogTitle>New API key</DialogTitle>
          <DialogDescription>Copy it now. It is not shown again.</DialogDescription>
        </DialogHeader>
        <code class="rounded-field bg-moss-soft p-3 text-sm break-all" data-testid="new-api-key">{props.secret}</code>
        <Show when={failed()}>
          <p class="text-sm text-destructive" role="alert">Could not copy. Select the key and copy it by hand.</p>
        </Show>
        <DialogFooter>
          <Button variant="secondary" onClick={copy}>{copied() ? "Copied" : "Copy"}</Button>
          <DialogClose>Done</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const KeyRow = (props: { apiKey: ApiKey }) => {
  const { busy, error, run } = useAction()
  const k = () => props.apiKey

  return (
    <li class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <span class="min-w-0 font-medium wrap-anywhere">{k().name}</span>
      <code class="text-muted-foreground">{k().prefix}…</code>
      <span class="text-muted-foreground">{k().lastUsedAt ? `used ${formatDateTime(k().lastUsedAt!)}` : "never used"}</span>
      <Dialog>
        <DialogTrigger class={buttonVariants({ variant: "destructive", class: "ml-auto shrink-0" })} disabled={busy()} aria-label={`Revoke key ${k().name}`}>Revoke</DialogTrigger>
        <DialogContent role="alertdialog" class="overflow-x-hidden">
          <DialogHeader>
            <DialogTitle class="wrap-anywhere">Revoke {k().name}?</DialogTitle>
            <DialogDescription>Anything using this key stops working at once.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose variant="secondary">Keep</DialogClose>
            <DialogClose variant="destructive" onClick={() => void run(() => api.revokeKey(k().id))}>Revoke</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Show when={error()}>{(m) => <p class="w-full text-destructive" role="alert">{m()}</p>}</Show>
    </li>
  )
}

export const ApiKeys = () => {
  const keys = createMemo(() => getApiKeys())
  const [created, setCreated] = createSignal<string | null>(null)
  const { busy, error, run } = useAction()

  return (
    <section id="api-keys" class={[cardClass, "scroll-mt-4 space-y-4 p-4"]}>
      <div>
        <h2 class="font-semibold">API keys</h2>
        <p class="text-sm text-muted-foreground">
          Send a key as <code>Authorization: Bearer &lt;key&gt;</code> to <code>/v1</code> or to the MCP server at <code>/mcp</code>.
        </p>
      </div>
      <form
        class="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget

          if (await run(async () => setCreated((await api.createKey(field(form, "name"))).key))) form.reset()
        }}
      >
        <Input name="name" placeholder="Key name, e.g. laptop agent" aria-label="Key name" required />
        <Button class="shrink-0" type="submit" disabled={busy()}>{busy() ? "Creating…" : "Create key"}</Button>
      </form>
      <NewKey secret={created()} onClose={() => setCreated(null)} />
      <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert">{m()}</p>}</Show>
      <ul class="divide-y divide-rule text-sm">
        <For each={keys()}>{(k) => <KeyRow apiKey={k} />}</For>
      </ul>
    </section>
  )
}
