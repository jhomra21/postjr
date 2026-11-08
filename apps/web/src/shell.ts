import { createSignal, onCleanup } from "solid-js"

const COLLAPSED_KEY = "j-post.sidebar-collapsed"

/** The modifier key's name on this machine, for hints such as "Ctrl K". */
export const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"

/** Whether the desktop sidebar is the icon rail. Kept in this browser only; storage that is blocked just means it forgets. */
export const createSidebarState = () => {
  const stored = () => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) === "1"
    } catch {
      return false
    }
  }
  const [collapsed, setCollapsed] = createSignal(stored())
  const toggle = () => {
    const next = !collapsed()
    setCollapsed(next)
    try {
      localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0")
    } catch {
      // The choice still holds for this page.
    }
  }
  return [collapsed, toggle] as const
}

/**
 * Ctrl/Cmd+K and Ctrl/Cmd+B for the signed-in shell. A modal dialog that is
 * already open keeps both keys, except that Ctrl/Cmd+K closes the palette.
 */
export const useShortcuts = (handlers: { palette: () => void; sidebar: () => void; paletteOpen: () => boolean }) => {
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.repeat) return
    const modalOpen = document.querySelector("dialog[open]") !== null
    const key = event.key.toLowerCase()
    if (key === "k") {
      event.preventDefault()
      if (handlers.paletteOpen() || !modalOpen) handlers.palette()
    } else if (key === "b" && !modalOpen) {
      event.preventDefault()
      handlers.sidebar()
    }
  }
  document.addEventListener("keydown", onKeyDown)
  onCleanup(() => document.removeEventListener("keydown", onKeyDown))
}
