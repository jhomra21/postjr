// Tabs from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/tabs), ported to Solid 2 as a controlled list: the page owns the selected value and
// renders the panel. Only the selected tab is in the Tab order; Left and Right move the selection, Home and End jump to the ends.
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"
import { buttonVariants } from "./button.tsx"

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
  <div data-slot="tabs-list" role="tablist" onKeyDown={moveTab} {...omit(props, "class")} class={["flex flex-wrap gap-1 border-b border-border", props.class]} />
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
      buttonVariants({ variant: "ghost", size: "default" }),
      "relative h-10 after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full [@media(pointer:coarse)]:h-11",
      props.selected ? "text-foreground after:bg-primary" : "text-muted-foreground hover:text-foreground",
      props.class,
    ]}
  />
)
