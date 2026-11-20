import type { Channel, Publication } from "@postjr/domain/api"
import type { JSX } from "@solidjs/web"
import { type Accessor, createContext, createMemo, createSignal, Errored, For, Loading, omit, Show, useContext } from "solid-js"
import { getChannels, getHealth, getMe, getUpcoming, useAttentionCount } from "../api.ts"
import { formatDeparture, isScheduled, offeredNetworks } from "../format.ts"
import { signOut } from "../session.ts"
import { MOD } from "../shell.ts"
import { Account, AccountSet } from "./Account.tsx"
import { Icon, type IconName } from "./Icons.tsx"
import { openSupport } from "./Support.tsx"
import { LoadFailed } from "./LoadFailed.tsx"
import { FerryMark } from "./Marks.tsx"
import { useAccountOf } from "./PublicationItem.tsx"
import { buttonVariants } from "../ui/button.tsx"
import { Kbd } from "../ui/kbd.tsx"
import { closeMenu, Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Separator } from "../ui/separator.tsx"
import { Skeleton } from "../ui/skeleton.tsx"
import { Tooltip, TooltipContent, TooltipLink, TooltipTrigger } from "../ui/tooltip.tsx"

const NAV: ReadonlyArray<readonly [href: string, label: string, icon: IconName]> = [
  ["/calendar", "Calendar", "calendar"],
  ["/agenda", "Agenda", "agenda"],
  ["/history", "History", "history"],
  ["/analytics", "Analytics", "analytics"],
  ["/accounts", "Accounts", "accounts"],
  ["/settings", "Settings", "settings"],
]

/**
 * Whether the sidebar is drawn as the icon rail. The rail hides text with `group-data-[state=collapsed]/sidebar`, but keeps it for screen readers where a name is needed.
 * Every icon sits 16px from the sidebar's left edge in both states (8px padding, then the row's 8px), so in the 48px rail it is already centred:
 * collapsing narrows the rows and clips the column without moving anything, as shadcn/ui's sidebar does.
 */
const CollapsedContext = createContext<Accessor<boolean>>(() => false)

// Rows take the column's width, so they narrow with it as it animates; in the 48px rail that leaves 32px, the icon and its padding.
const rail = "overflow-hidden"

// Words fade out as the column starts to close (`data-fold`, set at once) and leave the layout only once it has closed (`data-state`).
const fade = "transition-opacity duration-100 ease-(--ease-out) motion-reduce:transition-none group-data-[fold=closed]/sidebar:opacity-0"

const row = `relative flex h-[34px] items-center gap-2.5 rounded-field px-2 t-meta text-foreground hover:bg-accent/60 ${rail}`
const text = `min-w-0 flex-1 truncate group-data-[state=collapsed]/sidebar:sr-only ${fade}`
const railOnly = `group-data-[state=collapsed]/sidebar:hidden ${fade}`

/** A link that names itself in a tooltip to its right while the sidebar is the icon rail. */
const RailLink = (props: JSX.AnchorHTMLAttributes<HTMLAnchorElement> & { tip: JSX.Element }) => {
  const collapsed = useContext(CollapsedContext)

  return (
    <Tooltip>
      <TooltipLink {...omit(props, "tip", "class")} class={buttonVariants({ variant: "ghost", size: "sm", class: props.class })} />
      <Show when={collapsed()}>
        <TooltipContent side="right">{props.tip}</TooltipContent>
      </Show>
    </Tooltip>
  )
}

/** A failed read of one small detail (the workspace name, the attention count) leaves it out; the lists below carry the message and Retry. */
const Quiet = (props: { children: JSX.Element }) => <Errored fallback={null}>{props.children}</Errored>

/** Where the account rows, the departure card and the account menu will land. */
const SidebarSkeleton = () => (
  <div class="mt-5 space-y-2">
    <Skeleton class="h-[34px] rounded-field" />
    <Skeleton class="h-[34px] rounded-field" />
    <Skeleton class="h-[34px] rounded-field" />
  </div>
)

const WorkspaceName = () => {
  const me = createMemo(() => getMe())

  return (
    <Quiet>
      <Loading fallback={<div class="t-meta mt-0.5 h-[18px]" />}>
        <div class="t-meta mt-0.5 truncate text-muted-foreground" title={me().workspaceName}>{me().workspaceName}</div>
      </Loading>
    </Quiet>
  )
}

const AgendaBadge = () => {
  const attention = useAttentionCount()

  return (
    <Show when={attention() > 0}>
      <span class={`t-meta font-semibold tabular-nums text-rust-ink ${railOnly}`} title={`${attention()} ${attention() === 1 ? "needs" : "need"} attention`} role="img" aria-label={`${attention()} ${attention() === 1 ? "needs" : "need"} attention`}>{attention()}</span>
    </Show>
  )
}

const AgendaTip = () => {
  const attention = useAttentionCount()

  return <Show when={attention() > 0}> · {attention()} {attention() === 1 ? "needs" : "need"} attention</Show>
}

/** Accounts that need reconnecting, on the Accounts row. */
const useReconnectCount = () => {
  const channels = createMemo(() => getChannels())

  return () => channels().filter((c) => c.status === "needs_reconnect").length
}

const AccountsBadge = () => {
  const broken = useReconnectCount()

  return (
    <Show when={broken() > 0}>
      <span class={`t-meta font-semibold tabular-nums text-ochre-ink ${railOnly}`} title="Needs reconnecting" data-testid="accounts-badge">{broken()}</span>
    </Show>
  )
}

const AccountsTip = () => {
  const broken = useReconnectCount()

  return <Show when={broken() > 0}> · {broken()} {broken() === 1 ? "needs" : "need"} reconnecting</Show>
}

/** More connected accounts than this fold behind a disclosure, so the sidebar's lower half stays the departure card and the account menu. */
const FOLDED_AFTER = 3

const Accounts = () => {
  const collapsed = useContext(CollapsedContext)
  const channels = createMemo(() => getChannels())
  const health = createMemo(() => getHealth())
  const connected = () => new Set(channels().map((c) => c.network))
  const me = createMemo(() => getMe())
  const missing = () => offeredNetworks(health(), me()).filter((n) => !connected().has(n))
  const [open, setOpen] = createSignal(false)
  const folded = () => channels().length > FOLDED_AFTER
  const broken = () => channels().some((c) => c.status === "needs_reconnect")
  // The rail lists the same rows as the column, so collapsing adds or removes nothing; a folded list keeps its chevron to open it.
  const listed = () => !folded() || open()

  return (
    <div class="mt-5">
      {/* Invisible in the rail, not removed, so the rows under it keep their place. */}
      <Show when={folded()} fallback={<div class={`truncate px-2 pb-1.5 t-meta text-muted-foreground group-data-[state=collapsed]/sidebar:invisible ${fade}`}>Connected accounts</div>}>
        <button
          class={buttonVariants({ variant: "ghost", size: "sm", class: [`${row} w-full justify-start px-2! text-left text-muted-foreground`] })}
          title={collapsed() ? `Accounts · ${channels().length}` : undefined}
          type="button"
          aria-expanded={open() ? "true" : "false"}
          aria-controls="sidebar-accounts"
          onClick={() => setOpen(!open())}
        >
          {/* The chevron leads, where every row's icon is, so it stays on the rail's centre line as the column narrows. */}
          <Icon name="chevron" class={`shrink-0 transition-transform duration-150 ease-(--ease-out) motion-reduce:transition-none ${open() ? "rotate-180" : ""}`} />
          <span class={text}>Accounts · {channels().length}</span>
          <Show when={broken() && !open()}><i class="h-[7px] w-[7px] shrink-0 rounded-full bg-ochre" title="An account needs reconnecting" /></Show>
        </button>
      </Show>
      {/* Hidden, not removed: opening the list then costs no rebuild. */}
      {/* An account row is padded 4px, not 8px: its 24px picture then shares the centre line of the 16px icons above it. */}
      <div id="sidebar-accounts" hidden={!listed()}>
        <For each={channels()}>
          {(c) => (
            <RailLink class={`${row} px-1!`} href="/accounts" tip={c.handle} data-testid="sidebar-account" data-status={c.status}>
              <Account channel={c} size="sm" label truncate class={`min-w-0 flex-1 group-data-[state=collapsed]/sidebar:[&>span:last-child]:sr-only [&>span:last-child]:transition-opacity [&>span:last-child]:duration-100 group-data-[fold=closed]/sidebar:[&>span:last-child]:opacity-0`} />
              <Show when={c.status === "needs_reconnect"}>
                <i class="h-[7px] w-[7px] shrink-0 rounded-full bg-ochre group-data-[state=collapsed]/sidebar:absolute group-data-[state=collapsed]/sidebar:top-1.5 group-data-[state=collapsed]/sidebar:right-1.5" title="Needs reconnecting" />
              </Show>
            </RailLink>
          )}
        </For>
      </div>
      {/* Networks with no account are not accounts: one row stands for all of them, and Accounts lists which. */}
      <Show when={missing().length > 0}>
        <RailLink class={`${row} px-2! text-muted-foreground`} href="/accounts" tip="Connect an account" data-testid="sidebar-connect">
          <Icon name="plus" class="size-4 shrink-0" />
          <span class={text}>Connect an account</span>
        </RailLink>
      </Show>
    </div>
  )
}

/** The earliest scheduled copy still ahead, and the warning for an account that needs reconnecting. */
const Departures = () => {
  const upcoming = createMemo(() => getUpcoming())
  const scheduled = () => upcoming().filter(isScheduled)
  const channels = createMemo(() => getChannels())
  const accountOf = useAccountOf()

  const next = () => {
    const now = Date.now()

    return scheduled().reduce<Publication | undefined>((best, p) => (p.dueAt > now && (!best || p.dueAt < best.dueAt) ? p : best), undefined)
  }

  const broken = () => channels().filter((c) => c.status === "needs_reconnect")
  const atRisk = (channel: Channel) => scheduled().filter((p) => p.channelId === channel.id).length

  return (
    <>
      <div class={`relative rounded-card bg-card p-2.5 t-meta group-data-[state=collapsed]/sidebar:hidden ${fade}`} data-testid="next-departure">
        <div class={`min-w-0 flex-1 ${railOnly}`}>
          <span class="text-muted-foreground">Next scheduled post</span>
          <Show when={next()} fallback={<span class="block">Nothing scheduled</span>}>
            {(p) => (
              <>
                <span class="flex items-center gap-x-2">
                  <span class="min-w-0 truncate font-semibold">{formatDeparture(p().dueAt, new Date())}</span>
                  <AccountSet channels={scheduled().filter((c) => c.postId === p().postId).map(accountOf)} logosOnly />
                </span>
                {/* The whole card is this link: its box is stretched over the card. */}
                <a class="line-clamp-2 break-words after:absolute after:inset-0 after:rounded-card" href={`/posts/${p().postId}`} title={p().text}>{p().text}</a>
              </>
            )}
          </Show>
        </div>
      </div>
      <Show when={broken().length > 0}>
        <div class={`mt-3 rounded-card border border-notice-line bg-notice px-3 py-2.5 t-meta wrap-anywhere text-notice-ink ${railOnly}`} role="status" data-testid="reconnect-notice">
          <For each={broken().slice(0, 2)}>
            {(c, i) => (
              <>
                {i() > 0 && ", "}
                <strong>{c.handle}</strong>
              </>
            )}
          </For>
          <Show when={broken().length > 2}> and {broken().length - 2} more</Show>{" "}
          {broken().length === 1 ? "needs" : "need"} reconnecting.
          <Show when={broken().reduce((n, c) => n + atRisk(c), 0)}>
            {(n) => <> {n()} scheduled {n() === 1 ? "copy" : "copies"} will fail without it.</>}
          </Show>{" "}
          <a class="font-semibold underline" href="/accounts">Reconnect</a>
        </div>
      </Show>
    </>
  )
}

const menuItem = buttonVariants({ variant: "ghost", size: "sm", class: "h-9 w-full justify-start gap-2 px-2.5 t-body hover:bg-accent focus-visible:bg-accent" })

/** `side`: beside the sidebar on desktop; above the trigger in the phone's Sheet, which has no room beside it. */
const User = (props: { side: "right" | "top"; onNavigate?: () => void }) => {
  const me = createMemo(() => getMe())
  const initial = () => me().name.slice(0, 1).toUpperCase()

  return (
    <Popover>
      <PopoverTrigger
        class={buttonVariants({ variant: "ghost", class: `mt-3 min-h-10 w-full justify-start gap-2.5 px-1! py-1 text-left t-meta hover:bg-accent/60 ${rail}` })}
        aria-label="Account menu"
      >
        <span class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent t-meta font-semibold text-foreground">{initial()}</span>
        <span class="min-w-0 flex-1 group-data-[state=collapsed]/sidebar:invisible">
          <span class="block truncate">{me().name}</span>
          {/* One line, cut with an ellipsis: the full address is in the title and the account menu. */}
          <span class="block truncate text-muted-foreground" title={me().email}>{me().email}</span>
        </span>
        <Icon name="chevron" class={`text-muted-foreground ${railOnly}`} />
      </PopoverTrigger>
      {/* A raised menu, not a card: the border and the larger shadow keep it apart from the departure card it can sit over on a phone. */}
      {/* In the phone's sheet the menu takes the row's width, so it never runs past the sheet's edge onto the page. */}
      <PopoverContent side={props.side} fitAnchor={props.side === "top"} data-motion="card" class={[props.side === "top" ? "" : "w-max min-w-56 max-w-72", "shadow-[0_12px_36px_rgba(31,42,55,.28)]"]} aria-label="Account">
        <div class="flex items-center gap-2.5 px-2.5 py-2">
          <span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent t-body font-semibold">{initial()}</span>
          <span class="min-w-0 flex-1">
            <span class="block t-body font-semibold wrap-anywhere">{me().name}</span>
            <span class="block t-meta text-muted-foreground wrap-anywhere">{me().email}</span>
          </span>
        </div>
        <Separator class="my-1" />
        <a class={menuItem} href="/settings" onClick={(e) => closeMenu(e.currentTarget)}>
          <Icon name="settings" class="text-muted-foreground" />
          Settings
        </a>
        <button
          class={menuItem}
          type="button"
          onClick={(e) => {
            closeMenu(e.currentTarget)
            props.onNavigate?.()
            openSupport()
          }}
        >
          <Icon name="help" class="text-muted-foreground" />
          Help and feedback
        </button>
        <Separator class="my-1" />
        <button class={menuItem} type="button" onClick={signOut}>
          <Icon name="signOut" class="text-muted-foreground" />
          Sign out
        </button>
      </PopoverContent>
    </Popover>
  )
}

export interface SidebarProps {
  /** Draw the icon rail instead of the full column. */
  readonly collapsed?: boolean
  /** The desktop column (220px, or the 48px rail), rather than the phone's Sheet. */
  readonly docked?: boolean
  /** Where the column is headed while it animates: its words fade out as soon as it starts to close. */
  readonly closing?: boolean
  /** Shows the search row that opens the command palette; the phone's top bar has its own button. */
  readonly onSearch?: () => void
  readonly onNavigate?: () => void
}

/** The left column: mark, New post, search, the five destinations, accounts, the next departure, the reconnect warning and the account menu. */
export const Sidebar = (props: SidebarProps) => {
  const collapsed = () => props.collapsed ?? false

  return (
    <CollapsedContext value={collapsed}>
      <aside
        class={["group/sidebar flex min-h-full flex-col px-2 pt-[25px] pb-[18px] [&>*]:shrink-0", props.docked && "w-full"]}
        data-state={collapsed() ? "collapsed" : "expanded"}
        data-fold={props.closing ? "closed" : "open"}
        onClick={(e) => e.target instanceof HTMLAnchorElement && props.onNavigate?.()}
      >
        {/* The same height in both states, so nothing under it moves. The toggle is not in this row: it sits beside the column's edge (`SidebarToggle`).
            The mark starts 25px down so its centre (38px) is level with a page title's (PageHeader's 22px top and 32px line). */}
        <div class="mb-1 flex h-[58px] items-start gap-2.5 px-[3px] pr-9">
          <FerryMark />
          <div class={`min-w-0 ${railOnly}`}>
            <div class="font-display t-head">PostJr</div>
            <WorkspaceName />
          </div>
        </div>
        <RailLink
          class={buttonVariants({ class: `mb-2 justify-start! gap-2.5! px-2! ${rail}` })}
          href="/compose"
          tip="New post"
        >
          <Icon name="compose" />
          <span class={`whitespace-nowrap group-data-[state=collapsed]/sidebar:sr-only ${fade}`}>New post</span>
        </RailLink>
        <Show when={props.onSearch}>
          {(search) => (
            <Tooltip>
              <TooltipTrigger
                class={buttonVariants({ variant: "ghost", size: "sm", class: `${row} mb-1.5 w-full justify-start px-[9px]! text-left text-muted-foreground` })}
                type="button"
                aria-label="Search"
                aria-keyshortcuts={`${MOD === "⌘" ? "Meta" : "Control"}+K`}
                onClick={search()}
              >
                <Icon name="search" />
                <span class={text} aria-hidden="true">Search</span>
                <span class={`flex gap-0.5 ${railOnly}`} aria-hidden="true">
                  <Kbd>{MOD}</Kbd>
                  <Kbd>K</Kbd>
                </span>
              </TooltipTrigger>
              <Show when={collapsed()}>
                <TooltipContent side="right">
                  Search <Kbd class="ml-1.5 border-transparent bg-white/15 text-white">{MOD}</Kbd> <Kbd class="border-transparent bg-white/15 text-white">K</Kbd>
                </TooltipContent>
              </Show>
            </Tooltip>
          )}
        </Show>
        <nav class="flex flex-col gap-px">
          <For each={NAV}>
            {([href, label, icon]) => (
              <RailLink
                class={`relative flex h-[34px] items-center gap-2.5 rounded-field px-2! t-body text-foreground hover:bg-accent/60 ${rail}`}
                href={href}
                tip={
                  href === "/agenda" || href === "/accounts" ? (
                    <>
                      {label}
                      <Quiet>
                        <Loading>{href === "/agenda" ? <AgendaTip /> : <AccountsTip />}</Loading>
                      </Quiet>
                    </>
                  ) : (
                    label
                  )
                }
              >
                <Icon name={icon} class="text-muted-foreground" />
                <span class={text}>{label}</span>
                {(href === "/agenda" || href === "/accounts") && (
                  <Quiet>
                    <Loading>{href === "/agenda" ? <AgendaBadge /> : <AccountsBadge />}</Loading>
                  </Quiet>
                )}
              </RailLink>
            )}
          </For>
        </nav>
        <LoadFailed compact>
          <Loading fallback={<SidebarSkeleton />}>
            <Accounts />
            {/* Pinned to the bottom in both states: the rail drops the departure card, and the account menu stays where it was. */}
            <div class="mt-auto pt-5">
              <Departures />
              <User side={props.docked ? "right" : "top"} onNavigate={props.onNavigate} />
            </div>
          </Loading>
        </LoadFailed>
      </aside>
    </CollapsedContext>
  )
}

/**
 * The collapse button: level with the PostJr mark at the open column's right end, and under the mark in the rail, on the rail's centre line
 * (the header row is tall enough for both). It glides between the two with the column (same duration and curve as App's grid), so it never jumps.
 */
export const SidebarToggle = (props: { collapsed: boolean; onToggle: () => void }) => (
  <Tooltip>
    <TooltipTrigger
      class={buttonVariants({
        variant: "ghost",
        size: "icon-sm",
        class: [
          // `fixed!`: the button base is `relative`; fixed keeps it out of the column's clipping while it travels.
          "fixed! top-[26px] left-0 z-30 size-6! transition-[translate,background-color,color] duration-250 ease-(--ease-drawer) motion-reduce:transition-none",
          // Open: the column's right end, level with the mark. Rail: centred on 24px, under the mark (which ends at 51px), above New post (87px).
          props.collapsed ? "translate-x-[10px] translate-y-[30px]" : "translate-x-[186px] translate-y-0",
        ],
      })}
      type="button"
      aria-label="Toggle sidebar"
      aria-expanded={props.collapsed ? "false" : "true"}
      aria-keyshortcuts={`${MOD === "⌘" ? "Meta" : "Control"}+B`}
      onClick={props.onToggle}
    >
      <Icon name="panel" />
    </TooltipTrigger>
    <TooltipContent side="right">
      Toggle sidebar <Kbd class="ml-1.5 border-transparent bg-white/15 text-white">{MOD}</Kbd> <Kbd class="border-transparent bg-white/15 text-white">B</Kbd>
    </TooltipContent>
  </Tooltip>
)
