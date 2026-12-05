import type { OAuthNetwork } from "@postjr/domain/api"
import { accountHint, type Network, unavailableLabel } from "@postjr/domain/networks"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { api, getHealth, getMe } from "../api.ts"
import { awaitingApprovalNetworks, NETWORK_LABELS, networkShortLabel, offeredNetworks } from "../format.ts"
import { field, useAction, useLeaving } from "../form.ts"
import { Button, type ButtonVariant, buttonVariants } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import { Spinner } from "../ui/spinner.tsx"
import { DialogBody } from "../ui/dialog.tsx"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "../ui/sheet.tsx"
import { ActionError } from "./Billing.tsx"
import { Icon } from "./Icons.tsx"
import { AccountMark } from "./Marks.tsx"
import { TelegramConnect } from "./TelegramConnect.tsx"

/** What a network that asks for something first needs from the person. */
const NOTES: Partial<Record<Network, string>> = {
  fake: "Local end-to-end runs only.",
  bluesky: "Create an app password in Bluesky under Settings, Privacy and security, App passwords. PostJr never sees your main password.",
  mastodon: "You will sign in on your server and come back here.",
}

const note = (network: Network) => [NOTES[network], accountHint(network)].filter(Boolean).join(" ")

const oauthNetwork = (n: Network): typeof OAuthNetwork.Type | undefined => (n === "threads" || n === "instagram" || n === "tiktok" || n === "x" || n === "linkedin" || n === "youtube" || n === "discord" || n === "pinterest" || n === "slack" ? n : undefined)

const BlueskyForm = (props: { done: () => void }) => {
  const { busy, error, refused, run } = useAction()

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
      <details class="t-meta">
        <summary class="cursor-pointer text-muted-foreground">Self-hosted PDS</summary>
        <Input class="mt-2" name="service" placeholder="https://bsky.social" aria-label="PDS URL" />
      </details>
      <ActionError error={error()} refused={refused()} />
      <Button type="submit" pending={busy()}>Connect Bluesky</Button>
    </form>
  )
}

const MastodonForm = () => {
  const { busy, error, refused, run } = useAction()

  return (
    <form
      class="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        const instance = field(e.currentTarget, "instance")
        void run(async () => {
          window.location.href = (await api.startMastodon(instance)).url
        }, true)
      }}
    >
      <Input name="instance" placeholder="mastodon.social" aria-label="Mastodon server" required />
      <ActionError error={error()} refused={refused()} />
      <Button type="submit" pending={busy()}>Continue to Mastodon</Button>
    </form>
  )
}

/**
 * Leaves for a network's own consent page, which comes back to Accounts. The
 * button stays busy until the page is gone: `useAction` clears its flag as soon
 * as the address is set, which is before the browser leaves.
 */
const useOAuthStart = () => {
  const { error, refused, run } = useAction()
  const [leaving, setLeaving] = useLeaving<Network>()

  const start = async (network: typeof OAuthNetwork.Type) => {
    setLeaving(network)

    if (!(await run(async () => void (window.location.href = (await api.startOAuth(network)).url)))) setLeaving(null)
  }

  return { error, refused, leaving, start }
}

/** A connect button for a network that signs in on its own page: no step in between, the button says it is on its way. */
const OAuthButton = (props: { network: typeof OAuthNetwork.Type; variant?: ButtonVariant }) => {
  const { error, refused, leaving, start } = useOAuthStart()

  return (
    <span class="inline-grid justify-items-end gap-1">
      {/* The row already names the network; the accessible name keeps it for a screen reader moving between buttons. */}
      <Button type="button" variant={props.variant} pending={leaving() !== null} aria-label={`Connect ${networkShortLabel(props.network)}`} onClick={() => start(props.network)}>
        Connect
      </Button>
      <ActionError error={error()} refused={refused()} />
    </span>
  )
}

const FakeForm = (props: { done: () => void }) => {
  const { busy, error, refused, run } = useAction()

  return (
    <form
      class="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault()

        if (await run(() => api.connectFake(field(e.currentTarget, "handle")))) props.done()
      }}
    >
      <Input name="handle" placeholder="handle" aria-label="Test handle" required />
      <ActionError error={error()} refused={refused()} />
      <Button type="submit" pending={busy()}>Connect test channel</Button>
    </form>
  )
}

/** The networks that need something typed before they connect. */
const ConnectForm = (props: { network: Network; done: () => void }) => (
  <Switch>
    <Match when={props.network === "bluesky"}><BlueskyForm done={props.done} /></Match>
    <Match when={props.network === "mastodon"}><MastodonForm /></Match>
    <Match when={props.network === "telegram"}><TelegramConnect done={props.done} /></Match>
    <Match when={props.network === "fake"}><FakeForm done={props.done} /></Match>
  </Switch>
)

/**
 * The button that connects an account. A network that signs in on its own page
 * (Threads, Instagram, TikTok, X, LinkedIn, YouTube) goes there straight from its button or its
 * item in the list; Bluesky, Mastodon and the test network ask for a handle or
 * server first, in a Sheet.
 */
export const AddAccount = (props: { variant?: ButtonVariant; /** Connects this network; the button reads "Connect" and its accessible name names the network. */ network?: Network; class?: string }) => (
  <Show when={props.network && oauthNetwork(props.network)} fallback={<AddAccountSheet {...props} />}>
    {(network) => <OAuthButton network={network()} variant={props.variant} />}
  </Show>
)

const AddAccountSheet = (props: { variant?: ButtonVariant; network?: Network; class?: string }) => {
  const health = createMemo(() => getHealth())
  const me = createMemo(() => getMe())
  const oauth = useOAuthStart()
  const [open, setOpen] = createSignal(false)
  const [network, setNetwork] = createSignal<Network | null>(null)

  /** Opening starts on the chosen network, or the list; closing, by any route, returns to that start for the next opening. */
  const change = (next: boolean) => {
    if (next) setNetwork(props.network ?? null)
    setOpen(next)
  }

  return (
    <Sheet open={open()} onOpenChange={change}>
      <SheetTrigger class={[buttonVariants({ variant: props.variant }), props.class]} aria-label={props.network ? `Connect ${networkShortLabel(props.network)}` : undefined}>
        <Show when={props.network} fallback={<><Icon name="plus" />Add account</>}>Connect</Show>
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
                <div class="grid gap-2">
                  <ul class="grid grid-cols-2 gap-2">
                    <For each={offeredNetworks(health(), me())}>
                      {(n) => (
                        <li>
                          <Button
                            variant="outline"
                            size="lg"
                            type="button"
                            class="h-12 w-full justify-start gap-2.5 px-3 t-meta font-medium disabled:opacity-60"
                            disabled={oauth.leaving() !== null}
                            aria-busy={oauth.leaving() === n ? "true" : undefined}
                            onClick={() => {
                              const direct = oauthNetwork(n)

                              if (direct) void oauth.start(direct)
                              else setNetwork(n)
                            }}
                          >
                            <span aria-hidden="true"><AccountMark network={n} size={24} /></span>
                            {NETWORK_LABELS[n]}
                            <Show when={oauth.leaving() === n}><Spinner class="ml-auto" /></Show>
                          </Button>
                        </li>
                      )}
                    </For>
                    <For each={awaitingApprovalNetworks(health(), me())}>
                      {(n) => (
                        <li class="col-span-2 flex h-12 items-center gap-2.5 rounded-field border border-rule px-3 t-meta text-muted-foreground" data-testid="awaiting-approval">
                          <span aria-hidden="true"><AccountMark network={n.id} size={24} off /></span>
                          <span class="min-w-0 flex-1 truncate font-medium">{n.label}</span>
                          <span>{unavailableLabel(n)}</span>
                        </li>
                      )}
                    </For>
                  </ul>
                  <ActionError error={oauth.error()} refused={oauth.refused()} />
                </div>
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
