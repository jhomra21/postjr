import { createMemo, createSignal, For, Show } from "solid-js"
import { authClient } from "../session.ts"
import { Button } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"

export const ConnectedAgents = () => {
  const [revision, setRevision] = createSignal(0)
  /** The app being revoked: its own button waits, and no second revoke starts meanwhile. */
  const [revoking, setRevoking] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)

  const apps = createMemo(async () => {
    revision()
    const result = await authClient.oauth2.getConsents()

    if (result.error) throw new Error(result.error.message ?? "Could not load connected agents.")

    return Promise.all((result.data ?? []).map(async (consent) => {
      // A lookup that cannot answer names its app "Unnamed agent"; it must not take the whole list down with it.
      const client = await authClient.oauth2.publicClient({ query: { client_id: consent.clientId } }).catch(() => null)

      return { id: consent.id, name: client?.data?.client_name || "Unnamed agent" }
    }))
  })

  const revoke = async (id: string) => {
    if (revoking() !== null) return
    setRevoking(id)
    setError(null)

    try {
      const result = await authClient.oauth2.deleteConsent({ id })

      if (result.error) setError(result.error.message ?? "Could not revoke access. Try again.")
      else setRevision((value) => value + 1)
    } catch {
      setError("Could not revoke access. Check your connection and try again.")
    } finally {
      setRevoking(null)
    }
  }

  return (
    <section class={[cardClass, "space-y-4 p-4"]} aria-labelledby="agents-heading">
      <div><h2 class="font-semibold" id="agents-heading">Connected agent apps</h2>
        <p class="t-meta text-muted-foreground">Apps you approved through MCP. Revoking stops their access and refresh tokens immediately.</p></div>
      <Show when={error()}>{(message) => <p role="alert" class="t-meta text-rust-ink">{message()}</p>}</Show>
      <ul class="divide-y divide-rule t-meta">
        <For each={apps()} fallback={<li class="text-muted-foreground">No connected agent apps.</li>}>
          {(app) => <li class="flex items-center gap-3 py-2">
            <span class="min-w-0 break-words font-medium">{app.name}</span>
            <Button variant="destructive" class="ml-auto shrink-0" pending={revoking() === app.id} disabled={revoking() !== null} aria-label={`Revoke ${app.name}`} onClick={() => revoke(app.id)}>Revoke</Button>
          </li>}
        </For>
      </ul>
    </section>
  )
}
