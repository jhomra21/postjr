// Separator from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/separator), ported to Solid 2.
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

export const Separator = (props: JSX.HTMLAttributes<HTMLHRElement> & { readonly orientation?: "horizontal" | "vertical" }) => (
  <hr
    data-slot="separator"
    data-orientation={props.orientation ?? "horizontal"}
    {...omit(props, "orientation", "class")}
    class={["shrink-0 border-0 bg-border", props.orientation === "vertical" ? "h-full w-px" : "h-px w-full", props.class]}
  />
)
