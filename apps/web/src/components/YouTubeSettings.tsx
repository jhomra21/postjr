import { YOUTUBE_PRIVACY_LABELS, type YouTubePrivacy, YouTubePrivacyLevels, youtubeProblems, type YouTubeSettings } from "@postjr/domain/networks"
import { For } from "solid-js"

/**
 * What YouTube asks of every upload: who can see it and whether it is made for kids. Neither has a default, because
 * a default would publish at a visibility the person never chose, or declare an audience for them (the kids answer
 * changes comments and ads on the video). Both are chosen in the YouTube preview card, marked in the tab until both are made.
 */
export interface YouTubeDraft {
  readonly privacy: YouTubePrivacy | ""
  /** null until the person answers. */
  readonly madeForKids: boolean | null
}

export const youtubeDraft = (s?: YouTubeSettings): YouTubeDraft => ({ privacy: s?.privacy ?? "", madeForKids: s?.madeForKids ?? null })

/** The settings to send: what has been chosen so far, undefined while nothing has. */
export const youtubeSettings = (d: YouTubeDraft | undefined): YouTubeSettings | undefined =>
  d && (d.privacy !== "" || d.madeForKids !== null)
    ? { ...(d.privacy !== "" && { privacy: d.privacy }), ...(d.madeForKids !== null && { madeForKids: d.madeForKids }) }
    : undefined

/** What keeps the post from being sent: a choice not made yet. */
export const youtubeIssues = (d: YouTubeDraft | undefined) => youtubeProblems(youtubeSettings(d))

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