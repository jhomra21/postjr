import { createMemo, createSignal, For, Show } from "solid-js"
import { authClient } from "../session.ts"
import { formatAgo, formatDayMonth } from "../format.ts"
import { getConnectedAgents } from "../api.ts"
import { refresh } from "../freshness.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog.tsx"

const UNUSED_AFTER_MS = 30 * 24 * 60 * 60 * 1000
const APPROVAL_GRACE_MS = 24 * 60 * 60 * 1000

const approvedLabel = (at: number) => formatDayMonth(new Date(at))
const usageLabel = (at: number | null) => at === null ? "Never used" : `Last used ${formatAgo(at)}`

const consentDates = (app: { approvedAt: number; lastUsedAt: number | null }) =>
  `Approved ${approvedLabel(app.approvedAt)} · ${usageLabel(app.lastUsedAt)}`

const hostOf = (uri: string | null) => {
  if (!uri) return null

  try {
    return new URL(uri).host
  } catch {
    return null
  }
}

export const ConnectedAgents = () => {
  const [revision, setRevision] = createSignal(0)
  /** The app being revoked: its own button waits, and no second revoke starts meanwhile. */
  const [revoking, setRevoking] = createSignal<string | null>(null)
  const [bulkRevoking, setBulkRevoking] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const apps = createMemo(() => {
    revision()

    return getConnectedAgents()
  })

  const unused = () => apps().filter((app) => app.lastUsedAt === null
    ? Date.now() - app.approvedAt >= APPROVAL_GRACE_MS
    : Date.now() - app.lastUsedAt >= UNUSED_AFTER_MS)

  const revoke = async (id: string) => {
    if (revoking() !== null || bulkRevoking()) return
    setRevoking(id)
    setError(null)

    try {
      const result = await authClient.oauth2.deleteConsent({ id })

      if (result.error) setError(result.error.message ?? "Could not revoke access. Try again.")
      else {
        refresh(["connected-agents"])
        setRevision((value) => value + 1)
      }
    } catch {
      setError("Could not revoke access. Check your connection and try again.")
    } finally {
      setRevoking(null)
    }
  }

  const revokeUnused = async () => {
    if (bulkRevoking() || revoking() !== null) return
    const ids = unused().map((app) => app.id)
    setBulkRevoking(true)
    setError(null)

    try {
      const results = await Promise.all(ids.map((id) => authClient.oauth2.deleteConsent({ id }).catch(() => null)))

      if (results.some((result) => result === null || result.error)) {
        setError("Some access could not be revoked. Try again.")
      }

      refresh(["connected-agents"])
      setRevision((value) => value + 1)
    } catch {
      setError("Could not revoke all unused access. Check your connection and try again.")
      refresh(["connected-agents"])
      setRevision((value) => value + 1)
    } finally {
      setBulkRevoking(false)
    }
  }

  return (
    <section class={[cardClass, "space-y-4 p-4"]} aria-labelledby="agents-heading">
      <div><h2 class="font-semibold" id="agents-heading">Connected agent apps</h2>
        <p class="t-meta text-muted-foreground">Apps you approved through MCP. Revoking stops their access and refresh tokens immediately.</p></div>
      <Show when={unused().length > 0}>
        <Dialog>
          <DialogTrigger
            class={buttonVariants({ variant: "ghost", size: "sm" })}
            disabled={revoking() !== null || bulkRevoking()}
          >
            Revoke {unused().length} unused
          </DialogTrigger>
          <DialogContent role="alertdialog">
            <DialogHeader>
              <DialogTitle>Revoke {unused().length} unused apps?</DialogTitle>
              <DialogDescription>These apps have not been used recently. Their access and refresh tokens will stop working immediately.</DialogDescription>
            </DialogHeader>
            <ul class="max-h-48 space-y-2 overflow-y-auto t-meta">
              <For each={unused()}>{(app) => <li class="wrap-anywhere">{app.name} · {consentDates(app)}</li>}</For>
            </ul>
            <DialogFooter>
              <DialogClose variant="secondary">Keep access</DialogClose>
              <DialogClose variant="destructive" pending={bulkRevoking()} onClick={() => void revokeUnused()}>Revoke {unused().length}</DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Show>
      <Show when={error()}>{(message) => <p role="alert" class="t-meta text-rust-ink">{message()}</p>}</Show>
      <ul class="divide-y divide-rule">
        <For each={apps()} fallback={<li class="t-meta text-muted-foreground">No connected agent apps.</li>}>
          {(app) => {
            const host = hostOf(app.uri)

            return <li
              class="flex items-start gap-3 py-2"
              data-testid="connected-agent"
              data-agent-id={app.id}
              data-last-used-at={app.lastUsedAt ?? ""}
              data-approved-at={app.approvedAt}
            >
              <span class="min-w-0 flex-1 break-words">
                <span class="block font-medium">{app.name}</span>
                <span class="block t-meta text-muted-foreground">{consentDates(app)}</span>
                <Show when={app.softwareVersion || host}>
                  <span class="block t-meta text-muted-foreground">
                    {[app.softwareVersion, host].filter(Boolean).join(" · ")}
                  </span>
                </Show>
              </span>
              <Button
                variant="destructive"
                class="shrink-0"
                pending={revoking() === app.id}
                disabled={revoking() !== null || bulkRevoking()}
                aria-label={`Revoke ${app.name}, ${consentDates(app)}`}
                onClick={() => revoke(app.id)}
              >
                Revoke
              </Button>
            </li>
          }}
        </For>
      </ul>
    </section>
  )
}
