import type { JSX } from "@solidjs/web"
import { createSignal, Show } from "solid-js"
import { buttonVariants } from "../../ui/button.tsx"
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip.tsx"
import { Icon } from "../Icons.tsx"

/** `field-sizing: content` measures an empty field's placeholder as one line, so on a phone its wrapped second line was clipped; the floor is the padding plus two lines. */
export const bodyClass = "t-input block min-h-[calc(2lh+1.75rem)] w-full resize-none bg-transparent px-4 pt-4 pb-3 outline-none [field-sizing:content] placeholder:text-faint"

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") === true

/**
 * One writing card: only content. A header for a reply, then the text and its media (the children), then the message
 * bar: Attach media at the left and the counter at the right. The card is the drop and paste target for its own files.
 */
export const PostCard = (props: {
  /** 0 is the post, 1 its first reply. */
  part: number
  header?: JSX.Element
  /** A file from elsewhere (the canvas) is over this card. */
  over?: boolean
  attachLabel: string
  /** Absent: the card takes no media of its own. */
  onAttach?: () => void
  onFiles?: (files: Array<File>) => void
  /** More buttons for the message bar, after Attach media. */
  actions?: JSX.Element
  counter: JSX.Element
  children: JSX.Element
}) => {
  const [dragging, setDragging] = createSignal(false)

  return (
    <div
      class={[
        "flex flex-col rounded-card border bg-card has-[textarea:focus-visible]:border-ring",
        dragging() || props.over ? "border-ring ring-2 ring-ring/20" : "border-border",
      ]}
      data-drop="post"
      data-part={props.part}
      data-over={props.over ? "true" : "false"}
      onDragOver={(e) => props.onFiles && hasFiles(e) && e.preventDefault()}
      onDragEnter={(e) => props.onFiles && hasFiles(e) && setDragging(true)}
      onDragLeave={(e) => (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) || setDragging(false)}
      onDrop={(e) => {
        if (!props.onFiles || !hasFiles(e)) return
        e.preventDefault()
        e.stopPropagation()
        setDragging(false)
        props.onFiles([...e.dataTransfer!.files])
      }}
      onPaste={(e) => {
        const files = [...(e.clipboardData?.files ?? [])]

        if (!props.onFiles || files.length === 0) return
        e.preventDefault()
        props.onFiles(files)
      }}
    >
      {props.header}
      {/* The editor block (text and attached media) starts at 160px (200px from md up) on the post; the text grows with what is written and the media sits 12px under it, never pushed to the block's foot. */}
      <div class={props.part === 0 ? "min-h-[160px] md:min-h-[200px]" : undefined}>{props.children}</div>
      {/* The message's last line, with no divider and never wrapped. The counter drops its words as the card narrows. The left padding puts the icon button's glyph on the text's 16px inset. */}
      <div class="@container">
        <div class="flex items-center gap-x-1 py-1.5 pr-4 pl-[7px] max-md:pl-0.5">
          <Show when={props.onAttach}>
            {(attach) => (
              <Tooltip>
                <TooltipTrigger class={buttonVariants({ variant: "ghost", size: "icon", class: "[@media(pointer:coarse)]:size-11" })} type="button" aria-label={props.attachLabel} onClick={attach()}>
                  <Icon name="paperclip" />
                </TooltipTrigger>
                <TooltipContent>{props.attachLabel}</TooltipContent>
              </Tooltip>
            )}
          </Show>
          {props.actions}
          <div class="ml-auto min-w-0">{props.counter}</div>
        </div>
      </div>
    </div>
  )
}
