import { createSignal, onCleanup } from "solid-js"

const MINUTE_MS = 60_000

/**
 * The wall clock, moved on at each minute boundary while the page is shown, for a screen that draws the current time (the calendar's now
 * line, which day is today). One timeout aimed at the next boundary, not an interval: an interval drifts from the minute and keeps running
 * in a hidden tab. A tab coming back reads the clock at once, since timers in a hidden tab are throttled or paused.
 */
export const useMinute = () => {
  const [now, setNow] = createSignal(new Date(), { equals: false })
  let timer: ReturnType<typeof setTimeout> | undefined

  const tick = () => {
    clearTimeout(timer)
    setNow(new Date())
    timer = document.hidden ? undefined : setTimeout(tick, MINUTE_MS - (Date.now() % MINUTE_MS))
  }

  const onVisible = () => {
    if (document.hidden) clearTimeout(timer)
    else tick()
  }

  timer = setTimeout(tick, MINUTE_MS - (Date.now() % MINUTE_MS))
  document.addEventListener("visibilitychange", onVisible)
  onCleanup(() => {
    clearTimeout(timer)
    document.removeEventListener("visibilitychange", onVisible)
  })

  return now
}
