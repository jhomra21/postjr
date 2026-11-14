import { sendsParts, X_WAIT_CENTS } from "@postjr/domain/networks"
import { xCostCents } from "@postjr/domain/text"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { AccountPicker } from "../AccountPicker.tsx"
import { MediaStrip } from "../canvas/MediaStrip.tsx"
import { ActionMenu } from "../ActionMenu.tsx"
import { DeletePostDialog } from "../DeletePost.tsx"
import { bodyClass, ChannelCopy, CopyHeading, CopyTabs } from "./CopyTabs.tsx"
import { Counter } from "./Counter.tsx"
import { MediaRow } from "./MediaRow.tsx"
import { SlashMenu } from "./SlashMenu.tsx"
import { ThreadParts } from "./ThreadParts.tsx"
import { ActionError } from "../Billing.tsx"
import { Icon } from "../Icons.tsx"
import { MediaEditor } from "../MediaEditor.tsx"
import { PreviewColumn } from "../previews/PreviewColumn.tsx"
import { PublishButton, WhenField } from "../PublishButton.tsx"
import { ReviewPanel } from "../ReviewPanel.tsx"
import { byId, MarkDeleted } from "../PublicationItem.tsx"
import { AUTOSAVE_LABELS } from "../../compose/autosave.ts"
import { copyOf, mediaNeedOf, mediaOf, timeChosen } from "../../compose/draft.ts"
import { overBy, statusOf } from "../../compose/preview-status.ts"
import { readable } from "../../compose/timing.ts"
import { NETWORK_LABELS } from "../../format.ts"
import { Button, buttonVariants } from "../../ui/button.tsx"
import { Switch } from "../../ui/switch.tsx"
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx"
import { createPresence } from "../../ui/presence.ts"
import type { Composer as ComposerSession } from "../../compose/session.ts"
import { useTextFocus } from "../../viewport.ts"

const MEDIA_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
const TEXT_ACCEPT = "text/plain,text/markdown,.txt,.md"

/** Same figures as the X entry in AddAccount's notes. */
const X_COST_NOTE = "Each post spends this PostJr's X API credits: about 1.5¢, or 20¢ with a link."

export const Composer = (props: { composer: ComposerSession }) => {
  const {
    editNote, toggleNote, removeNote, moveNote, id, navigate, draft, setDraft, files, error, refused, busy, publishing,
    picked, setPicked, setTab, altOpen, setAltOpen, noteOpen, setNoteOpen, dragging, setDragging, dropping,
    narrow, selectedChannels, copyId, mediaFull, altIndex, blocked, toggle, toggleGroup,
    pickInput, attach, save, session, addFiles, retryDescribe, removeItem, addToStrip, inPost, togglePost, setOverride,
    slashMenu, shortcut, issues, holdup, hasFiles, everywhere, markable, shortLinks, deleting, setDeleting, active,
    targets, move, onDragAt, onDrop, onNoteDragAt, onNoteDrop, setBodyInput, setFileInput,
    openFilePicker, keyboard, addPart, editPart, timePart, timeRest, timeLater, removePart, listOf, useOwnMedia, addMediaFor, shareOwnMedia, setTikTok, setAlt, removeMedia, offered, setOffered, useStarting,
  } = props.composer

  /** The editor's panel; a phone scrolls back up to it from a preview. */
  let editor: HTMLDivElement | undefined

  /** Switches the editor to one account's text ("all" is the shared text); the previews' "Edit this version" and the tabs use it. */
  const editVersion = (id: string) => {
    slashMenu.close()
    setTab(id)
  }

  /** Settings of its own keep an account's tab open after its text and media go back to the shared ones. */
  const keepsTab = (channelId: string) => selectedChannels().find((c) => c.id === channelId)?.network === "tiktok" || draft.xCommunity[channelId] !== undefined || draft.later[channelId] !== undefined

  const slashPresence = createPresence(() => !!slashMenu.state())
  /** The phone's previews sit behind one disclosure, so the editor and the publish button stay in the first screens; a tall screen has room to open it, with the first preview whole. */
  const [previewsOpen, setPreviewsOpen] = createSignal(window.innerHeight >= 800)
  /** The phone's send bar, measured: the spacer under the page is as tall as the bar is. */
  const [barHeight, setBarHeight] = createSignal(0)
  const textFocused = useTextFocus()
  /** While the keyboard is up the bar is out of sight: iOS keeps fixed elements in the layout viewport, so a bar docked to the keyboard floats mid-screen over the editor. It returns on blur. */
  const typing = () => textFocused() || keyboard() > 0
  const [reviewing, setReviewing] = createSignal(false)
  /** How many accounts were chosen when the phone's menu opened, while it is open: the link above the To card keeps to it so the card does not move under the menu. */
  const [pickedCount, setPickedCount] = createSignal<number | null>(null)

  /** Delivery details are one summary line that opens what X will cost and the shortcuts. */
  const [detailsOpen, setDetailsOpen] = createSignal(false)
  const xAccounts = () => selectedChannels().filter((c) => c.network === "x")
  const altCount = (channelId: string) => mediaOf(draft, channelId).filter((m) => m.alt.trim()).length
  /** The summary line shows the dearest X account's cost; the opened details list each account's own. */
  const xCost = () => Math.max(...xAccounts().map((c) => xCostCents(copyOf(draft, c.id), altCount(c.id))))

  /** Starts an own copy of the shared text for one account and opens its tab. */
  const customize = (channelId: string) => {
    if (draft.overrides[channelId] === undefined) setOverride(channelId, draft.body)
    editVersion(channelId)
  }

  /** Versions that cannot be sent as they are; the disclosure says so while closed. */
  const failing = () => selectedChannels().filter((c) => statusOf(c, draft)?.level === "error").length

  let openWhen: ((from: HTMLElement) => void) | undefined

  const whenField = (extra: { bare?: boolean; block?: boolean; class?: string }) => (
    <WhenField
      {...extra}
      openRef={(open) => (openWhen = open)}
      when={draft.when}
      at={draft.at}
      repeat={draft.repeat}
      onRepeat={(next) => setDraft((d) => void (d.repeat = next))}
      onWhen={(when) => setDraft((d) => void (d.when = when))}
      onAt={(at) => setDraft((d) => void (d.at = at))}
    />
  )

  const publishButton = (extra?: { class?: string }) => (

    <PublishButton
      {...extra}
      when={draft.when}
      at={draft.at}
      disabled={busy() || blocked() || selectedChannels().length === 0}
      reason={holdup()}
      repeat={draft.repeat}
      onPublish={() => void save(true)}
      onChooseTime={(from) => openWhen?.(from)}
    />
  )

  const saveDraft = () => (
    <Button variant="outline" class="h-9 [@media(hover:none)]:h-11" type="button" disabled={busy()} onClick={() => void save(false)}>
      Save draft
    </Button>
  )

  /** What autosave is doing, in one place that stays put: beside Save draft in a window, on the notes line on a phone. */
  const saveState = () => (
    <Show when={session.state() !== "idle"}>
      <span class={`t-meta whitespace-nowrap ${session.state() === "failed" || session.state() === "conflict" ? "text-rust-ink" : "text-muted-foreground"}`} data-testid="save-state" data-state={session.state()}>{AUTOSAVE_LABELS[session.state()]}</span>
    </Show>
  )

  return (
    <div class="space-y-3 md:pointer-events-auto">
      <Show when={narrow()}>
        <div class="flex flex-wrap items-center justify-between gap-x-3">
          <Show when={(pickedCount() ?? selectedChannels().length) > 0}>
            <a
              class="link t-meta inline-flex min-h-11 items-center"
              href="#phone-previews"
              onClick={(e) => {
                e.preventDefault()
                setPreviewsOpen(true)
                queueMicrotask(() => document.getElementById("phone-previews")?.scrollIntoView({ block: "start" }))
              }}
            >
              Preview {selectedChannels().length} {selectedChannels().length === 1 ? "version" : "versions"}
            </a>
          </Show>
        </div>
      </Show>

      <div
        class={[
          "flex flex-col rounded-card border bg-card shadow-[0_1px_2px_rgba(31,42,55,.05),0_8px_24px_rgba(31,42,55,.06)] has-[textarea:focus-visible]:border-ring",
          dragging() || dropping() === "post" ? "border-ring ring-2 ring-ring/20" : "border-border",
        ]}
        data-drop="post"
        data-over={dropping() === "post" ? "true" : "false"}
        onDragOver={(e) => hasFiles(e) && e.preventDefault()}
        onDragEnter={(e) => hasFiles(e) && setDragging(true)}
        onDragLeave={(e) => (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) || setDragging(false)}
        onDrop={(e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          setDragging(false)
          void addFiles([...e.dataTransfer!.files], "post")
        }}
        onPaste={(e) => {
          const files = [...(e.clipboardData?.files ?? [])]

          if (files.length === 0) return
          e.preventDefault()
          void addFiles(files, "post")
        }}
      >
        {/* Who gets it: the card's first row, on the text's 16px inset. */}
        <div class="px-4 pt-3 pb-1.5">
          <AccountPicker active={active()} selected={selectedChannels()} groups={targets()} onToggle={toggle} onToggleGroup={toggleGroup} onPicking={(picking) => setPickedCount(picking ? selectedChannels().length : null)} />
          {/* The group's text never lands on words already typed; with text in the draft it waits here as a choice. */}
          <Show when={offered()}>
            {(group) => (
              <p class="t-meta mt-1.5 flex flex-wrap items-center gap-x-3 text-muted-foreground" data-testid="group-starting-offer">
                <span class="wrap-anywhere">{group().name} has starting text.</span>
                <button class="link [@media(pointer:coarse)]:min-h-11" type="button" onClick={() => useStarting(group())}>Use group's starting text</button>
                <button class="underline [@media(pointer:coarse)]:min-h-11" type="button" onClick={() => setOffered(null)}>Dismiss</button>
              </p>
            )}
          </Show>
        </div>
        <CopyHeading
          channel={selectedChannels().find((c) => c.id === copyId())}
          custom={copyId() !== undefined && draft.overrides[copyId()!] !== undefined}
          channels={selectedChannels()}
          overrides={draft.overrides}
          mediaOverrides={draft.mediaOverrides}
          onCustomize={customize}
        >
          {/* A post row exists once saved, from here or before; a new draft gets one from its first autosave. */}
          <Show when={session.revision() !== null}>
            <ReviewPanel postId={id} open={reviewing()} onOpenChange={setReviewing} />
            <ActionMenu
              class="[@media(hover:none)]:size-11"
              label="Post actions"
              actions={[
                ...(narrow() ? [{ label: "Ask a client to approve…", onSelect: () => setReviewing(true) }] : []),
                { label: everywhere() ? "Delete everywhere" : "Delete post", destructive: true, onSelect: () => setDeleting(true) },
              ]}
            />
          </Show>
        </CopyHeading>
        <Show when={selectedChannels().length > 0}>
          <CopyTabs channels={selectedChannels()} copyId={copyId} onTab={editVersion} overrides={draft.overrides} mediaOverrides={draft.mediaOverrides} tiktok={draft.tiktok} xCommunity={draft.xCommunity} later={draft.later} />
        </Show>

        {/* The editor block (text and attached media) starts at 160px (200px from md up); the text grows with what is written and the media sits 12px under it, never pushed to the block's foot. */}
        <div class="min-h-[160px] md:min-h-[200px]">
        <div ref={(el) => (editor = el)} class="relative flex flex-col" role="tabpanel">
          <Show when={draft.thread.length > 0}>
            <span class="t-meta -mb-2 px-4 pt-3 font-medium text-muted-foreground">Part 1</span>
          </Show>
          <Show when={slashPresence.mounted()}>
            <SlashMenu
              open={!!slashMenu.state()}
              presenceRef={slashPresence.ref}
              field={props.composer.bodyInput()}
              caret={slashMenu.state()?.end ?? 0}
              options={slashMenu.options()}
              active={slashMenu.active()}
              multi={["to", "group"].includes(slashMenu.state()?.command ?? "")}
              onChoose={slashMenu.choose}
              onHover={slashMenu.hover}
            />
          </Show>
          <Show
            when={copyId()}
            keyed
            fallback={
              <textarea
                ref={setBodyInput}
                class={bodyClass}
                aria-label="Text"
                aria-autocomplete={slashMenu.state() ? "list" : undefined}
                aria-controls={slashMenu.state() ? "slash-menu" : undefined}
                aria-activedescendant={slashMenu.state() ? `slash-option-${slashMenu.active()}` : undefined}
                placeholder="What do you want to share?"
                value={draft.body}
                onInput={(e) => {
                  const value = e.currentTarget.value
                  setDraft((d) => void (d.body = value))
                  slashMenu.onInput(value, e.currentTarget.selectionStart)
                }}
                onKeyDown={shortcut}
                onBlur={slashMenu.close}
              />
            }
          >
            {(channelId) => (
              <ChannelCopy
                channel={selectedChannels().find((c) => c.id === channelId)!}
                draft={draft}
                onOverride={(text) => {
                  setOverride(channelId, text)

                  // Back on the shared text, the account's tab goes; TikTok and an X Community keep theirs for the settings.
                  if (text === null && !keepsTab(channelId)) editVersion("all")
                }}
                onXCommunity={(text) => setDraft((d) => void (text === "" ? delete d.xCommunity[channelId] : (d.xCommunity[channelId] = text)))}
                onTikTok={(patch) => setTikTok(channelId, patch)}
                onLater={(timing) => {
                  timeLater(channelId, timing)

                  if (timing === null && draft.overrides[channelId] === undefined && !keepsTab(channelId)) editVersion("all")
                }}
                onShareMedia={() => {
                  shareOwnMedia(channelId)

                  if (draft.overrides[channelId] === undefined && !keepsTab(channelId)) editVersion("all")
                }}
                onOwnMedia={(own) => {
                  useOwnMedia(channelId, own)

                  // Back on the shared media with no text of its own, the account's tab goes; TikTok and an X Community keep theirs for the settings.
                  if (!own && draft.overrides[channelId] === undefined && !keepsTab(channelId)) editVersion("all")
                }}
                onKeyDown={shortcut}
              />
            )}
          </Show>
        </div>
        <ThreadParts
          parts={draft.thread}
          onEdit={editPart}
          reads={readable(selectedChannels().map((c) => c.network))}
          onTime={timePart}
          onTimeRest={timeRest}
          leftOut={[...new Set(selectedChannels().filter((c) => !sendsParts(c.network)).map((c) => NETWORK_LABELS[c.network]))]}
          xLikesCost={xAccounts().length > 0 && draft.thread.some((part) => part.minLikes > 0 || part.minReplies > 0) ? X_WAIT_CENTS : null}
          onRemove={removePart}
          onAdd={addPart}
          onKeyDown={shortcut}
        />

        <Show when={issues().length > 0}>
          <ul class="t-meta space-y-1 px-4 pb-3 wrap-anywhere text-rust-ink" data-testid="issues">
            <For each={issues()}>
              {({ channels, issue }, i) => (
                <li>
                  {channels.map((c) => c.handle).join(", ")}: {issue}
                  {/* The fix leads: said once per account, on its first problem. */}
                  <For each={channels.filter((c) => mediaNeedOf(c, draft) && issues().findIndex((x) => x.channels.includes(c)) === i())}>
                    {(channel) => (
                      <>
                        {" "}<button class="link [@media(pointer:coarse)]:min-h-11" type="button" onClick={() => addMediaFor(channel.id)}>
                          {mediaNeedOf(channel, draft) === "video" ? "Add video" : "Add image or video"}{channels.length > 1 ? ` for ${channel.handle}` : ""}
                        </button>
                      </>
                    )}
                  </For>
                </li>
              )}
            </For>
          </ul>
        </Show>

        <Show when={picked()} keyed>
          {(p) => (
            <div class="px-4 pb-3">
              <MediaEditor picked={p} onUse={attach} onDiscard={() => setPicked(null)} />
            </div>
          )}
        </Show>
        <input
          ref={setFileInput}
          class="hidden"
          type="file"
          multiple
          accept={mediaFull() ? TEXT_ACCEPT : `${MEDIA_ACCEPT},${TEXT_ACCEPT}`}
          disabled={picked() !== null}
          onChange={(e) => void pickInput(e.currentTarget)}
        />
        <MediaRow
          media={listOf(draft)}
          label={copyId() !== undefined && draft.mediaOverrides[copyId()!] ? "Media for this account" : undefined}
          notes={draft.notes}
          attachedNotes={draft.attachedNotes}
          noteOpen={noteOpen}
          onNoteToggle={(id) => setNoteOpen(noteOpen() === id ? null : id)}
          onNoteEdit={editNote}
          onNoteRemove={removeNote}
          onNoteMove={moveNote}
          altOpen={altOpen}
          altIndex={altIndex}
          onToggleAlt={(assetId) => setAltOpen(altOpen() === assetId ? null : assetId)}
          onAlt={setAlt}
          onRetryDescribe={(assetId) => void retryDescribe(assetId)}
          onMove={move}
          onRemove={removeMedia}
          onDragAt={onDragAt}
          onDrop={onDrop}
          onNoteDragAt={onNoteDragAt}
          onNoteDrop={onNoteDrop}
        />
        </div>
        {/* A phone has no stage, so its canvas strip is the library of what was placed there; with nothing on the canvas the paperclip below is the one way to attach. */}
        <Show when={narrow() && draft.canvas.length > 0}>
          <div class="border-t border-rule px-3 py-2.5">
            <MediaStrip items={draft.canvas} files={files} notes={draft.notes} attachedNotes={draft.attachedNotes} onToggleNote={toggleNote} inPost={inPost} onToggle={togglePost} onRemove={removeItem} onFiles={addToStrip} />
          </div>
        </Show>

        {/* Only what belongs to the writing: attach on the left, what the networks have room for on the right. 7px left puts the icon button's glyph (9px in) on the text's 16px inset. */}
        <div class="border-t border-rule">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 pr-4 pl-[7px]">
            <Tooltip>
              <TooltipTrigger class={buttonVariants({ variant: "ghost", size: "icon", class: "[@media(pointer:coarse)]:size-11" })} type="button" aria-label="Attach media" disabled={picked() !== null} onClick={openFilePicker}>
                <Icon name="paperclip" />
              </TooltipTrigger>
              <TooltipContent>Attach media</TooltipContent>
            </Tooltip>
            <label class="t-control flex min-h-8 cursor-pointer items-center gap-2 whitespace-nowrap [@media(hover:none)]:min-h-11">
              <Switch aria-label="Shorten links" checked={draft.shortenLinks} onChange={(e) => setDraft((d) => void (d.shortenLinks = e.currentTarget.checked))} />
              Shorten links
            </label>
            <div class="ml-auto"><Counter channels={selectedChannels()} draft={draft} /></div>
          </div>
        </div>

        {/* What each short link in the sent text has drawn, once a copy has gone out. */}
        <Show when={shortLinks().length > 0}>
          <div class="border-t border-rule px-4 py-3" data-testid="short-links">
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

        {/* Delivery notes, above the send controls. The row's height does not depend on either, so a save landing does not move the page. */}
        <div class="t-meta border-t border-rule text-muted-foreground">
          <div class="flex min-h-11 flex-wrap items-center gap-x-2 py-1 pr-4 pl-2 md:min-h-12">
            <button
              class={buttonVariants({ variant: "ghost", class: "h-auto min-h-8 min-w-0 gap-1.5 py-1 pr-2.5 pl-3 text-left whitespace-normal [@media(hover:none)]:min-h-11" })}
              type="button"
              aria-expanded={detailsOpen() ? "true" : "false"}
              aria-controls="delivery-details"
              onClick={() => setDetailsOpen(!detailsOpen())}
            >
              Delivery details
              <Icon name="chevron" class={`size-4 text-muted-foreground transition-transform ${detailsOpen() ? "rotate-180" : ""}`} />
            </button>
            <Show when={xAccounts().length > 0}>
              <span class="tabular-nums" data-testid="x-cost-summary" title={X_COST_NOTE}>Estimated X cost: {xCost()}¢ per post</span>
            </Show>
            <Show when={narrow()}><span class="ml-auto">{saveState()}</span></Show>
            <Show when={!narrow() && session.revision() !== null}>
              <Button variant="ghost" class="ml-auto h-9" type="button" data-testid="review-open" onClick={() => setReviewing(true)}>Ask a client to approve…</Button>
            </Show>
          </div>
          {/* Rendered while closed too, so the per-account cost notes are in the page for tools that read them. */}
          <div id="delivery-details" class="space-y-1 px-4 pb-3" hidden={!detailsOpen()}>
            <For each={xAccounts()}>
              {(c) => (
                <p class="tabular-nums" data-testid="x-cost" title={X_COST_NOTE}>
                  Estimated X cost: {xCostCents(copyOf(draft, c.id), altCount(c.id))}¢ per post
                </p>
              )}
            </For>
            <p>Drafts save as you write.</p>
            <p class="[@media(hover:none)]:hidden">Type / for commands · Ctrl or Cmd + Enter {!timeChosen(draft.when, draft.at) ? "sends once a time is chosen" : draft.when === "now" ? "publishes" : "schedules"}.</p>
          </div>
        </div>

        {/* A window's send controls belong to the card: Save draft on the left, the time beside the primary action. They stay at the foot of the screen while the card is taller than it. A phone has its own bar. */}
        <Show when={!narrow()}>
          <div class="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-2 gap-y-2 rounded-b-card border-t border-rule bg-card px-4 py-3" data-testid="schedule-footer">
            {saveDraft()}
            {saveState()}
            <div class="ml-auto flex min-w-0 items-center gap-2">
              {whenField({ bare: true })}
              {publishButton({ class: "shrink-0" })}
            </div>
          </div>
        </Show>
      </div>

      <ActionError error={error()} refused={refused()} />
      <Show when={busy()}><p class="t-meta text-muted-foreground" role="status">{publishing() ? "Publishing…" : "Saving…"}</p></Show>
      {/* Copies PostJr cannot delete itself; "Delete everywhere" is refused until they are marked deleted. */}
      <Show when={markable().length > 0}>
        <div class="space-y-3 border-t border-rule pt-4">
          <For each={markable()} keyed={byId}>{(p) => <MarkDeleted publication={p()} />}</For>
        </div>
      </Show>
      <DeletePostDialog postId={id} everywhere={everywhere()} open={deleting()} onOpenChange={setDeleting} onDeleted={() => navigate("/agenda")} />

      <Show when={narrow()}>{whenField({})}</Show>

      {/* Last in the page's flow, so on a phone it sits right above the send bar. */}
      <Show when={narrow() && selectedChannels().length > 0}>
        <div>
          <button
            class={`t-meta flex h-11 w-full items-center justify-between gap-2 rounded-field border bg-card px-3 font-medium ${failing() > 0 ? "border-rust-line text-rust-ink" : "border-control"}`}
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
              onEdit={(channelId) => { editVersion(channelId); editor?.scrollIntoView({ block: "center" }) }}
              onAddMedia={addMediaFor}
              onShareMedia={shareOwnMedia}
              onTikTok={setTikTok}
            />
          </Show>
        </div>
      </Show>

      {/* A phone's send bar stays in reach at the foot of the screen, and steps aside while the keyboard is up: one row, Save draft and the primary action; the time is the field above the previews. The spacer takes the bar's measured height. */}
      <Show when={narrow()}>
        <div style={{ height: `${barHeight()}px` }} aria-hidden="true" />
        <div
          ref={(bar) => {
            const observer = new ResizeObserver(() => setBarHeight(bar.offsetHeight))
            observer.observe(bar)
            onCleanup(() => observer.disconnect())
          }}
          class={["fixed inset-x-0 bottom-0 z-20 flex items-center gap-2 border-t border-border bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]", typing() && "invisible"]}
          data-testid="send-bar"
        >
          {saveDraft()}
          {publishButton({ class: "min-w-0 flex-1" })}
        </div>
      </Show>
    </div>
  )
}
