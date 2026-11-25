import { isCanvasMedia, type CanvasItem } from "@postjr/domain/api"
import { For, Show } from "solid-js"
import type { Note } from "@postjr/domain/api"
import { Button, buttonVariants } from "../../ui/button.tsx"
import { Icon } from "../Icons.tsx"
import { Video } from "../../ui/video.tsx"

const ACCEPT = "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,text/plain,text/markdown,.txt,.md"

/**
 * The draft's canvas media on a phone, where the stage has no room: a
 * horizontal strip that snaps item by item, in the order the items sit on
 * the stage from left to right. A tap puts the item in the post or takes it
 * out; the tick marks the ones in the post, as on the stage. Nothing here
 * pans or zooms. "Add" uploads to the canvas.
 */
export const MediaStrip = (props: {
  readonly items: ReadonlyArray<CanvasItem>
  readonly files: Readonly<Record<string, { readonly kind: "image" | "video"; readonly url: string }>>
  readonly notes?: ReadonlyArray<typeof Note.Type>
  readonly attachedNotes?: ReadonlyArray<string>
  readonly onToggleNote?: (noteId: string) => void
  readonly inPost: (assetId: string) => boolean
  readonly onToggle: (assetId: string) => void
  /** Takes the item at this index of the canvas off it. */
  readonly onRemove: (index: number) => void
  readonly onFiles: (files: ReadonlyArray<File>) => void
}) => {
  let input!: HTMLInputElement
  const ordered = () => props.items.flatMap((item, index) => isCanvasMedia(item) ? [{ item, index }] : []).toSorted((a, b) => a.item.x - b.item.x || a.item.y - b.item.y)

  return (
    <div class="flex items-center gap-2" data-testid="media-strip">
      <Button variant="secondary" class="size-24 shrink-0 flex-col gap-1 whitespace-normal" type="button" aria-label="Add to the canvas" onClick={() => input.click()}>
        <Icon name="plus" />
        Add to canvas
      </Button>
      <input
        ref={(el) => (input = el)}
        class="hidden"
        type="file"
        multiple
        accept={ACCEPT}
        data-testid="strip-upload"
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          // Cleared so picking the same file again still fires change.
          e.currentTarget.value = ""

          if (files.length > 0) props.onFiles(files)
        }}
      />
      <ul class="flex min-w-0 flex-1 snap-x snap-mandatory gap-2 overflow-x-auto pb-1" aria-label="Canvas media">
        <For each={ordered()}>
          {({ item, index }, position) => {
            const file = () => props.files[item.assetId]
            const noun = () => (file()?.kind === "video" ? "Video" : "Image")

            return (
              <li class="relative shrink-0 snap-start" data-testid="strip-item" data-asset={item.assetId}>
                <button
                  class="block size-24 overflow-hidden rounded-field border border-border bg-background"
                  type="button"
                  aria-label={`${noun()} ${position() + 1} on the canvas${props.inPost(item.assetId) ? ", in the post" : ""}`}
                  onClick={() => props.onToggle(item.assetId)}
                >
                  <Show when={file()?.kind === "video"} fallback={<img src={file()?.url} alt="" draggable="false" class="size-full object-cover" />}>
                    <Video src={file()?.url} preload="metadata" muted class="size-full object-cover" />
                  </Show>
                </button>
                <Show when={props.inPost(item.assetId)}>
                  <span class="pointer-events-none absolute top-1.5 left-1.5 inline-flex size-5 items-center justify-center rounded-full bg-moss t-micro font-semibold text-white" title="In the post" aria-hidden="true">✓</span>
                </Show>
                <button
                  class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "absolute top-0.5 right-0.5 size-8 rounded-full bg-black/55 text-white [text-shadow:0_0_3px_rgba(0,0,0,.7)] hover:bg-black/65 [@media(hover:none)]:top-0 [@media(hover:none)]:right-0 [@media(hover:none)]:size-11" })}
                  type="button"
                  aria-label={`Remove ${noun().toLowerCase()} ${position() + 1} from the canvas`}
                  onClick={() => props.onRemove(index)}
                >
                  ×
                </button>
              </li>
            )
          }}
        </For>
        <For each={props.items.flatMap((item, index) => "noteId" in item ? [{ item, index }] : [])}>
          {({ item, index }) => {
            const note = () => props.notes?.find((candidate) => candidate.id === item.noteId)

            return <li class="relative size-24 shrink-0 snap-start">
              <button type="button" class="flex size-full flex-col items-center justify-center rounded-field border border-border bg-card p-2" aria-label={`Note ${note()?.name ?? ""} on the canvas${props.attachedNotes?.includes(item.noteId) ? ", in the post" : ""}`} onClick={() => props.onToggleNote?.(item.noteId)}>
                <span aria-hidden="true">▤</span><span class="max-w-full truncate t-meta">{note()?.name}</span>
              </button>
              <Show when={props.attachedNotes?.includes(item.noteId)}><span class="absolute left-1 top-1 rounded-full bg-moss px-1 t-meta text-white">✓</span></Show>
              <button class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "absolute right-0 top-0 size-7 rounded-full bg-card/90 [@media(hover:none)]:size-11" })} type="button" aria-label={`Remove note ${index + 1} from canvas`} onClick={() => props.onRemove(index)}>×</button>
            </li>
          }}
        </For>
      </ul>
    </div>
  )
}
