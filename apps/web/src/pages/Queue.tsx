import type { Publication } from "@j-post/domain/api"
import { createMemo, For, Show } from "solid-js"
import { getPosts, getPublications } from "../api.ts"
import { DeletePost, isDraft } from "../components/DeletePost.tsx"
import { byId, PublicationItem } from "../components/PublicationItem.tsx"
import { dayKey, formatDateTime, formatDay } from "../format.ts"

const byDay = (items: ReadonlyArray<Publication>) => {
  const groups = new Map<string, Array<Publication>>()
  for (const p of [...items].sort((a, b) => a.dueAt - b.dueAt)) {
    const key = dayKey(p.dueAt)
    const group = groups.get(key)
    if (group) group.push(p)
    else groups.set(key, [p])
  }
  return [...groups.values()]
}

const Section = (props: { title: string; items: ReadonlyArray<Publication> }) => (
  <Show when={props.items.length > 0}>
    <section class="space-y-3">
      <h2 class="text-sm font-semibold text-stone-700">{props.title}</h2>
      <ul class="space-y-3">
        <For each={props.items} keyed={byId}>{(p) => <PublicationItem publication={p()} />}</For>
      </ul>
    </section>
  </Show>
)

export const Queue = () => {
  const upcoming = createMemo(() => getPublications("scheduled,claimed,publishing,processing"))
  const recent = createMemo(() => getPublications("published"))
  const review = createMemo(() => getPublications("unconfirmed"))
  const failed = createMemo(() => getPublications("failed"))
  /**
   * Published in the last hour, so a batch's results stay visible as each one
   * finishes. Deleting also touches updatedAt, so deleted posts are left to History.
   */
  const justPublished = () => recent().filter((p) => p.deletion === null && p.updatedAt > Date.now() - 60 * 60_000)
  const posts = createMemo(() => getPosts())
  /** Saved but not scheduled, or with nothing left on a network: otherwise reachable only by link. */
  const drafts = () => posts().filter(isDraft)
  const empty = () => upcoming().length === 0 && review().length === 0 && failed().length === 0 && justPublished().length === 0 && drafts().length === 0

  return (
    <div class="space-y-8">
      <div class="flex items-center justify-between">
        <h1 class="text-xl font-semibold">Queue</h1>
        <a class="btn-primary" href="/compose">New post</a>
      </div>
      <Show when={!empty()} fallback={<p class="text-sm text-stone-600">Nothing scheduled. <a class="underline" href="/compose">Write a post</a>.</p>}>
        <Section title="Needs review" items={review()} />
        <Section title="Failed" items={failed().slice(0, 10)} />
        <For each={byDay(upcoming())}>{(group) => <Section title={formatDay(group[0]!.dueAt)} items={group} />}</For>
        <Section title="Published in the last hour" items={justPublished()} />
        <Show when={drafts().length > 0}>
          <section class="space-y-3" aria-labelledby="drafts-heading">
            <h2 class="text-sm font-semibold text-stone-700" id="drafts-heading">Drafts</h2>
            <ul class="space-y-3">
              <For each={drafts()} keyed={(post) => post.id}>
                {(post) => (
                  <li class="card space-y-2 p-4" data-testid="draft">
                    <p class="line-clamp-2 whitespace-pre-wrap text-sm text-stone-800">{post().body || <span class="text-stone-400">No text</span>}</p>
                    <div class="flex flex-wrap items-center gap-3 text-sm">
                      <span class="text-stone-500">Saved {formatDateTime(post().updatedAt)}</span>
                      <a class="text-stone-600 underline" href={`/posts/${post().id}`}>Open</a>
                      <DeletePost postId={post().id} />
                    </div>
                  </li>
                )}
              </For>
            </ul>
          </section>
        </Show>
      </Show>
    </div>
  )
}
