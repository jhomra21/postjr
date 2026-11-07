import type { Channel, OAuthNetwork } from "@j-post/domain/api"
import { accountHint } from "@j-post/domain/networks"
import { useSearchParams } from "@solidjs/router"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getChannels, getHealth } from "../api.ts"
import { channelName, formatDateTime, NETWORK_LABELS } from "../format.ts"
import { field } from "../form.ts"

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
        if (await run(() => api.connectBluesky(props.channel.handle.replace(/^@/, ""), field(data, "password"), undefined, props.channel.id))) props.done()
      }}
    >
      <input class="input max-w-xs" name="password" type="password" placeholder="New app password" aria-label={`New app password for ${props.channel.handle}`} required />
      <button class="btn-primary" type="submit" disabled={busy()}>Reconnect</button>
      <Show when={error()}>{(m) => <p class="w-full text-sm text-red-700" role="alert">{m()}</p>}</Show>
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
    <li class="card flex flex-wrap items-center gap-3 p-4" data-testid="channel" data-status={c().status}>
      <Show when={c().avatarUrl}>{(src) => <img src={src()} alt="" class="h-9 w-9 rounded-full" />}</Show>
      <div>
        <p class="font-medium">{c().displayName ?? c().handle}</p>
        <p class="text-sm text-stone-500">
          {c().handle} · {NETWORK_LABELS[c().network]}
          <Show when={c().lastCheckedAt}>{(at) => <> · checked {formatDateTime(at())}</>}</Show>
        </p>
        <Show when={c().status === "needs_reconnect"}>
          <p class="mt-1 text-sm text-orange-800">Needs reconnecting{c().lastError ? `: ${c().lastError}` : "."}</p>
        </Show>
        <Show when={error()}>{(m) => <p class="mt-1 text-sm text-red-700">{m()}</p>}</Show>
      </div>
      <div class="ml-auto flex gap-2">
        <Show when={c().network !== "fake"}>
          <button class="btn-secondary" type="button" disabled={busy()} onClick={reconnect}>Reconnect</button>
        </Show>
        <button class="btn-secondary" type="button" disabled={busy()} onClick={() => run(() => api.checkChannel(c().id))}>Check</button>
        <button
          class="btn-danger"
          type="button"
          disabled={busy()}
          onClick={() => {
            if (confirm(`Disconnect ${channelName(c())}? Its scheduled posts will be cancelled.`)) void run(() => api.disconnect(c().id))
          }}
        >
          Disconnect
        </button>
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
      class="card space-y-3 p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        const data = new FormData(form)
        const ok = await run(() => api.connectBluesky(field(data, "identifier"), field(data, "password"), field(data, "service")))
        if (ok) form.reset()
      }}
    >
      <h2 class="font-semibold">Bluesky</h2>
      <p class="text-sm text-stone-600">
        Create an app password in Bluesky under Settings, Privacy and security, App passwords. J-Post never sees your main password.
      </p>
      <input class="input" name="identifier" placeholder="you.bsky.social" aria-label="Bluesky handle" required />
      <input class="input" name="password" type="password" placeholder="xxxx-xxxx-xxxx-xxxx" aria-label="App password" required />
      <details class="text-sm">
        <summary class="cursor-pointer text-stone-600">Self-hosted PDS</summary>
        <input class="input mt-2" name="service" placeholder="https://bsky.social" aria-label="PDS URL" />
      </details>
      <Show when={error()}>{(m) => <p class="text-sm text-red-700" role="alert">{m()}</p>}</Show>
      <button class="btn-primary" type="submit" disabled={busy()}>Connect Bluesky</button>
    </form>
  )
}

const MastodonForm = () => {
  const { busy, error, run } = useAction()
  return (
    <form
      class="card space-y-3 p-4"
      onSubmit={(e) => {
        e.preventDefault()
        const instance = field(e.currentTarget, "instance")
        void run(async () => {
          window.location.href = (await api.startMastodon(instance)).url
        })
      }}
    >
      <h2 class="font-semibold">Mastodon</h2>
      <p class="text-sm text-stone-600">You will sign in on your server and come back here. {accountHint("mastodon")}</p>
      <input class="input" name="instance" placeholder="mastodon.social" aria-label="Mastodon server" required />
      <Show when={error()}>{(m) => <p class="text-sm text-red-700" role="alert">{m()}</p>}</Show>
      <button class="btn-primary" type="submit" disabled={busy()}>Continue to Mastodon</button>
    </form>
  )
}

/** Networks that connect on their own consent page and come back here. */
const OAuthConnect = (props: { network: typeof OAuthNetwork.Type; label: string; note: string }) => {
  const { busy, error, run } = useAction()
  return (
    <div class="card space-y-3 p-4">
      <h2 class="font-semibold">{props.label}</h2>
      <p class="text-sm text-stone-600">{props.note} {accountHint(props.network)}</p>
      <Show when={error()}>{(m) => <p class="text-sm text-red-700" role="alert">{m()}</p>}</Show>
      <button class="btn-primary" type="button" disabled={busy()} onClick={() => run(async () => {
        window.location.href = (await api.startOAuth(props.network)).url
      })}>Continue to {props.label}</button>
    </div>
  )
}

const FakeForm = () => {
  const { busy, error, run } = useAction()
  return (
    <form
      class="card space-y-3 border-dashed p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        if (await run(() => api.connectFake(field(form, "handle")))) form.reset()
      }}
    >
      <h2 class="font-semibold">Test network</h2>
      <p class="text-sm text-stone-600">Local end-to-end runs only.</p>
      <input class="input" name="handle" placeholder="handle" aria-label="Test handle" required />
      <Show when={error()}>{(m) => <p class="text-sm text-red-700" role="alert">{m()}</p>}</Show>
      <button class="btn-primary" type="submit" disabled={busy()}>Connect test channel</button>
    </form>
  )
}

export const Channels = () => {
  const channels = createMemo(() => getChannels())
  const health = createMemo(() => getHealth())
  const [search] = useSearchParams<{ error?: string; connected?: string; reconnected?: string }>()
  // Names the account that came back, so a sign-in as the wrong account is seen at once.
  const outcome = () => {
    const id = search.reconnected ?? search.connected
    const channel = id ? channels().find((c) => c.id === id) : undefined
    return channel ? `${search.reconnected ? "Reconnected" : "Connected"} ${channelName(channel)}.` : null
  }
  return (
    <div class="space-y-8">
      <h1 class="text-xl font-semibold">Channels</h1>
      <Show when={search.error}>{(m) => <p class="rounded-md bg-red-50 p-3 text-sm text-red-800" role="alert">{m()}</p>}</Show>
      <Show when={outcome()}>{(m) => <p class="rounded-md bg-green-50 p-3 text-sm text-green-900" role="status">{m()}</p>}</Show>
      <Show when={channels().length > 0} fallback={<p class="text-sm text-stone-600">No channels yet. Connect one below.</p>}>
        <ul class="space-y-3">
          <For each={channels()}>{(c) => <Row channel={c} />}</For>
        </ul>
      </Show>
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
    </div>
  )
}
