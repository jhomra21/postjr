// The one state mark: a 6px dot in the state's colour, then the label in the state's ink, on a quiet tint, one shape and one weight for every state.
// Counts are text, not badges: a pill says "this is a state".
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

/** The tint and ink of the pill, and the colour of its dot. */
const VARIANTS = {
  /** In flight (Publishing). */
  default: { tint: "bg-sea-soft text-primary-hover", dot: "bg-primary" },
  secondary: { tint: "bg-accent text-accent-foreground", dot: "bg-muted-foreground" },
  destructive: { tint: "bg-rust-soft text-rust-ink", dot: "bg-destructive" },
  outline: { tint: "bg-accent/60 text-muted-foreground", dot: "bg-muted-foreground" },
  /** Still to come (Scheduled). */
  sea: { tint: "bg-sea-soft text-primary-hover", dot: "bg-primary/55" },
  moss: { tint: "bg-moss-soft text-moss-ink", dot: "bg-moss" },
  /** Held for a person: approval, reconnecting. */
  ochre: { tint: "bg-ochre-soft text-ochre-ink", dot: "bg-ochre" },
  held: { tint: "bg-ochre-soft text-ochre-ink", dot: "bg-ochre" },
}

export type BadgeVariant = keyof typeof VARIANTS

/** The state's dot alone, for a card too small for its word. */
export const StateDot = (props: { readonly variant: BadgeVariant }) => <i class={`size-1.5 shrink-0 rounded-full ${VARIANTS[props.variant].dot}`} aria-hidden="true" />

export const Badge = (props: JSX.HTMLAttributes<HTMLSpanElement> & { readonly variant?: BadgeVariant }) => {
  const variant = () => props.variant ?? "default"

  return (
    <span
      data-slot="badge"
      data-variant={variant()}
      {...omit(props, "variant", "class", "children")}
      class={["inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-full px-2 t-control whitespace-nowrap", VARIANTS[variant()].tint, props.class]}
    >
      <StateDot variant={variant()} />
      <span class="min-w-0 truncate">{props.children}</span>
    </span>
  )
}
