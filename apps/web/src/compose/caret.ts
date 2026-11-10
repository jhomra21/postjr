/** What decides where a textarea wraps its lines and how tall they are. */
const LAYOUT = [
  "box-sizing", "width", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "font-family", "font-size", "font-style", "font-weight", "line-height", "letter-spacing", "word-spacing",
  "text-transform", "text-indent", "text-align", "tab-size", "direction",
]

/**
 * The line a textarea's caret is on, as viewport coordinates. A textarea
 * reports no caret position, so the text up to the caret is laid out in a
 * hidden copy with the same wrapping and the end of it is measured.
 */
export const caretLine = (field: HTMLTextAreaElement, caret: number) => {
  const style = getComputedStyle(field)
  const mirror = document.createElement("div")

  for (const name of LAYOUT) mirror.style.setProperty(name, style.getPropertyValue(name))
  mirror.style.cssText += "position:absolute;visibility:hidden;top:0;left:0;white-space:pre-wrap;overflow-wrap:break-word"
  mirror.textContent = field.value.slice(0, caret)
  const marker = document.createElement("span")
  marker.style.cssText = "display:inline-block;vertical-align:top;height:1lh"
  mirror.append(marker)
  document.body.append(mirror)
  const { offsetTop, offsetHeight } = marker
  mirror.remove()
  const top = field.getBoundingClientRect().top + offsetTop - field.scrollTop

  return { top, bottom: top + offsetHeight }
}
