import type { Channel, Group } from "@postjr/domain/api"
import { createEffect, createSignal, For, Show } from "solid-js"
import { NETWORK_LABELS } from "../format.ts"
import { closeMenu, Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Avatar } from "./Account.tsx"
import { DraftMark } from "./compose/DraftMark.tsx"
import { Icon } from "./Icons.tsx"

/** Chips a window's "To" row shows before the rest fold into one "+N"; the chips wrap to further lines until then. */
const CHIPS_SHOWN = 6

const option = "t-body flex min-w-0 cursor-pointer items-center gap-2.5 rounded-field px-2.5 py-1.5 hover:bg-accent/60 min-h-[52px]"

const none = () => (
  <div class="flex min-h-8 items-center [@media(pointer:coarse)]:min-h-11">
    <span class="t-meta text-muted-foreground">No connected accounts. <a class="link" href="/accounts">Connect one</a>.</span>
  </div>
)

/** A touch screen: its menu keeps the row still while open and ends in a "Done" button. Decided by the pointer, not the window's width. */
const coarse = () => window.matchMedia("(pointer:coarse)").matches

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
  /** True for an account whose copy goes as a draft: its chip says "Draft". */
  asDraft: (channel: Channel) => boolean
  groups: ReadonlyArray<{ group: Group; members: ReadonlyArray<string> }>
  onToggle: (id: string) => void
  onToggleGroup: (group: Group, members: ReadonlyArray<string>) => void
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
                    onChange={() => props.onToggleGroup(group, members)}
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

  /** The words of the control that opens the menu: it chooses from connected accounts, it does not connect one. */
  const triggerWord = () => (props.selected.length === 0 ? "Choose accounts" : "Add recipient")

  const menu = () => (
    <Show
      when={coarse()}
      fallback={<PopoverContent class="max-h-[min(22rem,calc(100dvh-6rem))] min-w-64" aria-label="Accounts and groups">{choices()}</PopoverContent>}
    >
      {/* A touch screen's menu has no visible way back to the writing but a tap outside: the foot stays outside the scrolling list. */}
      <PopoverContent class="max-h-[min(22rem,calc(100dvh-6rem))] min-w-64 overflow-hidden! [&:popover-open]:flex [&:popover-open]:flex-col" aria-label="Accounts and groups">
        <div class="min-h-0 flex-1 overflow-y-auto">{choices()}</div>
        <div class="mt-1.5 border-t border-rule pt-1.5">
          <button class="t-control h-11 w-full rounded-field bg-primary font-medium text-primary-foreground" type="button" onClick={(e) => closeMenu(e.currentTarget)}>
            Done · {props.selected.length} selected
          </button>
        </div>
      </PopoverContent>
    </Show>
  )

  /** What a touch screen's row shows while its menu is open: the choice as it stood on opening, so ticking accounts moves nothing behind the menu. The row catches up when the menu closes. */
  const [frozen, setFrozen] = createSignal<ReadonlyArray<Channel> | null>(null)
  const shown = () => frozen() ?? props.selected
  const track = (open: boolean) => void (coarse() && setFrozen(open ? props.selected : null))

  const windowRow = () => (
    <>
      <For each={shown().slice(0, CHIPS_SHOWN)}>
        {(channel) => (
          <span class="t-meta inline-flex min-h-8 min-w-0 max-w-full items-center gap-1.5 rounded-field border border-control bg-card pr-1 pl-1 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:pr-0">
            <Avatar channel={channel} size="xs" decorative />
            <span class="min-w-0 font-medium wrap-anywhere" data-essential>{channel.handle}</span>
            <Show when={props.asDraft(channel)}><DraftMark /></Show>
            <button
              class="inline-flex size-6 shrink-0 items-center justify-center rounded-field text-muted-foreground [@media(pointer:coarse)]:-my-px [@media(pointer:coarse)]:size-11 hover:bg-accent hover:text-foreground"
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
      <Show when={shown().length > CHIPS_SHOWN}>
        <Popover onOpenChange={track}>
          <PopoverTrigger class="t-meta inline-flex h-8 shrink-0 items-center gap-1.5 rounded-field border border-control bg-card px-2.5 font-medium tabular-nums [@media(pointer:coarse)]:h-11" aria-label={`${shown().length - CHIPS_SHOWN} more accounts`}>
            +{shown().length - CHIPS_SHOWN}
          </PopoverTrigger>
          {menu()}
        </Popover>
      </Show>
      <Show when={props.active.length > 0} fallback={none()}>
        <Popover onOpenChange={track}>
          {/* The chips wrap, so the button always has room for its words. */}
          <PopoverTrigger
            class="t-meta inline-flex h-8 shrink-0 items-center gap-1 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 justify-center rounded-field border border-dashed border-input px-3 whitespace-nowrap text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            title="Choose accounts or groups"
          >
            <Icon name="plus" class="size-3" />
            {triggerWord()}
          </PopoverTrigger>
          {menu()}
        </Popover>
      </Show>
    </>
  )

  return (
    <div data-testid="to-row">
      {/* One group at every width: "To" in its own column, the chips wrapping beside it, the add control after the last chip. A wrapped line starts under the first chip. */}
      <div class="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2">
        <span class="t-meta inline-flex h-8 items-center text-muted-foreground [@media(pointer:coarse)]:h-11">To</span>
        <div class="flex min-w-0 flex-wrap items-center gap-2">{windowRow()}</div>
      </div>
    </div>
  )
}

