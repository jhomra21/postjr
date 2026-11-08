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
