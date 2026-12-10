import { hasLinks } from "@postjr/domain/text"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { AccountPicker } from "../AccountPicker.tsx"
import { AccountSet } from "../Account.tsx"
import { ActionError } from "../Billing.tsx"
import { MediaStrip } from "../canvas/MediaStrip.tsx"
import { Icon } from "../Icons.tsx"
import { PreviewColumn } from "../previews/PreviewColumn.tsx"
import { byId, MarkDeleted } from "../PublicationItem.tsx"
import { draftSummary, goesAsDraft } from "../../compose/as-draft.ts"
import { needsMedia } from "../../compose/draft.ts"
import { overBy, statusOf } from "../../compose/preview-status.ts"
import type { Composer as ComposerSession } from "../../compose/session.ts"
import { useTextFocus } from "../../viewport.ts"
import { AccountSettings, hasSettings } from "./AccountSettings.tsx"
import { SendControl } from "./SendControl.tsx"
import { Thread } from "./Thread.tsx"
import { Versions } from "./Versions.tsx"
import { Button, buttonVariants } from "../../ui/button.tsx"

const MEDIA_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
const TEXT_ACCEPT = "text/plain,text/markdown,.txt,.md"

/**
 * The tray: who gets the post, the thread, what needs attention, and the send control. Everything but the send zone
 * sits in one padded block, which scrolls in a window's panel; the send zone follows it, under the scroller in a window's
 * panel (so the scroll bar never runs beside it) and fixed to the screen's foot on a phone. Nothing here changes place by window width except where the page scrolls as a whole.
 */
export const Composer = (props: { composer: ComposerSession }) => {
  const {
    toggleNote, draft, setDraft, files, error, refused, busy, publishing, setTab, mediaFull, blocked, toggle, toggleGroup, pickInput, save, onOpenTime,
    narrow, selectedChannels, copyId, removeItem, addToStrip, inPost, togglePost, setOverride, slashMenu, issues, holdup, planHold, markable, shortLinks,
    active, targets, setFileInput, keyboard, useOwnMedia, shareOwnMedia, setTikTok, setYouTube, setPinterest, timeLater, addMediaFor, offered, setOffered, useStarting,
  } = props.composer

  /** The Thread's panel; a phone scrolls back up to it from a preview. */
  let thread: HTMLDivElement | undefined

  /** Switches the first card to one account's text ("all" is the shared text); the previews' "Edit this version" and the tabs use it. */
  const editVersion = (channelId: string) => {
    slashMenu.close()
    setTab(channelId)
  }

  /** The phone's previews sit behind one disclosure, so the editor and the send control stay in the first screens; a tall screen has room to open it, with the first preview whole. */
  const [previewsOpen, setPreviewsOpen] = createSignal(window.innerHeight >= 800)
  /** The phone's send bar, measured: the spacer under the page is as tall as the bar is. */
  const [barHeight, setBarHeight] = createSignal(0)
  const textFocused = useTextFocus()
  /** While the keyboard is up the bar is out of sight: iOS keeps fixed elements in the layout viewport, so a bar docked to the keyboard floats mid-screen over the editor. It returns on blur. */
  const typing = () => textFocused() || keyboard() > 0

  /** The switch shows once any text of the post holds a link, so it is not on show while it can do nothing. */
  const holdsLink = () => hasLinks(draft.body) || draft.thread.some((part) => hasLinks(part.body)) || Object.values(draft.overrides).some(hasLinks)

  /** Versions that cannot be sent as they are; the disclosure says so while closed. */
  const failing = () => selectedChannels().filter((c) => statusOf(c, draft)?.level === "error").length

  /** One tab per version from two accounts, or from one that has settings or content of its own. */
  const tabbed = () =>
    selectedChannels().length >= 2 ||
    copyId() !== undefined ||
    selectedChannels().some((c) => ["x", "tiktok"].includes(c.network) || [draft.overrides, draft.mediaOverrides, draft.xCommunity, draft.later].some((own) => own[c.id] !== undefined))

  /** Which chosen accounts get a draft, from the same TikTok and YouTube choices the tabs and chips read. */
  const drafts = () => draftSummary(selectedChannels(), draft)

  const sendControl = () => (
    <>
      {/* YouTube's API Services terms ask that the person is told, before they send, what posting to YouTube confirms. */}
      <Show when={selectedChannels().some((c) => c.network === "youtube")}>
        <p class="t-meta mb-2 text-muted-foreground" data-testid="youtube-certification">
          By posting to YouTube you confirm you have the rights to this video and it follows{" "}
          <a class="link" href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube's Terms of Service</a> and{" "}
          <a class="link" href="https://www.youtube.com/howyoutubeworks/policies/community-guidelines/" target="_blank" rel="noopener noreferrer">Community Guidelines</a>.
        </p>
      </Show>
      {/* The plan's limit is told before the person presses Post, not after a refusal. */}
      <Show when={planHold()}>{(words) => <p class="t-meta mb-2 text-foreground" role="status" data-testid="plan-hold">{words()}</p>}</Show>
      <Show when={drafts().line}>
        {(line) => <p class="t-meta mb-2 text-foreground wrap-anywhere" role="status" data-testid="draft-line"><i class="mr-1.5 inline-block size-1.5 rounded-full bg-primary align-middle" aria-hidden="true" />{line()}</p>}
      </Show>
      <Show when={drafts().videoNote}>
        <p class="t-meta mb-2 text-muted-foreground" data-testid="draft-caption-note">TikTok takes no text with a video draft. Copy the caption from the post once it's sent.</p>
      </Show>
      <SendControl
        asDraft={drafts().all}
        at={draft.at}
        repeat={draft.repeat}
        pending={publishing()}
        disabled={busy() || blocked() || selectedChannels().length === 0}
        reason={holdup()}
        onAt={(at) => setDraft((d) => void (d.at = at))}
        onRepeat={(next) => setDraft((d) => void (d.repeat = next))}
        onPost={() => void save("now")}
        onSchedule={() => void save("schedule")}
        registerOpen={onOpenTime}
      />
    </>
  )

  return (
    <>
      <div class="space-y-3 md:min-h-0 md:flex-1 md:overflow-y-auto md:p-3">
        {/* Who gets it: on the text's 16px inset. */}
        <div class="px-4">
          <AccountPicker active={active()} selected={selectedChannels()} asDraft={(c) => goesAsDraft(c, draft)} groups={targets()} onToggle={toggle} onToggleGroup={toggleGroup} />
          {/* The group's text never lands on words already typed; with text in the draft it waits here as a choice. */}
          <Show when={offered()}>
            {(group) => (
              <p class="t-meta mt-1.5 flex flex-wrap items-center gap-x-3 text-muted-foreground" data-testid="group-starting-offer">
                <span class="wrap-anywhere">{group().name} has starting text.</span>
                <Button variant="link" size="inline" type="button" onClick={() => useStarting(group())}>Use group's starting text</Button>
                <Button variant="link" size="inline" type="button" onClick={() => setOffered(null)}>Dismiss</Button>
              </p>
            )}
          </Show>
        </div>
        {/* The version row's height, held before a second account brings it (its tabs are 44px on touch), so the editor never moves. */}
        <div class="min-h-12 [@media(hover:none)]:min-h-13">
          <Show when={tabbed()}>
            <Versions
              channels={selectedChannels()}
              copyId={copyId}
              onTab={editVersion}
              draft={draft}
              onOverride={setOverride}
              onOwnMedia={useOwnMedia}
              onShareMedia={shareOwnMedia}
            />
          </Show>
        </div>
        <input
          ref={setFileInput}
          class="hidden"
          type="file"
          multiple
          accept={mediaFull() ? TEXT_ACCEPT : `${MEDIA_ACCEPT},${TEXT_ACCEPT}`}
          onChange={(e) => void pickInput(e.currentTarget)}
        />
        <div ref={(el) => (thread = el)}>
          <Thread
            composer={props.composer}
            holdsLink={holdsLink()}
            strip={
              /* A phone has no stage, so its canvas strip is the library of what was placed there; with nothing on the canvas the paperclip is the one way to attach. */
              <Show when={narrow() && draft.canvas.length > 0}>
                <div class="border-t border-rule px-3 py-2.5">
                  <MediaStrip items={draft.canvas} files={files} notes={draft.notes} attachedNotes={draft.attachedNotes} onToggleNote={toggleNote} inPost={inPost} onToggle={togglePost} onRemove={removeItem} onFiles={addToStrip} />
                </div>
              </Show>
            }
          />
        </div>

        <Show when={issues().length > 0}>
          {/* One row per problem: a dot (the colour is never the only sign), the problem, then who it is about as one account set. */}
          <ul class="t-meta space-y-2 px-4 wrap-anywhere text-rust-ink" data-testid="issues">
            <For each={issues()}>
              {({ channels, issue }, i) => (
                <li class="flex items-start gap-2">
                  <i class="mt-[0.4rem] size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
                  <div class="min-w-0 flex-1">
                    <span>{issue}</span>
                    {/* The fix leads: said once per account, on its first problem. */}
                    <For each={channels.filter((c) => needsMedia(c, draft) && issues().findIndex((x) => x.channels.includes(c)) === i())}>
                      {(channel) => (
                        <>
                          {" "}<Button variant="link" size="inline" type="button" onClick={() => addMediaFor(channel.id)}>
                            Add image or video{channels.length > 1 ? ` for ${channel.handle}` : ""}
                          </Button>
                        </>
                      )}
                    </For>
                    <div><AccountSet channels={channels} /></div>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </Show>

        {/* The selected account's settings: reply timing, an X Community, TikTok's choices. Required ones sit right above the send zone, where a disabled send button sends the eye. */}
        <Show when={selectedChannels().find((c) => c.id === copyId())} keyed>
          {(channel) => (
            <Show when={hasSettings(channel, draft)}>
              <AccountSettings
                channel={channel}
                draft={draft}
                onTikTok={(patch) => setTikTok(channel.id, patch)}
                onXCommunity={(text) => setDraft((d) => void (text === "" ? delete d.xCommunity[channel.id] : (d.xCommunity[channel.id] = text)))}
                onLater={(timing) => timeLater(channel.id, timing)}
              />
            </Show>
          )}
        </Show>

        <ActionError error={error()} refused={refused()} />
        <Show when={busy()}><p class="t-meta px-4 text-muted-foreground" role="status">{publishing() ? "Publishing…" : "Saving…"}</p></Show>
        {/* Copies PostJr cannot delete itself: Delete lists them to delete by hand; marking one here records that it is done. */}
        <Show when={markable().length > 0}>
          <div class="space-y-3 border-t border-rule px-4 pt-4">
            <For each={markable()} keyed={byId}>{(p) => <MarkDeleted publication={p()} />}</For>
          </div>
        </Show>

        {/* What each short link in the sent text has drawn, once a copy has gone out. */}
        <Show when={shortLinks().length > 0}>
          <div class="px-4" data-testid="short-links">
            <h2 class="t-head">Links</h2>
            <ul class="t-meta mt-1 space-y-1">
              <For each={shortLinks()}>
                {(link) => (
                  <li class="flex flex-wrap items-baseline gap-x-2" data-testid="short-link">
                    <a class="link min-w-0 wrap-anywhere" href={link.url} target="_blank" rel="noreferrer">{link.url}</a>
                    <span class="whitespace-nowrap text-muted-foreground tabular-nums" data-testid="short-link-clicks">{link.clicks} {link.clicks === 1 ? "click" : "clicks"}</span>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>

        {/* Last in the page's flow, so on a phone it sits right above the send bar. */}
        <Show when={narrow() && selectedChannels().length > 0}>
          <div>
            <button
              class={buttonVariants({ variant: "outline", class: `h-11 w-full justify-between gap-2 bg-card px-3 font-medium t-meta ${failing() > 0 ? "border-rust-line text-rust-ink" : "border-control"}` })}
              type="button"
              aria-expanded={previewsOpen() ? "true" : "false"}
              aria-controls="phone-previews"
              onClick={() => setPreviewsOpen(!previewsOpen())}
            >
              <span class="min-w-0 truncate">
                {failing() > 0 ? `Preview · ${failing()} ${selectedChannels().every((c) => statusOf(c, draft)?.level !== "error" || overBy(c, draft) > 0) ? "over limit" : "to fix"}` : `Preview ${selectedChannels().length} ${selectedChannels().length === 1 ? "version" : "versions"}`}
              </span>
              <Icon name="chevron" class={`size-4 shrink-0 transition-transform ${failing() > 0 ? "" : "text-muted-foreground"} ${previewsOpen() ? "rotate-180" : ""}`} />
            </button>
            <Show when={previewsOpen()}>
              <PreviewColumn
                layout="phone"
                channels={selectedChannels()}
                draft={draft}
                copyId={copyId}
                onText={setOverride}
                onEdit={(channelId) => { editVersion(channelId); thread?.scrollIntoView({ block: "center" }) }}
                onAddMedia={addMediaFor}
                onShareMedia={shareOwnMedia}
                onTikTok={setTikTok}
                onYouTube={setYouTube}
                onPinterest={setPinterest}
              />
            </Show>
          </div>
        </Show>
      </div>

      {/* One send control at every width. A panel's foot keeps it in reach while a long thread scrolls under it; a phone's bar stays at the foot of the screen and steps aside while the keyboard is up, with a spacer of the bar's measured height under the page. */}
      <Show
        when={narrow()}
        fallback={<div class="shrink-0 border-t border-rule bg-background px-7 py-3" data-testid="send-control">{sendControl()}</div>}
      >
        <div style={{ height: `calc(${barHeight()}px + 1.5rem)` }} aria-hidden="true" />
        <div
          ref={(bar) => {
            const observer = new ResizeObserver(() => setBarHeight(bar.offsetHeight))
            observer.observe(bar)
            onCleanup(() => observer.disconnect())
          }}
          class={["fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]", typing() && "invisible"]}
          data-testid="send-control"
        >
          {sendControl()}
        </div>
      </Show>
    </>
  )
}
