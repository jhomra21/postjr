
import type { Network } from "@j-post/domain/networks"
import { xCostCents } from "@j-post/domain/text"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { AccountPicker } from "../AccountPicker.tsx"
import { MediaStrip } from "../canvas/MediaStrip.tsx"
import { ActionMenu } from "../ActionMenu.tsx"
import { DeletePostDialog } from "../DeletePost.tsx"
import { bodyClass, ChannelCopy, CopyHeading, CopyTabs } from "./CopyTabs.tsx"
import { MediaRow } from "./MediaRow.tsx"
import { SlashMenu } from "./SlashMenu.tsx"
import { Icon } from "../Icons.tsx"
import { AccountMark } from "../Marks.tsx"
import { MediaEditor } from "../MediaEditor.tsx"
import { PreviewColumn } from "../previews/PreviewColumn.tsx"
import { PublishButton, WhenField } from "../PublishButton.tsx"
import { ReviewPanel } from "../ReviewPanel.tsx"
import { byId, MarkDeleted } from "../PublicationItem.tsx"
import { tiktokDraft } from "../TikTokSettings.tsx"
import { AUTOSAVE_LABELS } from "../../compose/autosave.ts"
import { copyOf, timeChosen } from "../../compose/draft.ts"
import { overBy, statusOf } from "../../compose/preview-status.ts"
import { NETWORK_LABELS } from "../../format.ts"
import { Button, buttonVariants } from "../../ui/button.tsx"
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx"
import { createPresence } from "../../ui/presence.ts"
import type { Composer as ComposerSession } from "../../compose/session.ts"

const MEDIA_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
const TEXT_ACCEPT = "text/plain,text/markdown,.txt,.md"

/** Same figures as the X entry in AddAccount's notes. */
const X_COST_NOTE = "Each post spends this J-Post's X API credits: about 1.5¢, or 20¢ with a link."

export const Composer = (props: {
  composer: ComposerSession
  /** Shows the canvas media strip in the card: where the stage is not on screen to hold those items. */
  strip: boolean
  /** In Write view the card takes the column's height; docked over the canvas it stays as tall as its content. */
  fill: boolean
}) => {
  const {
    editNote, toggleNote, removeNote, moveNote, id, navigate, draft, setDraft, files, error, busy, publishing,
    picked, setPicked, setTab, altOpen, setAltOpen, noteOpen, setNoteOpen, dragging, setDragging, dropping,
    narrow, selectedChannels, copyId, mediaFull, altIndex, networks, room, blocked, toggle, toggleGroup,
    pickInput, attach, save, session, addFiles, retryDescribe, removeItem, addToStrip, inPost, togglePost, setOverride,
    slashMenu, shortcut, issues, holdup, hasFiles, everywhere, markable, deleting, setDeleting, active,
    targets, move, onDragAt, onDrop, onNoteDragAt, onNoteDrop, setBodyInput, setFileInput,
    openFilePicker, keyboard,
  } = props.composer

  /** The editor's panel; a phone scrolls back up to it from a preview. */
  let editor: HTMLDivElement | undefined

  /** Switches the editor to one account's text ("all" is the shared text); the previews' "Edit this version" and the tabs use it. */
  const editVersion = (id: string) => {
    slashMenu.close()
    setTab(id)
  }

  const slashPresence = createPresence(() => !!slashMenu.state())
  /** The phone's previews sit behind one disclosure, so the editor and the publish button stay in the first screens. */
  const [previewsOpen, setPreviewsOpen] = createSignal(false)
  /** The phone's send bar, measured: the spacer under the page is as tall as the bar is. */
  const [barHeight, setBarHeight] = createSignal(0)

  /** A phone's tool row shows one counter, behind which the rest open. */
  const [countsOpen, setCountsOpen] = createSignal(false)
  /** Delivery details are one summary line that opens what X will cost and the shortcuts. */
  const [detailsOpen, setDetailsOpen] = createSignal(false)
  const xAccounts = () => selectedChannels().filter((c) => c.network === "x")
  const altCount = () => draft.media.filter((m) => m.alt.trim()).length

  /** Starts an own copy of the shared text for one account and opens its tab. */
  const customize = (channelId: string) => {
    if (draft.overrides[channelId] === undefined) setOverride(channelId, draft.body)
    editVersion(channelId)
  }

  /** The network the tab edits, or on All accounts the one with the least room left. */
  const leadNetwork = () => {
    const tab = selectedChannels().find((c) => c.id === copyId())

    return tab?.network ?? networks().reduce<Network | undefined>((best, n) => (best === undefined || room(n) < room(best) ? n : best), undefined)
  }

  const roomText = (network: Network) => (room(network) < 0 ? `${-room(network)} over` : `${room(network)} left`)

  /** Versions that cannot be sent as they are; the disclosure says so while closed. */
  const failing = () => selectedChannels().filter((c) => statusOf(c, draft)?.level === "error").length

  let openWhen: (() => void) | undefined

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
      onChooseTime={() => openWhen?.()}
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
      {/* Who gets it. Post actions sit here, away from the buttons that send. */}
      <div class="flex items-start gap-2">
        <div class="min-w-0 flex-1">
          <AccountPicker active={active()} selected={selectedChannels()} groups={targets()} onToggle={toggle} onToggleGroup={toggleGroup} compact={narrow()} />
        </div>
        {/* A post row exists once saved, from here or before; a new draft gets one from its first autosave. */}
        <Show when={session.revision() !== null}>
          <ActionMenu class="[@media(hover:none)]:size-11" label="Post actions" actions={[{ label: everywhere() ? "Delete everywhere" : "Delete post", destructive: true, onSelect: () => setDeleting(true) }]} />
        </Show>
      </div>

      <div
        class={[
          "flex flex-col rounded-card border bg-card shadow-[0_1px_2px_rgba(31,42,55,.05),0_8px_24px_rgba(31,42,55,.06)] has-[textarea:focus-visible]:border-ring",
          props.fill && "md:min-h-[calc(100dvh-14rem)]",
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
        <Show when={selectedChannels().length > 0}>
          <CopyHeading
            channel={selectedChannels().find((c) => c.id === copyId())}
            custom={copyId() !== undefined && draft.overrides[copyId()!] !== undefined}
            channels={selectedChannels()}
            overrides={draft.overrides}
            onCustomize={customize}
          />
          <CopyTabs channels={selectedChannels()} copyId={copyId} onTab={editVersion} overrides={draft.overrides} tiktok={draft.tiktok} />
        </Show>

        {/* The text has a floor (160px, 280px from md up), grows with what is written, and in a window takes the column's spare height so Save draft and Schedule sit at its foot; attached media follows it. */}
        <div ref={(el) => (editor = el)} class={["relative flex flex-1 flex-col", props.fill && "md:min-h-[280px]"]} role="tabpanel">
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

                  // Back on the shared text, the account's tab goes; TikTok keeps its own for the settings.
                  if (text === null && selectedChannels().find((c) => c.id === channelId)?.network !== "tiktok") editVersion("all")
                }}
                onTikTok={(patch) => setDraft((d) => void (d.tiktok[channelId] = { ...(d.tiktok[channelId] ?? tiktokDraft()), ...patch }))}
                onKeyDown={shortcut}
              />
            )}
          </Show>
        </div>

        <Show when={issues().length > 0}>
          <ul class="t-meta space-y-1 px-4 pb-3 wrap-anywhere text-rust-ink" data-testid="issues">
            <For each={issues()}>{({ handle, issue }) => <li>{handle}: {issue}</li>}</For>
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
          media={draft.media}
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
          onAlt={(index, text) => setDraft((d) => void (d.media[index]!.alt = text))}
          onRetryDescribe={(assetId) => void retryDescribe(assetId)}
          onMove={move}
          onRemove={(index) => setDraft((d) => void d.media.splice(index, 1))}
          onDragAt={onDragAt}
          onDrop={onDrop}
          onNoteDragAt={onNoteDragAt}
          onNoteDrop={onNoteDrop}
        />
        {/* A phone's canvas strip is the library of what was placed on the stage; with nothing on the canvas the paperclip below is the one way to attach. */}
        <Show when={props.strip && (!narrow() || draft.canvas.length > 0)}>
          <div class="border-t border-rule px-3 py-2.5">
            <MediaStrip items={draft.canvas} files={files} notes={draft.notes} attachedNotes={draft.attachedNotes} onToggleNote={toggleNote} inPost={inPost} onToggle={togglePost} onRemove={removeItem} onFiles={addToStrip} />
          </div>
        </Show>

        {/* Only what belongs to the writing: attach on the left, what the networks have room for on the right. 7px left puts the icon button's glyph (9px in) on the text's 16px inset. A phone shows one counter, with the others behind it. */}
        <div class="mt-auto border-t border-rule">
          <div class="flex items-center gap-x-3 py-1.5 pr-4 pl-[7px] md:flex-wrap md:gap-y-1">
            <Tooltip>
              <TooltipTrigger class={buttonVariants({ variant: "ghost", size: "icon", class: "[@media(pointer:coarse)]:size-11" })} type="button" aria-label="Attach media" disabled={picked() !== null} onClick={openFilePicker}>
                <Icon name="paperclip" />
              </TooltipTrigger>
              <TooltipContent>Attach media</TooltipContent>
            </Tooltip>
            <Show
              when={narrow()}
              fallback={
                <div class="t-meta ml-auto flex flex-wrap items-center justify-end gap-x-3.5 gap-y-1">
                  <For each={networks()}>
                    {(network) => (
                      <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <AccountMark network={network} size={14} />
                        <span class="text-muted-foreground">{NETWORK_LABELS[network]}</span>
                        <span class={room(network) < 0 ? "font-semibold text-rust-ink" : "tabular-nums"} data-testid="counter" data-network={network}>{roomText(network)}</span>
                      </span>
                    )}
                  </For>
                </div>
              }
            >
              <Show when={leadNetwork()}>
                {(network) => (
                  <button
                    class="t-meta -mr-2 ml-auto inline-flex h-11 min-w-0 items-center gap-1.5 rounded-field px-2 whitespace-nowrap"
                    type="button"
                    aria-expanded={countsOpen() ? "true" : "false"}
                    aria-controls="network-counts"
                    onClick={() => setCountsOpen(!countsOpen())}
                  >
                    <AccountMark network={network()} size={14} />
                    <span class="text-muted-foreground">{NETWORK_LABELS[network()]} limit ·</span>
                    <span class={`tabular-nums whitespace-nowrap ${room(network()) < 0 ? "font-semibold text-rust-ink" : ""}`} data-testid="counter" data-network={network()}>{roomText(network())}</span>
                    <Icon name="chevron" class={`size-4 shrink-0 text-muted-foreground transition-transform ${countsOpen() ? "rotate-180" : ""}`} />
                  </button>
                )}
              </Show>
            </Show>
          </div>
          <Show when={narrow() && countsOpen()}>
            <ul id="network-counts" class="t-meta flex flex-wrap gap-x-4 gap-y-1 px-4 pb-3" aria-label="Room left by network">
              <For each={networks()}>
                {(network) => (
                  <li class="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <AccountMark network={network} size={14} />
                    <span class="text-muted-foreground">{NETWORK_LABELS[network]}</span>
                    <span class={`tabular-nums whitespace-nowrap ${room(network) < 0 ? "font-semibold text-rust-ink" : ""}`}>{roomText(network)}</span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>

        {/* Delivery notes and the review link, above the send controls. The row's height does not depend on either, so a save landing does not move the page. */}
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
            <Show when={session.revision() !== null}><ReviewPanel postId={id} /></Show>
            <Show when={narrow()}><span class="ml-auto">{saveState()}</span></Show>
          </div>
          {/* Rendered while closed too, so the cost note is in the page for tools that read it. */}
          <div id="delivery-details" class="space-y-1 px-4 pb-3" hidden={!detailsOpen()}>
            <For each={xAccounts()}>
              {(c) => (
                <p class="tabular-nums" data-testid="x-cost" title={X_COST_NOTE}>
                  Estimated X cost: {xCostCents(copyOf(draft, c.id), altCount())}¢ per post
                </p>
              )}
            </For>
            <p>Drafts save as you write.</p>
            <p class="[@media(hover:none)]:hidden">Type / for commands · Ctrl or Cmd + Enter {!timeChosen(draft.when, draft.at) ? "sends once a time is chosen" : draft.when === "now" ? "publishes" : "schedules"}.</p>
          </div>
        </div>

        {/* A window's send controls belong to the card: Save draft on the left, the time beside the primary action. A phone has its own bar. */}
        <Show when={!narrow()}>
          <div class="flex items-center gap-2 border-t border-rule px-4 py-3" data-testid="schedule-footer">
            {saveDraft()}
            {saveState()}
            <div class="ml-auto flex min-w-0 items-center gap-2">
              {whenField({ bare: true })}
              {publishButton({ class: "shrink-0" })}
            </div>
          </div>
        </Show>
      </div>

      <Show when={error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
      <Show when={busy()}><p class="t-meta text-muted-foreground" role="status">{publishing() ? "Publishing…" : "Saving…"}</p></Show>
      {/* Copies J-Post cannot delete itself; "Delete everywhere" is refused until they are marked deleted. */}
      <Show when={markable().length > 0}>
        <div class="space-y-3 border-t border-rule pt-4">
          <For each={markable()} keyed={byId}>{(p) => <MarkDeleted publication={p()} />}</For>
        </div>
      </Show>
      <DeletePostDialog postId={id} everywhere={everywhere()} open={deleting()} onOpenChange={setDeleting} onDeleted={() => navigate("/agenda")} />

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
              phone
              channels={selectedChannels()}
              draft={draft}
              copyId={copyId}
              onText={setOverride}
              onEdit={(channelId) => { editVersion(channelId); editor?.scrollIntoView({ block: "center" }) }}
            />
          </Show>
        </div>
      </Show>

      {/* A phone's send bar stays in reach and rides above the keyboard: the time on a row of its own, so it never truncates, then Save draft and the primary action. The spacer takes the bar's measured height. */}
      <Show when={narrow()}>
        <div style={{ height: `${barHeight()}px` }} aria-hidden="true" />
        <div
          ref={(bar) => {
            const observer = new ResizeObserver(() => setBarHeight(bar.offsetHeight))
            observer.observe(bar)
            onCleanup(() => observer.disconnect())
          }}
          class="fixed inset-x-0 z-20 flex flex-col gap-2 border-t border-border bg-card/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur"
          style={{ bottom: `${keyboard()}px` }}
          data-testid="send-bar"
        >
          {whenField({ bare: true, block: true, class: "w-full" })}
          <div class="flex items-center gap-2">
            {saveDraft()}
            {publishButton({ class: "min-w-0 flex-1" })}
          </div>
        </div>
      </Show>
    </div>
  )
}
