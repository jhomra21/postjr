import type { JSX } from "@solidjs/web"
import { createMemo, createSignal, Show } from "solid-js"
import { getChannels, getPosts, getPublications } from "../api.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"
import { AddAccount } from "./AddAccount.tsx"
import { Icon } from "./Icons.tsx"

const DISMISSED_KEY = "j-post.first-run-dismissed"

/** Whether this browser dismissed the card. Storage that is blocked just means the dismissal lasts until the page reloads. */
const createDismissed = () => {
  const stored = () => {
    try {
      return localStorage.getItem(DISMISSED_KEY) === "1"
    } catch {
      return false
    }
  }

  const [dismissed, setDismissed] = createSignal(stored())

  return [
    dismissed,
    () => {
      setDismissed(true)

      try {
        localStorage.setItem(DISMISSED_KEY, "1")
      } catch {
        // The card stays hidden for this page.
      }
    },
  ] as const
}

const Dock = () => (
  <svg viewBox="0 0 520 320" aria-hidden="true" class="block h-full w-full object-cover" preserveAspectRatio="xMidYMax slice">
    <rect width="520" height="320" fill="#e3eef6" />
    <rect y="190" width="520" height="130" fill="#2b6c9c" opacity=".18" />
    <path d="M0 215c14 0 14-8 28-8s14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8" fill="none" stroke="#2b6c9c" stroke-width="2" stroke-linecap="round" opacity=".6" />
    <path d="M0 262c14 0 14-8 28-8s14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8 14-8 28-8 14 8 28 8" fill="none" stroke="#2b6c9c" stroke-width="2" stroke-linecap="round" opacity=".35" />
    <rect x="300" y="168" width="220" height="14" rx="3" fill="#1f2a37" />
    <rect x="320" y="182" width="8" height="60" fill="#1f2a37" />
    <rect x="400" y="182" width="8" height="60" fill="#1f2a37" />
    <rect x="480" y="182" width="8" height="60" fill="#1f2a37" />
    <rect x="312" y="140" width="6" height="28" fill="#1f2a37" />
    <circle cx="315" cy="136" r="6" fill="#b7791f" />
    <g transform="translate(70 150) scale(2.6)">
      <rect x="15" y="6" width="3.2" height="5" rx=".6" fill="#c7482c" />
      <rect x="7.5" y="10" width="13" height="5" rx="1" fill="#2b6c9c" />
      <path d="M4 16h20l-2.6 4.5H6.6z" fill="#1f2a37" />
    </g>
  </svg>
)

const Step = (props: { n: number; title: string; done: boolean; current: boolean; children: JSX.Element; action?: JSX.Element }) => (
  <li class="grid grid-cols-[28px_minmax(0,1fr)] items-start gap-3" data-testid="first-run-step" data-state={props.done ? "done" : props.current ? "now" : "later"}>
    <span
      class={[
        "inline-flex size-7 items-center justify-center rounded-full border-[1.5px] font-display text-[13px] leading-none font-semibold",
        props.done ? "border-moss bg-moss text-white" : props.current ? "border-primary text-primary" : "border-control text-muted-foreground",
      ]}
    >
      {props.done ? <Icon name="check" class="stroke-2" /> : props.n}
    </span>
    <div>
      <p class={["font-semibold", { "text-faint": !props.done && !props.current }]}>
        {props.title}
        <Show when={props.done}>
          <span class="sr-only"> (done)</span>
        </Show>
      </p>
      <p class={["mt-0.5 text-[13px]", props.done || props.current ? "text-muted-foreground" : "text-faint"]}>{props.children}</p>
      <Show when={props.current && props.action}>
        <div class="mt-2">{props.action}</div>
      </Show>
    </div>
  </li>
)

/**
 * The three steps to a first post, each a real control, ticked by the data:
 * an account exists, a post exists, a copy is scheduled or has gone out. It
 * goes when the third is done.
 */
const Steps = (props: { onDismiss: () => void }) => {
  const channels = createMemo(() => getChannels())
  const posts = createMemo(() => getPosts())
  const copies = createMemo(() => getPublications("scheduled,claimed,publishing,processing,published,failed,unconfirmed"))
  const done = () => [channels().length > 0, posts().length > 0, copies().length > 0] as const
  const current = () => done().indexOf(false)
  const latest = () => posts().reduce((best, post) => (post.updatedAt > best.updatedAt ? post : best), posts()[0]!)

  return (
    <Show when={current() !== -1}>
      <section class={[cardClass, "relative mb-5 grid overflow-hidden md:grid-cols-[1.1fr_1fr]"]} aria-labelledby="first-run-heading" data-testid="first-run">
        <div class="flex flex-col gap-4 p-5 md:p-7">
          <div>
            <h2 class="font-display text-2xl leading-tight font-semibold tracking-[-0.01em]" id="first-run-heading">Welcome aboard.</h2>
            <p class="mt-1.5 text-sm text-muted-foreground">Three steps to your first post. The agenda fills in as you go.</p>
          </div>
          <ol class="flex flex-col gap-4 text-sm">
            <Step n={1} title="Connect an account" done={done()[0]} current={current() === 0} action={<AddAccount />}>
              Bluesky takes an app password. Mastodon signs you in on your server and brings you back.
            </Step>
            <Step
              n={2}
              title="Write a post"
              done={done()[1]}
              current={current() === 1}
              action={<a class={buttonVariants()} href="/compose"><Icon name="compose" />Write a post</a>}
            >
              One text goes to every account you pick. Customize a copy only where a network needs it.
            </Step>
            <Step
              n={3}
              title="Schedule it"
              done={done()[2]}
              current={current() === 2}
              action={<a class={buttonVariants()} href={`/posts/${latest().id}`}><Icon name="clock" />Open your draft</a>}
            >
              Pick a time. J-Post publishes while you sleep and tells you what went out.
            </Step>
          </ol>
          <p class="text-xs text-muted-foreground">
            Prefer the terminal? <code class="rounded bg-accent px-1 py-px">j-post channels connect</code> does step 1. Agents can use the MCP server from Settings.
          </p>
        </div>
        <div class="order-first h-40 bg-sea-soft md:order-last md:h-auto md:min-h-80" data-testid="first-run-picture">
          <Dock />
        </div>
        <Button variant="ghost" size="icon-sm" class="absolute top-3 right-3" aria-label="Dismiss" onClick={props.onDismiss}>
          <Icon name="close" />
        </Button>
      </section>
    </Show>
  )
}

/** The steps card, unless this browser dismissed it. */
export const FirstRun = () => {
  const [dismissed, dismiss] = createDismissed()

  return (
    <Show when={!dismissed()}>
      <Steps onDismiss={dismiss} />
    </Show>
  )
}
