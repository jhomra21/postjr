import type { Post } from "@j-post/domain/api"
import { createSignal, Show } from "solid-js"
import { api } from "../api.ts"

/** Nothing of the post is on a network or headed there: what DELETE /v1/posts/:id accepts. */
export const isDraft = (post: Post) =>
  post.publications.every((p) => p.state === "failed" || p.state === "cancelled" || (p.state === "published" && p.deletion === "deleted"))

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
