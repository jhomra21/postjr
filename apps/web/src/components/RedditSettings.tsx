import { redditProblems, redditSubredditOf, type RedditSettings } from "@postjr/domain/networks"
import { createEffect, createMemo, For, Loading, Show } from "solid-js"
import { getRedditOptions } from "../api.ts"

/**
 * What Reddit asks of every post: the subreddit it goes to, and its flair when that subreddit requires one. Neither
 * has a default, because the account is the person and the destination is a choice made for each post. Both are chosen
 * in the Reddit preview card, marked in the tab until the subreddit is. NSFW and spoiler are off unless turned on.
 */
export interface RedditDraft {
  /** As chosen or typed; saved as the name once it reads as one. */
  readonly subreddit: string
  readonly flairId: string
  readonly flairText: string
  readonly nsfw: boolean
  readonly spoiler: boolean
  /** What the chosen subreddit said when last read (post requirements, flairs). Not sent: the server checks again when it posts. */
  readonly flairRequired: boolean
  readonly flairs: ReadonlyArray<{ readonly id: string; readonly text: string }>
}

export const redditDraft = (s?: RedditSettings): RedditDraft => ({
  subreddit: s?.subreddit ?? "",
  flairId: s?.flairId ?? "",
  flairText: s?.flairText ?? "",
  nsfw: s?.nsfw === true,
  spoiler: s?.spoiler === true,
  flairRequired: false,
  flairs: [],
})

/** The settings to send: what has been chosen so far, undefined while nothing has. */
export const redditSettings = (d: RedditDraft | undefined): RedditSettings | undefined =>
  d && (d.subreddit !== "" || d.flairId !== "" || d.nsfw || d.spoiler)
    ? {
        ...(d.subreddit !== "" && { subreddit: redditSubredditOf(d.subreddit) ?? d.subreddit }),
        ...(d.flairId !== "" && { flairId: d.flairId, flairText: d.flairText }),
        ...(d.nsfw && { nsfw: true }),
        ...(d.spoiler && { spoiler: true }),
      }
    : undefined

/** What keeps the post from being sent: a choice not made yet. */
export const redditIssues = (d: RedditDraft | undefined) => redditProblems(redditSettings(d), d?.flairRequired === true)

const CONTROL = "t-control h-8 rounded-field border border-control bg-card px-2 [@media(pointer:coarse)]:h-11"

/** The subreddits the account follows, as suggestions under the text field; any other name can be typed. */
const Suggestions = (props: { id: string; channelId: string }) => {
  const options = createMemo(async () => {
    try {
      return (await getRedditOptions(props.channelId, "")).subscribed
    } catch {
      return []
    }
  })

  return (
    <Loading fallback={null}>
      <datalist id={props.id}><For each={options()}>{(name) => <option value={`r/${name}`} />}</For></datalist>
    </Loading>
  )
}

/**
 * The subreddit, chosen where the post is previewed: a field that suggests the subreddits the person follows and takes any
 * name, "r/name" or link. It reads the subreddit's flair rules when one is chosen, so the flair choice and its requirement appear.
 */
export const RedditSubredditInline = (props: { channelId: string; draft: RedditDraft; onChange: (patch: Partial<RedditDraft>) => void }) => {
  const list = `reddit-subreddits-${props.channelId}`

  // The flair rules are read when the subreddit changes, and kept in the draft so the issues can say a flair is missing.
  const read = async (name: string) => {
    try {
      const answer = (await getRedditOptions(props.channelId, name)).subreddit

      if (answer && redditSubredditOf(props.draft.subreddit) === name) props.onChange({ flairRequired: answer.flairRequired, flairs: answer.flairs })
    } catch {
      // The server checks the flair again when it posts, and says why if it cannot.
    }
  }

  // A memo, so the effect runs when the name changes and not each time the answer below patches the draft (that looped).
  const chosen = createMemo(() => redditSubredditOf(props.draft.subreddit))

  createEffect(
    chosen,
    (name) => {
      if (name !== null) void read(name)
    },
  )

  return (
    <>
      <input
        class={`${CONTROL} w-40 min-w-0`}
        type="text"
        list={list}
        aria-label="Subreddit for this Reddit post"
        placeholder="r/…"
        autocomplete="off"
        value={props.draft.subreddit === "" ? "" : `r/${redditSubredditOf(props.draft.subreddit) ?? props.draft.subreddit}`}
        onChange={(e) => {
          const typed = e.currentTarget.value.trim()
          const name = redditSubredditOf(typed)

          props.onChange({ subreddit: name ?? typed, flairId: "", flairText: "", flairRequired: false, flairs: [] })
        }}
      />
      <Suggestions id={list} channelId={props.channelId} />
    </>
  )
}

/** The flair, offered once the subreddit has some; required when the subreddit says so, otherwise "No flair" is an answer. */
export const RedditFlairInline = (props: { draft: RedditDraft; onChange: (patch: Partial<RedditDraft>) => void }) => (
  <Show when={props.draft.flairs.length > 0}>
    <label class="inline-flex items-center gap-1.5">
      Flair
      <select
        class={CONTROL}
        aria-label="Flair for this Reddit post"
        value={props.draft.flairId}
        onChange={(e) => props.onChange({ flairId: e.currentTarget.value, flairText: props.draft.flairs.find((f) => f.id === e.currentTarget.value)?.text ?? "" })}
      >
        <Show when={props.draft.flairRequired} fallback={<option value="">No flair</option>}>
          <option value="" disabled>Choose…</option>
        </Show>
        <For each={props.draft.flairs}>{(flair) => <option value={flair.id}>{flair.text}</option>}</For>
      </select>
    </label>
  </Show>
)

/** NSFW and spoiler, off unless turned on. */
export const RedditMarksInline = (props: { draft: RedditDraft; onChange: (patch: Partial<RedditDraft>) => void }) => (
  <>
    <label class="inline-flex items-center gap-1.5">
      <input type="checkbox" checked={props.draft.nsfw} onChange={(e) => props.onChange({ nsfw: e.currentTarget.checked })} />
      NSFW
    </label>
    <label class="inline-flex items-center gap-1.5">
      <input type="checkbox" checked={props.draft.spoiler} onChange={(e) => props.onChange({ spoiler: e.currentTarget.checked })} />
      Spoiler
    </label>
  </>
)
