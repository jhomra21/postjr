import { LIMITS } from "@postjr/domain/api"
import { createEffect, createSignal, For, Show } from "solid-js"
import type { Draft } from "../../compose/draft.ts"
import { choiceOf, DEFAULT_LIKES, DEFAULT_REPLIES, REST_CHOICES, readable, RIGHT_AWAY, sameTiming, type Timing } from "../../compose/timing.ts"
import { delayLabel } from "../../format.ts"
import { Button } from "../../ui/button.tsx"
import { Input, inputClass } from "../../ui/input.tsx"
import { Icon } from "../Icons.tsx"

/** A follow-up part's field: the editor's text role, tucked under its "Part N" line. */
const partClass = "t-input block w-full resize-none bg-transparent px-4 pt-1 pb-3 outline-none [field-sizing:content] placeholder:text-faint"

/** The waits the menu offers, in minutes; any other number of minutes up to 7 days is "Custom". */
const PRESET_DELAYS: ReadonlyArray<number> = [0, 5, 15, 60, 180, 1440]

/** A count the first post must reach, typed in a small field. */
const CountField = (props: { readonly label: string; readonly value: number; readonly unit: string; readonly onChange: (count: number) => void }) => (
  <>
    <Input
      class="w-20! py-1 t-meta!"
      type="number"
      inputmode="numeric"
      min={1}
      max={LIMITS.partCount}
      step={1}
      aria-label={props.label}
      value={props.value}
      onInput={(e) => {
        const count = Math.round(e.currentTarget.valueAsNumber)

        if (Number.isFinite(count) && count >= 1) props.onChange(Math.min(count, LIMITS.partCount))
      }}
    />
    <span class="t-meta text-muted-foreground">{props.unit}</span>
  </>
)

/**
 * When this part goes: right away, after a wait, or once the first post has some likes or replies (offered only where an
 * account chosen can be read). A typed number stays in the field even when it equals a preset, so it never changes under the cursor.
 */
const PartWhen = (props: { readonly number: number; readonly value: Timing; readonly reads: ReturnType<typeof readable>; readonly onChange: (timing: Timing) => void }) => {
  const [custom, setCustom] = createSignal(props.value.delayMinutes > 0 && !PRESET_DELAYS.includes(props.value.delayMinutes))
  const mode = () => (props.value.minLikes > 0 ? "likes" : props.value.minReplies > 0 ? "replies" : custom() ? "custom" : String(props.value.delayMinutes))

  return (
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="part-delay">
      <select
        class={[inputClass, "w-auto! py-1 t-meta! [@media(pointer:coarse)]:h-11"]}
        aria-label={`When to post part ${props.number}`}
        value={mode()}
        onChange={(e) => {
          const choice = e.currentTarget.value

          setCustom(choice === "custom")

          if (choice === "likes") props.onChange({ ...RIGHT_AWAY, minLikes: DEFAULT_LIKES })
          else if (choice === "replies") props.onChange({ ...RIGHT_AWAY, minReplies: DEFAULT_REPLIES })
          else props.onChange({ ...RIGHT_AWAY, delayMinutes: choice === "custom" ? Math.max(props.value.delayMinutes, 30) : Number(choice) })
        }}
      >
        <For each={PRESET_DELAYS}>{(minutes) => <option value={String(minutes)}>{delayLabel(minutes)}</option>}</For>
        <option value="custom">Custom</option>
        <Show when={props.reads.likes || props.value.minLikes > 0}><option value="likes">When it reaches likes</option></Show>
        <Show when={props.reads.replies || props.value.minReplies > 0}><option value="replies">When it gets replies</option></Show>
      </select>
      <Show when={mode() === "custom"}>
        <Input
          class="w-20! py-1 t-meta!"
          type="number"
          inputmode="numeric"
          min={1}
          max={LIMITS.threadDelayMinutes}
          step={1}
          aria-label={`Minutes before part ${props.number}`}
          value={props.value.delayMinutes}
          onInput={(e) => {
            const minutes = Math.round(e.currentTarget.valueAsNumber)

            if (Number.isFinite(minutes) && minutes >= 1) props.onChange({ ...RIGHT_AWAY, delayMinutes: Math.min(minutes, LIMITS.threadDelayMinutes) })
          }}
        />
        <span class="t-meta text-muted-foreground">min</span>
      </Show>
      <Show when={mode() === "likes"}>
        <CountField label={`Likes before part ${props.number}`} value={props.value.minLikes} unit="likes" onChange={(minLikes) => props.onChange({ ...RIGHT_AWAY, minLikes })} />
      </Show>
      <Show when={mode() === "replies"}>
        <CountField label={`Replies before part ${props.number}`} value={props.value.minReplies} unit="replies" onChange={(minReplies) => props.onChange({ ...RIGHT_AWAY, minReplies })} />
      </Show>
    </div>
  )
}

/** The post-wide choice under the parts: one way to send every later part, which each part and each account can still change. */
export const SendRest = (props: { readonly parts: Draft["thread"]; readonly reads: ReturnType<typeof readable>; readonly onChange: (timing: Timing) => void }) => {
  const choice = () => {
    const [first, ...rest] = props.parts

    return first && rest.every((part) => sameTiming(part, first)) ? choiceOf(first) : undefined
  }

  return (
    <label class="t-meta flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pt-1 pb-2 text-muted-foreground" data-testid="send-rest">
      Send the rest
      <select
        class={[inputClass, "w-auto! py-1 t-meta! [@media(pointer:coarse)]:h-11"]}
        value={choice() ?? "set"}
        onChange={(e) => {
          const picked = REST_CHOICES.find((c) => c.key === e.currentTarget.value)

          if (picked) props.onChange(picked.timing)
        }}
      >
        <For each={REST_CHOICES.filter((c) => c.key !== "likes" || props.reads.likes || choice() === "likes")}>{(c) => <option value={c.key}>{c.label}</option>}</For>
        <Show when={choice() === undefined}><option value="set" disabled>Set part by part</option></Show>
      </select>
    </label>
  )
}

/**
 * The parts after the first, numbered from 2 in the editor's own column, and the control that adds the next one.
 * Each part is a reply to the one above it on the networks that send threads.
 */
export const ThreadParts = (props: {
  readonly parts: Draft["thread"]
  readonly onEdit: (index: number, body: string) => void
  readonly reads: ReturnType<typeof readable>
  readonly onTime: (index: number, timing: Timing) => void
  readonly onTimeRest: (timing: Timing) => void
  /** Accounts chosen that take part 1 only, by network name: they are told so here. */
  readonly leftOut: ReadonlyArray<string>
  /** The dearest a wait for likes can cost on X, in cents per post, when an X account is chosen. */
  readonly xLikesCost: number | null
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
                  <PartWhen number={i() + 2} value={part} reads={props.reads} onChange={(timing) => props.onTime(i(), timing)} />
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
      <Show when={props.parts.length > 0}>
        <SendRest parts={props.parts} reads={props.reads} onChange={props.onTimeRest} />
        <Show when={props.parts.some((part) => part.minLikes > 0 || part.minReplies > 0)}>
          <p class="t-meta px-4 pb-2 text-muted-foreground" data-testid="count-wait-note">
            PostJr checks the first post's counts after 5 minutes, 15 minutes, 1 hour, 3 hours, 6 hours, then every 12 hours, and stops after 7 days. It does not send the part if the count is not reached.
            <Show when={props.xLikesCost !== null}> Estimated X cost: up to {props.xLikesCost}¢ per post for these checks.</Show>
          </p>
        </Show>
        <Show when={props.leftOut.length > 0}>
          <p class="t-meta px-4 pb-2 text-muted-foreground" data-testid="parts-left-out">{props.leftOut.join(" and ")} cannot take parts. Only part 1 goes there.</p>
        </Show>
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
