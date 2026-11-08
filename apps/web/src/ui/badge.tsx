// Badge from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/badge), ported to Solid 2, with the Ferry state tints (sea, moss, ochre).
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

const VARIANTS = {
  default: "bg-primary text-primary-foreground",
  secondary: "bg-accent text-accent-foreground",
  destructive: "bg-rust-soft text-rust-ink",
  outline: "border border-control font-medium text-muted-foreground",
  sea: "bg-sea-soft text-primary",
  moss: "bg-moss-soft text-moss",
  ochre: "bg-ochre-soft text-ochre-ink",
}

export type BadgeVariant = keyof typeof VARIANTS

export const Badge = (props: JSX.HTMLAttributes<HTMLSpanElement> & { readonly variant?: BadgeVariant }) => (
  <span
    data-slot="badge"
    data-variant={props.variant ?? "default"}
    {...omit(props, "variant", "class")}
    class={["inline-flex h-5 w-fit shrink-0 items-center gap-1 rounded-full px-[7px] text-[11px] font-semibold whitespace-nowrap [&>svg]:size-3", VARIANTS[props.variant ?? "default"], props.class]}
  />
)
