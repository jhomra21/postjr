// Skeleton from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/skeleton), ported to Solid 2.
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

export const Skeleton = (props: JSX.HTMLAttributes<HTMLDivElement>) => (
  <div data-slot="skeleton" aria-hidden="true" {...omit(props, "class")} class={["animate-pulse rounded-md bg-accent motion-reduce:animate-none", props.class]} />
)
