import type { Post, Publication } from "@postjr/domain/api"
import type { Network } from "@postjr/domain/networks"
import { useNavigate, usePreloadRoute } from "@solidjs/router"
import { createEffect, createMemo, createSignal, createUniqueId, For, isPending, Loading, onSettled, Show } from "solid-js"
import { findPosts, getChannels, useAttentionCount } from "../api.ts"
import { excerpt, formatDeparture, isScheduled, NETWORK_LABELS, worstLabel } from "../format.ts"
import { signOut } from "../session.ts"
import { MOD } from "../shell.ts"
import { Dialog, DialogPanel, DialogTitle } from "../ui/dialog.tsx"
import { Kbd } from "../ui/kbd.tsx"
import { isDraft } from "./DeletePost.tsx"
import { Icon, type IconName } from "./Icons.tsx"
import { AccountMark } from "./Marks.tsx"
import { openSupport } from "./Support.tsx"

/** How long typing pauses before the server is asked for matching posts. */
const SEARCH_PAUSE_MS = 150

const GROUPS = ["Go to", "Posts", "Accounts", "Actions"] as const

type Group = (typeof GROUPS)[number]

interface Command {
  readonly id: string
  readonly group: Group
  readonly label: string
  /** Text the query may also match: a post's whole text, an account's network. */
  readonly extra?: string
  readonly icon?: IconName
  readonly network?: Network
  readonly meta?: string
  readonly shortcut?: ReadonlyArray<string>
  /** The page the command opens, warmed while it is the highlighted one. */
  readonly to?: string
  readonly run: () => void
}

/**
 * 0 when the command does not match. Every word of the query has to match: at
 * the start of the label (4), at the start of a word in it (3), inside a word
 * (2), inside `extra` (1), or, for the short labels of pages and actions, as
 * letters in order ("agd" finds Agenda, 1). A post's text is never matched
 * that way: scattered letters would match nearly every post.
 */
const rank = (command: Command, query: string) => {
  const label = command.label.toLowerCase()
  const extra = command.extra?.toLowerCase() ?? ""
  const scattered = command.group === "Go to" || command.group === "Actions"
  let total = 1

  for (const word of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const at = label.indexOf(word)

    if (at === 0) total += 4
    else if (at > 0) total += label[at - 1] === " " ? 3 : 2
    else if ((scattered && inOrder(label, word)) || extra.includes(word)) total += 1
    else return 0
  }

  return total
}

const inOrder = (text: string, word: string) => {
  let next = 0

  for (const letter of text) if (letter === word[next] && ++next === word.length) return true

  return false
}

const postMeta = (post: { readonly publications: ReadonlyArray<Pick<Publication, "state" | "betweenParts" | "dueAt">> }, draft: boolean) => {
  if (draft) return "Draft"
  const due = post.publications.filter(isScheduled).map((p) => p.dueAt)

  return due.length > 0 ? formatDeparture(Math.min(...due), new Date()) : undefined
}

const Palette = (props: { onClose: () => void; onToggleSidebar?: () => void }) => {
  const navigate = useNavigate()
  const preloadRoute = usePreloadRoute()
  const [query, setQuery] = createSignal("")
  // The list opens on the recent posts; typing asks the server for matching ones once typing pauses. The palette
  // never waits for them. Each new search, and closing the palette, cancels the one before.
  const [posts, setPosts] = createSignal<ReadonlyArray<Post>>([])
  // The query `posts` answers. Until it catches up with what is typed, the list holds the previous search's posts, which cannot match: "No matches" would be wrong.
  const [answered, setAnswered] = createSignal("")
  const [searchFailed, setSearchFailed] = createSignal(false)
  /** Enter was pressed before the search for the typed text answered; the highlighted entry opens once it has. */
  const [enterWaiting, setEnterWaiting] = createSignal(false)
  const answeredNow = () => answered() === query().trim()

  createEffect(
    () => query().trim(),
    (text) => {
      const search = new AbortController()

      const settle = () => {
        if (!search.signal.aborted) setAnswered(text)
      }

      // A debounce, cleared by the next keystroke and when the palette closes; the opening list needs none.
      const timer = setTimeout(
        () =>
          void findPosts(text, search.signal)
            .then(
              (found) => {
                if (search.signal.aborted) return
                setPosts(found)
                setSearchFailed(false)
              },
              () => !search.signal.aborted && setSearchFailed(true),
            )
            .then(settle),
        text ? SEARCH_PAUSE_MS : 0,
      )

      return () => {
        clearTimeout(timer)
        search.abort()
      }
    },
  )

  const channels = createMemo(() => getChannels())
  const attention = useAttentionCount()
  const id = createUniqueId()
  // The highlight follows a command, not a position: posts found after it is set must not move it onto another command.
  const [active, setActive] = createSignal<string | null>(null)
  let input!: HTMLInputElement
  let list!: HTMLDivElement

  const commands = createMemo((): ReadonlyArray<Command> => {
    const go = (path: string) => ({ to: path, run: () => navigate(path) })

    const recent = posts()
      .toSorted((a, b) => b.updatedAt - a.updatedAt)

    return [
      { id: "calendar", group: "Go to", label: "Calendar", icon: "calendar", ...go("/calendar") },
      {
        id: "agenda",
        group: "Go to",
        label: "Agenda",
        icon: "agenda",
        meta: attention() > 0 ? `${attention()} ${attention() === 1 ? "needs" : "need"} attention` : undefined,
        ...go("/agenda"),
      },
      { id: "new-post", group: "Go to", label: "New post", icon: "compose", ...go("/compose") },
      { id: "history", group: "Go to", label: "History", icon: "history", ...go("/history") },
      { id: "analytics", group: "Go to", label: "Analytics", icon: "analytics", ...go("/analytics") },
      { id: "accounts", group: "Go to", label: "Accounts", icon: "accounts", ...go("/accounts") },
      { id: "settings", group: "Go to", label: "Settings", icon: "settings", ...go("/settings") },
      ...recent.map((post): Command => {
        const draft = isDraft(post)

        return {
          id: `post-${post.id}`,
          group: "Posts",
          label: excerpt(post.body),
          extra: post.body,
          icon: draft ? "compose" : "clock",
          meta: postMeta(post, draft) ?? worstLabel(post.publications),
          ...go(`/posts/${post.id}`),
        }
      }),
      ...channels().map((channel): Command => ({
        id: `account-${channel.id}`,
        group: "Accounts",
        label: channel.status === "needs_reconnect" ? `Reconnect ${channel.handle}` : channel.handle,
        extra: NETWORK_LABELS[channel.network],
        network: channel.network,
        meta: channel.status === "needs_reconnect" ? "needs reconnecting" : undefined,
        ...go("/accounts"),
      })),
      ...(props.onToggleSidebar ? [{ id: "sidebar", group: "Actions", label: "Toggle sidebar", icon: "panel", shortcut: [MOD, "B"], run: props.onToggleSidebar } satisfies Command] : []),
      { id: "create-key", group: "Actions", label: "Create API key", icon: "settings", ...go("/settings?section=developer") },
      { id: "report-problem", group: "Actions", label: "Report a problem", icon: "help", run: () => openSupport("bug") },
      { id: "send-feedback", group: "Actions", label: "Send feedback", icon: "help", run: () => openSupport("idea") },
      { id: "sign-out", group: "Actions", label: "Sign out", icon: "signOut", run: () => void signOut() },
    ]
  })

  /** Matches in group order, best first, each with its position in the whole list for arrow keys. */
  const groups = createMemo(() => {
    const words = query().trim()

    const ranked = commands().flatMap((command) => {
      const score = rank(command, words)

      return score > 0 ? [{ command, score }] : []
    })

    let index = 0

    return GROUPS.flatMap((name) => {
      const items = ranked
        .filter((r) => r.command.group === name)
        .toSorted((a, b) => b.score - a.score)
        .slice(0, name === "Posts" ? (words ? 8 : 5) : undefined)
        .map((r) => ({ command: r.command, index: index++ }))

      return items.length > 0 ? [{ name, items }] : []
    })
  })

  const flat = createMemo(() => groups().flatMap((g) => g.items))
  const current = () => Math.max(0, flat().findIndex((item) => item.command.id === active()))
  const optionId = (index: number) => `${id}-option-${index}`

  createEffect(current, (index) => {
    if (index === 0) list.scrollTop = 0
    else document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" })
  })
  // The highlighted command's page starts loading before Enter, as a hovered link's does.
  createEffect(
    () => flat()[current()]?.command.to,
    (to) => {
      if (to) preloadRoute(to, { preloadData: true })
    },
  )
  onSettled(() => input.focus())

  createEffect(
    () => enterWaiting() && answeredNow(),
    (ready) => {
      if (!ready) return
      setEnterWaiting(false)
      const hit = flat()[current()]

      if (hit) run(hit.command)
    },
  )

  const run = (command: Command) => {
    props.onClose()
    command.run()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const count = flat().length

    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && count > 0) {
      event.preventDefault()
      setActive(flat()[(current() + (event.key === "ArrowDown" ? 1 : -1) + count) % count]!.command.id)
    } else if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault()

      // The list still holds the previous search's posts, and the answer may rank another first: wait for it.
      if (!answeredNow()) {
        setEnterWaiting(true)

        return
      }

      const hit = flat()[current()]

      if (!hit) return

      // A refetch in flight holds the list at its last state, so what the query matches is not on screen yet: Enter would open the wrong item.
      if (isPending(flat)) return
      run(hit.command)
    }
  }

  return (
    <>
      <div class="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-4 text-muted-foreground">
        <Icon name="search" />
        <input
          ref={(node) => (input = node)}
          class="min-w-0 flex-1 bg-transparent t-input text-foreground outline-none placeholder:text-muted-foreground"
          type="text"
          role="combobox"
          aria-label="Search commands, posts and accounts"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={flat().length > 0 ? optionId(current()) : undefined}
          aria-autocomplete="list"
          autocomplete="off"
          spellcheck={false}
          placeholder="Type a command or search posts and accounts…"
          value={query()}
          onInput={(e) => {
            setQuery(e.currentTarget.value)
            setActive(null)
            setEnterWaiting(false)
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div ref={(node) => (list = node)} id={`${id}-list`} role="listbox" aria-label="Results" class="min-h-0 flex-1 overflow-y-auto p-1.5">
        <For each={groups()}>
          {(group) => (
            <div role="group" aria-labelledby={`${id}-group-${group.name}`}>
              <div id={`${id}-group-${group.name}`} role="presentation" class="px-2.5 pt-2 pb-1 t-meta text-muted-foreground">{group.name}</div>
              <For each={group.items}>
                {({ command, index }) => (
                  <div
                    id={optionId(index)}
                    role="option"
                    aria-selected={current() === index ? "true" : "false"}
                    class="flex h-8 cursor-default items-center gap-2.5 rounded-lg px-2.5 t-meta aria-selected:bg-accent"
                    onPointerMove={() => setActive(command.id)}
                    onClick={() => run(command)}
                  >
                    {command.network ? <AccountMark network={command.network} size={18} /> : command.icon && <Icon name={command.icon} class="text-muted-foreground" />}
                    <span class="min-w-0 truncate">{command.label}</span>
                    <span class="ml-auto flex shrink-0 items-center gap-1.5 t-meta text-muted-foreground">
                      {command.meta}
                      <For each={command.shortcut}>{(key) => <Kbd>{key}</Kbd>}</For>
                    </span>
                  </div>
                )}
              </For>
            </div>
          )}
        </For>
        <Show when={searchFailed()}>
          <p class="px-3 py-2 t-meta text-rust-ink" role="alert">Could not search posts. Pages and accounts still work.</p>
        </Show>
        <Show when={flat().length === 0 && answeredNow() && !searchFailed()}>
          <p class="px-3 py-6 text-center t-meta text-muted-foreground" role="status">No matches</p>
        </Show>
      </div>
      <footer class="flex shrink-0 gap-3.5 border-t border-border px-3.5 py-2 t-meta text-muted-foreground max-md:hidden">
        <span class="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span>
        <span class="flex items-center gap-1"><Kbd>↵</Kbd> open</span>
        <span class="flex items-center gap-1"><Kbd>esc</Kbd> close</span>
      </footer>
    </>
  )
}

/**
 * Ctrl/Cmd+K: go to a page, jump to a post or draft by its text, open an
 * account, or run an action. The dialog is the platform's <dialog>, so focus
 * is trapped, Escape closes it and focus returns to what opened it. It opens
 * and closes without animation: it is a keyboard action.
 */
export const CommandPalette = (props: { open: boolean; onOpenChange: (open: boolean) => void; onToggleSidebar?: () => void }) => (
  <Dialog open={props.open} onOpenChange={props.onOpenChange}>
    <DialogPanel
      data-slot="command"
      class="mx-auto mt-[12vh] mb-auto max-h-[min(34rem,calc(100dvh-12vh-1rem))] w-[min(600px,calc(100vw-1rem))] flex-col overflow-hidden rounded-2xl border border-border bg-popover p-0 text-popover-foreground shadow-[0_24px_70px_rgba(31,42,55,.28)] open:flex backdrop:bg-foreground/30"
    >
      <DialogTitle class="sr-only">Command palette</DialogTitle>
      <Show when={props.open}>
        <Loading fallback={<p class="p-6 text-center t-meta text-muted-foreground">Loading…</p>}>
          <Palette onClose={() => props.onOpenChange(false)} onToggleSidebar={props.onToggleSidebar} />
        </Loading>
      </Show>
    </DialogPanel>
  </Dialog>
)
