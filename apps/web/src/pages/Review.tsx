import { type Channel, type PublicReview, REVIEW } from "@postjr/domain/api"
import { createEffect, createMemo, createSignal, Errored, For, Loading, onCleanup, Show } from "solid-js"
import { ulid } from "ulid"
import { ApiError, api, getPublicReview } from "../api.ts"
import { AccountMark, FerryMark } from "../components/Marks.tsx"
import { Preview } from "../components/previews/Preview.tsx"
import type { Draft } from "../compose/draft.ts"
import { noRepeat } from "../compose/repeat.ts"
import { formatDateTime, formatDayMonth, formatTime, formatWeekday, NETWORK_LABELS, REVIEW_BADGES, REVIEW_LABELS, zoneName } from "../format.ts"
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
const channelOf = (target: Page["targets"][number], index: number): Channel => ({ ...target, id: `target-${index}`, status: "active", lastCheckedAt: null, lastError: null, reconnectBy: null, readsNumbers: true })

const draftOf = (page: Page): Draft => ({
  body: page.body,
  media: page.media.map((m) => ({ ...m, assetId: m.url })),
  canvas: [],
  notes: [],
  attachedNotes: [],
  thread: [],
  later: {},
  overrides: Object.fromEntries(page.targets.map((t, i) => [`target-${i}`, t.text])),
  mediaOverrides: {},
  tiktok: {},
  youtube: {},
  pinterest: {},
  reddit: {},
  xCommunity: {},
  selected: [],
  shortenLinks: false,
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

/**
 * The one decision form, under the comment thread: a name, a comment (required to request changes, optional to approve) and the two
 * decisions. A comment goes first, then the decision, so the owner reads why.
 */
const Decision = (props: {
  token: string
  page: Page
  /** How many versions the reviewer has had open; all of them when every one is on screen. */
  viewed: number
  /** How many versions the page shows: a phone merges identical ones into one. */
  total: number
  /** Opens the first version not yet looked at. */
  onReviewRemaining: () => void
}) => {
  /** The name is remembered per link, in this browser only. The key keeps just the start of the link's secret. */
  const nameKey = `j-post.review-name.${props.token.slice(0, 12)}`
  const [author, setAuthor] = createSignal(readStored(nameKey) ?? "")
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

  const total = () => props.total
  const unviewed = () => total() - props.viewed
  const [confirming, setConfirming] = createSignal(false)

  /** The count the decision covers, in the button that makes it. */
  const approveLabel = () => (total() > 1 ? `Approve all ${total()} versions` : "Approve post")

  /** Who one shared version goes to: "X, Bluesky and Instagram". Empty when versions differ or there are no accounts. */
  const scope = () => {
    if (total() > 1) return ""
    const names = [...new Set(props.page.targets.map((t) => NETWORK_LABELS[t.network]))]

    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "")
  }

  /** True with a name. Without one the form says why and focuses the field. */
  const named = () => {
    const missing = !author().trim()
    setUnnamed(missing)

    if (missing) setAsked(asked() + 1)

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
    }

    return ok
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

  const approveAll = async () => {
    if (body().trim() && !(await send())) return
    await decide("approved")
  }

  /** Approving with versions unopened asks once, so "approve all" is never a claim about text nobody read. */
  const approve = () => {
    if (!named()) return

    if (unviewed() > 0 && !confirming()) return setConfirming(true)
    void approveAll()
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

  return (
    <section class="space-y-3" aria-labelledby="decision" data-testid="decision-form">
      <h2 id="decision" class="t-head">Your decision</h2>
      <label class="block space-y-1">
        <span class="label">Your name, shown with your decision</span>
        <Input id="review-name" ref={(el) => (name = el)} class={FIELD} placeholder="Your name" autocomplete="name" maxlength={REVIEW.nameChars} aria-invalid={unnamed() ? "true" : undefined} value={author()} onInput={(e) => (setAuthor(e.currentTarget.value), writeStored(nameKey, e.currentTarget.value), setUnnamed(false))} />
        <Show when={unnamed()}><span class="t-meta block text-rust-ink" role="alert">Add your name first.</span></Show>
      </label>
      <div class="space-y-1">
        <label for="review-comment" class="label">Comment</label>
        <p id="comment-hint" class={`t-meta ${uncommented() ? "text-rust-ink" : "text-muted-foreground"}`} role={uncommented() ? "alert" : undefined}>
          {uncommented() ? "Say what to change, then request changes." : "Required to request changes"} · <span class="tabular-nums">{body().length}/{REVIEW.commentChars}</span>
        </p>
        <textarea
          id="review-comment"
          ref={(el) => (field = el)}
          class={[inputClass, "min-h-24 t-input!"]}
          maxlength={REVIEW.commentChars}
          aria-invalid={uncommented() ? "true" : undefined}
          aria-describedby="comment-hint"
          value={body()}
          onInput={(e) => { setBody(e.currentTarget.value); setCommentId(ulid()); setUncommented(false) }}
        />
      </div>
      <Show when={comment.error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
      <Show
        when={confirming() && unviewed() > 0}
        fallback={
          <div class="space-y-2">
            <Show when={scope()}>{(names) => <p class="t-meta text-muted-foreground">Applies to {names()}</p>}</Show>
            <div class="flex flex-wrap gap-2">
              <Button id="review-approve" type="button" size="lg" class="h-11 grow md:h-10" pending={decision.busy()} disabled={comment.busy()} onClick={approve}>{approveLabel()}</Button>
              <Button type="button" size="lg" variant="outline" class="h-11 grow border border-input! md:h-10" disabled={decision.busy() || comment.busy()} onClick={() => void requestChanges()}>Request changes</Button>
            </div>
          </div>
        }
      >
        <div class="space-y-2" role="group" aria-label="Versions not opened">
          <p class="t-meta font-medium">{unviewed()} {unviewed() === 1 ? "version has" : "versions have"} not been opened.</p>
          <div class="flex flex-col gap-2 md:flex-row">
            <Button type="button" size="lg" class="h-11 md:h-10" onClick={() => { setConfirming(false); props.onReviewRemaining() }}>Review remaining versions</Button>
            <Button type="button" size="lg" variant="outline" class="h-11 border border-input! md:h-10" disabled={decision.busy() || comment.busy()} onClick={() => void approveAll()}>Approve all anyway</Button>
          </div>
        </div>
      </Show>
      <Show when={sent()}>{(message) => <p class="t-meta text-moss-ink" role="status" data-testid="review-sent">{message()}</p>}</Show>
      <Show when={decision.error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
    </section>
  )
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

/** Sits inside the content's own column, so the logo shares its left edge. */
const Brand = () => (
  <header class="flex items-center gap-2">
    <FerryMark />
    <span class="t-head font-display">PostJr</span>
  </header>
)

const Content = (props: { token: string }) => {
  const page = createMemo(() => getPublicReview(props.token))
  const narrow = useNarrow()
  const draft = createMemo(() => draftOf(page()))
  /** On a phone the first version is open and a tap opens another in its place; the rest stay folded so the decision is not pages away. */
  const [openAt, setOpenAt] = createSignal(0)
  const [seen, setSeen] = createSignal<ReadonlySet<number>>(new Set([0]))

  /** Target indexes by version: accounts whose text is identical share the post's media, so they are one version with a switcher between their networks. */
  const versions = createMemo(() => {
    const list: number[][] = []

    page().targets.forEach((t, i) => {
      const same = list.find((v) => page().targets[v[0]!]!.text === t.text)

      if (same) same.push(i)
      else list.push([i])
    })

    return list
  })

  const total = () => versions().length

  /** Who a version goes to: the network, or the handle where two accounts share one. */
  const nameOf = (i: number) => {
    const t = page().targets[i]!

    return page().targets.filter((o) => o.network === t.network).length > 1 ? t.handle : NETWORK_LABELS[t.network]
  }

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

    if (next) setSeen(new Set(versions().keys()))
  }

  const reviewRemaining = () => {
    const next = versions().findIndex((_, i) => !seen().has(i))

    if (next < 0) return
    toggle(next)
    document.querySelector(`[data-testid="preview-target-${versions()[next]![0]}"]`)?.scrollIntoView({ block: "start" })
  }

  /** The bar takes the reviewer to the form and focuses what that decision needs next: the name, then the button or the comment. It decides nothing. */
  const toDecision = (intent: "approve" | "changes") => {
    const name = document.querySelector<HTMLInputElement>("#review-name")
    const next = !name?.value.trim() ? name : document.getElementById(intent === "approve" ? "review-approve" : "review-comment")

    document.getElementById("decision")?.scrollIntoView({ block: "start" })
    next?.focus({ preventScroll: true })
  }

  /** The bar hides while the real decision buttons are on screen. */
  const [formVisible, setFormVisible] = createSignal(false)

  const watchForm = (el: HTMLElement) => {
    const observer = new IntersectionObserver(([entry]) => setFormVisible(entry!.isIntersecting))

    observer.observe(el)
    onCleanup(() => observer.disconnect())
  }

  /** "Sent by Jordan Ellis · Requested for Thu Mar 13, 13:00 UTC": a time nobody has approved yet is not promised, and the badge already says it is pending. */
  const meta = () => {
    const planned = page().plannedAt
    const when = planned !== null ? `${formatWeekday(new Date(planned))} ${formatDayMonth(new Date(planned))}, ${formatTime(planned)} ${zoneName()}` : null

    return [
      page().sender ? `Sent by ${page().sender}` : null,
      when === null ? null : page().state === "waiting" ? `Requested for ${when}` : `Goes out ${when}`,
    ].filter((part) => part !== null)
  }

  return (
    <div class={`space-y-6 ${narrow() ? "pb-[calc(3.5rem+env(safe-area-inset-bottom))]" : ""} ${total() <= 1 ? "lg:mx-auto lg:max-w-[980px]" : ""}`}>
      <Brand />
      <div class="space-y-1.5" data-testid="review-page-state" data-state={page().state}>
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="title">Review this post</h1>
          <Badge variant={REVIEW_BADGES[page().state]} class="h-7 px-3">{REVIEW_LABELS[page().state] || REVIEW_LABELS.waiting}</Badge>
        </div>
        <Show when={meta().length > 0}>
          <p class="t-meta dot-list text-muted-foreground" data-testid="review-context">
            <For each={meta()}>{(part) => <span>{part}</span>}</For>
          </p>
        </Show>
      </div>
      <div class={`space-y-6 lg:grid lg:items-start lg:space-y-0 ${total() <= 1 ? "lg:grid-cols-[minmax(0,560px)_380px] lg:gap-10" : "lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-8"}`}>
      <div class={`min-w-0 space-y-6 ${total() <= 1 ? "max-w-[560px]" : ""}`}>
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
          <div class="space-y-1">
            <p class="t-meta font-medium text-foreground" data-testid="review-viewed">Versions · {viewed()} of {total()} viewed</p>
            <div class="flex flex-wrap gap-2" role="group" aria-label="Versions">
              <For each={versions()}>
                {(v, i) => (
                  <Button type="button" variant="outline" class="h-11 min-w-11 border border-input! aria-pressed:bg-sea-soft aria-pressed:text-primary" aria-pressed={isOpen(i()) && !all() ? "true" : "false"} onClick={() => select(i())}>
                    {v.map(nameOf).join(" + ")}
                  </Button>
                )}
              </For>
            </div>
            <button class="link t-meta inline-flex min-h-11 items-center" type="button" aria-pressed={all() ? "true" : "false"} onClick={toggleAll}>{all() ? "Show one at a time" : "Show all versions"}</button>
          </div>
        </Show>
        {/* One column per version up to three, so no card is wider than the others; a lone version stays a readable width. */}
        <div class={narrow() ? "space-y-2" : `grid items-stretch gap-4 ${COLUMNS[Math.min(total(), 3)]}`} data-testid="review-previews">
          <For each={versions()}>
            {(v, i) => {
              const [picked, setPicked] = createSignal(0)
              const at = () => v[Math.min(picked(), v.length - 1)]!

              return (
                <div class="flex flex-col [&>article]:flex-1">
                  <Show when={v.length > 1 && (!narrow() || isOpen(i()))}>
                    {/* One preview for the accounts that post the same words: the tabs sit on the card's top edge and show it as each network draws it. */}
                    <div role="group" aria-label="Preview appearance">
                      <p class="t-meta pb-1.5 text-muted-foreground">Preview on each network</p>
                      <div class="flex flex-wrap overflow-hidden rounded-t-card border border-b-0 border-border bg-muted">
                        <For each={v}>
                          {(t) => (
                            <button
                              type="button"
                              class="t-control inline-flex h-9 items-center justify-center gap-1.5 px-3 hover:bg-accent aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-primary aria-pressed:shadow-[inset_0_-2px_0_var(--color-primary)] [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11"
                              aria-pressed={t === at() ? "true" : "false"}
                              onClick={() => { setPicked(v.indexOf(t)); select(i()) }}
                            >
                              <span aria-hidden="true"><AccountMark network={page().targets[t]!.network} /></span>
                              <span>{nameOf(t)}</span>
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>
                  <Preview channel={channelOf(page().targets[at()]!, at())} draft={draft()} custom={page().targets[at()]!.custom} collapsible={narrow()} inspect attached={v.length > 1 && (!narrow() || isOpen(i()))} open={isOpen(i())} onToggle={() => toggle(i())} />
                </div>
              )
            }}
          </For>
        </div>
      </Show>
      </div>
      {/* Comments, then the decision, in one panel that stays in view beside the post. */}
      <aside class="space-y-6 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto lg:p-1" aria-label="Comments and decision">
        <Conversation page={page()} />
        <div ref={watchForm}>
          <Decision token={props.token} page={page()} viewed={viewed()} total={total()} onReviewRemaining={reviewRemaining} />
        </div>
      </aside>
      </div>
      <Show when={narrow() && !formVisible()}>
        {/* The decision is below the post and its thread; each button takes the reviewer there with its own next step focused, and decides nothing itself. */}
        <div class="fixed inset-x-0 bottom-0 z-30 flex h-14 items-center gap-2 border-t border-border bg-card px-4 pb-[env(safe-area-inset-bottom)] box-content" data-testid="review-bar">
          <Button type="button" size="lg" class="h-11 grow" onClick={() => toDecision("approve")}>Approve…</Button>
          <Button type="button" size="lg" variant="outline" class="h-11 grow border border-input!" onClick={() => toDecision("changes")}>Request changes…</Button>
        </div>
      </Show>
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
    <main class="mx-auto max-w-6xl space-y-6 px-4 py-6 md:py-10">
      <Errored fallback={(error) => <><Brand /><Unavailable error={error()} /></>}>
        <Loading fallback={<><Brand /><Skeleton class="h-96 w-full" /></>}><Content token={props.token} /></Loading>
      </Errored>
      {/* Every review page credits PostJr, as other schedulers' share pages do; the no-referrer meta keeps the link's secret out of the visit. */}
      <footer class="t-meta pt-4 text-center text-muted-foreground" data-testid="review-credit">
        <a class="link" href="https://postjr.com/" target="_blank" rel="noopener">Scheduled with PostJr</a>
      </footer>
    </main>
  )
}
