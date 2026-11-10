import { DEFAULT_FEED_TEMPLATE, type Feed, type FeedItem, MAX_FEEDS } from "@j-post/domain/api"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getChannels, getFeeds, getGroups } from "../api.ts"
import { formatDateTime } from "../format.ts"
import { field, useAction } from "../form.ts"
import { Badge } from "../ui/badge.tsx"
import { Button } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"

const phoneButton = "max-md:h-11"
const phoneInput = "max-md:text-base"

const Items = (props: { readonly items: ReadonlyArray<typeof FeedItem.Type>; readonly testid: string }) => (
  <Show when={props.items.length > 0} fallback={<p class="text-sm text-muted-foreground">No items in this feed.</p>}>
    <ol class="space-y-1.5 text-sm" data-testid={props.testid}>
      <For each={props.items}>
        {(item) => (
          <li class="min-w-0">
            <p class="truncate font-medium" title={item.title}>{item.title || "Untitled"}</p>
            <p class="truncate text-xs text-muted-foreground" title={item.link ?? undefined}>
              {item.publishedAt === null ? "" : `${formatDateTime(item.publishedAt)} · `}{item.link ?? "no link"}
            </p>
          </li>
        )}
      </For>
    </ol>
  </Show>
)

/**
 * The fields of a feed. A group sends its members the drafts; with none chosen, the ticked accounts get them.
 * `feed` is the feed edited; without it the form adds one and also asks what the first fetch imports.
 */
const FeedForm = (props: { readonly feed?: Feed; readonly onDone: () => void }) => {
  const all = createMemo(() => getChannels())
  const channels = () => all().filter((c) => c.status === "active")
  const groups = createMemo(() => getGroups())
  const { busy, error, run } = useAction()
  const [preview, setPreview] = createSignal<{ readonly title: string; readonly items: ReadonlyArray<typeof FeedItem.Type> } | null>(null)
  const [url, setUrl] = createSignal("")
  const probe = useAction()
  const editing = () => props.feed

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    const form = event.currentTarget instanceof HTMLFormElement ? event.currentTarget : null

    if (!form) return

    const data = new FormData(form)
    const groupId = field(data, "group")
    const destination = groupId ? { groupId } : { channelIds: data.getAll("channel").map(String) }
    const name = field(data, "name").trim()
    const template = field(data, "template").trim()
    const feed = editing()

    const done = await run(() =>
      feed
        ? api.updateFeed(feed.id, { name: name || undefined, template: template || undefined, ...destination, expectedRevision: feed.revision })
        : api.createFeed({
            url: field(data, "url").trim(),
            name: name || undefined,
            template: template || undefined,
            firstFetch: field(data, "firstFetch") === "none" ? "none" : "latest",
            ...destination,
          }),
    )

    if (done) {
      if (!feed) form.reset()

      setPreview(null)
      props.onDone()
    }
  }

  return (
    <form class="grid gap-3" onSubmit={submit} data-testid={editing() ? "edit-feed-form" : "add-feed-form"}>
      <Show when={!editing()}>
        <label class="grid gap-1 text-sm font-medium">
          Feed address
          <div class="flex gap-2">
            <Input class={phoneInput} name="url" type="url" inputmode="url" autocomplete="off" placeholder="https://example.com/feed.xml" required onInput={(e) => { setUrl(e.currentTarget.value); setPreview(null) }} />
            <Button
              class={["shrink-0", phoneButton]}
              type="button"
              variant="secondary"
              disabled={probe.busy() || url().trim() === ""}
              onClick={() => void probe.run(async () => setPreview(await api.previewFeed(url().trim())))}
            >
              {probe.busy() ? "Reading…" : "Preview"}
            </Button>
          </div>
        </label>
        <Show when={probe.error()}>{(m) => <p class="text-sm text-destructive" role="alert" data-testid="preview-error">{m()}</p>}</Show>
        <Show when={preview()}>
          {(p) => (
            <div class="grid gap-1.5 rounded-field bg-muted p-3" data-testid="feed-preview">
              <p class="truncate text-sm font-semibold" title={p().title}>{p().title || "Untitled feed"}</p>
              <Items items={p().items.slice(0, 5)} testid="preview-items" />
            </div>
          )}
        </Show>
      </Show>
      <label class="grid gap-1 text-sm font-medium">
        Name
        <Input class={phoneInput} name="name" maxlength={80} placeholder={editing() ? undefined : "The feed's own title"} value={editing()?.name ?? ""} required={!!editing()} />
      </label>
      <label class="grid gap-1 text-sm font-medium">
        Draft text
        <Input class={phoneInput} name="template" maxlength={1000} placeholder={DEFAULT_FEED_TEMPLATE} value={editing()?.template ?? ""} />
        <span class="text-xs font-normal text-muted-foreground">{"{title}"}, {"{link}"}, {"{summary}"}, {"{author}"} and {"{feed}"} are filled in.</span>
      </label>
      <label class="grid gap-1 text-sm font-medium">
        Group
        <select class="h-[34px] w-full min-w-0 rounded-field border border-input bg-card px-3 text-sm max-md:h-11 max-md:text-base" name="group" value={editing()?.groupId ?? ""}>
          <option value="">No group: the accounts below</option>
          <For each={groups()}>{(g) => <option value={g.id}>{g.name}</option>}</For>
        </select>
      </label>
      <fieldset class="grid gap-1">
        <legend class="mb-1 text-sm font-medium">Accounts</legend>
        <Show when={channels().length > 0} fallback={<p class="text-sm text-muted-foreground">No connected accounts. Drafts are made without one.</p>}>
          <For each={channels()}>
            {(c) => (
              <label class="flex min-w-0 items-center gap-2 text-sm max-md:min-h-11">
                <input class="accent-primary" type="checkbox" name="channel" value={c.id} checked={editing()?.channelIds.includes(c.id) ?? false} />
                <span class="min-w-0 truncate" title={c.handle}>{c.handle}</span>
              </label>
            )}
          </For>
        </Show>
      </fieldset>
      <Show when={!editing()}>
        <label class="grid gap-1 text-sm font-medium">
          First fetch
          <select class="h-[34px] w-full min-w-0 rounded-field border border-input bg-card px-3 text-sm max-md:h-11 max-md:text-base" name="firstFetch">
            <option value="latest">Draft the newest item now</option>
            <option value="none">Draft nothing until a new item appears</option>
          </select>
        </label>
      </Show>
      <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert" data-testid="feed-error">{m()}</p>}</Show>
      <DialogFooter>
        <DialogClose class={phoneButton} variant="secondary">Cancel</DialogClose>
        <Button class={phoneButton} type="submit" disabled={busy()}>{busy() ? "Saving…" : editing() ? "Save" : "Follow feed"}</Button>
      </DialogFooter>
    </form>
  )
}

const destination = (feed: Feed, groupName: (id: string) => string | undefined) =>
  feed.groupId !== null
    ? `Group ${groupName(feed.groupId) ?? "(removed)"}`
    : feed.channelIds.length === 0
      ? "No accounts"
      : `${feed.channelIds.length} ${feed.channelIds.length === 1 ? "account" : "accounts"}`

const FeedRow = (props: { readonly feed: Feed; readonly groupName: (id: string) => string | undefined }) => {
  const { busy, error, run } = useAction()
  const [editing, setEditing] = createSignal(false)
  const f = () => props.feed
  const paused = () => f().status === "paused"

  return (
    <li class="space-y-2 py-3" data-testid="feed" data-status={f().status} data-failures={f().failures}>
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span class="min-w-0 font-medium wrap-anywhere" data-testid="feed-name">{f().name}</span>
        <Show when={paused()}><Badge variant="outline">Paused</Badge></Show>
        <Show when={f().failures > 0 && !paused()}><Badge variant="ochre">Failing</Badge></Show>
      </div>
      <p class="truncate text-xs text-muted-foreground" title={f().url}>{f().url}</p>
      <p class="text-xs text-muted-foreground">
        {destination(f(), props.groupName)} · {f().drafts} {f().drafts === 1 ? "draft" : "drafts"}
        {paused() ? "" : ` · next check ${formatDateTime(f().nextCheckAt)}`}
      </p>
      <Show when={f().lastError}>
        {(message) => (
          <p class="rounded-field bg-ochre-soft p-2 text-xs text-ochre-ink wrap-anywhere" role="status" data-testid="feed-last-error">
            {message()} {f().failures > 1 ? `Failed ${f().failures} times in a row.` : ""}
          </p>
        )}
      </Show>
      <Show when={f().latest.length > 0}>
        <details class="text-sm">
          <summary class="inline-flex min-h-7 cursor-pointer items-center text-muted-foreground max-md:min-h-11">Latest items</summary>
          <div class="pt-1"><Items items={f().latest.slice(0, 5)} testid="latest-items" /></div>
        </details>
      </Show>
      <div class="flex flex-wrap gap-2">
        <Button class={phoneButton} size="sm" variant="secondary" disabled={busy()} onClick={() => void run(() => api.updateFeed(f().id, { status: paused() ? "active" : "paused", expectedRevision: f().revision }))}>
          {paused() ? "Resume" : "Pause"}
        </Button>
        <Show when={!paused()}>
          <Button class={phoneButton} size="sm" variant="secondary" disabled={busy()} onClick={() => void run(() => api.checkFeed(f().id))}>Check now</Button>
        </Show>
        <Dialog open={editing()} onOpenChange={setEditing}>
          <DialogTrigger class="inline-flex h-7 items-center rounded-full border border-control px-2.5 text-[13px] font-medium hover:bg-accent max-md:h-11" aria-label={`Edit ${f().name}`}>Edit</DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle class="wrap-anywhere">Edit {f().name}</DialogTitle>
              <DialogDescription>Changes apply to drafts made from now on.</DialogDescription>
            </DialogHeader>
            <FeedForm feed={f()} onDone={() => setEditing(false)} />
          </DialogContent>
        </Dialog>
        <Dialog>
          <DialogTrigger class="inline-flex h-7 items-center rounded-full border border-rust-line bg-card px-2.5 text-[13px] font-medium text-destructive hover:bg-rust-bg max-md:h-11 md:ml-auto" disabled={busy()} aria-label={`Remove ${f().name}`}>Remove</DialogTrigger>
          <DialogContent role="alertdialog" class="overflow-x-hidden">
            <DialogHeader>
              <DialogTitle class="wrap-anywhere">Remove {f().name}?</DialogTitle>
              <DialogDescription>No more drafts are made from it. The {f().drafts === 1 ? "draft" : "drafts"} it made stay.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose class={phoneButton} variant="secondary">Keep</DialogClose>
              <DialogClose class={phoneButton} variant="destructive" onClick={() => void run(() => api.removeFeed(f().id))}>Remove</DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert">{m()}</p>}</Show>
    </li>
  )
}

export const Feeds = () => {
  const feeds = createMemo(() => getFeeds())
  const loaded = createMemo(() => getGroups())
  const groups = createMemo(() => new Map(loaded().map((g) => [g.id, g.name])))
  const [adding, setAdding] = createSignal(false)
  const full = () => feeds().length >= MAX_FEEDS

  return (
    <section id="feeds" class={[cardClass, "scroll-mt-4 space-y-3 p-4"]}>
      <div class="flex items-start gap-3">
        <div class="min-w-0">
          <h2 class="font-semibold">Feeds</h2>
          <p class="text-sm text-muted-foreground">
            Each new item of an RSS or Atom feed becomes a draft. Nothing is published. Feeds are checked about every 30 minutes.
          </p>
        </div>
        <Dialog open={adding()} onOpenChange={setAdding}>
          <DialogTrigger class="ml-auto inline-flex h-[34px] shrink-0 items-center rounded-full bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50 max-md:h-11" disabled={full()}>Add feed</DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add a feed</DialogTitle>
              <DialogDescription>Public https address of an RSS or Atom feed.</DialogDescription>
            </DialogHeader>
            <FeedForm onDone={() => setAdding(false)} />
          </DialogContent>
        </Dialog>
      </div>
      <Show when={full()}><p class="text-sm text-muted-foreground" data-testid="feeds-full">{MAX_FEEDS} feeds is the most. Remove one to add another.</p></Show>
      <Show when={feeds().length > 0} fallback={<p class="text-sm text-muted-foreground" data-testid="feeds-empty">No feeds yet.</p>}>
        <ul class="divide-y divide-rule text-sm">
          <For each={feeds()} keyed={(f) => f.id}>{(f) => <FeedRow feed={f()} groupName={(id) => groups().get(id)} />}</For>
        </ul>
      </Show>
    </section>
  )
}
