// Input from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/input), ported to Solid 2. The edge is `input` (3.2:1), the AA floor for controls.
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

/** The field classes, shared with Textarea and the few native selects. */
export const inputClass =
  "w-full min-w-0 rounded-field border border-input bg-card px-3 py-2 t-input text-foreground outline-none placeholder:text-faint disabled:cursor-not-allowed disabled:opacity-50 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 aria-invalid:border-destructive"

export const Input = (props: JSX.InputHTMLAttributes<HTMLInputElement>) => <input data-slot="input" {...omit(props, "class")} class={[inputClass, "[@media(pointer:coarse)]:h-11", props.class]} />
