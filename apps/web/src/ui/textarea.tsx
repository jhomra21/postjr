// Textarea from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/textarea), ported to Solid 2.
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"
import { inputClass } from "./input.tsx"

export const Textarea = (props: JSX.TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea data-slot="textarea" {...omit(props, "class")} class={[inputClass, "min-h-16", props.class]} />
)
