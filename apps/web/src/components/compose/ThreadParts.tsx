import { LIMITS } from "@postjr/domain/api"
import { createEffect, For, Show } from "solid-js"
import type { Draft } from "../../compose/draft.ts"
import { Button } from "../../ui/button.tsx"
import { Icon } from "../Icons.tsx"

/** A follow-up part's field: the editor's text role, tucked under its "Part N" line. */
const partClass = "t-input block w-full resize-none bg-transparent px-4 pt-1 pb-3 outline-none [field-sizing:content] placeholder:text-faint"

/**
 * The parts after the first, numbered from 2 in the editor's own column, and the control that adds the next one.
 * Each part is a reply to the one above it on the networks that send threads.
 */
export const ThreadParts = (props: {
  readonly parts: Draft["thread"]
  readonly onEdit: (index: number, body: string) => void
  readonly onRemove: (index: number) => void
  readonly onAdd: () => void
  readonly onKeyDown: (e: KeyboardEvent) => void
}) => {
  // A part added by the person takes the cursor; parts that were already there when the page opened do not.
  createEffect(
    () => props.parts.length,
    (count, before) => {
      if (before !== undefined && count > before) document.getElementById(`thread-part-${count - 1}`)?.focus()
    },
  )

  return (
    <div>
      <Show when={props.parts.length > 0}>
        <ol aria-label="Thread">
          <For each={props.parts}>
            {(part, i) => (
              <li class="border-t border-rule" data-testid="thread-part">
                <div class="flex items-center gap-2 pt-1.5 pr-1.5 pl-4">
                  <label class="t-meta font-medium text-muted-foreground" for={`thread-part-${i()}`}>Part {i() + 2}</label>
                  <Button variant="ghost" size="icon" class="ml-auto [@media(pointer:coarse)]:size-11" type="button" aria-label={`Remove part ${i() + 2}`} onClick={() => props.onRemove(i())}>
                    <Icon name="close" />
                  </Button>
                </div>
                <textarea
                  id={`thread-part-${i()}`}
                  class={partClass}
                  placeholder="Continue the thread"
                  value={part.body}
                  onInput={(e) => props.onEdit(i(), e.currentTarget.value)}
                  onKeyDown={props.onKeyDown}
                />
              </li>
            )}
          </For>
        </ol>
      </Show>
      <Show when={props.parts.length < LIMITS.threadParts}>
        <div class="px-2 pb-1.5">
          <Button variant="ghost" class="h-9 gap-1.5 [@media(hover:none)]:h-11" type="button" onClick={props.onAdd}>
            <Icon name="plus" />
            Add to thread
          </Button>
        </div>
      </Show>
    </div>
  )
}
