
import { xCostCents } from "@j-post/domain/text"
import { createSignal, For, Show } from "solid-js"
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
import { NETWORK_LABELS, zoneLabel } from "../../format.ts"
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
  /** Write mode on a desktop: the card keeps a height that matches the previews beside it, instead of the docked editor's own. */
  tall: boolean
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

  /** The tab's account, or the first chosen: who the disclosure names. */
  const edited = () => selectedChannels().find((c) => c.id === copyId()) ?? selectedChannels()[0]

  /** Versions that cannot be sent as they are; the disclosure says so while closed. */
  const failing = () => selectedChannels().filter((c) => statusOf(c, draft)?.level === "error").length

  let openWhen: (() => void) | undefined

  const whenField = (extra: { bare?: boolean; class?: string }) => (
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
    <Button variant="ghost" class="[@media(hover:none)]:h-11" type="button" disabled={busy()} onClick={() => void save(false)}>
      Save draft
    </Button>
  )

  return (
    <div class="mx-auto max-w-[680px] space-y-3 md:pointer-events-auto">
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
          "flex flex-col rounded-2xl border bg-card shadow-[0_1px_2px_rgba(31,42,55,.05),0_8px_24px_rgba(31,42,55,.06)] has-[textarea:focus-visible]:border-ring",
          props.tall ? "md:min-h-[max(26rem,calc(100dvh-17rem))]" : "",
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
          <CopyTabs channels={selectedChannels()} copyId={copyId} onTab={editVersion} overrides={draft.overrides} tiktok={draft.tiktok} />
        </Show>

        {/* The text takes the card's spare height until media is attached; then the media follows the text and the spare height sits above the tools row. */}
        <div ref={(el) => (editor = el)} class={["relative flex flex-col", draft.media.length === 0 && "flex-1"]} role="tabpanel">
          <Show when={selectedChannels().length > 0}>
            <CopyHeading channel={selectedChannels().find((c) => c.id === copyId())} custom={copyId() !== undefined && draft.overrides[copyId()!] !== undefined} />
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
                onOverride={(text) => setOverride(channelId, text)}
                onTikTok={(patch) => setDraft((d) => void (d.tiktok[channelId] = { ...(d.tiktok[channelId] ?? tiktokDraft()), ...patch }))}
                onKeyDown={shortcut}
              />
            )}
          </Show>
        </div>

        <Show when={issues().length > 0}>
          <ul class="space-y-1 px-4 pb-3 text-sm wrap-anywhere text-rust-ink" data-testid="issues">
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
        <Show when={props.strip}>
          <div class="border-t border-rule px-3 py-2.5">
            <MediaStrip items={draft.canvas} files={files} notes={draft.notes} attachedNotes={draft.attachedNotes} onToggleNote={toggleNote} inPost={inPost} onToggle={togglePost} onRemove={removeItem} onFiles={addToStrip} />
          </div>
        </Show>

        {/* Only what belongs to the writing: attach on the left, what each network has room for on the right. 7px left puts the icon button's glyph (9px in) on the text's 16px inset. */}
        <div class="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule py-1.5 pr-4 pl-[7px]">
          <Tooltip>
            <TooltipTrigger class={buttonVariants({ variant: "ghost", size: "icon" })} type="button" aria-label="Attach media" disabled={picked() !== null} onClick={openFilePicker}>
              <Icon name="paperclip" />
            </TooltipTrigger>
            <TooltipContent>Attach media</TooltipContent>
          </Tooltip>
          <div class="ml-auto flex flex-wrap items-center justify-end gap-x-3.5 gap-y-1 text-[13px]">
            <For each={networks()}>
              {(network) => (
                <span class="inline-flex items-center gap-1.5">
                  <AccountMark network={network} size={14} />
                  <span class="text-muted-foreground">{NETWORK_LABELS[network]}</span>
                  <span class={room(network) < 0 ? "font-semibold text-rust-ink" : "tabular-nums"} data-testid="counter" data-network={network}>
                    {room(network) < 0 ? `${-room(network)} over` : `${room(network)} left`}
                  </span>
                </span>
              )}
            </For>
          </div>
        </div>
      </div>

      <details class="group text-[13px] text-muted-foreground">
        <summary class="inline-flex h-7 cursor-pointer list-none items-center gap-1 rounded-full px-2 hover:text-foreground [&::-webkit-details-marker]:hidden [@media(pointer:coarse)]:h-11">
          Delivery details
          <Icon name="chevron" class="size-3 transition-transform group-open:rotate-180" />
        </summary>
        <div class="space-y-1 px-2 pt-1 pb-2">
          <For each={selectedChannels().filter((c) => c.network === "x")}>
            {(c) => (
              <p class="tabular-nums" data-testid="x-cost" title={X_COST_NOTE}>
                Posting to X costs about {xCostCents(copyOf(draft, c.id), draft.media.filter((m) => m.alt.trim()).length)}¢
              </p>
            )}
          </For>
          <p>Times are in {zoneLabel()}. Drafts save as you write.</p>
          <p class="[@media(hover:none)]:hidden">Type / for commands · Ctrl or Cmd + Enter {!timeChosen(draft.when, draft.at) ? "sends once a time is chosen" : draft.when === "now" ? "publishes" : "schedules"}.</p>
        </div>
      </details>

      {/* A window keeps the send controls under the card: the time beside the primary action, the rest quiet on the left. */}
      <Show when={!narrow()}>
        <div class={["flex flex-wrap items-center gap-x-2 gap-y-2 border-t border-rule py-3", props.tall ? "md:sticky md:bottom-0 md:z-10 md:bg-background/95 md:backdrop-blur" : ""]} data-testid="schedule-footer">
          <Show when={session.state() !== "idle"}>
            <span class="text-[13px] text-muted-foreground" data-testid="save-state" data-state={session.state()}>{AUTOSAVE_LABELS[session.state()]}</span>
          </Show>
          <Show when={session.revision() !== null}><ReviewPanel postId={id} /></Show>
          {saveDraft()}
          <div class="ml-auto flex items-center gap-3">
            {whenField({})}
            {publishButton()}
          </div>
        </div>
      </Show>

      <Show when={narrow()}>
        <div class="flex items-center gap-2">
          <Show when={session.state() !== "idle"}>
            <span class="text-[13px] text-muted-foreground" data-testid="save-state" data-state={session.state()}>{AUTOSAVE_LABELS[session.state()]}</span>
          </Show>
          <span class="ml-auto"><Show when={session.revision() !== null}><ReviewPanel postId={id} /></Show></span>
        </div>
      </Show>

      <Show when={narrow() && selectedChannels().length > 0}>
        <div>
          <button
            class={`flex h-11 w-full items-center justify-between gap-2 rounded-field border bg-card px-3 text-sm font-medium ${failing() > 0 ? "border-rust-line text-rust-ink" : "border-control"}`}
            type="button"
            aria-expanded={previewsOpen() ? "true" : "false"}
            aria-controls="phone-previews"
            onClick={() => setPreviewsOpen(!previewsOpen())}
          >
            <span class="min-w-0 truncate">
              {failing() > 0 ? `Preview · ${failing()} ${selectedChannels().every((c) => statusOf(c, draft)?.level !== "error" || overBy(c, draft) > 0) ? "over limit" : "to fix"}` : `Preview · ${edited()?.handle}${selectedChannels().length > 1 ? ` +${selectedChannels().length - 1}` : ""}`}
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

      <Show when={error()}>{(message) => <p class="text-sm text-rust-ink" role="alert">{message()}</p>}</Show>
      <Show when={busy()}><p class="text-sm text-muted-foreground" role="status">{publishing() ? "Publishing…" : "Saving…"}</p></Show>
      {/* Copies J-Post cannot delete itself; "Delete everywhere" is refused until they are marked deleted. */}
      <Show when={markable().length > 0}>
        <div class="space-y-3 border-t border-rule pt-4">
          <For each={markable()} keyed={byId}>{(p) => <MarkDeleted publication={p()} />}</For>
        </div>
      </Show>
      <DeletePostDialog postId={id} everywhere={everywhere()} open={deleting()} onOpenChange={setDeleting} onDeleted={() => navigate("/agenda")} />

      {/* A phone's send bar stays in reach; the spacer is as tall as it, and it rides above the keyboard. */}
      <Show when={narrow()}>
        <div class="h-[calc(4.25rem+env(safe-area-inset-bottom))]" aria-hidden="true" />
        <div
          class="fixed inset-x-0 z-20 flex items-center gap-2 border-t border-border bg-card/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur"
          style={{ bottom: `${keyboard()}px` }}
          data-testid="send-bar"
        >
          {saveDraft()}
          {whenField({ bare: true, class: "flex-1" })}
          {publishButton({ class: "shrink-0" })}
        </div>
      </Show>
    </div>
  )
}
