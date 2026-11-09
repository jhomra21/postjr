import { type CanvasNoteItem, type Note } from "@j-post/domain/api"
import { createEffect, onCleanup } from "solid-js"
import { attachItemDrag } from "../../canvas/gestures.ts"
import { dropTargetAt } from "../../canvas/gestures.ts"

export const CanvasNote = (props: {
  item: typeof CanvasNoteItem.Type
  note: typeof Note.Type
  inPost: boolean
  zoom: () => number
  onMove: (x: number, y: number) => void
  onEdit: (text: string) => void
  onAdd: () => void
  onRemove: () => void
  onDropToPost: () => void
  onMoved: () => void
}) => {
  let header: HTMLElement | undefined
  createEffect(() => undefined, () => {
    let origin = { x: props.item.x, y: props.item.y }

    if (!header) return
    onCleanup(attachItemDrag(header, {
      onStart: () => {
        origin = { x: props.item.x, y: props.item.y }
      },
      onMove: (dx, dy) => props.onMove(origin.x + dx / props.zoom(), origin.y + dy / props.zoom()),
      onEnd: (dragged, e) => {
        if (!dragged) return

        if (dropTargetAt(e) === "post") {
          props.onMove(origin.x, origin.y)
          props.onDropToPost()
        }

        props.onMoved()
      },
    }))
  })

  return <article class="absolute flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-lg" style={{ left: `${props.item.x}px`, top: `${props.item.y}px`, width: `${props.item.w}px`, height: `${props.item.h}px`, "z-index": props.item.z }} data-testid="canvas-note">
    <header ref={(node) => (header = node)} class="flex cursor-grab items-center gap-2 border-b border-rule px-3 py-2 text-sm font-medium">
      <span class="min-w-0 flex-1 truncate" title={props.note.name}>{props.note.name}</span>
      {props.inPost ? <span aria-label="In the post">✓</span> : <button type="button" onClick={props.onAdd}>Add to post</button>}
      <button type="button" aria-label={`Remove ${props.note.name} from canvas`} onClick={props.onRemove}>×</button>
    </header>
    <textarea maxlength={10_000} aria-label={`Text in ${props.note.name}`} class="min-h-0 flex-1 resize-none bg-background p-2 text-sm" value={props.note.text} onInput={(e) => props.onEdit(e.currentTarget.value)} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} />
  </article>
}
