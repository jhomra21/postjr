import type { OAuthNetwork } from "@postjr/domain/api"
import { createMemo, createSignal, For, Loading, Show } from "solid-js"
import { api, messageOf } from "../api.ts"
import { NETWORK_LABELS } from "../format.ts"
import { useAction } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx"
import { ActionError } from "./Billing.tsx"

/**
 * After a network's consent page that reaches several destinations (a Slack
 * workspace's channels): the person ticks the ones that become accounts.
 * `done` runs when the dialog closes, chosen or not.
 */
export const ChooseChannels = (props: { network: typeof OAuthNetwork.Type; state: string; done: () => void }) => {
  const offer = createMemo(async () => {
    try {
      return { ok: true as const, found: await api.pendingChoice(props.network, props.state) }
    } catch (e) {
      return { ok: false as const, error: messageOf(e) }
    }
  })

  const [ticked, setTicked] = createSignal<ReadonlySet<string>>(new Set())
  const { busy, error, refused, run } = useAction()

  const toggle = (id: string) => setTicked((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])))

  const submit = async () => {
    const [first, ...rest] = [...ticked()]

    if (first !== undefined && (await run(() => api.chooseChannels(props.network, props.state, [first, ...rest])))) props.done()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && props.done()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Choose {NETWORK_LABELS[props.network]} channels</DialogTitle>
          <DialogDescription>Each channel you tick becomes one account. Private channels appear once you have invited the PostJr app to them.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Loading fallback={<p class="t-body text-muted-foreground">Loading channels…</p>}>
            <Show when={offer()} keyed>
              {(r) =>
                r.ok ? (
                  <fieldset class="space-y-2">
                    <legend class="label">{r.found.workspace}</legend>
                    <For each={r.found.channels} fallback={<p class="t-body text-muted-foreground">No channels yet. Invite the PostJr app to a channel with /invite @PostJr, then connect Slack again.</p>}>
                      {(c) => (
                        <label class="t-body flex items-center gap-2">
                          <input class="accent-primary" type="checkbox" checked={c.connected || ticked().has(c.id)} disabled={c.connected || busy()} onChange={() => toggle(c.id)} />
                          <span class="wrap-anywhere">#{c.name}</span>
                          <Show when={c.isPrivate}><span class="t-meta text-muted-foreground">private</span></Show>
                          <Show when={c.connected}><span class="t-meta text-muted-foreground">already connected</span></Show>
                        </label>
                      )}
                    </For>
                  </fieldset>
                ) : (
                  <p class="t-body text-rust-ink" role="alert">{r.error}</p>
                )
              }
            </Show>
          </Loading>
          <ActionError error={error()} refused={refused()} />
        </DialogBody>
        <DialogFooter>
          <DialogClose variant="secondary">Cancel</DialogClose>
          <Button type="button" pending={busy()} disabled={ticked().size === 0} onClick={() => void submit()}>
            Connect {ticked().size === 1 ? "channel" : "channels"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
