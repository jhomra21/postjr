import type { DeletePostsResult, ManualDeletion as ManualDeletionSchema, Post, Publication } from "@postjr/domain/api"
import { CANNOT_DELETE, type Network } from "@postjr/domain/networks"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, messageOf } from "../api.ts"
import { NETWORK_LABELS, postName } from "../format.ts"
import { Button } from "../ui/button.tsx"
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx"
import { toast } from "../ui/toast.tsx"
import type { MenuAction } from "./ActionMenu.tsx"

/** Live on a network whose API can delete it: published, or a thread with some parts out (deleting removes them and sends no more). */
export const isLive = (p: Publication) =>
  ((p.state === "published" && p.externalId !== null) || p.betweenParts) && (p.deletion === null || p.deletion === "failed") && !CANNOT_DELETE.has(p.network)

/** Published on a network whose API cannot delete posts, and not marked deleted yet: the owner deletes it there. */
export const isMarkable = (p: Publication) => p.state === "published" && CANNOT_DELETE.has(p.network) && p.deletion !== "deleted"

/**
 * A post that never reached a network and has nothing headed there. A copy that was on a network and is deleted now is history, not a draft.
 * An occurrence of a series is never a draft: skipping or ending it leaves a post the series owns, not one the user left unfinished.
 */
export const isDraft = (post: Post) =>
  post.seriesId === null && post.publications.every((p) => (p.state === "failed" || p.state === "cancelled") && p.deletion === null)

/**
 * A post that was published and has nothing left on a network or headed there: its copies read "Deleted". Delete no longer applies;
 * the post can only be removed from PostJr (DELETE /v1/posts/:id).
 */
export const isDeleted = (copies: ReadonlyArray<Publication>) =>
  copies.some((p) => p.deletion === "deleted") &&
  copies.every((p) => (p.deletion === null || p.deletion === "deleted") && !isLive(p) && !isMarkable(p) && (p.state === "failed" || p.state === "cancelled" || p.state === "published"))

/** The "Delete" entry of a post's menu, or "Remove from PostJr" once its copies are all deleted: one place for every menu that offers it. */
export const deleteAction = (copies: ReadonlyArray<Publication>, onSelect: () => void): MenuAction => ({
  label: isDeleted(copies) ? "Remove from PostJr" : "Delete",
  destructive: true,
  separated: true,
  onSelect,
})

/** What every "Drafts" list and count shows: a draft with a failed copy is under Needs attention instead, so it is not counted twice. */
export const isListedDraft = (post: Post) => isDraft(post) && !post.publications.some((p) => p.state === "failed")

/**
 * Ids toggled by checkboxes, read against the list on screen: an item that
 * leaves the list (deleted, scheduled, or no longer eligible) leaves the
 * selection with it, and refused items stay selected next to their reasons.
 */
export const createSelection = (present: () => ReadonlyArray<string>) => {
  const [picked, setPicked] = createSignal<ReadonlySet<string>>(new Set())
  const ids = createMemo((): ReadonlySet<string> => new Set(present().filter((id) => picked().has(id))))

  return {
    ids,
    has: (id: string) => ids().has(id),
    toggle: (id: string) => setPicked((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id]))),
    /** Ticks or unticks all of `ids` at once: a shift-click range. */
    set: (ids: ReadonlyArray<string>, on: boolean) => setPicked((s) => new Set(on ? [...s, ...ids] : [...s].filter((x) => !ids.includes(x)))),
    clear: () => setPicked(new Set<string>()),
  }
}

/** Inline "are you sure" for an action on several items. Shows each refused item's reason afterwards. */
export const BatchAction = (props: { label: string; question: string; run: () => Promise<ReadonlyArray<string>> }) => {
  const [confirming, setConfirming] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [problems, setProblems] = createSignal<ReadonlyArray<string>>([])

  const go = async () => {
    setBusy(true)
    setProblems([])

    try {
      setProblems(await props.run())
    } catch (e) {
      setProblems([messageOf(e)])
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <div class="t-meta">
      <Show when={confirming()} fallback={<Button variant="secondary" type="button" disabled={busy()} onClick={() => setConfirming(true)}>{props.label}</Button>}>
        <span class="inline-flex flex-wrap items-center gap-2 rounded-field bg-rust-soft p-2">
          <span>{props.question}</span>
          <Button variant="destructive" type="button" pending={busy()} onClick={go}>Delete</Button>
          <Button variant="secondary" type="button" disabled={busy()} onClick={() => setConfirming(false)}>Keep</Button>
        </span>
      </Show>
      <Show when={problems().length > 0}>
        <ul class="mt-1 list-disc pl-5 text-rust-ink" role="alert">{problems().map((m) => <li>{m}</li>)}</ul>
      </Show>
    </div>
  )
}

type DeleteResult = (typeof DeletePostsResult.Type)["results"][number]

type ManualDeletion = typeof ManualDeletionSchema.Type

/** "X", "Instagram and X", "Instagram, LinkedIn and X": alphabetical, so the same copies read the same however they were sent. */
const listOf = (networks: ReadonlyArray<Network>) => {
  const labels = [...new Set(networks)].map((n) => NETWORK_LABELS[n]).toSorted()

  return labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}` : (labels[0] ?? "")
}

/** What the person has to delete by hand once a delete went through: the dialog that lists it outlives the row that asked. */
const [handReport, setHandReport] = createSignal<{ readonly deletedFrom: ReadonlyArray<Network>; readonly manual: ReadonlyArray<ManualDeletion> } | null>(null)
const [handOpen, setHandOpen] = createSignal(false)

/** Tells the person what a delete did on the networks: a toast when nothing is left for them to do, the list of links when something is. */
const report = (result: DeleteResult) => {
  const [deletedFrom, manual] = [result.deletedFrom ?? [], result.manual ?? []]

  if (manual.length > 0) {
    setHandReport({ deletedFrom, manual })
    setHandOpen(true)
  } else if (deletedFrom.length > 0) toast({ title: "Post deleted", description: `Deleting from ${listOf(deletedFrom)}.` })
}

/** Where a copy that has to be deleted by hand lives: its post, or (TikTok gives only the profile) the account. */
const handLinkLabel = (copy: ManualDeletion) => (copy.network === "tiktok" ? "Open your TikTok profile" : `Open the post on ${NETWORK_LABELS[copy.network]}`)

/** Result of a delete that left copies on networks that do not let apps delete them. Mount once, in the shell. */
export const DeleteReport = () => (
  <Dialog open={handOpen()} onOpenChange={setHandOpen}>
    <DialogContent role="alertdialog" class="w-[min(420px,calc(100vw-2rem))]">
      <Show when={handReport()}>
        {(r) => (
          <>
            <DialogHeader>
              <DialogTitle>Delete these on {listOf(r().manual.map((m) => m.network))}</DialogTitle>
              <DialogDescription>
                {`${r().deletedFrom.length > 0 ? `Deleting from ${listOf(r().deletedFrom)}. ` : ""}${listOf(r().manual.map((m) => m.network))} ${new Set(r().manual.map((m) => m.network)).size > 1 ? "don't" : "doesn't"} let apps delete posts: delete ${r().manual.length > 1 ? "them" : "it"} there.`}
              </DialogDescription>
            </DialogHeader>
            <ul class="grid gap-2" data-testid="manual-deletions">
              <For each={r().manual} keyed={(m) => m.publicationId}>
                {(m) => (
                  <li class="t-body flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <span class="font-medium">{NETWORK_LABELS[m().network]} · {m().handle}</span>
                    <Show when={m().url}>{(url) => <a class="link t-control" href={url()} target="_blank" rel="noreferrer">{handLinkLabel(m())}</a>}</Show>
                  </li>
                )}
              </For>
            </ul>
            <DialogFooter>
              <DialogClose>Done</DialogClose>
            </DialogFooter>
          </>
        )}
      </Show>
    </DialogContent>
  </Dialog>
)

const STAYS = "The post stays in PostJr, marked Deleted."

/**
 * A post's delete, confirmed in a dialog from any row's "…" menu and the editor's. A post that was published is kept, marked Deleted: its
 * not-yet-sent copies are cancelled and every live copy on a network whose API can delete is deleted there; the copies on Instagram and
 * TikTok are listed afterwards (`DeleteReport`) to delete by hand. A post never published is removed from PostJr. It is refused only while
 * a copy is still publishing. `copies` lets the dialog say beforehand what happens where.
 * A post with a copy on a network offers two choices: "Delete from social media" (the post stays, marked Deleted) and "Delete everywhere"
 * (the same, and the server removes the post once no copy is on a network). The "…" menu and the calendar's trash open this one dialog.
 * Once every copy is deleted (`isDeleted`), the same dialog offers "Remove from PostJr" instead.
 */
export const DeletePostDialog = (props: { postId: string; /** The post's words: the dialog names the post by them. */ text: string; copies?: ReadonlyArray<Publication>; open: boolean; onOpenChange: (open: boolean) => void; onDeleted: () => void }) => {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const removing = () => isDeleted(props.copies ?? [])

  const [live, byHand] = [() => (props.copies ?? []).filter(isLive).map((c) => c.network), () => (props.copies ?? []).filter(isMarkable).map((c) => c.network)]
  // A post with a copy on a network gets two choices; one with nothing there is simply deleted.
  const onNetworks = () => live().length + byHand().length > 0

  const hand = () => `${listOf(byHand())} ${new Set(byHand()).size > 1 ? "don't" : "doesn't"} let apps delete posts, so you delete ${byHand().length > 1 ? "those" : "it"} there by hand.`

  /** What "Delete from social media" does: what happens on each network, then that the post stays. */
  const sentence = () => {
    if (removing()) return "Its copies are already deleted from the networks. This removes the post and its history from PostJr, and cannot be undone."

    if (live().length > 0) return `PostJr deletes it from ${listOf(live())}${byHand().length > 0 ? `; ${hand()}` : "."} ${STAYS}`

    return byHand().length > 0 ? `${hand()[0]!.toUpperCase()}${hand().slice(1)} ${STAYS}` : "It is deleted from PostJr. This cannot be undone."
  }

  /** What "Delete everywhere" does on top: the post leaves PostJr when the last copy is gone from its network. */
  const everywhere = () =>
    byHand().length > 0
      ? `The same, and the post leaves PostJr once ${listOf(byHand())} ${new Set(byHand()).size > 1 ? "are" : "is"} deleted there and marked as deleted here.`
      : "The same, and the post leaves PostJr once it is gone from every network."

  const remove = async (thenRemove = false) => {
    setBusy(true)
    setError(null)

    try {
      if (removing()) {
        await api.deletePost(props.postId)
        props.onDeleted()

        return
      }

      const [result] = (await api.deletePosts([props.postId], true, thenRemove)).results

      if (result?.status === "refused") setError(result.message ?? "Refused.")
      else {
        if (result) report(result)
        props.onDeleted()
      }
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        setError(null)
        props.onOpenChange(open)
      }}
    >
      <DialogContent role="alertdialog" class="w-[min(400px,calc(100vw-2rem))]">
        <DialogBody>
          <DialogHeader>
            <DialogTitle>{removing() ? "Remove this post from PostJr?" : "Delete this post?"}</DialogTitle>
            <Show when={!removing() && onNetworks()} fallback={<DialogDescription><span class="block font-medium text-foreground wrap-anywhere" data-testid="delete-post-name">{postName(props.text)}</span>{sentence()}</DialogDescription>}>
              <DialogDescription class="wrap-anywhere" data-testid="delete-post-name">{postName(props.text)}</DialogDescription>
            </Show>
          </DialogHeader>
          <Show when={!removing() && onNetworks()}>
            <div class="t-body grid gap-2">
              <p><span class="font-medium">Delete from social media.</span> {sentence()}</p>
              <p><span class="font-medium">Delete everywhere.</span> {everywhere()}</p>
            </div>
          </Show>
          <Show when={error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
          <DialogFooter>
            <DialogClose variant="secondary" disabled={busy()}>Keep</DialogClose>
            <Show
              when={!removing() && onNetworks()}
              fallback={<Button variant="destructive" type="button" pending={busy()} onClick={() => remove()}>{removing() ? "Remove" : "Delete"}</Button>}
            >
              <Button variant="secondary" type="button" disabled={busy()} onClick={() => remove()}>Delete from social media</Button>
              <Button variant="destructive" type="button" pending={busy()} onClick={() => remove(true)}>Delete everywhere</Button>
            </Show>
          </DialogFooter>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
