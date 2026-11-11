import type { Publication } from "@j-post/domain/api"
import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"
import { STATE_BADGES, STATE_LABELS } from "../format.ts"
import { Badge } from "../ui/badge.tsx"
import { type AccountChannel, AccountStack } from "./Account.tsx"
import { PostThumb } from "./PostThumb.tsx"

const CLAMPS = { 1: "line-clamp-1", 2: "line-clamp-2", 3: "line-clamp-3" } as const

/**
 * The one shape of a post in a list: a thumbnail when it has media, its words (the task role, cut after `lines`), its accounts,
 * its state in words, and a slot for actions. The words may be cut; what a person must act on is marked `data-essential` and never is:
 * the state, the failure reason and the send time.
 */
export const PostRow = (props: {
  readonly text: string
  readonly href?: string
  readonly lines?: keyof typeof CLAMPS
  readonly media?: Publication["media"]
  readonly channels: ReadonlyArray<AccountChannel>
  readonly state: Publication["state"]
  /** When it goes out or went out, already formatted. */
  readonly time?: string
  /** Why it failed. */
  readonly failure?: string | null
  readonly actions?: JSX.Element
}) => {
  const words = () => CLAMPS[props.lines ?? 2]

  return (
    <div class="flex items-start gap-3" data-testid="post-row" data-state={props.state}>
      <PostThumb media={props.media} />
      <div class="min-w-0 flex-1">
        <Show when={props.href} fallback={<p class={`t-task wrap-anywhere ${words()}`}>{props.text}</p>}>
          {(href) => <a class={`t-task block wrap-anywhere ${words()}`} href={href()}>{props.text}</a>}
        </Show>
        <Show when={props.time}>
          <p class="t-meta mt-0.5 text-muted-foreground" data-essential>{props.time}</p>
        </Show>
        <Show when={props.failure}>
          <p class="t-meta mt-0.5 text-rust-ink" data-essential>{props.failure}</p>
        </Show>
      </div>
      <AccountStack channels={props.channels} size="sm" />
      <Badge variant={STATE_BADGES[props.state]} data-essential>{STATE_LABELS[props.state]}</Badge>
      <Show when={props.actions}><div class="flex shrink-0 items-center gap-2" data-slot="row-actions">{props.actions}</div></Show>
    </div>
  )
}
