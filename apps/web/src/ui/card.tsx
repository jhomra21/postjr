// Card from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/card), ported to Solid 2: the Ferry's cream panel on the sand ground.
import type { JSX } from "@solidjs/web"
import { omit } from "solid-js"

/** The card classes, for hosts that must stay a `section`, `li` or `form`. */
export const cardClass = "card-surface"

/** The surface with the one card padding (`p-card`); pass `p-*` to override. */
export const Card = (props: JSX.HTMLAttributes<HTMLDivElement>) => <div data-slot="card" {...omit(props, "class")} class={["card", props.class]} />
