import type { Channel, Group, Publication } from "@postjr/domain/api"
import { Option, Schema } from "effect"
import { createSignal, For, Show } from "solid-js"
import { isInFlight, NETWORK_LABELS, shownState } from "../format.ts"
import { readStored, writeStored } from "../storage.ts"
import { buttonVariants } from "../ui/button.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Icon } from "./Icons.tsx"
import { AccountMark } from "./Marks.tsx"

export type StateGroup = "scheduled" | "inFlight" | "published" | "failed"

const STATE_GROUPS: Record<StateGroup, { readonly label: string }> = {
  scheduled: { label: "Scheduled" },
  inFlight: { label: "In flight" },
  published: { label: "Published" },
  failed: { label: "Failed" },
}

/** The group a copy is filed under, by the state it is shown in: a published copy whose deletion failed reads Failed and is under Failed. Cancelled and deleted copies are in none. */
const groupOf = (copy: Publication): StateGroup | null => {
  const state = shownState(copy)

  if (isInFlight(state)) return "inFlight"

  switch (state) {
    case "scheduled":
      return "scheduled"
    case "published":
    case "deleting":
      return "published"
    case "failed":
    case "unconfirmed":
      return "failed"
    default:
      return null
  }
}

const STATE_ORDER: ReadonlyArray<StateGroup> = ["scheduled", "inFlight", "published", "failed"]

/** What the calendar shows: copies on these accounts and in these states. An empty set means no limit. */
export interface CalendarFilter {
  readonly channels: ReadonlySet<string>
  readonly states: ReadonlySet<StateGroup>
}

export const NO_FILTER: CalendarFilter = { channels: new Set(), states: new Set() }

const STORAGE_KEY = "j-post.calendar-filter"

/**
 * The filter this browser last chose, so it holds across Month and Week and a
 * reload. The Agenda lists everything: its rows act on whole departures, and a
 * filtered row would show fewer copies than its Cancel and Move touch. Kept in
 * localStorage rather than the URL: the view links stay plain, and the choice
 * follows the person, not the address. Unreadable or unknown contents read as
 * no filter.
 */
/** The stored filter: channel ids and state groups, each list optional and unknown entries dropped. */
const StoredFilter = Schema.fromJsonString(Schema.Struct({
  channels: Schema.optional(Schema.Array(Schema.String)),
  states: Schema.optional(Schema.Array(Schema.String)),
}))

const isStateGroup = (s: string): s is StateGroup => Object.hasOwn(STATE_GROUPS, s)

export const loadFilter = (): CalendarFilter =>
  Option.match(Schema.decodeOption(StoredFilter)(readStored(STORAGE_KEY) ?? "{}"), {
    onNone: () => NO_FILTER,
    onSome: (saved) => ({ channels: new Set(saved.channels), states: new Set((saved.states ?? []).filter(isStateGroup)) }),
  })

export const saveFilter = (filter: CalendarFilter) => writeStored(STORAGE_KEY, JSON.stringify({ channels: [...filter.channels], states: [...filter.states] }))

export const filterCount = (filter: CalendarFilter) => filter.channels.size + filter.states.size

/** An account disconnected since the choice was saved no longer limits (or counts toward) the filter. */
export const withinAccounts = (filter: CalendarFilter, channels: ReadonlyArray<Channel>): CalendarFilter => ({
  ...filter,
  channels: new Set([...filter.channels].filter((id) => channels.some((c) => c.id === id))),
})

export const matches = (filter: CalendarFilter, copy: Publication) => {
  const group = groupOf(copy)

  return (filter.channels.size === 0 || filter.channels.has(copy.channelId)) && (filter.states.size === 0 || (group !== null && filter.states.has(group)))
}

const toggled = <T,>(set: ReadonlySet<T>, ...values: ReadonlyArray<T>) => {
  const all = values.every((v) => set.has(v))

  return new Set(all ? [...set].filter((v) => !values.includes(v)) : [...set, ...values])
}

/** Groups listed before "Show all", so Accounts and State are not pushed below a screen of groups. */
const GROUPS_SHOWN = 4

const option = buttonVariants({ variant: "ghost", class: "t-meta w-full min-w-0 shrink whitespace-normal cursor-pointer justify-start gap-2 px-2.5 py-1.5 hover:bg-accent/60" })
const heading = "t-meta px-2.5 pt-1 pb-0.5 font-medium text-muted-foreground"

/** The calendar's Filter button and the popover under it: groups and accounts to include, and the states of their copies. */
export const CalendarFilterMenu = (props: {
  channels: ReadonlyArray<Channel>
  groups: ReadonlyArray<Group>
  value: CalendarFilter
  onChange: (filter: CalendarFilter) => void
}) => {
  const [everyGroup, setEveryGroup] = createSignal(false)
  const groups = () => props.groups.map((g) => ({ group: g, members: g.channelIds.filter((id) => props.channels.some((c) => c.id === id)) })).filter((g) => g.members.length > 0)

  return (
    <Popover>
      {/* On a phone only the icon shows, with the count pinned to its corner. */}
      <PopoverTrigger class={buttonVariants({ variant: "secondary", class: "max-md:relative max-md:w-11 max-md:px-0" })}>
        <Icon name="filter" />
        <span class="max-md:sr-only">Filter</span>
        <Show when={filterCount(props.value)}>
          {(n) => <span class="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-foreground px-1.5 t-micro text-background max-md:absolute max-md:-top-1 max-md:-right-1" data-testid="filter-count">{n()}</span>}
        </Show>
      </PopoverTrigger>
      <PopoverContent class="max-h-[min(28rem,calc(100dvh-6rem))] w-80 max-w-[calc(100vw-2rem)]" aria-label="Filter calendar">
        <Show when={groups().length > 0}>
          <div class="mb-1.5 border-b border-rule pb-1.5">
            <p class={heading}>Groups</p>
            <For each={everyGroup() ? groups() : groups().slice(0, GROUPS_SHOWN)}>
              {({ group, members }) => (
                <label class={option}>
                  <input class="shrink-0 accent-primary" type="checkbox" aria-label={`Group: ${group.name}`} checked={members.every((id) => props.value.channels.has(id))}
                    onChange={() => props.onChange({ ...props.value, channels: toggled(props.value.channels, ...members) })} />
                  <span class="min-w-0 truncate font-medium" title={group.name}>{group.name}</span>
                  <span class="ml-auto shrink-0 text-muted-foreground">{members.length} {members.length === 1 ? "account" : "accounts"}</span>
                </label>
              )}
            </For>
            <Show when={groups().length > GROUPS_SHOWN}>
              <button class={buttonVariants({ variant: "ghost", size: "sm", class: "h-8 w-full justify-start rounded-lg px-2.5 text-left t-meta text-primary hover:bg-accent/60" })} type="button" onClick={() => setEveryGroup((all) => !all)}>
                {everyGroup() ? "Show fewer groups" : `Show all ${groups().length} groups`}
              </button>
            </Show>
          </div>
        </Show>
        <p class={heading}>Accounts</p>
        <For each={props.channels} fallback={<p class="t-meta px-2.5 py-1.5 text-muted-foreground">No accounts yet.</p>}>
          {(channel) => (
            <label class={option}>
              <input class="shrink-0 accent-primary" type="checkbox" checked={props.value.channels.has(channel.id)} onChange={() => props.onChange({ ...props.value, channels: toggled(props.value.channels, channel.id) })} />
              <AccountMark network={channel.network} size={18} />
              <span class="min-w-0 truncate font-medium" title={channel.handle}>{channel.handle}</span>
              <span class="ml-auto shrink-0 text-muted-foreground">{NETWORK_LABELS[channel.network]}</span>
            </label>
          )}
        </For>
        <div class="mt-1.5 border-t border-rule pt-1.5">
          <p class={heading}>State</p>
          <For each={STATE_ORDER}>
            {(group) => (
              <label class={option}>
                <input class="accent-primary" type="checkbox" checked={props.value.states.has(group)} onChange={() => props.onChange({ ...props.value, states: toggled(props.value.states, group) })} />
                {STATE_GROUPS[group].label}
              </label>
            )}
          </For>
        </div>
        <Show when={filterCount(props.value) > 0}>
          <button class={buttonVariants({ variant: "ghost", size: "sm", class: "mt-1.5 h-8 w-full justify-start rounded-lg border-t border-rule px-2.5 text-primary hover:bg-accent/60" })} type="button" onClick={() => props.onChange(NO_FILTER)}>Clear filter</button>
        </Show>
      </PopoverContent>
    </Popover>
  )
}
