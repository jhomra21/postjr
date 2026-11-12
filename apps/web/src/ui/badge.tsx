// The one state mark: a 6px dot in the state's colour, then the label in the state's ink, on a quiet tint, one shape and one weight for every state.
// Counts are text, not badges: a pill says "this is a state".
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

/** The tint and ink of the pill, and the colour of its dot. */
const VARIANTS = {
  /** In flight (Publishing): the one solid pill, so work happening now never reads as work still to come. */
  default: { tint: "bg-primary text-primary-foreground", dot: "bg-white" },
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

const StateDot = (props: { readonly variant: BadgeVariant }) => <i class={`size-1.5 shrink-0 rounded-full ${VARIANTS[props.variant].dot}`} aria-hidden="true" />

/** `small` is the mark for a card too tight for the full pill: the same dot and word, 20px tall. Inside a container under 170px wide Scheduled and Published keep the dot and give up the word (it stays for screen readers); Failed keeps its word. */
export const Badge = (props: JSX.HTMLAttributes<HTMLSpanElement> & { readonly variant?: BadgeVariant; readonly small?: boolean }) => {
  const variant = () => props.variant ?? "default"

  return (
    <span
      data-slot="badge"
      data-variant={variant()}
      {...omit(props, "variant", "small", "class", "children")}
      class={["inline-flex w-fit shrink-0 items-center rounded-full t-control whitespace-nowrap", props.small ? "h-5 gap-1 px-1" : "h-6 gap-1.5 px-2", VARIANTS[variant()].tint, props.class]}
    >
      <StateDot variant={variant()} />
      <span class={["min-w-0 truncate", props.small && variant() !== "destructive" && "@max-[170px]:sr-only"]}>{props.children}</span>
    </span>
  )
}
