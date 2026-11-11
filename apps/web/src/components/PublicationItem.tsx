import type { Publication } from "@j-post/domain/api"
import { CANNOT_DELETE, cannotDeleteMessage } from "@j-post/domain/networks"
import { createSignal, Show } from "solid-js"
import { api, messageOf } from "../api.ts"
import { channelName, excerpt, formatDateTime, NETWORK_LABELS, STATE_BADGES, STATE_LABELS } from "../format.ts"
import { AccountMark } from "./Marks.tsx"
import { Badge } from "../ui/badge.tsx"
import { Button } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import type { MenuAction } from "./ActionMenu.tsx"
import { PostActions } from "./PostActions.tsx"
import { RepeatMark } from "./RepeatMark.tsx"

/**
 * List key for publications. Refetches return new objects, and keying on them
 * would remount every item on each live update, dropping a half-typed URL or
 * an open confirmation.
 */
export const byId = (p: Publication) => p.id

/** Live on a network whose API can delete it. */
export const isLive = (p: Publication) =>
  p.state === "published" && p.externalId !== null && (p.deletion === null || p.deletion === "failed") && !CANNOT_DELETE.has(p.network)

/** Published on a network whose API cannot delete posts, and not marked deleted yet: the owner deletes it there and marks it here. */
export const isMarkable = (p: Publication) => p.state === "published" && CANNOT_DELETE.has(p.network) && p.deletion !== "deleted"

/** The note and the action for a copy J-Post cannot delete itself. */
export const MarkDeleted = (props: { publication: Publication }) => {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const mark = () => {
    setBusy(true)
    setError(null)
    api.markDeleted(props.publication.id)
      .catch((cause: unknown) => setError(messageOf(cause)))
      .finally(() => setBusy(false))
  }

  return (
    <div class="mt-2 flex flex-wrap items-center gap-3 text-sm">
      <span class="text-muted-foreground">{channelName(props.publication)}: {cannotDeleteMessage(props.publication.network)}</span>
      <button class="text-rust-ink underline" type="button" disabled={busy()} onClick={mark}>Mark as deleted</button>
      <Show when={error()}>{(message) => <span class="text-rust-ink" role="alert">{message()}</span>}</Show>
    </div>
  )
}

/** The choices for a copy J-Post could not confirm: its live link, publish again, or cancel. */
export const ResolveUnconfirmed = (props: { publication: Publication }) => {
  const p = () => props.publication
  const [url, setUrl] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const run = (resolution: { url: string } | { retry: true } | { cancel: true }) => {
    if (busy()) return
    setBusy(true)
    setError(null)
    api.resolve(p().id, resolution)
      .catch((cause: unknown) => setError(messageOf(cause)))
      .finally(() => setBusy(false))
  }

  return (
    <div class="mt-3 space-y-2 rounded-field bg-notice p-3 text-sm text-notice-ink [overflow-wrap:anywhere]">
      <p>J-Post could not confirm whether this was published. Check {channelName(p())}, then choose:</p>
      <form
        class="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          run({ url: url() })
        }}
      >
        <Input class="min-w-48 flex-1" type="url" placeholder="Paste the live post URL" value={url()} onInput={(e) => setUrl(e.currentTarget.value)} required />
        <Button variant="secondary" class="shrink-0" type="submit" disabled={busy()}>It was published</Button>
      </form>
      <div class="flex flex-wrap gap-2">
        <Button variant="secondary" type="button" disabled={busy()} onClick={() => run({ retry: true })}>Publish again</Button>
        <Button variant="destructive" type="button" disabled={busy()} onClick={() => run({ cancel: true })}>Cancel</Button>
      </div>
      <Show when={error()}>{(message) => <p class="text-rust-ink" role="alert">{message()}</p>}</Show>
    </div>
  )
}

export const PublicationItem = (props: { publication: Publication; superseded: (copy: Publication) => boolean; selection?: { readonly selected: boolean; readonly toggle: () => void } }) => {
  const p = () => props.publication
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [confirming, setConfirming] = createSignal(false)
  const network = () => NETWORK_LABELS[p().network]
  const deletable = () => !busy() && isLive(p())
  const deleteAction = (): ReadonlyArray<MenuAction> => (deletable() && !confirming() ? [{ label: `Delete from ${network()}`, destructive: true, onSelect: () => setConfirming(true) }] : [])

  const run = <A,>(action: () => Promise<A>) => {
    if (busy()) return
    setBusy(true)
    setError(null)
    action()
      .catch((cause: unknown) => setError(messageOf(cause)))
      .finally(() => setBusy(false))
  }

  return (
    <li class="border-t border-rule py-3 first:border-t-0" data-row tabindex="-1" data-testid="publication" data-state={p().state} data-handle={p().handle}>
      {/* The actions keep the last column, so a long handle shortens beside them instead of pushing them onto a line of their own. */}
      <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-sm">
        <div class="flex min-w-0 items-center gap-2">
          <Show when={props.selection && isLive(p())}>
            {/* The label is the touch target; the box keeps its size. */}
            <label class="flex size-5 shrink-0 items-center justify-center [@media(pointer:coarse)]:size-11">
              <input type="checkbox" aria-label={`Select publication: ${excerpt(p().text)} (${channelName(p())})`}
                checked={props.selection!.selected} onChange={() => props.selection!.toggle()} />
            </label>
          </Show>
          <AccountMark network={p().network} size={20} />
          <span class="min-w-0 truncate font-medium" title={p().handle}>{p().handle}</span>
        </div>
        <PostActions copies={[p()]} dueAt={p().dueAt} inline extra={deleteAction()} superseded={props.superseded} class="justify-end" />
      </div>
      <p class="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">
        <Badge variant={STATE_BADGES[p().state]}>{STATE_LABELS[p().state]}</Badge>
        <span aria-hidden="true">·</span>
        <span>{formatDateTime(p().dueAt)}</span>
      </p>
      <p class="mt-2 line-clamp-3 whitespace-pre-wrap text-sm">{p().text}</p>
      <RepeatMark series={p().series} words class="mt-1 flex" />
      <Show when={p().deletion === "pending"}><p class="mt-2 text-sm text-muted-foreground">Deleting from {network()}…</p></Show>
      <Show when={p().deletion === "deleted"}>
        <p class="mt-2 text-sm text-muted-foreground">{CANNOT_DELETE.has(p().network) ? "Marked deleted" : `Deleted from ${network()}`}</p>
      </Show>
      <Show when={isMarkable(p())}><MarkDeleted publication={p()} /></Show>
      <Show when={deletable() && confirming()}>
        <div class="mt-3 flex flex-wrap items-center gap-2 rounded-field bg-rust-soft p-3 text-sm text-rust-ink">
          <span>Delete this post from {channelName(p())}? This cannot be undone.</span>
          <Button variant="destructive" type="button" onClick={() => (setConfirming(false), run(() => api.deletePublication(p().id)))}>Delete</Button>
          <Button variant="secondary" type="button" onClick={() => setConfirming(false)}>Keep</Button>
        </div>
      </Show>
      <Show when={p().errorMessage}>{(message) => <p class="mt-2 text-sm text-rust-ink">{message()}</p>}</Show>
      <Show when={p().state === "unconfirmed"}><ResolveUnconfirmed publication={p()} /></Show>
      <Show when={error()}>{(message) => <p class="mt-2 text-sm text-rust-ink" role="alert">{message()}</p>}</Show>
    </li>
  )
}
