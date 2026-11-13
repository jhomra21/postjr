import { REVIEW } from "@j-post/domain/api"
import { createMemo, createSignal, For, Loading, Show } from "solid-js"
import { api, getReview } from "../api.ts"
import { formatDateTime, HELD_LABEL, REVIEW_BADGES, REVIEW_LABELS } from "../format.ts"
import { useAction } from "../form.ts"
import { Badge } from "../ui/badge.tsx"
import { Button } from "../ui/button.tsx"
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"
import { Skeleton } from "../ui/skeleton.tsx"
import { Switch } from "../ui/switch.tsx"
import { LoadFailed } from "./LoadFailed.tsx"

/** The address of a link made just now: the server shows its secret only in that answer, so it lives here until the panel closes. */
type Created = { readonly id: string; readonly url: string }

const Links = (props: { postId: string }) => {
  const review = createMemo(() => getReview(props.postId))
  const [created, setCreated] = createSignal<Created | null>(null)
  const [copied, setCopied] = createSignal(false)
  const [days, setDays] = createSignal(String(REVIEW.defaultDays))
  const make = useAction()
  const revoke = useAction()
  const now = () => Date.now()

  const create = () => make.run(async () => {
    const link = await api.createReviewLink(props.postId, { expiresInDays: Number(days()) })
    setCopied(false)
    setCreated({ id: link.id, url: link.url })
  })

  const copy = async () => {
    const link = created()

    if (!link) return
    await navigator.clipboard.writeText(link.url)
    setCopied(true)
  }

  return (
    <section class="space-y-2" aria-labelledby="review-links">
      <h3 id="review-links" class="t-meta font-medium">Links</h3>
      <form class="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void create() }}>
        <label class="block">
          <span class="label">Expires in (days)</span>
          <Input class="w-24 [@media(hover:none)]:h-11 [@media(hover:none)]:t-field!" type="number" inputmode="numeric" min="1" max={REVIEW.maxDays} value={days()} onInput={(e) => setDays(e.currentTarget.value)} />
        </label>
        <Button type="submit" variant="secondary" class="[@media(hover:none)]:h-11" disabled={make.busy() || !(Number(days()) >= 1)}>Create link</Button>
      </form>
      <Show when={make.error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
      <Show when={created()}>
        {(link) => (
          <div class="space-y-1 rounded-field bg-sea-soft p-2.5 t-meta" data-testid="review-link-created">
            <p class="text-muted-foreground">Anyone with this link can read and comment. It is shown only now.</p>
            <div class="flex items-center gap-2">
              <Input class="[@media(hover:none)]:h-11 [@media(hover:none)]:t-field!" readonly aria-label="Review link" value={link().url} onFocus={(e) => e.currentTarget.select()} />
              <Button type="button" variant="secondary" class="[@media(hover:none)]:h-11" onClick={() => void copy()}>{copied() ? "Copied" : "Copy"}</Button>
            </div>
          </div>
        )}
      </Show>
      <ul class="divide-y divide-rule t-meta" data-testid="review-links">
        <For each={review().links} fallback={<li class="py-2 text-muted-foreground">No links yet.</li>}>
          {(link) => {
            const status = () => (link.revokedAt !== null ? "Revoked" : link.expiresAt <= now() ? "Expired" : "Active")

            return (
              <li class="flex items-center justify-between gap-2 py-2" data-testid="review-link" data-status={status()}>
                <span class="min-w-0">
                  <span class="font-medium">{status()}</span>
                  <span class="block t-meta text-muted-foreground">Made {formatDateTime(link.createdAt)} · expires {formatDateTime(link.expiresAt)}</span>
                </span>
                <Show when={status() === "Active"}>
                  <Button type="button" variant="destructive" size="sm" class="[@media(hover:none)]:h-11" disabled={revoke.busy()} onClick={() => void revoke.run(() => api.revokeReviewLink(link.id))}>Revoke</Button>
                </Show>
              </li>
            )
          }}
        </For>
      </ul>
      <Show when={revoke.error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
    </section>
  )
}

const Comments = (props: { postId: string }) => {
  const review = createMemo(() => getReview(props.postId))
  const resolve = useAction()

  return (
    <section class="space-y-2" aria-labelledby="review-comments">
      <h3 id="review-comments" class="t-meta font-medium">Comments</h3>
      <ul class="space-y-2 t-meta" data-testid="review-comments">
        <For each={review().comments} fallback={<li class="text-muted-foreground">No comments yet.</li>}>
          {(comment) => (
            <li class="rounded-field border border-rule p-2.5" data-testid="review-comment" data-resolved={comment.resolvedAt !== null ? "true" : "false"}>
              <div class="flex items-baseline justify-between gap-2 t-meta text-muted-foreground">
                <span class="min-w-0 truncate font-medium text-foreground">{comment.author}</span>
                <span class="shrink-0">{formatDateTime(comment.createdAt)}</span>
              </div>
              <p class={["mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]", { "text-muted-foreground line-through": comment.resolvedAt !== null }]}>{comment.body}</p>
              <div class="mt-1.5 flex items-center justify-between gap-2">
                <span class="t-meta text-muted-foreground">{comment.revision < review().revision ? "On an earlier version" : ""}</span>
                <Button type="button" variant="ghost" size="sm" class="[@media(hover:none)]:h-11" disabled={resolve.busy()} onClick={() => void resolve.run(() => api.resolveComment(comment.id, comment.resolvedAt === null))}>
                  {comment.resolvedAt === null ? "Resolve" : "Reopen"}
                </Button>
              </div>
            </li>
          )}
        </For>
      </ul>
      <Show when={resolve.error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
      <Show when={review().decisions.length > 0}>
        <h3 class="pt-1 t-meta font-medium">Decisions</h3>
        <ul class="space-y-1 t-meta" data-testid="review-decisions">
          <For each={review().decisions}>
            {(d) => <li><span class="font-medium">{d.author}</span> {d.decision === "approved" ? "approved" : "asked for changes"} <span class="t-meta text-muted-foreground">· {formatDateTime(d.createdAt)}</span></li>}
          </For>
        </ul>
      </Show>
    </section>
  )
}

const Body = (props: { postId: string }) => {
  const review = createMemo(() => getReview(props.postId))
  const gate = useAction()
  const held = () => review().needsApproval && review().state !== "approved"

  return (
    <div class="space-y-4">
      <div class="flex flex-wrap items-center gap-2" data-testid="review-state" data-state={review().state}>
        <Badge variant={REVIEW_BADGES[review().state]}>{review().state === "none" ? "Not shared" : REVIEW_LABELS[review().state]}</Badge>
        {/* Waiting and held share one name, so the second badge would only repeat the first. */}
        <Show when={held() && review().state !== "waiting"}><Badge variant="ochre">{HELD_LABEL}</Badge></Show>
        <span class="t-meta text-muted-foreground">Version {review().revision}</span>
      </div>
      <label class="flex items-start gap-3 t-meta">
        <Switch class="mt-0.5 [@media(hover:none)]:mt-0" aria-label="Needs approval before publishing" checked={review().needsApproval} disabled={gate.busy()} onChange={(e) => void gate.run(() => api.setNeedsApproval(props.postId, e.currentTarget.checked))} />
        <span>
          <span class="font-medium">Needs approval before publishing</span>
          <span class="block text-muted-foreground">Scheduled copies wait until a reviewer approves. An edit after approval asks again.</span>
        </span>
      </label>
      <Show when={gate.error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
      <Links postId={props.postId} />
      <Comments postId={props.postId} />
    </div>
  )
}

/**
 * The composer's review panel for a saved post: whether a reviewer must
 * approve it first, the links that were shared, and the comments and
 * decisions that came back. Lazy: nothing is read until it opens.
 */
export const ReviewPanel = (props: {
  postId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Draws the "Ask a client to approve…" link; without it the caller opens the panel from its own menu. */
  trigger?: boolean
}) => {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <Show when={props.trigger}>
        <DialogTrigger class="link t-meta inline-flex h-7 items-center whitespace-nowrap [@media(hover:none)]:h-11" data-testid="review-open">Ask a client to approve…</DialogTrigger>
      </Show>
      <DialogContent class="w-[min(520px,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>Client review</DialogTitle>
          <DialogDescription>Share a link so a client can read this post, comment and approve it. No account needed.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <LoadFailed>
            <Loading fallback={<Skeleton class="h-48 w-full" />}><Body postId={props.postId} /></Loading>
          </LoadFailed>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
