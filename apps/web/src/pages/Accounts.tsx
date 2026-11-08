import type { Channel, Group, OAuthNetwork } from "@j-post/domain/api"
import { accountHint } from "@j-post/domain/networks"
import { useSearchParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { api, getChannels, getGroups, getHealth } from "../api.ts"
import { AccountsBoard } from "../components/AccountsBoard.tsx"
import { AccountMark } from "../components/Marks.tsx"
import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { channelName, formatDateTime, NETWORK_LABELS } from "../format.ts"
import { field } from "../form.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Card, cardClass } from "../ui/card.tsx"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog.tsx"
import { Input } from "../ui/input.tsx"

const useAction = () => {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

/** Bluesky has no sign-in page: reconnecting takes a new app password for the same handle. */
const BlueskyReconnect = (props: { channel: Channel; done: () => void }) => {
  const { busy, error, run } = useAction()
  return (
    <form
      class="mt-2 flex w-full flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        if (await run(() => api.connectBluesky(props.channel.handle, field(data, "password"), undefined, props.channel.id))) props.done()
      }}
    >
      <Input class="max-w-xs" name="password" type="password" placeholder="New app password" aria-label={`New app password for ${props.channel.handle}`} required />
      <Button type="submit" disabled={busy()}>Reconnect</Button>
      <Show when={error()}>{(m) => <p class="w-full text-sm text-destructive" role="alert">{m()}</p>}</Show>
    </form>
  )
}

const Row = (props: { channel: Channel }) => {
  const { busy, error, run } = useAction()
  const [bluesky, setBluesky] = createSignal(false)
  const c = () => props.channel
  const reconnect = () =>
    c().network === "bluesky"
      ? setBluesky(true)
      : void run(async () => {
          window.location.href = (await api.reconnect(c().id)).url
        })
  return (
    <li class={[cardClass, "flex flex-wrap items-center gap-3 p-4"]} data-testid="channel" data-status={c().status}>
      <Show when={c().avatarUrl} fallback={<AccountMark network={c().network} size={36} />}>{(src) => <img src={src()} alt="" class="h-9 w-9 rounded-full" />}</Show>
      <div class="min-w-0">
        <p class="font-medium">{c().displayName ?? c().handle}</p>
        <p class="text-sm text-muted-foreground">
          {c().handle} · {NETWORK_LABELS[c().network]}
          <Show when={c().lastCheckedAt}>{(at) => <> · checked {formatDateTime(at())}</>}</Show>
        </p>
        <Show when={c().status === "needs_reconnect"}>
          <p class="mt-1 text-sm text-ochre-ink">Needs reconnecting{c().lastError ? `: ${c().lastError}` : "."}</p>
        </Show>
        <Show when={error()}>{(m) => <p class="mt-1 text-sm text-destructive">{m()}</p>}</Show>
      </div>
      <div class="ml-auto flex flex-wrap gap-2">
        <Show when={c().network !== "fake"}>
          <Button variant="secondary" type="button" disabled={busy()} onClick={reconnect}>Reconnect</Button>
        </Show>
        <Button variant="secondary" type="button" disabled={busy()} onClick={() => run(() => api.checkChannel(c().id))}>Check</Button>
        <Dialog>
          <DialogTrigger class={buttonVariants({ variant: "destructive" })} disabled={busy()}>Disconnect</DialogTrigger>
          <DialogContent role="alertdialog">
            <DialogHeader>
              <DialogTitle>Disconnect {channelName(c())}?</DialogTitle>
              <DialogDescription>Its scheduled posts will be cancelled.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose variant="secondary">Keep</DialogClose>
              <DialogClose variant="destructive" onClick={() => void run(() => api.disconnect(c().id))}>Disconnect</DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      <Show when={bluesky()}>
        <BlueskyReconnect channel={c()} done={() => setBluesky(false)} />
      </Show>
    </li>
  )
}

const BlueskyForm = () => {
  const { busy, error, run } = useAction()
  return (
    <form
      class={[cardClass, "space-y-3 p-4"]}
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        const data = new FormData(form)
        const ok = await run(() => api.connectBluesky(field(data, "identifier"), field(data, "password"), field(data, "service")))
        if (ok) form.reset()
      }}
    >
      <h2 class="font-semibold">Bluesky</h2>
      <p class="text-sm text-muted-foreground">
        Create an app password in Bluesky under Settings, Privacy and security, App passwords. J-Post never sees your main password.
      </p>
      <Input name="identifier" placeholder="you.bsky.social" aria-label="Bluesky handle" required />
      <Input name="password" type="password" placeholder="xxxx-xxxx-xxxx-xxxx" aria-label="App password" required />
      <details class="text-sm">
        <summary class="cursor-pointer text-muted-foreground">Self-hosted PDS</summary>
        <Input class="mt-2" name="service" placeholder="https://bsky.social" aria-label="PDS URL" />
      </details>
      <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert">{m()}</p>}</Show>
      <Button type="submit" disabled={busy()}>Connect Bluesky</Button>
    </form>
  )
}

const MastodonForm = () => {
  const { busy, error, run } = useAction()
  return (
    <form
      class={[cardClass, "space-y-3 p-4"]}
      onSubmit={(e) => {
        e.preventDefault()
        const instance = field(e.currentTarget, "instance")
        void run(async () => {
          window.location.href = (await api.startMastodon(instance)).url
        })
      }}
    >
      <h2 class="font-semibold">Mastodon</h2>
      <p class="text-sm text-muted-foreground">You will sign in on your server and come back here. {accountHint("mastodon")}</p>
      <Input name="instance" placeholder="mastodon.social" aria-label="Mastodon server" required />
      <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert">{m()}</p>}</Show>
      <Button type="submit" disabled={busy()}>Continue to Mastodon</Button>
    </form>
  )
}

/** Networks that connect on their own consent page and come back here. */
const OAuthConnect = (props: { network: typeof OAuthNetwork.Type; label: string; note: string }) => {
  const { busy, error, run } = useAction()
  return (
    <Card class="space-y-3 p-4">
      <h2 class="font-semibold">{props.label}</h2>
      <p class="text-sm text-muted-foreground">{props.note} {accountHint(props.network)}</p>
      <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert">{m()}</p>}</Show>
      <Button type="button" disabled={busy()} onClick={() => run(async () => {
        window.location.href = (await api.startOAuth(props.network)).url
      })}>Continue to {props.label}</Button>
    </Card>
  )
}

const FakeForm = () => {
  const { busy, error, run } = useAction()
  return (
    <form
      class={[cardClass, "space-y-3 border-dashed p-4"]}
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        if (await run(() => api.connectFake(field(form, "handle")))) form.reset()
      }}
    >
      <h2 class="font-semibold">Test network</h2>
      <p class="text-sm text-muted-foreground">Local end-to-end runs only.</p>
      <Input name="handle" placeholder="handle" aria-label="Test handle" required />
      <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert">{m()}</p>}</Show>
      <Button type="submit" disabled={busy()}>Connect test channel</Button>
    </form>
  )
}

/**
 * One group: its name, whether composing offers it, and which accounts are in
 * it. The row keeps the group as the API last answered it, so a change shows
 * at once and the next save sends the revision the previous one returned; a
 * refused save puts the server's state back. A refetch replaces it.
 */
const GroupRow = (props: { group: Group; channels: ReadonlyArray<Channel> }) => {
  const { busy, error, run } = useAction()
  const [g, setGroup] = createSignal(props.group)
  // A refetch started before the last save answers with an older revision; the row keeps the newer one it already has.
  createEffect(
    () => props.group,
    (group) => {
      if (group.revision >= g().revision) setGroup(group)
    },
  )
  const save = async (patch: { name?: string; publishTarget?: boolean; channelIds?: ReadonlyArray<string> }) => {
    const before = g()
    setGroup({ ...before, ...patch })
    const ok = await run(async () => setGroup(await api.updateGroup(before.id, { ...patch, expectedRevision: before.revision })))
    if (!ok) setGroup(before)
  }
  const toggle = (channelId: string) => save({ channelIds: g().channelIds.includes(channelId) ? g().channelIds.filter((id) => id !== channelId) : [...g().channelIds, channelId] })
  return (
    <li class={[cardClass, "space-y-3 p-4"]} data-testid="group">
      <div class="flex flex-wrap items-center gap-3">
        <Input
          class="max-w-xs"
          aria-label={`Group name: ${g().name}`}
          value={g().name}
          disabled={busy()}
          onChange={(e) => {
            const name = e.currentTarget.value.trim()
            if (name && name !== g().name) void save({ name })
          }}
        />
        <label class="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={g().publishTarget} disabled={busy()} onChange={(e) => void save({ publishTarget: e.currentTarget.checked })} />
          Offer when composing
        </label>
        <Button variant="destructive" class="ml-auto" type="button" disabled={busy()} aria-label={`Delete group ${g().name}`} onClick={() => run(() => api.deleteGroup(g().id))}>Delete</Button>
      </div>
      <div class="flex flex-wrap gap-x-4 gap-y-2">
        <For each={props.channels}>
          {(c) => (
            <label class="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={g().channelIds.includes(c.id)} disabled={busy()} aria-label={`${g().name}: ${channelName(c)}`} onChange={() => void toggle(c.id)} />
              <AccountMark network={c.network} size={16} />
              {c.handle}
            </label>
          )}
        </For>
      </div>
      <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert">{m()}</p>}</Show>
    </li>
  )
}

const Groups = (props: { channels: ReadonlyArray<Channel> }) => {
  const groups = createMemo(() => getGroups())
  const { busy, error, run } = useAction()
  return (
    <section class="space-y-3" aria-labelledby="groups-heading">
      <div>
        <h2 class="font-semibold" id="groups-heading">Groups</h2>
        <p class="text-sm text-muted-foreground">A named set of accounts. One offered when composing is one choice that posts to all of them.</p>
      </div>
      <ul class="space-y-3">
        <For each={groups()} keyed={(g) => g.id}>{(g) => <GroupRow group={g()} channels={props.channels} />}</For>
      </ul>
      <form
        class="flex flex-wrap gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget
          if (await run(() => api.createGroup({ name: field(form, "name").trim() }))) form.reset()
        }}
      >
        <Input class="max-w-xs" name="name" placeholder="Group name, e.g. Personal" aria-label="New group name" required />
        <Button variant="secondary" type="submit" disabled={busy()}>Create group</Button>
        <Show when={error()}>{(m) => <p class="w-full text-sm text-destructive" role="alert">{m()}</p>}</Show>
      </form>
    </section>
  )
}

export const Accounts = () => {
  const channels = createMemo(() => getChannels())
  const health = createMemo(() => getHealth())
  const [search] = useSearchParams<{ error?: string; connected?: string; reconnected?: string; view?: string }>()
  const board = () => search.view === "board"
  // Names the account that came back, so a sign-in as the wrong account is seen at once.
  const outcome = () => {
    const id = search.reconnected ?? search.connected
    const channel = id ? channels().find((c) => c.id === id) : undefined
    return channel ? `${search.reconnected ? "Reconnected" : "Connected"} ${channelName(channel)}.` : null
  }
  return (
    <>
      <PageHeader title="Accounts" finding={`${channels().length} connected`}>
        <nav class="seg" aria-label="View">
          <a class="seg-item" href="/accounts" aria-current={board() ? undefined : "page"}>List</a>
          <a class="seg-item" href="/accounts?view=board" aria-current={board() ? "page" : undefined}>Board</a>
        </nav>
      </PageHeader>
      <PageBody class="space-y-8">
        <Show when={search.error}>{(m) => <p class="rounded-field bg-rust-soft p-3 text-sm text-rust-ink" role="alert">{m()}</p>}</Show>
        <Show when={outcome()}>{(m) => <p class="rounded-field bg-moss-soft p-3 text-sm text-moss" role="status">{m()}</p>}</Show>
        <Show when={!board()} fallback={<AccountsBoard />}>
          <Show when={channels().length > 0} fallback={<p class="text-sm text-muted-foreground">No accounts yet. Connect one below.</p>}>
            <ul class="space-y-3">
              <For each={channels()} keyed={(c) => c.id}>{(c) => <Row channel={c()} />}</For>
            </ul>
          </Show>
          <Groups channels={channels()} />
          <div class="grid gap-4 md:grid-cols-2">
            <BlueskyForm />
            <MastodonForm />
            <Show when={health().networks.threads}>
              <OAuthConnect network="threads" label="Threads" note="You will sign in on Threads and come back here." />
            </Show>
            <Show when={health().networks.instagram}>
              <OAuthConnect network="instagram" label="Instagram" note="You will sign in with Facebook, choose your Instagram account and its Page, and come back here." />
            </Show>
            <Show when={health().networks.tiktok}>
              <OAuthConnect
                network="tiktok"
                label="TikTok"
                note="You will sign in on TikTok and come back here. J-Post posts videos. Until TikTok approves J-Post, every post is private (Only me) and your TikTok account must be set to private. TikTok asks you to connect again every 6 months."
              />
            </Show>
            <Show when={health().networks.x}>
              <OAuthConnect
                network="x"
                label="X"
                note="You will sign in on X and come back here. Each post spends this J-Post's X API credits: about 1.5¢, or 20¢ with a link."
              />
            </Show>
            <Show when={health().testNetwork}>
              <FakeForm />
            </Show>
          </div>
        </Show>
      </PageBody>
    </>
  )
}
