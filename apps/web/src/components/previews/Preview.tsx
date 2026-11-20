import type { Channel } from "@postjr/domain/api"
import { For, Show } from "solid-js"
import { blankOf, type Draft, followUpsOf, issuesOf, mediaOf, needsMedia, rulesOf, settled } from "../../compose/draft.ts"
import { fittingLength, overBy, statusOf } from "../../compose/preview-status.ts"
import { channelName, NETWORK_LABELS } from "../../format.ts"
import { CustomMark } from "../compose/Versions.tsx"
import { Icon } from "../Icons.tsx"
import { Avatar } from "../Account.tsx"
import { AccountMark } from "../Marks.tsx"
import { MOCKED, NetworkMock } from "./NetworkMock.tsx"
import { MediaGrid } from "./PreviewMedia.tsx"
import { tiktokDraft, TikTokPrivacyInline, type TikTokDraft } from "../TikTokSettings.tsx"
import { pinterestProblems, redditProblems, redditSubredditOf, tiktokProblems, youtubeChoiceProblems, youtubeTitle, youtubeTitleProblems } from "@postjr/domain/networks"
import { pinterestDraft, PinterestBoardsInline, type PinterestDraft } from "../PinterestSettings.tsx"
import { redditDraft, RedditFlairInline, RedditMarksInline, type RedditDraft, RedditSubredditInline } from "../RedditSettings.tsx"
import { youtubeDraft, YouTubeKidsInline, YouTubePrivacyInline, YouTubeTitleInline, type YouTubeDraft } from "../YouTubeSettings.tsx"
import { Button, buttonVariants } from "../../ui/button.tsx"

/**
 * One account's post the way its network shows it (`NetworkMock`; the test
 * network gets a plain card): name and handle, the text with its line breaks,
 * the attachments in the network's framing, and the
 * network's counter and problems from the same rules the composer uses. The
 * text is never edited here: "Edit this version" switches the editor to this
 * account's text, and "Reset to shared" returns an own copy to the shared
 * text. Plain text only, no link cards. On a phone it folds to the handle,
 * the network and the counter, and opens to the whole post on a tap.
 */
export const Preview = (props: {
  readonly channel: Channel
  readonly draft: Draft
  readonly collapsible?: boolean
  /** Whether the text is this account's own copy, where the draft's overrides do not say (a reviewer's page holds every version as one). */
  readonly custom?: boolean
  /** Takes the width of its column instead of the 256px card of the canvas row. */
  readonly fill?: boolean
  /** Whether a collapsible card shows the whole post; the parent opens one at a time. */
  readonly open?: boolean
  readonly onToggle?: () => void
  /** A line over the header, such as "Bluesky limit · 150 left". */
  readonly eyebrow?: string
  /** Posts the shared text again instead of an own copy. Absent: the card is read-only, as a reviewer sees it. */
  readonly onText?: (text: string | null) => void
  /** Switches the editor to this account's text. */
  readonly onEdit?: () => void
  /** Opens the media picker for this account's own media; offered while the network lacks the media it needs. */
  readonly onAddMedia?: () => void
  /** Moves this account's own media to the shared media. */
  readonly onShareMedia?: () => void
  /** Changes this TikTok account's choices; offered where the card can edit, as a select in its footer. */
  readonly onTikTok?: (patch: Partial<TikTokDraft>) => void
  /** Changes this YouTube account's choices; its "who can see it" is a select in the footer like TikTok's. */
  readonly onYouTube?: (patch: Partial<YouTubeDraft>) => void
  /** Changes this Pinterest account's board and section; the board is a select in the footer, with no default. */
  readonly onPinterest?: (patch: Partial<PinterestDraft>) => void
  /** Changes this Reddit account's choices: the subreddit, flair, NSFW and spoiler, in the footer. */
  readonly onReddit?: (patch: Partial<RedditDraft>) => void
  /** The review page's view: images at their network's shape up to 360px tall, with a link to the whole image. */
  readonly inspect?: boolean
  /** Sits under a strip of tabs: the card's top edge is the strip's bottom, so its top corners are square. */
  readonly attached?: boolean
}) => {
  const rules = () => rulesOf(props.channel)
  /** The text without the attached notes, which show as their own sections under it. */
  const shown = () => props.draft.overrides[props.channel.id] ?? props.draft.body
  const edited = () => props.custom ?? props.draft.overrides[props.channel.id] !== undefined
  /** TikTok's "who can see it" and YouTube's two choices are made in this card's footer, so they are not also error lines. */
  const tiktokHere = () => props.onTikTok !== undefined && network() === "tiktok"
  const youtubeHere = () => props.onYouTube !== undefined && network() === "youtube"
  const pinterestHere = () => props.onPinterest !== undefined && network() === "pinterest"
  const redditHere = () => props.onReddit !== undefined && network() === "reddit"
  const chosenHere = (): ReadonlyArray<string> => (tiktokHere() ? tiktokProblems(undefined).slice(0, 1) : youtubeHere() ? youtubeChoiceProblems(undefined) : pinterestHere() ? pinterestProblems(undefined) : redditHere() ? redditProblems(undefined) : [])
  const youtubeSettingsOf = () => props.draft.youtube[props.channel.id] ?? youtubeDraft()
  /** The title YouTube shows: the person's, or the text's first line. */
  const youtubeTitleShown = () => youtubeSettingsOf().title ?? youtubeTitle(shown())
  const youtubeTitleInvalid = () => youtubeTitleProblems(youtubeTitleShown()).length > 0
  const issues = () => (props.onText && !blankOf(props.draft, props.channel) ? issuesOf(props.channel, props.draft).filter((issue) => !chosenHere().includes(issue)) : [])
  /** What is wrong, said once in the header; numbers live in the editor's footer. A reviewer's card has none. */
  const status = () => (props.onText ? statusOf(props.channel, props.draft) : null)
  const failing = () => status()?.level === "error"

  /** The text split where the network stops taking it, or null while it fits. */
  const split = () => {
    if (!props.onText || overBy(props.channel, props.draft) === 0) return null
    const points = Array.from(shown())
    const lead = points.length - Array.from(shown().trimStart()).length
    const at = lead + fittingLength(props.channel, props.draft, shown())

    return at >= points.length ? null : { fits: points.slice(0, at).join(""), over: points.slice(at).join("") }
  }

  /** What the network takes: a video-only network shows no images. */
  const media = () => mediaOf(props.draft, props.channel.id).filter((m) => m.kind === "video" || rules().maxImages > 0)

  const need = () => props.onText && needsMedia(props.channel, props.draft)

  /** Media this account has on its own, different from the shared media: it can become everyone's. */
  const sharable = () => {
    const own = props.draft.mediaOverrides[props.channel.id]

    return props.onShareMedia !== undefined && own !== undefined && own.length > 0 && own.map((m) => m.assetId).join() !== props.draft.media.map((m) => m.assetId).join()
  }

  /** Some networks store the handle with its @ already; Mastodon adds the server; LinkedIn's is the member's name; Discord's is "#channel". */
  const handle = () => {
    if (props.channel.network === "linkedin" || props.channel.network === "discord" || props.channel.network === "slack" || props.channel.network === "reddit") return props.channel.handle
    const at = props.channel.handle.startsWith("@") ? props.channel.handle : `@${props.channel.handle}`

    // A Mastodon handle that already names its server is left as it is.
    return props.channel.network === "mastodon" && props.channel.instanceDomain && !at.includes("@", 1) ? `${at}@${props.channel.instanceDomain}` : at
  }

  const network = () => props.channel.network
  const followUps = () => followUpsOf(props.draft, props.channel)
  const open = () => props.open === true
  const folded = () => props.collapsible === true && !open()
  /** Every network shows the same header, avatar then name over handle, so cards side by side start alike. A folded phone row is the handle alone. */
  const named = () => !props.collapsible
  const mocked = () => MOCKED.has(network())
  const place = () => (props.inspect ? "inspect" : props.fill ? "column" : "canvas")
  /** The mock draws the account itself, so an open card's header only names the network and carries the status. */
  const slim = () => mocked() && !props.collapsible
  const headed = () => !slim() || !props.attached || status() !== null || props.eyebrow !== undefined

  const identity = (
    <>
      <Avatar channel={props.channel} decorative />
      <div class="min-w-0 flex-1">
        <Show when={named()}>
          <div class="t-meta truncate font-semibold">{props.channel.displayName ?? props.channel.handle.replace(/^@/, "")}</div>
        </Show>
        {/* A feed card names the member, then when and to whom the post shows. */}
        <div class={`t-meta truncate ${named() ? "text-muted-foreground" : "font-semibold"}`}>{named() && network() === "linkedin" ? "Just now · Public" : handle()}</div>
        <Show when={props.collapsible}>
          <div class="t-meta flex items-center gap-1.5 text-muted-foreground">
            {NETWORK_LABELS[network()]}
            <Show when={edited()} fallback={<span>· Shared copy</span>}><CustomMark /><span class="text-ochre-ink">Custom copy</span></Show>
          </div>
        </Show>
      </div>
    </>
  )

  const body = (
    <Show
      when={split()}
      fallback={
        <textarea
          class="t-body block w-full shrink-0 resize-none bg-transparent px-3 py-2 outline-none [field-sizing:content] placeholder:text-faint"
          aria-label={`Text for ${channelName(props.channel)}`}
          placeholder="Nothing yet"
          value={shown()}
          readonly
        />
      }
    >
      {(parts) => (
        <div class="t-body px-3 py-2 wrap-anywhere whitespace-pre-wrap" role="textbox" aria-readonly="true" aria-multiline="true" aria-label={`Text for ${channelName(props.channel)}`}>
          {parts().fits}<mark class="rounded-[3px] bg-rust-soft text-rust-ink">{parts().over}</mark>
        </div>
      )}
    </Show>
  )

  return (
    <article
      class={`flex shrink-0 flex-col ${props.attached ? "rounded-b-card" : "rounded-card"} border bg-card shadow-[0_1px_2px_rgba(31,42,55,.05),0_8px_24px_rgba(31,42,55,.06)] has-[textarea:focus-visible]:border-ring ${failing() ? "border-rust-line" : "border-border"} ${props.collapsible || props.fill || !props.onText ? "w-full" : "w-64 max-h-full overflow-y-auto"}`}
      aria-label={`Preview for ${channelName(props.channel)}`}
      data-testid={`preview-${props.channel.id}`}
      data-edited={edited() ? "true" : "false"}
      data-status={status()?.level ?? "ok"}
    >
      <Show when={props.eyebrow}><div class={`t-meta px-3 pt-2.5 font-medium text-muted-foreground ${failing() ? "rounded-t-card bg-rust-bg" : ""}`}>{props.eyebrow}</div></Show>
      <header hidden={!headed()} class={`flex shrink-0 items-center gap-2.5 px-3 ${folded() ? "py-2.5 [@media(pointer:coarse)]:py-0" : props.eyebrow ? "pt-1.5" : "pt-3"} ${failing() ? `bg-rust-bg pb-2.5 ${props.eyebrow ? "" : "rounded-t-card"}` : ""}`}>
        <Show
          when={props.collapsible}
          fallback={
            <Show
              when={slim()}
              fallback={
                <>
                  {identity}
                  {/* Under a strip of network tabs the tab already shows the logo. */}
                  <Show when={!props.attached}><AccountMark network={network()} size={14} /></Show>
                </>
              }
            >
              <Show when={!props.attached}><AccountMark network={network()} size={14} /></Show>
              <span class="t-meta min-w-0 flex-1 text-muted-foreground">{props.attached ? "" : `${NETWORK_LABELS[network()]} preview`}</span>
            </Show>
          }
        >
          <button class={buttonVariants({ variant: "ghost", class: "min-w-0 flex-1 justify-start gap-2.5 text-left" })} type="button" aria-expanded={open() ? "true" : "false"} aria-label={`Preview for ${channelName(props.channel)}`} onClick={props.onToggle}>
            {identity}
            <Icon name="chevron" class={open() ? "rotate-180" : ""} />
          </button>
          <Show when={folded() && issues().length > 0}>
            <span class="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
            <span class="sr-only">has problems</span>
          </Show>
        </Show>
        <Show when={status()}>
          {(s) => <span class={`t-meta shrink-0 ${s().level === "error" ? "font-semibold text-rust-ink" : "text-ochre-ink"}`} data-testid="preview-status">{s().text}</span>}
        </Show>
      </header>
      <Show when={!folded()}>
        <Show when={mocked()} fallback={body}>
          {/* Each network's light theme is white, never the app's cream. */}
          <div class="shrink-0 bg-white">
            <NetworkMock
              channel={props.channel}
              handle={handle()}
              name={props.channel.displayName ?? props.channel.handle.replace(/^@/, "")}
              text={shown()}
              split={split()}
              label={`Text for ${channelName(props.channel)}`}
              followUps={followUps().map((part) => ({ body: part.body, media: settled(part.media) }))}
              media={media()}
              place={place()}
              reddit={{ subreddit: redditSubredditOf(props.draft.reddit[props.channel.id]?.subreddit ?? "") ?? "", flair: props.draft.reddit[props.channel.id]?.flairText ?? "" }}
              youtubeTitle={props.draft.youtube[props.channel.id]?.title ?? undefined}
            />
          </div>
        </Show>
        <For each={props.draft.attachedNotes.map((id) => props.draft.notes.find((note) => note.id === id)).filter((note) => note !== undefined)}>
          {(note) => <section class="t-meta mx-3 mb-2 shrink-0 rounded-md border border-rule bg-background px-2 py-1.5" aria-label={`From ${note.name}`}><div class="mb-1 font-medium text-muted-foreground">From {note.name}</div><p class="whitespace-pre-wrap">{note.text}</p></section>}
        </For>
        <Show when={!mocked() && media().length > 0}><div class="mx-3 mb-3 shrink-0"><MediaGrid media={media()} network={network()} place={place()} /></div></Show>
        {/* The chain: each part is a reply to the one above it. A network without threads posts the first part only, and says so. The mocks draw their own chain. */}
        <Show when={!mocked() && followUps().length > 0}>
          <ol class="mt-1 shrink-0 border-t border-rule" aria-label="Thread">
            <For each={followUps()}>
              {(part, i) => (
                <li class="flex gap-2 border-b border-rule px-3 py-2 last:border-b-0">
                  <span class="t-meta w-4 shrink-0 text-right tabular-nums text-muted-foreground">{i() + 2}</span>
                  <div class="min-w-0 flex-1">
                    <p class="t-body whitespace-pre-wrap wrap-anywhere">{part.body}</p>
                    <Show when={settled(part.media).length > 0}><div class="mt-2"><MediaGrid media={settled(part.media)} network={network()} place={place()} /></div></Show>
                  </div>
                </li>
              )}
            </For>
          </ol>
        </Show>
        <Show when={props.draft.thread.length > 0 && followUps().length === 0}>
          <p class="t-meta shrink-0 border-t border-rule px-3 py-2 text-muted-foreground">{rules().label} posts part 1 only.</p>
        </Show>
        <Show when={issues().length > 0}>
          <div class="t-meta space-y-0.5 px-3 pb-2 text-rust-ink">
            <For each={issues()}>{(issue) => <p>{issue}</p>}</For>
            <Show when={props.onAddMedia && need()}>
              <Button class="mt-1" variant="secondary" size="sm" type="button" onClick={props.onAddMedia}>Add image or video</Button>
            </Show>
          </div>
        </Show>
        {/* The header names the network beside the author; the footer holds only what an open card can do or say about its copy. */}
        <footer class="t-meta mt-auto flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-rule px-3 py-1.5 text-muted-foreground" hidden={!props.onEdit && (props.collapsible || !edited())}>
          <Show when={!props.collapsible && edited()}>
            <span class="inline-flex items-center gap-1.5 text-ochre-ink"><CustomMark />Custom copy</span>
          </Show>
          <Show when={tiktokHere() && props.draft.tiktok[props.channel.id]?.mode !== "inbox"}>
            <label class="inline-flex items-center gap-1.5">
              Who can see it
              <TikTokPrivacyInline channel={props.channel} draft={props.draft.tiktok[props.channel.id] ?? tiktokDraft()} onChange={(patch) => props.onTikTok?.(patch)} />
            </label>
          </Show>
          <Show when={youtubeHere()}>
            <label class="flex w-full items-center gap-1.5">
              Title
              <YouTubeTitleInline draft={youtubeSettingsOf()} suggestion={youtubeTitle(shown())} invalid={youtubeTitleInvalid()} onChange={(patch) => props.onYouTube?.(patch)} />
              <Show when={youtubeSettingsOf().title !== null}>
                <button class={buttonVariants({ variant: "ghost", size: "sm", class: "px-1.5 font-medium text-foreground hover:bg-accent" })} type="button" onClick={() => props.onYouTube?.({ title: null })}>
                  Use first line
                </button>
              </Show>
            </label>
            <label class="inline-flex items-center gap-1.5">
              Who can see it
              <YouTubePrivacyInline draft={youtubeSettingsOf()} onChange={(patch) => props.onYouTube?.(patch)} />
            </label>
            <label class="inline-flex items-center gap-1.5">
              Made for kids
              <YouTubeKidsInline draft={youtubeSettingsOf()} onChange={(patch) => props.onYouTube?.(patch)} />
            </label>
          </Show>
          <Show when={pinterestHere()}>
            <PinterestBoardsInline channel={props.channel} draft={props.draft.pinterest[props.channel.id] ?? pinterestDraft()} onChange={(patch) => props.onPinterest?.(patch)} />
          </Show>
          <Show when={redditHere()}>
            <label class="inline-flex max-w-full items-center gap-1.5">
              Subreddit
              <RedditSubredditInline channelId={props.channel.id} draft={props.draft.reddit[props.channel.id] ?? redditDraft()} onChange={(patch) => props.onReddit?.(patch)} />
            </label>
            <RedditFlairInline draft={props.draft.reddit[props.channel.id] ?? redditDraft()} onChange={(patch) => props.onReddit?.(patch)} />
            <RedditMarksInline draft={props.draft.reddit[props.channel.id] ?? redditDraft()} onChange={(patch) => props.onReddit?.(patch)} />
          </Show>
          <Show when={props.onEdit}>
            <button class={buttonVariants({ variant: "ghost", size: "sm", class: "ml-auto px-1.5 font-medium text-foreground hover:bg-accent" })} type="button" onClick={props.onEdit}>
              Edit this version
            </button>
            <Show when={sharable()}>
              <button class={buttonVariants({ variant: "ghost", size: "sm", class: "px-1.5 font-medium text-foreground hover:bg-accent" })} type="button" onClick={props.onShareMedia}>
                Use for all accounts
              </button>
            </Show>
            <Show when={edited()}>
              <button class={buttonVariants({ variant: "secondary", size: "sm", class: "bg-ochre-soft px-2 font-medium text-ochre-ink hover:bg-ochre/20" })} type="button" aria-label={`Reset ${props.channel.handle} to the shared text`} onClick={() => props.onText?.(null)}>
                Reset to shared
              </button>
            </Show>
          </Show>
        </footer>
      </Show>
    </article>
  )
}
