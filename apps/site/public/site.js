// Classic / Agentic tabs. Without this script both panels stay visible (see .js in site.css).
document.documentElement.classList.add("js")

// The script sits in <head> so .js is set before first paint; the tabs exist once the page is parsed.
document.addEventListener("DOMContentLoaded", () => {
  for (const list of document.querySelectorAll("[role=tablist]")) wire(list)
})

function wire(list) {
  const tabs = [...list.querySelectorAll("[role=tab]")]

  const select = (chosen, focus) => {
    for (const tab of tabs) {
      const on = tab === chosen
      const panel = document.getElementById(tab.getAttribute("aria-controls"))

      tab.setAttribute("aria-selected", String(on))
      tab.tabIndex = on ? 0 : -1

      if (panel) panel.hidden = !on
    }

    if (focus) chosen.focus()
  }

  list.addEventListener("click", (event) => {
    const tab = event.target.closest("[role=tab]")

    if (tab) select(tab, false)
  })

  list.addEventListener("keydown", (event) => {
    const at = tabs.indexOf(document.activeElement)
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key]

    if (at < 0 || next === undefined) return

    event.preventDefault()
    select(tabs[(next + tabs.length) % tabs.length], true)
  })

  select(tabs.find((tab) => tab.getAttribute("aria-selected") === "true") ?? tabs[0], false)
}
