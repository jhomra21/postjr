import { Show } from "solid-js"
import type { Pages } from "../api.ts"
import { Button } from "../ui/button.tsx"

/** Under a list the API cuts at a page: reads the next page, and goes once the last one came up short. */
export const LoadMore = (props: { pages: Pages<unknown>; class?: string }) => (
  <Show when={props.pages.more()}>
    <Button class={props.class} variant="ghost" size="sm" type="button" onClick={props.pages.loadMore}>
      Load more
    </Button>
  </Show>
)
