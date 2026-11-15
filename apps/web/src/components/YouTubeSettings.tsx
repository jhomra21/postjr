import { YOUTUBE_PRIVACY_LABELS, type YouTubePrivacy, YouTubePrivacyLevels, youtubeProblems, type YouTubeSettings } from "@postjr/domain/networks"
import { For } from "solid-js"
import { inputClass } from "../ui/input.tsx"

/**
 * What YouTube asks of every upload: who can see it and whether it is made for kids. Neither has a default, because
 * a default would publish at a visibility the person never chose, or declare an audience for them (the kids answer
 * changes comments and ads on the video). Both sit in one card, marked until both are chosen.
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

/** The privacy choice as a select; the panel and the preview's footer both draw it, so one choice has one set of options. */
const PrivacySelect = (props: { class?: string; value: YouTubeDraft["privacy"]; onChange: (privacy: YouTubeDraft["privacy"]) => void }) => (
  <select class={props.class ?? inputClass} aria-label="Who can see this YouTube Short" value={props.value} onChange={(e) => props.onChange(YouTubePrivacyLevels.find((p) => p === e.currentTarget.value) ?? "")}>
    <option value="" disabled>Choose…</option>
    <For each={YouTubePrivacyLevels}>{(level) => <option value={level}>{YOUTUBE_PRIVACY_LABELS[level]}</option>}</For>
  </select>
)

/** Who can see the Short, chosen where it is previewed. */
export const YouTubePrivacyInline = (props: { draft: YouTubeDraft; onChange: (patch: Partial<YouTubeDraft>) => void }) => (
  <PrivacySelect class="t-control h-8 rounded-field border border-control bg-card px-2 [@media(pointer:coarse)]:h-11" value={props.draft.privacy} onChange={(privacy) => props.onChange({ privacy })} />
)

export const YouTubePanel = (props: { draft: YouTubeDraft; onChange: (patch: Partial<YouTubeDraft>) => void }) => {
  const chosen = () => youtubeIssues(props.draft).length === 0

  return (
    <div class="mt-3 space-y-3 t-meta" data-testid="youtube-settings">
      <div
        class={["space-y-3 rounded-card border p-3", chosen() ? "border-border bg-background" : "border-notice-line bg-notice"]}
        role="group"
        aria-label="YouTube choices"
        data-testid="youtube-required"
        data-state={chosen() ? "chosen" : "needed"}
      >
        <p class={["font-semibold", chosen() ? "" : "text-notice-ink"]}>{chosen() ? "Your YouTube choices" : "YouTube needs your choices before this can go out"}</p>
        <label class="block">
          <span class="label">Who can see this Short</span>
          <PrivacySelect value={props.draft.privacy} onChange={(privacy) => props.onChange({ privacy })} />
        </label>
        <fieldset class="space-y-1.5">
          <legend class="label">Is this video made for kids?</legend>
          <label class="flex items-center gap-2">
            <input type="radio" name="youtube-kids" checked={props.draft.madeForKids === true} onChange={() => props.onChange({ madeForKids: true })} />
            Yes, it is made for kids
          </label>
          <label class="flex items-center gap-2">
            <input type="radio" name="youtube-kids" checked={props.draft.madeForKids === false} onChange={() => props.onChange({ madeForKids: false })} />
            No, it is not made for kids
          </label>
        </fieldset>
      </div>
      <p class="text-muted-foreground">The first line of the text is the title, cut to 100 characters; the whole text is the description. The video must be vertical or square and up to 3 minutes. PostJr does not add #Shorts.</p>
    </div>
  )
}
