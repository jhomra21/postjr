import { createSignal, onCleanup } from "solid-js"
import { readStored, writeStored } from "./storage.ts"

const COLLAPSED_KEY = "j-post.sidebar-collapsed"

/** The modifier key's name on this machine, for hints such as "Ctrl K". */
export const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"

/** Whether the desktop sidebar is the icon rail. Kept in this browser only; storage that is blocked just means it forgets. */
export const createSidebarState = () => {
  const [collapsed, setCollapsed] = createSignal(readStored(COLLAPSED_KEY) === "1")

  const toggle = () => {
    const next = !collapsed()
    setCollapsed(next)
    writeStored(COLLAPSED_KEY, next ? "1" : "0")
  }

  return [collapsed, toggle] as const
}

/**
 * Whether the page has scrolled at all, as an attribute on the root element. A browser that cannot tie the sticky page head's morph to
 * the scroll position (styles.css, "The sticky page head"), and reduced motion, draw the head full at the top and compact anywhere
 * else. An IntersectionObserver on a sentinel at the top of the page reports it, so nothing listens to scroll events.
 */
export const watchScrolled = (sentinel: HTMLElement) => {
  const root = document.documentElement
  const observer = new IntersectionObserver(([entry]) => root.toggleAttribute("data-scrolled", !entry!.isIntersecting))

  observer.observe(sentinel)
  onCleanup(() => {
    observer.disconnect()
    root.removeAttribute("data-scrolled")
  })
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
