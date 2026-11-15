import { MAX_WEBHOOKS, WEBHOOK_DISABLE_AFTER, WEBHOOK_EVENTS, type WebhookEndpoint } from "@postjr/domain/api"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getWebhooks } from "../api.ts"
import { formatDateTime } from "../format.ts"
import { field, useAction } from "../form.ts"
import { Badge } from "../ui/badge.tsx"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"
import { SecretDialog } from "./SecretDialog.tsx"
import { SettingRow, SettingsCard } from "./SettingsCard.tsx"

/** A row shows this much of an address (the whole one is in its title and in the delete dialog); an address can be 2,048 characters. */
const URL_SHOWN = 60

const lastDelivery = (w: WebhookEndpoint) =>
  w.lastAttemptAt === null ? "No delivery yet" : `Last attempt ${formatDateTime(w.lastAttemptAt)}${w.lastStatus === null ? "" : ` · HTTP ${w.lastStatus}`}`

const WebhookRow = (props: { readonly webhook: WebhookEndpoint }) => {
  const { busy, error, run } = useAction()
  const [tested, setTested] = createSignal<string | null>(null)
  const w = () => props.webhook
  const disabled = () => w().status === "disabled"
  const failing = () => !disabled() && w().lastError !== null

  return (
    <li data-testid="webhook" data-status={w().status}>
      <SettingRow
        label={<span class="wrap-anywhere" data-testid="webhook-url" title={w().url}>{w().url.length > URL_SHOWN ? `${w().url.slice(0, URL_SHOWN)}…` : w().url}</span>}
        help={<><code>{w().secretHint}…</code> · {lastDelivery(w())}</>}
      >
        <div class="space-y-2">
          <Show when={w().notSent > 0}>
            <p class="t-meta text-muted-foreground" data-testid="webhook-not-sent">
              {w().notSent} {w().notSent === 1 ? "event" : "events"} in the last 7 days {w().notSent === 1 ? "was" : "were"} not sent while this endpoint was disabled.
            </p>
          </Show>
          <Show when={disabled() || failing()}>
            <div class="space-y-1">
              <Badge variant="ochre">{disabled() ? "Disabled" : "Failing"}</Badge>
              <p class="rounded-field bg-ochre-soft p-2 t-meta text-ochre-ink wrap-anywhere" role="status" data-testid="webhook-problem">
                {disabled() ? (w().disabledReason ?? "This endpoint is turned off.") : `${w().lastError} ${w().failures > 0 ? `${w().failures} of ${WEBHOOK_DISABLE_AFTER} deliveries in a row have failed.` : "PostJr will try again."}`}
              </p>
            </div>
          </Show>
          <div class="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              class="max-md:h-11"
              disabled={busy()}
              aria-label={`Send test event to ${w().url}`}
              onClick={() =>
                void run(async () => {
                  setTested(null)
                  const result = await api.testWebhook(w().id)
                  setTested(result.ok ? `Test event accepted (HTTP ${result.status}).` : `Test event failed. ${result.error}`)
                })}
            >
              Send test event
            </Button>
            <Dialog>
              <DialogTrigger class={buttonVariants({ variant: "destructive", size: "sm", class: "max-md:h-11 md:ml-auto" })} disabled={busy()} aria-label={`Delete webhook ${w().url}`}>Delete</DialogTrigger>
              <DialogContent role="alertdialog" class="overflow-x-hidden">
                <DialogHeader>
                  <DialogTitle class="wrap-anywhere">Delete {w().url}?</DialogTitle>
                  <DialogDescription>It stops receiving events at once, and the ones still waiting to be sent are dropped.</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose variant="secondary">Keep</DialogClose>
                  <DialogClose variant="destructive" onClick={() => void run(() => api.deleteWebhook(w().id))}>Delete</DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
          <Show when={tested()}>{(m) => <p class="t-meta wrap-anywhere" role="status" data-testid="webhook-test-result">{m()}</p>}</Show>
          <Show when={error()}>{(m) => <p class="t-meta text-rust-ink" role="alert">{m()}</p>}</Show>
        </div>
      </SettingRow>
    </li>
  )
}

export const Webhooks = () => {
  const webhooks = createMemo(() => getWebhooks())
  const [created, setCreated] = createSignal<string | null>(null)
  const { busy, error, run } = useAction()
  const full = () => webhooks().length >= MAX_WEBHOOKS

  return (
    <SettingsCard
      id="webhooks"
      heading="webhooks-heading"
      title="Webhooks"
      help={<>Each endpoint gets a signed POST for {WEBHOOK_EVENTS.map((e, i) => <>{i > 0 ? ", " : ""}<code>{e}</code></>)}. Up to {MAX_WEBHOOKS} endpoints; one that fails {WEBHOOK_DISABLE_AFTER} deliveries in a row is disabled.</>}
    >
      <SecretDialog title="Signing secret" testid="new-webhook-secret" secret={created()} onClose={() => setCreated(null)} />
      <SettingRow label="Endpoint URL" help="An https address on a public host. Verify the PostJr-Signature header with the secret." for="webhook-url">
        <form
          class="flex gap-2 md:max-w-md"
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget

            if (await run(async () => setCreated((await api.createWebhook(field(form, "url"))).secret))) form.reset()
          }}
        >
          <Input id="webhook-url" name="url" type="url" placeholder="https://hooks.example.com/postjr" aria-label="Endpoint URL" required disabled={full()} />
          <Button class="shrink-0" type="submit" pending={busy()} disabled={full()}>Add endpoint</Button>
        </form>
        <Show when={full()}><p class="t-meta mt-2 text-muted-foreground" data-testid="webhooks-full">{MAX_WEBHOOKS} endpoints is the most. Delete one to add another.</p></Show>
        <Show when={error()}>{(m) => <p class="t-meta mt-2 text-rust-ink" role="alert">{m()}</p>}</Show>
      </SettingRow>
      <Show when={webhooks().length > 0}>
        <ul class="divide-y divide-rule">
          <For each={webhooks()} keyed={(w) => w.id}>{(w) => <WebhookRow webhook={w()} />}</For>
        </ul>
      </Show>
    </SettingsCard>
  )
}
