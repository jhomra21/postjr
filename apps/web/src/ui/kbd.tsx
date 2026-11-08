// Kbd from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/kbd), in the Ferry colours: one key cap.
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

export const Kbd = (props: JSX.HTMLAttributes<HTMLElement>) => (
  <kbd
    data-slot="kbd"
    {...omit(props, "class")}
    class={["inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-control bg-card px-[5px] font-sans text-[11px] leading-none font-medium text-muted-foreground", props.class]}
  />
)
