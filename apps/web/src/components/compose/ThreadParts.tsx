import { LIMITS } from "@postjr/domain/api"
import { createEffect, createSignal, For, Show } from "solid-js"
import type { Draft } from "../../compose/draft.ts"
import { delayLabel } from "../../format.ts"
import { Button } from "../../ui/button.tsx"
import { Input, inputClass } from "../../ui/input.tsx"
import { Icon } from "../Icons.tsx"

/** A follow-up part's field: the editor's text role, tucked under its "Part N" line. */
const partClass = "t-input block w-full resize-none bg-transparent px-4 pt-1 pb-3 outline-none [field-sizing:content] placeholder:text-faint"

/** The waits the menu offers, in minutes; any other number of minutes up to 7 days is "Custom". */
const PRESET_DELAYS: ReadonlyArray<number> = [0, 5, 15, 60, 180, 1440]

/** How long after the part before this one goes out. A typed number stays in the field even when it equals a preset, so it never changes under the cursor. */
const PartDelay = (props: { readonly number: number; readonly value: number; readonly onChange: (minutes: number) => void }) => {
  const [custom, setCustom] = createSignal(!PRESET_DELAYS.includes(props.value))

  return (
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="part-delay">
      <select
        class={[inputClass, "w-auto! py-1 t-meta! [@media(pointer:coarse)]:h-11"]}
        aria-label={`When to post part ${props.number}`}
        value={custom() ? "custom" : String(props.value)}
        onChange={(e) => {
          const choice = e.currentTarget.value

          setCustom(choice === "custom")
          props.onChange(choice === "custom" ? Math.max(props.value, 30) : Number(choice))
        }}
      >
        <For each={PRESET_DELAYS}>{(minutes) => <option value={String(minutes)}>{delayLabel(minutes)}</option>}</For>
        <option value="custom">Custom</option>
      </select>
      <Show when={custom()}>
        <Input
          class="w-20! py-1 t-meta!"
          type="number"
          inputmode="numeric"
          min={1}
          max={LIMITS.threadDelayMinutes}
          step={1}
          aria-label={`Minutes before part ${props.number}`}
          value={props.value}
          onInput={(e) => {
            const minutes = Math.round(e.currentTarget.valueAsNumber)

            if (Number.isFinite(minutes) && minutes >= 1) props.onChange(Math.min(minutes, LIMITS.threadDelayMinutes))
          }}
        />
        <span class="t-meta text-muted-foreground">min</span>
      </Show>
    </div>
  )
}

/**
 * The parts after the first, numbered from 2 in the editor's own column, and the control that adds the next one.
 * Each part is a reply to the one above it on the networks that send threads.
 */
export const ThreadParts = (props: {
  readonly parts: Draft["thread"]
  readonly onEdit: (index: number, body: string) => void
  readonly onDelay: (index: number, minutes: number) => void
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
                <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 pt-1.5 pr-1.5 pl-4">
                  <label class="t-meta font-medium text-muted-foreground" for={`thread-part-${i()}`}>Part {i() + 2}</label>
                  <PartDelay number={i() + 2} value={part.delayMinutes} onChange={(minutes) => props.onDelay(i(), minutes)} />
                  <Button variant="ghost" size="icon" class="[@media(pointer:coarse)]:size-11" type="button" aria-label={`Remove part ${i() + 2}`} onClick={() => props.onRemove(i())}>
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
