import { type Accessor, createEffect, createSignal, untrack } from "solid-js"

/** The element's own running finite transitions, ::backdrop included. A descendant's hover fade or an infinite spinner must not hold a close. */
const exiting = (element: HTMLElement) =>
  element
    .getAnimations({ subtree: true })
    .filter(({ effect, pending, playState }) => effect instanceof KeyframeEffect && effect.target === element && (pending || playState === "running") && effect.getComputedTiming().endTime !== Infinity)

/**
 * Marks the element closed, so its `[data-state="closed"]` transition runs, and calls `close` once that has finished.
 * Safari has no CSS `overlay` property, so the top layer is left by hand when the exit is over, in the task it ends in: no frame shows the open style.
 * The returned cleanup cancels the close; a reopen sets `data-state="open"` and the transition reverses from where it is.
 */
export const exitPresence = (element: HTMLElement, close: () => void) => {
  const cancel = new AbortController()
  element.dataset.state = "closed"

  const settle = () => {
    const running = exiting(element)

    if (running.length === 0) close()
    // A retargeted transition cancels its predecessor, so look again once these settle.
    else void Promise.allSettled(running.map((animation) => animation.finished)).then(() => cancel.signal.aborted || settle())
  }

  settle()

  return () => cancel.abort()
}

/** Like solid-primitives' presence accessor, but the element's own transitions decide when it goes, not a timer. */
export const createPresence = (open: Accessor<boolean>, onExit?: (element: HTMLElement) => void) => {
  const [mounted, setMounted] = createSignal(untrack(open))
  const [element, setElement] = createSignal<HTMLElement>()

  createEffect(() => [open(), element()] as const, ([visible, node]) => {
    if (visible) {
      setMounted(true)

      if (node) node.dataset.state = "open"
    } else if (node) {
      return exitPresence(node, () => {
        onExit?.(node)
        setMounted(false)
      })
    } else setMounted(false)
  })

  return { mounted, ref: (node: HTMLElement) => setElement(node) }
}
