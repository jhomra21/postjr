import type { Publication } from "@postjr/domain/api"
import { CANNOT_DELETE, cannotDeleteMessage } from "@postjr/domain/networks"
import type { JSX } from "@solidjs/web"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getChannels } from "../api.ts"
import type { CopyGroup } from "../copies.ts"
import { useAction } from "../form.ts"
import { channelName, excerpt, fixLabel, formatDateTime, NETWORK_LABELS, partsStatus, partStates, sentAsDraft, type ShownState, shownState, STATE_BADGES, STATE_LABELS, stageLabel, worstLabel, worstState } from "../format.ts"
import { type AccountChannel, Account, AccountSet } from "./Account.tsx"
import { YouTubeIcon } from "./Marks.tsx"
import { ExpandableText } from "./ExpandableText.tsx"
import { Icon } from "./Icons.tsx"
import { Badge } from "../ui/badge.tsx"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import type { MenuAction } from "./ActionMenu.tsx"
import { isLive, isMarkable } from "./DeletePost.tsx"
import { captionCopies } from "../copyCaption.ts"
import { PostActions } from "./PostActions.tsx"
import { PostNumbers } from "./PostNumbers.tsx"
import { PartCount } from "./PartCount.tsx"
import { PostThumb } from "./PostThumb.tsx"
import { RepeatMark } from "./RepeatMark.tsx"

/**
 * List key for publications. Refetches return new objects, and keying on them
 * would remount every item on each live update, dropping a half-typed URL or
 * an open confirmation.
 */
export const byId = (p: Publication) => p.id

/** A copy's account as `Account` and `AccountStack` draw it: the connected channel's picture and name, or the copy's own handle when the channel is gone. */
export const useAccountOf = () => {
  const channels = createMemo(() => getChannels())
  const byChannel = createMemo(() => new Map<string, AccountChannel>(channels().map((c) => [c.id, c])))

  return (p: Pick<Publication, "channelId" | "network" | "handle">): AccountChannel => byChannel().get(p.channelId) ?? { network: p.network, handle: p.handle, avatarUrl: null, displayName: null }
}

/** What failures share: copies the network refused for the same reason read as one, so a list says the reason once. Any other copy stands alone. */
export const failureKey = (p: Publication) => (p.state === "failed" && p.errorMessage ? p.errorMessage : p.id)

/** The copies that repeat an earlier copy's failure, in list order. Only the first of each reason gets the solid button; these get `quiet` ones. */
export const quietCopies = (copies: ReadonlyArray<Publication>): ReadonlySet<string> => {
  const seen = new Set<string>()

  const repeats = copies.filter((p) => {
    const key = failureKey(p)
    const repeat = seen.has(key)

    seen.add(key)

    return repeat
  })

  return new Set(repeats.map(byId))
}

/**
 * The one shape of a post in a list: History's, the Agenda's, a failure's. Its parts (styles.css, "A post row's anatomy") are `lead` (a
 * checkbox or the time), the picture, the words, one footer cluster (the state, the accounts or the `toggle` that opens per-account
 * lines, then `meta`: time, repeat), `actions`, and `detail` (`children`: a failure's reason and its fix). The row's own width picks the layout. What a person must act
 * on (the state, the send time, a failure reason) is `data-essential` where the caller draws it and is never cut.
 */
export const PostEntry = (props: {
  /** The post's full words; the clamp cuts them, so a wider row shows more. */
  readonly text: string
  readonly href: string
  /** Clamp in lines; three unless a caller needs less. */
  readonly lines?: 2 | 3
  /** Compact list copy (the Agenda's narrow Drafts rail). */
  readonly compact?: boolean
  /** A record people read back (History) offers "Show full post" when the clamp cuts the words; a queue opens the post instead. */
  readonly expandable?: boolean
  readonly media?: Publication["media"]
  /** Parts of the post's thread; more than one adds a quiet "1/3" to the footer. */
  readonly parts?: number
  readonly meta?: JSX.Element
  /** The post's numbers (`PostNumbers`): after the time at a wide row's footer, with the accounts on a narrow one. */
  readonly numbers?: JSX.Element
  readonly accounts?: ReadonlyArray<AccountChannel>
  /** The post's state in words. */
  readonly badge?: JSX.Element
  readonly lead?: JSX.Element
  readonly toggle?: JSX.Element
  readonly actions?: JSX.Element
  readonly children?: JSX.Element
}) => (
  <div data-slot="entry">
    <div data-slot="entry-grid">
      <div data-part="lead">{props.lead}</div>
      <div data-part="thumb"><PostThumb media={props.media} /></div>
      {/* The link is inline text in the clamped paragraph; on touch its ::after is the row's tap target (styles.css). */}
      <div data-part="title"><ExpandableText text={props.text} href={props.href} lines={props.lines ?? 3} expandable={props.expandable} compact={props.compact} /></div>
      <div data-part="foot">
        <div data-part="cluster">
          <div data-part="state">{props.badge}</div>
          <div data-part="accounts">
            <AccountSet channels={props.accounts ?? []} />
          </div>
          <div data-part="toggle">{props.toggle}</div>
        </div>
        <div data-part="meta">{props.meta}<PartCount parts={props.parts ?? 1} /></div>
        <div data-part="numbers">{props.numbers}</div>
      </div>
      <div data-part="actions" class="relative z-10 items-center gap-2">{props.actions}</div>
      <div data-part="detail">{props.children}</div>
    </div>
  </div>
)

/** The post's accounts (`AccountSet`) and a chevron as one button: opens each account's state. It is the row's only account set, so the row names its recipients once; `failed` copies are said on the button, since a failure may sit behind it. */
export const AccountsToggle = (props: { readonly open: boolean; readonly accounts: ReadonlyArray<AccountChannel>; readonly failed?: number; readonly onToggle: () => void }) => (
  <button
    class={buttonVariants({ variant: "ghost", size: "sm", class: "inline-grid! min-h-7 min-w-0 max-w-full shrink whitespace-normal! grid-cols-[minmax(0,1fr)_auto] gap-x-1.5 px-2 py-0.5 text-left t-meta text-muted-foreground hover:bg-accent hover:text-accent-foreground [@media(pointer:coarse)]:min-h-11" })}
    type="button"
    aria-expanded={props.open ? "true" : "false"}
    aria-label={`${props.accounts.length} accounts, ${props.open ? "hide" : "show"} each account's state${props.failed ? `, ${props.failed} failed` : ""}`}
    onClick={props.onToggle}
  >
    <span class="flex min-w-0 flex-wrap items-center gap-x-1.5">
      <AccountSet channels={props.accounts} />
      <Show when={props.failed}><span class="font-medium whitespace-nowrap text-rust-ink">{props.failed} failed</span></Show>
    </span>
    <Icon name="chevron" class={`transition-transform duration-150 ease-(--ease-out) motion-reduce:transition-none ${props.open ? "rotate-180" : ""}`} />
  </button>
)

/** The note and the action for a copy PostJr cannot delete itself. */
export const MarkDeleted = (props: { publication: Publication }) => {
  const { busy, error, run } = useAction()
  const mark = () => void run(() => api.markDeleted(props.publication.id))

  return (
    <div class="t-meta mt-2 flex flex-wrap items-center gap-3">
      <span class="text-muted-foreground">{channelName(props.publication)}: {cannotDeleteMessage(props.publication.network)}</span>
      <Button variant="link" size="inline" class="text-rust-ink" type="button" disabled={busy()} onClick={mark}>Mark as deleted</Button>
      <Show when={error()}>{(message) => <span class="text-rust-ink" role="alert">{message()}</span>}</Show>
    </div>
  )
}

/** The choices for a copy PostJr could not confirm: its live link, publish again, or cancel. */
export const ResolveUnconfirmed = (props: { publication: Publication }) => {
  const p = () => props.publication
  const [url, setUrl] = createSignal("")
  const action = useAction()
  const { busy, error } = action
  const run = (resolution: { url: string } | { retry: true } | { cancel: true }) => void action.run(() => api.resolve(p().id, resolution))

  return (
    <div class="t-meta mt-3 space-y-2 rounded-field bg-notice p-3 text-notice-ink [overflow-wrap:anywhere]">
      <p>PostJr could not confirm whether this was published. Check {channelName(p())}, then choose:</p>
      <form
        class="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          run({ url: url() })
        }}
      >
        <Input class="min-w-48 flex-1" type="url" placeholder="Paste the live post URL" value={url()} onInput={(e) => setUrl(e.currentTarget.value)} required />
        <Button variant="secondary" class="shrink-0" type="submit" pending={busy()}>It was published</Button>
      </form>
      <div class="flex flex-wrap gap-2">
        <Button variant="secondary" type="button" disabled={busy()} onClick={() => run({ retry: true })}>Publish again</Button>
        <Button variant="destructive" type="button" disabled={busy()} onClick={() => run({ cancel: true })}>Cancel</Button>
      </div>
      <Show when={error()}>{(message) => <p class="text-rust-ink" role="alert">{message()}</p>}</Show>
    </div>
  )
}

/** What a block's copies came to when they differ, failures first: "1 failed · 2 published". The pill says only the worst state. */
const partialResult = (copies: ReadonlyArray<Publication>) => {
  const count = (state: ShownState) => copies.filter((c) => shownState(c) === state).length
  // A draft (a TikTok inbox copy, a private YouTube upload) is not a published post, so it is counted on its own.
  const drafts = copies.filter(sentAsDraft).length
  const [published, failed, cancelled, deleted] = [count("published") - drafts, count("failed"), count("cancelled"), count("deleted")]
  const mixed = [published, drafts, failed, cancelled, deleted].filter((n) => n > 0).length > 1

  return mixed
    ? [failed > 0 && `${failed} failed`, deleted > 0 && `${deleted} deleted`, published > 0 && `${published} published`, drafts > 0 && `${drafts} sent as draft`, cancelled > 0 && `${cancelled} cancelled`].filter((part) => part !== false).join(" · ")
    : ""
}

interface Selection {
  readonly selected: boolean
  readonly toggle: () => void
}

/**
 * One copy of a post and what can be done to it. A post with one copy is its own row (`PostEntry`, whose lead is the checkbox and whose
 * right cluster is its account, its state and its actions); one of several copies is a compact line under the post's row. The whole line opens
 * the post (the link's ::after covers it); the checkbox and the actions sit above that cover. A published copy shows a small check instead of
 * a badge, since the row's summary already says how many went out.
 */
const CopyItem = (props: { publication: Publication; group: CopyGroup; accountOf: (p: Publication) => AccountChannel; quiet: ReadonlySet<string>; selection?: Selection }) => {
  const p = () => props.publication
  const action = useAction()
  const { busy, error } = action
  const [confirming, setConfirming] = createSignal(false)
  const network = () => NETWORK_LABELS[p().network]
  const deletable = () => !busy() && isLive(p())
  const single = () => props.group.copies.length === 1
  const below = () => p().state === "failed" || captionCopies([p()]).length > 0
  // The network refused an earlier delete the person already confirmed: trying again asks nothing more.
  const retrying = () => p().deletion === "failed"

  const run = <A,>(work: () => Promise<A>) => void action.run(work)

  const deleteAction = (): ReadonlyArray<MenuAction> => {
    if (!deletable() || confirming()) return []

    return retrying()
      ? [{ label: `Retry delete from ${network()}`, quick: true, primary: true, onSelect: () => run(() => api.deletePublication(p().id)) }]
      : [{ label: `Delete from ${network()}`, destructive: true, onSelect: () => setConfirming(true) }]
  }

  const actions = (class_?: string) => (
    <PostActions copies={[p()]} dueAt={p().dueAt} inline persist={p().state === "failed"} quiet={props.quiet.has(p().id)} extra={deleteAction()} only={single() ? undefined : "copy"} class={class_} />
  )

  const checkbox = (class_: string) => (
    // A copy that cannot be ticked keeps the box's width, so the words of every row start at the same edge while selecting.
    <Show when={props.selection && isLive(p())} fallback={<Show when={props.selection}><span class={`size-5 shrink-0 [@media(pointer:coarse)]:size-11 ${class_}`} /></Show>}>
      {/* The label is the touch target; the box keeps its size. */}
      <label class={`relative z-10 flex size-5 shrink-0 items-center justify-center [@media(pointer:coarse)]:size-11 ${class_}`}>
        <input type="checkbox" aria-label={`Select publication: ${excerpt(p().text)} (${channelName(p())})`} checked={props.selection!.selected} onChange={() => props.selection!.toggle()} />
      </label>
    </Show>
  )

  const extras = (
    <>
      {/* A copy of several is a line, so its numbers sit under it; a post's one copy shows them in its row's footer. */}
      <Show when={!single()}><div class="pl-1.5"><PostNumbers network={p().network} metrics={p().metrics} /></div></Show>
      <Show when={p().betweenParts}><p class="t-meta mt-1 text-muted-foreground" data-testid="parts-status" data-essential>{partsStatus(p())}</p></Show>
      <Show when={p().partsNote}>{(note) => <p class="t-meta mt-1 text-ochre-ink" data-testid="parts-note" data-essential>{note()}</p>}</Show>
      <Show when={p().partCount > 1}>
        <ul class="t-meta mt-1 space-y-0.5 text-muted-foreground" aria-label="Parts" data-testid="part-states">
          <For each={partStates(p())}>{(line) => <li>{line}</li>}</For>
        </ul>
      </Show>
      <Show when={p().deletion === "pending"}><p class="t-meta mt-1 text-muted-foreground">Deleting from {network()}…</p></Show>
      <Show when={shownState(p()) === "replaced"}><p class="t-meta mt-1 text-muted-foreground" data-testid="replaced-hint">Still in {network()}'s inbox until you delete it there.</p></Show>
      <Show when={p().deletion === "deleted"}>
        <p class="t-meta mt-1 text-muted-foreground">{CANNOT_DELETE.has(p().network) ? "Deleted in PostJr only" : `Deleted from ${network()}`}</p>
      </Show>
      {/* YouTube's branding rules: its icon, where a YouTube video is shown, links to that video. */}
      <Show when={p().network === "youtube" && p().state === "published" && p().deletion !== "deleted" ? p().externalUrl : null}>
        {(url) => (
          <a class="t-meta relative z-10 mt-1 inline-flex items-center gap-1.5 text-primary underline underline-offset-[3px]" href={url()} target="_blank" rel="noopener noreferrer" data-testid="youtube-attribution">
            <YouTubeIcon />
            Watch on YouTube
          </a>
        )}
      </Show>
      <Show when={isMarkable(p())}><MarkDeleted publication={p()} /></Show>
      <Show when={deletable() && confirming()}>
        <div class="t-meta mt-2 flex flex-wrap items-center gap-2 rounded-field bg-rust-soft p-3 text-rust-ink">
          <span>Delete this post from {channelName(p())}? This cannot be undone.</span>
          <Button variant="destructive" type="button" onClick={() => (setConfirming(false), run(() => api.deletePublication(p().id)))}>Delete</Button>
          <Button variant="secondary" type="button" onClick={() => setConfirming(false)}>Keep</Button>
        </div>
      </Show>
      <Show when={single() ? null : p().errorMessage}>{(message) => <p class="t-meta mt-1 text-rust-ink wrap-anywhere" data-essential>{message()}</p>}</Show>
      <Show when={p().state === "unconfirmed"}><ResolveUnconfirmed publication={p()} /></Show>
      <Show when={error()}>{(message) => <p class="t-meta mt-1 text-rust-ink" role="alert">{message()}</p>}</Show>
    </>
  )

  return (
    <Show
      when={single()}
      fallback={
        <li class="border-t border-rule px-1.5 py-1.5 first:border-t-0" data-row tabindex="-1" data-testid="publication" data-state={p().state} data-handle={p().handle} data-retry-copy={p().id} style={{ "view-transition-name": `retry-history-${p().id}` }}>
          <div class="t-task relative -mx-1.5 grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center rounded-field px-1.5 hover:bg-accent/50">
            {checkbox("col-start-1 row-start-1 mr-2")}
            <a
              class="col-start-2 row-start-1 flex min-h-8 min-w-0 items-center py-1 after:absolute after:inset-0 after:rounded-field [@media(pointer:coarse)]:min-h-11"
              href={`/posts/${p().postId}`}
            >
              <Account channel={props.accountOf(p())} size="sm" label class={p().state === "published" ? "text-muted-foreground" : "font-medium"} />
            </a>
            {/* A copy that went out is the expected result, so it gets a small check; only the other states earn a badge. */}
            <Show
              when={shownState(p()) === "published" && !sentAsDraft(p())}
              fallback={
                // The parent summary already says "1 failed", and the reason under the line is the failure; a third "Failed" word only repeats them.
                <Show when={!(p().state === "failed" && p().errorMessage)}>
                  <Badge class="col-start-3 row-start-1 mx-2 shrink-0" variant={STATE_BADGES[shownState(p())]}>{stageLabel(p())}</Badge>
                </Show>
              }
            >
              <span class="col-start-3 row-start-1 mx-2 inline-flex shrink-0 text-moss" title={STATE_LABELS.published}>
                <Icon name="check" class="size-4 transition-[opacity,scale] duration-200 ease-(--ease-out) starting:scale-50 starting:opacity-0 motion-reduce:transition-opacity motion-reduce:starting:scale-100" />
                <span class="sr-only">{STATE_LABELS.published}</span>
              </span>
            </Show>
            {actions("relative z-10 col-start-4 row-start-1 justify-end")}
          </div>
          {extras}
        </li>
      }
    >
      <div class="rounded-field" data-row tabindex="-1" data-testid="publication" data-state={p().state} data-handle={p().handle} data-retry-copy={p().id}>
        <PostEntry
          text={props.group.text}
          parts={props.group.parts}
          href={`/posts/${p().postId}`}
          expandable
          lines={3}
          media={p().media}
          lead={checkbox("mt-0.5")}
          meta={
            <>
              <p class="t-meta min-w-0 whitespace-nowrap text-muted-foreground" data-essential>{formatDateTime(p().dueAt)}</p>
              <RepeatMark series={p().series} words />
            </>
          }
          numbers={<PostNumbers network={p().network} metrics={p().metrics} />}
          accounts={[props.accountOf(p())]}
          badge={<Badge variant={STATE_BADGES[shownState(p())]} data-testid="post-summary" data-essential>{stageLabel(p())}</Badge>}
          actions={below() ? undefined : actions()}
        >
          <Show when={p().errorMessage}>{(message) => <p class="t-meta text-rust-ink wrap-anywhere" data-essential>{message()}</p>}</Show>
          {/* A failed copy's next step (Fix image, Retry) and a video draft's Copy caption are wider than the actions track, so they sit under the words. */}
          <Show when={below()}><div class="mt-1.5">{actions()}</div></Show>
        </PostEntry>
        {extras}
      </div>
    </Show>
  )
}

/** Copies of one post that failed for the same reason, two or more, keyed by the reason. Any other copy keeps its own line. */
const sharedFailures = (copies: ReadonlyArray<Publication>): ReadonlyArray<ReadonlyArray<Publication>> => {
  const byReason = new Map<string, Array<Publication>>()

  for (const c of copies) {
    if (c.state !== "failed" || !c.errorMessage) continue
    byReason.set(c.errorMessage, [...(byReason.get(c.errorMessage) ?? []), c])
  }

  return [...byReason.values()].filter((group) => group.length > 1)
}

/** Accounts that failed for one reason: the accounts together, the reason once, one fix, then a retry for all of them. */
const FailureGroup = (props: { copies: ReadonlyArray<Publication>; accountOf: (p: Publication) => AccountChannel }) => {
  const first = () => props.copies[0]!
  const { busy, error, run } = useAction()
  const retry = () => void run(() => api.schedule(first().postId, props.copies.map((c) => c.channelId)))

  return (
    <li class="border-t border-rust-line px-1.5 py-2 first:border-t-0" data-testid="failure-group">
      <ul class="flex flex-wrap gap-x-4 gap-y-1">
        <For each={props.copies} keyed={byId}>
          {(p) => (
            <li class="t-task flex min-h-8 items-center gap-2 font-medium" data-testid="publication" data-state={p().state} data-handle={p().handle}>
              <Account channel={props.accountOf(p())} size="sm" label />
            </li>
          )}
        </For>
      </ul>
      <p class="t-meta mt-1 text-rust-ink" data-essential>{first().errorMessage}</p>
      <div class="mt-1.5 flex flex-wrap items-center gap-1">
        <Show when={first().contentRejected}>
          <a class={buttonVariants({ variant: "default", size: "sm" })} href={`/posts/${first().postId}`}>{fixLabel(first())}</a>
        </Show>
        <Button variant={first().contentRejected ? "ghost" : "default"} size="sm" pending={busy()} onClick={retry}>Retry failed accounts</Button>
      </div>
      <Show when={error()}>{(message) => <p class="t-meta mt-1 text-rust-ink" role="alert">{message()}</p>}</Show>
    </li>
  )
}

/**
 * A post whose every copy went out and left nothing to do: two or more copies, all published, none deleted or awaiting a manual delete.
 * Its account lines fold into the summary. Anything else (a failure, a copy still to resolve) stays expanded.
 */
const isClean = (c: Publication) => c.state === "published" && c.deletion === null && !isMarkable(c)
const isSettled = (copies: ReadonlyArray<Publication>) => copies.length > 1 && copies.every(isClean)

/**
 * A post's copies that went out together. One copy is one row. Several are a row for the post (its words and time once, its accounts, what
 * they came to) and a line per account under it, folded away behind a chevron when all of them succeeded.
 */
export const PostBlock = (props: { group: CopyGroup; accountOf: (p: Publication) => AccountChannel; quiet: ReadonlySet<string>; selection?: { readonly has: (id: string) => boolean; readonly toggle: (id: string) => void } }) => {
  const accountOf = props.accountOf
  const [open, setOpen] = createSignal(false)
  const copies = () => props.group.copies
  const settled = () => isSettled(copies())
  // Ticking copies needs their lines, so selecting opens every block.
  const expanded = () => !settled() || open() || props.selection !== undefined
  // The toggle draws the accounts when the lines can fold; otherwise the row's own stack does.
  const folds = () => settled() && props.selection === undefined

  const failureGroups = createMemo(() => sharedFailures(copies()))
  const grouped = createMemo(() => new Set(failureGroups().flat().map(byId)))

  // A mixed result opens on what needs a look; two or more copies that went out cleanly wait behind one control.
  const quiet = createMemo(() => {
    const clean = props.selection === undefined && !settled() ? copies().filter(isClean) : []

    return clean.length > 1 ? clean : []
  })

  const quietIds = createMemo(() => new Set(quiet().map(byId)))

  const item = (p: () => Publication) => (
    <CopyItem publication={p()} group={props.group} accountOf={accountOf} quiet={props.quiet} selection={props.selection && { selected: props.selection.has(p().id), toggle: () => props.selection!.toggle(p().id) }} />
  )

  return (
    <li class="border-t border-rule px-1.5 py-3 first:border-t-0" data-testid="post-block" data-post={props.group.postId}>
      <Show when={copies().length > 1} fallback={<For each={copies()} keyed={byId}>{item}</For>}>
        <PostEntry
          text={props.group.text}
          parts={props.group.parts}
          href={`/posts/${props.group.postId}`}
          expandable
          lines={3}
          media={copies()[0]?.media}
          meta={
            <>
              <p class="t-meta flex min-w-0 items-center gap-1 text-muted-foreground">
                <Show when={partialResult(copies())}>
                  {(result) => <span class="truncate" data-essential>{result()} ·</span>}
                </Show>
                <span class="shrink-0 whitespace-nowrap" data-essential>{formatDateTime(props.group.dueAt)}</span>
              </p>
              <RepeatMark series={copies()[0]?.series} words />
            </>
          }
          accounts={folds() ? undefined : copies().map(accountOf)}
          badge={<Badge variant={STATE_BADGES[worstState(copies())]} data-testid="post-summary" data-essential>{worstLabel(copies())}</Badge>}
          toggle={<Show when={folds()}><AccountsToggle open={open()} accounts={copies().map(accountOf)} onToggle={() => setOpen(!open())} /></Show>}
          actions={<PostActions only="post" copies={copies()} dueAt={props.group.dueAt} />}
        />
        {/* The lines reach into the block's padding, so a line's hover background is wider than its text. */}
        <Show when={expanded()}>
          <ul class="-mx-1.5 mt-1.5">
            {/* The failed account comes first: it is the one with something to do. */}
            <For each={failureGroups()} keyed={(group) => failureKey(group[0]!)}>{(group) => <FailureGroup copies={group()} accountOf={accountOf} />}</For>
            <For each={copies().filter((c) => !grouped().has(c.id) && !quietIds().has(c.id)).toSorted((a, b) => Number(b.state === "failed") - Number(a.state === "failed"))} keyed={byId}>{item}</For>
            <Show when={quiet().length > 0}>
              <li class="px-1.5">
                <button type="button" class={buttonVariants({ variant: "link", size: "sm", class: "min-h-8 gap-1 t-control" })} aria-expanded={open() ? "true" : "false"} onClick={() => setOpen(!open())}>
                  {quiet().length} published copies
                  <Icon name="chevron" class={`transition-transform duration-150 ease-(--ease-out) motion-reduce:transition-none ${open() ? "rotate-180" : ""}`} />
                </button>
              </li>
              <Show when={open()}><For each={quiet()} keyed={byId}>{item}</For></Show>
            </Show>
          </ul>
        </Show>
      </Show>
    </li>
  )
}
