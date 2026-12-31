import type { JSX } from "@solidjs/web"
import { useLocation } from "@solidjs/router"
import { createEffect, Errored } from "solid-js"
import { friendlyError } from "../form.ts"
import { refresh } from "../freshness.ts"
import { Button } from "../ui/button.tsx"

/** The message and Retry on their own, for a failure that no read throws (the session check). `reset` tries again. */
export const Failure = (props: { error: unknown; reset: () => void; compact?: boolean }) => {
  const location = useLocation()
  // The error belongs to the page that failed: going to another one starts clean.
  createEffect(
    () => location.pathname,
    (_path, previous) => {
      if (previous !== undefined) props.reset()
    },
  )

  return (
    <div
      role="alert"
      class={[
        "flex flex-col items-start gap-3 t-meta transition-[opacity,translate] duration-[180ms] ease-[var(--ease-out)] starting:translate-y-1 starting:opacity-0 motion-reduce:duration-[120ms] motion-reduce:starting:translate-y-0",
        props.compact ? "p-2.5 t-meta group-data-[state=collapsed]/sidebar:hidden" : "p-7",
      ]}
    >
      <p class="text-muted-foreground">{friendlyError(props.error, "Something went wrong loading this.")}</p>
      <Button
        variant="secondary"
        size={props.compact ? "sm" : undefined}
        onClick={() => {
          refresh()
          props.reset()
        }}
      >
        Retry
      </Button>
    </div>
  )
}

/** Shows a plain message and Retry when what it holds fails to load, so a failed request never leaves a skeleton or a blank page. */
export const LoadFailed = (props: { compact?: boolean; children: JSX.Element }) => (
  <Errored fallback={(error, reset) => <Failure error={error()} reset={reset} compact={props.compact} />}>{props.children}</Errored>
)
