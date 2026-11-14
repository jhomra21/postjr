import type { Channel, Publication } from "@postjr/domain/api"
import { useNavigate } from "@solidjs/router"
import { createSignal, For, Show } from "solid-js"
import { ApiError, messageWithProblems, NetworkError } from "../api.ts"
import { copyPost } from "../copyPost.ts"
import { excerpt, formatTime, toLocalInput } from "../format.ts"
import { Button } from "../ui/button.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"
import { Account } from "./Account.tsx"
import { useAccountOf } from "./PublicationItem.tsx"

const SLOT_MS = 15 * 60_000

/** The first quarter hour after `now`: a time that has not passed. */
const nextSlot = (now: number) => (Math.floor(now / SLOT_MS) + 1) * SLOT_MS

/** What the server's 422 says, in words a person can act on: the fix is always "Make changes". */
const problemWords = (cause: unknown) => {
  if (cause instanceof NetworkError) return "Could not reach PostJr. Try again."

  if (!(cause instanceof ApiError) || cause.status !== 422) return messageWithProblems(cause)
  const problems = Object.values(cause.problems).flat()

  if (problems.length === 0) return messageWithProblems(cause)

  return problems
    .map((p) => (p.startsWith("Unknown media") ? "An image or video in this post is no longer in PostJr. Choose Make changes to add it again." : /alt text/i.test(p) ? "Every image and video needs alt text. Choose Make changes to add it." : p))
    .join(" ")
}

/**
 * Opens when a post that already went out (or failed, or was cancelled) is dropped on a day. Nothing changes until a choice is made:
 * "Post as is" schedules a copy at the chosen time on the accounts that can still receive it; "Make changes" saves the copy as a draft
 * planned for that time and opens it.
 */
export const PostAgain = (props: { copies: ReadonlyArray<Publication>; dueAt: number; channels: ReadonlyArray<Channel>; onClose: () => void }) => {
  const navigate = useNavigate()
  const accountOf = useAccountOf()
  const first = () => props.copies[0]!
  // The drop's time may be earlier than now (Month keeps the clock time): the next quarter hour is chosen and the note says why.
  const passed = props.dueAt <= Date.now()
  const [at, setAt] = createSignal(toLocalInput(passed ? nextSlot(Date.now()) : props.dueAt))
  const [busy, setBusy] = createSignal<"post" | "edit" | null>(null)
  const [error, setError] = createSignal<string | null>(null)

  const accounts = () =>
    [...new Map(props.copies.map((c) => [c.channelId, c])).values()].map((c) => {
      const status = props.channels.find((ch) => ch.id === c.channelId)?.status ?? "disconnected"

      return { id: c.channelId, status, channel: accountOf(c) }
    })

  const active = () => accounts().filter((a) => a.status === "active").map((a) => a.id)
  const kept = () => accounts().filter((a) => a.status !== "disconnected").map((a) => a.id)
  const chosen = () => new Date(at()).getTime()

  const run = (kind: "post" | "edit") => async () => {
    if (!Number.isFinite(chosen())) return setError("Choose a day and time.")

    if (kind === "post" && chosen() <= Date.now()) return setError("That time has already passed. Pick a later time.")
    setBusy(kind)
    setError(null)

    try {
      if (kind === "post") {
        await copyPost(first().postId, { channelIds: active(), dueAt: chosen() })
        props.onClose()
      } else {
        const post = await copyPost(first().postId, { channelIds: kept(), plannedAt: chosen() })
        navigate(`/posts/${post.id}`)
      }
    } catch (e) {
      setError(problemWords(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => open || props.onClose()}>
      <DialogContent class="w-[min(440px,calc(100vw-2rem))]" data-testid="post-again">
        <DialogHeader>
          <DialogTitle>Post again</DialogTitle>
          <DialogDescription>{excerpt(first().text.split("\n")[0]!, 80)}</DialogDescription>
        </DialogHeader>
        <label class="block">
          <span class="label">New time</span>
          <Input type="datetime-local" value={at()} onInput={(e) => setAt(e.currentTarget.value)} required />
        </label>
        <Show when={passed}>
          <p class="t-meta text-muted-foreground">The original time, {formatTime(props.dueAt)}, has passed, so the next free slot is chosen.</p>
        </Show>
        <ul class="grid gap-2" aria-label="Accounts">
          <For each={accounts()}>
            {(a) => (
              <li class="flex max-w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5" data-status={a.status}>
                <Account channel={a.channel} size="sm" label class={a.status === "disconnected" ? "text-muted-foreground" : ""} />
                <Show when={a.status === "needs_reconnect"}>
                  <span class="t-meta inline-flex items-center gap-1.5 text-ochre-ink"><i class="size-[7px] rounded-full bg-ochre" />Needs reconnecting · <a class="font-medium underline underline-offset-[3px]" href="/accounts">Reconnect</a>, left out of Post as is</span>
                </Show>
                <Show when={a.status === "disconnected"}>
                  <span class="t-meta text-muted-foreground">No longer connected · <a class="font-medium text-primary-hover underline underline-offset-[3px]" href="/accounts">Connect it again in Accounts</a>, left out</span>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Show when={active().length === 0}>
          <p class="t-meta text-muted-foreground">No account can receive this post now. Choose Make changes to pick other accounts.</p>
        </Show>
        <Show when={error()}>{(m) => <p class="t-meta text-rust-ink" role="alert">{m()}</p>}</Show>
        <DialogFooter>
          <DialogClose variant="ghost" disabled={busy() !== null}>Cancel</DialogClose>
          <Button variant="secondary" type="button" pending={busy() === "edit"} disabled={busy() === "post"} onClick={run("edit")}>Make changes</Button>
          <Button type="button" pending={busy() === "post"} disabled={active().length === 0 || busy() === "edit"} onClick={run("post")}>Post as is</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
