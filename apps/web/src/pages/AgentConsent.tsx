import { createMemo, createSignal, Show } from "solid-js"
import { Schema } from "effect"
import { FerryMark } from "../components/Marks.tsx"
import { authClient } from "../session.ts"
import { Button } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"

const Details = Schema.Struct({ clientName: Schema.String, redirectHost: Schema.String, workspaceName: Schema.String, workspaceId: Schema.String })

/** Same quiet, single-column surface as sign-in; no app navigation during approval. */
export const AgentConsent = () => {
  const details = createMemo(async () => {
    const response = await fetch(`/api/agent-consent${location.search}`)

    if (!response.ok) return null

    return Schema.decodeUnknownSync(Details)(await response.json())
  })

  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const decide = async (accept: boolean) => {
    setBusy(true)
    setError(null)

    try {
      const result = await authClient.oauth2.consent({ accept })

      if (result.error) setError(result.error.message ?? "The connection did not finish. Start again from your agent.")
    } catch {
      setError("The connection did not finish. Check your connection and try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <main class="mx-auto mt-16 max-w-sm px-4 md:mt-24">
      <div class="mb-1 flex items-center gap-2.5"><FerryMark size={30} /><h1 class="title">Connect an agent</h1></div>
      <p class="mb-6 text-sm text-muted-foreground">Choose who can work in your J-Post workspace.</p>
      <Show when={details()} fallback={<p role="alert" class="text-sm text-destructive">This connection request changed or expired. Start again from your agent.</p>}>
        {(d) => <section class={[cardClass, "space-y-4 p-5"]}>
          <p class="break-words text-sm"><strong>{d().clientName}</strong> wants access to <strong>{d().workspaceName}</strong>.</p>
          <p class="break-words text-sm text-muted-foreground">The client name is supplied by the app. You will return to <strong>{d().redirectHost}</strong>.</p>
          <p class="text-sm">It can read your connected accounts and posts, draft, schedule, publish, and delete posts. It cannot manage API keys or your sign-in.</p>
          <p class="text-sm text-muted-foreground">Access continues while you are away. Revoke it at any time in Settings.</p>
          <Show when={error()}>{(message) => <p role="alert" class="text-sm text-destructive">{message()}</p>}</Show>
          <div class="flex gap-2">
            <Button class="flex-1" variant="secondary" disabled={busy()} onClick={() => decide(false)}>Deny</Button>
            <Button class="flex-1" disabled={busy()} onClick={() => decide(true)}>{busy() ? "Please wait…" : "Approve"}</Button>
          </div>
        </section>}
      </Show>
    </main>
  )
}
