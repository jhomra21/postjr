import { onCleanup } from "solid-js"

const isField = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))

/**
 * Single-key shortcuts for the page that calls it, by `KeyboardEvent.key`
 * (letters in lower case). Chords with Ctrl, Cmd or Alt belong to the shell
 * (shell.ts), so a held modifier never fires one here. A text field, an open
 * dialog or an open menu keeps its keys.
 */
export const usePageKeys = (bindings: Readonly<Record<string, () => void>>) => {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.repeat || event.defaultPrevented) return
    if (isField(event.target) || document.querySelector("dialog[open], [popover=auto]:popover-open")) return
    const run = bindings[event.key.length === 1 ? event.key.toLowerCase() : event.key]
    if (!run) return
    event.preventDefault()
    run()
  }
  document.addEventListener("keydown", onKeyDown)
  onCleanup(() => document.removeEventListener("keydown", onKeyDown))
}
