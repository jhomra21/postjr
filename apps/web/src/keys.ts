import { onCleanup } from "solid-js"

const isField = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))

/**
 * Single-key shortcuts for the page that calls it, by `KeyboardEvent.key`
 * (letters in lower case). Chords with Ctrl, Cmd or Alt belong to the shell
 * (shell.ts), so a held modifier never fires one here. A text field, an open
 * dialog or an open menu keeps its keys. A binding that returns `false` did
 * not use the key, which then keeps its default.
 */
export const usePageKeys = (bindings: Readonly<Record<string, () => boolean | void>>) => {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.repeat || event.defaultPrevented) return

    if (isField(event.target) || document.querySelector("dialog[open]:not([data-state=closed]), [data-slot=popover-content][data-state=open]")) return
    const run = bindings[event.key.length === 1 ? event.key.toLowerCase() : event.key]

    if (!run || run() === false) return
    event.preventDefault()
  }

  document.addEventListener("keydown", onKeyDown)
  onCleanup(() => document.removeEventListener("keydown", onKeyDown))
}

const rows = () => [...document.querySelectorAll<HTMLElement>("main [data-row]")]

/** The row that holds focus, or has it on something inside. */
const focusedRow = () => document.activeElement?.closest<HTMLElement>("[data-row]") ?? null

/** Runs `act` on the element, or answers `false` (key unused) when there is none. */
const doTo = (el: HTMLElement | null | undefined, act: (el: HTMLElement) => void) => {
  if (!el) return false
  act(el)
}

const moveRow = (by: 1 | -1) => () => {
  const all = rows()

  if (all.length === 0) return false
  const at = all.indexOf(focusedRow()!)
  all[Math.min(Math.max(at + by, 0), all.length - 1)]!.focus()
}

/**
 * For a page of rows (`data-row`, with `tabindex="-1"` so they can take focus):
 * J and K move the focus ring down and up, X ticks the focused row's checkbox
 * (a row shows one only while it can be chosen), Enter opens its post, and "/"
 * focuses the page's search field (`data-search`). Spread into `usePageKeys`.
 * Enter acts only on a row itself, so it never takes over a focused button or link.
 */
export const rowKeys = {
  j: moveRow(1),
  k: moveRow(-1),
  x: () => doTo(focusedRow()?.querySelector<HTMLElement>('input[type="checkbox"]'), (box) => box.click()),
  Enter: () => {
    const row = document.activeElement

    return row?.hasAttribute("data-row") ? doTo(row.querySelector<HTMLElement>('a[href^="/posts/"]'), (link) => link.click()) : false
  },
  "/": () => doTo(document.querySelector<HTMLElement>("[data-search]"), (field) => field.focus()),
}
