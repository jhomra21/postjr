import { type Channel, type PublicReview, REVIEW } from "@j-post/domain/api"
import { createMemo, createSignal, Errored, For, Loading, onCleanup, Show } from "solid-js"
import { ulid } from "ulid"
import { ApiError, api, getPublicReview } from "../api.ts"
import { Icon } from "../components/Icons.tsx"
import { FerryMark } from "../components/Marks.tsx"
import { Preview } from "../components/previews/Preview.tsx"
import type { Draft } from "../compose/draft.ts"
import { noRepeat } from "../compose/repeat.ts"
import { formatDateTime, REVIEW_BADGES, REVIEW_LABELS, zoneLabel } from "../format.ts"
import { friendlyError, useAction } from "../form.ts"
import { Badge } from "../ui/badge.tsx"
import { Button } from "../ui/button.tsx"
import { inputClass, Input } from "../ui/input.tsx"
import { Skeleton } from "../ui/skeleton.tsx"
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

/** A phone keeps a text field at 16px so the browser does not zoom into it. */
const FIELD = "[@media(hover:none)]:h-11 [@media(hover:none)]:text-base!"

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
      <p class="text-sm text-muted-foreground">{refusal().hint}</p>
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
  const [author, setAuthor] = createSignal("")
  const [body, setBody] = createSignal("")
  // A resend of the same comment carries the same id, so a lost answer cannot post it twice; a changed text is a new comment.
  const [commentId, setCommentId] = createSignal(ulid())
  const comment = useAction()
  const decision = useAction()
  const [sent, setSent] = createSignal<string | null>(null)
  let name: HTMLInputElement | undefined

  const [unnamed, setUnnamed] = createSignal(false)

  /** A phone mounts the field only once a name is asked for, after named() has looked for it. */
  const focusName = (el: HTMLInputElement) => {
    name = el

    if (unnamed()) el.focus()
  }

  const total = () => props.page.targets.length
  const unviewed = () => total() - props.viewed
  const [confirming, setConfirming] = createSignal(false)

  /** Approving with versions unopened asks once, so "approve all" is never a claim about text nobody read. */
  const approve = () => {
    if (!named()) return

    if (unviewed() > 0 && !confirming()) return setConfirming(true)
    void decide("approved")
  }

  /** The count the decision covers, in the button that makes it. */
  const approveLabel = () => {
    const versions = props.page.targets.length

    return versions > 1 ? `Approve all ${versions} versions` : versions === 1 ? "Approve this version" : "Approve"
  }

  // The fixed bar's height, read when it is laid out and when it changes (the name field joins it), never on a timer.
  const [barHeight, setBarHeight] = createSignal(0)

  const watchBar = (bar: HTMLElement) => {
    const observer = new ResizeObserver(() => setBarHeight(bar.offsetHeight))
    observer.observe(bar)
    onCleanup(() => observer.disconnect())
  }

  const named = () => {
    setUnnamed(!author().trim())

    if (unnamed()) name?.focus()

    return !unnamed()
  }

  const send = async () => {
    if (!named() || !body().trim()) return
    const ok = await comment.run(() => api.comment(props.token, { id: commentId(), author: author().trim(), body: body().trim() }))

    if (ok) {
      setBody("")
      setCommentId(ulid())
      setSent("Comment sent.")
    }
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

  /** One name for the comment and the decision, asked on the decision bar: always in a window, once it is wanted on a phone. */
  const nameField = () => (
    <>
      <label class="block md:w-36">
        <span class="label md:sr-only">Your name</span>
        <Input ref={focusName} class={[FIELD, "md:h-9"]} autocomplete="name" placeholder={narrow() ? undefined : "Your name"} maxlength={REVIEW.nameChars} aria-invalid={unnamed() ? "true" : undefined} value={author()} onInput={(e) => (setAuthor(e.currentTarget.value), setUnnamed(false))} />
      </label>
      <Show when={unnamed()}><p class="text-sm text-rust-ink md:basis-full" role="alert">Add your name first.</p></Show>
    </>
  )

  const bar = () => (
    <>
      {/* A phone's bar is fixed to the screen, its spacer as tall as it, so the form is never covered. A window's sticks under the top edge, above the previews it decides on. */}
      <Show when={narrow()}><div style={{ height: `${barHeight()}px` }} aria-hidden="true" /></Show>
      <div
        ref={watchBar}
        class={narrow()
          ? "fixed inset-x-0 bottom-0 z-10 space-y-2 border-t border-border bg-card/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur"
          : "sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-border bg-background/95 py-2.5 backdrop-blur"}
        data-testid="decision-bar"
      >
        <Show when={!narrow() || unnamed() || author() !== ""}>{nameField()}</Show>
        <p class="min-w-0 text-[13px] text-muted-foreground md:flex-1 md:whitespace-nowrap">
          <Show when={total() > 1}><span class="block text-sm font-medium text-foreground" data-testid="review-viewed">Viewed {props.viewed} of {total()} versions</span></Show>
          Applies to every version
        </p>
        <Show
          when={confirming() && unviewed() > 0}
          fallback={
            <div class="flex gap-2">
              <Button type="button" size="lg" class="h-11 min-w-0 flex-1 md:h-10" disabled={decision.busy()} onClick={approve}><Show when={!narrow()}><Icon name="check" /></Show>{approveLabel()}</Button>
              <Button type="button" size="lg" variant="outline" class="h-11 border border-input! md:h-10" disabled={decision.busy()} onClick={() => void decide("changes_requested")}><Icon name="compose" />Request changes</Button>
            </div>
          }
        >
          <div class="space-y-2 md:flex md:flex-wrap md:items-center md:gap-3 md:space-y-0" role="group" aria-label="Versions not opened">
            <p class="text-sm font-medium">{unviewed()} {unviewed() === 1 ? "version has" : "versions have"} not been opened.</p>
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
      <h2 id="feedback" class="text-base font-semibold">Your feedback</h2>
      <form class="space-y-2" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <label class="block">
          <span class="label">Comment</span>
          <textarea
            class={[inputClass, "min-h-24 [@media(hover:none)]:text-base!"]}
            maxlength={REVIEW.commentChars}
            value={body()}
            onInput={(e) => { setBody(e.currentTarget.value); setCommentId(ulid()) }}
          />
        </label>
        <div class="flex items-center justify-between gap-2">
          <span class="text-[13px] text-muted-foreground tabular-nums">{body().length}/{REVIEW.commentChars}</span>
          <Button type="submit" variant="secondary" class="[@media(hover:none)]:h-11" disabled={comment.busy() || !body().trim()}>Send comment</Button>
        </div>
        <Show when={comment.error()}>{(message) => <p class="text-sm text-rust-ink" role="alert">{message()}</p>}</Show>
      </form>
      <Show when={sent()}>{(message) => <p class="text-sm text-moss-ink" role="status" data-testid="review-sent">{message()}</p>}</Show>
      <Show when={decision.error()}>{(message) => <p class="text-sm text-rust-ink" role="alert">{message()}</p>}</Show>
    </section>
  )

  return { bar, form }
}

const Conversation = (props: { page: Page }) => (
  <section class="space-y-2" aria-labelledby="conversation">
    <h2 id="conversation" class="text-base font-semibold">Comments</h2>
    <ul class="space-y-2 text-[15px]" data-testid="review-thread">
      <For each={props.page.comments} fallback={<li class="text-muted-foreground">No comments yet.</li>}>
        {(c) => (
          <li class="rounded-field border border-rule bg-card p-2.5 transition-opacity duration-150 ease-(--ease-out) starting:opacity-0 motion-reduce:transition-none" data-testid="review-thread-comment">
            <div class="flex items-baseline justify-between gap-2 text-[13px] text-muted-foreground">
              <span class="min-w-0 truncate font-medium text-foreground">{c.author}</span>
              <span class="shrink-0">{formatDateTime(c.createdAt)}</span>
            </div>
            <p class="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{c.body}</p>
            <Show when={c.resolved}><span class="mt-1 block text-[13px] text-moss-ink">Resolved</span></Show>
          </li>
        )}
      </For>
    </ul>
    <For each={props.page.decisions}>
      {(d) => <p class="text-sm"><span class="font-medium">{d.author}</span> {d.decision === "approved" ? "approved this" : "asked for changes"} <span class="text-[13px] text-muted-foreground">· {formatDateTime(d.createdAt)}</span></p>}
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

  const toggle = (i: number) => {
    setOpenAt(openAt() === i ? -1 : i)
    setSeen((s) => new Set(s).add(i))
  }

  const reviewRemaining = () => {
    const next = page().targets.findIndex((_, i) => !seen().has(i))

    if (next < 0) return
    toggle(next)
    document.querySelector(`[data-testid="preview-target-${next}"]`)?.scrollIntoView({ block: "start" })
  }

  const context = () => {
    const versions = page().targets.length

    return [
      versions > 0 ? `Reviewing ${versions} network ${versions === 1 ? "version" : "versions"}` : null,
      page().sender ? `Sent by ${page().sender}` : null,
      page().plannedAt !== null ? `Planned for ${formatDateTime(page().plannedAt!)} (${zoneLabel(new Date(page().plannedAt!))})` : null,
    ].filter((part) => part !== null)
  }

  const feedback = createFeedback({
    token: props.token,
    get page() { return page() },
    get viewed() { return viewed() },
    onReviewRemaining: reviewRemaining,
  })

  return (
    <div class="space-y-6">
      <div class="space-y-1.5" data-testid="review-page-state" data-state={page().state}>
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="title">Review this post</h1>
          <Badge variant={REVIEW_BADGES[page().state]}>{REVIEW_LABELS[page().state] || "Waiting for review"}</Badge>
        </div>
        <p class="text-sm text-muted-foreground" data-testid="review-context">{context().join(" · ")}</p>
      </div>
      {/* A window decides from the top, a phone from the bottom edge. */}
      <Show when={!narrow()}>{feedback.bar()}</Show>
      <Show
        when={page().targets.length > 0}
        fallback={
          <article class="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="review-plain">
            <p class="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{page().body}</p>
            <For each={page().media}>{(m) => <Show when={m.kind === "image"} fallback={<video src={m.url} controls muted class="w-full rounded-lg bg-black" />}><img src={m.url} alt={m.alt} class="w-full rounded-lg" /></Show>}</For>
          </article>
        }
      >
        {/* Two columns from md up for every card, so none is wider than the others. */}
        <div class={narrow() ? "space-y-2" : "grid grid-cols-2 items-start gap-4"} data-testid="review-previews">
          <For each={page().targets}>
            {(t, i) => <Preview channel={channelOf(t, i())} draft={draft()} custom={t.custom} collapsible={narrow()} open={openAt() === i()} onToggle={() => toggle(i())} />}
          </For>
        </div>
      </Show>
      <Conversation page={page()} />
      {feedback.form()}
      <Show when={narrow()}>{feedback.bar()}</Show>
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
    <main class="mx-auto max-w-3xl space-y-6 px-4 py-6 md:py-10">
      <header class="flex items-center gap-2">
        <FerryMark />
        <span class="font-display text-[17px] font-semibold">J-Post</span>
      </header>
      <Errored fallback={(error) => <Unavailable error={error()} />}>
        <Loading fallback={<Skeleton class="h-96 w-full" />}><Content token={props.token} /></Loading>
      </Errored>
    </main>
  )
}
