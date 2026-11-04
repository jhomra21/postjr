import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getApiKeys, getMe } from "../api.ts"
import { formatDateTime } from "../format.ts"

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
