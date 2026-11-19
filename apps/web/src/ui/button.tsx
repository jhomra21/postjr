// Button adapted from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/button) and Cloudflare Kumo (MIT, https://github.com/cloudflare/kumo/blob/main/packages/kumo/src/components/button/button.tsx), ported to Solid 2 with Ferry sizes: a 34px rounded-field control (44px on a coarse pointer).
import type { JSX } from "@solidjs/web"
import { omit, Show } from "solid-js"
import { Spinner } from "./spinner.tsx"

const BASE =
  "group/button relative inline-flex shrink-0 items-center justify-center gap-1.5 rounded-field border-0 shadow-xs t-control whitespace-nowrap outline-hidden focus-visible:ring-2 focus-visible:ring-primary transition-[background-color,color,scale] duration-100 ease-out select-none active:scale-[.97] disabled:pointer-events-none disabled:opacity-50 disabled:aria-busy:opacity-100 motion-reduce:transition-none motion-reduce:active:scale-100 [&_svg]:pointer-events-none [&_svg]:shrink-0"

const VARIANTS = {
  default: "btn-emphasis relative overflow-hidden bg-(--button-emphasis-bg) text-white ring ring-(--button-emphasis-ring) hover:bg-primary-hover",
  secondary: "ring ring-control bg-secondary text-secondary-foreground hover:bg-accent",
  outline: "ring ring-control bg-transparent hover:bg-accent hover:text-accent-foreground hover:ring-primary/25",
  destructive: "ring ring-control bg-card text-rust-ink hover:bg-rust-bg hover:ring-rust-ink/30",
  ghost: "ring-0 shadow-none text-muted-foreground hover:bg-accent hover:text-accent-foreground",
  link: "ring-0 shadow-none text-primary underline underline-offset-2 hover:text-primary-hover",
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

const ICON_LEADING_PADDING: Record<ButtonSize, string> = {
  default: "pl-2.5",
  sm: "pl-1.5",
  lg: "pl-4",
  icon: "",
  "icon-sm": "",
}

export interface ButtonStyle {
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  readonly class?: JSX.ClassValue
}

/** The classes of a button, for links and labels that should look like one. */
export const buttonVariants = (style: ButtonStyle = {}): JSX.ClassValue => [BASE, VARIANTS[style.variant ?? "default"], SIZES[style.size ?? "default"], style.class]

export type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> &
  Omit<ButtonStyle, "class"> & {
    /** The action waits on the network in front of the person: a spinner covers the label (which keeps its room, so the button does not resize), the button reads busy, and a second press does nothing. */
    readonly pending?: boolean
    /** A 16px mark left of the label. While `pending` the spinner takes its place in the same 16px slot, and the label stays visible. */
    readonly icon?: JSX.Element
  }

export const Button = (props: ButtonProps) => (
  <button
    data-slot="button"
    data-variant={props.variant ?? "default"}
    data-size={props.size ?? "default"}
    {...omit(props, "variant", "size", "class", "pending", "icon", "children", "disabled")}
    disabled={props.disabled || props.pending}
    aria-busy={props.pending ? "true" : undefined}
    class={[buttonVariants(props), props.icon && props.children ? ICON_LEADING_PADDING[props.size ?? "default"] : ""]}
  >
    <Show when={(props.variant ?? "default") === "default"}>
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 rounded-[inherit] bg-linear-to-b from-(--button-emphasis-gradient-start) to-primary shadow-[inset_0_1px_0_0_var(--button-emphasis-bg)] group-hover/button:from-(--button-emphasis-bg)"
      />
    </Show>
    <Show
      when={props.icon}
      fallback={
        <>
          <Show when={props.pending}><Spinner class="absolute z-20" /></Show>
          <span class={props.pending ? "relative z-10 inline-flex items-center gap-1.5 opacity-0" : "relative z-10 inline-flex items-center gap-1.5"}>{props.children}</span>
        </>
      }
    >
      <span data-slot="button-icon" class="relative inline-flex size-4 shrink-0 items-center justify-center">
        <Show when={props.pending} fallback={props.icon}><Spinner /></Show>
      </span>
      <span class="relative">{props.children}</span>
    </Show>
  </button>
)
