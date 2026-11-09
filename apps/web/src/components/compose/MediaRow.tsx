import { createEffect, For, onCleanup, Show } from "solid-js"
import type { Note } from "@j-post/domain/api"
import { attachItemDrag } from "../../canvas/gestures.ts"
import type { DraftMedia } from "../../compose/draft.ts"
import { buttonVariants } from "../../ui/button.tsx"
import { Textarea } from "../../ui/textarea.tsx"
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx"

/** An attachment in the media row: a click opens its alt text, a drag carries it to the canvas. */
const Thumbnail = (props: {
  item: DraftMedia
  index: number
  open: boolean
  onToggle: () => void
  /** Where the pointer is while the thumbnail is dragged; null once it lifts. */
  onDragAt: (e: PointerEvent | null) => void
  onDrop: (e: PointerEvent) => void
}) => {
  let el!: HTMLButtonElement
  createEffect(() => undefined, () => {
    onCleanup(attachItemDrag(el, {
      onStart: () => {},
      onMove: (_dx, _dy, e) => props.onDragAt(e),
      onEnd: (dragged, e) => {
        props.onDragAt(null)

        if (dragged) props.onDrop(e)
      },
    }))
  })

  return (
    <li>
      <button
        ref={(node) => (el = node)}
        class="relative block size-16 touch-none overflow-hidden rounded-field border border-border bg-background"
        type="button"
        aria-pressed={props.open ? "true" : "false"}
        aria-label={`Describe ${props.item.kind} ${props.index + 1}`}
        onClick={() => props.onToggle()}
      >
        <Show when={props.item.kind === "video"} fallback={<img src={props.item.url} alt="" draggable="false" class="size-full object-cover" />}>
          <video src={props.item.url} preload="metadata" muted class="size-full object-cover" />
        </Show>
        <span class={`absolute bottom-1 left-1 rounded px-1 text-[10px] leading-4 font-semibold ${props.item.alt.trim() ? "bg-sea-soft text-primary" : "bg-ochre-soft text-ochre-ink"}`}>ALT</span>
      </button>
    </li>
  )
}

/** The post's attachments as thumbnails, and the alt-text editor of the one that is open. */
export const MediaRow = (props: {
  media: ReadonlyArray<DraftMedia>
  notes?: ReadonlyArray<typeof Note.Type>
  attachedNotes?: ReadonlyArray<string>
  onNoteRemove?: (id: string) => void
  onNoteMove?: (id: string, by: number) => void
  onNoteDragAt?: (note: typeof Note.Type, e: PointerEvent | null) => void
  onNoteDrop?: (note: typeof Note.Type, e: PointerEvent) => void
  /** The attachment whose alt text is open for editing. */
  altOpen: () => string | null
  /** Where the open attachment sits in `media`; -1 when none is open. */
  altIndex: () => number
  onToggleAlt: (assetId: string) => void
  onAlt: (index: number, text: string) => void
  onMove: (index: number, by: number) => void
  onRemove: (index: number) => void
  onDragAt: (item: DraftMedia, e: PointerEvent | null) => void
  onDrop: (item: DraftMedia, e: PointerEvent) => void
}) => (
  <>
    <Show when={props.media.length > 0}>
      <ul class="mx-2 flex flex-wrap items-center gap-2 px-2 pb-3 pt-1" aria-label="Media in the post">
        <For each={props.media}>
          {(item, index) => (
            <Thumbnail
              item={item}
              index={index()}
              open={props.altOpen() === item.assetId}
              onToggle={() => props.onToggleAlt(item.assetId)}
              onDragAt={(e) => props.onDragAt(item, e)}
              onDrop={(e) => props.onDrop(item, e)}
            />
          )}
        </For>
      </ul>
    </Show>
    <Show when={(props.notes?.length ?? 0) > 0}>
      <ul class="mx-2 flex flex-wrap items-center gap-2 px-2 pb-3 pt-1" aria-label="Notes in the post">
        <For each={(props.attachedNotes ?? []).map((id) => props.notes?.find((note) => note.id === id)).filter((note) => note !== undefined)}>
          {(note, index) => <NoteTile note={note} index={index()} onDragAt={(e) => props.onNoteDragAt?.(note, e)} onDrop={(e) => props.onNoteDrop?.(note, e)}
            onRemove={() => props.onNoteRemove?.(note.id)} onEarlier={() => props.onNoteMove?.(note.id, -1)} onLater={() => props.onNoteMove?.(note.id, 1)} isFirst={index() === 0} isLast={index() === (props.attachedNotes?.length ?? 1) - 1} />}
        </For>
      </ul>
    </Show>
    <Show when={props.media[props.altIndex()]}>
      {(item) => (
        <div class="mx-4 mb-3 flex gap-2 rounded-field bg-background p-2">
          <div class="flex-1">
            <label class="sr-only" for={`alt-${item().assetId}`}>Alt text</label>
            <Textarea
              id={`alt-${item().assetId}`}
              class="min-h-16"
              placeholder={item().describing ? "Writing a description…" : `Describe the ${item().kind} for people who cannot see it`}
              value={item().alt}
              onInput={(e) => props.onAlt(props.altIndex(), e.currentTarget.value)}
            />
          </div>
          <div class="flex flex-col gap-1">
            <Tooltip>
              <TooltipTrigger class={buttonVariants({ variant: "secondary", size: "icon-sm" })} type="button" aria-label="Move earlier" disabled={props.altIndex() === 0} onClick={() => props.onMove(props.altIndex(), -1)}>↑</TooltipTrigger>
              <TooltipContent>Move earlier</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger class={buttonVariants({ variant: "secondary", size: "icon-sm" })} type="button" aria-label="Move later" disabled={props.altIndex() === props.media.length - 1} onClick={() => props.onMove(props.altIndex(), 1)}>↓</TooltipTrigger>
              <TooltipContent>Move later</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger class={buttonVariants({ variant: "destructive", size: "icon-sm" })} type="button" aria-label={`Remove ${item().kind}`} onClick={() => props.onRemove(props.altIndex())}>✕</TooltipTrigger>
              <TooltipContent>Remove {item().kind}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      )}
    </Show>
  </>
)

const NoteTile = (props: { note: typeof Note.Type; index: number; isFirst: boolean; isLast: boolean; onDragAt: (e: PointerEvent | null) => void; onDrop: (e: PointerEvent) => void; onRemove: () => void; onEarlier: () => void; onLater: () => void }) => {
  let el!: HTMLDivElement
  createEffect(() => undefined, () => onCleanup(attachItemDrag(el, {
    onStart: () => {},
    onMove: (_x, _y, e) => props.onDragAt(e),
    onEnd: (dragged, e) => { props.onDragAt(null);

 if (dragged) props.onDrop(e) },
  })))

  return <li><div ref={(node) => (el = node)} class="relative flex size-16 touch-none flex-col items-center justify-center overflow-hidden rounded-field border border-border bg-background p-1" title={props.note.name} data-testid="note-tile">
    <span class="text-xl" aria-hidden="true">▤</span><span class="text-[9px] font-bold">{/\.md$/i.test(props.note.name) ? "MD" : "TXT"}</span><span class="max-w-full truncate text-[9px]">{props.note.name}</span>
    <button class="absolute right-0 top-0 size-5 rounded-full bg-card text-xs" type="button" aria-label={`Remove ${props.note.name}`} onClick={props.onRemove}>×</button>
    <button class="absolute left-0 top-0 size-5 text-xs" type="button" aria-label={`Move ${props.note.name} earlier`} disabled={props.isFirst} onClick={props.onEarlier}>↑</button>
    <button class="absolute bottom-0 right-0 size-5 text-xs" type="button" aria-label={`Move ${props.note.name} later`} disabled={props.isLast} onClick={props.onLater}>↓</button>
  </div></li>
}
