import { createSignal, Show } from "solid-js"
import { AUTOSAVE_LABELS } from "../../compose/autosave.ts"
import type { Composer } from "../../compose/session.ts"
import { Button } from "../../ui/button.tsx"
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

  return (
    <div class="flex items-center gap-2">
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
        <ActionMenu
          variant="outline"
          size="icon"
          label="Post actions"
          actions={[
            { label: "Ask a client to approve…", onSelect: () => setReviewing(true) },
            deleteAction(copies(), () => setDeleting(true)),
          ]}
        />
      </Show>
      <DeletePostDialog postId={id} text={draft.body} copies={copies()} open={deleting()} onOpenChange={setDeleting} onDeleted={() => navigate("/agenda")} />
    </div>
  )
}
