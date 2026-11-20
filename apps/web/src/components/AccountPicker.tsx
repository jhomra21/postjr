import type { Channel, Group } from "@postjr/domain/api"
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { NETWORK_LABELS } from "../format.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { closeMenu, Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Avatar } from "./Account.tsx"
import { DraftMark } from "./compose/DraftMark.tsx"
import { Icon } from "./Icons.tsx"

const option = buttonVariants({ variant: "ghost", class: "t-body w-full! max-w-full! min-w-0 shrink! whitespace-normal! overflow-x-hidden cursor-pointer justify-start gap-2.5 px-2.5 py-1.5 hover:bg-accent/60 min-h-[52px]" })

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
                <label class={[option, "items-start"]}>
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
  const menu = () => (
    <Show
      when={coarse()}
      fallback={<PopoverContent class="max-h-[min(22rem,calc(100dvh-6rem))] w-80 max-w-[calc(100vw-2rem)] min-w-0" aria-label="Accounts and groups">{choices()}</PopoverContent>}
    >
      {/* A touch screen's menu has no visible way back to the writing but a tap outside: the foot stays outside the scrolling list. */}
      <PopoverContent class="max-h-[min(22rem,calc(100dvh-6rem))] w-80 max-w-[calc(100vw-2rem)] min-w-0 overflow-hidden! [&:popover-open]:flex [&:popover-open]:flex-col" aria-label="Accounts and groups">
        <div class="min-h-0 flex-1 overflow-y-auto">{choices()}</div>
        <div class="mt-1.5 border-t border-rule pt-1.5">
          <Button class="h-11 w-full" type="button" onClick={(e) => closeMenu(e.currentTarget)}>
            Done · {props.selected.length} selected
          </Button>
        </div>
      </PopoverContent>
    </Show>
  )

  /** What a touch screen's row shows while its menu is open: the choice as it stood on opening, so ticking accounts moves nothing behind the menu. The row catches up when the menu closes. */
  const [frozen, setFrozen] = createSignal<ReadonlyArray<Channel> | null>(null)
  const shown = () => frozen() ?? props.selected
  const track = (open: boolean) => void (coarse() && setFrozen(open ? props.selected : null))
  let row: HTMLDivElement | undefined
  // Every chip until the row is measured: the row clips, so drawing too many first moves nothing.
  const [visible, setVisible] = createSignal(Number.POSITIVE_INFINITY)
  const observer = new ResizeObserver(() => measure())
  onCleanup(() => observer.disconnect())

  const measure = () => {
    const addControl = row?.querySelector<HTMLElement>("[data-to-add]")

    if (!row || !addControl) return

    const available = row.getBoundingClientRect().right - addControl.getBoundingClientRect().right - 8
    const allChips = [...row.querySelectorAll<HTMLElement>("[data-recipient-chip]")]
    const totalWidth = allChips.reduce((width, chip) => width + chip.getBoundingClientRect().width, 0) + Math.max(0, allChips.length - 1) * 8
    const room = totalWidth <= available ? available : available - 48
    let used = 0
    let count = 0

    for (const chip of allChips) {
      const width = chip.getBoundingClientRect().width

      if (used + width > room + 0.5) break

      used += width + 8
      count++
    }

    const next = Math.min(shown().length, count)
    setVisible((current) => current === next ? current : next)
  }

  // What is drawn, not what is chosen: a phone holds the chips still while its menu is open and redraws them on close.
  createEffect(() => shown().map((channel) => channel.id).join(), () => measure())

  const watch = (el: HTMLDivElement) => {
    row = el
    observer.observe(el)
  }

  const windowRow = () => (
    <>
      <For each={shown()}>
        {(channel, index) => (
          <span data-recipient-chip class={["t-meta inline-flex min-h-8 min-w-0 shrink-0 items-center gap-1.5 rounded-field border border-control bg-card pr-1 pl-1 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:pr-0", index() >= visible() ? "invisible absolute" : ""]}>
            <Avatar channel={channel} size="xs" decorative />
            <span class="min-w-0 font-medium wrap-anywhere" data-essential>{channel.handle}</span>
            <Show when={props.asDraft(channel)}><DraftMark /></Show>
            <Button
              variant="ghost"
              size="icon-sm"
              class="size-6 shrink-0 text-muted-foreground [@media(pointer:coarse)]:-my-px [@media(pointer:coarse)]:size-11 hover:bg-accent hover:text-foreground"
              type="button"
              aria-label={`Remove ${channel.handle}`}
              onClick={() => props.onToggle(channel.id)}
            >
              <Icon name="close" class="size-3" />
            </Button>
          </span>
        )}
      </For>
        <Show when={shown().length > visible()}>
        <PopoverTrigger variant="outline" size="sm" anchorElement={() => row?.querySelector<HTMLElement>("[data-to-add]") ?? undefined} class="h-8 tabular-nums [@media(pointer:coarse)]:h-11" aria-label={`${shown().length - visible()} more accounts`}>
          +{shown().length - visible()}
        </PopoverTrigger>
      </Show>
    </>
  )

  return (
    <Popover onOpenChange={track}>
      <div data-testid="to-row" ref={watch} class="flex h-11 min-w-0 items-center gap-2 overflow-hidden">
        {/* The add control follows the label and never changes position as recipients change. */}
        <span class="t-meta inline-flex h-8 shrink-0 items-center text-muted-foreground [@media(pointer:coarse)]:h-11">To</span>
        <Show when={props.active.length > 0} fallback={none()}>
          {/* The one dashed control: it adds to the set rather than acting. On a phone it is its plus alone, so a chip fits beside it. */}
          <PopoverTrigger
            data-to-add
            class="h-8 gap-1 border! border-dashed border-input px-3 text-muted-foreground hover:bg-accent/60 hover:text-foreground max-md:px-0 [@media(pointer:coarse)]:h-11"
            aria-label="Add recipient"
            title="Choose accounts or groups"
          >
            <Icon name="plus" class="size-3" />
            <span class="max-md:hidden">Add recipient</span>
          </PopoverTrigger>
          <div class="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">{windowRow()}</div>
        </Show>
      </div>
      {menu()}
    </Popover>
  )
}

