import { type Camera, pan, zoomAt } from "./camera.ts"

/** Wheel deltas per `deltaMode` unit: pixels, lines, pages. */
const DELTA_SCALE = [1, 16, 600] as const

/** One wheel notch moves at most this far, so a mouse with a coarse wheel does not fling the view. */
const MAX_NOTCH = 50

/** Pointer travel under this is a click, not a drag. */
export const CLICK_SLOP = 4

interface Pointer {
  readonly x: number
  readonly y: number
}

const at = (viewport: HTMLElement, e: { clientX: number; clientY: number }): Pointer => {
  const r = viewport.getBoundingClientRect()

  return { x: e.clientX - r.left, y: e.clientY - r.top }
}

const notch = (delta: number, mode: number) => Math.max(-MAX_NOTCH, Math.min(MAX_NOTCH, delta * (DELTA_SCALE[mode] ?? 1)))

/**
 * Pan, zoom and two-finger gestures on the stage. The wheel listener is not
 * passive so the page never scrolls and the browser never runs its own
 * Ctrl+wheel zoom; a trackpad pinch arrives as Ctrl+wheel and shares the
 * path. Each event writes the camera once: one transform per event is
 * cheaper than batching it. Pointer pans are absolute from the press, so a
 * long drag accumulates no rounding. Returns the cleanup.
 */
export const attachCanvasGestures = (
  viewport: HTMLElement,
  o: {
    readonly get: () => Camera
    readonly set: (camera: Camera) => void
    /** The element whose own surface (not an item on it) starts a pan or a fit. */
    readonly isBackground: (target: EventTarget | null) => boolean
    readonly onFit: () => void
  },
) => {
  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const dx = notch(e.deltaX, e.deltaMode)
    const dy = notch(e.deltaY, e.deltaMode)
    const p = at(viewport, e)
    o.set(e.ctrlKey || e.metaKey ? zoomAt(o.get(), p.x, p.y, Math.exp(-dy * 0.01)) : pan(o.get(), -dx, -dy))
  }

  /** Active pointers: a mouse or pen pan has one; two touches pan and pinch. */
  const pointers = new Map<number, Pointer>()
  let start: { camera: Camera; pointer: Pointer } | null = null

  const end = () => {
    start = null
    pointers.clear()
  }

  const onPointerDown = (e: PointerEvent) => {
    const panning = e.button === 1 || (e.button === 0 && o.isBackground(e.target))

    if (!panning && e.pointerType !== "touch") return

    if (e.pointerType === "touch" && pointers.size === 0 && !o.isBackground(e.target)) return
    pointers.set(e.pointerId, at(viewport, e))
    viewport.setPointerCapture(e.pointerId)
    start = { camera: o.get(), pointer: at(viewport, e) }
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!start || !pointers.has(e.pointerId)) return
    const p = at(viewport, e)

    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      const before = { mid: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 }, span: Math.hypot(a!.x - b!.x, a!.y - b!.y) }
      pointers.set(e.pointerId, p)
      const [c, d] = [...pointers.values()]
      const after = { mid: { x: (c!.x + d!.x) / 2, y: (c!.y + d!.y) / 2 }, span: Math.hypot(c!.x - d!.x, c!.y - d!.y) }
      const moved = pan(o.get(), after.mid.x - before.mid.x, after.mid.y - before.mid.y)
      o.set(before.span > 0 ? zoomAt(moved, after.mid.x, after.mid.y, after.span / before.span) : moved)

      return
    }

    pointers.set(e.pointerId, p)
    o.set({ ...start.camera, x: start.camera.x + (p.x - start.pointer.x), y: start.camera.y + (p.y - start.pointer.y) })
  }

  const onPointerUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId)

    if (pointers.size === 0) end()
    // The remaining finger pans from where it is now.
    else start = { camera: o.get(), pointer: [...pointers.values()][0]! }
  }

  const onDoubleClick = (e: MouseEvent) => {
    if (o.isBackground(e.target)) o.onFit()
  }

  viewport.addEventListener("wheel", onWheel, { passive: false })
  viewport.addEventListener("pointerdown", onPointerDown)
  viewport.addEventListener("pointermove", onPointerMove)
  viewport.addEventListener("pointerup", onPointerUp)
  viewport.addEventListener("pointercancel", onPointerUp)
  viewport.addEventListener("dblclick", onDoubleClick)
  // The key-up or pointer-up never arrives when focus leaves mid-gesture.
  window.addEventListener("blur", end)

  return () => {
    viewport.removeEventListener("wheel", onWheel)
    viewport.removeEventListener("pointerdown", onPointerDown)
    viewport.removeEventListener("pointermove", onPointerMove)
    viewport.removeEventListener("pointerup", onPointerUp)
    viewport.removeEventListener("pointercancel", onPointerUp)
    viewport.removeEventListener("dblclick", onDoubleClick)
    window.removeEventListener("blur", end)
  }
}

/** World pixels one arrow key moves an item; Shift moves eight times as far. */
const ARROW_STEP = 8

/** The world offset an arrow key moves a focused item by, or null for any other key. */
export const arrowStep = (e: KeyboardEvent): readonly [number, number] | null => {
  const step = (e.shiftKey ? 8 : 1) * ARROW_STEP

  switch (e.key) {
    case "ArrowLeft": return [-step, 0]
    case "ArrowRight": return [step, 0]
    case "ArrowUp": return [0, -step]
    case "ArrowDown": return [0, step]
    default: return null
  }
}

/** The drop target under a pointer: an element marked `data-drop`, by its value. */
export const dropTargetAt = (e: { readonly clientX: number; readonly clientY: number }) =>
  document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null

/**
 * Moves one element by pointer: `onStart` at the press, `onMove` with the
 * screen offset from the press (absolute, not incremental) and the event, so
 * a drop target can be read under the pointer, `onEnd` with whether it was a
 * drag or a click. The element captures the pointer, so the gesture survives
 * leaving it. A drag that ends on the element is not also a click of it.
 */
export const attachItemDrag = (
  el: HTMLElement,
  o: { readonly onStart: () => void; readonly onMove: (dx: number, dy: number, e: PointerEvent) => void; readonly onEnd: (dragged: boolean, e: PointerEvent) => void },
) => {
  let press: { id: number; x: number; y: number; dragged: boolean } | null = null
  let swallowClick = false

  const onPointerDown = (e: PointerEvent) => {
    // A button inside the item (remove) is a click, not a drag: capturing the pointer here would take the click from it.
    const button = e.target instanceof Element ? e.target.closest("button") : null

    if (e.button !== 0 || (button && button !== el)) return
    // The stage would start a pan.
    e.stopPropagation()
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, dragged: false }
    el.setPointerCapture(e.pointerId)
    o.onStart()
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return
    const dx = e.clientX - press.x
    const dy = e.clientY - press.y

    if (!press.dragged && Math.hypot(dx, dy) < CLICK_SLOP) return
    press.dragged = true
    o.onMove(dx, dy, e)
  }

  const onPointerUp = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return
    const { dragged } = press
    press = null
    swallowClick = dragged
    o.onEnd(dragged, e)
  }

  const onClick = (e: MouseEvent) => {
    if (!swallowClick) return
    swallowClick = false
    e.stopPropagation()
    e.preventDefault()
  }

  el.addEventListener("pointerdown", onPointerDown)
  el.addEventListener("pointermove", onPointerMove)
  el.addEventListener("pointerup", onPointerUp)
  el.addEventListener("pointercancel", onPointerUp)
  el.addEventListener("click", onClick, true)

  return () => {
    el.removeEventListener("pointerdown", onPointerDown)
    el.removeEventListener("pointermove", onPointerMove)
    el.removeEventListener("pointerup", onPointerUp)
    el.removeEventListener("pointercancel", onPointerUp)
    el.removeEventListener("click", onClick, true)
  }
}
