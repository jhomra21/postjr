import type { Post } from "@j-post/domain/api"
import { createMemo, createSignal, Show } from "solid-js"
import { api } from "../api.ts"

/** Nothing of the post is on a network or headed there: what DELETE /v1/posts/:id accepts. */
export const isDraft = (post: Post) =>
  post.publications.every((p) => p.state === "failed" || p.state === "cancelled" || (p.state === "published" && p.deletion === "deleted"))

/** First words of a post, to name it in a checkbox or a message. */
export const excerpt = (text: string) => (text.trim().replace(/\s+/g, " ").slice(0, 80) || "Untitled post")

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
      setProblems([e instanceof Error ? e.message : String(e)])
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }
  return (
    <div class="text-sm">
      <Show when={confirming()} fallback={<button class="btn-secondary" type="button" disabled={busy()} onClick={() => setConfirming(true)}>{props.label}</button>}>
        <span class="inline-flex flex-wrap items-center gap-2 rounded-md bg-red-50 p-2">
          <span>{props.question}</span>
          <button class="btn-danger" type="button" disabled={busy()} onClick={go}>Delete</button>
          <button class="btn-secondary" type="button" disabled={busy()} onClick={() => setConfirming(false)}>Keep</button>
        </span>
      </Show>
      <Show when={problems().length > 0}>
        <ul class="mt-1 list-disc pl-5 text-red-700" role="alert">{problems().map((m) => <li>{m}</li>)}</ul>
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
      setError(e instanceof Error ? e.message : String(e))
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="text-sm">
      <Show
        when={confirming()}
        fallback={<button class="text-red-700 underline" type="button" onClick={() => setConfirming(true)}>Delete post</button>}
      >
        <span class="inline-flex flex-wrap items-center gap-2">
          <span>Delete this post? It cannot be undone.</span>
          <button class="btn-danger" type="button" disabled={busy()} onClick={remove}>Delete</button>
          <button class="btn-secondary" type="button" disabled={busy()} onClick={() => setConfirming(false)}>Keep</button>
        </span>
      </Show>
      <Show when={error()}>{(message) => <p class="mt-1 text-red-700" role="alert">{message()}</p>}</Show>
    </div>
  )
}

/**
 * "Delete everywhere": removes the post's copies from every network, and the
 * post itself once they are gone. Refused while a copy is still publishing.
 */
export const DeleteEverywhere = (props: { postId: string; onDeleted: () => void }) => (
  <BatchAction
    label="Delete everywhere"
    question="Delete this post from every network and from J-Post? This cannot be undone."
    run={async () => {
      const [result] = (await api.deletePosts([props.postId], true)).results
      if (result?.status === "refused") return [result.message ?? "Refused."]
      props.onDeleted()
      return []
    }}
  />
)
