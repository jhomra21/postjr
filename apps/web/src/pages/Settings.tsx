import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { api, getApiKeys, getMe } from "../api.ts"
import { formatDateTime } from "../format.ts"
import { authClient } from "../session.ts"

const Passkeys = () => {
  const [list, setList] = createSignal(authClient.useListPasskeys.get())
  onCleanup(authClient.useListPasskeys.subscribe((value) => setList(() => value)))
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const change = async (run: () => Promise<{ error: { message?: string } | null }>) => {
    setBusy(true)
    setError(null)
    try {
      const result = await run()
      if (result.error) setError(result.error.message ?? "Passkey update failed. Try again.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey update failed. Try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section class="card space-y-4 p-4" aria-labelledby="passkeys-heading">
      <div>
        <h2 class="font-semibold" id="passkeys-heading">Passkeys</h2>
        <p class="text-sm text-stone-600">Sign in with your device's fingerprint, face recognition, or security key.</p>
      </div>
      <form class="flex flex-wrap gap-2" onSubmit={async (event) => {
        event.preventDefault()
        const form = event.currentTarget
        const name = String(new FormData(form).get("name")).trim()
        await change(() => authClient.passkey.addPasskey({ name }))
        if (!error()) form.reset()
      }}>
        <input class="input min-w-0 flex-1" name="name" aria-label="Passkey name" placeholder="Passkey name, e.g. laptop" required disabled={busy()} />
        <button class="btn-primary" type="submit" disabled={busy() || list().isPending}>{busy() ? "Please wait…" : "Add a passkey"}</button>
      </form>
      <Show when={error() || list().error?.message}>
        {(message) => <p class="text-sm text-red-700" role="alert">{message()}</p>}
      </Show>
      <Show when={!list().isPending} fallback={<p class="text-sm text-stone-600" role="status">Loading passkeys…</p>}>
        <ul class="divide-y divide-stone-200 text-sm">
          <For each={list().data ?? []} fallback={!list().error && <li class="text-stone-600">No passkeys yet.</li>}>
            {(key) => (
              <li class="flex flex-wrap items-center gap-3 py-2">
                <span class="min-w-0 break-words font-medium">{key.name || "Passkey"}</span>
                <Show when={key.createdAt}><span class="text-stone-500">Created {formatDateTime(new Date(key.createdAt!).getTime())}</span></Show>
                <button class="btn-danger ml-auto" type="button" disabled={busy()} aria-label={`Delete passkey ${key.name || "Passkey"}`}
                  onClick={() => change(() => authClient.passkey.deletePasskey({ id: key.id }))}>Delete</button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}

export const Settings = () => {
  const me = createMemo(() => getMe())
  const keys = createMemo(() => getApiKeys())
  const [created, setCreated] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)

  return (
    <div class="space-y-8">
      <h1 class="text-xl font-semibold">Settings</h1>
      <section class="card p-4 text-sm">
        <h2 class="mb-2 font-semibold">Account</h2>
        <p>{me().name} · {me().email}</p>
      </section>

      <Passkeys />

      <section class="card space-y-4 p-4">
        <div>
          <h2 class="font-semibold">API keys</h2>
          <p class="text-sm text-stone-600">
            Send a key as <code>Authorization: Bearer &lt;key&gt;</code> to <code>/v1</code> or to the MCP server at <code>/mcp</code>.
          </p>
        </div>
        <form
          class="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget
            setError(null)
            try {
              const key = await api.createKey(String(new FormData(form).get("name")))
              setCreated(key.key)
              form.reset()
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err))
            }
          }}
        >
          <input class="input" name="name" placeholder="Key name, e.g. laptop agent" aria-label="Key name" required />
          <button class="btn-primary shrink-0" type="submit">Create key</button>
        </form>
        <Show when={created()}>
          {(key) => (
            <div class="rounded-md bg-emerald-50 p-3 text-sm">
              <p class="mb-1 font-medium">Copy this key now. It is not shown again.</p>
              <code class="break-all" data-testid="new-api-key">{key()}</code>
            </div>
          )}
        </Show>
        <Show when={error()}>{(m) => <p class="text-sm text-red-700" role="alert">{m()}</p>}</Show>
        <ul class="divide-y divide-stone-200 text-sm">
          <For each={keys()}>
            {(k) => (
              <li class="flex items-center gap-3 py-2">
                <span class="font-medium">{k.name}</span>
                <code class="text-stone-500">{k.prefix}…</code>
                <span class="text-stone-500">{k.lastUsedAt ? `used ${formatDateTime(k.lastUsedAt)}` : "never used"}</span>
                <button class="btn-danger ml-auto" type="button" onClick={() => void api.revokeKey(k.id)}>Revoke</button>
              </li>
            )}
          </For>
        </ul>
      </section>
    </div>
  )
}
