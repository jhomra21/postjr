import type { Channel, Group } from "@j-post/domain/api"
import { For, Show } from "solid-js"
import { NETWORK_LABELS } from "../format.ts"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Avatar, AccountStack } from "./Account.tsx"
import { Icon } from "./Icons.tsx"

const MARKS_SHOWN = 4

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
      <ul class="mb-1.5 border-b border-rule pb-1.5">
        <For each={props.groups}>
          {({ group, members }) => (
            <li>
              <label class={option}>
                <input class="accent-primary" type="checkbox" checked={members.every(chosen)} aria-label={`Group: ${group.name}`} onChange={() => props.onToggleGroup(members)} />
                <span class="min-w-0 truncate font-medium">{group.name}</span>
                <span class="t-meta shrink-0 text-muted-foreground">{count(members.length)}</span>
              </label>
            </li>
          )}
        </For>
      </ul>
    </Show>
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
    <div class="flex flex-wrap items-center gap-2" data-testid="to-row">
      <span class="t-meta text-muted-foreground">To</span>
      <For each={props.selected}>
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
      <Show when={props.active.length > 0} fallback={none()}>
        <Popover>
          <PopoverTrigger class="t-meta inline-flex h-8 items-center gap-1 [@media(pointer:coarse)]:h-11 rounded-field border border-dashed border-input px-3 text-muted-foreground hover:bg-accent/60 hover:text-foreground">
            <Icon name="plus" class="size-3" />
            Account or group
          </PopoverTrigger>
          {menu()}
        </Popover>
      </Show>
    </div>
  )

  return <Show when={props.compact} fallback={full()}>{compact()}</Show>
}
