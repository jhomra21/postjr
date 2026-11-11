import type { ApiKey } from "@j-post/domain/api"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { api, getApiKeys } from "../api.ts"
import { formatDateTime } from "../format.ts"
import { field, useAction } from "../form.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"
import { SettingRow, SettingsCard } from "./SettingsCard.tsx"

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
        <code class="t-body rounded-field bg-moss-soft p-3 break-all" data-testid="new-api-key">{props.secret}</code>
        <Show when={failed()}>
          <p class="t-meta text-rust-ink" role="alert">Could not copy. Select the key and copy it by hand.</p>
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
    <li>
      <SettingRow label={k().name} help={<><code>{k().prefix}…</code> · {k().lastUsedAt ? `used ${formatDateTime(k().lastUsedAt!)}` : "never used"}</>}>
      <div class="flex justify-end">
      <Dialog>
        <DialogTrigger class={buttonVariants({ variant: "destructive", class: "shrink-0" })} disabled={busy()} aria-label={`Revoke key ${k().name}`}>Revoke</DialogTrigger>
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
      </div>
      <Show when={error()}>{(m) => <p class="t-meta mt-2 text-right text-rust-ink" role="alert">{m()}</p>}</Show>
      </SettingRow>
    </li>
  )
}

export const ApiKeys = () => {
  const keys = createMemo(() => getApiKeys())
  const [created, setCreated] = createSignal<string | null>(null)
  const { busy, error, run } = useAction()

  return (
    <SettingsCard
      id="api-keys"
      heading="api-keys-heading"
      title="API keys"
      help={<>Send a key as <code>Authorization: Bearer &lt;key&gt;</code> to <code>/v1</code> or to the MCP server at <code>/mcp</code>.</>}
    >
      <NewKey secret={created()} onClose={() => setCreated(null)} />
      <SettingRow label="Key name" help="Tells this key apart, such as the agent that uses it." for="api-key-name">
        <form
          class="flex gap-2 md:max-w-md"
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget

            if (await run(async () => setCreated((await api.createKey(field(form, "name"))).key))) form.reset()
          }}
        >
          <Input id="api-key-name" name="name" placeholder="Key name" aria-label="Key name" required />
          <Button class="shrink-0" type="submit" disabled={busy()}>{busy() ? "Creating…" : "Create key"}</Button>
        </form>
        <Show when={error()}>{(m) => <p class="t-meta mt-2 text-rust-ink" role="alert">{m()}</p>}</Show>
      </SettingRow>
      <Show when={keys().length > 0}>
        <ul class="divide-y divide-rule">
          <For each={keys()}>{(k) => <KeyRow apiKey={k} />}</For>
        </ul>
      </Show>
    </SettingsCard>
  )
}
