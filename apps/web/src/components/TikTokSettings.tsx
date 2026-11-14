import type { Channel } from "@postjr/domain/api"
import { TIKTOK_PRIVACY_LABELS, type TikTokPrivacy, TikTokPrivacyLevels, tiktokProblems, type TikTokSettings } from "@postjr/domain/networks"
import { createMemo, For, Loading, Show } from "solid-js"
import { getTikTokCreator, messageOf } from "../api.ts"
import { inputClass } from "../ui/input.tsx"
import { Separator } from "../ui/separator.tsx"

/**
 * What TikTok's Content Sharing Guidelines ask of the page that posts: the
 * account's nickname, a privacy choice with no default, interactions off
 * unless turned on (greyed when the account turned them off), the content
 * disclosure, the consent line, and a note that processing takes a while.
 * The choices TikTok requires sit in one card, marked until privacy is chosen.
 */
export interface TikTokDraft {
  readonly privacy: TikTokPrivacy | ""
  readonly allowComment: boolean
  readonly allowDuet: boolean
  readonly allowStitch: boolean
  /** The disclosure switch exists only on the page; the API takes the two kinds. */
  readonly disclose: boolean
  readonly yourBrand: boolean
  readonly brandedContent: boolean
  readonly aiGenerated: boolean
}

export const tiktokDraft = (s?: TikTokSettings): TikTokDraft => ({
  privacy: s?.privacy ?? "",
  allowComment: s?.allowComment === true,
  allowDuet: s?.allowDuet === true,
  allowStitch: s?.allowStitch === true,
  disclose: s?.yourBrand === true || s?.brandedContent === true,
  yourBrand: s?.yourBrand === true,
  brandedContent: s?.brandedContent === true,
  aiGenerated: s?.aiGenerated === true,
})

/** The settings to send; undefined until a privacy is chosen. */
export const tiktokSettings = (d: TikTokDraft | undefined): TikTokSettings | undefined =>
  d?.privacy
    ? {
        privacy: d.privacy, allowComment: d.allowComment, allowDuet: d.allowDuet, allowStitch: d.allowStitch,
        yourBrand: d.disclose && d.yourBrand, brandedContent: d.disclose && d.brandedContent, aiGenerated: d.aiGenerated,
      }
    : undefined

/** What keeps the post from being sent: the API's checks, and the disclosure switch on with nothing chosen. */
export const tiktokIssues = (d: TikTokDraft | undefined) => [
  ...tiktokProblems(tiktokSettings(d)),
  ...(d?.disclose && !d.yourBrand && !d.brandedContent ? ["You need to indicate if your content promotes yourself, a third party, or both."] : []),
]

const MUSIC = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
const BRANDED = "https://www.tiktok.com/legal/page/global/bc-policy/en"

const Toggle = (props: { label: string; checked: boolean; disabled?: boolean; note?: string; onChange: (checked: boolean) => void }) => (
  <label class={`flex items-center gap-2 ${props.disabled ? "text-faint" : ""}`}>
    <input type="checkbox" checked={props.checked && !props.disabled} disabled={props.disabled} onChange={(e) => props.onChange(e.currentTarget.checked)} />
    {props.label}
    <Show when={props.disabled && props.note}><span class="t-meta">({props.note})</span></Show>
  </label>
)

const creatorOf = (channelId: () => string) =>
  createMemo(async () => {
    try {
      return { ok: true as const, creator: await getTikTokCreator(channelId()) }
    } catch (e) {
      return { ok: false as const, error: messageOf(e) }
    }
  })

/** The privacy choice as a select; the panel and the preview's footer both draw it, so one choice has one set of options and rules. */
const PrivacySelect = (props: { label: string; options: ReadonlyArray<TikTokPrivacy>; value: TikTokDraft["privacy"]; branded: boolean; class?: string; onChange: (privacy: TikTokDraft["privacy"]) => void }) => (
  <select class={props.class ?? inputClass} aria-label={props.label} value={props.value} onChange={(e) => props.onChange(TikTokPrivacyLevels.find((p) => p === e.currentTarget.value) ?? "")}>
    <option value="" disabled>Choose…</option>
    <For each={props.options}>
      {(option) => (
        <option value={option} disabled={option === "SELF_ONLY" && props.branded} title={option === "SELF_ONLY" && props.branded ? "Branded content visibility cannot be set to private." : undefined}>
          {TIKTOK_PRIVACY_LABELS[option]}
        </option>
      )}
    </For>
  </select>
)

/** Who can see the post, chosen where the post is previewed. Draws nothing until TikTok has answered, and nothing when it does not. */
export const TikTokPrivacyInline = (props: { channel: Channel; draft: TikTokDraft; onChange: (patch: Partial<TikTokDraft>) => void }) => {
  const creator = creatorOf(() => props.channel.id)

  return (
    <Loading fallback={null}>
      <Show when={creator()} keyed>
        {(r) => (r.ok ? <PrivacySelect label="Who can see this TikTok post" class="t-control h-8 rounded-field border border-control bg-card px-2 [@media(pointer:coarse)]:h-11" options={r.creator.privacyOptions} value={props.draft.privacy} branded={props.draft.disclose && props.draft.brandedContent} onChange={(privacy) => props.onChange({ privacy })} /> : null)}
      </Show>
    </Loading>
  )
}

export const TikTokPanel = (props: { channel: Channel; draft: TikTokDraft; videoMs: number | null; onChange: (patch: Partial<TikTokDraft>) => void }) => {
  const creator = creatorOf(() => props.channel.id)

  const d = () => props.draft
  const branded = () => d().disclose && d().brandedContent

  return (
    <div class="mt-3 space-y-3 t-meta" data-testid="tiktok-settings">
      <Separator />
      <Loading fallback={<p class="text-muted-foreground">Reading your TikTok settings…</p>}>
        <Show when={creator()} keyed>
          {(r) => {
            if (!r.ok) return <p class="text-rust-ink" role="alert">TikTok did not answer: {r.error}</p>
            const c = r.creator
            const chosen = () => d().privacy !== ""

            return (
              <>
                <p>Posting to <span class="font-medium">{c.nickname || c.username}</span> on TikTok.</p>
                {/* Privacy, interactions and the disclosure are what TikTok asks the person to decide; the card stays marked until privacy is picked. */}
                <div
                  class={["space-y-3 rounded-card border p-3", chosen() ? "border-border bg-background" : "border-notice-line bg-notice"]}
                  role="group"
                  aria-label="TikTok choices"
                  data-testid="tiktok-required"
                  data-state={chosen() ? "chosen" : "needed"}
                >
                  <p class={["font-semibold", chosen() ? "" : "text-notice-ink"]}>{chosen() ? "Your TikTok choices" : "TikTok needs your choices before this can go out"}</p>
                  <label class="block">
                    <span class="label">Who can see this video</span>
                    <PrivacySelect label="Who can see this video" options={c.privacyOptions} value={d().privacy} branded={branded()} onChange={(privacy) => props.onChange({ privacy })} />
                  </label>
                  <p class="text-muted-foreground">Until TikTok approves PostJr, every post is Only me, and your TikTok account must be private.</p>
                  <fieldset class="flex flex-wrap gap-4">
                    <legend class="sr-only">Let viewers</legend>
                    <Toggle label="Allow comments" checked={d().allowComment} disabled={c.commentDisabled} note="off in TikTok" onChange={(v) => props.onChange({ allowComment: v })} />
                    <Toggle label="Allow Duet" checked={d().allowDuet} disabled={c.duetDisabled} note="off in TikTok" onChange={(v) => props.onChange({ allowDuet: v })} />
                    <Toggle label="Allow Stitch" checked={d().allowStitch} disabled={c.stitchDisabled} note="off in TikTok" onChange={(v) => props.onChange({ allowStitch: v })} />
                  </fieldset>
                  <Toggle label="Disclose video content" checked={d().disclose} onChange={(v) => props.onChange({ disclose: v })} />
                  <Show when={d().disclose}>
                    <div class="space-y-2 rounded-field bg-card p-3">
                      <p class="text-muted-foreground">Say whether this video promotes goods or services in exchange for something of value.</p>
                      <Toggle label="Your brand: you are promoting yourself or your own business" checked={d().yourBrand} onChange={(v) => props.onChange({ yourBrand: v })} />
                      <Toggle label="Branded content: you are promoting another brand or a third party" checked={d().brandedContent} onChange={(v) => props.onChange({ brandedContent: v })} />
                      <Show when={d().yourBrand || d().brandedContent}>
                        <p>Your video will be labeled "{d().brandedContent ? "Paid partnership" : "Promotional content"}".</p>
                      </Show>
                      <Show when={d().brandedContent}>
                        <p class="text-muted-foreground">Branded content cannot be private, so it can be posted only once TikTok approves PostJr.</p>
                      </Show>
                    </div>
                  </Show>
                </div>
                <Toggle label="AI-generated content" checked={d().aiGenerated} onChange={(v) => props.onChange({ aiGenerated: v })} />
                <p class={props.videoMs !== null && props.videoMs > c.maxDurationSec * 1000 ? "text-rust-ink" : "text-muted-foreground"}>
                  This account can post videos up to {Math.floor(c.maxDurationSec / 60)} minutes{c.maxDurationSec % 60 ? ` ${c.maxDurationSec % 60} seconds` : ""}.
                </p>
                <p class="text-muted-foreground">
                  By posting, you agree to TikTok's{" "}
                  <Show when={branded()}><a class="underline" href={BRANDED} target="_blank" rel="noreferrer">Branded Content Policy</a> and </Show>
                  <a class="underline" href={MUSIC} target="_blank" rel="noreferrer">Music Usage Confirmation</a>.
                </p>
                <p class="text-muted-foreground">After you publish, TikTok may take a few minutes to process the video. Its status shows in the queue.</p>
              </>
            )
          }}
        </Show>
      </Loading>
    </div>
  )
}
