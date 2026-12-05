import type { Channel, Group } from "@postjr/domain/api"
import { trialReadsMessage } from "@postjr/domain/billing"
import { accountHint, RECONNECT_NOTICE_MS, TIKTOK_DRAFTS_HINT, TIKTOK_READS_UNAVAILABLE, unavailableLabel } from "@postjr/domain/networks"
import { useSearchParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { api, getAnalytics, getBilling, getChannels, getGroups, getHealth, getMe, getPublications, getUpcoming } from "../api.ts"
import { Account, Avatar } from "../components/Account.tsx"
import { AddAccount } from "../components/AddAccount.tsx"
import { NO_FILTER, saveFilter } from "../components/CalendarFilter.tsx"
import { DiscordChannels } from "../components/DiscordChannels.tsx"
import { ChooseChannels } from "../components/ChooseChannels.tsx"
import { Icon } from "../components/Icons.tsx"
import { AccountMark } from "../components/Marks.tsx"
import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { TelegramConnect } from "../components/TelegramConnect.tsx"
import { byId } from "../components/PublicationItem.tsx"
import { channelName, excerpt, followersText, formatAgo, formatDateTime, formatDayMonth, isScheduled, awaitingApprovalNetworks, NETWORK_LABELS, networkShortLabel, offeredNetworks, waitsForPlan } from "../format.ts"
import { field, useAction } from "../form.ts"
import { Badge } from "../ui/badge.tsx"
import { Button, buttonVariants } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"
import { closeMenu, Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Switch } from "../ui/switch.tsx"
import { Textarea } from "../ui/textarea.tsx"
import { toast } from "../ui/toast.tsx"
import { useNarrow } from "../viewport.ts"

const menuItem = buttonVariants({ variant: "ghost", size: "sm", class: "h-8 w-full justify-start rounded-lg px-2.5 t-body hover:bg-accent disabled:opacity-50" })

const copies = (n: number) => `${n} scheduled ${n === 1 ? "copy" : "copies"}`

/** One row of the connected and the not-connected lists, so both have the same height and padding. */
const ROW = "min-h-[72px] items-center gap-x-3 px-card py-3"

/** A network to connect: mark, name and button on one line, the button dropping under the name when the row is too narrow for both (a name is never cut or broken); help text, when there is any, runs under them at full width. Same 72px as ROW when it is one line (34px button, 19px above and below). */
const ADD_ROW = "flex min-h-[72px] flex-wrap items-center gap-x-3 gap-y-1 px-card py-[19px]"

/** Bluesky has no sign-in page: reconnecting takes a new app password for the same handle. */
const BlueskyReconnect = (props: { channel: Channel; done: () => void }) => {
  const { busy, error, run } = useAction()

  return (
    <form
      class="basis-full mt-1 flex w-full flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)

        if (await run(() => api.connectBluesky(props.channel.handle, field(data, "password"), undefined, props.channel.id))) props.done()
      }}
    >
      <Input class="max-w-xs" name="password" type="password" placeholder="New app password" aria-label={`New app password for ${props.channel.handle}`} required />
      <Button type="submit" pending={busy()}>Reconnect</Button>
      <Show when={error()}>{(m) => <p class="t-meta w-full text-rust-ink" role="alert">{m()}</p>}</Show>
    </form>
  )
}

const WEEK_DAYS = 7
const WEEK = WEEK_DAYS * 24 * 60 * 60 * 1000

const DAY = 24 * 60 * 60 * 1000

/** `lastPost` is when the account's newest published copy went out, when the page has one; `failed` counts its copies that failed in the last week; `drafts` the TikTok drafts PostJr sent it in the last 24 hours; `followers` is its daily follower count over the last week. */
const Row = (props: { channel: Channel; lastPost?: number; failed?: number; drafts?: number; followers?: ReadonlyArray<{ readonly day: string; readonly followers: number }> }) => {
  const { busy, error, run } = useAction()
  const [bluesky, setBluesky] = createSignal(false)
  const [telegram, setTelegram] = createSignal(false)
  const c = () => props.channel
  const upcoming = createMemo(() => getUpcoming())
  const allScheduled = () => upcoming().filter(isScheduled)
  const scheduled = createMemo(() => allScheduled().filter((p) => p.channelId === c().id).toSorted((a, b) => a.dueAt - b.dueAt))
  const broken = () => c().status === "needs_reconnect"

  const reconnect = () => {
    if (c().network === "bluesky") return setBluesky(true)

    if (c().network === "telegram") return setTelegram(true)

    void run(async () => {
      window.location.href = (await api.reconnect(c().id)).url
    }, true)
  }

  // Beside the menu from md up, under the account's words on a phone, where the name row has no room for it.
  const reconnectButton = (cls: string) => (
    <Show when={broken() && c().network !== "fake"}>
      <Button class={cls} type="button" pending={busy()} onClick={reconnect}>Reconnect account</Button>
    </Show>
  )

  /** Every account's line reads "Network", then its display name when it has one, so no two rows are shaped differently. */
  const name = () => c().displayName?.trim() || null
  const narrow = useNarrow()

  // How the connection is doing: when the account last posted, else when PostJr last checked it. A broken account says so in its own words.
  const health = () => (props.lastPost !== undefined ? `Last post ${formatAgo(props.lastPost)}` : c().lastCheckedAt ? `Checked ${formatAgo(c().lastCheckedAt!)}` : null)

  // Recent failures lead the meta line, before the network: they are what the person came to find, and the link opens them in History. A failed state is a dot and a word.
  const failedLink = () => (
    <Show when={props.failed}>
      {(n) => (
        <a
          class="inline-flex items-center gap-1.5 font-medium text-rust-ink underline underline-offset-[3px] [@media(pointer:coarse)]:min-h-11"
          href={`/history?q=${encodeURIComponent(c().handle)}&state=failed`}
          data-testid="account-failed"
        >
          <i class="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
          View {n()} failed {n() === 1 ? "post" : "posts"}
        </a>
      )}
    </Show>
  )

  const activity = () => <Show when={health()}>{(text) => <span data-testid="account-health">{text()}</span>}</Show>

  // What a broken connection last read is out of date, so it says nothing.
  const followers = () => (broken() ? null : followersText(props.followers ?? []))
  // A TikTok account connected before PostJr asked for the permissions to read says so, where its followers would be.
  const server = createMemo(() => getHealth())
  const needsReads = () => !broken() && server().tiktokReads && c().network === "tiktok" && !c().readsNumbers

  // An X account on the free trial: its numbers are not read until the plan starts.
  const billing = createMemo(() => getBilling())
  const waits = () => !broken() && waitsForPlan(c().network, billing())

  // PostJr counts its own sends: it cannot see which drafts the creator finished or deleted, so this is never "N of 5".
  const draftsLine = () => (
    <Show when={props.drafts}>
      {(n) => <span data-testid="account-drafts" title={TIKTOK_DRAFTS_HINT}>{n()} {n() === 1 ? "draft" : "drafts"} sent from PostJr in the last 24 hours</span>}
    </Show>
  )

  const followersLine = () => (
    <>
      <Show when={followers()}>{(text) => <span data-testid="account-followers">{text()}</span>}</Show>
      {draftsLine()}
      <Show when={needsReads()}><span data-testid="account-reads">{TIKTOK_READS_UNAVAILABLE}</span></Show>
      <Show when={waits()}><span data-testid="account-reads-wait">{trialReadsMessage(NETWORK_LABELS[c().network])}</span></Show>
    </>
  )

  // The calendar keeps its filter in this browser, so the link sets it to this account before it opens.
  const showScheduled = () => saveFilter({ ...NO_FILTER, channels: new Set([c().id]) })

  // From md up the count is a link in line 2. A phone has no room for its 44px area, so line 3 states the count and the menu holds the link.
  const scheduledLink = () => (
    <Show when={scheduled().length > 0}>
      <a
        class="link t-meta whitespace-nowrap underline-offset-[3px]"
        href="/calendar"
        data-testid="account-scheduled"
        aria-label={`Show the ${copies(scheduled().length)} for ${c().handle} on the calendar`}
        onClick={showScheduled}
      >
        {scheduled().length} scheduled
      </a>
    </Show>
  )

  return (
    <li class={[ROW, "relative flex flex-wrap", broken() && "bg-notice"]} data-testid="channel" data-status={c().status} title={c().lastCheckedAt ? `Checked ${formatDateTime(c().lastCheckedAt!)}` : undefined}>
      {/* Line 1 is the handle, which wraps only as a whole. A window's line 2 is "Network · name · health"; a phone keeps that to "Network · name" and gives line 3 to "health · what is scheduled". */}
      <Account channel={c()} size="md" class="flex-[1_1_12rem]">
        <p class={["t-task whitespace-normal break-words", narrow() && "mr-11"]} title={c().handle}>{c().handle}</p>
        <p class="t-meta dot-list items-center whitespace-normal text-muted-foreground">
          <Show when={!narrow()}>{failedLink()}</Show>
          <span>{NETWORK_LABELS[c().network]}</span>
          <Show when={name()}><span data-essential>{name()}</span></Show>
          {/* A sign-in that cannot be renewed (LinkedIn's 60 days) says when it ends, in the last week. */}
          <Show when={!broken() && c().reconnectBy !== null && c().reconnectBy! - Date.now() <= RECONNECT_NOTICE_MS}>
            <span data-essential class="font-medium text-ochre-ink" data-testid="account-reconnect-by">Reconnect by {formatDayMonth(new Date(c().reconnectBy!))}</span>
          </Show>
          <Show when={!narrow() && !broken()}>{!props.failed && activity()}{scheduledLink()}</Show>
          <Show when={!narrow()}>{followersLine()}</Show>
        </p>
        <Show when={narrow() && (props.failed || props.drafts || followers() || needsReads() || waits() || (!broken() && (health() !== null || scheduled().length > 0)))}>
          <p class="t-meta dot-list items-center whitespace-normal text-muted-foreground">
            {failedLink()}
            <Show when={!broken() && !props.failed}>{activity()}</Show>
            <Show when={!broken() && scheduled().length > 0}><span>{scheduled().length} scheduled</span></Show>
            {followersLine()}
          </p>
        </Show>
      </Account>

      {/* From md up one line: the account's words, then its state on the right. A healthy account says nothing but what is scheduled; a broken one says so in ochre. */}
      <Show when={broken()}>
        <Badge variant="ochre">Needs reconnecting</Badge>
      </Show>
      {/* On a phone the menu sits in the corner beside the handle, so the lines under it keep the row's full width. */}
      <div class={["flex shrink-0 items-center gap-2", narrow() && "absolute top-3 right-2"]}>
        {reconnectButton("max-md:hidden")}
        <Popover>
          <PopoverTrigger class={buttonVariants({ variant: "ghost", size: "icon" })} aria-label={`More actions for ${c().handle}`}>
            <Icon name="more" />
          </PopoverTrigger>
          <PopoverContent align="end" class="w-44" aria-label={`Actions for ${c().handle}`}>
            <Show when={narrow() && scheduled().length > 0}>
              <a class={menuItem} href="/calendar" onClick={showScheduled}>Show on calendar</a>
            </Show>
            <button
              class={menuItem}
              type="button"
              disabled={busy()}
              onClick={(e) => {
                closeMenu(e.currentTarget)
                void run(() => api.checkChannel(c().id))
              }}
            >
              Check
            </button>
            <Show when={!broken() && c().network !== "fake"}>
              <button
                class={menuItem}
                type="button"
                disabled={busy()}
                onClick={(e) => {
                  closeMenu(e.currentTarget)
                  reconnect()
                }}
              >
                Reconnect
              </button>
            </Show>
            <Dialog>
              <DialogTrigger class={[menuItem, "text-rust-ink"]} disabled={busy()}>Disconnect</DialogTrigger>
              <DialogContent role="alertdialog" class="overflow-x-hidden">
                <DialogHeader>
                  <DialogTitle class="wrap-anywhere">Disconnect {channelName(c())}?</DialogTitle>
                  <DialogDescription class="wrap-anywhere">
                    {scheduled().length > 0 ? `${copies(scheduled().length)} will be cancelled.` : "Nothing is scheduled for it."} PostJr forgets its sign-in.
                  </DialogDescription>
                </DialogHeader>
                <Show when={scheduled().length > 0}>
                  <ul class="t-meta max-h-44 space-y-1 overflow-y-auto" aria-label="Copies it will cancel">
                    <For each={scheduled()} keyed={byId}>
                      {(p) => (
                        <li class="flex gap-2" data-testid="cancelled-copy">
                          <span class="shrink-0 text-muted-foreground">{formatDateTime(p().dueAt)}</span>
                          <span class="min-w-0 truncate">{excerpt(p().text, 60)}</span>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
                <DialogFooter>
                  <DialogClose variant="secondary">Keep</DialogClose>
                  <DialogClose
                    variant="destructive"
                    onClick={(e) => {
                      closeMenu(e.currentTarget)
                      void run(() => api.disconnect(c().id))
                    }}
                  >
                    Disconnect
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </PopoverContent>
        </Popover>
      </div>
      <Show when={broken()}>
        <div class="t-meta basis-full space-y-2 pl-[42px] text-ochre-ink">
          <p>
            {c().lastError ?? "Sign in again to keep posting."}
            <Show when={scheduled().length > 0}> {copies(scheduled().length)} will not go out.</Show>
          </p>
          {reconnectButton("min-h-11 w-full md:hidden")}
        </div>
      </Show>
      <Show when={error()}>{(m) => <p class="t-meta basis-full pl-[42px] text-rust-ink">{m()}</p>}</Show>
      <Show when={bluesky()}>
        <BlueskyReconnect channel={c()} done={() => setBluesky(false)} />
      </Show>
      <Show when={telegram()}>
        <div class="basis-full pl-[42px]"><TelegramConnect channelId={c().id} done={() => setTelegram(false)} /></div>
      </Show>
    </li>
  )
}

/** Members a group's card names before it says "+N more". */
const GROUP_SHOWN = 6

/**
 * One group: its name, whether composing offers it, and which accounts are in
 * it, as a summary; "Manage group" opens what changes them. The card keeps the group as the API last answered it, so a change shows
 * at once and the next save sends the revision the previous one returned; a
 * refused save puts the server's state back. A refetch replaces it.
 */
const GroupCard = (props: { group: Group; channels: ReadonlyArray<Channel> }) => {
  const { busy, error, run } = useAction()
  const [g, setGroup] = createSignal(props.group)
  // A refetch started before the last save answers with an older revision; the card keeps the newer one it already has.
  createEffect(
    () => props.group,
    (group) => {
      if (group.revision >= g().revision) setGroup(group)
    },
  )

  const [managing, setManaging] = createSignal(false)
  const [deleting, setDeleting] = createSignal(false)

  const members = () => {
    const ids = new Set(g().channelIds)

    return props.channels.filter((c) => ids.has(c.id))
  }

  type Patch = { name?: string; publishTarget?: boolean; channelIds?: ReadonlyArray<string>; startingText?: string | null; startingVariants?: Group["startingVariants"] }

  // Saves go one after another, each built from the group the one before returned: fields that save when left send
  // a second edit before the first answers, and it would carry the revision the first made stale.
  let queue: Promise<unknown> = Promise.resolve()

  const save = (edit: (current: Group) => Patch) => {
    const next = queue.then(async () => {
      const before = g()
      const patch = edit(before)
      setGroup({ ...before, ...patch })
      const ok = await run(async () => setGroup(await api.updateGroup(before.id, { ...patch, expectedRevision: before.revision })))

      if (!ok) setGroup(before)
    })

    queue = next

    return next
  }

  // Memos, so a field's props are set again only when they changed: Textarea spreads its props, and one changing prop
  // writes them all, so a save landing while someone types in another field would put that field's old value back.
  const groupName = createMemo(() => g().name)
  const startingText = createMemo(() => g().startingText ?? "")
  const startingFor = (channelId: string) => g().startingVariants.find((v) => v.channelId === channelId)?.body ?? ""
  const communityFor = (channelId: string) => g().startingVariants.find((v) => v.channelId === channelId)?.xCommunityId ?? ""

  /** An account's own starting content replaces its entry; an entry with no text and no community is removed. */
  const saveStartingFor = (channelId: string, change: { body?: string; xCommunityId?: string }) =>
    save((current) => {
      const before = current.startingVariants.find((v) => v.channelId === channelId)
      const body = (change.body ?? before?.body ?? "") || null
      const xCommunityId = (change.xCommunityId ?? before?.xCommunityId ?? "") || null

      return { startingVariants: [...current.startingVariants.filter((v) => v.channelId !== channelId), ...(body === null && xCommunityId === null ? [] : [{ channelId, body, xCommunityId }])] }
    })

  const toggle = (channelId: string) => save((current) => ({ channelIds: current.channelIds.includes(channelId) ? current.channelIds.filter((id) => id !== channelId) : [...current.channelIds, channelId] }))

  return (
    <li class={[cardClass, "flex min-w-0 flex-col gap-2.5 p-card"]} data-testid="group">
      {/* The card is a summary: the name, what the group does, who is in it. Everything that changes it is behind "Manage group". */}
      <h3 class="t-head min-w-0 wrap-anywhere" title={g().name}>{g().name}</h3>
      <p class="t-meta dot-list text-muted-foreground">
        <span data-testid="group-count">{members().length} {members().length === 1 ? "account" : "accounts"}</span>
        <span>{g().publishTarget ? "Shown in composer" : "Not shown in composer"}</span>
        <Show when={g().startingText || g().startingVariants.length > 0}><span data-testid="group-starting">Has starting text</span></Show>
      </p>
      <Show when={members().length > 0} fallback={<p class="t-meta text-muted-foreground" data-testid="group-members">No accounts yet</p>}>
        {/* Each member is its own line of picture, network mark and handle; a group past six says how many more. */}
        <ul class="t-meta flex flex-wrap gap-x-4 gap-y-2" data-testid="group-members" aria-label={`Accounts in ${g().name}`}>
          <For each={members().slice(0, GROUP_SHOWN)} keyed={(c) => c.id}>{(c) => <li class="max-w-full min-w-0"><Account channel={c()} size="sm" label /></li>}</For>
          <Show when={members().length > GROUP_SHOWN}><li class="self-center text-muted-foreground">+{members().length - GROUP_SHOWN} more</li></Show>
        </ul>
      </Show>
      <div class="mt-1 flex justify-end border-t border-rule pt-3">
        <Button variant="secondary" type="button" aria-label={`Manage group ${g().name}`} onClick={() => setManaging(true)}>Manage group</Button>
      </div>
      <Dialog open={managing()} onOpenChange={setManaging}>
        <DialogContent class="w-[min(440px,calc(100vw-2rem))] overflow-x-hidden">
          <DialogHeader>
            <DialogTitle class="wrap-anywhere">Manage group {g().name}</DialogTitle>
            <DialogDescription>Who is in it, whether composing offers it, and the text a new post starts with.</DialogDescription>
          </DialogHeader>
          <DialogBody>
          <div class="space-y-4">
            <label class="block">
              <span class="label">Group name</span>
              <Input
                aria-label={`Group name: ${g().name}`}
                title={g().name}
                value={g().name}
                disabled={busy()}
                onChange={(e) => {
                  const name = e.currentTarget.value.trim()

                  if (name && name !== g().name) void save(() => ({ name }))
                  // A blank name is not saved; the field goes back to the saved one so it does not look saved.
                  else e.currentTarget.value = g().name
                }}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            </label>
            <label class="t-body flex items-center justify-between gap-2.5 [@media(pointer:coarse)]:min-h-11">
              Show in composer
              <Switch checked={g().publishTarget} disabled={busy()} onChange={(e) => { const checked = e.currentTarget.checked; void save(() => ({ publishTarget: checked })) }} />
            </label>
            <fieldset>
              <legend class="label">Members</legend>
              <For each={props.channels}>
                {(c) => (
                  <label class={buttonVariants({ variant: "ghost", size: "sm", class: "h-[30px] gap-2 rounded-lg px-2 t-meta hover:bg-accent [@media(pointer:coarse)]:h-11" })}>
                    <input type="checkbox" checked={g().channelIds.includes(c.id)} disabled={busy()} aria-label={`${g().name}: ${channelName(c)}`} onChange={() => void toggle(c.id)} />
                    <Avatar channel={c} size="sm" decorative />
                    <span class="truncate">{c.handle}</span>
                  </label>
                )}
              </For>
            </fieldset>
            <label class="block">
              <span class="label">Starting text</span>
              <Textarea
                aria-label={`Starting text for ${groupName()}`}
                value={startingText()}
                onChange={(e) => {
                  const text = e.currentTarget.value

                  if (text !== startingText()) void save(() => ({ startingText: text === "" ? null : text }))
                }}
              />
              <span class="t-meta mt-1 block text-muted-foreground">Choosing the group in the composer starts an empty post with this text.</span>
            </label>
            <Show when={members().length > 0}>
              <fieldset class="space-y-2">
                <legend class="label">Starting content for one account</legend>
                <For each={members()} keyed={(c) => c.id}>
                  {(c) => {
                    const own = createMemo(() => startingFor(c().id))
                    const community = createMemo(() => communityFor(c().id))

                    return (
                      <label class="block">
                        <span class="t-meta flex items-center gap-2"><Avatar channel={c()} size="sm" decorative /><span class="truncate">{c().handle}</span></span>
                        <Textarea
                          aria-label={`${groupName()} starting text for ${channelName(c())}`}
                          placeholder="Uses the starting text above"
                          value={own()}
                          onChange={(e) => {
                            const body = e.currentTarget.value

                            if (body !== own()) void saveStartingFor(c().id, { body })
                          }}
                        />
                        <Show when={c().network === "x"}>
                          <span class="t-meta mt-2 block text-muted-foreground">X Community</span>
                          <Input
                            aria-label={`${groupName()} X Community for ${channelName(c())}`}
                            placeholder="X Community link or number"
                            value={community()}
                            onChange={(e) => {
                              const text = e.currentTarget.value.trim()

                              if (text !== community()) void saveStartingFor(c().id, { xCommunityId: text })
                            }}
                          />
                        </Show>
                      </label>
                    )
                  }}
                </For>
              </fieldset>
            </Show>
            <Show when={error()}>{(m) => <p class="t-meta text-rust-ink" role="alert">{m()}</p>}</Show>
          </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="destructive" type="button" disabled={busy()} onClick={() => (setManaging(false), setDeleting(true))}>Delete group</Button>
            <DialogClose variant="secondary">Done</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={deleting()} onOpenChange={setDeleting}>
        <DialogContent role="alertdialog" class="overflow-x-hidden">
          <DialogHeader>
            <DialogTitle class="wrap-anywhere">Delete group {g().name}?</DialogTitle>
            <DialogDescription class="wrap-anywhere">
              {members().length > 0 ? `${members().map((c) => c.handle).join(", ")} stay connected.` : "It has no accounts."}{g().publishTarget ? " It stops being offered when composing." : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose variant="secondary">Keep</DialogClose>
            <DialogClose variant="destructive" onClick={() => void run(() => api.deleteGroup(g().id))}>Delete group</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  )
}

/** On a phone the header's buttons drop their plus icon and some padding, so "Accounts" keeps its whole word beside them down to 375px. */
const PHONE_HEADER_BUTTON = "max-sm:px-2 max-sm:[&>svg]:hidden"

const NewGroup = (props: { class?: string }) => {
  const { busy, error, run } = useAction()

  return (
    <Popover>
      <PopoverTrigger class={[buttonVariants({ variant: "secondary" }), props.class]}>
        <Icon name="plus" />
        New group
      </PopoverTrigger>
      <PopoverContent align="end" class="w-72 p-3" aria-label="New group">
        <form
          class="grid gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget

            if (await run(() => api.createGroup({ name: field(form, "name").trim() }))) {
              form.reset()
              closeMenu(form)
            }
          }}
        >
          <Input name="name" placeholder="Group name, e.g. Personal" aria-label="New group name" required />
          <Show when={error()}>{(m) => <p class="t-meta text-rust-ink" role="alert">{m()}</p>}</Show>
          <Button type="submit" pending={busy()}>Create group</Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

/** Drawn only once a group exists; until then "New group" in the header is the way in. */
const Groups = (props: { groups: ReadonlyArray<Group>; channels: ReadonlyArray<Channel> }) => (
  <section class="space-y-3" aria-labelledby="groups-heading">
    <h2 class="t-head" id="groups-heading">Groups</h2>
    {/* auto-fit drops empty tracks, so one group takes the row instead of leaving half of it blank. */}
    <ul class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-3">
      <For each={props.groups} keyed={(g) => g.id}>{(g) => <GroupCard group={g()} channels={props.channels} />}</For>
    </ul>
  </section>
)

export const Accounts = () => {
  const channels = createMemo(() => getChannels())
  const groups = createMemo(() => getGroups())
  const health = createMemo(() => getHealth())
  const me = createMemo(() => getMe())
  const [search] = useSearchParams<{ error?: string; connected?: string; reconnected?: string; discordPick?: string; choose?: string; network?: string }>()
  // What the consent page sent back is read once and taken out of the address, so a reload does not show the same banner or dialog again.
  const landed = { error: search.error, connected: search.connected, reconnected: search.reconnected, discordPick: search.discordPick, choose: search.network === "slack" ? search.choose : undefined }
  const [discordPick, setDiscordPick] = createSignal(landed.discordPick)
  const [slackChoose, setSlackChoose] = createSignal(landed.choose)

  if (landed.error || landed.connected || landed.reconnected || landed.discordPick || landed.choose) history.replaceState(null, "", location.pathname)
  const broken = () => channels().filter((c) => c.status === "needs_reconnect").length
  // Accounts that need reconnecting lead the list; the rest keep their order.
  const sorted = () => channels().toSorted((a, b) => Number(b.status === "needs_reconnect") - Number(a.status === "needs_reconnect"))
  // The test network is a fixture for checks; it is offered in Add account but is not a network to invite someone to connect.
  // An account is one of several a network can have, so every offered network stays; those with no account yet come first.
  const connected = createMemo(() => new Set(channels().map((c) => c.network)))
  const addable = () => offeredNetworks(health(), me()).filter((n) => n !== "fake").toSorted((a, b) => Number(connected().has(a)) - Number(connected().has(b)))
  // Newest published copy per account among the latest page of published copies (the API has no per-account "last post"); an account with none there says when it was last checked instead.
  const published = createMemo(() => getPublications("published"))

  const lastPost = createMemo(() => {
    const latest = new Map<string, number>()

    for (const p of published()) latest.set(p.channelId, Math.max(latest.get(p.channelId) ?? 0, p.dueAt))

    return latest
  })

  // Drafts sent to each TikTok inbox in the last 24 hours, among the latest page of published copies; one marked deleted is gone from the inbox.
  const drafts = createMemo(() => {
    const since = Date.now() - DAY
    const counts = new Map<string, number>()

    for (const p of published()) if (p.inbox && p.deletion === null && p.publishedAt !== null && p.publishedAt >= since) counts.set(p.channelId, (counts.get(p.channelId) ?? 0) + 1)

    return counts
  })

  // Failed copies per account in the last week, among the latest page of failed copies.
  const failed = createMemo(() => getPublications("failed"))
  // One read of the stored numbers gives every account's follower series.
  const analytics = createMemo(() => getAnalytics(WEEK_DAYS))
  const followers = createMemo(() => new Map(analytics().followers.map((f) => [f.channelId, f.points])))

  const failedWeek = createMemo(() => {
    const since = Date.now() - WEEK
    const counts = new Map<string, number>()

    for (const p of failed()) if (p.dueAt >= since) counts.set(p.channelId, (counts.get(p.channelId) ?? 0) + 1)

    return counts
  })

  // Names the account that came back, so a sign-in as the wrong account is seen at once. A toast, not a line in the page: it goes by itself and can be closed, and nothing under it moves.
  const landedChannel = () => {
    const id = landed.reconnected ?? landed.connected

    return id ? channels().find((c) => c.id === id) : undefined
  }

  createEffect(landedChannel, (channel, before) => {
    if (channel && !before) toast({ key: "account-landed", title: `${landed.reconnected ? "Reconnected" : "Connected"} ${channelName(channel)}.`, networks: [channel.network] })
  })

  const count = () => (
    <>
      {channels().length} {channels().length === 1 ? "account" : "accounts"}
      <Show when={broken() > 0}>
        {" "}· <span class="font-medium text-ochre-ink">{broken()} {broken() === 1 ? "needs" : "need"} reconnecting</span>
      </Show>
    </>
  )

  return (
    <>
      {/* On a phone the title and both buttons share the top row and the count goes under the title; from 768px the count sits before New group. */}
      <PageHeader title="Accounts" narrow="split" inline finding={<span class="md:hidden" data-testid="account-count">{count()}</span>}>
        <span class="t-meta text-muted-foreground max-md:hidden" data-testid="account-count">{count()}</span>
        <NewGroup class={PHONE_HEADER_BUTTON} />
        <AddAccount class={PHONE_HEADER_BUTTON} />
      </PageHeader>
      <PageBody template="split" class="space-y-8">
        <Show when={landed.error}>{(m) => <p class="t-body rounded-field bg-rust-soft p-3 text-rust-ink" role="alert">{m()}</p>}</Show>
        <Show when={discordPick()}>{(pick) => <DiscordChannels pick={pick()} onClose={() => setDiscordPick(undefined)} />}</Show>
        <Show when={slackChoose()} keyed>
          {(state) => <ChooseChannels network="slack" state={state} done={() => setSlackChoose(undefined)} />}
        </Show>
          {/* From 1200px: the connected accounts and then Groups at the left, Add an account in a side column; below that one column in the same order. */}
          <div class="space-y-8 min-[75rem]:grid min-[75rem]:grid-cols-[minmax(520px,1fr)_360px] min-[100rem]:grid-cols-[minmax(520px,1fr)_420px] min-[75rem]:items-start min-[75rem]:gap-x-6 min-[75rem]:space-y-0">
          <div class="min-w-0 space-y-8">
            <Show when={channels().length > 0} fallback={<p class="t-body text-muted-foreground">No accounts yet. Use Add account to connect one.</p>}>
              <ul class="divide-y divide-rule overflow-hidden card-surface">
                <For each={sorted()} keyed={(c) => c.id}>{(c) => <Row channel={c()} lastPost={lastPost().get(c().id)} failed={failedWeek().get(c().id)} drafts={drafts().get(c().id)} followers={followers().get(c().id)} />}</For>
              </ul>
            </Show>
            <Show when={groups().length > 0}><Groups groups={groups()} channels={channels()} /></Show>
          </div>
          <div class="min-w-0 space-y-8">
          <Show when={channels().length > 0 && addable().length > 0}>
            {/* No visible heading: the Connect buttons say what the list is for. */}
            <section aria-label="Add an account">
              <ul class="divide-y divide-rule overflow-hidden card-surface">
                <For each={addable()}>
                  {(n) => (
                    <li class={ADD_ROW} data-testid="addable">
                      <span aria-hidden="true"><AccountMark network={n} size={32} off={!connected().has(n)} /></span>
                      <span class="t-task flex-1 whitespace-nowrap">{networkShortLabel(n)}</span>
                      <span class="ml-auto"><AddAccount variant="secondary" network={n} /></span>
                      {/* A network that already has an account says how to reach a different one: it connects whoever is signed in there. Under the name: 32px mark + 12px gap. */}
                      <Show when={connected().has(n) && accountHint(n)}>{(hint) => <span class="t-meta basis-full pl-11 text-muted-foreground" data-testid="account-hint">{hint()}</span>}</Show>
                    </li>
                  )}
                </For>
                <For each={awaitingApprovalNetworks(health(), me())}>
                  {(n) => (
                    <li class={[ROW, "flex flex-wrap"]} data-testid="awaiting-approval">
                      <span aria-hidden="true"><AccountMark network={n.id} size={32} off /></span>
                      <span class="t-task min-w-0 flex-1 truncate">{n.label}</span>
                      <span class="t-meta text-muted-foreground">{unavailableLabel(n)}</span>
                    </li>
                  )}
                </For>
              </ul>
            </section>
          </Show>
          </div>
          </div>
      </PageBody>
    </>
  )
}
