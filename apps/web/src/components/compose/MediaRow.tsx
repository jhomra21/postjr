import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { MAX_NOTE_CHARS, type Note } from "@j-post/domain/api"
import { attachItemDrag } from "../../canvas/gestures.ts"
import type { DraftMedia } from "../../compose/draft.ts"
import { Textarea } from "../../ui/textarea.tsx"

const insertionIndex = (row: HTMLUListElement, x: number, y: number) => {
  const bounds = row.getBoundingClientRect()

  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null
  const tiles = [...row.querySelectorAll<HTMLElement>("[data-attachment-index]")]

  return tiles.findIndex((tile) => x < tile.getBoundingClientRect().left + tile.getBoundingClientRect().width / 2) < 0
    ? tiles.length
    : tiles.findIndex((tile) => x < tile.getBoundingClientRect().left + tile.getBoundingClientRect().width / 2)
}

const tile = "group relative size-16 [@media(pointer:coarse)]:size-24"

const RemoveButton = (props: { label: string; onRemove: () => void }) => (
  <button class="absolute top-0 right-0 hidden items-start justify-end p-1 group-hover:flex group-focus-within:flex [@media(hover:none)]:flex [@media(pointer:coarse)]:size-11" type="button" aria-label={props.label} onClick={props.onRemove}>
    <span class="flex size-5 items-center justify-center rounded-full bg-card text-xs" aria-hidden="true">×</span>
  </button>
)

const Thumbnail = (props: {
  item: DraftMedia
  index: number
  insert: boolean
  insertEnd: boolean
  open: boolean
  onToggle: () => void
  onDragAt: (e: PointerEvent | null) => void
  onDrop: (e: PointerEvent) => void
  onRemove: () => void
  onMove: (by: number) => void
  onInsertChange: (index: number | null) => void
}) => {
  let el!: HTMLLIElement
  createEffect(() => undefined, () => onCleanup(attachItemDrag(el, {
    onStart: () => {},
    onMove: (_dx, _dy, e) => {
      props.onDragAt(e)
      const row = el.parentElement
      props.onInsertChange(row instanceof HTMLUListElement ? insertionIndex(row, e.clientX, e.clientY) : null)
    },
    onEnd: (dragged, e) => {
      props.onDragAt(null)
      props.onInsertChange(null)

      if (dragged) props.onDrop(e)
    },
  })))

  // On touch the tile is 96px so Alt (bottom left) and Remove (top right) are two 44px squares with an 8px gap between them.
  return <li ref={(node) => (el = node)} class={`${tile} touch-none`} data-attachment-index={props.index} data-asset-id={props.item.assetId}>
    {props.insert ? <span data-testid="reorder-indicator" class="pointer-events-none absolute -left-[5px] top-0 z-[60] h-full w-0.5 bg-ring" aria-hidden="true" /> : null}
    {props.insertEnd ? <span data-testid="reorder-indicator" class="pointer-events-none absolute -right-[5px] top-0 z-[60] h-full w-0.5 bg-ring" aria-hidden="true" /> : null}
    <Show when={props.item.kind === "video"} fallback={<img src={props.item.url} alt="" draggable="false" class="size-full rounded-field border border-border object-cover" />}>
      <video src={props.item.url} preload="metadata" muted class="size-full rounded-field border border-border object-cover" />
    </Show>
    <button class="absolute bottom-0 left-0 flex items-end p-1 text-[10px] font-semibold [@media(pointer:coarse)]:size-11" title={props.item.describeFailed ? "The description could not be written" : undefined} type="button" aria-label={`Alt text for ${props.item.kind} ${props.index + 1}`} aria-pressed={props.open ? "true" : "false"} onClick={props.onToggle} onKeyDown={(event) => {
      if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) {
        if (!event.altKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
          event.preventDefault()
          const badges = [...(el.parentElement?.querySelectorAll<HTMLButtonElement>('button[aria-label^="Alt text for"]') ?? [])]
          badges[badges.indexOf(event.currentTarget) + (event.key === "ArrowLeft" ? -1 : 1)]?.focus()
        }

        return
      }

      event.preventDefault()
      const direction = event.key === "ArrowLeft" ? -1 : 1
      props.onMove(direction)
    }}><span class={`rounded px-1 ${props.item.describeFailed ? "bg-rust-bg text-rust-ink" : props.item.alt.trim() ? "bg-sea-soft text-primary" : "bg-ochre-soft text-ochre-ink"}`}>{props.item.describing ? "…" : props.item.describeFailed ? "Failed" : "ALT"}</span></button>
    <RemoveButton label={`Remove ${props.item.kind} ${props.index + 1}`} onRemove={props.onRemove} />
  </li>
}

export const MediaRow = (props: {
  media: ReadonlyArray<DraftMedia>
  notes?: ReadonlyArray<typeof Note.Type>
  attachedNotes?: ReadonlyArray<string>
  onNoteRemove?: (id: string) => void
  onNoteMove?: (id: string, by: number) => void
  onNoteEdit?: (id: string, text: string) => void
  noteOpen: () => string | null
  onNoteToggle: (id: string) => void
  altOpen: () => string | null
  altIndex: () => number
  onToggleAlt: (assetId: string) => void
  onAlt: (index: number, text: string) => void
  onRetryDescribe: (assetId: string) => void
  onMove: (index: number, by: number) => void
  onRemove: (index: number) => void
  onDragAt: (item: DraftMedia, e: PointerEvent | null) => void
  onDrop: (item: DraftMedia, e: PointerEvent) => void
  onNoteDragAt?: (note: typeof Note.Type, e: PointerEvent | null) => void
  onNoteDrop?: (note: typeof Note.Type, e: PointerEvent) => void
}) => {
  const [mediaInsert, setMediaInsert] = createSignal<number | null>(null)
  const [noteInsert, setNoteInsert] = createSignal<number | null>(null)
  const [announcement, setAnnouncement] = createSignal("")
  const notes = () => (props.attachedNotes ?? []).flatMap((id) => props.notes?.filter((note) => note.id === id) ?? [])
  const altItem = () => props.media[props.altIndex()]

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return
    const item = altItem()
    const badge = item ? `Alt text for ${item.kind} ${props.altIndex() + 1}` : null
    props.onToggleAlt(props.altOpen()!)

    if (badge) queueMicrotask(() => [...document.querySelectorAll<HTMLButtonElement>("[aria-label]")].find((button) => button.getAttribute("aria-label") === badge)?.focus())
  }

  const closeNoteOnEscape = (event: KeyboardEvent, note: typeof Note.Type) => {
    if (event.key !== "Escape") return
    props.onNoteToggle(note.id)
    queueMicrotask(() => [...document.querySelectorAll<HTMLElement>('[data-testid="note-tile"] > [role="button"]')].find((tile) => tile.getAttribute("aria-label") === note.name)?.focus())
  }

  return <>
    <Show when={props.media.length}>
      <ul class="mx-2 flex flex-wrap items-center gap-2 px-2 pb-3 pt-1" aria-label="Media in the post" data-drop="media-row">
        <For each={props.media}>{(item, index) => <Thumbnail item={item} index={index()} insert={mediaInsert() === index()} insertEnd={mediaInsert() === props.media.length && index() === props.media.length - 1} open={props.altOpen() === item.assetId}
          onToggle={() => {
            const closing = props.altOpen() === item.assetId
            props.onToggleAlt(item.assetId)

            if (closing) {
              queueMicrotask(() => [...document.querySelectorAll<HTMLButtonElement>("[aria-label]")].find((button) => button.getAttribute("aria-label") === `Alt text for ${item.kind} ${index() + 1}`)?.focus())
            } else {
              queueMicrotask(() => document.getElementById(`alt-${item.assetId}`)?.focus())
            }
          }} onMove={(by) => {
            props.onMove(index(), by)
            setAnnouncement(`${item.kind === "image" ? "Image" : "Video"} ${Math.max(1, Math.min(props.media.length, index() + by + 1))} of ${props.media.length}`)
            queueMicrotask(() => document.querySelector<HTMLButtonElement>(`[data-asset-id="${item.assetId}"] button[aria-label^="Alt text for"]`)?.focus())
          }} onRemove={() => props.onRemove(index())}
          onInsertChange={setMediaInsert} onDragAt={(event) => props.onDragAt(item, event)} onDrop={(event) => props.onDrop(item, event)} />}</For>
      </ul>
    </Show>
    <Show when={notes().length}>
      <ul class="mx-2 flex flex-wrap items-center gap-2 px-2 pb-3 pt-1" aria-label="Notes in the post" data-drop="notes-row">
        <For each={notes()}>{(note, index) => <NoteTile note={note} index={index()} insert={noteInsert() === index()} insertEnd={noteInsert() === notes().length && index() === notes().length - 1} open={props.noteOpen() === note.id}
          onToggle={() => {
            props.onNoteToggle(note.id)
            queueMicrotask(() => document.getElementById(`note-${note.id}`)?.focus())
          }} onEdit={(text) => props.onNoteEdit?.(note.id, text)}
          onRemove={() => props.onNoteRemove?.(note.id)} onMove={(by) => {
            props.onNoteMove?.(note.id, by)
            setAnnouncement(`Note ${Math.max(1, Math.min(notes().length, index() + by + 1))} of ${notes().length}`)
          }}
          onInsertChange={setNoteInsert} onDragAt={(event) => props.onNoteDragAt?.(note, event)} onDrop={(event) => props.onNoteDrop?.(note, event)} />}</For>
      </ul>
    </Show>
    <Show when={altItem()}>{(item) => <div class="mx-4 mb-3 rounded-field bg-background p-2">
      <label class="sr-only" for={`alt-${item().assetId}`}>Alt text</label>
      <Textarea ref={(element) => element.focus()} id={`alt-${item().assetId}`} class="min-h-16" placeholder={item().describing ? "Writing a description…" : `Describe the ${item().kind} for people who cannot see it`} value={item().alt} onInput={(e) => props.onAlt(props.altIndex(), e.currentTarget.value)} onKeyDown={closeOnEscape} />
      <Show when={item().describeFailed}>
        <p class="mt-1.5 flex items-center gap-2 text-xs text-rust-ink" role="status">
          The description could not be written.
          <Show when={item().kind === "image"}>
            <button class="rounded-full bg-rust-bg px-2 py-0.5 font-medium hover:bg-rust-bg/70" type="button" onClick={() => props.onRetryDescribe(item().assetId)}>Retry</button>
          </Show>
        </p>
      </Show>
    </div>}</Show>
    <Show when={props.noteOpen()} keyed>{(id) => {
      const note = () => props.notes?.find((item) => item.id === id)

      return <Show when={note()}>{(item) => <div class="mx-4 mb-3 rounded-field bg-background p-2">
        <label class="sr-only" for={`note-${id}`}>Text of {item().name}</label>
        <Textarea ref={(element) => element.focus()} id={`note-${id}`} aria-label={`Text of ${item().name}`} class="min-h-16" maxlength={MAX_NOTE_CHARS} value={item().text} onInput={(event) => props.onNoteEdit?.(id, event.currentTarget.value)} onKeyDown={(event) => closeNoteOnEscape(event, item())} />
      </div>}</Show>
    }}</Show>
    <span class="sr-only" aria-live="polite">{announcement()}</span>
  </>
}

const NoteTile = (props: {
  note: typeof Note.Type
  index: number
  insert: boolean
  insertEnd: boolean
  open: boolean
  onToggle: () => void
  onEdit: (text: string) => void
  onRemove: () => void
  onMove: (by: number) => void
  onInsertChange: (index: number | null) => void
  onDragAt: (event: PointerEvent | null) => void
  onDrop: (event: PointerEvent) => void
}) => {
  let el!: HTMLLIElement
  createEffect(() => undefined, () => onCleanup(attachItemDrag(el, {
    onStart: () => {},
    onMove: (_x, _y, event) => {
      props.onDragAt(event)
      const row = el.parentElement
      props.onInsertChange(row instanceof HTMLUListElement ? insertionIndex(row, event.clientX, event.clientY) : null)
    },
    onEnd: (dragged, event) => {
      props.onDragAt(null)
      props.onInsertChange(null)

      if (dragged) props.onDrop(event)
    },
  })))

  return <li ref={(node) => (el = node)} class={`${tile} touch-none`} data-testid="note-tile" data-attachment-index={props.index} onClick={(event) => {
    if (!(event.target instanceof Element) || !event.target.closest("button")) props.onToggle()
  }}>
    {props.insert ? <span data-testid="reorder-indicator" class="pointer-events-none absolute -left-[5px] top-0 z-[60] h-full w-0.5 bg-ring" aria-hidden="true" /> : null}
    {props.insertEnd ? <span data-testid="reorder-indicator" class="pointer-events-none absolute -right-[5px] top-0 z-[60] h-full w-0.5 bg-ring" aria-hidden="true" /> : null}
    <div class="flex size-full cursor-pointer flex-col items-center justify-center overflow-hidden rounded-field border border-border bg-background p-1" role="button" tabindex={0} aria-label={props.note.name} aria-pressed={props.open ? "true" : "false"} onKeyDown={(event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        props.onToggle()
      }

      if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault()
        const direction = event.key === "ArrowLeft" ? -1 : 1

        if (event.altKey) props.onMove(direction)
        else {
          const tiles = [...(el.parentElement?.querySelectorAll<HTMLDivElement>('[data-testid="note-tile"] > [role="button"]') ?? [])]
          tiles[tiles.indexOf(event.currentTarget) + direction]?.focus()
        }
      }
    }}><span class="text-xl" aria-hidden="true">▤</span><span class="text-[9px] font-bold">{/\.md$/i.test(props.note.name) ? "MD" : "TXT"}</span><span class="max-w-full truncate text-[9px]">{props.note.name}</span></div>
    <RemoveButton label={`Remove ${props.note.name}`} onRemove={props.onRemove} />
  </li>
}
