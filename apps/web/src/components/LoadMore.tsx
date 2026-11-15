import { Show } from "solid-js"
import type { Pages } from "../api.ts"
import { Button } from "../ui/button.tsx"

/** Under a list the API cuts at a page: reads the next page, and goes once the last one came up short. A read that failed says so above the button, which tries again. */
export const LoadMore = (props: { pages: Pages<unknown>; class?: string }) => (
  <Show when={props.pages.more()}>
    <Show when={props.pages.failed()}>
      <p class="t-meta text-rust-ink" role="alert">Could not load more. Check your connection and try again.</p>
    </Show>
    <Button class={props.class} variant="ghost" size="sm" type="button" onClick={props.pages.loadMore}>
      {props.pages.failed() ? "Try again" : "Load more"}
    </Button>
  </Show>
)
