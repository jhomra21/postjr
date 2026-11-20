import type { Channel } from "@postjr/domain/api"
import type { Network } from "@postjr/domain/networks"
import { For, Show } from "solid-js"
import { type Draft, roomOf, rulesOf } from "../../compose/draft.ts"
import { NETWORK_LABELS } from "../../format.ts"
import { buttonVariants } from "../../ui/button.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "../../ui/popover.tsx"
import { AccountMark } from "../Marks.tsx"

/** A network is listed once its tightest account has this share of the limit left, or less. */
const NEAR = 0.2

type Count = { readonly network: Network; readonly room: number; readonly share: number }

/** One entry per network: the account with the least room left, the way the network's limit is met. */
const countsOf = (channels: ReadonlyArray<Channel>, draft: Draft, part?: number): ReadonlyArray<Count> => {
  const tightest = new Map<Network, Count>()

  for (const c of channels) {
    const room = roomOf(draft, c, part)
    const share = room / rulesOf(c).maxChars
    const best = tightest.get(c.network)

    if (best === undefined || share < best.share) tightest.set(c.network, { network: c.network, room, share })
  }

  return [...tightest.values()]
}

const roomText = (room: number) => (room < 0 ? `${-room} over` : `${room} left`)

type Limit = { readonly key: string; readonly network: Network; readonly handle?: string; readonly room: number }

/**
 * Every limit the post meets, tightest first: one row per network, or one per account where accounts on the same
 * network have different room (their own copies, or a longer limit such as X Premium).
 */
const limitsOf = (channels: ReadonlyArray<Channel>, draft: Draft, part?: number): ReadonlyArray<Limit> => {
  const byNetwork = new Map<Network, Array<{ channel: Channel; room: number; share: number }>>()

  for (const channel of channels) {
    const room = roomOf(draft, channel, part)
    const entry = { channel, room, share: room / rulesOf(channel).maxChars }
    byNetwork.set(channel.network, [...(byNetwork.get(channel.network) ?? []), entry].toSorted((a, b) => a.share - b.share))
  }

  return [...byNetwork.entries()]
    .toSorted(([, a], [, b]) => a[0]!.share - b[0]!.share)
    .flatMap(([network, entries]): ReadonlyArray<Limit> =>
      entries.every((e) => e.room === entries[0]!.room && rulesOf(e.channel).maxChars === rulesOf(entries[0]!.channel).maxChars)
        ? [{ key: network, network, room: entries[0]!.room }]
        : entries.map((e) => ({ key: e.channel.id, network, handle: e.channel.handle, room: e.room })),
    )
}

/**
 * What the networks have room for. A network is named only when it is within 20% of its limit or over it; otherwise
 * one line gives the nearest limit ("X limit · 150 left"). Every width uses this one counter.
 */
export const Counter = (props: { readonly channels: ReadonlyArray<Channel>; readonly draft: Draft; /** One part's count (0 is the post, 1 its first reply); the whole thread's when omitted. */ readonly part?: number }) => {
  const counts = () => countsOf(props.channels, props.draft, props.part)
  const near = () => counts().filter((c) => c.share <= NEAR)
  const nearest = () => counts().reduce<Count | undefined>((best, c) => (best === undefined || c.share < best.share ? c : best), undefined)

  /** Takes the count as an accessor: the nearest limit's entry stays on screen while its room changes, so it must be read where it is drawn. */
  const item = (count: () => Count, limit: boolean) => (
    <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
      <AccountMark network={count().network} size={14} />
      <span class="text-muted-foreground @max-[26rem]:sr-only">{limit ? `${NETWORK_LABELS[count().network]} limit ·` : NETWORK_LABELS[count().network]}</span>
      <span class={count().room < 0 ? "font-semibold text-rust-ink" : "tabular-nums"} data-testid="counter" data-network={count().network}>{roomText(count().room)}</span>
    </span>
  )

  return (
    <Show when={props.channels.length > 0}>
    <Popover>
      <PopoverTrigger
        hover
        class={buttonVariants({ variant: "ghost", class: "min-h-8 min-w-0 flex-wrap justify-end gap-x-3.5 px-1 t-meta hover:bg-accent/60 [@media(pointer:coarse)]:min-h-11" })}
        data-testid="limits-trigger"
      >
        <Show when={near().length > 0} fallback={<Show when={nearest()}>{(count) => item(count, true)}</Show>}>
          <For each={near()}>{(count) => item(() => count, false)}</For>
        </Show>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Character limits for every account" data-testid="limits-list">
        <ul class="t-body space-y-1 p-2">
          <For each={limitsOf(props.channels, props.draft, props.part)} keyed={(limit) => limit.key}>
            {(limit) => (
              <li class="flex items-start gap-2" data-testid="limit-row" data-network={limit().network}>
                <span class="mt-0.5"><AccountMark network={limit().network} size={20} /></span>
                <span class="min-w-0">
                  <span class="block whitespace-nowrap">
                    {NETWORK_LABELS[limit().network]} limit · <span class={limit().room < 0 ? "font-semibold text-rust-ink" : "tabular-nums"}>{roomText(limit().room)}</span>
                  </span>
                  <Show when={limit().handle}>{(handle) => <span class="t-meta block text-muted-foreground">{handle()}</span>}</Show>
                </span>
              </li>
            )}
          </For>
        </ul>
      </PopoverContent>
    </Popover>
    </Show>
  )
}
