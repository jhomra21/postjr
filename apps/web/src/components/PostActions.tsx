import type { Publication } from "@postjr/domain/api"
import type { JSX } from "@solidjs/web"
import { useNavigate } from "@solidjs/router"
import { createSignal, For, Show } from "solid-js"
import { ANALYTICS } from "@postjr/domain/networks"
import { api, ApiError, messageWithProblems } from "../api.ts"
import { copyPost } from "../copyPost.ts"
import { excerpt, fixLabel, formatDateTime, formatWait, toLocalInput } from "../format.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"
import { toast } from "../ui/toast.tsx"
import { ActionMenu, byLabel, type MenuAction } from "./ActionMenu.tsx"
import { deleteAction, DeletePostDialog } from "./DeletePost.tsx"

const failedToast = (title: string) => (cause: unknown) => void toast({ title, description: messageWithProblems(cause) })

const useIdSet = () => {
  const [ids, setIds] = createSignal<ReadonlySet<string>>(new Set())

  return [ids, (id: string, on: boolean) => setIds((all) => new Set(on ? [...all, id] : [...all].filter((other) => other !== id)))] as const
}

/** A refresh refused as too soon says when to try again; any other refusal says its reason (the network did not answer, the post is gone). */
const refreshFailed = (cause: unknown) =>
  cause instanceof ApiError && cause.status === 429
    ? void toast({ title: "Numbers were read recently", description: `Try again in ${formatWait(cause.retryAfter ?? 3600)}.` })
    : failedToast("Could not refresh numbers")(cause)

/** Whether a copy's numbers can be read from its network now. */
const readable = (c: Publication) => c.state === "published" && c.deletion !== "deleted" && ANALYTICS[c.network] !== undefined

const MoveForm = (props: { postId: string; channelIds: ReadonlyArray<string>; dueAt: number; onDone: () => void }) => {
  const [at, setAt] = createSignal(toLocalInput(props.dueAt))
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    const dueAt = new Date(at()).getTime()

    // The API publishes a time that has passed at once, which is never what a reschedule means.
    if (!Number.isFinite(dueAt) || dueAt <= Date.now()) return setError("That time has already passed. Pick a later time.")
    setBusy(true)
    setError(null)

    try {
      await api.schedule(props.postId, props.channelIds, dueAt)
      props.onDone()
    } catch (err) {
      setError(messageWithProblems(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form class="grid gap-4" onSubmit={submit}>
      <label class="block">
        <span class="label">New time</span>
        <Input type="datetime-local" value={at()} onInput={(e) => setAt(e.currentTarget.value)} required />
      </label>
      <Show when={error()}>{(m) => <p class="t-meta text-rust-ink" role="alert">{m()}</p>}</Show>
      <DialogFooter>
        <DialogClose variant="secondary" disabled={busy()}>Keep</DialogClose>
        <Button type="submit" pending={busy()}>Move</Button>
      </DialogFooter>
    </form>
  )
}

/**
 * What can be done to the copies of one post that go out together, on an Agenda
 * row or a Calendar block: Open, View post, Retry a failed copy, Move to a new
 * time and Cancel what is still scheduled, and Duplicate. Every action is in the
 * "…" menu; the `quick` ones also show beside it while the row is hovered or
 * focused. Retry plans a new copy now and keeps the failed one as history.
 * Duplicate saves the post's body, media, canvas and per-account copies as a new
 * draft and opens it.
 */
export const PostActions = (props: {
  copies: ReadonlyArray<Publication>
  dueAt: number
  /** Further entries, after the built-in ones. */
  extra?: ReadonlyArray<MenuAction>
  /** Shows the `quick` actions beside the "…". */
  inline?: boolean
  /** Keeps the actions in view on a hovering pointer too, for a row whose next step is one of them (a failed copy's Retry). */
  persist?: boolean
  /** Draws the primary action as a secondary button: another copy beside it fails the same way and already has the solid one. */
  quiet?: boolean
  /** Shows only the primary action beside the "…"; the others wait in the menu. */
  primaryOnly?: boolean
  /** "post" keeps the entries that concern the whole post (a multi-copy post's own row); "copy" keeps those of one copy and leaves out Delete. Both when omitted. */
  only?: "post" | "copy"
  /** Whether a later copy already replaced this one; Retry is not offered for it. */
  superseded?: (copy: Publication) => boolean
  class?: JSX.ClassValue
}) => {
  const [moving, setMoving] = createSignal(false)
  const [confirming, setConfirming] = createSignal(false)
  const [cancelling, setCancelling] = createSignal(false)
  // Each copy keeps its own pending mark: retrying or refreshing one never clears another's.
  const [retrying, markRetrying] = useIdSet()
  const [refreshing, markRefreshing] = useIdSet()
  const [duplicating, setDuplicating] = createSignal(false)
  const [deleting, setDeleting] = createSignal(false)
  const navigate = useNavigate()
  const first = () => props.copies[0]!
  const scheduled = () => props.copies.filter((c) => c.state === "scheduled")
  const failed = () => props.copies.filter((c) => c.state === "failed" && !props.superseded?.(c))

  // The group's own due time, not props.dueAt: a block mid-drag shows the time it was dropped on.
  const cancel = async () => {
    setCancelling(true)

    try {
      await api.cancel(first().postId, scheduled()[0]!.dueAt)
    } catch (e) {
      failedToast("Could not cancel")(e)
    } finally {
      setCancelling(false)
    }
  }

  /** The series these copies repeat in, while it goes on: cancelling one then asks whether to end the series too. */
  const series = () => {
    const s = first().series

    return s?.state === "active" ? s : null
  }

  const cancelSeries = async () => {
    setCancelling(true)

    try {
      await api.cancelSeries(series()!.id)
    } catch (e) {
      failedToast("Could not cancel")(e)
    } finally {
      setCancelling(false)
    }
  }

  const duplicate = async () => {
    setDuplicating(true)

    try {
      navigate(`/posts/${(await copyPost(first().postId)).id}`)
    } catch (e) {
      failedToast("Could not duplicate")(e)
      setDuplicating(false)
    }
  }

  const actions = (): ReadonlyArray<MenuAction> => {
    const live = props.copies.find((c) => c.state === "published" && c.deletion !== "deleted" && c.externalUrl)
    const ofCopy = props.only !== "post"

    return [
      { label: "Open", href: `/posts/${first().postId}` },
      ...(live && ofCopy ? [{ label: "View post", href: live.externalUrl!, external: true }] : []),
      ...(ofCopy ? props.copies.filter(readable) : []).map((c, _, all): MenuAction => ({
        label: all.length > 1 ? `Refresh numbers for ${c.handle}` : "Refresh numbers",
        pending: refreshing().has(c.id),
        onSelect: () => {
          markRefreshing(c.id, true)
          void api.refreshMetrics(c.id).catch(refreshFailed).finally(() => markRefreshing(c.id, false))
        },
      })),
      ...(ofCopy ? failed() : []).flatMap((c): ReadonlyArray<MenuAction> => {
        const many = failed().length > 1

        // Sending a refused post unchanged fails the same way, so a content refusal leads with the edit and keeps Retry for after it.
        const retry: MenuAction = {
          label: many ? `Retry ${c.handle}` : "Retry",
          quick: !c.contentRejected,
          primary: !c.contentRejected,
          pending: retrying().has(c.id),
          onSelect: () => {
            markRetrying(c.id, true)
            void api.schedule(c.postId, [c.channelId]).catch(failedToast("Could not retry")).finally(() => markRetrying(c.id, false))
          },
        }

        return c.contentRejected ? [{ label: many ? `${fixLabel(c)} for ${c.handle}` : fixLabel(c), href: `/posts/${c.postId}`, quick: true, primary: true }, retry] : [retry]
      }),
      ...(ofCopy && scheduled().length > 0 && !scheduled().some((c) => c.betweenParts) ? [{ label: "Move to…", quick: true, onSelect: () => setMoving(true) }] : []),
      { label: "Duplicate", pending: duplicating(), onSelect: () => void duplicate() },
      ...(ofCopy && scheduled().length > 0
        ? [{
            label: cancelling() ? "Cancelling…" : "Cancel",
            quick: true,
            destructive: true,
            disabled: cancelling(),
            pending: cancelling(),
            onSelect: () => (series() || scheduled().length > 1 ? setConfirming(true) : void cancel()),
          }]
        : []),
      ...(props.extra ?? []),
      // Deletes the whole post, so a single copy's line inside a multi-copy post (only="copy") leaves it to the post's own row.
      ...(props.only === "copy" ? [] : [deleteAction(props.copies, () => setDeleting(true))]),
    ]
  }

  return (
    <>
      <div data-slot="row-actions" data-persist={props.persist || undefined} class={["flex flex-wrap items-center gap-1", props.class]}>
        <Show when={props.inline}>
          <For each={actions().filter((a) => a.quick && (!props.primaryOnly || a.primary))} keyed={byLabel}>
            {(a) => {
              const variant = () => (a().primary ? (props.quiet ? "secondary" : "default") : "ghost")

              return a().href ? (
                <a class={buttonVariants({ variant: variant(), size: "sm" })} href={a().href}>{a().label}</a>
              ) : (
                <Button variant={variant()} size="sm" class={{ "text-rust-ink": a().destructive }} disabled={a().disabled} pending={a().pending} onClick={() => a().onSelect?.()}>{a().label}</Button>
              )
            }}
          </For>
        </Show>
        <ActionMenu class={{ "size-5!": !props.inline, "[@media(pointer:coarse)]:size-11!": true }} label={`Actions for ${excerpt(first().text, 40)}`} actions={actions()} />
      </div>
      <DeletePostDialog postId={first().postId} text={first().text} copies={props.copies} open={deleting()} onOpenChange={setDeleting} onDeleted={() => setDeleting(false)} />
      <Show when={scheduled().length > 0}>
        <Dialog open={moving()} onOpenChange={setMoving}>
          <DialogContent class="w-[min(380px,calc(100vw-2rem))]">
            <DialogHeader>
              <DialogTitle>Move to</DialogTitle>
              <DialogDescription>{excerpt(first().text, 80)}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <MoveForm postId={first().postId} channelIds={scheduled().map((c) => c.channelId)} dueAt={props.dueAt} onDone={() => setMoving(false)} />
            </DialogBody>
          </DialogContent>
        </Dialog>
        <Dialog open={confirming()} onOpenChange={setConfirming}>
          <DialogContent role="alertdialog" class="w-[min(380px,calc(100vw-2rem))]">
            <DialogHeader>
              <DialogTitle>{series() ? "Cancel this repeating post?" : `Cancel ${scheduled().length} copies?`}</DialogTitle>
              <DialogDescription>
                {excerpt(first().text, 80)} will not go out to {scheduled().length === 1 ? "this account" : `${scheduled().length} accounts`} at {formatDateTime(scheduled()[0]!.dueAt)}.
                {series() ? " Skip this time and it carries on with the next one, or end the whole series." : " The post's other times stay scheduled."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose variant="secondary">Keep</DialogClose>
              <Button variant={series() ? "secondary" : "destructive"} type="button" onClick={() => (setConfirming(false), void cancel())}>{series() ? "This occurrence" : "Cancel copies"}</Button>
              <Show when={series()}>
                <Button variant="destructive" type="button" onClick={() => (setConfirming(false), void cancelSeries())}>The whole series</Button>
              </Show>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Show>
    </>
  )
}
