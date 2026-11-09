// Switch from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/switch), ported to Solid 2 as a native checkbox with role="switch":
// the browser keeps the checked state, the keyboard and the form behaviour; the track and knob are drawn around it.
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

export const Switch = (props: Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "type" | "role">) => (
  <input
    data-slot="switch"
    type="checkbox"
    role="switch"
    {...omit(props, "class")}
    class={[
      "relative h-[18px] w-8 shrink-0 cursor-pointer appearance-none rounded-full bg-control transition-colors duration-150 before:absolute before:top-0.5 before:left-0.5 before:size-3.5 before:rounded-full before:bg-white before:transition-transform before:duration-150 checked:bg-primary checked:before:translate-x-3.5 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none motion-reduce:before:transition-none",
      props.class,
    ]}
  />
)
