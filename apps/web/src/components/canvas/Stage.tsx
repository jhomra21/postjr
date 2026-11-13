import type { JSX } from "@solidjs/web"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { boundsOf, type Camera, fit, keepVisible, type Rect, toWorld, ZOOM, zoomAt } from "../../canvas/camera.ts"
import { attachCanvasGestures } from "../../canvas/gestures.ts"
import { NOTE_SIZE } from "../../compose/canvas-items.ts"
import { Button } from "../../ui/button.tsx"

/** Dots every this many world pixels. */
const GRID = 24

/** What the page can ask of a mounted stage. */
export interface StageHandle {
  /** The world point under a client position. */
  readonly worldAt: (clientX: number, clientY: number) => { x: number; y: number }
  /** A world point at which an item of this size, placed there by its top-left corner, still fits the visible canvas. */
  readonly worldAtVisible: (clientX: number, clientY: number, size: { readonly w: number; readonly h: number }) => { x: number; y: number }
  /** Where an item moved to (x, y) may stay so that part of it remains in reach. */
  readonly keepVisible: (item: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }, x: number, y: number) => { x: number; y: number }
}

/**
 * The pannable, zoomable surface: a clipping viewport, one world layer
 * carrying every item under a single transform, and a zoom control. Items
 * are ordinary DOM under the world layer, so the browser does their hit
 * testing, focus and text. The camera is UI state: it fits to the content on
 * open and is never saved.
 */
export const Stage = (props: {
  readonly items: ReadonlyArray<{ readonly x: number; readonly y: number; readonly w: number; readonly h: number }>
  /** Files dropped or pasted onto the stage, with the world point to put them at. */
  readonly onFiles: (files: ReadonlyArray<File>, at: { x: number; y: number }) => void
  /** The part of the viewport (given its size) the docked editor and the previews leave free; Fit and placement use it. Defaults to the whole viewport. */
  readonly free?: (size: { readonly width: number; readonly height: number }) => Rect
  /** Something dragged from the composer is over the stage, which highlights like a file drag. */
  readonly over?: boolean
  readonly ref?: (stage: StageHandle) => void
  /** The items, drawn in world space with the camera they can read the scale from. */
  readonly children: (camera: () => Camera) => JSX.Element
}) => {
  let viewport!: HTMLDivElement
  let world!: HTMLDivElement
  const [camera, setCamera] = createSignal<Camera>({ x: 0, y: 0, z: 1 })
  const [dragging, setDragging] = createSignal(false)
  const highlighted = () => dragging() || props.over === true

  const freeRect = (): Rect => {
    const r = viewport.getBoundingClientRect()

    return props.free?.({ width: r.width, height: r.height }) ?? { x: 0, y: 0, width: r.width, height: r.height }
  }

  /** The free region's far edges as a size from the viewport's corner: an item may not be pushed past them. */
  const visible = () => {
    const free = freeRect()

    return { width: Math.max(0, free.x + free.width), height: Math.max(0, free.y + free.height) }
  }

  const fitAll = () => {
    const free = freeRect()

    if (free.width <= 0 || free.height <= 0) return
    const at = fit(free, boundsOf(props.items))
    setCamera({ ...at, x: at.x + free.x, y: at.y + free.y })
  }

  const zoomBy = (factor: number) => {
    const free = freeRect()
    setCamera(zoomAt(camera(), free.x + free.width / 2, free.y + free.height / 2, factor))
  }

  const isBackground = (target: EventTarget | null) => target === viewport || target === world
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") === true

  const worldAt = (clientX: number, clientY: number) => {
    const r = viewport.getBoundingClientRect()

    return toWorld(camera(), clientX - r.left, clientY - r.top)
  }

  const worldAtVisible = (clientX: number, clientY: number, size: { readonly w: number; readonly h: number }) => {
    const r = viewport.getBoundingClientRect()
    const area = visible()

    return toWorld(
      camera(),
      Math.min(clientX - r.left, Math.max(0, area.width - size.w * camera().z)),
      Math.min(clientY - r.top, Math.max(0, area.height - size.h * camera().z)),
    )
  }

  const keep = (item: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }, x: number, y: number) =>
    keepVisible(camera(), visible(), item, { x, y })

  // Runs once the viewport is in the document and has a size.
  createEffect(() => undefined, () => {
    fitAll()
    props.ref?.({ worldAt, worldAtVisible, keepVisible: keep })
    onCleanup(attachCanvasGestures(viewport, { get: camera, set: setCamera, isBackground, onFit: fitAll }))

    // Pasted files land mid-stage unless something editable (the composer's text boxes) has the paste.
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target instanceof Element ? e.target : null

      if (target?.closest("input, textarea, [contenteditable], [data-composer]")) return
      const files = [...(e.clipboardData?.files ?? [])]
      const free = freeRect()

      if (files.length === 0 || free.width === 0) return
      e.preventDefault()
      props.onFiles(files, toWorld(camera(), free.x + free.width / 2, free.y + Math.max(0, free.height - 220 * camera().z)))
    }

    document.addEventListener("paste", onPaste)
    onCleanup(() => document.removeEventListener("paste", onPaste))
  })

  return (
    <div
      ref={(el) => (viewport = el)}
      class={[
        "absolute inset-0 touch-none overflow-hidden select-none [background-image:radial-gradient(circle,var(--color-control)_1px,transparent_1.2px)]",
        highlighted() ? "ring-2 ring-ring/40 ring-inset" : "",
      ]}
      style={{
        "background-size": `${GRID * camera().z}px ${GRID * camera().z}px`,
        "background-position": `${camera().x}px ${camera().y}px`,
      }}
      role="region"
      aria-label="Canvas"
      data-testid="stage"
      data-drop="canvas"
      data-zoom={camera().z}
      onDragOver={(e) => hasFiles(e) && e.preventDefault()}
      onDragEnter={(e) => hasFiles(e) && setDragging(true)}
      onDragLeave={(e) => (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) || setDragging(false)}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragging(false)
        const files = [...e.dataTransfer!.files]

        const at = files.some((file) => ["text/plain", "text/markdown"].includes(file.type) || /\.(txt|md)$/i.test(file.name))
          ? worldAtVisible(e.clientX, e.clientY, NOTE_SIZE)
          : worldAt(e.clientX, e.clientY)

        props.onFiles(files, at)
      }}
    >
      <div ref={(el) => (world = el)} class="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${camera().x}px, ${camera().y}px) scale(${camera().z})` }} data-testid="world">
        {props.children(camera)}
      </div>
      <div class="absolute top-3 right-3 flex items-center gap-2">
        <div class="flex items-center gap-1 rounded-field border border-border bg-card p-1 shadow-sm">
          <Button variant="ghost" size="icon-sm" type="button" aria-label="Zoom out" disabled={camera().z <= ZOOM.min} onClick={() => zoomBy(1 / 1.25)}>−</Button>
          <span class="min-w-11 text-center t-meta tabular-nums text-muted-foreground">{Math.round(camera().z * 100)}%</span>
          <Button variant="ghost" size="icon-sm" type="button" aria-label="Zoom in" disabled={camera().z >= ZOOM.max} onClick={() => zoomBy(1.25)}>+</Button>
          <Button variant="ghost" size="sm" type="button" onClick={fitAll}>Fit</Button>
        </div>
      </div>
    </div>
  )
}
