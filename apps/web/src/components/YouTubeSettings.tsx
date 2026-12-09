import { YOUTUBE_PRIVACY_LABELS, type YouTubePrivacy, YouTubePrivacyLevels, youtubeChoiceProblems, youtubeProblems, type YouTubeSettings } from "@postjr/domain/networks"
import { createUniqueId, For, Show } from "solid-js"
import { buttonVariants } from "../ui/button.tsx"

/**
 * What YouTube asks of every upload: who can see it and whether it is made for kids. Neither has a default, because
 * a default would publish at a visibility the person never chose, or declare an audience for them (the kids answer
 * changes comments and ads on the video). Both are chosen in the YouTube preview card, marked in the tab until both are made.
 * The title sits beside them: it starts as the text's first line, and what the person types replaces it.
 */
export interface YouTubeDraft {
  readonly privacy: YouTubePrivacy | ""
  /** null until the person answers. */
  readonly madeForKids: boolean | null
  /** null while the title follows the text's first line; a string once the person has typed one (an empty one is refused). */
  readonly title: string | null
}

export const youtubeDraft = (s?: YouTubeSettings): YouTubeDraft => ({ privacy: s?.privacy ?? "", madeForKids: s?.madeForKids ?? null, title: s?.title ?? null })

/** The settings to send: what has been chosen so far, undefined while nothing has. */
export const youtubeSettings = (d: YouTubeDraft | undefined): YouTubeSettings | undefined =>
  d && (d.privacy !== "" || d.madeForKids !== null || d.title !== null)
    ? { ...(d.privacy !== "" && { privacy: d.privacy }), ...(d.madeForKids !== null && { madeForKids: d.madeForKids }), ...(d.title !== null && { title: d.title }) }
    : undefined

/** What keeps the post from being sent: a choice not made yet, or a title YouTube would refuse. `text` is the copy's text, which the title follows. */
export const youtubeIssues = (d: YouTubeDraft | undefined, text: string) => youtubeProblems(youtubeSettings(d), text)

/** Only the choices not made yet, for the version tab's "needs choices" mark; a title problem shows in the card. */
export const youtubeChoicesMissing = (d: YouTubeDraft | undefined) => youtubeChoiceProblems(youtubeSettings(d))

const CONTROL = "t-control h-8 rounded-field border border-control bg-card px-2 [@media(pointer:coarse)]:h-11"

/** Who can see the Short, chosen where it is previewed. */
export const YouTubePrivacyInline = (props: { draft: YouTubeDraft; onChange: (patch: Partial<YouTubeDraft>) => void }) => (
  <select
    class={CONTROL}
    aria-label="Who can see this YouTube Short"
    value={props.draft.privacy}
    onChange={(e) => props.onChange({ privacy: YouTubePrivacyLevels.find((p) => p === e.currentTarget.value) ?? "" })}
  >
    <option value="" disabled>Choose…</option>
    <For each={YouTubePrivacyLevels}>{(level) => <option value={level}>{YOUTUBE_PRIVACY_LABELS[level]}</option>}</For>
  </select>
)

/**
 * The video's description: the copy's text, which the person may change for YouTube alone. Typing the shared text again, or "Use shared text",
 * returns it to following the shared text (`onChange(null)`). `room` is the characters left under YouTube's limit, as the counter says it.
 */
export const YouTubeDescriptionInline = (props: { value: string; shared: string; edited: boolean; room: number; onChange: (text: string | null) => void }) => {
  const id = createUniqueId()

  return (
    <div class="flex w-full flex-col gap-1">
      <div class="flex items-center gap-1.5">
        <label for={id}>Description</label>
        <Show when={props.edited}>
          <button class={buttonVariants({ variant: "ghost", size: "sm", class: "ml-auto px-1.5 font-medium text-foreground hover:bg-accent" })} type="button" onClick={() => props.onChange(null)}>
            Use shared text
          </button>
        </Show>
      </div>
      <textarea
        id={id}
        class="t-control min-h-20 max-h-60 w-full resize-none rounded-field border border-control bg-card px-2 py-1.5 [field-sizing:content]"
        aria-label="YouTube description"
        value={props.value}
        onInput={(e) => props.onChange(e.currentTarget.value === props.shared ? null : e.currentTarget.value)}
      />
      <span class={`tabular-nums ${props.room < 0 ? "font-semibold text-rust-ink" : ""}`} data-testid="youtube-description-room">
        YouTube limit · {props.room < 0 ? `${-props.room} over` : `${props.room} left`}
      </span>
    </div>
  )
}

const KIDS_ANSWERS = [["yes", true, "Yes"], ["no", false, "No"]] as const

/** Whether the Short is made for kids, chosen where it is previewed; no answer until one is picked. */
export const YouTubeKidsInline = (props: { draft: YouTubeDraft; onChange: (patch: Partial<YouTubeDraft>) => void }) => (
  <select
    class={CONTROL}
    aria-label="Is this YouTube Short made for kids?"
    value={KIDS_ANSWERS.find(([, answer]) => answer === props.draft.madeForKids)?.[0] ?? ""}
    onChange={(e) => props.onChange({ madeForKids: KIDS_ANSWERS.find(([key]) => key === e.currentTarget.value)?.[1] ?? null })}
  >
    <option value="" disabled>Choose…</option>
    <For each={KIDS_ANSWERS}>{([key, , label]) => <option value={key}>{label}</option>}</For>
  </select>
)

/** The video's title: the text's first line until the person types one. YouTube refuses a title it cannot take, and PostJr does not cut one, so a problem shows in the card. */
export const YouTubeTitleInline = (props: { draft: YouTubeDraft; suggestion: string; invalid: boolean; onChange: (patch: Partial<YouTubeDraft>) => void }) => (
  <input
    class={`${CONTROL} field-sizing-fixed min-w-0 flex-1`}
    type="text"
    aria-label="YouTube title"
    aria-invalid={props.invalid ? "true" : undefined}
    autocomplete="off"
    value={props.draft.title ?? props.suggestion}
    onInput={(e) => props.onChange({ title: e.currentTarget.value })}
  />
)
