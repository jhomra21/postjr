import { Array as Arr } from "effect"
import { createMemo, createSignal, Errored, For, Loading, Show } from "solid-js"
import { api } from "../api.ts"
import { useAction } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx"
import { ActionError } from "./Billing.tsx"

/**
 * After the PostJr bot is added to a Discord server, the owner chooses which of its channels become accounts. `pick` is the
 * `discordPick` the callback put in the address; it names the server for ten minutes.
 */
export const DiscordChannels = (props: { pick: string; onClose: () => void }) => {
  const choices = createMemo(() => api.discordChannels(props.pick))
  const [chosen, setChosen] = createSignal<ReadonlySet<string>>(new Set())
  const { busy, error, refused, run } = useAction()

  const toggle = (id: string) => setChosen((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])))

  const save = async () => {
    const ids = [...chosen()]

    if (Arr.isReadonlyArrayNonEmpty(ids) && (await run(() => api.connectDiscord(props.pick, ids)))) props.onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Choose Discord channels</DialogTitle>
          <DialogDescription>Each channel you choose becomes its own account. PostJr posts there as its bot.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Errored fallback={<p class="t-body text-rust-ink" role="alert">PostJr could not read the server's channels. Close this and add the bot again.</p>}>
            <Loading fallback={<p class="t-body text-muted-foreground">Reading the server's channels…</p>}>
              <fieldset class="grid gap-1" data-testid="discord-channels">
                <legend class="t-task mb-1 wrap-anywhere">{choices().server}</legend>
                <Show when={choices().channels.length > 0} fallback={<p class="t-body text-muted-foreground">The bot cannot see a text channel here. Give it View Channel in Discord, then add it again.</p>}>
                  <For each={choices().channels}>
                    {(c) => (
                      <label class="t-body flex items-center gap-2 py-1">
                        <input class="accent-primary" type="checkbox" checked={c.added || chosen().has(c.id)} disabled={c.added || busy()} onChange={() => toggle(c.id)} />
                        <span class="min-w-0 wrap-anywhere">#{c.name}</span>
                        <Show when={c.added}><span class="t-meta ml-auto text-muted-foreground">Connected</span></Show>
                      </label>
                    )}
                  </For>
                </Show>
              </fieldset>
            </Loading>
          </Errored>
          <ActionError error={error()} refused={refused()} />
        </DialogBody>
        <DialogFooter>
          <DialogClose variant="secondary">Cancel</DialogClose>
          <Button type="button" pending={busy()} disabled={chosen().size === 0} onClick={save}>Connect {chosen().size > 1 ? `${chosen().size} channels` : "channel"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
