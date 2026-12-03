import type { Publication } from "@postjr/domain/api"
import type { JSX } from "@solidjs/web"
import { useNavigate } from "@solidjs/router"
import { createMemo, createSignal, For, Show } from "solid-js"
import { TIKTOK_INBOX_UNAVAILABLE_SHORT } from "@postjr/domain/networks"
import { linksIn, mapLinks } from "@postjr/domain/text"
import { api, ApiError, getHealth, getTikTokCreator, messageWithProblems } from "../api.ts"
import { copyPost } from "../copyPost.ts"
import { excerpt, fixLabel, formatDateTime, formatWait, NETWORK_LABELS, postName, readsNumbers, toLocalInput } from "../format.ts"
import { canSendAsDraft, NeedsChoice, setSendAsDraft } from "../sendAsDraft.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"
import { toast } from "../ui/toast.tsx"
import { withViewTransition } from "../motion.ts"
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
const readable = (c: Publication, health: Parameters<typeof readsNumbers>[1]) => c.state === "published" && c.deletion !== "deleted" && readsNumbers(c.network, health)

/** Longest a retry waits for its row to change before the swap is drawn anyway; the browser abandons a view transition's update after about 4s. */
const RETRY_SWAP_MS = 3000

/**
 * Waits until the failed copy's row has left or changed state, which the list's refetch (started by the mutation, not awaitable) brings.
 * Timer justified: if that refetch fails or the row is in no list being refetched, the Retry button must not stay pending forever; the
 * timer and the observer are both cleared whichever ends the wait.
 */
const waitForCopyRefresh = (id: string) =>
  new Promise<void>((resolve) => {
    const selector = `[data-retry-copy="${id}"]`

    const updated = () => {
      const row = document.querySelector(selector)

      return !row || row.getAttribute("data-state") !== "failed"
    }

    if (updated()) return resolve()

    const done = () => {
      observer.disconnect()
      clearTimeout(timer)
      resolve()
    }

    const observer = new MutationObserver(() => updated() && done())
    const timer = setTimeout(done, RETRY_SWAP_MS)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"] })
  })

/** The words a draft's network was sent: a post that shortens links sent its short links, so those are what the owner pastes into TikTok. */
const sentCaption = async (c: Publication) => {
  if (linksIn(c.text).length === 0) return c.text
  const post = await api.post(c.postId)
  const short = new Map(post.shortLinks.map((l) => [l.url, l.short]))

  return post.shortenLinks ? mapLinks(c.text, (url) => short.get(url) ?? url) : c.text
}

/** Writes the caption inside the click, as browsers require; the clipboard waits on the short links when there are any. */
const copyCaption = async (c: Publication) => {
  try {
    const blob = sentCaption(c).then((caption) => new Blob([caption], { type: "text/plain" }))
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })])
    toast({ title: "Caption copied" })
  } catch (e) {
    failedToast("Could not copy the caption")(e)
  }
}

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
  /** Draws only the menu in the row's actions slot. */
  menuOnly?: boolean
  /** Keeps the actions in view on a hovering pointer too, for a row whose next step is one of them (a failed copy's Retry). */
  persist?: boolean
  /** Draws the primary action as a secondary button: another copy beside it fails the same way and already has the solid one. */
  quiet?: boolean
  /** Shows only the primary action beside the "…"; the others wait in the menu. */
  primaryOnly?: boolean
  /** "post" keeps the entries that concern the whole post (a multi-copy post's own row); "copy" keeps those of one copy and leaves out Delete. Both when omitted. */
  only?: "post" | "copy"
  class?: JSX.ClassValue
}) => {
  const [moving, setMoving] = createSignal(false)
  const [confirming, setConfirming] = createSignal(false)
  const [cancelling, setCancelling] = createSignal(false)
  // Each copy keeps its own pending mark: retrying or refreshing one never clears another's.
  const [retrying, markRetrying] = useIdSet()
  const [refreshing, markRefreshing] = useIdSet()
  const health = createMemo(() => getHealth())
  const [duplicating, setDuplicating] = createSignal(false)
  const [deleting, setDeleting] = createSignal(false)
  const [again, setAgain] = createSignal<Publication | null>(null)
  const [sendingAgain, setSendingAgain] = createSignal(false)
  const [deleteCopies, setDeleteCopies] = createSignal<ReadonlyArray<Publication>>(props.copies)
  const navigate = useNavigate()
  const first = () => props.copies[0]!
  const scheduled = () => props.copies.filter((c) => c.state === "scheduled")
  const failed = () => props.copies.filter((c) => c.state === "failed")

  const openDelete = async () => {
    try {
      setDeleteCopies((await api.post(first().postId)).publications)
      setDeleting(true)
    } catch (cause) {
      failedToast("Could not load the post")(cause)
    }
  }

  // The group's own due time, not props.dueAt: a block mid-drag shows the time it was dropped on.
  // Whether cancelling leaves the post nothing sent, scheduled or repeating: it then returns to Drafts with its text and media. Said by the server, which sees the post's other copies; a thread between parts has sent some of itself.
  const toDrafts = () => scheduled().every((c) => c.returnsToDrafts && !c.betweenParts)

  const cancel = async () => {
    setCancelling(true)
    const drafted = toDrafts()

    try {
      await api.cancel(first().postId, scheduled()[0]!.dueAt)

      if (drafted) toast({ title: "Moved to drafts", description: excerpt(first().text, 60) })
    } catch (e) {
      failedToast(drafted ? "Could not move to drafts" : "Could not cancel")(e)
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

  // Whether each TikTok copy's account can send drafts to its inbox: asked of TikTok when the menu opens, as it does for the composer.
  const [inbox, setInbox] = createSignal<ReadonlyMap<string, "checking" | "yes" | "no" | "failed">>(new Map())
  const [drafting, markDrafting] = useIdSet()

  const checkInbox = () => {
    for (const c of scheduled().filter((c) => c.network === "tiktok" && !c.sendsAsDraft)) {
      const set = (state: "checking" | "yes" | "no" | "failed") => setInbox((all) => new Map(all).set(c.channelId, state))
      set("checking")
      void getTikTokCreator(c.channelId).then((creator) => set(creator.canInbox ? "yes" : "no"), () => set("failed"))
    }
  }

  const sendAsDraft = async (c: Publication, draft: boolean) => {
    markDrafting(c.id, true)

    try {
      await setSendAsDraft(c, draft)
    } catch (e) {
      if (e instanceof NeedsChoice) {
        toast({ title: "Choose who can see it on TikTok", description: "Switching back to a direct post needs a privacy." })
        navigate(`/posts/${c.postId}`)
      } else failedToast(draft ? "Could not send as a draft" : `Could not publish on ${NETWORK_LABELS[c.network]}`)(e)
    } finally {
      markDrafting(c.id, false)
    }
  }

  const sendAgain = async (c: Publication) => {
    setSendingAgain(true)

    try {
      await api.schedule(c.postId, [c.channelId])
    } catch (e) {
      failedToast("Could not send again")(e)
    } finally {
      setSendingAgain(false)
      setAgain(null)
    }
  }

  const draftActions = (): ReadonlyArray<MenuAction> => {
    const copies = scheduled().filter(canSendAsDraft)

    return copies.map((c): MenuAction => {
      const many = copies.filter((o) => o.network === c.network).length > 1
      const tiktok = c.network === "tiktok"
      const state = inbox().get(c.channelId)
      const blocked = tiktok && !c.sendsAsDraft ? (state === "no" ? TIKTOK_INBOX_UNAVAILABLE_SHORT : state === "failed" ? "Could not ask TikTok. Open the menu again." : state === "yes" ? undefined : "Asking TikTok…") : undefined
      const label = tiktok ? (c.sendsAsDraft ? "Publish on TikTok instead" : "Send to TikTok as a draft") : c.sendsAsDraft ? "Publish on YouTube as public" : "Upload to YouTube as private"

      return {
        label: many ? `${label} · ${c.handle}` : label,
        hint: blocked,
        disabled: blocked !== undefined,
        pending: drafting().has(c.id),
        onSelect: () => void sendAsDraft(c, !c.sendsAsDraft),
      }
    })
  }

  const actions = (): ReadonlyArray<MenuAction> => {
    const live = props.copies.find((c) => c.state === "published" && c.deletion !== "deleted" && c.externalUrl)
    const ofCopy = props.only !== "post"

    return [
      { label: "Open", href: `/posts/${first().postId}` },
      ...(live && ofCopy ? [{ label: "View post", href: live.externalUrl!, external: true }] : []),
      ...(ofCopy ? props.copies.filter((c) => readable(c, health())) : []).map((c, _, all): MenuAction => ({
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
            void withViewTransition(async () => {
              await api.schedule(c.postId, [c.channelId])
              await waitForCopyRefresh(c.id)
            }).catch(failedToast("Could not retry")).finally(() => markRetrying(c.id, false))
          },
        }

        return c.contentRejected ? [{ label: many ? `${fixLabel(c)} for ${c.handle}` : fixLabel(c), href: `/posts/${c.postId}`, quick: true, primary: true }, retry] : [retry]
      }),
      ...(ofCopy && scheduled().length > 0 && !scheduled().some((c) => c.betweenParts) ? [{ label: "Move to…", quick: true, onSelect: () => setMoving(true) }] : []),
      ...(ofCopy ? draftActions() : []),
      // The earlier draft stays in TikTok's inbox, which PostJr cannot clear; only the newest copy of a draft is offered again.
      ...(ofCopy ? props.copies.filter((c) => c.state === "published" && c.inbox && c.deletion === null && c.replacedBy === null) : []).map((c, _, all): MenuAction => ({
        label: all.length > 1 ? `Send again · ${c.handle}` : "Send again",
        onSelect: () => setAgain(c),
      })),
      // TikTok drafts take their caption in the TikTok app, so the owner pastes it from here.
      ...(ofCopy ? props.copies.filter((c) => c.network === "tiktok" && (c.inbox || c.sendsAsDraft) && c.text.trim() !== "") : []).map((c, _, all): MenuAction => ({
        label: all.length > 1 ? `Copy caption · ${c.handle}` : "Copy caption",
        onSelect: () => void copyCaption(c),
      })),
      { label: "Duplicate", pending: duplicating(), onSelect: () => void duplicate() },
      ...(ofCopy && scheduled().length > 0
        ? [{
            label: toDrafts() ? (cancelling() ? "Moving to drafts…" : "Move to drafts") : cancelling() ? "Cancelling…" : "Cancel",
            quick: true,
            // Nothing is lost by moving to drafts: the text and media stay.
            destructive: !toDrafts(),
            disabled: cancelling(),
            pending: cancelling(),
            onSelect: () => (series() || scheduled().length > 1 ? setConfirming(true) : void cancel()),
          }]
        : []),
      ...(props.extra ?? []),
      // Deletes the whole post, so a single copy's line inside a multi-copy post (only="copy") leaves it to the post's own row.
      ...(props.only === "copy" ? [] : [deleteAction(props.copies, () => void openDelete())]),
    ]
  }

  return (
    <>
      <div data-slot="row-actions" data-persist={props.persist || undefined} class={["flex flex-wrap items-center gap-1", props.class]}>
        <Show when={props.inline && !props.menuOnly}>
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
        <ActionMenu onOpen={checkInbox} class={{ "size-5!": !props.inline, "[@media(pointer:coarse)]:size-11!": true }} label={`Actions for ${excerpt(first().text, 40)}`} actions={actions()} />
      </div>
      <Dialog open={again() !== null} onOpenChange={(open) => !open && !sendingAgain() && setAgain(null)}>
        <DialogContent role="alertdialog" class="w-[min(380px,calc(100vw-2rem))]">
          <DialogHeader>
            <DialogTitle>Send this draft again?</DialogTitle>
            <DialogDescription>
              {postName(again()?.text ?? "")} goes to the {NETWORK_LABELS.tiktok} inbox of {again()?.handle} as a new draft, with the post's current words and media. The earlier draft stays in TikTok until you delete it there.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose variant="secondary" disabled={sendingAgain()}>Keep</DialogClose>
            <Button type="button" pending={sendingAgain()} onClick={() => void sendAgain(again()!)}>Send again</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DeletePostDialog postId={first().postId} text={first().text} copies={deleteCopies()} open={deleting()} onOpenChange={setDeleting} onDeleted={() => setDeleting(false)} />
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
              <DialogTitle>{series() ? "Cancel this repeating post?" : toDrafts() ? `Move ${scheduled().length} copies to drafts?` : `Cancel ${scheduled().length} copies?`}</DialogTitle>
              <DialogDescription>
                {excerpt(first().text, 80)} will not go out to {scheduled().length === 1 ? "this account" : `${scheduled().length} accounts`} at {formatDateTime(scheduled()[0]!.dueAt)}.
                {series() ? " Skip this time and it carries on with the next one, or end the whole series." : toDrafts() ? " It goes back to Drafts with its text and media." : " The post's other times stay scheduled."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose variant="secondary">Keep</DialogClose>
              <Button variant={series() || toDrafts() ? "secondary" : "destructive"} type="button" onClick={() => (setConfirming(false), void cancel())}>{series() ? "This occurrence" : toDrafts() ? "Move to drafts" : "Cancel copies"}</Button>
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
