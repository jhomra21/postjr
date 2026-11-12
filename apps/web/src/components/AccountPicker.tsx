import type { Channel, Group } from "@j-post/domain/api"
import { createEffect, For, Show } from "solid-js"
import { NETWORK_LABELS } from "../format.ts"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Avatar, AccountStack } from "./Account.tsx"
import { Icon } from "./Icons.tsx"

const MARKS_SHOWN = 4

/** Chips a window's "To" row shows before the rest fold into one "+N"; the row stays on one line. */
const CHIPS_SHOWN = 2

const option = "t-body flex min-w-0 cursor-pointer items-center gap-2.5 rounded-field px-2.5 py-1.5 hover:bg-accent/60 [@media(pointer:coarse)]:min-h-11"

const none = () => (
  <span class="t-meta text-muted-foreground">No connected accounts. <a class="link" href="/accounts">Connect one</a>.</span>
)

const count = (n: number) => `${n} ${n === 1 ? "account" : "accounts"}`

/**
 * The composer's "To" row: the accounts the post goes to, and a menu
 * to add accounts or groups. A group is one choice over its members: on adds
 * them all, off removes them all.
 */
export const AccountPicker = (props: {
  /** Accounts that can publish now. */
  active: ReadonlyArray<Channel>
  selected: ReadonlyArray<Channel>
  groups: ReadonlyArray<{ group: Group; members: ReadonlyArray<string> }>
  onToggle: (id: string) => void
  onToggleGroup: (members: ReadonlyArray<string>) => void
  /** Avatars and a count in one button that opens the picker, for a phone. */
  compact?: boolean
}) => {
  const chosen = (id: string) => props.selected.some((c) => c.id === id)

  const choices = () => <>
    <Show when={props.groups.length > 0}>
      <p class="t-meta px-2.5 pt-1 pb-0.5 font-semibold text-muted-foreground">Groups</p>
      <ul class="mb-1.5 border-b border-rule pb-1.5">
        <For each={props.groups}>
          {({ group, members }) => {
            const picked = () => members.filter(chosen).length
            const handles = () => props.active.filter((c) => members.includes(c.id)).map((c) => c.handle).join(", ")

            return (
              <li>
                <label class={`${option} items-start`}>
                  <input
                    class="mt-1 accent-primary [@media(pointer:coarse)]:mt-2.5"
                    type="checkbox"
                    ref={(el) => createEffect(() => picked() > 0 && picked() < members.length, (partial) => void (el.indeterminate = partial))}
                    checked={picked() === members.length}
                    aria-label={`Group: ${group.name}`}
                    onChange={() => props.onToggleGroup(members)}
                  />
                  <span class="min-w-0 flex-1">
                    <span class="flex min-w-0 items-baseline gap-2">
                      <span class="min-w-0 truncate font-medium">{group.name}</span>
                      <span class="t-meta shrink-0 text-muted-foreground">{picked() > 0 ? `${picked()} of ${members.length} selected` : count(members.length)}</span>
                    </span>
                    <span class="t-meta block truncate text-muted-foreground" title={handles()}>{handles()}</span>
                  </span>
                </label>
              </li>
            )
          }}
        </For>
      </ul>
    </Show>
    <p class="t-meta px-2.5 pt-1 pb-0.5 font-semibold text-muted-foreground">Accounts</p>
    <ul>
      <For each={props.active}>
        {(channel) => (
          <li>
            <label class={option}>
              <input class="accent-primary" type="checkbox" checked={chosen(channel.id)} onChange={() => props.onToggle(channel.id)} />
              <Avatar channel={channel} size="sm" decorative />
              <span class="min-w-0 truncate font-medium">{channel.handle}</span>
              <span class="t-meta shrink-0 text-muted-foreground">{NETWORK_LABELS[channel.network]}</span>
            </label>
          </li>
        )}
      </For>
    </ul>
  </>

  const menu = () => <PopoverContent class="max-h-[min(22rem,calc(100dvh-6rem))] min-w-64" aria-label="Accounts and groups">{choices()}</PopoverContent>

  const compact = () => (
    <div class="flex min-w-0 items-center gap-2" data-testid="to-row">
      <span class="t-meta text-muted-foreground">To</span>
      <Show when={props.active.length > 0} fallback={none()}>
        <Popover>
          <PopoverTrigger class="t-meta inline-flex h-11 min-w-0 items-center gap-2 rounded-field border border-control bg-card px-3" aria-label={`Accounts: ${props.selected.length} chosen`}>
            <AccountStack channels={props.selected} size="sm" max={MARKS_SHOWN} />
            <span class="font-medium whitespace-nowrap" data-essential>{props.selected.length > 0 ? count(props.selected.length) : "Choose accounts"}</span>
            <Icon name="chevron" class="size-3 shrink-0 text-muted-foreground" />
          </PopoverTrigger>
          {menu()}
        </Popover>
      </Show>
    </div>
  )

  const full = () => (
    <div class="flex items-center gap-2" data-testid="to-row">
      <span class="t-meta text-muted-foreground">To</span>
      <For each={props.selected.slice(0, CHIPS_SHOWN)}>
        {(channel) => (
          <span class="t-meta inline-flex h-8 min-w-0 max-w-full items-center gap-2 rounded-field border border-control bg-card pr-1 pl-2 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:pr-0">
            <Avatar channel={channel} size="sm" decorative />
            <span class="min-w-0 truncate font-medium" title={channel.handle} data-essential>{channel.handle}</span>
            <button
              class="inline-flex size-6 shrink-0 items-center justify-center rounded-field text-muted-foreground [@media(pointer:coarse)]:size-11 hover:bg-accent hover:text-foreground"
              type="button"
              aria-label={`Remove ${channel.handle}`}
              onClick={() => props.onToggle(channel.id)}
            >
              <Icon name="close" class="size-3" />
            </button>
          </span>
        )}
      </For>
      {/* The row never wraps: the accounts past the chips are one "+N" that opens the menu, where each can be unchecked. */}
      <Show when={props.selected.length > CHIPS_SHOWN}>
        <Popover>
          <PopoverTrigger class="t-meta inline-flex h-8 shrink-0 items-center gap-1.5 rounded-field border border-control bg-card px-2.5 font-medium tabular-nums [@media(pointer:coarse)]:h-11" aria-label={`${props.selected.length - CHIPS_SHOWN} more accounts`}>
            +{props.selected.length - CHIPS_SHOWN}
          </PopoverTrigger>
          {menu()}
        </Popover>
      </Show>
      <Show when={props.active.length > 0} fallback={none()}>
        <Popover>
          {/* Once accounts are chosen the button is a plus alone: the row has no room to wrap, so the chips keep it. */}
          <PopoverTrigger
            class="t-meta inline-flex h-8 shrink-0 items-center gap-1 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 justify-center rounded-field border border-dashed border-input px-3 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            aria-label="Account or group"
            title="Account or group"
          >
            <Icon name="plus" class="size-3" />
            <Show when={props.selected.length === 0}>Account or group</Show>
          </PopoverTrigger>
          {menu()}
        </Popover>
      </Show>
    </div>
  )

  /** Every destination by network, with the handles where a network has two accounts: "X · Bluesky · Threads (@a, @b)". */
  const summary = () => {
    const byNetwork = new Map<Channel["network"], Array<Channel>>()

    for (const c of props.selected) byNetwork.set(c.network, [...(byNetwork.get(c.network) ?? []), c])

    return [...byNetwork].map(([network, channels]) => channels.length > 1 ? `${NETWORK_LABELS[network]} (${channels.map((c) => c.handle).join(", ")})` : NETWORK_LABELS[network]).join(" · ")
  }

  return (
    <div class="space-y-1">
      <Show when={props.compact} fallback={full()}>{compact()}</Show>
      {/* The row's chips are compact: two names and a "+N". This line is where the whole list is read. */}
      <Show when={props.selected.length > (props.compact ? 1 : CHIPS_SHOWN)}>
        <p class="t-meta wrap-anywhere text-muted-foreground" data-testid="to-summary">{summary()}</p>
      </Show>
    </div>
  )
}
