import { LIMITS } from "@postjr/domain/api"
import { sendsParts } from "@postjr/domain/networks"
import type { JSX } from "@solidjs/web"
import { createEffect, createSignal, For, Show } from "solid-js"
import type { Draft } from "../../compose/draft.ts"
import type { Composer } from "../../compose/session.ts"
import { choiceOf, DEFAULT_LIKES, DEFAULT_REPLIES, REST_CHOICES, readable, RIGHT_AWAY, sameTiming, type Timing } from "../../compose/timing.ts"
import { channelName, delayLabel, NETWORK_LABELS } from "../../format.ts"
import { createPresence } from "../../ui/presence.ts"
import { Button } from "../../ui/button.tsx"
import { Input, inputClass } from "../../ui/input.tsx"
import { Switch } from "../../ui/switch.tsx"
import { Icon } from "../Icons.tsx"
import { Counter } from "./Counter.tsx"
import { GenerateImage } from "./GenerateImage.tsx"
import { MediaRow } from "./MediaRow.tsx"
import { bodyClass, PostCard } from "./PostCard.tsx"
import { SlashMenu } from "./SlashMenu.tsx"

/** A reply's field: the editor's text role, tucked under its "Reply N" line. */
const replyClass = "t-input block w-full resize-none bg-transparent px-4 pt-1 pb-3 outline-none [field-sizing:content] placeholder:text-faint"

/** The waits the menu offers, in minutes; any other number of minutes up to 7 days is "Custom". */
const PRESET_DELAYS: ReadonlyArray<number> = [0, 5, 15, 60, 180, 1440]

/** A count the first post must reach, typed in a small field. */
const CountField = (props: { readonly label: string; readonly value: number; readonly unit: string; readonly onChange: (count: number) => void }) => (
  <>
    <Input
      class="w-20! py-1 t-meta!"
      type="number"
      inputmode="numeric"
      min={1}
      max={LIMITS.partCount}
      step={1}
      aria-label={props.label}
      value={props.value}
      onInput={(e) => {
        const count = Math.round(e.currentTarget.valueAsNumber)

        if (Number.isFinite(count) && count >= 1) props.onChange(Math.min(count, LIMITS.partCount))
      }}
    />
    <span class="t-meta text-muted-foreground">{props.unit}</span>
  </>
)

/**
 * When this reply goes, drawn on the link between it and the post above: right away, after a wait, or once the first
 * post has some likes or replies (offered only where an account chosen can be read). A typed number stays in the
 * field even when it equals a preset, so it never changes under the cursor.
 */
const PartWhen = (props: { readonly number: number; readonly value: Timing; readonly reads: ReturnType<typeof readable>; readonly onChange: (timing: Timing) => void }) => {
  const [custom, setCustom] = createSignal(props.value.delayMinutes > 0 && !PRESET_DELAYS.includes(props.value.delayMinutes))
  const mode = () => (props.value.minLikes > 0 ? "likes" : props.value.minReplies > 0 ? "replies" : custom() ? "custom" : String(props.value.delayMinutes))

  return (
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="part-delay">
      {/* A quiet control on the thread line, its clock over the line like a stop: a bordered field here read as a form row squeezed between two cards. The sand ground hides the line behind it. */}
      <span class="relative inline-flex items-center rounded-field bg-background text-muted-foreground transition-colors duration-100 hover:bg-muted hover:text-foreground">
        <Icon name="clock" class="pointer-events-none absolute left-2" />
        <select
          class="t-meta cursor-pointer appearance-none bg-transparent py-1.5 pr-7 pl-8 [field-sizing:content] [@media(pointer:coarse)]:h-11"
          aria-label={`When to post reply ${props.number}`}
          value={mode()}
          onChange={(e) => {
            const choice = e.currentTarget.value

            setCustom(choice === "custom")

            if (choice === "likes") props.onChange({ ...RIGHT_AWAY, minLikes: DEFAULT_LIKES })
            else if (choice === "replies") props.onChange({ ...RIGHT_AWAY, minReplies: DEFAULT_REPLIES })
            else props.onChange({ ...RIGHT_AWAY, delayMinutes: choice === "custom" ? Math.max(props.value.delayMinutes, 30) : Number(choice) })
          }}
        >
          <For each={PRESET_DELAYS}>{(minutes) => <option value={String(minutes)}>{delayLabel(minutes)}</option>}</For>
          <option value="custom">Custom</option>
          <Show when={props.reads.likes || props.value.minLikes > 0}><option value="likes">When it reaches likes</option></Show>
          <Show when={props.reads.replies || props.value.minReplies > 0}><option value="replies">When it gets comments</option></Show>
        </select>
        <Icon name="chevron" class="pointer-events-none absolute right-2 size-3.5" />
      </span>
      <Show when={mode() === "custom"}>
        <Input
          class="w-20! py-1 t-meta!"
          type="number"
          inputmode="numeric"
          min={1}
          max={LIMITS.threadDelayMinutes}
          step={1}
          aria-label={`Minutes before reply ${props.number}`}
          value={props.value.delayMinutes}
          onInput={(e) => {
            const minutes = Math.round(e.currentTarget.valueAsNumber)

            if (Number.isFinite(minutes) && minutes >= 1) props.onChange({ ...RIGHT_AWAY, delayMinutes: Math.min(minutes, LIMITS.threadDelayMinutes) })
          }}
        />
        <span class="t-meta text-muted-foreground">min</span>
      </Show>
      <Show when={mode() === "likes"}>
        <CountField label={`Likes before reply ${props.number}`} value={props.value.minLikes} unit="likes" onChange={(minLikes) => props.onChange({ ...RIGHT_AWAY, minLikes })} />
      </Show>
      <Show when={mode() === "replies"}>
        <CountField label={`Comments before reply ${props.number}`} value={props.value.minReplies} unit="comments" onChange={(minReplies) => props.onChange({ ...RIGHT_AWAY, minReplies })} />
      </Show>
    </div>
  )
}

/** The post-wide choice under the replies: one way to send every reply, which each reply and each account can still change. */
const SendRest = (props: { readonly parts: Draft["thread"]; readonly reads: ReturnType<typeof readable>; readonly onChange: (timing: Timing) => void }) => {
  const choice = () => {
    const [first, ...rest] = props.parts

    return first && rest.every((part) => sameTiming(part, first)) ? choiceOf(first) : undefined
  }

  return (
    <label class="t-meta flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground" data-testid="send-rest">
      Send all replies
      <select
        class={[inputClass, "w-auto! py-1 t-meta! [@media(pointer:coarse)]:h-11"]}
        value={choice() ?? "set"}
        onChange={(e) => {
          const picked = REST_CHOICES.find((c) => c.key === e.currentTarget.value)

          if (picked) props.onChange(picked.timing)
        }}
      >
        <For each={REST_CHOICES.filter((c) => c.key !== "likes" || props.reads.likes || choice() === "likes")}>{(c) => <option value={c.key}>{c.label}</option>}</For>
        <Show when={choice() === undefined}><option value="set" disabled>Set one by one</option></Show>
      </select>
    </label>
  )
}

/**
 * The post and its replies: the first writing card, then one connected card per reply, each joined to the one above
 * by a line that carries the wait. Under the last card: Add reply, the choice for every reply, Shorten links.
 */
export const Thread = (props: {
  composer: Composer
  /** Any text of the post holds a link, so the switch is not on show while it can do nothing. */
  holdsLink: boolean
  /** The phone's canvas strip, drawn inside the first card under its media. */
  strip?: JSX.Element
}) => {
  const {
    draft, setDraft, selectedChannels, copyId, slashMenu, shortcut, setOverride, addPart, editPart, timePart, timeRest, removePart,
    listOf, noteOpen, setNoteOpen, altOpen, setAltOpen, altIndex, editNote, removeNote, moveNote, setAlt, edit, retry, retryDescribe, move, removeMedia,
    onDragAt, onDrop, onNoteDragAt, onNoteDrop, addFiles, openFilePicker, generate, dropping,
  } = props.composer

  const slashPresence = createPresence(() => !!slashMenu.state())
  const reads = () => readable(selectedChannels().map((c) => c.network))
  const repliers = () => selectedChannels().filter((c) => sendsParts(c.network))
  const leftOut = () => [...new Set(selectedChannels().filter((c) => !sendsParts(c.network)).map((c) => NETWORK_LABELS[c.network]))]
  const tabbed = () => selectedChannels().find((c) => c.id === copyId())

  // A reply added by the person takes the cursor; replies that were already there when the page opened do not.
  createEffect(
    () => draft.thread.length,
    (count, before) => {
      if (before !== undefined && count > before) document.getElementById(`thread-part-${count - 1}`)?.focus()
    },
  )

  const text = () => (
    <div class="relative flex flex-col" role="tabpanel">
      <Show when={slashPresence.mounted()}>
        <SlashMenu
          open={!!slashMenu.state()}
          presenceRef={slashPresence.ref}
          field={slashMenu.field()!}
          caret={slashMenu.state()?.end ?? 0}
          options={slashMenu.options()}
          active={slashMenu.active()}
          multi={["to", "group"].includes(slashMenu.state()?.command ?? "")}
          onChoose={slashMenu.choose}
          onHover={slashMenu.hover}
        />
      </Show>
      <Show
        when={tabbed()}
        keyed
        fallback={
          <textarea
            class={bodyClass}
            aria-label="Text"
            aria-autocomplete={slashMenu.state() ? "list" : undefined}
            aria-controls={slashMenu.state() ? "slash-menu" : undefined}
            aria-activedescendant={slashMenu.state() ? `slash-option-${slashMenu.active()}` : undefined}
            placeholder="What do you want to share? Type / for commands"
            value={draft.body}
            onInput={(e) => {
              const value = e.currentTarget.value
              setDraft((d) => void (d.body = value))
              slashMenu.onInput(e.currentTarget, 0)
            }}
            onKeyDown={shortcut}
            onBlur={slashMenu.close}
          />
        }
      >
        {(channel) => (
          <Show
            when={draft.overrides[channel.id] !== undefined}
            fallback={<p class="t-input min-h-[calc(2lh+1.75rem)] px-4 pt-4 pb-3 whitespace-pre-wrap text-muted-foreground">{draft.body || <span class="text-faint">Nothing yet</span>}</p>}
          >
            <textarea
              class={bodyClass}
              aria-label={`Text for ${channelName(channel)}`}
              value={draft.overrides[channel.id]}
              onInput={(e) => setOverride(channel.id, e.currentTarget.value)}
              onKeyDown={shortcut}
            />
          </Show>
        )}
      </Show>
    </div>
  )

  /** The media of one card; the post's also holds the notes, which belong to the post and not to a reply. */
  const media = (part: number) => (
    <MediaRow
      media={listOf(draft, part)}
      label={part > 0 ? `Media in reply ${part}` : copyId() !== undefined && draft.mediaOverrides[copyId()!] ? "Media for this account" : undefined}
      reply={part > 0 ? part : undefined}
      notes={part === 0 ? draft.notes : undefined}
      attachedNotes={part === 0 ? draft.attachedNotes : undefined}
      noteOpen={noteOpen}
      onNoteToggle={(id) => setNoteOpen(noteOpen() === id ? null : id)}
      onNoteEdit={editNote}
      onNoteRemove={removeNote}
      onNoteMove={moveNote}
      altOpen={altOpen}
      altIndex={() => altIndex(part)}
      onToggleAlt={(assetId) => setAltOpen(altOpen() === assetId ? null : assetId)}
      onAlt={(index, text) => setAlt(index, text, part)}
      onEdit={edit}
      onRetry={retry}
      onRetryDescribe={(assetId) => void retryDescribe(assetId)}
      onMove={(index, by) => move(index, by, part)}
      onRemove={(index) => removeMedia(index, part)}
      onDragAt={onDragAt}
      onDrop={onDrop}
      onNoteDragAt={onNoteDragAt}
      onNoteDrop={onNoteDrop}
    />
  )

  const over = (part: number) => {
    const target = dropping()

    return target !== null && target !== "canvas" && target.part === part
  }

  return (
    <div>
      <PostCard
        part={0}
        over={over(0)}
        attachLabel="Attach media"
        onAttach={() => openFilePicker(0)}
        onFiles={(files) => void addFiles(files, { part: 0 })}
        actions={<GenerateImage label="Generate image" onGenerate={(request) => generate(request, 0)} />}
        counter={<Counter channels={selectedChannels()} draft={draft} part={0} />}
      >
        {text()}
        {media(0)}
        {props.strip}
      </PostCard>
      <ol aria-label="Replies">
        <For each={draft.thread}>
          {(part, i) => (
            <li data-testid="thread-part">
              <div class="relative py-2 pl-3">
                <span class="absolute inset-y-0 left-[27px] w-0.5 bg-border" aria-hidden="true" />
                <PartWhen number={i() + 1} value={part} reads={reads()} onChange={(timing) => timePart(i(), timing)} />
              </div>
              <PostCard
                part={i() + 1}
                over={over(i() + 1)}
                attachLabel={`Attach media to reply ${i() + 1}`}
                onAttach={() => openFilePicker(i() + 1)}
                onFiles={(files) => void addFiles(files, { part: i() + 1 })}
                actions={<GenerateImage label={`Generate image for reply ${i() + 1}`} onGenerate={(request) => generate(request, i() + 1)} />}
                counter={<Counter channels={repliers()} draft={draft} part={i() + 1} />}
                header={
                  <div class="flex items-center justify-between pt-1.5 pr-1.5 pl-4">
                    <label class="t-meta font-medium text-muted-foreground" for={`thread-part-${i()}`}>Reply {i() + 1}</label>
                    <Button variant="ghost" size="icon" class="[@media(pointer:coarse)]:size-11" type="button" aria-label={`Remove reply ${i() + 1}`} onClick={() => removePart(i())}>
                      <Icon name="close" />
                    </Button>
                  </div>
                }
              >
                <textarea
                  id={`thread-part-${i()}`}
                  class={replyClass}
                  placeholder="Write a reply"
                  value={part.body}
                  onInput={(e) => {
                    editPart(i(), e.currentTarget.value)
                    slashMenu.onInput(e.currentTarget, i() + 1)
                  }}
                  onKeyDown={shortcut}
                  onBlur={slashMenu.close}
                />
                {media(i() + 1)}
              </PostCard>
            </li>
          )}
        </For>
      </ol>
      <div class="t-control flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pt-2">
        <Show when={draft.thread.length < LIMITS.threadParts}>
          <Button variant="ghost" class="-ml-3.5 shrink-0 gap-1.5 [@media(pointer:coarse)]:h-11" type="button" onClick={addPart}>
            <Icon name="plus" />
            Add reply
          </Button>
        </Show>
        <Show when={draft.thread.length > 1}>
          <SendRest parts={draft.thread} reads={reads()} onChange={timeRest} />
        </Show>
        <Show when={draft.shortenLinks || props.holdsLink}>
          <label class="flex min-h-8 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap [@media(hover:none)]:min-h-11">
            <Switch aria-label="Shorten links" checked={draft.shortenLinks} onChange={(e) => setDraft((d) => void (d.shortenLinks = e.currentTarget.checked))} />
            Shorten links
          </label>
        </Show>
      </div>
      <Show when={draft.thread.length > 0}>
        <Show when={draft.thread.some((part) => part.minLikes > 0 || part.minReplies > 0)}>
          <p class="t-meta px-4 pt-1 text-muted-foreground" data-testid="count-wait-note">
            PostJr checks the first post's counts often at first (after 2 minutes, 5, 15, 30, then every hour or so) and stops after 7 days. It does not send the reply if the count is not reached.
          </p>
        </Show>
        <Show when={leftOut().length > 0}>
          <p class="t-meta px-4 pt-1 text-muted-foreground" data-testid="parts-left-out">{leftOut().join(" and ")} cannot take replies. Only the first post goes there.</p>
        </Show>
      </Show>
    </div>
  )
}
