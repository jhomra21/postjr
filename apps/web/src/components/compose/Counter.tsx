import type { Channel } from "@postjr/domain/api"
import type { Network } from "@postjr/domain/networks"
import { For, Show } from "solid-js"
import { copyOf, type Draft, rulesOf } from "../../compose/draft.ts"
import { NETWORK_LABELS } from "../../format.ts"
import { AccountMark } from "../Marks.tsx"

/** A network is listed once its tightest account has this share of the limit left, or less. */
const NEAR = 0.2

type Count = { readonly network: Network; readonly room: number; readonly share: number }

/** One entry per network: the account with the least room left, the way the network's limit is met. */
const countsOf = (channels: ReadonlyArray<Channel>, draft: Draft): ReadonlyArray<Count> => {
  const tightest = new Map<Network, Count>()

  for (const c of channels) {
    const rules = rulesOf(c)
    const room = rules.maxChars - rules.length(copyOf(draft, c.id))
    const share = room / rules.maxChars
    const best = tightest.get(c.network)

    if (best === undefined || share < best.share) tightest.set(c.network, { network: c.network, room, share })
  }

  return [...tightest.values()]
}

const roomText = (room: number) => (room < 0 ? `${-room} over` : `${room} left`)

/**
 * What the networks have room for. A network is named only when it is within 20% of its limit or over it; otherwise
 * one line gives the nearest limit ("X limit · 150 left"). Every width uses this one counter.
 */
export const Counter = (props: { readonly channels: ReadonlyArray<Channel>; readonly draft: Draft }) => {
  const counts = () => countsOf(props.channels, props.draft)
  const near = () => counts().filter((c) => c.share <= NEAR)
  const nearest = () => counts().reduce<Count | undefined>((best, c) => (best === undefined || c.share < best.share ? c : best), undefined)

  /** Every selected network's limit, for the title: the line itself names only the tightest. */
  const limits = () =>
    [...new Map(props.channels.map((c) => [c.network, rulesOf(c).maxChars])).entries()].map(([network, max]) => `${NETWORK_LABELS[network]}: ${max} characters`).join("\n")

  /** Takes the count as an accessor: the nearest limit's entry stays on screen while its room changes, so it must be read where it is drawn. */
  const item = (count: () => Count, limit: boolean) => (
    <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
      <AccountMark network={count().network} size={14} />
      <span class="text-muted-foreground">{limit ? `${NETWORK_LABELS[count().network]} limit ·` : NETWORK_LABELS[count().network]}</span>
      <span class={count().room < 0 ? "font-semibold text-rust-ink" : "tabular-nums"} data-testid="counter" data-network={count().network}>{roomText(count().room)}</span>
    </span>
  )

  return (
    <div class="t-meta flex flex-wrap items-center justify-end gap-x-3.5 gap-y-1" title={limits()}>
      <Show when={near().length > 0} fallback={<Show when={nearest()}>{(count) => item(count, true)}</Show>}>
        <For each={near()}>{(count) => item(() => count, false)}</For>
      </Show>
    </div>
  )
}
