import { createSignal, onCleanup } from "solid-js"

/** Whether a media query matches, driven by the query's own change event, so nothing polls the window size. */
const useMedia = (media: string) => {
  const query = window.matchMedia(media)
  const [matches, setMatches] = createSignal(query.matches)
  const onChange = (event: MediaQueryListEvent) => setMatches(event.matches)
  query.addEventListener("change", onChange)
  onCleanup(() => query.removeEventListener("change", onChange))

  return matches
}

/** True below Tailwind's `md` breakpoint, where the sidebar folds into a top bar and the calendar grids give way to day lists. */
export const useNarrow = () => useMedia("(max-width: 767px)")

/** True from Tailwind's `lg` breakpoint, where a page's controls stay on its title's row. */
export const useWide = () => useMedia("(min-width: 1024px)")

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
 * the visual viewport reports it. Driven by focus and pointer events, so nothing polls.
 *
 * A press that takes focus from a field ends the focus only when it is released: whatever appears once focus is gone
 * (the composer's send bar) would otherwise come up under the pointer mid-press and take the release, so the button
 * pressed never got its click.
 */
export const useTextFocus = () => {
  const [focused, setFocused] = createSignal(isTextField(document.activeElement))
  let pressing = false

  const settle = (field: boolean) => {
    if (field) setFocused(true)
    else if (!pressing) setFocused(false)
  }

  const into = (event: FocusEvent) => settle(isTextField(event.target))
  const out = (event: FocusEvent) => settle(isTextField(event.relatedTarget))
  const down = () => void (pressing = true)

  const up = () => {
    pressing = false
    setFocused(isTextField(document.activeElement))
  }

  document.addEventListener("focusin", into)
  document.addEventListener("focusout", out)
  document.addEventListener("pointerdown", down, true)
  document.addEventListener("pointerup", up, true)
  document.addEventListener("pointercancel", up, true)
  onCleanup(() => {
    document.removeEventListener("focusin", into)
    document.removeEventListener("focusout", out)
    document.removeEventListener("pointerdown", down, true)
    document.removeEventListener("pointerup", up, true)
    document.removeEventListener("pointercancel", up, true)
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
