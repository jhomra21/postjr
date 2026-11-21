// Classic / Agentic tabs. Without this script both panels stay visible (see .js in site.css).
document.documentElement.classList.add("js")

// The script sits in <head> so .js is set before first paint; the tabs exist once the page is parsed.
document.addEventListener("DOMContentLoaded", () => {
  for (const list of document.querySelectorAll("[role=tablist]")) wire(list)
  reveal(document.querySelectorAll(".reveal"))
})

// A section below the hero rises in the first time it is on screen, and only then: one observer, each section let go once it shows. A page reloaded part way down shows what is in view at once.
// Sections already on screen when the page opens join the hero's arrival as one sequence: their parts continue after the demo (210ms in site.css) 30ms apart, instead of starting a second stagger of their own.
function reveal(sections) {
  let opening = true
  let delay = document.querySelector(".hero") ? 240 : 0

  const seen = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue

      if (opening) {
        for (const part of entry.target.children) {
          if (part.classList.contains("sr-only")) continue
          part.style.animationDelay = `${delay}ms`
          delay = Math.min(delay + 30, 480)
        }
      }

      entry.target.dataset.visible = ""
      seen.unobserve(entry.target)
    }

    opening = false
  }, { rootMargin: "0px 0px -10% 0px" })

  for (const section of sections) seen.observe(section)
}

// A tab's video plays muted and looping while its tab is open, without player controls; a click pauses or resumes it. A visitor who prefers reduced motion (or has no script) sees the poster and plays it from the player's own controls.
function playDemo(video, open) {
  if (!video) return

  if (!open) return video.pause()

  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return

  if (video.controls) {
    video.controls = false
    video.addEventListener("click", () => (video.paused ? video.play() : video.pause()))
  }

  // The small file for a phone, chosen before the video first loads.
  if (video.dataset.small && matchMedia("(max-width: 47.99rem)").matches) {
    video.src = video.dataset.small
    video.removeAttribute("data-small")
  }

  video.play().catch(() => undefined)
}

function wire(list) {
  const tabs = [...list.querySelectorAll("[role=tab]")]

  const select = (chosen, focus) => {
    for (const tab of tabs) {
      const on = tab === chosen
      const panel = document.getElementById(tab.getAttribute("aria-controls"))

      tab.setAttribute("aria-selected", String(on))
      tab.tabIndex = on ? 0 : -1

      if (panel) panel.hidden = !on

      playDemo(panel?.querySelector("video"), on)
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
