import type { Channel, Group } from "@j-post/domain/api"
import { createEffect, For, Show } from "solid-js"
import { NETWORK_LABELS } from "../format.ts"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { useNarrow } from "../viewport.ts"
import { Avatar } from "./Account.tsx"
import { Icon } from "./Icons.tsx"

/** Chips a window's "To" row shows before the rest fold into one "+N"; the chips wrap to further lines until then. */
const CHIPS_SHOWN = 6

const option = "t-body flex min-w-0 cursor-pointer items-center gap-2.5 rounded-field px-2.5 py-1.5 hover:bg-accent/60 min-h-[52px]"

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
}) => {
  const narrow = useNarrow()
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
              <span class="min-w-0 flex-1">
                <span class="block font-medium wrap-anywhere" data-essential>{channel.handle}</span>
                <span class="t-meta block wrap-anywhere text-muted-foreground">{[NETWORK_LABELS[channel.network], channel.displayName].filter(Boolean).join(" · ")}</span>
              </span>
            </label>
          </li>
        )}
      </For>
    </ul>
  </>

  const menu = () => <PopoverContent class="max-h-[min(22rem,calc(100dvh-6rem))] min-w-64" aria-label="Accounts and groups">{choices()}</PopoverContent>

  /** A phone's whole row is one button that opens the menu: compact chips, then "+ Add account". Removal is the menu's checkbox. */
  const phoneRow = () => (
    <Popover>
      <PopoverTrigger class="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-2 text-left">
        <For each={props.selected.slice(0, CHIPS_SHOWN)}>
          {(channel) => (
            <span class="t-meta inline-flex h-8 min-w-0 max-w-full items-center gap-2 rounded-field border border-control bg-card px-2">
              <Avatar channel={channel} size="xs" decorative />
              <span class="min-w-0 font-medium wrap-anywhere" data-essential>{channel.handle}</span>
            </span>
          )}
        </For>
        <Show when={props.selected.length > CHIPS_SHOWN}>
          <span class="t-meta inline-flex h-8 items-center rounded-field border border-control bg-card px-2.5 font-medium tabular-nums">+{props.selected.length - CHIPS_SHOWN}</span>
        </Show>
        <span class="t-meta inline-flex h-8 items-center gap-1 rounded-field border border-dashed border-input px-3 text-muted-foreground">
          <Icon name="plus" class="size-3" />
          Add account
        </span>
      </PopoverTrigger>
      {menu()}
    </Popover>
  )

  const windowRow = () => (
    <>
      <For each={props.selected.slice(0, CHIPS_SHOWN)}>
        {(channel) => (
          <span class="t-meta inline-flex h-8 min-w-0 max-w-full items-center gap-2 rounded-field border border-control bg-card pr-1 pl-2 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:pr-0">
            <Avatar channel={channel} size="sm" decorative />
            <span class="min-w-0 font-medium wrap-anywhere" data-essential>{channel.handle}</span>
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
      {/* Past six chips the rest are one "+N" that opens the menu, where each can be unchecked. */}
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
          {/* The chips wrap, so the button always has room for its word: "Add" once accounts are chosen, "Add account" before. */}
          <PopoverTrigger
            class="t-meta inline-flex h-8 shrink-0 items-center gap-1 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 justify-center rounded-field border border-dashed border-input px-3 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            aria-label="Add account"
            title="Add account or group"
          >
            <Icon name="plus" class="size-3" />
            {props.selected.length === 0 ? "Add account" : "Add"}
          </PopoverTrigger>
          {menu()}
        </Popover>
      </Show>
    </>
  )

  return (
    <div class="flex flex-wrap items-start gap-2" data-testid="to-row">
      {/* Level with the first row of chips, however many rows they wrap to. */}
      <span class="t-meta inline-flex h-8 items-center text-muted-foreground [@media(pointer:coarse)]:h-11">To</span>
      <Show when={narrow() && props.active.length > 0} fallback={windowRow()}>{phoneRow()}</Show>
    </div>
  )
}

