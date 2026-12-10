import { createSignal, For, Show } from "solid-js"
import { AUTOSAVE_LABELS } from "../../compose/autosave.ts"
import type { Composer } from "../../compose/session.ts"
import { captionCopies, COPY_CAPTION, copyCaption } from "../../copyCaption.ts"
import { Button } from "../../ui/button.tsx"
import { createPresence } from "../../ui/presence.ts"
import { ActionMenu } from "../ActionMenu.tsx"
import { deleteAction, DeletePostDialog } from "../DeletePost.tsx"
import { Icon } from "../Icons.tsx"
import { ReviewPanel } from "../ReviewPanel.tsx"

/** What autosave is doing, after the draft's own state: "Saving…", "Saved", "Could not save"; or the wait for files. */
export const SaveState = (props: { composer: Composer }) => {
  const { session, waitingForMedia } = props.composer

  return (
    <Show when={!waitingForMedia()} fallback={<span role="status" data-testid="waiting-for-media"> · Waiting for files to finish uploading…</span>}>
      <Show when={session.state() !== "idle"}>
        <>
          {" · "}
          <span class={["failed", "stuck", "conflict"].includes(session.state()) ? "text-rust-ink" : undefined} data-testid="save-state" data-state={session.state()}>{AUTOSAVE_LABELS[session.state()]}</span>
          <Show when={session.state() === "stuck"}>
            {" · "}
            <Button variant="link" size="inline" type="button" class="pointer-events-auto" onClick={session.retry}>Try again</Button>
          </Show>
          <Show when={session.state() === "conflict"}>
            {" · "}
            <Button variant="link" size="inline" type="button" class="pointer-events-auto" onClick={() => location.reload()}>Reload latest</Button>
          </Show>
        </>
      </Show>
    </Show>
  )
}

/**
 * What acts on the post as a whole, at the end of the title row: Save draft (enabled once the composer holds something), and the "…" menu with approval and
 * Delete once the post has a row. Save draft shows its words from 30rem of row; below, the disk icon and its name.
 */
export const PostActions = (props: { composer: Composer }) => {
  const { id, busy, publishing, save, savable, session, copies, deleting, setDeleting, navigate, draft } = props.composer
  const [reviewing, setReviewing] = createSignal(false)
  /** The "…" menu grows in once the post has a row and shrinks out when an emptied draft's row goes, so Save draft slides instead of jumping. */
  const menu = createPresence(() => session.revision() !== null)

  /** The copies sent, or waiting, as a TikTok video draft: TikTok takes no text with one, so the caption is pasted there from here. */
  const captions = () => captionCopies(copies())

  return (
    <div class="flex items-center">
      <For each={captions()}>
        {(c) => (
          <Button variant="outline" class="mr-2" onClick={() => void copyCaption(c.captionToPaste!)}>
            {captions().length > 1 ? `${COPY_CAPTION} · ${c.handle}` : COPY_CAPTION}
          </Button>
        )}
      </For>
      <Button
        variant="outline"
        icon={<Icon name="save" />}
        pending={busy() && !publishing()}
        disabled={busy() || !savable()}
        title={savable() ? "Save draft" : "Save draft: write something or add media first"}
        onClick={() => void save("draft")}
      >
        <span class="@max-[30rem]:sr-only">Save draft</span>
      </Button>
      {/* A post row exists once saved, from here or before; a new draft gets one from its first autosave. */}
      <Show when={session.revision() !== null}>
        <ReviewPanel postId={id} open={reviewing()} onOpenChange={setReviewing} />
      </Show>
      <Show when={menu.mounted()}>
        {/* The column eases between 0 and the button's width (grid 0fr to 1fr) with the 8px gap as a margin, so nothing jumps; the button keeps its size and is clipped while it moves. */}
        <div
          ref={menu.ref}
          data-testid="post-actions-slot"
          class="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,margin,opacity] duration-200 ease-out data-[state=open]:ml-2 data-[state=open]:grid-cols-[1fr] data-[state=open]:opacity-100 starting:data-[state=open]:ml-0 starting:data-[state=open]:grid-cols-[0fr] starting:data-[state=open]:opacity-0 motion-reduce:transition-none"
        >
          <div class="min-w-0 overflow-hidden in-data-[state=open]:overflow-visible">
            <ActionMenu
              variant="outline"
              size="icon"
              label="Post actions"
              actions={[
                { label: "Ask a client to approve…", onSelect: () => setReviewing(true) },
                deleteAction(copies(), () => setDeleting(true)),
              ]}
            />
          </div>
        </div>
      </Show>
      <DeletePostDialog postId={id} text={draft.body} copies={copies()} open={deleting()} onOpenChange={setDeleting} onDeleted={() => navigate("/agenda")} />
    </div>
  )
}
