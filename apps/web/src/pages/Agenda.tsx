import type { Channel, Post, Publication } from "@j-post/domain/api"
import { useNavigate } from "@solidjs/router"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getChannels, getPublications, getUpcoming, messageWithProblems, type Pages, useAttentionCount, usePostPages } from "../api.ts"
import type { JSX } from "@solidjs/web"
import { ActionMenu } from "../components/ActionMenu.tsx"
import { BatchAction, createSelection, DeletePostDialog, isDraft } from "../components/DeletePost.tsx"
import { FirstRun } from "../components/FirstRun.tsx"
import { Icon } from "../components/Icons.tsx"
import { LoadMore } from "../components/LoadMore.tsx"
import { AccountMark, CopyMark } from "../components/Marks.tsx"
import { NewPostButton, PageBody, PageHeader, PageLoading, ZoneNote } from "../components/PageHeader.tsx"
import { PostActions } from "../components/PostActions.tsx"
import { PostThumb } from "../components/PostThumb.tsx"
import { ViewSwitch } from "../components/ViewSwitch.tsx"
import { RepeatMark } from "../components/RepeatMark.tsx"
import { byId, ResolveUnconfirmed } from "../components/PublicationItem.tsx"
import { PostChip } from "../components/ReviewBadge.tsx"
import { type CopyGroup, groupCopies, supersededIn } from "../copies.ts"
import { addDays, channelName, dayKey, dayLabel, excerpt, formatDateTime, formatDayMonth, formatTime, formatWeekday, startOfDay, STATE_LABELS, toLocalInput, worstState } from "../format.ts"
import { rowKeys, usePageKeys } from "../keys.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Card, cardClass } from "../ui/card.tsx"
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
        <div class="space-y-4 p-5 pt-6 text-sm">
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

/**
 * One copy as plain text in its row: the account, and what is special about this copy's state. The row's chip already says the post's state,
 * so a copy in that same state does not say it again (a failed copy keeps its reason).
 */
const Chip = (props: { publication: Publication; channel?: Channel; status: Publication["state"] }) => {
  const p = () => props.publication
  const said = () => STATE_LABELS[p().state] === STATE_LABELS[props.status]

  const note = () => {
    switch (p().state) {
      case "failed":
        if (said()) return p().errorMessage ? <em class="font-medium text-rust-ink not-italic">{p().errorMessage}</em> : null

        return <em class="font-medium text-rust-ink not-italic">failed{p().errorMessage ? ` · ${p().errorMessage}` : ""}</em>
      case "unconfirmed":
        return said() ? null : <em class="font-medium text-rust-ink not-italic">unconfirmed</em>
      case "claimed":
      case "publishing":
      case "processing":
        return said() ? null : <em class="font-medium text-ochre-ink not-italic">publishing</em>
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
    <span class="t-meta inline-flex max-w-full items-center gap-1.5 text-muted-foreground" data-testid="publication" data-state={p().state} data-handle={p().handle}>
      <AccountMark network={p().network} size={16} />
      <span class="truncate">{p().handle}</span>
      {note()}
    </span>
  )
}

const AgendaRow = (props: { row: CopyGroup; channels: ReadonlyArray<Channel> }) => (
  <div class="grid grid-cols-[52px_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-rule py-2.5 pb-3 sm:grid-cols-[52px_minmax(0,1fr)_auto]" data-row tabindex="-1" data-testid="agenda-row" data-post={props.row.postId}>
    <div class="t-task pt-px text-muted-foreground">{formatTime(props.row.dueAt)}</div>
    <div class="flex min-w-0 items-start gap-3">
      <div class="min-w-0 flex-1">
        <a class="text-[15px] leading-5 font-medium [overflow-wrap:anywhere]" href={`/posts/${props.row.postId}`}>{excerpt(props.row.text)}</a>
        <RepeatMark series={props.row.copies[0]?.series} words class="mt-0.5 flex" />
        <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <PostChip copies={props.row.copies} />
          <For each={props.row.copies} keyed={byId}>{(p) => <Chip publication={p()} channel={props.channels.find((c) => c.id === p().channelId)} status={worstState(props.row.copies)} />}</For>
        </div>
      </div>
      <PostThumb media={props.row.copies[0]?.media} />
    </div>
    <PostActions copies={props.row.copies} dueAt={props.row.dueAt} inline class="col-start-2 -mt-1 sm:col-start-3" />
  </div>
)

/** A failed or unconfirmed copy, with what to do about it. */
const Attention = (props: { publication: Publication; channels: ReadonlyArray<Channel>; superseded: (copy: Publication) => boolean }) => {
  const p = () => props.publication
  const channel = () => props.channels.find((c) => c.id === p().channelId)

  return (
    <div class="border-t border-rust-line py-2.5 first:border-t-0" data-row tabindex="-1" data-testid="publication" data-state={p().state} data-handle={p().handle}>
      <div class="grid grid-cols-[minmax(0,1fr)] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div class="min-w-0 [overflow-wrap:anywhere]">
          <a class="text-[15px] leading-5 font-medium" href={`/posts/${p().postId}`}>{excerpt(p().text, 80)}</a>
          <div class="t-meta mt-0.5 flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <CopyMark publication={p()} size={16} />
            <span class="min-w-0 truncate" title={p().handle}>{p().handle}</span>
          </div>
          <div class="t-meta text-[13px] text-muted-foreground">{p().state === "failed" ? `Failed ${formatDateTime(p().updatedAt)}` : `Unconfirmed since ${formatDateTime(p().updatedAt)}`}</div>
          <Show when={p().errorMessage}>{(reason) => <p class="mt-0.5 text-[13px] leading-[18px] text-rust-ink">{reason()}</p>}</Show>
        </div>
        <PostActions
          copies={[p()]}
          dueAt={p().dueAt}
          inline
          persist
          superseded={props.superseded}
          extra={channel()?.status === "needs_reconnect" ? [{ label: "Reconnect account", href: "/accounts", quick: true }] : []}
          class="sm:col-start-2"
        />
      </div>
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

  const select = () => (
    <Button variant="ghost" size="sm" aria-pressed={props.selecting ? "true" : "false"} onClick={() => props.onSelecting(!props.selecting)}>{props.selecting ? "Done" : "Select"}</Button>
  )

  return (
    <section class={[cardClass, props.fold ? "px-4" : "p-4"]} aria-labelledby="drafts-heading">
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
                <li class="flex items-start gap-2 border-t border-rule py-2 first:border-t-0" data-row tabindex="-1" data-testid="draft">
                  <Show when={props.selecting}>
                    <input type="checkbox" class="mt-1" aria-label={`Select draft: ${excerpt(post().body)}`} checked={props.selection.has(post().id)} onClick={(e) => tick(post().id, e.shiftKey)} />
                  </Show>
                  <div class="min-w-0 flex-1">
                    <a class="t-task line-clamp-2 font-medium whitespace-pre-wrap [@media(pointer:coarse)]:min-h-11" href={`/posts/${post().id}`}>{post().body || <span class="text-faint">No text</span>}</a>
                    <p class="t-meta text-muted-foreground">Saved {formatDateTime(post().updatedAt)}</p>
                  </div>
                  <DraftMenu post={post()} />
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
  const channels = createMemo(() => getChannels())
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
  // The sidebar badge counts the same copies, so the page says the same number and names what it leaves to History.
  const needing = useAttentionCount()
  const superseded = createMemo(() => supersededIn([...upcoming(), ...recent(), ...failed(), ...review()]))
  const rows = createMemo(() => toRows([...upcoming(), ...justPublished()]))
  const horizon = () => addDays(startOfDay(now().getTime()), 14).getTime()
  const soon = () => rows().filter((r) => r.dueAt < horizon())
  // The earliest copy still waiting; a post published in the last hour is not "next".
  const next = () => upcoming().filter((p) => p.state === "scheduled" && p.dueAt > now().getTime()).reduce<number | undefined>((least, p) => Math.min(least ?? p.dueAt, p.dueAt), undefined)

  const perAccount = () => {
    const copies = soon().flatMap((r) => r.copies)

    return channels()
      .map((c) => ({ channel: c, n: copies.filter((p) => p.channelId === c.id).length }))
      .sort((a, b) => b.n - a.n)
  }

  const empty = () => rows().length === 0 && attention().length === 0 && drafts().length === 0 && !posts.more()

  const facts = () => (
    <>
      Next 14 days · <b class="font-medium text-foreground">{soon().length} {soon().length === 1 ? "post" : "posts"}</b>
      {needing() > 0 && <> · <span class="font-medium text-rust-ink">{needing()} need{needing() === 1 ? "s" : ""} attention</span></>}
      <ZoneNote />
    </>
  )

  const draftsCard = (fold?: boolean) => <Drafts drafts={drafts()} posts={posts} selecting={selecting()} onSelecting={select} selection={selection} fold={fold} />
  const [accountsOpen, setAccountsOpen] = createSignal(false)

  return (
    <>
      <PageHeader inline title="Agenda" finding={facts()}>
        <ViewSwitch current="agenda" />
        <a class={buttonVariants({ class: "max-md:hidden" })} href="/compose" aria-keyshortcuts="N" title="New post (N)"><Icon name="compose" />New post</a>
      </PageHeader>
      <NewPostButton />
      <PageBody class="fab-clear">
        <FirstRun />
        <Show when={!empty()} fallback={<p class="text-sm text-muted-foreground">Nothing scheduled. <a class="link" href="/compose">Write a post</a>.</p>}>
          {/* An explicit first track: the implicit `auto` one grows to its content's width and carries a long handle past the screen. */}
          <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div class="min-w-0 space-y-5 text-sm">
              <Show when={attention().length > 0}>
                <section id="attention" class="rounded-card border border-rust-line bg-rust-bg px-3.5 pt-3 pb-1" aria-labelledby="attention-heading">
                  <h2 class="mb-1 flex items-baseline gap-2 t-head text-rust-ink" id="attention-heading">Needs attention <span class="t-meta font-normal">{needing()}</span></h2>
                  <For each={attention()} keyed={byId}>{(p) => <Attention publication={p()} channels={channels()} superseded={superseded()} />}</For>
                  <Show when={needing() > attention().length}>
                    <p class="t-meta border-t border-rust-line py-2.5 text-muted-foreground">+{needing() - attention().length} more in <a class="link" href="/history">History</a></p>
                  </Show>
                </section>
              </Show>
              {/* A phone keeps drafts one tap away, under the failures, instead of after the whole schedule. */}
              <Show when={narrow() && (drafts().length > 0 || posts.more())}>{draftsCard(true)}</Show>
              {/* Keyed by day, as the rows are: a live refetch must not rebuild a row under an open menu or a focused button. */}
              <For each={byDay(rows())} keyed={(group) => dayKey(group[0]!.dueAt)}>
                {(group) => {
                  const day = () => startOfDay(group()[0]!.dueAt)

                  return (
                    <section class={[cardClass, "px-3.5 pt-3"]} aria-label={dayLabel(day(), now())}>
                      <h2 class="flex items-baseline gap-2 pb-2 t-head">
                        {dayLabel(day(), now())}
                        <Show when={dayLabel(day(), now()) !== `${formatWeekday(day())} ${formatDayMonth(day())}`}>
                          <span class="t-meta font-normal text-muted-foreground">{formatWeekday(day())} {formatDayMonth(day())}</span>
                        </Show>
                      </h2>
                      <For each={group()} keyed={(r) => r.key}>{(row) => <AgendaRow row={row()} channels={channels()} />}</For>
                    </section>
                  )
                }}
              </For>
            </div>
            <aside class="space-y-4">
              <Card class="p-4">
                <h3 class="mb-2.5 t-head">Next 14 days</h3>
                <div class="grid grid-cols-3">
                  <div class="flex flex-col"><span class="text-2xl font-medium tracking-[-0.01em]">{soon().length}</span><span class="text-xs text-muted-foreground">posts</span></div>
                  <div class="flex flex-col border-l border-rule pl-3"><span class="text-2xl font-medium tracking-[-0.01em]">{perAccount().filter((a) => a.n > 0).length}</span><span class="text-xs text-muted-foreground">accounts</span></div>
                  <Show when={next()} fallback={<div class="flex flex-col border-l border-rule pl-3"><span class="text-2xl font-medium tracking-[-0.01em]">–</span><span class="text-xs text-muted-foreground">next post</span></div>}>
                    {(due) => (
                      <div class="flex flex-col border-l border-rule pl-3" data-testid="next-post">
                        <span class="text-2xl font-medium tracking-[-0.01em]">{formatTime(due())}</span>
                        <span class="text-xs text-muted-foreground">next · {dayLabel(startOfDay(due()), now())}</span>
                      </div>
                    )}
                  </Show>
                </div>
              </Card>
              <Show when={perAccount().length > 0}>
                <Card class={narrow() ? "px-4" : "p-4"}>
                  <Show when={narrow()} fallback={<h3 class="mb-2.5 t-head">Posts per account</h3>}>
                    <h3><FoldButton open={accountsOpen()} controls="accounts-body" onToggle={() => setAccountsOpen(!accountsOpen())}>Posts per account</FoldButton></h3>
                  </Show>
                  <Show when={!narrow() || accountsOpen()}>
                    <div id="accounts-body" class={narrow() ? "pb-3" : undefined}>
                      <For each={perAccount()}>
                        {({ channel, n }, i) => (
                          <div class="py-1">
                            <div class="flex items-center gap-2 t-task">
                              <AccountMark network={channel.network} size={16} />
                              <span class="min-w-0 flex-1 truncate">{channel.handle}</span>
                              <span class="text-muted-foreground">{n}</span>
                            </div>
                            <div class="mt-1 h-0.5 rounded bg-rule">
                              <i class={`block h-full rounded ${i() === 0 ? "bg-foreground" : "bg-control"}`} style={{ width: `${(n / Math.max(1, perAccount()[0]!.n)) * 100}%` }} />
                            </div>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </Card>
              </Show>
              <Show when={!narrow()}>{draftsCard()}</Show>
            </aside>
          </div>
        </Show>
      </PageBody>
      <Show when={selection.ids().size > 0}>
        {/* A child of <main>, which is at least a screen tall: the bar rests at the bottom and stays in view while the page scrolls. */}
        <div
          class="transition-[opacity,translate] duration-200 ease-(--ease-out) starting:translate-y-2 starting:opacity-0 motion-reduce:duration-120 motion-reduce:starting:translate-y-0 sticky bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 mx-auto mt-auto mb-4 flex max-w-[calc(100%-2rem)] flex-wrap items-start gap-2 rounded-card border border-border bg-card p-2 pl-4 text-sm shadow-[0_8px_28px_rgba(31,42,55,.16)]"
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
