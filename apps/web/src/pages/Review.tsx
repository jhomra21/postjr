import { type Channel, type PublicReview, REVIEW } from "@j-post/domain/api"
import { createEffect, createMemo, createSignal, Errored, For, Loading, onCleanup, Show } from "solid-js"
import { ulid } from "ulid"
import { ApiError, api, getPublicReview } from "../api.ts"
import { ActionMenu } from "../components/ActionMenu.tsx"
import { type Fact, Facts } from "../components/Facts.tsx"
import { Icon } from "../components/Icons.tsx"
import { FerryMark } from "../components/Marks.tsx"
import { Preview } from "../components/previews/Preview.tsx"
import type { Draft } from "../compose/draft.ts"
import { noRepeat } from "../compose/repeat.ts"
import { formatDateTime, NETWORK_LABELS, REVIEW_BADGES, REVIEW_LABELS } from "../format.ts"
import { friendlyError, useAction } from "../form.ts"
import { Badge } from "../ui/badge.tsx"
import { Button } from "../ui/button.tsx"
import { inputClass, Input } from "../ui/input.tsx"
import { Skeleton } from "../ui/skeleton.tsx"
import { readStored, writeStored } from "../storage.ts"
import { useNarrow } from "../viewport.ts"

type Page = typeof PublicReview.Type

const REVIEW_PATH = /^\/review\/([^/]+)\/?$/

/** The token of a review link's address, or undefined for any other path. */
export const reviewToken = (pathname: string) => REVIEW_PATH.exec(pathname)?.[1]

/** What the previews read: the page's targets as accounts, each with the exact text it would post. */
const channelOf = (target: Page["targets"][number], index: number): Channel => ({ ...target, id: `target-${index}`, status: "active", lastCheckedAt: null, lastError: null })

const draftOf = (page: Page): Draft => ({
  body: page.body,
  media: page.media.map((m) => ({ ...m, assetId: m.url })),
  canvas: [],
  notes: [],
  attachedNotes: [],
  overrides: Object.fromEntries(page.targets.map((t, i) => [`target-${i}`, t.text])),
  tiktok: {},
  selected: [],
  when: "now",
  at: "",
  repeat: noRepeat(),
})

/** The shared field's size and type: `!` beats the field's own size, and `t-input` keeps a phone at 16px so the browser does not zoom into it. */
const FIELD = "t-input! [@media(hover:none)]:h-11"

/** Preview columns by version count, indexed 1 to 3: a lone version keeps a readable width. */
const COLUMNS = ["", "max-w-[560px]", "grid-cols-2", "grid-cols-3"] as const

const REFUSALS = {
  404: { title: "This link is not available", hint: "It may have expired or been replaced. Ask the person who sent it for a new link." },
  429: { title: "Too many requests", hint: "Wait a minute, then reload." },
} as const

const Unavailable = (props: { error: unknown }) => {
  const status = () => (props.error instanceof ApiError ? props.error.status : 0)
  const refusal = () => (Object.entries(REFUSALS).find(([code]) => Number(code) === status())?.[1] ?? { title: "This page could not load", hint: friendlyError(props.error, "Reload to try again.") })

  return (
    <div class="space-y-2 py-16 text-center" role="alert" data-testid="review-unavailable" data-status={status()}>
      <h1 class="title">{refusal().title}</h1>
      <p class="t-body text-muted-foreground">{refusal().hint}</p>
    </div>
  )
}

/** The comment form and the decision bar share one name and one set of requests, so they are made together and placed apart. */
const createFeedback = (props: {
  token: string
  page: Page
  /** How many versions the reviewer has had open; all of them when every one is on screen. */
  viewed: number
  /** Opens the first version not yet looked at. */
  onReviewRemaining: () => void
}) => {
  const narrow = useNarrow()
  /** The name is remembered per link, in this browser only. The key keeps just the start of the link's secret. */
  const nameKey = `j-post.review-name.${props.token.slice(0, 12)}`
  const [author, setAuthor] = createSignal(readStored(nameKey) ?? "")
  /** A phone shows the name field only once a decision or comment needs it. */
  const [asking, setAsking] = createSignal(false)
  /** Counts the times a name was asked for, so each press without one moves focus to the field again. */
  const [asked, setAsked] = createSignal(0)
  const [body, setBody] = createSignal("")
  // A resend of the same comment carries the same id, so a lost answer cannot post it twice; a changed text is a new comment.
  const [commentId, setCommentId] = createSignal(ulid())
  const comment = useAction()
  const decision = useAction()
  const [sent, setSent] = createSignal<string | null>(null)
  let name: HTMLInputElement | undefined
  let field: HTMLTextAreaElement | undefined

  const [unnamed, setUnnamed] = createSignal(false)
  /** "Request changes" with nothing written: the comment field is asked for instead of sending a bare decision. */
  const [uncommented, setUncommented] = createSignal(false)

  const total = () => props.page.targets.length
  const unviewed = () => total() - props.viewed
  const [confirming, setConfirming] = createSignal(false)

  /** Approving with versions unopened asks once, so "approve all" is never a claim about text nobody read. */
  const approve = () => {
    if (!named()) return

    if (unviewed() > 0 && !confirming()) return setConfirming(true)
    void decide("approved")
  }

  /** On a phone, with versions unread, the next unread version is the one primary action; approving waits in a menu, a deliberate second step. */
  const unread = () => narrow() && unviewed() > 0

  /** The count the decision covers, in the button that makes it. */
  const approveLabel = () => {
    const versions = props.page.targets.length

    if (versions > 1) return narrow() ? `Approve all ${versions}` : `Approve all ${versions} versions`

    return versions === 1 ? "Approve this version" : "Approve"
  }

  // The fixed bar's height, read when it is laid out and when it changes (the unopened-versions prompt replaces its buttons), never on a timer.
  const [barHeight, setBarHeight] = createSignal(0)
  /** A phone's keyboard covers the bottom edge, so the bar steps aside while the comment is being written. */
  const [typing, setTyping] = createSignal(false)

  const watchBar = (bar: HTMLElement) => {
    // A hidden bar measures 0; the spacer keeps its height so the page does not move when the bar comes back.
    const observer = new ResizeObserver(() => { if (bar.offsetHeight > 0) setBarHeight(bar.offsetHeight) })
    observer.observe(bar)
    onCleanup(() => observer.disconnect())
  }

  /** True with a name. Without one the bar shows its name field, focuses it and says why. */
  const named = () => {
    const missing = !author().trim()
    setUnnamed(missing)

    if (missing) {
      setTyping(false)
      setAsking(true)
      setAsked(asked() + 1)
    }

    return !missing
  }

  createEffect(asked, (count) => {
    if (count > 0) name?.focus()
  })

  /** Whether the comment landed; an empty comment is not sent and is not a failure. */
  const send = async () => {
    if (!named() || !body().trim()) return false
    const ok = await comment.run(() => api.comment(props.token, { id: commentId(), author: author().trim(), body: body().trim() }))

    if (ok) {
      setBody("")
      setCommentId(ulid())
      setSent("Comment sent.")
      // Sending keeps the field focused (so the bar does not jump over the button); once sent, the bar returns.
      field?.blur()
    }

    return ok
  }

  /** Changes need saying: the comment goes first, then the decision; with no comment the field is brought into view. */
  const requestChanges = async () => {
    if (!named()) return

    if (!body().trim()) {
      setUncommented(true)
      field?.focus()
      field?.scrollIntoView({ block: "center" })

      return
    }

    if (await send()) await decide("changes_requested")
  }

  const decide = async (value: "approved" | "changes_requested") => {
    if (!named()) return

    const ok = await decision.run(async () => {
      try {
        await api.decide(props.token, { decision: value, author: author().trim(), revision: props.page.revision })
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) throw new Error("This post changed while you were reading it. The page now shows the latest version; read it again, then decide.")
        throw e
      }
    })

    if (ok) setSent(value === "approved" ? "You approved this post." : "You asked for changes.")
  }

  /** One name for the comment and the decision, in the decision bar beside the buttons that need it. */
  const nameField = () => (
    <label class="block space-y-1 md:w-72">
      <span class="label">Your name, shown with your decision</span>
      <Input ref={(el) => (name = el)} class={FIELD} placeholder="Your name" autocomplete="name" maxlength={REVIEW.nameChars} aria-invalid={unnamed() ? "true" : undefined} value={author()} onInput={(e) => (setAuthor(e.currentTarget.value), writeStored(nameKey, e.currentTarget.value), setUnnamed(false))} />
      <Show when={unnamed()}><span class="t-meta block text-rust-ink" role="alert">Add your name first.</span></Show>
    </label>
  )

  const bar = () => (
    <>
      {/* A phone's bar is fixed to the screen, and the page keeps room as tall as it at its foot, so the form is never covered. A window's sticks to the bottom edge while the versions above it are read, and rests under them. */}
      <div
        ref={watchBar}
        class={narrow()
          ? `fixed inset-x-0 bottom-0 z-10 space-y-2 border-t border-border bg-card/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur ${typing() ? "hidden" : ""}`
          : "sticky bottom-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-border bg-background/95 py-2.5 backdrop-blur"}
        data-testid="decision-bar"
      >
        <Show when={total() > 1}>
          <div class="flex items-baseline justify-between gap-3 md:contents">
            <p class="t-meta min-w-0 font-medium text-foreground md:whitespace-nowrap" data-testid="review-viewed">{props.viewed} of {total()} viewed</p>
            <Show when={unread() && !confirming()}><p class="t-meta min-w-0 text-right text-muted-foreground">View all {total()} versions, then approve</p></Show>
          </div>
        </Show>
        <Show when={!narrow() || asking()}>{nameField()}</Show>
        <Show
          when={confirming() && unviewed() > 0}
          fallback={
            <div class="flex gap-2">
              <Show when={unread()}>
                <Button type="button" size="lg" class="h-11 min-w-0 flex-1" onClick={props.onReviewRemaining}>Next version · {props.viewed + 1} of {total()}</Button>
              </Show>
              <Show when={!unread()}>
                <Button type="button" size="lg" class="h-11 min-w-0 flex-1 md:h-10" disabled={decision.busy()} onClick={approve}><Show when={!narrow()}><Icon name="check" /></Show>{approveLabel()}</Button>
              </Show>
              <Button type="button" size={unread() ? "default" : "lg"} variant="outline" class="h-11 border border-input! md:h-10" disabled={decision.busy() || comment.busy()} onClick={() => void requestChanges()}><Show when={!narrow()}><Icon name="compose" /></Show>Request changes</Button>
              <Show when={unread()}>
                <ActionMenu class="size-11" label="More decisions" actions={[{ label: `Approve all ${total()} without opening them`, disabled: decision.busy(), onSelect: approve }]} />
              </Show>
            </div>
          }
        >
          <div class="space-y-2 md:flex md:flex-wrap md:items-center md:gap-3 md:space-y-0" role="group" aria-label="Versions not opened">
            <p class="t-meta font-medium">{unviewed()} {unviewed() === 1 ? "version has" : "versions have"} not been opened.</p>
            <div class="flex gap-2">
              <Button type="button" size="lg" class="h-11 min-w-0 flex-1 md:h-10" onClick={() => { setConfirming(false); props.onReviewRemaining() }}>Review remaining versions</Button>
              <Button type="button" size="lg" variant="outline" class="h-11 border border-input! md:h-10" disabled={decision.busy()} onClick={() => void decide("approved")}>Approve all anyway</Button>
            </div>
          </div>
        </Show>
      </div>
    </>
  )

  const form = () => (
    <section class="space-y-4" aria-labelledby="feedback">
      <h2 id="feedback" class="t-head">Your feedback</h2>
      <form class="space-y-2" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <label class="block">
          <span class="label">Comment</span>
          <textarea
            ref={(el) => (field = el)}
            class={[inputClass, "min-h-24 t-input!"]}
            maxlength={REVIEW.commentChars}
            aria-invalid={uncommented() ? "true" : undefined}
            value={body()}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            onInput={(e) => { setBody(e.currentTarget.value); setCommentId(ulid()); setUncommented(false) }}
          />
        </label>
        <Show when={uncommented()}><p class="t-meta text-rust-ink" role="alert">Say what to change, then request changes.</p></Show>
        <div class="flex items-center justify-between gap-2">
          <span class="t-meta text-muted-foreground tabular-nums">
            {body().length}/{REVIEW.commentChars}
            <Show when={!body().trim()}> <span id="comment-hint">· Write a comment to send it.</span></Show>
          </span>
          <Button type="submit" variant="outline" class="border border-input! [@media(hover:none)]:h-11" onMouseDown={(e) => e.preventDefault()} disabled={comment.busy() || !body().trim()} aria-describedby={body().trim() ? undefined : "comment-hint"}>Send comment</Button>
        </div>
        <Show when={comment.error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
      </form>
      <Show when={sent()}>{(message) => <p class="t-meta text-moss-ink" role="status" data-testid="review-sent">{message()}</p>}</Show>
      <Show when={decision.error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
    </section>
  )

  return { bar, form, barHeight }
}

const Conversation = (props: { page: Page }) => (
  <section class="space-y-2" aria-labelledby="conversation">
    <h2 id="conversation" class="t-head">Comments</h2>
    <ul class="t-body space-y-2" data-testid="review-thread">
      <For each={props.page.comments} fallback={<li class="text-muted-foreground">No comments yet.</li>}>
        {(c) => (
          <li class="card transition-opacity duration-150 ease-(--ease-out) starting:opacity-0 motion-reduce:transition-none" data-testid="review-thread-comment">
            <div class="t-meta flex items-baseline justify-between gap-2 text-muted-foreground">
              <span class="min-w-0 truncate font-medium text-foreground">{c.author}</span>
              <span class="shrink-0">{formatDateTime(c.createdAt)}</span>
            </div>
            <p class="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{c.body}</p>
            <Show when={c.resolved}><span class="t-meta mt-1 block text-moss-ink">Resolved</span></Show>
          </li>
        )}
      </For>
    </ul>
    <For each={props.page.decisions}>
      {(d) => <p class="t-body"><span class="font-medium">{d.author}</span> {d.decision === "approved" ? "approved this" : "asked for changes"} <span class="t-meta text-muted-foreground">· {formatDateTime(d.createdAt)}</span></p>}
    </For>
  </section>
)

const Content = (props: { token: string }) => {
  const page = createMemo(() => getPublicReview(props.token))
  const narrow = useNarrow()
  const draft = createMemo(() => draftOf(page()))
  /** On a phone the first version is open and a tap opens another in its place; the rest stay folded so the decision is not pages away. */
  const [openAt, setOpenAt] = createSignal(0)
  const [seen, setSeen] = createSignal<ReadonlySet<number>>(new Set([0]))
  const total = () => page().targets.length
  /** A window shows every version at once; a phone has seen the ones it opened. */
  const viewed = () => (narrow() ? seen().size : total())

  const [all, setAll] = createSignal(false)
  const isOpen = (i: number) => all() || openAt() === i

  const toggle = (i: number) => {
    setOpenAt(isOpen(i) ? -1 : i)
    setAll(false)
    setSeen((s) => new Set(s).add(i))
  }

  /** The selector shows one version, in place of whichever was open. */
  const select = (i: number) => {
    setOpenAt(i)
    setAll(false)
    setSeen((s) => new Set(s).add(i))
  }

  /** Every version open at once counts as having looked at each. */
  const toggleAll = () => {
    const next = !all()
    setAll(next)

    if (next) setSeen(new Set(page().targets.keys()))
  }

  const reviewRemaining = () => {
    const next = page().targets.findIndex((_, i) => !seen().has(i))

    if (next < 0) return
    toggle(next)
    document.querySelector(`[data-testid="preview-target-${next}"]`)?.scrollIntoView({ block: "start" })
  }

  const facts = (): ReadonlyArray<Fact> => {
    const versions = page().targets.length

    return [
      versions > 0 ? { value: versions, label: versions === 1 ? "network version to review" : "network versions to review" } : null,
      page().sender ? { value: page().sender!, label: "sent it" } : null,
      page().plannedAt !== null ? { value: formatDateTime(page().plannedAt!), label: "planned" } : null,
    ].filter((fact) => fact !== null)
  }

  const feedback = createFeedback({
    token: props.token,
    get page() { return page() },
    get viewed() { return viewed() },
    onReviewRemaining: reviewRemaining,
  })

  return (
    <div class="space-y-6" style={{ "padding-bottom": narrow() ? `${feedback.barHeight()}px` : undefined }}>
      <div class="space-y-1.5" data-testid="review-page-state" data-state={page().state}>
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="title">Review this post</h1>
          <Badge variant={REVIEW_BADGES[page().state]} class="h-7 px-3">{REVIEW_LABELS[page().state] || "Waiting for review"}</Badge>
        </div>
        <div data-testid="review-context"><Facts facts={facts()} zone /></div>
      </div>
      <Show
        when={page().targets.length > 0}
        fallback={
          <article class="card space-y-3" data-testid="review-plain">
            <p class="t-body whitespace-pre-wrap [overflow-wrap:anywhere]">{page().body}</p>
            <For each={page().media}>{(m) => <Show when={m.kind === "image"} fallback={<video src={m.url} controls muted class="w-full rounded-lg bg-black" />}><img src={m.url} alt={m.alt} class="max-h-80 w-full rounded-lg object-contain" /></Show>}</For>
          </article>
        }
      >
        <Show when={narrow() && total() > 1}>
          {/* The version being read is named above its preview, so the others are one tap away without scrolling past the media. */}
          <div class="flex flex-wrap gap-2" role="group" aria-label="Versions">
            <For each={page().targets}>
              {(t, i) => (
                <Button type="button" variant="outline" class="h-11 min-w-11 border border-input! aria-pressed:bg-sea-soft aria-pressed:text-primary" aria-pressed={isOpen(i()) && !all() ? "true" : "false"} onClick={() => select(i())}>
                  {page().targets.filter((o) => o.network === t.network).length > 1 ? t.handle : NETWORK_LABELS[t.network]}
                </Button>
              )}
            </For>
          </div>
          <Button type="button" variant="outline" class="h-11 w-full border border-input!" aria-pressed={all() ? "true" : "false"} onClick={toggleAll}>{all() ? "Show one at a time" : "Show all versions"}</Button>
        </Show>
        {/* One column per version up to three, so no card is wider than the others; a lone version stays a readable width. */}
        <div class={narrow() ? "space-y-2" : `grid items-stretch gap-4 ${COLUMNS[Math.min(total(), 3)]}`} data-testid="review-previews">
          <For each={page().targets}>
            {(t, i) => <Preview channel={channelOf(t, i())} draft={draft()} custom={t.custom} collapsible={narrow()} inspect open={isOpen(i())} onToggle={() => toggle(i())} />}
          </For>
        </div>
      </Show>
      {/* The decision follows the versions it is about: stuck to the window's bottom edge beside them, fixed to a phone's. */}
      {feedback.bar()}
      <Conversation page={page()} />
      {feedback.form()}
    </div>
  )
}

/** Keeps the secret in the address out of Referer headers and search engines. */
const guardAddress = () => {
  const tags = [["referrer", "no-referrer"], ["robots", "noindex"]].map(([name, content]) => Object.assign(document.createElement("meta"), { name, content }))
  document.head.append(...tags)
  onCleanup(() => tags.forEach((tag) => tag.remove()))
}

/**
 * What anyone with a review link sees: the post's previews and media, the
 * comments so far, and the controls to comment and decide. No session is
 * involved, and the page knows nothing else of the workspace.
 */
export const ReviewPage = (props: { token: string }) => {
  guardAddress()

  return (
    <main class="mx-auto max-w-5xl space-y-6 px-4 py-6 md:py-10">
      <header class="flex items-center gap-2">
        <FerryMark />
        <span class="t-head font-display">J-Post</span>
      </header>
      <Errored fallback={(error) => <Unavailable error={error()} />}>
        <Loading fallback={<Skeleton class="h-96 w-full" />}><Content token={props.token} /></Loading>
      </Errored>
    </main>
  )
}
