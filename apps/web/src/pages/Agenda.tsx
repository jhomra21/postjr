import type { Channel, Post, Publication } from "@postjr/domain/api"
import { useNavigate } from "@solidjs/router"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getChannels, getPublications, getUpcoming, messageWithProblems, type Pages, useAttentionCount, usePostPages } from "../api.ts"
import { ActionMenu, type MenuAction } from "../components/ActionMenu.tsx"
import { BatchAction, createSelection, DeletePostDialog, isListedDraft } from "../components/DeletePost.tsx"
import { FirstRun } from "../components/FirstRun.tsx"
import { LoadMore } from "../components/LoadMore.tsx"
import { Account, type AccountChannel } from "../components/Account.tsx"
import { Facts } from "../components/Facts.tsx"
import { PageBody, PageHeader, PageLoading } from "../components/PageHeader.tsx"
import { PostActions } from "../components/PostActions.tsx"
import { captionCopies } from "../copyCaption.ts"
import { SelectToggle } from "../components/SelectToggle.tsx"
import { RepeatMark } from "../components/RepeatMark.tsx"
import { AccountsToggle, byId, failureKey, PostEntry, quietCopies, ResolveUnconfirmed, useAccountOf } from "../components/PublicationItem.tsx"
import { PostChip } from "../components/ReviewBadge.tsx"
import { type CopyGroup, groupCopies } from "../copies.ts"
import { addDays, channelName, dayKey, dayLabel, draftLabel, excerpt, fixLabel, formatDateTime, formatDayMonth, formatTime, formatWeekday, isInFlight, NETWORK_LABELS, partsStatus, sentAsDraft, type ShownState, shownState, stageLabel, startOfDay, STATE_BADGES, STATE_LABELS, toLocalInput, worstState } from "../format.ts"
import { rowKeys, usePageKeys } from "../keys.ts"
import { Badge } from "../ui/badge.tsx"
import { Spinner } from "../ui/spinner.tsx"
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
          <Button type="button" pending={busy()} disabled={targets().size === 0} onClick={schedule}>{when() ? "Schedule" : "Publish"} {props.postIds.length}</Button>
          <Show when={problems().length > 0}><ul class="list-disc pl-5 text-rust-ink" role="alert">{problems().map((m) => <li>{m}</li>)}</ul></Show>
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** A copy that needs a word beside its account whatever else is folded: failed, unconfirmed, in flight (its progress is live), held back by its account or put back by a rate limit. */
const urgent = (p: Publication, channel?: Channel) => p.state === "failed" || p.state === "unconfirmed" || isInFlight(p.state) || (p.state === "scheduled" && (channel?.status === "needs_reconnect" || p.attemptCount > 0))

/**
 * One copy as plain text in its row: the account, and what is special about this copy's state. The row's chip already says the post's state,
 * so a copy in that same state does not say it again (a failed copy keeps its reason). `list` draws the account as a row of its own (picture
 * and handle) where the copies are listed one by one; a post with one copy has its handle in the row's accounts track.
 */
const Chip = (props: { publication: Publication; account: AccountChannel; channel?: Channel; status: ShownState; list?: boolean }) => {
  const p = () => props.publication
  const said = () => STATE_LABELS[shownState(p())] === STATE_LABELS[props.status]

  const note = () => {
    // A thread between parts says how far it got and when the next part goes.
    if (p().betweenParts) return <em class="font-medium text-primary not-italic" data-essential>{partsStatus(p())}</em>

    switch (p().state) {
      case "failed":
        if (said()) return p().errorMessage ? <em class="min-w-0 font-medium text-rust-ink not-italic wrap-anywhere" data-essential>{p().errorMessage}</em> : null

        return <em class="min-w-0 font-medium text-rust-ink not-italic wrap-anywhere" data-essential>failed{p().errorMessage ? ` · ${p().errorMessage}` : ""}</em>
      case "unconfirmed":
        return said() ? null : <em class="font-medium text-rust-ink not-italic">unconfirmed</em>
      case "claimed":
      case "publishing":
      case "processing":
        // A lone copy's chip already carries the spinner and "Publishing"; a stage it adds (Uploading, Processing on …) is the news. Copies listed one by one each show their own.
        return !props.list && said() && stageLabel(p()) === STATE_LABELS[props.status] ? null : (
          <em class="inline-flex items-center gap-1 font-medium text-primary not-italic" data-testid="copy-stage">
            <Show when={props.list}><Spinner class="size-3" /></Show>
            {stageLabel(p())}
          </em>
        )
      case "published":
        // A draft is done on PostJr's side but is not posted: its word, not the check that says it went out. A lone copy's chip already says it.
        if (props.list && sentAsDraft(p())) return <em class="font-medium text-muted-foreground not-italic" data-essential>{draftLabel(p())}</em>

        return <em class="inline-block font-semibold text-moss-ink not-italic transition-[opacity,scale] duration-200 ease-(--ease-out) starting:scale-50 starting:opacity-0 motion-reduce:transition-opacity motion-reduce:starting:scale-100">✓</em>
      case "scheduled":
        if (props.channel?.status === "needs_reconnect") return <em class="font-medium text-ochre-ink not-italic">needs reconnect</em>

        // A copy that was tried and put back (a rate limit) goes out again at its new time.
        if (p().attemptCount > 0) return <em class="font-medium text-ochre-ink not-italic">retrying {formatTime(p().dueAt)}</em>

        return props.list && draftLabel(p()) ? <em class="font-medium text-primary not-italic" data-essential>{draftLabel(p())}</em> : null
      default:
        return null
    }
  }

  return (
    <span class="t-meta flex max-w-full flex-wrap items-center gap-x-1.5 text-muted-foreground empty:hidden" data-testid="publication" data-state={p().state} data-handle={p().handle}>
      <Show when={props.list}>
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
  const captioned = () => captionCopies(copies()).length > 0
  const status = () => worstState(copies())
  const channelOf = (p: Publication) => props.channels.get(p.channelId)
  const folded = (p: Publication) => multi() && !open() && !urgent(p, channelOf(p))
  const chip = (p: Publication) => <Chip publication={p} account={props.accountOf(p)} channel={channelOf(p)} status={status()} list={multi()} />

  return (
    <div
      class="border-t border-rule py-2"
      data-row
      tabindex="-1"
      data-testid="agenda-row"
      data-post={props.row.postId}
      data-retry-post={props.row.postId}
      style={copies().length === 1 ? { "view-transition-name": `retry-agenda-${props.row.postId}-${copies()[0]!.channelId}`, "view-transition-class": "retry-row" } : undefined}
    >
      <PostEntry
        lead={<span class="t-task text-muted-foreground @min-[36rem]:inline-block @min-[36rem]:w-[44px]" data-essential>{formatTime(props.row.dueAt)}</span>}
        text={props.row.text}
        parts={props.row.parts}
        href={`/posts/${props.row.postId}`}
        media={copies()[0]?.media}
        meta={
          <>
            {/* One account is named in the accounts track; several are named once, by the toggle, and listed under the row. Here a single copy adds only what is special about its state. */}
            <Show when={!multi()}>{chip(copies()[0]!)}</Show>
            <RepeatMark series={copies()[0]?.series} words />
          </>
        }
        accounts={multi() ? undefined : [props.accountOf(copies()[0]!)]}
        badge={<PostChip copies={copies()} />}
        toggle={<Show when={multi()}><AccountsToggle open={open()} accounts={copies().map(props.accountOf)} failed={copies().filter((p) => p.state === "failed").length} onToggle={() => setOpen(!open())} /></Show>}
        actions={<Show when={!captioned()}><PostActions copies={copies()} dueAt={props.row.dueAt} /></Show>}
      >
        {/* The caption button is wider than the actions track, so it sits under the words, with the menu. */}
        <Show when={captioned()}><PostActions copies={copies()} dueAt={props.row.dueAt} inline primaryOnly class="mt-1.5 max-sm:justify-start" /></Show>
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
    <Account channel={props.account} size="sm" label class="shrink" />
    <Badge variant={STATE_BADGES[shownState(props.publication)]} data-essential>{STATE_LABELS[shownState(props.publication)]}</Badge>
    <span class="t-meta shrink-0 whitespace-nowrap max-sm:hidden" data-essential>{props.publication.state === "failed" ? "" : "since "}{formatDateTime(props.publication.updatedAt)}</span>
  </div>
)

/** `reason` is false for a copy whose failure the group's line above it already says; `quiet` for one whose group already has its solid button. */
const Attention = (props: { publication: Publication; account: AccountChannel; channel?: Channel; reason?: boolean; quiet?: boolean }) => {
  const p = () => props.publication
  const hasInlineAction = () => p().state === "failed" || props.channel?.status === "needs_reconnect"

  return (
    <div class="border-t border-rust-line py-2 first:border-t-0" data-row tabindex="-1" data-testid="publication" data-state={p().state} data-handle={p().handle} data-retry-post={p().postId} data-retry-copy={p().id} style={{ "view-transition-name": `retry-agenda-${p().postId}-${p().channelId}`, "view-transition-class": "retry-row" }}>
      <PostEntry
        text={p().text}
        parts={p().partCount}
        href={`/posts/${p().postId}`}
        lines={2}
        meta={<AttentionMeta publication={p()} account={props.account} />}
        actions={<Show when={!hasInlineAction()}><PostActions copies={[p()]} dueAt={p().dueAt} menuOnly /></Show>}
      >
        <Show when={props.reason !== false && p().errorMessage}>{(message) => <p class="t-meta wrap-anywhere text-muted-foreground" data-essential>{message()}</p>}</Show>
        <Show when={hasInlineAction()}>
          <PostActions
            copies={[p()]}
            dueAt={p().dueAt}
            inline
            persist
            quiet={props.quiet}
            class="mt-1.5 max-sm:justify-start"
            extra={reconnectOf(props.channel)}
          />
        </Show>
      </PostEntry>
      <Show when={p().state === "unconfirmed"}><ResolveUnconfirmed publication={p()} /></Show>
    </div>
  )
}

/** What a group of copies needs, in words: "2 Instagram posts need an image fix". Copies the network refused name the fix; the rest are just counted. */
const groupHeading = (items: ReadonlyArray<Publication>) => {
  const networks = [...new Set(items.map((p) => NETWORK_LABELS[p.network]))]
  const who = networks.length > 1 ? `${networks.slice(0, -1).join(", ")} and ${networks.at(-1)}` : networks[0]
  const fixes = new Set(items.map((p) => (p.state === "failed" && p.contentRejected ? fixLabel(p) : null)))
  const [fix] = fixes.size === 1 ? fixes : []
  const need = fix === "Fix image" ? "an image fix" : fix === "Fix video" ? "a video fix" : fix === "Edit post" ? "an edit" : items.every((p) => p.state === "unconfirmed") ? "checking" : "attention"

  return `${items.length} ${who} posts need ${need}`
}

/**
 * Copies that fail for one reason: the reason is said once above them. A phone expands the first and folds the rest behind one
 * disclosure, so the card does not fill the screen with identical rows; the group's count stays in the reason line.
 */
const AttentionGroup = (props: {
  items: ReadonlyArray<Publication>
  reason: string
  narrow: boolean
  channels: ReadonlyMap<string, Channel>
  accountOf: (p: Publication) => AccountChannel
  quiet: ReadonlySet<string>
}) => {
  const [open, setOpen] = createSignal(false)
  const shown = () => (props.narrow && !open() ? props.items.slice(0, 1) : props.items)
  const hidden = () => props.items.length - shown().length

  return (
    <>
      <Show when={props.items.length > 1}>
        <div class="mt-2.5 space-y-0.5" data-testid="attention-reason" data-essential>
          <p class="t-body font-medium">{groupHeading(props.items)}</p>
          <p class="t-meta wrap-anywhere text-muted-foreground">{props.reason}</p>
        </div>
      </Show>
      <For each={shown()} keyed={byId}>
        {(p) => <Attention publication={p()} account={props.accountOf(p())} channel={props.channels.get(p().channelId)} reason={props.items.length === 1} quiet={props.quiet.has(p().id)} />}
      </For>
      <Show when={props.narrow && props.items.length > 1}>
        <button type="button" class={buttonVariants({ variant: "link", class: "t-control min-h-11 w-full justify-start border-t border-rust-line text-left" })} aria-expanded={open() ? "true" : "false"} onClick={() => setOpen(!open())}>
          {open() ? "Show fewer" : `${hidden()} more failed ${hidden() === 1 ? "post" : "posts"}`}
        </button>
      </Show>
    </>
  )
}

/** What a draft's "…" menu offers: open it, or delete it after asking. */
const DraftMenu = (props: { post: Post }) => {
  const [deleting, setDeleting] = createSignal(false)

  return (
    <>
      <ActionMenu
        label={`Actions for draft: ${excerpt(props.post.body, 40)}`}
        actions={[
          { label: "Open", href: `/posts/${props.post.id}` },
          { label: "Delete", destructive: true, separated: true, onSelect: () => setDeleting(true) },
        ]}
        class="[@media(pointer:coarse)]:size-11!"
      />
      <DeletePostDialog postId={props.post.id} text={props.post.body} open={deleting()} onOpenChange={setDeleting} onDeleted={() => setDeleting(false)} />
    </>
  )
}

/** Drafts, with checkboxes while `selecting`; the actions on the chosen ones are in the bar at the bottom of the page. */
const Drafts = (props: { drafts: ReadonlyArray<Post>; posts: Pages<Post>; selecting: boolean; onSelecting: (on: boolean) => void; selection: ReturnType<typeof createSelection> }) => {
  let lastTicked: string | undefined

  // A plain click flips one draft; with Shift held it flips every draft from the last one clicked to this one.
  const tick = (id: string, range: boolean) => {
    const ids = props.drafts.map((d) => d.id)
    const [from, to] = [ids.indexOf(lastTicked ?? id), ids.indexOf(id)]
    props.selection.set(range && from !== -1 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id], !props.selection.has(id))
    lastTicked = id
  }

  return (
    <section class="card" aria-labelledby="drafts-heading">
      <ul>
        <For each={props.drafts} keyed={(post) => post.id} fallback={<li class="t-task text-muted-foreground">No drafts.</li>}>
          {(post) => (
            <li class="border-t border-rule py-1.5 first:border-t-0" data-row tabindex="-1" data-testid="draft">
              <PostEntry
                text={post().body}
                parts={post().thread.length + 1}
                href={`/posts/${post().id}`}
                lines={2}
                compact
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
  /** Saved but not scheduled, or with nothing left on a network: otherwise reachable only by link. */
  const drafts = () => posts.items().filter(isListedDraft)
  const [selecting, setSelecting] = createSignal(false)
  const [draftsOpen, setDraftsOpen] = createSignal(false)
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
  const rows = createMemo(() => toRows([...upcoming(), ...justPublished()]))
  const horizon = () => addDays(startOfDay(now().getTime()), 14).getTime()
  const soon = () => rows().filter((r) => r.dueAt < horizon())

  const empty = () => rows().length === 0 && attention().length === 0 && drafts().length === 0 && !posts.more()

  const facts = () => (
    <Facts
      facts={[
        { value: soon().length, label: `${soon().length === 1 ? "post" : "posts"} in the next 14 days` },
      ]}
      zone
    />
  )

  const draftsCard = () => <Drafts drafts={drafts()} posts={posts} selecting={selecting()} onSelecting={select} selection={selection} />

  const draftsHeading = () => (
    <div class="flex items-baseline justify-between gap-2">
      <h2 class="flex items-baseline gap-2 t-head" id="drafts-heading">Drafts <span class="t-meta font-normal text-muted-foreground">{drafts().length}</span></h2>
      <Show when={drafts().length > 0}><SelectToggle on={selecting()} onToggle={() => select(!selecting())} /></Show>
    </div>
  )

  const phoneDrafts = () => narrow() && (drafts().length > 0 || posts.more())

  return (
    <>
      {/* Posts per account is gone: nothing it listed opens a filtered view, and the header already counts the posts. */}
      <PageBody
        template="list"
        header={
          <PageHeader inline title="Agenda" finding={facts()}>
            {/* A phone has no drafts column; the control sits on the title row and opens the list above the days. */}
            <Show when={phoneDrafts()}>
              <Button variant="secondary" aria-expanded={draftsOpen() ? "true" : "false"} aria-controls="phone-drafts" onClick={() => setDraftsOpen(!draftsOpen())}>
                Drafts · {drafts().length}{posts.more() ? "+" : ""}
              </Button>
            </Show>
          </PageHeader>
        }
        asideHeading={<Show when={!empty() && !narrow()}>{draftsHeading()}</Show>}
        aside={<Show when={!empty() && !narrow()}><aside>{draftsCard()}</aside></Show>}
      >
        <FirstRun />
        <Show when={phoneDrafts() && draftsOpen()}>
          <div id="phone-drafts">
            {draftsHeading()}
            {draftsCard()}
          </div>
        </Show>
        <Show when={!empty()} fallback={<p class="t-body text-muted-foreground">Nothing scheduled. <a class="link" href="/compose">Write a post</a>.</p>}>
          <>
              <Show when={attention().length > 0}>
                <section id="attention" class="card-surface px-card pt-2.5 pb-1 max-md:pb-0" aria-labelledby="attention-heading">
                  <h2 class="mb-1 flex items-baseline gap-2 t-head text-rust-ink" id="attention-heading">Needs attention <span class="t-meta font-normal">{needing()}</span></h2>
                  <div id="attention-list">
                    <For each={attentionGroups()} keyed={(g) => g.key}>
                      {(group) => <AttentionGroup items={group().items} reason={group().key} narrow={narrow()} channels={channels()} accountOf={accountOf} quiet={quiet()} />}
                    </For>
                  </div>
                  <Show when={needing() > attention().length}>
                    <p class="t-meta border-t border-rust-line py-2.5 text-muted-foreground">+{needing() - attention().length} more in <a class="link" href="/history">History</a></p>
                  </Show>
                </section>
              </Show>
              {/* Keyed by day, as the rows are: a live refetch must not rebuild a row under an open menu or a focused button. */}
              <For each={byDay(rows())} keyed={(group) => dayKey(group[0]!.dueAt)}>
                {(group) => {
                  const day = () => startOfDay(group()[0]!.dueAt)

                  return (
                    <section class="card-surface px-card pt-card" aria-label={dayLabel(day(), now())}>
                      <h2 class="flex items-baseline gap-2 pb-1.5 t-head">
                        {dayLabel(day(), now())}
                        <Show when={dayLabel(day(), now()) !== `${formatWeekday(day())} ${formatDayMonth(day())}`}>
                          <span class="t-meta font-normal text-muted-foreground">{formatWeekday(day())} {formatDayMonth(day())}</span>
                        </Show>
                      </h2>
                      <For each={group()} keyed={(r) => r.key}>{(row) => <AgendaRow row={row()} channels={channels()} accountOf={accountOf} />}</For>
                    </section>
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
