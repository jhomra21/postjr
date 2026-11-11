import type { Post } from "@j-post/domain/api"
import { createMemo, createSignal, Show } from "solid-js"
import { api, messageOf } from "../api.ts"
import { Button } from "../ui/button.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx"

/**
 * Nothing of the post is on a network or headed there: what DELETE /v1/posts/:id accepts.
 * An occurrence of a series is never a draft: skipping or ending it leaves a post the series owns, not one the user left unfinished.
 */
export const isDraft = (post: Post) =>
  post.seriesId === null && post.publications.every((p) => p.state === "failed" || p.state === "cancelled" || (p.state === "published" && p.deletion === "deleted"))

/**
 * Ids toggled by checkboxes, read against the list on screen: an item that
 * leaves the list (deleted, scheduled, or no longer eligible) leaves the
 * selection with it, and refused items stay selected next to their reasons.
 */
export const createSelection = (present: () => ReadonlyArray<string>) => {
  const [picked, setPicked] = createSignal<ReadonlySet<string>>(new Set())
  const ids = createMemo((): ReadonlySet<string> => new Set(present().filter((id) => picked().has(id))))

  return {
    ids,
    has: (id: string) => ids().has(id),
    toggle: (id: string) => setPicked((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id]))),
    /** Ticks or unticks all of `ids` at once: a shift-click range. */
    set: (ids: ReadonlyArray<string>, on: boolean) => setPicked((s) => new Set(on ? [...s, ...ids] : [...s].filter((x) => !ids.includes(x)))),
    clear: () => setPicked(new Set<string>()),
  }
}

/** Inline "are you sure" for an action on several items. Shows each refused item's reason afterwards. */
export const BatchAction = (props: { label: string; question: string; run: () => Promise<ReadonlyArray<string>> }) => {
  const [confirming, setConfirming] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [problems, setProblems] = createSignal<ReadonlyArray<string>>([])

  const go = async () => {
    setBusy(true)
    setProblems([])

    try {
      setProblems(await props.run())
    } catch (e) {
      setProblems([messageOf(e)])
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <div class="text-sm">
      <Show when={confirming()} fallback={<Button variant="secondary" type="button" disabled={busy()} onClick={() => setConfirming(true)}>{props.label}</Button>}>
        <span class="inline-flex flex-wrap items-center gap-2 rounded-field bg-rust-soft p-2">
          <span>{props.question}</span>
          <Button variant="destructive" type="button" disabled={busy()} onClick={go}>Delete</Button>
          <Button variant="secondary" type="button" disabled={busy()} onClick={() => setConfirming(false)}>Keep</Button>
        </span>
      </Show>
      <Show when={problems().length > 0}>
        <ul class="mt-1 list-disc pl-5 text-rust-ink" role="alert">{problems().map((m) => <li>{m}</li>)}</ul>
      </Show>
    </div>
  )
}

/** "Delete post" with an inline confirmation. */
export const DeletePost = (props: { postId: string; onDeleted?: () => void }) => {
  const [confirming, setConfirming] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const remove = async () => {
    setBusy(true)
    setError(null)

    try {
      await api.deletePost(props.postId)
      props.onDeleted?.()
    } catch (e) {
      setError(messageOf(e))
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="text-sm">
      <Show
        when={confirming()}
        fallback={<button class="py-2 text-rust-ink underline [@media(pointer:coarse)]:min-h-11" type="button" onClick={() => setConfirming(true)}>Delete post</button>}
      >
        <span class="inline-flex flex-wrap items-center gap-2">
          <span>Delete this post? It cannot be undone.</span>
          <Button variant="destructive" type="button" disabled={busy()} onClick={remove}>Delete</Button>
          <Button variant="secondary" type="button" disabled={busy()} onClick={() => setConfirming(false)}>Keep</Button>
        </span>
      </Show>
      <Show when={error()}>{(message) => <p class="mt-1 text-rust-ink" role="alert">{message()}</p>}</Show>
    </div>
  )
}

/**
 * The editor's delete, confirmed in a dialog. A draft leaves J-Post at once;
 * a post with copies on networks ("everywhere") leaves them first, and is
 * refused while a copy is still publishing.
 */
export const DeletePostDialog = (props: { postId: string; everywhere: boolean; open: boolean; onOpenChange: (open: boolean) => void; onDeleted: () => void }) => {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const remove = async () => {
    setBusy(true)
    setError(null)

    try {
      const refused = props.everywhere ? (await api.deletePosts([props.postId], true)).results.find((r) => r.status === "refused") : await api.deletePost(props.postId)

      if (refused) setError(refused.message ?? "Refused.")
      else props.onDeleted()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        setError(null)
        props.onOpenChange(open)
      }}
    >
      <DialogContent role="alertdialog" class="w-[min(400px,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>{props.everywhere ? "Delete this post everywhere?" : "Delete this post?"}</DialogTitle>
          <DialogDescription>{props.everywhere ? "It is deleted from every network, then from J-Post. This cannot be undone." : "This cannot be undone."}</DialogDescription>
        </DialogHeader>
        <Show when={error()}>{(message) => <p class="text-sm text-rust-ink" role="alert">{message()}</p>}</Show>
        <DialogFooter>
          <DialogClose variant="secondary" disabled={busy()}>Keep</DialogClose>
          <Button variant="destructive" type="button" disabled={busy()} onClick={remove}>Delete</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
