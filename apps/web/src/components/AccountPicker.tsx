import type { Channel, Group } from "@postjr/domain/api"
import { createEffect, createSignal, For, Show } from "solid-js"
import { NETWORK_LABELS } from "../format.ts"
import { closeMenu, Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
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
  onToggleGroup: (group: Group, members: ReadonlyArray<string>) => void
  /** A phone's menu opened or closed; what sits above the row holds still while it is open. */
  onPicking?: (picking: boolean) => void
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
      when={narrow()}
      fallback={<PopoverContent class="max-h-[min(22rem,calc(100dvh-6rem))] min-w-64" aria-label="Accounts and groups">{choices()}</PopoverContent>}
    >
      {/* A phone's menu has no visible way back to the writing but a tap outside: the foot stays outside the scrolling list. */}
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

  /** A phone's whole row is one button that opens the menu: compact chips, then "+ Add account". Removal is the menu's checkbox. */
  /** What the phone's row shows while its menu is open: the choice as it stood on opening, so ticking accounts moves nothing behind the menu. The row catches up when the menu closes. */
  const [frozen, setFrozen] = createSignal<ReadonlyArray<Channel> | null>(null)
  const shown = () => frozen() ?? props.selected

  const phoneRow = () => (
    <Popover
      onOpenChange={(open) => {
        setFrozen(open ? props.selected : null)
        props.onPicking?.(open)
      }}
    >
      <PopoverTrigger class="flex min-h-11 min-w-0 flex-1 flex-col gap-1.5 text-left">
        <span class="flex w-full items-center justify-between gap-2">
          <span class="t-meta text-muted-foreground">To</span>
          <span class="t-meta inline-flex h-8 items-center gap-1 rounded-field border border-dashed border-input px-3 text-muted-foreground">
            <Icon name="plus" class="size-3" />
            {shown().length === 0 ? "Choose accounts" : "Add recipient"}
          </span>
        </span>
        <Show when={shown().length > 0}>
          {/* The first row of chips opens its height rather than pushing what follows in one frame. */}
          <span class="grid w-full grid-rows-[1fr] transition-[grid-template-rows] duration-150 ease-(--ease-out) starting:grid-rows-[0fr] motion-reduce:transition-none">
            <span class="flex min-h-0 flex-wrap items-center gap-1.5 overflow-hidden">
              <For each={shown().slice(0, CHIPS_SHOWN)}>
                {(channel) => (
                  <span class="t-meta inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-field border border-control bg-card px-1">
                    <Avatar channel={channel} size="xs" decorative />
                    <span class="min-w-0 font-medium wrap-anywhere" data-essential>{channel.handle}</span>
                  </span>
                )}
              </For>
              <Show when={shown().length > CHIPS_SHOWN}>
                <span class="t-meta inline-flex h-8 items-center rounded-field border border-control bg-card px-2.5 font-medium tabular-nums">+{shown().length - CHIPS_SHOWN}</span>
              </Show>
            </span>
          </span>
        </Show>
      </PopoverTrigger>
      {menu()}
    </Popover>
  )

  const windowRow = () => (
    <>
      <For each={props.selected.slice(0, CHIPS_SHOWN)}>
        {(channel) => (
          <span class="t-meta inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-field border border-control bg-card pr-1 pl-1 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:pr-0">
            <Avatar channel={channel} size="xs" decorative />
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
          {/* The chips wrap, so the button always has room for its words. */}
          <PopoverTrigger
            class="t-meta inline-flex h-8 shrink-0 items-center gap-1 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 justify-center rounded-field border border-dashed border-input px-3 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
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
    <div class="flex flex-wrap items-start gap-2" data-testid="to-row">
      {/* A window's "To" is level with the first row of chips, however many rows they wrap to. A phone's shares a line with the add control and the chips wrap below it at full width. */}
      <Show when={narrow() && props.active.length > 0} fallback={<>
        <span class="t-meta inline-flex h-8 items-center text-muted-foreground [@media(pointer:coarse)]:h-11">To</span>
        {windowRow()}
      </>}>{phoneRow()}</Show>
    </div>
  )
}

