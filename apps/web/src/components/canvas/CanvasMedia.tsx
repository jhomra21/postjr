import type { CanvasItem } from "@j-post/domain/api"
import { createEffect, onCleanup, Show } from "solid-js"
import { attachItemDrag } from "../../canvas/gestures.ts"

/** World pixels one arrow key moves an item; Shift moves eight times as far. */
const STEP = 8

/**
 * One piece of media on the stage, at its saved world position. Dragging
 * moves it in world units (screen offset over the camera's scale), writing
 * the position on each move and reporting the end once, so a gesture saves
 * once. Arrow keys move the focused item. A tick marks media also in the
 * post.
 */
export const CanvasMedia = (props: {
  readonly item: CanvasItem
  readonly index: number
  readonly file: { readonly kind: "image" | "video"; readonly url: string }
  readonly inPost: boolean
  readonly zoom: () => number
  readonly onMove: (x: number, y: number) => void
  /** A move finished: a drag at once, a key press after a pause (so a held key is one save). */
  readonly onMoved: (now: boolean) => void
  readonly onRemove: () => void
}) => {
  let el!: HTMLDivElement
  createEffect(() => undefined, () => {
    let origin = { x: props.item.x, y: props.item.y }
    onCleanup(attachItemDrag(el, {
      onStart: () => (origin = { x: props.item.x, y: props.item.y }),
      onMove: (dx, dy) => props.onMove(origin.x + dx / props.zoom(), origin.y + dy / props.zoom()),
      onEnd: (dragged) => dragged && props.onMoved(true),
    }))
  })
  const onKeyDown = (e: KeyboardEvent) => {
    const step = (e.shiftKey ? 8 : 1) * STEP
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const d = delta[e.key]
    if (!d) return
    e.preventDefault()
    props.onMove(props.item.x + d[0], props.item.y + d[1])
    props.onMoved(false)
  }
  return (
    <div
      ref={(node) => (el = node)}
      class="group absolute rounded-lg bg-card shadow-[0_1px_2px_rgba(31,42,55,.08),0_6px_18px_rgba(31,42,55,.12)] outline-2 outline-offset-2 outline-transparent focus-visible:outline-ring"
      style={{ left: `${props.item.x}px`, top: `${props.item.y}px`, width: `${props.item.w}px`, height: `${props.item.h}px`, "z-index": props.item.z }}
      tabindex="0"
      aria-label={`${props.file.kind === "video" ? "Video" : "Image"} ${props.index + 1} on the canvas${props.inPost ? ", in the post" : ""}`}
      data-testid="canvas-item"
      data-asset={props.item.assetId}
      onKeyDown={onKeyDown}
    >
      <Show when={props.file.kind === "video"} fallback={<img src={props.file.url} alt="" draggable="false" class="size-full rounded-lg object-cover" />}>
        <video src={props.file.url} preload="metadata" muted class="size-full rounded-lg object-cover" />
      </Show>
      <Show when={props.inPost}>
        <span class="absolute top-1.5 left-1.5 inline-flex size-5 items-center justify-center rounded-full bg-moss text-[11px] font-semibold text-white" title="In the post" aria-hidden="true">✓</span>
      </Show>
      <button
        class="absolute top-1.5 right-1.5 inline-flex size-6 items-center justify-center rounded-full bg-card/90 text-sm text-foreground opacity-0 shadow-sm group-hover:opacity-100 focus-visible:opacity-100 hover:bg-card"
        type="button"
        aria-label={`Remove ${props.file.kind} ${props.index + 1} from the canvas`}
        onClick={() => props.onRemove()}
      >
        ×
      </button>
    </div>
  )
}
