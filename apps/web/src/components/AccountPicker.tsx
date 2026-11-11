import type { Channel, Group } from "@j-post/domain/api"
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { NETWORK_LABELS } from "../format.ts"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Icon } from "./Icons.tsx"
import { AccountMark } from "./Marks.tsx"

const MARKS_SHOWN = 4

const option = "flex min-w-0 cursor-pointer items-center gap-2 rounded-field px-2.5 py-1.5 text-sm hover:bg-accent/60"

/**
 * Who gets the post, spelled out under the phone's compact control: every
 * handle in a wrapping chip, folded to two lines until "Show all".
 */
const HandleChips = (props: { selected: ReadonlyArray<Channel> }) => {
  const [all, setAll] = createSignal(false)
  const [clipped, setClipped] = createSignal(false)
  let list: HTMLElement | undefined

  // Read when the list is laid out, resized or its accounts change, never on a timer.
  const measure = () => {
    if (list && !all()) setClipped(list.scrollHeight > list.clientHeight + 1)
  }

  const watch = (el: HTMLElement) => {
    list = el
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    onCleanup(() => observer.disconnect())
  }

  createEffect(() => props.selected.length, measure)

  return (
    <Show when={props.selected.length > 0}>
      <div class="flex flex-wrap items-start gap-x-2" data-testid="to-handles">
        {/* Two rows of 28px chips and the 8px gap between them. */}
        <ul ref={watch} class={["flex min-w-0 flex-1 flex-wrap gap-2 overflow-hidden", all() ? "" : "max-h-16"]}>
          <For each={props.selected}>
            {(channel) => (
              <li class="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-rule bg-card px-2 text-[13px]">
                <AccountMark network={channel.network} size={14} />
                <span class="min-w-0 truncate" title={channel.handle}>{channel.handle}</span>
              </li>
            )}
          </For>
        </ul>
        <Show when={clipped() || all()}>
          <button class="inline-flex h-7 items-center text-[13px] font-medium text-primary [@media(pointer:coarse)]:h-11" type="button" aria-expanded={all() ? "true" : "false"} onClick={() => setAll(!all())}>
            {all() ? "Show fewer" : "Show all"}
          </button>
        </Show>
      </div>
    </Show>
  )
}

/**
 * The composer's "To" row: a chip for each account the post goes to, and a menu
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
  /** One row of marks that opens the picker, for a phone. */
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
                <span class="shrink-0 text-muted-foreground">{members.length} {members.length === 1 ? "account" : "accounts"}</span>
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
              <AccountMark network={channel.network} size={18} />
              <span class="min-w-0 truncate font-medium">{channel.handle}</span>
              <span class="shrink-0 text-muted-foreground">{NETWORK_LABELS[channel.network]}</span>
            </label>
          </li>
        )}
      </For>
    </ul>
  </>

  const shown = () => props.selected.slice(0, MARKS_SHOWN)

  const compact = () => (
    <div class="min-w-0 space-y-2" data-testid="to-row">
      <div class="flex min-w-0 items-center gap-2">
        <span class="text-sm text-muted-foreground">To</span>
        <Show when={props.active.length > 0} fallback={<span class="text-sm text-muted-foreground">No connected accounts. <a class="link" href="/accounts">Connect one</a>.</span>}>
          <Popover>
            <PopoverTrigger class="inline-flex h-11 min-w-0 items-center gap-1.5 rounded-full border border-control bg-card px-3 text-[13px]" aria-label={`Accounts: ${props.selected.length} chosen`}>
              <span class="flex shrink-0 items-center gap-1"><For each={shown()}>{(channel) => <AccountMark network={channel.network} size={18} />}</For></span>
              <Show when={props.selected[0]} fallback={<span class="text-muted-foreground">Choose accounts</span>}>
                {(first) => (
                  <span class="flex min-w-0 items-baseline gap-1">
                    <span class="min-w-0 truncate font-medium">{first().handle}</span>
                    <Show when={props.selected.length > 1}><span class="shrink-0 text-muted-foreground">· {props.selected.length} accounts</span></Show>
                  </span>
                )}
              </Show>
              <Icon name="chevron" class="size-3 shrink-0 text-muted-foreground" />
            </PopoverTrigger>
            <PopoverContent class="max-h-[min(22rem,calc(100dvh-6rem))] min-w-64" aria-label="Accounts and groups">{choices()}</PopoverContent>
          </Popover>
        </Show>
      </div>
      <HandleChips selected={props.selected} />
    </div>
  )

  const full = () => (
    <div class="flex flex-wrap items-center gap-2" data-testid="to-row">
      <span class="text-sm text-muted-foreground">To</span>
      <For each={props.selected}>
        {(channel) => (
          <span class="inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-control bg-card pr-1 pl-1.5 text-[13px] [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:pr-0">
            <AccountMark network={channel.network} size={18} />
            <span class="min-w-0 truncate font-medium" title={channel.handle}>{channel.handle}</span>
            <button
              class="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground [@media(pointer:coarse)]:size-11 hover:bg-accent hover:text-foreground"
              type="button"
              aria-label={`Remove ${channel.handle}`}
              onClick={() => props.onToggle(channel.id)}
            >
              <Icon name="close" class="size-3" />
            </button>
          </span>
        )}
      </For>
      <Show when={props.active.length > 0} fallback={<span class="text-sm text-muted-foreground">No connected accounts. <a class="link" href="/accounts">Connect one</a>.</span>}>
        <Popover>
          <PopoverTrigger class="inline-flex h-8 items-center gap-1 [@media(pointer:coarse)]:h-11 rounded-full border border-dashed border-input px-3 text-[13px] text-muted-foreground hover:bg-accent/60 hover:text-foreground">
            <Icon name="plus" class="size-3" />
            Account or group
          </PopoverTrigger>
          <PopoverContent class="max-h-[min(22rem,calc(100dvh-6rem))] min-w-64" aria-label="Accounts and groups">
            {choices()}
          </PopoverContent>
        </Popover>
      </Show>
    </div>
  )

  return <Show when={props.compact} fallback={full()}>{compact()}</Show>
}
