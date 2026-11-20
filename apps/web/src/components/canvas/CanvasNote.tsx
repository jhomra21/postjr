import { type CanvasNoteItem, type Note } from "@postjr/domain/api"
import { createEffect, onCleanup } from "solid-js"
import { arrowStep, attachItemDrag, dropTargetAt } from "../../canvas/gestures.ts"
import { Button } from "../../ui/button.tsx"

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
  /** A move finished (a drag, or a key press): the composer saves the new arrangement after a pause, so a held key is one save. */
  onMoved: () => void
}) => {
  let header: HTMLElement | undefined
  // The card's box scales with the canvas; its text is counter-zoomed so it stays 13/18 on screen when zoomed out.
  const readable = () => ({ zoom: 1 / Math.min(1, props.zoom()) })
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

  // Arrow keys move the focused card as they move media; the text box and the header's buttons keep their own keys.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    const d = arrowStep(e)

    if (!d) return
    e.preventDefault()
    props.onMove(props.item.x + d[0], props.item.y + d[1])
    props.onMoved()
  }

  return <article tabindex="0" aria-label={`Note ${props.note.name} on the canvas${props.inPost ? ", in the post" : ""}`} class="absolute flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-[0_1px_2px_rgba(31,42,55,.06)] outline-2 outline-offset-2 outline-transparent focus-visible:outline-ring" style={{ left: `${props.item.x}px`, top: `${props.item.y}px`, width: `${props.item.w}px`, height: `${props.item.h}px`, "z-index": props.item.z }} data-testid="canvas-note" onKeyDown={onKeyDown}>
    <header ref={(node) => (header = node)} class="flex cursor-grab items-center gap-2 border-b border-rule px-3 py-2 t-meta font-medium" style={readable()}>
      <span class="min-w-0 flex-1 truncate" title={props.note.name}>{props.note.name}</span>
      {props.inPost ? <span aria-label="In the post">✓</span> : <Button variant="secondary" size="sm" type="button" onClick={props.onAdd}>Add to post</Button>}
      <Button variant="ghost" size="icon-sm" type="button" aria-label={`Remove ${props.note.name} from canvas`} onClick={props.onRemove}>×</Button>
    </header>
    <textarea maxlength={10_000} aria-label={`Text in ${props.note.name}`} class="min-h-0 flex-1 resize-none bg-background p-2 t-meta" style={readable()} value={props.note.text} onInput={(e) => props.onEdit(e.currentTarget.value)} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} />
  </article>
}
