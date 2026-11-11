// Tabs from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/tabs), ported to Solid 2 as a controlled list: the page owns the selected value and
// renders the panel. Only the selected tab is in the Tab order; Left and Right move the selection, Home and End jump to the ends.
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

/** Where each key moves the selection from the tab at `at`: End wraps to the last tab through `at()`. */
const TAB_STEPS = new Map<string, (at: number) => number>([["ArrowRight", (at) => at + 1], ["ArrowLeft", (at) => at - 1], ["Home", () => 0], ["End", () => -1]])

const moveTab = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
  const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
  const at = tabs.findIndex((tab) => tab === document.activeElement)
  const to = TAB_STEPS.get(e.key)?.(at)

  if (at < 0 || to === undefined) return
  e.preventDefault()
  const next = tabs.at(to % tabs.length)
  next?.focus()
  next?.click()
}

export const TabsList = (props: JSX.HTMLAttributes<HTMLDivElement>) => (
  <div data-slot="tabs-list" role="tablist" onKeyDown={moveTab} {...omit(props, "class")} class={["flex flex-wrap gap-1.5", props.class]} />
)

export const TabsTrigger = (props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { readonly selected: boolean }) => (
  <button
    data-slot="tabs-trigger"
    type="button"
    role="tab"
    aria-selected={props.selected ? "true" : "false"}
    tabindex={props.selected ? 0 : -1}
    {...omit(props, "class", "selected")}
    class={[
      "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-field px-3 text-[13px] font-medium [@media(pointer:coarse)]:h-11",
      props.selected ? "bg-sea-soft text-primary" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      props.class,
    ]}
  />
)
