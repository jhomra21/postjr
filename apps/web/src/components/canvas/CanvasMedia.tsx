import type { CanvasMediaItem } from "@postjr/domain/api"
import { createEffect, onCleanup, Show } from "solid-js"
import { arrowStep, attachItemDrag } from "../../canvas/gestures.ts"
import { buttonVariants } from "../../ui/button.tsx"
import { Video } from "../../ui/video.tsx"

const cornerButton = buttonVariants({ variant: "secondary", size: "icon-sm", class: "touch-target absolute top-1.5 rounded-full bg-card/90 text-foreground opacity-0 shadow-sm group-hover:opacity-100 focus-visible:opacity-100 hover:bg-card" })

/**
 * One piece of media on the stage, at its saved world position. Dragging
 * moves it in world units (screen offset over the camera's scale), writing
 * the position on each move and reporting the end once, so a gesture saves
 * once. A drag that ends over the composer's media row puts the asset in the
 * post instead and the item returns to where it was. Arrow keys move the
 * focused item; Enter adds it to the post. A tick marks media also in the
 * post.
 */
export const CanvasMedia = (props: {
  readonly item: typeof CanvasMediaItem.Type
  readonly index: number
  readonly file: { readonly kind: "image" | "video"; readonly url: string }
  readonly inPost: boolean
  readonly zoom: () => number
  readonly onMove: (x: number, y: number) => void
  /** A move finished (a drag, or a key press): the composer saves the new arrangement after a pause, so a held key is one save. */
  readonly onMoved: () => void
  /** Where the pointer is while the item is dragged, for targets off the stage; null once it lifts. */
  readonly onDragAt: (e: PointerEvent | null) => void
  /** The pointer lifted after a drag: true when a target off the stage took the asset. */
  readonly onDrop: (e: PointerEvent) => boolean
  readonly onAdd: () => void
  readonly onRemove: () => void
}) => {
  let el!: HTMLDivElement
  createEffect(() => undefined, () => {
    let origin = { x: props.item.x, y: props.item.y }
    onCleanup(attachItemDrag(el, {
      onStart: () => (origin = { x: props.item.x, y: props.item.y }),
      onMove: (dx, dy, e) => {
        props.onMove(origin.x + dx / props.zoom(), origin.y + dy / props.zoom())
        props.onDragAt(e)
      },
      onEnd: (dragged, e) => {
        props.onDragAt(null)

        if (!dragged) return

        if (props.onDrop(e)) props.onMove(origin.x, origin.y)
        else props.onMoved()
      },
    }))
  })

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== el) return

    if (e.key === "Enter") {
      e.preventDefault()
      props.onAdd()

      return
    }

    const d = arrowStep(e)

    if (!d) return
    e.preventDefault()
    props.onMove(props.item.x + d[0], props.item.y + d[1])
    props.onMoved()
  }

  return (
    <div
      ref={(node) => (el = node)}
      class="group absolute rounded-lg bg-card shadow-[0_1px_2px_rgba(31,42,55,.06)] outline-2 outline-offset-2 outline-transparent focus-visible:outline-ring"
      style={{ left: `${props.item.x}px`, top: `${props.item.y}px`, width: `${props.item.w}px`, height: `${props.item.h}px`, "z-index": props.item.z }}
      tabindex="0"
      aria-label={`${props.file.kind === "video" ? "Video" : "Image"} ${props.index + 1} on the canvas${props.inPost ? ", in the post" : ""}`}
      data-testid="canvas-item"
      data-asset={props.item.assetId}
      onKeyDown={onKeyDown}
    >
      <Show when={props.file.kind === "video"} fallback={<img src={props.file.url} alt="" draggable="false" class="size-full rounded-lg object-cover" />}>
        <Video src={props.file.url} preload="metadata" muted class="size-full rounded-lg object-cover" />
      </Show>
      <Show
        when={props.inPost}
        fallback={
          <button class={[cornerButton, "left-1.5 px-2 t-meta font-medium"]} type="button" aria-label={`Add ${props.file.kind} ${props.index + 1} to the post`} onClick={() => props.onAdd()}>
            Add to post
          </button>
        }
      >
        <span class="absolute top-1.5 left-1.5 inline-flex size-5 items-center justify-center rounded-full bg-moss t-micro font-semibold text-white" title="In the post" aria-hidden="true">✓</span>
      </Show>
      <button class={[cornerButton, "right-1.5 w-6 t-meta"]} type="button" aria-label={`Remove ${props.file.kind} ${props.index + 1} from the canvas`} onClick={() => props.onRemove()}>
        ×
      </button>
    </div>
  )
}
