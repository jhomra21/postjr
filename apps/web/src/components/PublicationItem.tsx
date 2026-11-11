import type { Publication } from "@j-post/domain/api"
import { CANNOT_DELETE, cannotDeleteMessage } from "@j-post/domain/networks"
import { createSignal, For, Show } from "solid-js"
import { api, messageOf } from "../api.ts"
import type { CopyGroup } from "../copies.ts"
import { channelName, excerpt, formatDateTime, NETWORK_LABELS, STATE_BADGES, STATE_LABELS } from "../format.ts"
import { Icon } from "./Icons.tsx"
import { AccountMark } from "./Marks.tsx"
import { Badge } from "../ui/badge.tsx"
import { Button } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import type { MenuAction } from "./ActionMenu.tsx"
import { PostActions } from "./PostActions.tsx"
import { PostThumb } from "./PostThumb.tsx"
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

/**
 * One copy of a post, as a compact line under the post's block: the account, its state and the row's actions. The whole line opens the post
 * (the link's ::after covers it); the checkbox and the actions sit above that cover. A published copy shows a small check instead of a badge,
 * since the block's summary already says how many went out.
 */
const CopyLine = (props: { publication: Publication; superseded: (copy: Publication) => boolean; selection?: { readonly selected: boolean; readonly toggle: () => void } }) => {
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
    <li class="border-t border-rule px-1.5 py-1.5 first:border-t-0" data-row tabindex="-1" data-testid="publication" data-state={p().state} data-handle={p().handle}>
      <div class="t-task relative -mx-1.5 grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center rounded-lg px-1.5 hover:bg-accent/50">
        <Show when={props.selection && isLive(p())}>
          {/* The label is the touch target; the box keeps its size. */}
          <label class="relative z-10 col-start-1 row-start-1 mr-2 flex size-5 shrink-0 items-center justify-center [@media(pointer:coarse)]:size-11">
            <input type="checkbox" aria-label={`Select publication: ${excerpt(p().text)} (${channelName(p())})`}
              checked={props.selection!.selected} onChange={() => props.selection!.toggle()} />
          </label>
        </Show>
        <a
          class="col-start-2 row-start-1 flex min-h-8 min-w-0 items-center gap-2 py-1 after:absolute after:inset-0 after:rounded-lg [@media(pointer:coarse)]:min-h-11"
          href={`/posts/${p().postId}`}
        >
          <span class="shrink-0"><AccountMark network={p().network} size={20} /></span>
          <span class={["min-w-0 truncate", p().state === "published" ? "text-muted-foreground" : "font-medium"]} title={p().handle}>{p().handle}</span>
        </a>
        {/* A copy that went out is the expected result, so it gets a small check; only the other states earn a badge. */}
        <Show
          when={p().state === "published"}
          fallback={<Badge class="col-start-3 row-start-1 mx-2 shrink-0" variant={STATE_BADGES[p().state]}>{STATE_LABELS[p().state]}</Badge>}
        >
          <span class="col-start-3 row-start-1 mx-2 inline-flex shrink-0 text-moss" title={STATE_LABELS.published}>
            <Icon name="check" class="size-4" />
            <span class="sr-only">{STATE_LABELS.published}</span>
          </span>
        </Show>
        <PostActions
          copies={[p()]}
          dueAt={p().dueAt}
          inline
          persist={p().state === "failed"}
          extra={deleteAction()}
          superseded={props.superseded}
          class="relative z-10 col-start-4 row-start-1 justify-end"
        />
      </div>
      <Show when={p().deletion === "pending"}><p class="t-meta mt-1 text-muted-foreground">Deleting from {network()}…</p></Show>
      <Show when={p().deletion === "deleted"}>
        <p class="t-meta mt-1 text-muted-foreground">{CANNOT_DELETE.has(p().network) ? "Marked deleted" : `Deleted from ${network()}`}</p>
      </Show>
      <Show when={isMarkable(p())}><MarkDeleted publication={p()} /></Show>
      <Show when={deletable() && confirming()}>
        <div class="mt-2 flex flex-wrap items-center gap-2 rounded-field bg-rust-soft p-3 text-sm text-rust-ink">
          <span>Delete this post from {channelName(p())}? This cannot be undone.</span>
          <Button variant="destructive" type="button" onClick={() => (setConfirming(false), run(() => api.deletePublication(p().id)))}>Delete</Button>
          <Button variant="secondary" type="button" onClick={() => setConfirming(false)}>Keep</Button>
        </div>
      </Show>
      <Show when={p().errorMessage}>{(message) => <p class="mt-1 text-[13px] leading-[18px] text-rust-ink max-md:text-sm" data-essential>{message()}</p>}</Show>
      <Show when={p().state === "unconfirmed"}><ResolveUnconfirmed publication={p()} /></Show>
      <Show when={error()}>{(message) => <p class="mt-1 text-sm text-rust-ink" role="alert">{message()}</p>}</Show>
    </li>
  )
}

/** What a block's copies came to, in words: "Published to 2 of 3 accounts", "1 failed". `bad` marks the part that needs a look. */
const outcome = (copies: ReadonlyArray<Publication>) => {
  const n = copies.length
  const count = (state: Publication["state"]) => copies.filter((c) => c.state === state).length
  const [published, failed, cancelled] = [count("published"), count("failed"), count("cancelled")]
  const rest = published > 0

  return [
    published > 0 && { text: n === 1 ? "Published" : `Published ${published}/${n}`, bad: false, done: true },
    failed > 0 && { text: rest ? `${failed} failed` : failed === n ? (n === 1 ? "Failed" : `Failed on all ${n} accounts`) : `${failed} of ${n} failed`, bad: true, done: false },
    cancelled > 0 && { text: published + failed > 0 ? `${cancelled} cancelled` : cancelled === n ? (n === 1 ? "Cancelled" : `All ${n} cancelled`) : `${cancelled} of ${n} cancelled`, bad: false, done: false },
  ].filter((part) => part !== false)
}

/**
 * A post whose every copy went out and left nothing to do: two or more copies, all published, none deleted or awaiting a manual delete.
 * Its account lines fold into the summary. Anything else (a failure, a copy still to resolve) stays expanded.
 */
const isSettled = (copies: ReadonlyArray<Publication>) => copies.length > 1 && copies.every((c) => c.state === "published" && c.deletion === null && !isMarkable(c))

/** A post's copies that went out together: its text and time once, a summary, then one line per account (folded away when all of them succeeded). */
export const PostBlock = (props: { group: CopyGroup; superseded: (copy: Publication) => boolean; selection?: { readonly has: (id: string) => boolean; readonly toggle: (id: string) => void } }) => {
  const [open, setOpen] = createSignal(false)
  const settled = () => isSettled(props.group.copies)
  // Ticking copies needs their lines, so selecting opens every block.
  const expanded = () => !settled() || open() || props.selection !== undefined

  return (
    <li class="border-t border-rule px-1.5 py-3 first:border-t-0" data-testid="post-block" data-post={props.group.postId}>
      <div class="flex items-start gap-3">
        <div class="min-w-0 flex-1">
          <a class="t-task line-clamp-3 font-medium whitespace-pre-wrap [@media(pointer:coarse)]:min-h-11" href={`/posts/${props.group.postId}`}>{props.group.text}</a>
          <div class="mt-0.5 flex items-center gap-2">
            <p class="t-meta min-w-0 flex-1 text-muted-foreground" data-testid="post-summary">
              <Show when={settled() && !expanded()}>
                <span class="mr-1.5 inline-flex gap-1 align-middle">
                  <For each={props.group.copies.slice(0, 5)} keyed={byId}>{(p) => <AccountMark network={p().network} size={16} />}</For>
                </span>
              </Show>
              <For each={outcome(props.group.copies)}>
                {(part, i) => (
                  <>
                    {i() > 0 && " · "}
                    <span class={["inline-flex items-center gap-1 whitespace-nowrap", part.bad ? "font-medium text-rust-ink" : part.done && "font-medium text-moss-ink"]}>
                      {part.done && <Icon name="check" class="size-3.5" />}
                      {part.text}
                    </span>
                  </>
                )}
              </For>
              {" · "}<span class="whitespace-nowrap">{formatDateTime(props.group.dueAt)}</span>
            </p>
            <Show when={settled() && props.selection === undefined}>
              <button
                class="inline-flex h-7 shrink-0 items-center gap-1 rounded-field px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground max-md:w-7 max-md:justify-center max-md:px-0 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11"
                type="button"
                aria-expanded={open() ? "true" : "false"}
                onClick={() => setOpen(!open())}
              >
                <span class="max-md:sr-only">{open() ? "Hide accounts" : `${props.group.copies.length} accounts`}</span>
                <Icon name="chevron" class={`transition-transform duration-150 ease-(--ease-out) motion-reduce:transition-none ${open() ? "rotate-180" : ""}`} />
              </button>
            </Show>
          </div>
          <RepeatMark series={props.group.copies[0]?.series} words class="mt-0.5 flex" />
        </div>
        <PostThumb size="lg" media={props.group.copies[0]?.media} />
      </div>
      {/* The lines reach into the block's padding, so a line's hover background is wider than its text. */}
      <Show when={expanded()}>
        <ul class="-mx-1.5 mt-1.5">
          <For each={props.group.copies} keyed={byId}>
            {(p) => <CopyLine publication={p()} superseded={props.superseded} selection={props.selection && { selected: props.selection.has(p().id), toggle: () => props.selection!.toggle(p().id) }} />}
          </For>
        </ul>
      </Show>
    </li>
  )
}
