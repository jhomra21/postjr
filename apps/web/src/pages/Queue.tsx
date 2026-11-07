import type { Publication } from "@j-post/domain/api"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getChannels, getPosts, getPublications } from "../api.ts"
import { BatchAction, createSelection, DeletePost, excerpt, isDraft } from "../components/DeletePost.tsx"
import { byId, PublicationItem } from "../components/PublicationItem.tsx"
import { channelName, dayKey, formatDateTime, formatDay } from "../format.ts"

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

/** Schedules every selected draft to the same channels at the same time, one post at a time. */
const ScheduleSelected = (props: { postIds: ReadonlyArray<string>; onDone: () => void }) => {
  const all = createMemo(() => getChannels())
  const channels = () => all().filter((c) => c.status === "active")
  const [open, setOpen] = createSignal(false)
  const [targets, setTargets] = createSignal<ReadonlySet<string>>(new Set())
  const [when, setWhen] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [problems, setProblems] = createSignal<ReadonlyArray<string>>([])
  const schedule = async () => {
    setBusy(true)
    setProblems([])
    const dueAt = when() ? new Date(when()).getTime() : undefined
    const failed: Array<string> = []
    for (const id of props.postIds) await api.schedule(id, [...targets()], dueAt).catch((e: unknown) => failed.push(e instanceof Error ? e.message : String(e)))
    setBusy(false)
    setProblems(failed)
    if (failed.length === 0) {
      setOpen(false)
      props.onDone()
    }
  }
  return (
    <div class="text-sm">
      <Show when={open()} fallback={<button class="btn-secondary" type="button" onClick={() => setOpen(true)}>Schedule selected ({props.postIds.length})</button>}>
        <div class="card space-y-3 p-3">
          <fieldset class="space-y-1">
            <legend class="font-medium">Publish to</legend>
            <For each={channels()}>
              {(c) => (
                <label class="flex items-center gap-2">
                  <input type="checkbox" checked={targets().has(c.id)}
                    onChange={() => setTargets((s) => (s.has(c.id) ? new Set([...s].filter((x) => x !== c.id)) : new Set([...s, c.id])))} />
                  {channelName(c)}
                </label>
              )}
            </For>
          </fieldset>
          <label class="block">
            <span class="label">When (leave empty to publish now)</span>
            <input class="input" type="datetime-local" aria-label="Schedule selected at" value={when()} onInput={(e) => setWhen(e.currentTarget.value)} />
          </label>
          <div class="flex gap-2">
            <button class="btn-primary" type="button" disabled={busy() || targets().size === 0} onClick={schedule}>{when() ? "Schedule" : "Publish"} {props.postIds.length}</button>
            <button class="btn-secondary" type="button" disabled={busy()} onClick={() => setOpen(false)}>Close</button>
          </div>
        </div>
      </Show>
      <Show when={problems().length > 0}><ul class="mt-1 list-disc pl-5 text-red-700" role="alert">{problems().map((m) => <li>{m}</li>)}</ul></Show>
    </div>
  )
}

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
  const selection = createSelection(() => drafts().map((post) => post.id))
  const deleteSelected = async () => {
    const { results } = await api.deletePosts([...selection.ids()])
    return results.flatMap((r) => (r.status === "refused" ? [r.message ?? "Refused."] : []))
  }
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
            <Show when={selection.ids().size > 0}>
              <div class="flex flex-wrap items-start gap-2">
                <BatchAction label={`Delete selected (${selection.ids().size})`} question={`Delete ${selection.ids().size} drafts? This cannot be undone.`} run={deleteSelected} />
                <ScheduleSelected postIds={[...selection.ids()]} onDone={selection.clear} />
              </div>
            </Show>
            <ul class="space-y-3">
              <For each={drafts()} keyed={(post) => post.id}>
                {(post) => (
                  <li class="card space-y-2 p-4" data-testid="draft">
                    <input type="checkbox" class="float-right" aria-label={`Select draft: ${excerpt(post().body)}`}
                      checked={selection.has(post().id)} onChange={() => selection.toggle(post().id)} />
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
