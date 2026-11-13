import type { Channel } from "@postjr/domain/api"
import { createMemo, For, Show } from "solid-js"
import { getChannels, getGroups } from "../api.ts"
import { distinctName, NETWORK_LABELS } from "../format.ts"
import { Badge } from "../ui/badge.tsx"
import { Account } from "./Account.tsx"

const AccountCard = (props: { readonly channel: Channel }) => (
  <li class="card-surface p-3" data-testid="board-account" data-status={props.channel.status}>
    <Account channel={props.channel} size="md">
      <p class="t-task truncate" title={distinctName(props.channel) ?? props.channel.handle}>{distinctName(props.channel) ?? props.channel.handle}</p>
      <p class="t-meta truncate text-muted-foreground" title={props.channel.handle}>{distinctName(props.channel) ? `${props.channel.handle} · ` : ""}{NETWORK_LABELS[props.channel.network]}</p>
      <Show when={props.channel.status === "needs_reconnect"}>
        <p class="t-meta text-ochre-ink">Needs reconnecting</p>
      </Show>
    </Account>
  </li>
)

const Column = (props: { readonly name: string; readonly offered?: boolean; readonly channels: ReadonlyArray<Channel> }) => (
  <section class="w-full shrink-0 space-y-2 md:w-64" aria-label={props.name} data-testid="board-column">
    <header class="flex items-center gap-2 px-1">
      <h2 class="t-head min-w-0 truncate" title={props.name}>{props.name}</h2>
      <Show when={props.offered}>
        <Badge variant="sea">Offered</Badge>
      </Show>
      <span class="t-meta ml-auto tabular-nums text-muted-foreground">{props.channels.length}</span>
    </header>
    <ul class="space-y-2">
      <For each={props.channels} keyed={(c) => c.id}>{(c) => <AccountCard channel={c()} />}</For>
    </ul>
  </section>
)

/**
 * The accounts laid out by group: one column per group in its saved order,
 * and a last column for the accounts in none. An account in several groups
 * shows in each. Groups are edited in the List view.
 */
export const AccountsBoard = () => {
  const channels = createMemo(() => getChannels())
  const loaded = createMemo(() => getGroups())
  const groups = () => loaded().toSorted((a, b) => a.position - b.position)
  const byId = createMemo(() => new Map(channels().map((c) => [c.id, c])))

  const ungrouped = createMemo(() => {
    const grouped = new Set(groups().flatMap((g) => g.channelIds))

    return channels().filter((c) => !grouped.has(c.id))
  })

  return (
    <Show when={channels().length > 0} fallback={<p class="t-body text-muted-foreground">No accounts yet.</p>}>
      <div
        class="flex flex-col gap-5 overflow-x-auto rounded-card border border-border p-card md:flex-row [background-image:radial-gradient(circle,var(--color-control)_1px,transparent_1.2px)] [background-size:24px_24px]"
        role="region"
        aria-label="Board"
        data-testid="board"
      >
        <For each={groups()} keyed={(g) => g.id}>
          {(g) => <Column name={g().name} offered={g().publishTarget} channels={g().channelIds.flatMap((id) => byId().get(id) ?? [])} />}
        </For>
        <Show when={ungrouped().length > 0}>
          <Column name="Ungrouped" channels={ungrouped()} />
        </Show>
      </div>
    </Show>
  )
}
