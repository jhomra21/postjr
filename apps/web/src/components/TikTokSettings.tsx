import type { Channel } from "@postjr/domain/api"
import { TIKTOK_INBOX_UNAVAILABLE, TIKTOK_PRIVACY_LABELS, TIKTOK_PUBLIC_UNAUDITED, TIKTOK_TITLE_MAX, type TikTokMode, type TikTokPrivacy, TikTokPrivacyLevels, tiktokProblems, type TikTokSettings } from "@postjr/domain/networks"
import { createMemo, For, Loading, Show } from "solid-js"
import { getTikTokCreator, messageOf } from "../api.ts"
import { inputClass } from "../ui/input.tsx"
import { Separator } from "../ui/separator.tsx"

/**
 * What TikTok's Content Sharing Guidelines ask of the page that posts: the
 * account's nickname, a privacy choice with no default, interactions off
 * unless turned on (greyed when the account turned them off; a photo post has
 * only comments), the content disclosure, the consent line, and a note that
 * processing takes a while. The choices TikTok requires sit in one card, marked
 * until privacy is chosen. A post sent to the creator's inbox as a draft asks for
 * none of them: the creator makes them in TikTok.
 */
export interface TikTokDraft {
  readonly mode: TikTokMode
  /** A photo post's title. */
  readonly title: string
  readonly privacy: TikTokPrivacy | ""
  readonly allowComment: boolean
  readonly allowDuet: boolean
  readonly allowStitch: boolean
  /** The disclosure switch exists only on the page; the API takes the two kinds. */
  readonly disclose: boolean
  readonly yourBrand: boolean
  readonly brandedContent: boolean
  /** Undefined until the person chooses: the server then labels a post holding a generated image as AI-generated and any other as not. */
  readonly aiGenerated: boolean | undefined
  /** A direct photo post only: TikTok picks a track. */
  readonly autoAddMusic: boolean
}

export const tiktokDraft = (s?: TikTokSettings): TikTokDraft => ({
  mode: s?.mode ?? "direct",
  title: s?.title ?? "",
  privacy: s?.privacy ?? "",
  allowComment: s?.allowComment === true,
  allowDuet: s?.allowDuet === true,
  allowStitch: s?.allowStitch === true,
  disclose: s?.yourBrand === true || s?.brandedContent === true,
  yourBrand: s?.yourBrand === true,
  brandedContent: s?.brandedContent === true,
  aiGenerated: s?.aiGenerated,
  autoAddMusic: s?.autoAddMusic === true,
})

/**
 * The settings to send; undefined until a privacy is chosen, except for the inbox, which needs none. A photo post takes
 * a title and only comments: Duet and Stitch are sent off. Music is asked for only on a direct photo post.
 */
export const tiktokSettings = (d: TikTokDraft | undefined, photo: boolean): TikTokSettings | undefined => {
  const title = photo && d?.title.trim() ? { title: d.title.trim() } : {}

  if (d?.mode === "inbox") return { mode: "inbox", ...title }

  return d?.privacy
    ? {
        privacy: d.privacy, allowComment: d.allowComment, allowDuet: !photo && d.allowDuet, allowStitch: !photo && d.allowStitch,
        yourBrand: d.disclose && d.yourBrand, brandedContent: d.disclose && d.brandedContent, ...(d.aiGenerated !== undefined && { aiGenerated: d.aiGenerated }), ...(photo && d.autoAddMusic && { autoAddMusic: true }), ...title,
      }
    : undefined
}

/** What keeps the post from being sent: the API's checks, and the disclosure switch on with nothing chosen. */
export const tiktokIssues = (d: TikTokDraft | undefined, photo: boolean) => [
  ...tiktokProblems(tiktokSettings(d, photo), photo),
  ...(d?.mode !== "inbox" && d?.disclose && !d.yourBrand && !d.brandedContent ? ["You need to indicate if your content promotes yourself, a third party, or both."] : []),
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

/** Where the post goes: the profile, or the creator's TikTok inbox as a draft. The inbox needs a permission an older connection may lack, so it is offered greyed with the reason. */
const ModeChoice = (props: { mode: TikTokMode; canInbox: boolean; canPostDirect: boolean; onChange: (mode: TikTokMode) => void }) => (
  <fieldset class="space-y-1.5">
    <legend class="label">Where this goes</legend>
    <label class="flex items-center gap-2">
      <input type="radio" name="tiktok-mode" checked={props.mode === "direct"} onChange={() => props.onChange("direct")} />
      Post to your profile
    </label>
    <label class={`flex items-center gap-2 ${props.canInbox ? "" : "text-faint"}`}>
      <input type="radio" name="tiktok-mode" checked={props.mode === "inbox"} disabled={!props.canInbox} onChange={() => props.onChange("inbox")} />
      Send to your TikTok inbox as a draft
    </label>
    <Show when={!props.canPostDirect && props.mode === "direct"}><p class="text-muted-foreground" data-testid="tiktok-direct-unavailable">{TIKTOK_PUBLIC_UNAUDITED}</p></Show>
    <Show when={!props.canInbox}><p class="text-muted-foreground" data-testid="tiktok-inbox-unavailable">{TIKTOK_INBOX_UNAVAILABLE}</p></Show>
  </fieldset>
)

export const TikTokPanel = (props: { channel: Channel; draft: TikTokDraft; videoMs: number | null; photo: boolean; generated: boolean; onChange: (patch: Partial<TikTokDraft>) => void }) => {
  const creator = creatorOf(() => props.channel.id)

  const d = () => props.draft
  const branded = () => d().disclose && d().brandedContent
  const noun = () => (props.photo ? "photo" : "video")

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
                <ModeChoice mode={d().mode} canInbox={c.canInbox} canPostDirect={c.canPostDirect} onChange={(mode) => props.onChange({ mode })} />
                <Show when={props.photo}>
                  <div class="space-y-1.5" data-testid="tiktok-photo-fields">
                    <label class="block">
                      <span class="label">Title</span>
                      <input
                        class={inputClass}
                        value={d().title}
                        aria-invalid={d().title.length > TIKTOK_TITLE_MAX ? "true" : undefined}
                        onInput={(e) => props.onChange({ title: e.currentTarget.value })}
                      />
                    </label>
                    <p class={d().title.length > TIKTOK_TITLE_MAX ? "text-rust-ink" : "text-muted-foreground"}>{d().title.length} of {TIKTOK_TITLE_MAX} characters. The post's text is the description, up to 4,000 characters. The first photo is the cover.</p>
                    <p class="text-muted-foreground">TikTok takes up to 35 photos, JPEG, WebP or PNG, 20 MB each. PostJr scales them to 1080p and sends PNGs as JPEG.</p>
                  </div>
                </Show>
                <Show
                  when={d().mode === "direct"}
                  fallback={
                    <div class="space-y-2 rounded-card border border-border bg-background p-3" data-testid="tiktok-inbox-note">
                      <p class="font-semibold">Finish this post in TikTok</p>
                      <p>PostJr sends a draft to the TikTok inbox of {c.nickname || c.username}. TikTok sends a notification: open it in the TikTok app and finish the post there. You choose who can see it, the caption and the sound in TikTok, and nothing is posted until you do.</p>
                      <p class="text-muted-foreground">PostJr shows it as "Sent as draft", not as published, and cannot tell whether you posted it.</p>
                      <Show when={!props.photo}><p class="text-muted-foreground">TikTok takes no text with a video draft. Once it is sent, use Copy caption on the post and paste it in TikTok.</p></Show>
                      <p class="text-muted-foreground">Needs TikTok app 31.8 or newer. TikTok keeps at most 5 drafts from apps waiting in an inbox a day.</p>
                    </div>
                  }
                >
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
                    <span class="label">Who can see this {props.photo ? "photo post" : "video"}</span>
                    <PrivacySelect label={`Who can see this ${props.photo ? "photo post" : "video"}`} options={c.privacyOptions} value={d().privacy} branded={branded()} onChange={(privacy) => props.onChange({ privacy })} />
                  </label>
                  <p class="text-muted-foreground">Until TikTok audits PostJr, every post sent straight to your profile is Only me, and your TikTok account must be private.</p>
                  <fieldset class="flex flex-wrap gap-4">
                    <legend class="sr-only">Let viewers</legend>
                    <Toggle label="Allow comments" checked={d().allowComment} disabled={c.commentDisabled} note="off in TikTok" onChange={(v) => props.onChange({ allowComment: v })} />
                    {/* Duet and Stitch do not apply to photo posts. */}
                    <Show when={!props.photo}>
                      <Toggle label="Allow Duet" checked={d().allowDuet} disabled={c.duetDisabled} note="off in TikTok" onChange={(v) => props.onChange({ allowDuet: v })} />
                      <Toggle label="Allow Stitch" checked={d().allowStitch} disabled={c.stitchDisabled} note="off in TikTok" onChange={(v) => props.onChange({ allowStitch: v })} />
                    </Show>
                  </fieldset>
                  <Toggle label={`Disclose ${noun()} content`} checked={d().disclose} onChange={(v) => props.onChange({ disclose: v })} />
                  <Show when={d().disclose}>
                    <div class="space-y-2 rounded-field bg-card p-3">
                      <p class="text-muted-foreground">Say whether this {noun()} promotes goods or services in exchange for something of value.</p>
                      <Toggle label="Your brand: you are promoting yourself or your own business" checked={d().yourBrand} onChange={(v) => props.onChange({ yourBrand: v })} />
                      <Toggle label="Branded content: you are promoting another brand or a third party" checked={d().brandedContent} onChange={(v) => props.onChange({ brandedContent: v })} />
                      <Show when={d().yourBrand || d().brandedContent}>
                        <p>Your {noun()} will be labeled "{d().brandedContent ? "Paid partnership" : "Promotional content"}".</p>
                      </Show>
                      <Show when={d().brandedContent}>
                        <p class="text-muted-foreground">Branded content cannot be private, so it can be posted only once TikTok audits PostJr. You can send it to your inbox as a draft instead.</p>
                      </Show>
                    </div>
                  </Show>
                </div>
                <Toggle label="AI-generated content" checked={d().aiGenerated ?? props.generated} onChange={(v) => props.onChange({ aiGenerated: v })} />
                <Show when={props.photo}>
                  <div class="space-y-0.5">
                    <Toggle label="Add music" checked={d().autoAddMusic} onChange={(v) => props.onChange({ autoAddMusic: v })} />
                    <p class="text-muted-foreground">TikTok picks a track for the photos.</p>
                  </div>
                </Show>
                <Show when={!props.photo}>
                  <p class={props.videoMs !== null && props.videoMs > c.maxDurationSec * 1000 ? "text-rust-ink" : "text-muted-foreground"}>
                    This account can post videos up to {Math.floor(c.maxDurationSec / 60)} minutes{c.maxDurationSec % 60 ? ` ${c.maxDurationSec % 60} seconds` : ""}.
                  </p>
                </Show>
                <p class="text-muted-foreground">
                  By posting, you agree to TikTok's{" "}
                  <Show when={branded()}><a class="underline" href={BRANDED} target="_blank" rel="noreferrer">Branded Content Policy</a> and </Show>
                  <a class="underline" href={MUSIC} target="_blank" rel="noreferrer">Music Usage Confirmation</a>.
                </p>
                </Show>
                <p class="text-muted-foreground">After you {d().mode === "inbox" ? "send" : "publish"}, TikTok may take a few minutes to process the {noun()}. Its status shows in the queue.</p>
              </>
            )
          }}
        </Show>
      </Loading>
    </div>
  )
}
