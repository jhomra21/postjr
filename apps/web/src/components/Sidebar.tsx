import type { Channel, Publication } from "@j-post/domain/api"
import type { Network } from "@j-post/domain/networks"
import { createMemo, For, Loading, Show } from "solid-js"
import { getChannels, getHealth, getMe, getPublications } from "../api.ts"
import { dayLabel, excerpt, formatTime, NETWORK_LABELS, startOfDay } from "../format.ts"
import { authClient } from "../session.ts"
import { Icon, type IconName } from "./Icons.tsx"
import { AccountMark, FerryMark } from "./Marks.tsx"
import { buttonVariants } from "../ui/button.tsx"
import { Skeleton } from "../ui/skeleton.tsx"

const NAV: ReadonlyArray<readonly [href: string, label: string, icon: IconName]> = [
  ["/calendar", "Calendar", "calendar"],
  ["/agenda", "Agenda", "agenda"],
  ["/canvas", "Canvas", "canvas"],
  ["/compose", "Compose", "compose"],
  ["/history", "History", "history"],
  ["/settings", "Settings", "settings"],
]

/**
 * Reloads after signing out. A session request still in flight from sign-in
 * can otherwise land after sign-out and restore the old session in the
 * client; the reload also closes the events socket and drops cached data.
 */
const signOut = async () => {
  await authClient.signOut()
  window.location.assign("/")
}

/** Networks this instance can connect, in the order the Accounts page offers them. */
const offered = (health: { networks: Record<"threads" | "instagram" | "tiktok" | "x", boolean>; testNetwork: boolean }): ReadonlyArray<Network> => [
  "bluesky",
  "mastodon",
  ...(["threads", "instagram", "tiktok", "x"] as const).filter((n) => health.networks[n]),
  ...(health.testNetwork ? (["fake"] as const) : []),
]

const row = "flex h-[34px] items-center gap-2.5 rounded-full px-2.5 text-[13px] text-foreground hover:bg-accent/60"

const Accounts = () => {
  const channels = createMemo(() => getChannels())
  const health = createMemo(() => getHealth())
  const connected = () => new Set(channels().map((c) => c.network))
  const missing = () => offered(health()).filter((n) => !connected().has(n))
  return (
    <div class="mt-5">
      <div class="px-2.5 pb-1.5 text-xs text-muted-foreground">Accounts</div>
      <For each={channels()}>
        {(c) => (
          <a class={row} href="/accounts" data-testid="sidebar-account" data-status={c.status}>
            <AccountMark network={c.network} />
            <span class="min-w-0 flex-1 truncate">{c.handle}</span>
            <Show when={c.status === "needs_reconnect"}>
              <i class="h-[7px] w-[7px] shrink-0 rounded-full bg-ochre" title="Needs reconnecting" />
            </Show>
          </a>
        )}
      </For>
      <For each={missing()}>
        {(network) => (
          <a class={`${row} text-muted-foreground`} href="/accounts">
            <AccountMark network={network} off />
            <span class="min-w-0 flex-1 truncate">{NETWORK_LABELS[network]}</span>
            <span class="text-xs">Connect</span>
          </a>
        )}
      </For>
    </div>
  )
}

/** The earliest scheduled copy still ahead, and the warning for an account that needs reconnecting. */
const Departures = () => {
  const scheduled = createMemo(() => getPublications("scheduled"))
  const channels = createMemo(() => getChannels())
  const next = () => {
    const now = Date.now()
    return scheduled().reduce<Publication | undefined>((best, p) => (p.dueAt > now && (!best || p.dueAt < best.dueAt) ? p : best), undefined)
  }
  const broken = () => channels().filter((c) => c.status === "needs_reconnect")
  const atRisk = (channel: Channel) => scheduled().filter((p) => p.channelId === channel.id).length
  const when = (dueAt: number) => {
    const label = dayLabel(startOfDay(dueAt), new Date())
    return `${formatTime(dueAt)} ${label === "Today" || label === "Tomorrow" ? label.toLowerCase() : label}`
  }
  return (
    <>
      <div class="mt-auto flex items-center gap-2.5 rounded-card bg-card p-3 text-xs leading-[1.45]" data-testid="next-departure">
        <FerryMark size={30} />
        <div class="min-w-0">
          <span class="text-muted-foreground">Next departure</span>
          <br />
          <Show when={next()} fallback={<span>Nothing scheduled</span>}>
            {(p) => <span class="block truncate">{when(p().dueAt)} · {excerpt(p().text, 40)}</span>}
          </Show>
        </div>
      </div>
      <Show when={broken().length > 0}>
        <div class="mt-3 rounded-card border border-notice-line bg-notice px-3 py-2.5 text-xs leading-[1.45] text-notice-ink" role="status" data-testid="reconnect-notice">
          <For each={broken()}>
            {(c, i) => (
              <>
                {i() > 0 && ", "}
                <strong>{c.handle}</strong>
              </>
            )}
          </For>{" "}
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

const Workspace = () => {
  const me = createMemo(() => getMe())
  return <div class="truncate px-2 pb-3 text-xs text-muted-foreground">{me().name} · personal workspace</div>
}

const User = () => {
  const me = createMemo(() => getMe())
  return (
    <div class="mt-3 flex items-center gap-2.5 px-2 py-1.5 text-xs text-muted-foreground">
      <span class="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-foreground">{me().name.slice(0, 1).toUpperCase()}</span>
      <span class="min-w-0 truncate">{me().name}</span>
      <span>·</span>
      <button class="hover:text-foreground" type="button" onClick={signOut}>Sign out</button>
    </div>
  )
}

/** The left column: mark, New post, the six destinations, accounts, the next departure and the reconnect warning. */
export const Sidebar = (props: { onNavigate?: () => void }) => (
  <aside class="flex min-h-full flex-col px-3.5 py-[18px] [&>*]:shrink-0" onClick={(e) => e.target instanceof HTMLAnchorElement && props.onNavigate?.()}>
    <div class="flex items-center gap-2.5 px-2 py-1">
      <FerryMark />
      <span class="font-display text-[17px] font-semibold">J-Post</span>
    </div>
    <Loading fallback={<div class="px-2 pb-3"><Skeleton class="h-3 w-36" /></div>}>
      <Workspace />
    </Loading>
    <a class={buttonVariants({ class: "mx-1 mb-3.5" })} href="/compose">
      <Icon name="compose" />
      New post
    </a>
    <nav class="flex flex-col gap-px">
      <For each={NAV}>
        {([href, label, icon]) => (
          <a class="flex h-[34px] items-center gap-2.5 rounded-full px-2.5 text-sm text-[#3d4756] hover:bg-accent/60" href={href}>
            <Icon name={icon} class="text-muted-foreground" />
            <span>{label}</span>
          </a>
        )}
      </For>
    </nav>
    <Loading>
      <Accounts />
      <Departures />
      <User />
    </Loading>
  </aside>
)
