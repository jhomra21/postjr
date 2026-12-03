import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { MAX_NOTE_CHARS, type Note } from "@postjr/domain/api"
import { attachItemDrag } from "../../canvas/gestures.ts"
import { CROP_PRESETS, type CropPreset } from "../../media/crop.ts"
import type { DraftMedia, MediaWork } from "../../compose/draft.ts"
import { type Edits, sameEdits } from "../../compose/media-jobs.ts"
import { Input, inputClass } from "../../ui/input.tsx"
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../ui/dialog.tsx"
import { Textarea } from "../../ui/textarea.tsx"
import { Icon } from "../Icons.tsx"
import { Button, buttonVariants } from "../../ui/button.tsx"
import { Video } from "../../ui/video.tsx"

const insertionIndex = (row: HTMLUListElement, x: number, y: number) => {
  const bounds = row.getBoundingClientRect()

  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null
  const tiles = [...row.querySelectorAll<HTMLElement>("[data-attachment-index]")]

  return tiles.findIndex((tile) => x < tile.getBoundingClientRect().left + tile.getBoundingClientRect().width / 2) < 0
    ? tiles.length
    : tiles.findIndex((tile) => x < tile.getBoundingClientRect().left + tile.getBoundingClientRect().width / 2)
}

const tile = "group relative size-24"

const tool = buttonVariants({ variant: "ghost", size: "sm", class: "t-meta px-2.5 font-medium text-primary hover:bg-accent/60" })

/** Always visible in the tile's top right corner: a 24px disc inside a 32px hit area (44px on touch). It sits above the work overlay so a file still uploading can be removed. */
const RemoveButton = (props: { label: string; onRemove: () => void }) => (
  <Button
    variant="ghost"
    size="icon-sm"
    class="group/remove absolute top-0 right-0 z-10 size-8 items-start justify-end p-1 [@media(pointer:coarse)]:size-11"
    type="button"
    data-corner
    aria-label={props.label}
    onClick={(event) => {
      event.stopPropagation()
      props.onRemove()
    }}
  >
    <span class="flex size-6 items-center justify-center rounded-full border border-border bg-card text-foreground group-hover/remove:bg-accent" aria-hidden="true">
      <Icon name="close" class="size-3!" />
    </span>
  </Button>
)

const RING = 2 * Math.PI * 11

/** What is happening to a file: a ring that fills while it is processed and turns while it uploads, or the failure and its Retry. */
const WorkOverlay = (props: { work: MediaWork; kind: string; index: number; onRetry: () => void }) => {
  /** Uploading and generating have no measure of progress, so the ring turns. */
  const turns = () => props.work.state === "uploading" || props.work.state === "generating"

  const label = () => {
    if (props.work.state === "uploading") return "Uploading"

    if (props.work.state === "generating") return "Generating"

    return `${Math.round(props.work.progress * 100)}%`
  }

  return <div class="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-field bg-card/85 text-center" data-testid="media-work" data-state={props.work.state} title={props.work.error ?? props.work.note}>
    <Show
      when={props.work.state !== "failed"}
      fallback={<>
        <span class="t-meta flex items-center gap-1 font-medium text-rust-ink"><i class="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />Failed</span>
        <Button variant="destructive" size="sm" class="bg-rust-bg px-2 font-medium hover:bg-rust-bg/70" type="button" aria-label={`Retry ${props.kind} ${props.index + 1}`} onClick={(event) => { event.stopPropagation(); props.onRetry() }}>Retry</Button>
      </>}
    >
      <svg class={`size-7 -rotate-90 ${turns() ? "motion-safe:animate-spin" : ""}`} viewBox="0 0 28 28" aria-hidden="true">
        <circle cx="14" cy="14" r="11" fill="none" stroke="currentColor" stroke-width="3" class="text-border" />
        <circle cx="14" cy="14" r="11" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" class="text-primary" stroke-dasharray={String(RING)} stroke-dashoffset={String(turns() ? RING * 0.7 : RING * (1 - props.work.progress))} />
      </svg>
      <span class="t-meta font-medium" role="status" aria-label={`${label() === "Uploading" || label() === "Generating" ? label() : "Processing"} ${props.kind} ${props.index + 1}`}>{label()}</span>
    </Show>
  </div>
}

/** Which card a tile is in, when it is a reply's: "Edit image 1 in reply 2", "Remove image 1 from reply 2". The post's own tiles carry no suffix. */
const tileLabel = (verb: "Edit" | "Remove", item: DraftMedia, index: number, reply: number | undefined) => `${verb} ${item.kind} ${index + 1}${reply === undefined ? "" : ` ${verb === "Edit" ? "in" : "from"} reply ${reply}`}`

const Thumbnail = (props: {
  item: DraftMedia
  index: number
  /** Set on a reply's tile: the reply's number. */
  reply?: number | undefined
  insert: boolean
  insertEnd: boolean
  open: boolean
  onRetry: () => void
  onRemove: () => void
  onToggle: () => void
  onDragAt: (e: PointerEvent | null) => void
  onDrop: (e: PointerEvent) => void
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

  /** The reminder the thumbnail carries while the alt text is not written; the tools under the row hold the field. */
  const reminder = () => (props.item.describing ? "Alt…" : props.item.describeFailed ? "Alt failed" : props.item.alt.trim() ? null : "No alt")

  // The thumbnail is 96px and the whole of it is the control that opens the tools; View and the crop wait inside them. Remove is its own button in the corner, beside that control and not inside it. The drag holds the pointer, so the click lands on the item and not on the control inside it.
  return <li ref={(node) => (el = node)} class="group relative w-max touch-none" data-attachment-index={props.index} data-asset-id={props.item.assetId} onClick={props.onToggle}>
    {props.insert ? <span data-testid="reorder-indicator" class="pointer-events-none absolute -left-[5px] top-0 z-[60] h-full w-0.5 bg-ring" aria-hidden="true" /> : null}
    {props.insertEnd ? <span data-testid="reorder-indicator" class="pointer-events-none absolute -right-[5px] top-0 z-[60] h-full w-0.5 bg-ring" aria-hidden="true" /> : null}
    <div
      class="relative size-24 cursor-pointer rounded-field outline-offset-2 aria-expanded:ring-2 aria-expanded:ring-ring"
      role="button"
      tabindex={0}
      aria-label={tileLabel("Edit", props.item, props.index, props.reply)}
      aria-expanded={props.open ? "true" : "false"}
      title={props.item.describeFailed ? "The description could not be written" : undefined}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          props.onToggle()

          return
        }

        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return
        event.preventDefault()
        const direction = event.key === "ArrowLeft" ? -1 : 1

        if (event.altKey) return props.onMove(direction)
        const tiles = [...(el.parentElement?.querySelectorAll<HTMLElement>('[role="button"][aria-label^="Edit "]') ?? [])]
        tiles[tiles.indexOf(event.currentTarget) + direction]?.focus()
      }}
    >
      {/* A new video shows its still until it is stored; the player takes over with the stored file. */}
      <Show when={props.item.kind === "video" && !props.item.work?.fresh} fallback={<Show when={props.item.url} fallback={<div class="size-full rounded-field border border-border bg-muted" />}><img src={props.item.url} alt="" draggable="false" class="size-full rounded-field border border-border object-cover" /></Show>}>
        <Video src={props.item.url} preload="metadata" muted class="size-full rounded-field border border-border object-cover" />
      </Show>
      <Show when={props.item.work}>
        {(work) => <WorkOverlay work={work()} kind={props.item.kind} index={props.index} onRetry={props.onRetry} />}
      </Show>
      <Show when={!props.item.work && reminder()}>
        {(text) => (
          <span class="t-meta absolute bottom-1 left-1 flex items-center gap-1 rounded-full bg-card px-1.5 font-medium" data-testid="alt-reminder">
            <i class={`size-1.5 shrink-0 rounded-full ${props.item.describeFailed ? "bg-destructive" : "bg-ochre"}`} aria-hidden="true" />
            {text()}
          </span>
        )}
      </Show>
    </div>
    <RemoveButton label={tileLabel("Remove", props.item, props.index, props.reply)} onRemove={props.onRemove} />
  </li>
}

const sizeLabel = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`)

const altStatus = (item: DraftMedia) => (item.describing ? "being written" : item.alt.trim() ? "written" : "missing")

/** The attachment at the size it will be seen, with the facts the tile has no room for. */
const MediaView = (props: { item: DraftMedia; index: number; open: boolean; onOpenChange: (open: boolean) => void }) => (
  <Dialog open={props.open} onOpenChange={props.onOpenChange}>
    <DialogBody>
      <DialogContent class="w-[min(880px,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>{props.item.kind === "video" ? "Video" : "Image"} {props.index + 1}</DialogTitle>
          <DialogDescription>{sizeLabel(props.item.bytes)} · {props.item.width}×{props.item.height} · Alt text {altStatus(props.item)}</DialogDescription>
        </DialogHeader>
        <Show when={props.item.kind === "video"} fallback={<img src={props.item.url} alt={props.item.alt} class="max-h-[70dvh] w-full rounded-field object-contain" />}>
          <Video src={props.item.url} controls class="max-h-[70dvh] w-full rounded-field" />
        </Show>
      </DialogContent>
    </DialogBody>
  </Dialog>
)

/**
 * What can be changed of an attachment, by its type. A picture takes a crop, applied as chosen. A video takes a
 * crop, a frame rate and a trim, applied together by one button, since each application re-makes the file from
 * its source. Applying what the asset already has does nothing.
 */
const EditTools = (props: { item: DraftMedia; index: number; onEdit: (edits: Edits) => void }) => {
  const done = () => props.item.edit!.applied
  const seconds = () => props.item.edit!.durationMs / 1000
  const video = () => props.item.kind === "video"
  const [crop, setCrop] = createSignal(done().crop)
  const [rate, setRate] = createSignal(done().frameRate)
  const [start, setStart] = createSignal(done().trim?.start ?? 0)
  const [end, setEnd] = createSignal(done().trim?.end ?? seconds())
  const trim = () => (start() > 0 || end() < seconds() ? { start: start(), end: end() } : undefined)
  const edits = (): Edits => ({ crop: crop(), frameRate: rate(), trim: trim() })
  // Negated so an empty field (NaN) fails too.
  const trimError = () => (video() && !(start() >= 0 && end() > start() && end() <= seconds()) ? `Trim start must be before trim end, and trim end at most ${seconds()} seconds.` : null)
  const id = () => props.item.assetId

  const chooseCrop = (preset: CropPreset) => {
    setCrop(preset)

    // A signal written here is read back only after the update, so a picture's edits are built from the choice itself.
    if (!video()) props.onEdit({ ...edits(), crop: preset })
  }

  return <>
    <div class="flex flex-wrap items-end gap-2">
      <label class="t-meta flex flex-col gap-0.5" for={`crop-${id()}`}>Crop
        <select id={`crop-${id()}`} class={`${inputClass} w-auto`} value={crop()} onChange={(e) => chooseCrop(CROP_PRESETS.find((p) => p.id === e.currentTarget.value)?.id ?? "original")}>
          <For each={CROP_PRESETS}>{(p) => <option value={p.id}>{p.label}</option>}</For>
        </select>
      </label>
      <Show when={video()}>
        <label class="t-meta flex flex-col gap-0.5" for={`rate-${id()}`}>Frame rate
          <select id={`rate-${id()}`} class={`${inputClass} w-auto`} value={rate()} onChange={(e) => setRate(e.currentTarget.value === "30" ? "30" : "original")}>
            <option value="original">Original</option>
            <option value="30">30 fps (faster)</option>
          </select>
        </label>
        <label class="t-meta flex flex-col gap-0.5" for={`trim-start-${id()}`}>Trim start (seconds)
          <Input id={`trim-start-${id()}`} class="w-28" type="number" min="0" max={seconds()} step="0.1" value={start()} onInput={(e) => setStart(e.currentTarget.valueAsNumber)} />
        </label>
        <label class="t-meta flex flex-col gap-0.5" for={`trim-end-${id()}`}>Trim end (seconds)
          <Input id={`trim-end-${id()}`} class="w-28" type="number" min="0" max={seconds()} step="0.1" value={end()} onInput={(e) => setEnd(e.currentTarget.valueAsNumber)} />
        </label>
        <button class={[tool, "bg-accent/60"]} type="button" disabled={trimError() !== null || sameEdits(edits(), done())} onClick={() => props.onEdit(edits())}>Apply edits</button>
      </Show>
    </div>
    <Show when={trimError()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
  </>
}

export const MediaRow = (props: {
  media: ReadonlyArray<DraftMedia>
  /** Names the row for assistive technology; the post's own is "Media in the post". */
  label?: string | undefined
  /** Set when the row is a reply's: the reply's number, which its tiles' labels carry. */
  reply?: number | undefined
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
  /** Re-makes an attachment from its source file; only one attached in this session has its file still held. */
  onEdit: (assetId: string, edits: Edits) => void
  /** Runs a file that failed again. */
  onRetry: (assetId: string) => void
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
  // The asset stays set while the dialog exits, so its content does not empty mid-animation.
  const [viewed, setViewed] = createSignal<string | null>(null)
  const [viewOpen, setViewOpen] = createSignal(false)
  const viewedIndex = () => props.media.findIndex((item) => item.assetId === viewed())
  const notes = () => (props.attachedNotes ?? []).flatMap((id) => props.notes?.filter((note) => note.id === id) ?? [])
  const altItem = () => props.media[props.altIndex()]

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return
    const item = altItem()
    const badge = item ? tileLabel("Edit", item, props.altIndex(), props.reply) : null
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
      <ul class="mx-2 flex flex-wrap items-center gap-2 px-2 pb-3" aria-label={props.label ?? "Media in the post"} data-drop="media-row">
        <For each={props.media}>{(item, index) => <Thumbnail item={item} index={index()} reply={props.reply} insert={mediaInsert() === index()} insertEnd={mediaInsert() === props.media.length && index() === props.media.length - 1} open={props.altOpen() === item.assetId} onRetry={() => props.onRetry(item.assetId)} onRemove={() => props.onRemove(index())}
          onToggle={() => {
            const closing = props.altOpen() === item.assetId
            props.onToggleAlt(item.assetId)

            if (closing) {
              queueMicrotask(() => document.querySelector<HTMLElement>(`[data-asset-id="${item.assetId}"] [role="button"]`)?.focus())
            } else {
              queueMicrotask(() => document.getElementById(`alt-${item.assetId}`)?.focus())
            }
          }} onMove={(by) => {
            props.onMove(index(), by)
            setAnnouncement(`${item.kind === "image" ? "Image" : "Video"} ${Math.max(1, Math.min(props.media.length, index() + by + 1))} of ${props.media.length}`)
            queueMicrotask(() => document.querySelector<HTMLElement>(`[data-asset-id="${item.assetId}"] [role="button"]`)?.focus())
          }}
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
    <Show when={altItem()}>{(item) => <div class="mx-4 mb-3 space-y-2 rounded-field bg-background p-2" data-testid="media-tools">
      <label class="sr-only" for={`alt-${item().assetId}`}>Alt text</label>
      <Textarea ref={(element) => element.focus()} id={`alt-${item().assetId}`} class="min-h-16" placeholder={item().describing ? "Writing a description…" : `Describe the ${item().kind} for people who cannot see it`} value={item().alt} onInput={(e) => props.onAlt(props.altIndex(), e.currentTarget.value)} onKeyDown={closeOnEscape} />
      <Show when={item().describeFailed}>
        <p class="t-meta mt-1.5 flex items-center gap-2 text-rust-ink" role="status">
          The description could not be written.
          <Show when={item().kind === "image"}>
            <Button variant="destructive" size="sm" class="bg-rust-bg px-2 font-medium hover:bg-rust-bg/70" type="button" onClick={() => props.onRetryDescribe(item().assetId)}>Retry</Button>
          </Show>
        </p>
      </Show>
      <Show when={item().work?.state === "failed"}>
        <p class="t-meta flex flex-wrap items-center gap-2 text-rust-ink" role="status">
          {item().work?.error}
          <Button variant="destructive" size="sm" class="bg-rust-bg px-2 font-medium hover:bg-rust-bg/70 [@media(pointer:coarse)]:min-h-11" type="button" onClick={() => props.onRetry(item().assetId)}>Retry</Button>
        </p>
      </Show>
      <Show when={item().work?.note}>{(note) => <p class="t-meta text-muted-foreground" role="status">{note()}</p>}</Show>
      <Show when={item().edit && !item().edit!.canDecode}>
        <p class="t-meta text-muted-foreground">This browser cannot decode this video's format, so it cannot crop or trim it. You can still post it unedited.</p>
      </Show>
      <div class="flex flex-col gap-1.5">
        <Show when={item().edit?.canDecode && !item().work}><EditTools item={item()} index={props.altIndex()} onEdit={(edits) => props.onEdit(item().assetId, edits)} /></Show>
      <div class="flex flex-wrap items-center gap-1.5">
        <Show when={!item().work?.fresh}>
          <button class={tool} type="button" aria-label={`View ${item().kind} ${props.altIndex() + 1}`} onClick={() => { setViewed(item().assetId); setViewOpen(true) }}>{item().kind === "video" ? "Play video" : "View image"}</button>
        </Show>
      </div>
      </div>
    </div>}</Show>
    <Show when={props.noteOpen()} keyed>{(id) => {
      const note = () => props.notes?.find((item) => item.id === id)

      return <Show when={note()}>{(item) => <div class="mx-4 mb-3 rounded-field bg-background p-2">
        <label class="sr-only" for={`note-${id}`}>Text of {item().name}</label>
        <Textarea ref={(element) => element.focus()} id={`note-${id}`} aria-label={`Text of ${item().name}`} class="min-h-16" maxlength={MAX_NOTE_CHARS} value={item().text} onInput={(event) => props.onNoteEdit?.(id, event.currentTarget.value)} onKeyDown={(event) => closeNoteOnEscape(event, item())} />
      </div>}</Show>
    }}</Show>
    <Show when={props.media[viewedIndex()]}>{(item) => <MediaView item={item()} index={viewedIndex()} open={viewOpen()} onOpenChange={setViewOpen} />}</Show>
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
    }}><span class="t-head" aria-hidden="true">▤</span><span class="t-micro font-bold">{/\.md$/i.test(props.note.name) ? "MD" : "TXT"}</span><span class="t-micro max-w-full truncate">{props.note.name}</span></div>
    <RemoveButton label={`Remove ${props.note.name}`} onRemove={props.onRemove} />
  </li>
}
