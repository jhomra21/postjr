import type { OAuthNetwork } from "@j-post/domain/api"
import { accountHint, type Network } from "@j-post/domain/networks"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { api, getHealth } from "../api.ts"
import { NETWORK_LABELS, offeredNetworks } from "../format.ts"
import { field, useAction } from "../form.ts"
import { Button, type ButtonVariant, buttonVariants } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import { DialogBody } from "../ui/dialog.tsx"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "../ui/sheet.tsx"
import { Icon } from "./Icons.tsx"
import { AccountMark } from "./Marks.tsx"

const NOTES: Record<Network, string> = {
  fake: "Local end-to-end runs only.",
  bluesky: "Create an app password in Bluesky under Settings, Privacy and security, App passwords. J-Post never sees your main password.",
  mastodon: "You will sign in on your server and come back here.",
  threads: "You will sign in on Threads and come back here.",
  instagram: "You will sign in with Facebook, choose your Instagram account and its Page, and come back here.",
  tiktok:
    "You will sign in on TikTok and come back here. J-Post posts videos. Until TikTok approves J-Post, every post is private (Only me) and your TikTok account must be set to private. TikTok asks you to connect again every 6 months.",
  x: "You will sign in on X and come back here. Each post spends this J-Post's X API credits: about 1.5¢, or 20¢ with a link.",
}

const note = (network: Network) => [NOTES[network], accountHint(network)].filter(Boolean).join(" ")

const oauthNetwork = (n: Network): typeof OAuthNetwork.Type | undefined => (n === "threads" || n === "instagram" || n === "tiktok" || n === "x" ? n : undefined)

const BlueskyForm = (props: { done: () => void }) => {
  const { busy, error, run } = useAction()

  return (
    <form
      class="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)

        if (await run(() => api.connectBluesky(field(data, "identifier"), field(data, "password"), field(data, "service")))) props.done()
      }}
    >
      <Input name="identifier" placeholder="you.bsky.social" aria-label="Bluesky handle" required />
      <Input name="password" type="password" placeholder="xxxx-xxxx-xxxx-xxxx" aria-label="App password" required />
      <details class="text-sm">
        <summary class="cursor-pointer text-muted-foreground">Self-hosted PDS</summary>
        <Input class="mt-2" name="service" placeholder="https://bsky.social" aria-label="PDS URL" />
      </details>
      <Show when={error()}>{(m) => <p class="text-sm text-rust-ink" role="alert">{m()}</p>}</Show>
      <Button type="submit" disabled={busy()}>Connect Bluesky</Button>
    </form>
  )
}

const MastodonForm = () => {
  const { busy, error, run } = useAction()

  return (
    <form
      class="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        const instance = field(e.currentTarget, "instance")
        void run(async () => {
          window.location.href = (await api.startMastodon(instance)).url
        })
      }}
    >
      <Input name="instance" placeholder="mastodon.social" aria-label="Mastodon server" required />
      <Show when={error()}>{(m) => <p class="text-sm text-rust-ink" role="alert">{m()}</p>}</Show>
      <Button type="submit" disabled={busy()}>Continue to Mastodon</Button>
    </form>
  )
}

/** Networks that connect on their own consent page and come back here. */
const OAuthConnect = (props: { network: typeof OAuthNetwork.Type }) => {
  const { busy, error, run } = useAction()

  return (
    <div class="space-y-3">
      <Show when={error()}>{(m) => <p class="text-sm text-rust-ink" role="alert">{m()}</p>}</Show>
      <Button
        type="button"
        disabled={busy()}
        onClick={() =>
          run(async () => {
            window.location.href = (await api.startOAuth(props.network)).url
          })
        }
      >
        Continue to {NETWORK_LABELS[props.network]}
      </Button>
    </div>
  )
}

const FakeForm = (props: { done: () => void }) => {
  const { busy, error, run } = useAction()

  return (
    <form
      class="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault()

        if (await run(() => api.connectFake(field(e.currentTarget, "handle")))) props.done()
      }}
    >
      <Input name="handle" placeholder="handle" aria-label="Test handle" required />
      <Show when={error()}>{(m) => <p class="text-sm text-rust-ink" role="alert">{m()}</p>}</Show>
      <Button type="submit" disabled={busy()}>Connect test channel</Button>
    </form>
  )
}

const ConnectForm = (props: { network: Network; done: () => void }) => (
  <Switch>
    <Match when={props.network === "bluesky"}><BlueskyForm done={props.done} /></Match>
    <Match when={props.network === "mastodon"}><MastodonForm /></Match>
    <Match when={props.network === "fake"}><FakeForm done={props.done} /></Match>
    <Match when={oauthNetwork(props.network)}>{(network) => <OAuthConnect network={network()} />}</Match>
  </Switch>
)

/**
 * The button and the Sheet that connect an account: first the network, then
 * that network's own sign-in. OAuth networks leave for the network's page and
 * come back to Accounts; Bluesky and the test network finish here.
 */
export const AddAccount = (props: { variant?: ButtonVariant; /** Opens on this network's sign-in, and the button names it. */ network?: Network }) => {
  const health = createMemo(() => getHealth())
  const [open, setOpen] = createSignal(false)
  const [network, setNetwork] = createSignal<Network | null>(null)

  /** Opening starts on the chosen network, or the list; closing, by any route, returns to that start for the next opening. */
  const change = (next: boolean) => {
    if (next) setNetwork(props.network ?? null)
    setOpen(next)
  }

  return (
    <Sheet open={open()} onOpenChange={change}>
      <SheetTrigger class={buttonVariants({ variant: props.variant })}>
        <Show when={props.network} fallback={<><Icon name="plus" />Add account</>}>{(n) => <>Connect {NETWORK_LABELS[n()]}</>}</Show>
      </SheetTrigger>
      <SheetContent class="w-[26rem]!">
        <div class="grid gap-4 p-5">
          <SheetHeader>
            <SheetTitle>Add account</SheetTitle>
            <SheetDescription>{network() ? note(network()!) : "Choose a network."}</SheetDescription>
          </SheetHeader>
          <DialogBody>
            <Show
              when={network()}
              fallback={
                <ul class="grid grid-cols-2 gap-2">
                  <For each={offeredNetworks(health())}>
                    {(n) => (
                      <li>
                        <button
                          type="button"
                          class="flex h-12 w-full items-center gap-2.5 rounded-field border border-control bg-card px-3 text-sm font-medium hover:bg-accent"
                          onClick={() => setNetwork(n)}
                        >
                          <span aria-hidden="true"><AccountMark network={n} size={24} /></span>
                          {NETWORK_LABELS[n]}
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              }
            >
              {(n) => (
                <>
                  <Button variant="ghost" size="sm" class="justify-self-start" onClick={() => setNetwork(null)}>
                    <Icon name="chevron" class="rotate-90" />
                    Back
                  </Button>
                  <ConnectForm network={n()} done={() => change(false)} />
                </>
              )}
            </Show>
          </DialogBody>
        </div>
      </SheetContent>
    </Sheet>
  )
}
