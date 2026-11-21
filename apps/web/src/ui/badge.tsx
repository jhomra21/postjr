// The one state mark: a 6px dot in the state's colour, then the label in the state's ink, on a quiet tint, one shape and one weight for every state.
// Counts are text, not badges: a pill says "this is a state".
import type { JSX } from "@solidjs/web"
import { omit, Show } from "solid-js"
import { Spinner } from "./spinner.tsx"

/** The tint and ink of the pill, and the colour of its dot. */
const VARIANTS = {
  /** In flight (Publishing): the one solid pill, so work happening now never reads as work still to come. Its dot is a spinner, so the pill shows the work is live. */
  default: { tint: "bg-primary text-primary-foreground", dot: "bg-white" },
  secondary: { tint: "bg-accent text-accent-foreground", dot: "bg-muted-foreground" },
  destructive: { tint: "bg-rust-soft text-rust-ink", dot: "bg-destructive" },
  outline: { tint: "bg-accent/60 text-muted-foreground", dot: "bg-muted-foreground" },
  /** Still to come (Scheduled). */
  sea: { tint: "bg-sea-soft text-primary-hover", dot: "bg-primary/55" },
  moss: { tint: "bg-moss-soft text-moss-ink", dot: "bg-moss" },
  /** Reconnecting. */
  ochre: { tint: "bg-ochre-soft text-ochre-ink", dot: "bg-ochre" },
  /** Waiting on a reviewer (Awaiting approval, Changes requested): a ring dot on a neutral pill, no hue near rust's, which belongs to failures. */
  review: { tint: "bg-accent text-accent-foreground ring-1 ring-muted-foreground/40 ring-inset", dot: "bg-transparent ring-[1.5px] ring-muted-foreground ring-inset" },
}

/** The states that are told by their mark alone inside a card under 170px wide: Scheduled, Published and Publishing (a spinner on the one solid pill). Every other state keeps its word. */
const DOT_ONLY: ReadonlyArray<BadgeVariant> = ["sea", "moss", "default"]

export type BadgeVariant = keyof typeof VARIANTS

/**
 * Where the word is given up (a small badge in a container under 170px), the dot alone must tell the two calm states apart without colour:
 * Published is a 12px check, Scheduled an open 8px ring.
 */
const StateDot = (props: { readonly variant: BadgeVariant; readonly small?: boolean; readonly busy?: boolean }) => {
  const dotOnly = () => props.small && DOT_ONLY.includes(props.variant)

  return (
    <Show
      when={!props.busy}
      fallback={<Spinner class={props.small ? "size-3" : "size-3.5"} />}
    >
      <i
        class={[
          "size-1.5 shrink-0 rounded-full",
          VARIANTS[props.variant].dot,
          dotOnly() && props.variant === "moss" && "@max-[170px]:hidden",
          dotOnly() && props.variant === "sea" && "@max-[170px]:size-2 @max-[170px]:bg-transparent @max-[170px]:ring-[1.5px] @max-[170px]:ring-primary/70 @max-[170px]:ring-inset",
        ]}
        aria-hidden="true"
      />
      {dotOnly() && props.variant === "moss" ? (
        <svg class="hidden size-3 shrink-0 text-moss @max-[170px]:block" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2.5 6.5 5 9l4.5-5.5" />
        </svg>
      ) : null}
    </Show>
  )
}

/** `small` is the mark for a card too tight for the full pill: the same dot and word, 20px tall. Inside a container under 170px wide Scheduled, Published and Publishing keep their mark and give up the word (it stays for screen readers); Failed and the review states keep theirs. */
export const Badge = (props: JSX.HTMLAttributes<HTMLSpanElement> & { readonly variant?: BadgeVariant; readonly small?: boolean }) => {
  const variant = () => props.variant ?? "default"

  return (
    <span
      data-slot="badge"
      data-variant={variant()}
      {...omit(props, "variant", "small", "class", "children")}
      class={["inline-flex w-fit shrink-0 items-center rounded-full t-control whitespace-nowrap transition-colors duration-200 ease-out motion-reduce:transition-none", props.small ? "h-5 gap-1 px-1" : "h-6 gap-1.5 px-2", VARIANTS[variant()].tint, props.class]}
    >
      <StateDot variant={variant()} small={props.small} busy={variant() === "default"} />
      <span class={["min-w-0 truncate", props.small && DOT_ONLY.includes(variant()) && "@max-[170px]:sr-only"]}>{props.children}</span>
    </span>
  )
}
