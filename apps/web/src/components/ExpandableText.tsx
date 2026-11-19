import { createSignal, onCleanup, Show } from "solid-js"

const CLAMP = { 2: "line-clamp-2", 3: "line-clamp-3" } as const

/**
 * A post's words as a link, clamped to `lines`. With `expandable`, and only when the clamp really cuts them, "Show full post" appears; it opens the rest in
 * place and "Show less" folds it back. The row's width decides the cut, so the button follows when the row resizes.
 */
export const ExpandableText = (props: { readonly text: string; readonly href: string; readonly lines?: 2 | 3; readonly expandable?: boolean; readonly compact?: boolean }) => {
  const [open, setOpen] = createSignal(false)
  const [cut, setCut] = createSignal(false)

  const observe = (el: HTMLElement) => {
    if (!props.expandable) return
    const observer = new ResizeObserver(() => setCut(open() || el.scrollHeight > el.clientHeight + 1))
    observer.observe(el)
    onCleanup(() => observer.disconnect())
  }

  return (
    <>
      <p class={[props.compact ? "t-post" : "t-task", "wrap-anywhere whitespace-pre-wrap", open() ? undefined : CLAMP[props.lines ?? 2]]} ref={observe}><a href={props.href}>{props.text.trim() ? props.text : "No text"}</a></p>
      <Show when={cut()}>
        <button
          class="t-meta relative z-10 -mx-1 inline-flex min-h-6 items-center rounded-field px-1 font-medium text-primary-hover hover:underline [@media(pointer:coarse)]:min-h-11"
          type="button"
          aria-expanded={open() ? "true" : "false"}
          onClick={() => setOpen(!open())}
        >
          {open() ? "Show less" : "Show full post"}
        </button>
      </Show>
    </>
  )
}
