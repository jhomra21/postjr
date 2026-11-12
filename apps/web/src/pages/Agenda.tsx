import type { Channel, Post, Publication } from "@j-post/domain/api"
import { useNavigate } from "@solidjs/router"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getChannels, getPublications, getUpcoming, messageWithProblems, type Pages, useAttentionCount, usePostPages } from "../api.ts"
import type { JSX } from "@solidjs/web"
import { ActionMenu, type MenuAction } from "../components/ActionMenu.tsx"
import { BatchAction, createSelection, DeletePostDialog, isDraft } from "../components/DeletePost.tsx"
import { FirstRun } from "../components/FirstRun.tsx"
import { Icon } from "../components/Icons.tsx"
import { LoadMore } from "../components/LoadMore.tsx"
import { Account, type AccountChannel } from "../components/Account.tsx"
import { Facts } from "../components/Facts.tsx"
import { PageBody, PageHeader, PageLoading } from "../components/PageHeader.tsx"
import { PostActions } from "../components/PostActions.tsx"
import { SelectToggle } from "../components/SelectToggle.tsx"
import { ViewSwitch } from "../components/ViewSwitch.tsx"
import { RepeatMark } from "../components/RepeatMark.tsx"
import { AccountsToggle, byId, failureKey, PostEntry, quietCopies, ResolveUnconfirmed, useAccountOf } from "../components/PublicationItem.tsx"
import { PostChip } from "../components/ReviewBadge.tsx"
import { type CopyGroup, groupCopies, supersededIn } from "../copies.ts"
import { addDays, channelName, dayKey, dayLabel, excerpt, formatDateTime, formatDayMonth, formatTime, formatWeekday, startOfDay, STATE_LABELS, toLocalInput, worstState } from "../format.ts"
import { rowKeys, usePageKeys } from "../keys.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "../ui/sheet.tsx"
import { useNarrow } from "../viewport.ts"

/** Failed copies the Needs attention card lists; History holds the rest. */
const ATTENTION_FAILED = 10

const toRows = (items: ReadonlyArray<Publication>) => groupCopies([...items].sort((a, b) => a.dueAt - b.dueAt))

const byDay = (rows: ReadonlyArray<CopyGroup>) => {
  const days = new Map<string, Array<CopyGroup>>()

  for (const row of rows) {
    const key = dayKey(row.dueAt)
    const day = days.get(key)

    if (day) day.push(row)
    else days.set(key, [row])
  }

  return [...days.values()]
}

/** Schedules every selected draft to the same channels at the same time, one post at a time. */
const ScheduleSelected = (props: { postIds: ReadonlyArray<string>; nameOf: (postId: string) => string; onDone: () => void }) => {
  const all = createMemo(() => getChannels())
  const channels = () => all().filter((c) => c.status === "active")
  const [open, setOpen] = createSignal(false)
  const [targets, setTargets] = createSignal<ReadonlySet<string>>(new Set())
  const [when, setWhen] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [problems, setProblems] = createSignal<ReadonlyArray<string>>([])

  const schedule = async () => {
    const dueAt = when() ? new Date(when()).getTime() : undefined

    // The API publishes a time that has passed at once, which is never what a schedule means.
    if (dueAt !== undefined && !(dueAt > Date.now())) return setProblems(["That time has already passed. Pick a later time."])
    setBusy(true)
    setProblems([])
    const failed: Array<string> = []

    for (const id of props.postIds) await api.schedule(id, [...targets()], dueAt).catch((cause: unknown) => failed.push(`${props.nameOf(id)}: ${messageWithProblems(cause)}`))
    setBusy(false)
    setProblems(failed)

    if (failed.length === 0) {
      setOpen(false)
      props.onDone()
    }
  }

  return (
    <Sheet open={open()} onOpenChange={setOpen}>
      <SheetTrigger class={buttonVariants({ variant: "secondary" })}>Schedule selected</SheetTrigger>
      <SheetContent side="right">
        <div class="space-y-4 p-5 pt-6 t-body">
          <SheetTitle>Schedule {props.postIds.length} {props.postIds.length === 1 ? "draft" : "drafts"}</SheetTitle>
          <fieldset class="space-y-1">
            <legend class="mb-1 font-medium">Publish to</legend>
            <For each={channels()}>
              {(c) => (
                <label class="flex items-center gap-2">
                  <input type="checkbox" checked={targets().has(c.id)}
                    onChange={() => setTargets((s) => (s.has(c.id) ? new Set([...s].filter((x) => x !== c.id)) : new Set([...s, c.id])))} />
                  {channelName(c)}
                </label>
              )}
            </For>
          </fieldset>
          <label class="block">
            <span class="label">When (leave empty to publish now)</span>
            <Input type="datetime-local" aria-label="Schedule selected at" min={toLocalInput(Date.now())} value={when()} onInput={(e) => setWhen(e.currentTarget.value)} />
          </label>
          <Button type="button" disabled={busy() || targets().size === 0} onClick={schedule}>{when() ? "Schedule" : "Publish"} {props.postIds.length}</Button>
          <Show when={problems().length > 0}><ul class="list-disc pl-5 text-rust-ink" role="alert">{problems().map((m) => <li>{m}</li>)}</ul></Show>
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** A copy that needs a word beside its account whatever else is folded: failed, unconfirmed, held back by its account or put back by a rate limit. */
const urgent = (p: Publication, channel?: Channel) => p.state === "failed" || p.state === "unconfirmed" || (p.state === "scheduled" && (channel?.status === "needs_reconnect" || p.attemptCount > 0))

/**
 * One copy as plain text in its row: the account, and what is special about this copy's state. The row's chip already says the post's state,
 * so a copy in that same state does not say it again (a failed copy keeps its reason). `list` draws the account as a row of its own (picture
 * and handle) where the copies are listed one by one; a post with one copy names its handle beside the row's picture.
 */
const Chip = (props: { publication: Publication; account: AccountChannel; channel?: Channel; status: Publication["state"]; list?: boolean }) => {
  const p = () => props.publication
  const said = () => STATE_LABELS[p().state] === STATE_LABELS[props.status]

  const note = () => {
    switch (p().state) {
      case "failed":
        if (said()) return p().errorMessage ? <em class="min-w-0 font-medium text-rust-ink not-italic wrap-anywhere" data-essential>{p().errorMessage}</em> : null

        return <em class="min-w-0 font-medium text-rust-ink not-italic wrap-anywhere" data-essential>failed{p().errorMessage ? ` · ${p().errorMessage}` : ""}</em>
      case "unconfirmed":
        return said() ? null : <em class="font-medium text-rust-ink not-italic">unconfirmed</em>
      case "claimed":
      case "publishing":
      case "processing":
        return said() ? null : <em class="font-medium text-primary not-italic">publishing</em>
      case "published":
        return <em class="font-semibold text-moss-ink not-italic transition-opacity duration-150 ease-(--ease-out) starting:opacity-0 motion-reduce:transition-none">✓</em>
      case "scheduled":
        if (props.channel?.status === "needs_reconnect") return <em class="font-medium text-ochre-ink not-italic">needs reconnect</em>

        // A copy that was tried and put back (a rate limit) goes out again at its new time.
        return p().attemptCount > 0 ? <em class="font-medium text-ochre-ink not-italic">retrying {formatTime(p().dueAt)}</em> : null
      default:
        return null
    }
  }

  return (
    <span class="t-meta flex max-w-full flex-wrap items-center gap-x-1.5 text-muted-foreground" data-testid="publication" data-state={p().state} data-handle={p().handle}>
      <Show when={props.list} fallback={<span class="max-w-full truncate" title={p().handle} data-essential>{p().handle}</span>}>
        <Account channel={props.account} size="sm" label class="max-w-full" />
      </Show>
      {note()}
    </span>
  )
}

/**
 * One post of the schedule in the shared row (`PostEntry`): its send time leads, then picture, words, accounts as one stack, state in words
 * and the "…" menu. A post with one copy names its handle in the meta; with several, a toggle opens the copies one by one, and a copy with
 * something to say (a failure, an account to reconnect) is listed whatever the toggle says.
 */
const AgendaRow = (props: { row: CopyGroup; channels: ReadonlyMap<string, Channel>; accountOf: (p: Publication) => AccountChannel }) => {
  const [open, setOpen] = createSignal(false)
  const copies = () => props.row.copies
  const multi = () => copies().length > 1
  const status = () => worstState(copies())
  const channelOf = (p: Publication) => props.channels.get(p.channelId)
  const folded = (p: Publication) => multi() && !open() && !urgent(p, channelOf(p))
  const chip = (p: Publication) => <Chip publication={p} account={props.accountOf(p)} channel={channelOf(p)} status={status()} list={multi()} />

  return (
    <div class="border-t border-rule py-2.5" data-row tabindex="-1" data-testid="agenda-row" data-post={props.row.postId}>
      <PostEntry
        lead={<span class="t-task text-muted-foreground @min-[30rem]:inline-block @min-[30rem]:w-[52px]" data-essential>{formatTime(props.row.dueAt)}</span>}
        text={props.row.text}
        href={`/posts/${props.row.postId}`}
        media={copies()[0]?.media}
        meta={
          <>
            {/* One account is named by its handle, several by their count; the copies are listed under the row. */}
            <Show when={multi()} fallback={chip(copies()[0]!)}><span class="t-meta text-muted-foreground" data-essential>{copies().length} accounts</span></Show>
            <RepeatMark series={copies()[0]?.series} words />
          </>
        }
        accounts={multi() ? undefined : [props.accountOf(copies()[0]!)]}
        badge={<PostChip copies={copies()} />}
        toggle={<Show when={multi()}><AccountsToggle open={open()} accounts={copies().map(props.accountOf)} onToggle={() => setOpen(!open())} /></Show>}
        actions={<PostActions copies={copies()} dueAt={props.row.dueAt} />}
      >
        <Show when={multi()}>
          {/* Hidden, not removed: a copy's state keeps updating in the page while its line is folded. */}
          <For each={copies()} keyed={byId}>{(p) => <div class="mt-0.5" hidden={folded(p())}>{chip(p())}</div>}</For>
        </Show>
      </PostEntry>
    </div>
  )
}

/** A broken account's copy also offers the way to fix the account. */
const reconnectOf = (channel?: Channel): ReadonlyArray<MenuAction> => (channel?.status === "needs_reconnect" ? [{ label: "Reconnect account", href: "/accounts", quick: true }] : [])

/**
 * A failed or unconfirmed copy, with what to do about it, in the shared row: the account and when it happened in the header, the words, then
 * the reason and its fix as the detail. A phone leaves the date to the post.
 */
const AttentionMeta = (props: { publication: Publication; account: AccountChannel }) => (
  // On a phone the handle wraps rather than truncates: it says which account failed.
  <div class="t-meta flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground">
    <Account channel={props.account} size="sm" label class="shrink [&>span:last-child]:whitespace-normal [&>span:last-child]:wrap-anywhere" />
    <span class="shrink-0 whitespace-nowrap" data-essential>· {props.publication.state === "failed" ? "Failed" : "Unconfirmed"}<span class="max-sm:hidden"> {props.publication.state === "failed" ? "" : "since "}{formatDateTime(props.publication.updatedAt)}</span></span>
  </div>
)

/** `reason` is false for a copy whose failure the group's line above it already says; `quiet` for one whose group already has its solid button. */
const Attention = (props: { publication: Publication; account: AccountChannel; channel?: Channel; superseded: (copy: Publication) => boolean; reason?: boolean; quiet?: boolean }) => {
  const p = () => props.publication

  return (
    <div class="border-t border-rust-line py-2.5 first:border-t-0" data-row tabindex="-1" data-testid="publication" data-state={p().state} data-handle={p().handle}>
      <PostEntry text={p().text} href={`/posts/${p().postId}`} meta={<AttentionMeta publication={p()} account={props.account} />}>
        <Show when={props.reason !== false && p().errorMessage}>{(message) => <p class="t-meta text-rust-ink" data-essential>{message()}</p>}</Show>
        <PostActions
          copies={[p()]}
          dueAt={p().dueAt}
          inline
          persist
          quiet={props.quiet}
          class="mt-1.5 max-sm:justify-start"
          superseded={props.superseded}
          extra={reconnectOf(props.channel)}
        />
      </PostEntry>
      <Show when={p().state === "unconfirmed"}><ResolveUnconfirmed publication={p()} /></Show>
    </div>
  )
}

/** A card's heading as a 44px button that folds its body away, for a phone. */
const FoldButton = (props: { open: boolean; controls: string; onToggle: () => void; children: JSX.Element }) => (
  <button type="button" class="t-head flex min-h-11 w-full items-center justify-between gap-2 text-left" aria-expanded={props.open ? "true" : "false"} aria-controls={props.controls} onClick={() => props.onToggle()}>
    {props.children}
    <Icon name="chevron" class={`size-4 text-muted-foreground transition-transform duration-150 ease-(--ease-out) motion-reduce:transition-none ${props.open ? "rotate-180" : ""}`} />
  </button>
)

/** What a draft's "…" menu offers: open it, or delete it after asking. */
const DraftMenu = (props: { post: Post }) => {
  const [deleting, setDeleting] = createSignal(false)

  return (
    <>
      <ActionMenu
        label={`Actions for draft: ${excerpt(props.post.body, 40)}`}
        actions={[
          { label: "Open", href: `/posts/${props.post.id}` },
          { label: "Delete post", destructive: true, onSelect: () => setDeleting(true) },
        ]}
        class="[@media(pointer:coarse)]:size-11!"
      />
      <DeletePostDialog postId={props.post.id} everywhere={false} open={deleting()} onOpenChange={setDeleting} onDeleted={() => setDeleting(false)} />
    </>
  )
}

/** Drafts, with checkboxes while `selecting`; the actions on the chosen ones are in the bar at the bottom of the page. `fold` is a phone's: the list sits behind its heading. */
const Drafts = (props: { drafts: ReadonlyArray<Post>; posts: Pages<Post>; selecting: boolean; onSelecting: (on: boolean) => void; selection: ReturnType<typeof createSelection>; fold?: boolean }) => {
  let lastTicked: string | undefined

  // A plain click flips one draft; with Shift held it flips every draft from the last one clicked to this one.
  const tick = (id: string, range: boolean) => {
    const ids = props.drafts.map((d) => d.id)
    const [from, to] = [ids.indexOf(lastTicked ?? id), ids.indexOf(id)]
    props.selection.set(range && from !== -1 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id], !props.selection.has(id))
    lastTicked = id
  }

  const [open, setOpen] = createSignal(false)

  const select = () => <SelectToggle on={props.selecting} onToggle={() => props.onSelecting(!props.selecting)} />

  return (
    <section class={props.fold ? "card-surface px-card" : "card"} aria-labelledby="drafts-heading">
      <Show
        when={props.fold}
        fallback={
          <div class="mb-2 flex items-center justify-between gap-2">
            <h3 class="flex items-baseline gap-2 t-head" id="drafts-heading">Drafts <span class="t-meta font-normal text-muted-foreground">{props.drafts.length}</span></h3>
            <Show when={props.drafts.length > 0}>{select()}</Show>
          </div>
        }
      >
        <h3 id="drafts-heading"><FoldButton open={open()} controls="drafts-body" onToggle={() => setOpen(!open())}>Drafts · {props.drafts.length}</FoldButton></h3>
      </Show>
      <Show when={!props.fold || open()}>
        <div id="drafts-body" class={props.fold ? "pb-3" : undefined}>
          <Show when={props.fold && props.drafts.length > 0}><div class="flex justify-end">{select()}</div></Show>
          <ul>
            <For each={props.drafts} keyed={(post) => post.id} fallback={<li class="t-task text-muted-foreground">No drafts.</li>}>
              {(post) => (
                <li class="border-t border-rule py-2 first:border-t-0" data-row tabindex="-1" data-testid="draft">
                  <PostEntry
                    text={post().body || "No text"}
                    href={`/posts/${post().id}`}
                    lead={
                      <Show when={props.selecting}>
                        <input type="checkbox" aria-label={`Select draft: ${excerpt(post().body)}`} checked={props.selection.has(post().id)} onClick={(e) => tick(post().id, e.shiftKey)} />
                      </Show>
                    }
                    meta={<p class="t-meta text-muted-foreground">Saved {formatDateTime(post().updatedAt)}</p>}
                    actions={<DraftMenu post={post()} />}
                  />
                </li>
              )}
            </For>
          </ul>
          <LoadMore class="mt-1" pages={props.posts} />
        </div>
      </Show>
    </section>
  )
}

const AgendaPage = () => {
  const narrow = useNarrow()
  const upcoming = createMemo(() => getUpcoming())
  const recent = createMemo(() => getPublications("published"))
  const review = createMemo(() => getPublications("unconfirmed"))
  const failed = createMemo(() => getPublications("failed"))
  const posts = usePostPages()
  const channelList = createMemo(() => getChannels())
  const channels = createMemo(() => new Map(channelList().map((c) => [c.id, c])))
  const accountOf = useAccountOf()
  // The clock the day labels and the 14-day window use: read when the data arrives, never on a timer.
  const now = createMemo(() => (upcoming(), new Date()))
  /**
   * Published in the last hour, so a batch's results stay visible as each one
   * finishes. Deleting also touches updatedAt, so deleted posts are left to History.
   */
  const justPublished = () => recent().filter((p) => p.deletion === null && p.updatedAt > now().getTime() - 60 * 60_000)
  /** Saved but not scheduled, or with nothing left on a network: otherwise reachable only by link. A post with a failed copy is under Needs attention instead. */
  const drafts = () => posts.items().filter((post) => isDraft(post) && !post.publications.some((p) => p.state === "failed"))
  const [selecting, setSelecting] = createSignal(false)
  const [allIssues, setAllIssues] = createSignal(false)
  const selection = createSelection(() => drafts().map((post) => post.id))

  const select = (on: boolean) => {
    setSelecting(on)

    if (!on) selection.clear()
  }

  const deleteSelected = async () => {
    const { results } = await api.deletePosts([...selection.ids()])

    return results.flatMap((r) => (r.status === "refused" ? [r.message ?? "Refused."] : []))
  }

  const navigate = useNavigate()
  usePageKeys({ ...rowKeys, n: () => navigate("/compose") })
  const attention = () => [...review(), ...failed().slice(0, ATTENTION_FAILED)]

  // Failures with the same reason read as one: the reason is said once above them and only the first has the solid button.
  const attentionGroups = createMemo(() => {
    const groups = new Map<string, Array<Publication>>()

    for (const p of attention()) {
      const key = failureKey(p)
      const group = groups.get(key)

      if (group) group.push(p)
      else groups.set(key, [p])
    }

    return [...groups].map(([key, items]) => ({ key, items }))
  })

  const quiet = createMemo(() => quietCopies(attention()))

  // The sidebar badge counts the same copies, so the page says the same number and names what it leaves to History.
  const needing = useAttentionCount()
  const superseded = createMemo(() => supersededIn([...upcoming(), ...recent(), ...failed(), ...review()]))
  const rows = createMemo(() => toRows([...upcoming(), ...justPublished()]))
  const horizon = () => addDays(startOfDay(now().getTime()), 14).getTime()
  const soon = () => rows().filter((r) => r.dueAt < horizon())

  const empty = () => rows().length === 0 && attention().length === 0 && drafts().length === 0 && !posts.more()

  const facts = () => (
    <Facts
      facts={[
        { value: soon().length, label: `${soon().length === 1 ? "post" : "posts"} in the next 14 days` },
        ...(needing() > 0 ? [{ value: needing(), label: needing() === 1 ? "needs attention" : "need attention", tone: "bad" as const }] : []),
      ]}
      zone
    />
  )

  const draftsCard = (fold?: boolean) => <Drafts drafts={drafts()} posts={posts} selecting={selecting()} onSelecting={select} selection={selection} fold={fold} />
  const phoneDrafts = () => narrow() && (drafts().length > 0 || posts.more())

  return (
    <>
      <PageHeader inline title="Agenda" finding={facts()}>
        <ViewSwitch current="agenda" titled />
      </PageHeader>
      {/* Posts per account is gone: nothing it listed opens a filtered view, and the header already counts the posts. */}
      <PageBody template="list" aside={<Show when={!empty() && !narrow()}><aside>{draftsCard()}</aside></Show>}>
        <FirstRun />
        <Show when={!empty()} fallback={<p class="t-body text-muted-foreground">Nothing scheduled. <a class="link" href="/compose">Write a post</a>.</p>}>
          <>
              <Show when={attention().length > 0}>
                <section id="attention" class="rounded-card border border-rust-line bg-rust-bg px-card pt-2.5 pb-1 max-md:pb-0" aria-labelledby="attention-heading">
                  <h2 class="mb-1 flex items-baseline gap-2 t-head text-rust-ink" id="attention-heading">Needs attention <span class="t-meta font-normal">{needing()}</span></h2>
                  {/* A phone starts with a summary (the first failure: its account, its post over two lines, why in full since the reason says how to fix it, and its one fix beside "View all N issues") and opens in place to every item. */}
                  <Show when={narrow() && !allIssues()}>
                    <div>
                      <AttentionMeta publication={attention()[0]!} account={accountOf(attention()[0]!)} />
                      <p class="t-task line-clamp-2 [overflow-wrap:anywhere]"><a href={`/posts/${attention()[0]!.postId}`}>{attention()[0]!.text}</a></p>
                      <p class="t-meta line-clamp-3 text-rust-ink" data-essential>{attention()[0]!.errorMessage ?? (attention()[0]!.state === "failed" ? "Failed" : "Could not confirm it went out")}</p>
                      <div class="flex items-center justify-between gap-2">
                        <PostActions copies={[attention()[0]!]} dueAt={attention()[0]!.dueAt} inline persist primaryOnly superseded={superseded()} extra={reconnectOf(channels().get(attention()[0]!.channelId))} />
                        {/* More than one item, or one whose answer (an unconfirmed post's link form) lives only in the full list. */}
                        <Show when={attention().length > 1 || attention()[0]!.state === "unconfirmed"}>
                          <button type="button" class="t-control inline-flex min-h-11 shrink-0 items-center text-rust-ink underline underline-offset-2" aria-expanded="false" aria-controls="attention-list" onClick={() => setAllIssues(true)}>
                            {attention().length === 1 ? "View 1 issue" : `View all ${attention().length} issues`}
                          </button>
                        </Show>
                      </div>
                    </div>
                  </Show>
                  <div id="attention-list" hidden={narrow() && !allIssues()}>
                    <For each={attentionGroups()} keyed={(g) => g.key}>
                      {(group) => (
                        <>
                          <Show when={group().items.length > 1}>
                            <p class="t-meta border-t border-rust-line pt-2.5 font-medium text-rust-ink" data-testid="attention-reason" data-essential>{group().items.length} posts · {group().key}</p>
                          </Show>
                          <For each={group().items} keyed={byId}>
                            {(p) => <Attention publication={p()} account={accountOf(p())} channel={channels().get(p().channelId)} superseded={superseded()} reason={group().items.length === 1} quiet={quiet().has(p().id)} />}
                          </For>
                        </>
                      )}
                    </For>
                  </div>
                  <Show when={narrow() && allIssues()}>
                    <button type="button" class="t-control inline-flex min-h-11 items-center text-rust-ink underline underline-offset-2" aria-expanded="true" aria-controls="attention-list" onClick={() => setAllIssues(false)}>Show less</button>
                  </Show>
                  <Show when={needing() > attention().length}>
                    <p class="t-meta border-t border-rust-line py-2.5 text-muted-foreground">+{needing() - attention().length} more in <a class="link" href="/history">History</a></p>
                  </Show>
                </section>
              </Show>
              {/* Keyed by day, as the rows are: a live refetch must not rebuild a row under an open menu or a focused button. A phone's drafts fold under the first day, so Today stays at the top and drafts stay one scroll away. */}
              <For each={byDay(rows())} keyed={(group) => dayKey(group[0]!.dueAt)} fallback={<Show when={phoneDrafts()}>{draftsCard(true)}</Show>}>
                {(group, index) => {
                  const day = () => startOfDay(group()[0]!.dueAt)

                  return (
                    <>
                    <section class="card-surface px-card pt-card" aria-label={dayLabel(day(), now())}>
                      <h2 class="flex items-baseline gap-2 pb-2 t-head">
                        {dayLabel(day(), now())}
                        <Show when={dayLabel(day(), now()) !== `${formatWeekday(day())} ${formatDayMonth(day())}`}>
                          <span class="t-meta font-normal text-muted-foreground">{formatWeekday(day())} {formatDayMonth(day())}</span>
                        </Show>
                      </h2>
                      <For each={group()} keyed={(r) => r.key}>{(row) => <AgendaRow row={row()} channels={channels()} accountOf={accountOf} />}</For>
                    </section>
                    <Show when={index() === 0 && phoneDrafts()}>{draftsCard(true)}</Show>
                    </>
                  )
                }}
              </For>
          </>
        </Show>
      </PageBody>
      <Show when={selection.ids().size > 0}>
        {/* A child of <main>, which is at least a screen tall: the bar rests at the bottom and stays in view while the page scrolls. */}
        <div
          class="transition-[opacity,translate] duration-200 ease-(--ease-out) starting:translate-y-2 starting:opacity-0 motion-reduce:duration-120 motion-reduce:starting:translate-y-0 sticky bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 mx-auto mt-auto mb-4 flex max-w-[calc(100%-2rem)] flex-wrap items-start gap-2 card-surface p-2 pl-4 t-body shadow-[0_8px_28px_rgba(31,42,55,.16)]"
          role="toolbar"
          aria-label="Selected drafts"
        >
          <span class="self-center font-medium">{selection.ids().size} selected</span>
          <ScheduleSelected postIds={[...selection.ids()]} nameOf={(id) => excerpt(drafts().find((d) => d.id === id)?.body ?? "", 30)} onDone={() => select(false)} />
          <BatchAction label="Delete selected" question={`Delete ${selection.ids().size} drafts? This cannot be undone.`} run={deleteSelected} />
          <Button variant="ghost" onClick={selection.clear}>Clear</Button>
        </div>
      </Show>
    </>
  )
}

export const Agenda = () => (
  <PageLoading title="Agenda">
    <AgendaPage />
  </PageLoading>
)
