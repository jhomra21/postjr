// Button from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/button), ported to Solid 2 with the Ferry sizes: a 34px rounded-field control (44px on a coarse pointer).
import type { JSX } from "@solidjs/web"
import { omit, Show } from "solid-js"

const BASE =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-field border t-control whitespace-nowrap transition-[background-color,color,scale] duration-100 ease-out select-none active:scale-[.97] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100 [&_svg]:pointer-events-none [&_svg]:shrink-0"

const VARIANTS = {
  // Each variant sets its own border colour: a transparent default in BASE would compete with `border-control` on equal specificity.
  default: "border-transparent bg-primary text-primary-foreground hover:bg-primary-hover",
  secondary: "border-control bg-secondary text-secondary-foreground hover:bg-accent",
  outline: "border-control bg-transparent hover:bg-accent hover:text-accent-foreground",
  destructive: "border-rust-ink/45 bg-card text-rust-ink hover:bg-rust-bg",
  ghost: "border-transparent text-muted-foreground hover:bg-accent hover:text-accent-foreground",
  link: "border-transparent text-primary underline underline-offset-2 hover:text-primary-hover",
}

const SIZES = {
  default: "h-[34px] px-3.5 [@media(pointer:coarse)]:h-11",
  sm: "h-7 px-2.5 [@media(pointer:coarse)]:h-11",
  lg: "h-10 px-5 [@media(pointer:coarse)]:h-11",
  icon: "size-[34px] [@media(pointer:coarse)]:size-11",
  "icon-sm": "size-7 [@media(pointer:coarse)]:size-11",
}

export type ButtonVariant = keyof typeof VARIANTS

export type ButtonSize = keyof typeof SIZES

export interface ButtonStyle {
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  readonly class?: JSX.ClassValue
}

/** The classes of a button, for links and labels that should look like one. */
export const buttonVariants = (style: ButtonStyle = {}): JSX.ClassValue => [BASE, VARIANTS[style.variant ?? "default"], SIZES[style.size ?? "default"], style.class]

export type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> & Omit<ButtonStyle, "class"> & {
  /** The action is running: the button is disabled, says so to assistive tech (`aria-busy`) and shows a spinner before its label. */
  readonly pending?: boolean
}

export const Button = (props: ButtonProps) => (
  <button
    data-slot="button"
    data-variant={props.variant ?? "default"}
    data-size={props.size ?? "default"}
    {...omit(props, "variant", "size", "class", "pending", "children")}
    aria-busy={props.pending ? "true" : undefined}
    disabled={props.disabled || props.pending}
    class={buttonVariants(props)}
  >
    <Show when={props.pending}>
      <svg class="size-4 animate-spin motion-reduce:animate-none" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <circle cx="8" cy="8" r="6" opacity=".25" />
        <path d="M14 8a6 6 0 0 0-6-6" />
      </svg>
    </Show>
    {props.children}
  </button>
)
