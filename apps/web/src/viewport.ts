import { createSignal, onCleanup } from "solid-js"

/**
 * True below Tailwind's `md` breakpoint, where the sidebar folds into a top
 * bar and the calendar grids give way to day lists. Driven by the media
 * query's own change event, so nothing polls the window size.
 */
export const useNarrow = () => {
  const query = window.matchMedia("(max-width: 767px)")
  const [narrow, setNarrow] = createSignal(query.matches)
  const onChange = (event: MediaQueryListEvent) => setNarrow(event.matches)
  query.addEventListener("change", onChange)
  onCleanup(() => query.removeEventListener("change", onChange))

  return narrow
}

/**
 * Pixels the on-screen keyboard covers at the bottom of the page: what the
 * layout viewport has beyond the visual one. 0 with no keyboard or no
 * `visualViewport`. Driven by the visual viewport's own events.
 */
export const useKeyboardInset = () => {
  const viewport = window.visualViewport
  const [inset, setInset] = createSignal(0)

  if (!viewport) return inset
  const update = () => setInset(Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)))
  viewport.addEventListener("resize", update)
  viewport.addEventListener("scroll", update)
  onCleanup(() => {
    viewport.removeEventListener("resize", update)
    viewport.removeEventListener("scroll", update)
  })

  return inset
}

const isTextField = (element: EventTarget | null) =>
  element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "reset", "file", "range", "color", "image", "date", "datetime-local", "time", "month", "week"].includes(element.type))

/**
 * True while a field that takes typing has focus. On a phone that is when the keyboard is up or on its way, before
 * the visual viewport reports it. Driven by focus events, so nothing polls.
 */
export const useTextFocus = () => {
  const [focused, setFocused] = createSignal(isTextField(document.activeElement))
  const into = (event: FocusEvent) => setFocused(isTextField(event.target))
  const out = (event: FocusEvent) => setFocused(isTextField(event.relatedTarget))
  document.addEventListener("focusin", into)
  document.addEventListener("focusout", out)
  onCleanup(() => {
    document.removeEventListener("focusin", into)
    document.removeEventListener("focusout", out)
  })

  return focused
}

/** What the user can see: the visual viewport, which an on-screen keyboard or a pinch zoom shrinks while the layout viewport stays put. */
export const visibleArea = () => {
  const viewport = window.visualViewport
  const top = viewport?.offsetTop ?? 0

  return { top, bottom: top + (viewport?.height ?? window.innerHeight) }
}

/** Scrolls the focused text field above the keyboard when it sits behind it. */
export const revealFocusedField = () => {
  const viewport = window.visualViewport
  const field = document.activeElement

  if (!viewport || !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return
  const hidden = field.getBoundingClientRect().bottom - (viewport.offsetTop + viewport.height)

  if (hidden > 0) window.scrollBy(0, hidden + 12)
}
