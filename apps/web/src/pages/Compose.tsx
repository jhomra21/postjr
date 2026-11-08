import type { Channel, Media, Post } from "@j-post/domain/api"
import { rulesFor, validateVariant, type MediaFacts, type Network } from "@j-post/domain/networks"
import { xCostCents } from "@j-post/domain/text"
import { useNavigate, useParams } from "@solidjs/router"
import { createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { createStore } from "solid-js"
import { ulid } from "ulid"
import { api, ApiError, getChannels, getGroups, getMedia, getPost, NetworkError } from "../api.ts"
import { AccountPicker } from "../components/AccountPicker.tsx"
import { DeleteEverywhere, DeletePost, isDraft } from "../components/DeletePost.tsx"
import { Icon } from "../components/Icons.tsx"
import { AccountMark } from "../components/Marks.tsx"
import { MediaEditor, pickMedia, type Picked, type Prepared } from "../components/MediaEditor.tsx"
import { PageBody } from "../components/PageHeader.tsx"
import { PublishButton } from "../components/PublishButton.tsx"
import { byId, isMarkable, MarkDeleted } from "../components/PublicationItem.tsx"
import { tiktokDraft, type TikTokDraft, tiktokIssues, TikTokPanel, tiktokSettings } from "../components/TikTokSettings.tsx"
import { channelName, excerpt, formatDeparture, NETWORK_LABELS, toLocalInput } from "../format.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Textarea } from "../ui/textarea.tsx"
import { toast } from "../ui/toast.tsx"
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip.tsx"

type DraftMedia = MediaFacts & { assetId: string; alt: string; url: string; describing?: boolean }

const toDraft = (media: Media, alt: string): DraftMedia => ({
  assetId: media.id,
  alt,
  url: media.url,
  kind: media.kind,
  mime: media.mime,
  bytes: media.bytes,
  width: media.width,
  height: media.height,
  durationMs: media.durationMs,
})

interface Draft {
  body: string
  media: Array<DraftMedia>
  /** Channel id to override text. Absent means the shared text. */
  overrides: Record<string, string>
  /** TikTok channel id to its settings. */
  tiktok: Record<string, TikTokDraft>
  selected: Array<string>
  when: "now" | "later"
  at: string
}

const rulesOf = (channel: Channel) => rulesFor(channel.network, channel.limits)

/** What keeps a channel's version from being sent. */
const issuesOf = (channel: Channel, draft: Draft) => [
  ...validateVariant(rulesOf(channel), draft.overrides[channel.id] ?? draft.body, draft.media),
  ...(channel.network === "tiktok" ? tiktokIssues(draft.tiktok[channel.id]) : []),
]

const bodyClass = "block w-full min-h-[150px] resize-none bg-transparent px-4 pt-4 pb-3 text-base outline-none [field-sizing:content] placeholder:text-faint"

const tabClass = (on: boolean) =>
  `inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium ${on ? "bg-sea-soft text-primary" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`

/** One account's tab: its own text once customized (the shared text until then), and the settings that belong to its network. */
const ChannelCopy = (props: {
  channel: Channel
  draft: Draft
  onOverride: (text: string | null) => void
  onTikTok: (patch: Partial<TikTokDraft>) => void
  onKeyDown: (e: KeyboardEvent) => void
}) => {
  const override = () => props.draft.overrides[props.channel.id]
  return (
    <div data-testid={`variant-${props.channel.id}`}>
      <Show
        when={override() !== undefined}
        fallback={
          <div class="min-h-[150px] px-4 pt-4 pb-3">
            <p class="whitespace-pre-wrap text-base">{props.draft.body || <span class="text-faint">Nothing yet</span>}</p>
            <div class="mt-3 flex items-center gap-3">
              <Button variant="secondary" type="button" onClick={() => props.onOverride(props.draft.body)}>
                Customize
              </Button>
              <span class="text-sm text-muted-foreground">Posts the text from All accounts.</span>
            </div>
          </div>
        }
      >
        <textarea
          class={bodyClass}
          aria-label={`Text for ${channelName(props.channel)}`}
          value={override()}
          onInput={(e) => props.onOverride(e.currentTarget.value)}
          onKeyDown={props.onKeyDown}
        />
        <div class="px-4 pb-2">
          <button class="text-sm text-muted-foreground underline" type="button" onClick={() => props.onOverride(null)}>
            Use shared text
          </button>
        </div>
      </Show>
      <Show when={props.channel.network === "tiktok"}>
        <div class="px-4 pb-3">
          <TikTokPanel
            channel={props.channel}
            draft={props.draft.tiktok[props.channel.id] ?? tiktokDraft()}
            videoMs={props.draft.media.find((m) => m.kind === "video")?.durationMs ?? null}
            onChange={props.onTikTok}
          />
        </div>
      </Show>
    </div>
  )
}

const Composer = (props: { post?: Post; media?: ReadonlyArray<DraftMedia> }) => {
  const id = props.post?.id ?? ulid()
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const navigate = useNavigate()
  const channels = createMemo(() => getChannels())
  const active = () => channels().filter((c) => c.status === "active")
  const groups = createMemo(() => getGroups())
  /** Groups offered as one choice, with members that can publish now; a group whose members are all chosen reads as chosen. */
  const targets = () => groups().flatMap((g) => {
    const members = g.channelIds.filter((id) => active().some((c) => c.id === id))
    return g.publishTarget && members.length > 0 ? [{ group: g, members }] : []
  })
  const scheduled = props.post?.publications.filter((p) => p.state === "scheduled") ?? []
  const [draft, setDraft] = createStore<Draft>({
    body: props.post?.body ?? "",
    media: [...(props.media ?? [])],
    overrides: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.body === null ? [] : [[v.channelId, v.body]]))),
    tiktok: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.tiktok ? [[v.channelId, tiktokDraft(v.tiktok)]] : []))),
    selected: [...new Set(scheduled.map((p) => p.channelId))],
    when: scheduled[0] ? "later" : "now",
    at: toLocalInput(scheduled[0]?.dueAt ?? Date.now() + 60 * 60_000),
  })
  const [error, setError] = createSignal<string | null>(null)
  const [problems, setProblems] = createSignal<Record<string, ReadonlyArray<string>>>({})
  const [busy, setBusy] = createSignal(false)
  const [publishing, setPublishing] = createSignal(false)
  const [picked, setPicked] = createSignal<Picked | null>(null)
  /** The copy tab showing: a channel id, or "all" for the shared text. */
  const [tab, setTab] = createSignal("all")
  /** The attachment whose alt text is open for editing. */
  const [altOpen, setAltOpen] = createSignal<string | null>(null)
  const [dragging, setDragging] = createSignal(false)
  let fileInput!: HTMLInputElement

  const selectedChannels = () => active().filter((c) => draft.selected.includes(c.id))
  /** The tab's account; a tab whose account was removed falls back to All accounts. */
  const copyId = createMemo(() => selectedChannels().find((c) => c.id === tab())?.id)
  const full = () => picked() !== null || draft.media.length >= maxMedia()
  const altIndex = () => draft.media.findIndex((m) => m.assetId === altOpen())
  const networks = createMemo(() => [...new Set(selectedChannels().map((c) => c.network))])
  /** What is left of a network's limit: the tightest account's when several share the network. */
  const room = (network: Network) =>
    Math.min(
      ...selectedChannels().filter((c) => c.network === network).map((c) => {
        const rules = rulesOf(c)
        return rules.maxChars - rules.length(draft.overrides[c.id] ?? draft.body)
      }),
    )
  // Every network takes one video, so one attachment is always possible, even where images are not (TikTok).
  const maxMedia = () => Math.max(1, Math.min(4, ...selectedChannels().map((c) => rulesOf(c).maxImages)))
  const blocked = () => selectedChannels().some((c) => issuesOf(c, draft).length > 0)

  const toggle = (id: string) =>
    setDraft((d) => {
      d.selected = d.selected.includes(id) ? d.selected.filter((x) => x !== id) : [...d.selected, id]
    })
  /** A group is one checkbox over its members: on adds them all, off removes them all. */
  const toggleGroup = (members: ReadonlyArray<string>) =>
    setDraft((d) => {
      const all = members.every((id) => d.selected.includes(id))
      d.selected = all ? d.selected.filter((id) => !members.includes(id)) : [...new Set([...d.selected, ...members])]
    })

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    if (full()) {
      setError(picked() ? "Finish the attachment you are editing first." : `This post takes at most ${maxMedia()} attachments.`)
      return
    }
    const video = file.type.startsWith("video/")
    if (video ? draft.media.length > 0 : draft.media.some((m) => m.kind === "video")) {
      setError("Every supported network takes one video on its own. Remove the attached media to add this file.")
      return
    }
    try {
      setPicked(await pickMedia(file))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const pickInput = (input: HTMLInputElement) => {
    const file = input.files?.[0]
    // Cleared so picking the same file again still fires change.
    input.value = ""
    return pickFile(file)
  }

  const attach = async (prepared: Prepared) => {
    const media = await api.upload(prepared.blob, prepared.video ?? undefined)
    const initialAlt = prepared.caption ?? ""
    const canDescribe = !prepared.video || prepared.frame !== null
    setDraft((d) => {
      if (!d.media.some((m) => m.assetId === media.id)) d.media.push({ ...toDraft(media, initialAlt), describing: !initialAlt && canDescribe })
    })
    setPicked(null)
    setAltOpen(media.id)
    if (!initialAlt && canDescribe) {
      try {
        const result = await api.describe(media.id, prepared.frame ?? undefined, navigator.language)
        setDraft((d) => {
          const item = d.media.find((m) => m.assetId === media.id)
          if (item && !item.alt.trim()) item.alt = result.alt
          if (item) item.describing = false
        })
      } catch {
        setDraft((d) => {
          const item = d.media.find((m) => m.assetId === media.id)
          if (item) item.describing = false
        })
      }
    }
  }

  const move = (index: number, by: number) =>
    setDraft((d) => {
      const [item] = d.media.splice(index, 1)
      if (item) d.media.splice(Math.max(0, Math.min(d.media.length, index + by)), 0, item)
    })

  const input = () => ({
    body: draft.body,
    media: draft.media.map(({ assetId, alt }) => ({ assetId, alt })),
    variants: [...new Set([...Object.keys(draft.overrides), ...Object.keys(draft.tiktok)])].map((channelId) => {
      const tiktok = tiktokSettings(draft.tiktok[channelId])
      return { channelId, body: draft.overrides[channelId] ?? null, ...(tiktok ? { tiktok } : {}) }
    }),
  })

  const save = async (schedule: boolean) => {
    if (busy()) return
    setBusy(true)
    setPublishing(schedule)
    setError(null)
    setProblems({})
    const dueAt = draft.when === "now" ? undefined : new Date(draft.at).getTime()
    // The client checks a save against the contract before sending it, so an empty date is caught here, in words.
    if (schedule && dueAt !== undefined && !Number.isFinite(dueAt)) {
      setError("Choose a date and time to publish.")
      setBusy(false)
      setPublishing(false)
      return
    }
    const payload = {
      ...input(),
      ...(schedule ? { schedule: { channelIds: [...draft.selected] as [string, ...string[]], dueAt } } : {}),
    }
    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          const post = props.post
            ? await api.updatePost(id, { ...payload, expectedRevision: props.post.revision })
            : await api.createPost({ ...payload, id })
          if (controller.signal.aborted) break
          if (schedule) {
            toast({
              key: `post:${post.id}`,
              title: dueAt === undefined ? "Departing now" : `Departs ${formatDeparture(dueAt, new Date())}`,
              description: excerpt(draft.body, 60),
              networks: selectedChannels().map((c) => c.network),
              departure: "scheduled",
              href: `/posts/${post.id}`,
            })
          } else toast({ title: "Draft saved", description: excerpt(draft.body, 60) })
          navigate(schedule ? "/agenda" : `/posts/${post.id}`)
          break
        } catch (e) {
          if (!schedule || !(e instanceof NetworkError) || attempt >= 3 || controller.signal.aborted) throw e
          // Safari can suspend the request while hidden. Resume on visibility,
          // not a timer, and resend the captured intent with the same id/revision.
          if (document.visibilityState !== "visible") {
            await new Promise<void>((resolve, reject) => {
              const cleanup = () => {
                document.removeEventListener("visibilitychange", visible)
                controller.signal.removeEventListener("abort", abort)
              }
              const visible = () => {
                if (document.visibilityState !== "visible") return
                cleanup()
                resolve()
              }
              const abort = () => {
                cleanup()
                reject(controller.signal.reason)
              }
              document.addEventListener("visibilitychange", visible)
              controller.signal.addEventListener("abort", abort, { once: true })
              visible()
            })
          }
        }
      }
    } catch (e) {
      if (controller.signal.aborted) return
      if (e instanceof ApiError) {
        setError(e.message)
        setProblems(e.problems)
      } else setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const setOverride = (channelId: string, text: string | null) =>
    setDraft((d) => {
      if (text === null) delete d.overrides[channelId]
      else d.overrides[channelId] = text
    })
  const shortcut = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !blocked() && draft.selected.length > 0) void save(true)
  }
  const issues = () =>
    selectedChannels().flatMap((c) => [...issuesOf(c, draft), ...(problems()[c.id] ?? [])].map((issue) => ({ handle: c.handle, issue })))
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") === true

  return (
    <PageBody class="pt-5 md:pt-7">
      <div class="mx-auto max-w-[760px] space-y-3">
        <AccountPicker active={active()} selected={selectedChannels()} groups={targets()} onToggle={toggle} onToggleGroup={toggleGroup} />

        <div
          class={[
            "rounded-2xl border bg-card shadow-[0_1px_2px_rgba(31,42,55,.05),0_8px_24px_rgba(31,42,55,.06)] has-[textarea:focus-visible]:border-ring",
            dragging() ? "border-ring ring-2 ring-ring/20" : "border-border",
          ]}
          onDragOver={(e) => hasFiles(e) && e.preventDefault()}
          onDragEnter={(e) => hasFiles(e) && setDragging(true)}
          onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node | null) || setDragging(false)}
          onDrop={(e) => {
            if (!hasFiles(e)) return
            e.preventDefault()
            setDragging(false)
            void pickFile(e.dataTransfer?.files[0])
          }}
          onPaste={(e) => {
            const file = e.clipboardData?.files[0]
            if (!file) return
            e.preventDefault()
            void pickFile(file)
          }}
        >
          <Show when={selectedChannels().length > 0}>
            <div role="tablist" aria-label="Copy" class="flex flex-wrap gap-1.5 px-3 pt-3">
              <button class={tabClass(copyId() === undefined)} type="button" role="tab" aria-selected={copyId() === undefined ? "true" : "false"} onClick={() => setTab("all")}>
                All accounts
              </button>
              <For each={selectedChannels()}>
                {(c) => (
                  <button class={tabClass(copyId() === c.id)} type="button" role="tab" aria-selected={copyId() === c.id ? "true" : "false"} onClick={() => setTab(c.id)}>
                    <AccountMark network={c.network} size={16} />
                    {c.handle}
                    <Show when={draft.overrides[c.id] !== undefined}>
                      <i class="size-1.5 rounded-full bg-ochre" aria-hidden="true" />
                      <span class="sr-only">own copy</span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </Show>

          <div role="tabpanel">
            <Show
              when={copyId()}
              keyed
              fallback={
                <textarea
                  class={bodyClass}
                  aria-label="Text"
                  placeholder="What do you want to share?"
                  value={draft.body}
                  onInput={(e) => setDraft((d) => void (d.body = e.currentTarget.value))}
                  onKeyDown={shortcut}
                />
              }
            >
              {(channelId) => (
                <ChannelCopy
                  channel={selectedChannels().find((c) => c.id === channelId)!}
                  draft={draft}
                  onOverride={(text) => setOverride(channelId, text)}
                  onTikTok={(patch) => setDraft((d) => void (d.tiktok[channelId] = { ...(d.tiktok[channelId] ?? tiktokDraft()), ...patch }))}
                  onKeyDown={shortcut}
                />
              )}
            </Show>
          </div>

          <Show when={issues().length > 0}>
            <ul class="space-y-1 px-4 pb-3 text-sm text-destructive">
              <For each={issues()}>{({ handle, issue }) => <li>{handle}: {issue}</li>}</For>
            </ul>
          </Show>

          <Show when={picked()} keyed>
            {(p) => (
              <div class="px-4 pb-3">
                <MediaEditor picked={p} onUse={attach} onDiscard={() => setPicked(null)} />
              </div>
            )}
          </Show>
          <input
            ref={(el) => (fileInput = el)}
            class="hidden"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
            disabled={full()}
            onChange={(e) => void pickInput(e.currentTarget)}
          />
          <ul class="flex flex-wrap items-center gap-2 px-4 pb-3">
            <For each={draft.media}>
              {(item, index) => (
                <li>
                  <button
                    class="relative block size-16 overflow-hidden rounded-field border border-border bg-background"
                    type="button"
                    aria-pressed={altOpen() === item.assetId ? "true" : "false"}
                    aria-label={`Describe ${item.kind} ${index() + 1}`}
                    onClick={() => setAltOpen(altOpen() === item.assetId ? null : item.assetId)}
                  >
                    <Show when={item.kind === "video"} fallback={<img src={item.url} alt="" class="size-full object-cover" />}>
                      <video src={item.url} preload="metadata" muted class="size-full object-cover" />
                    </Show>
                    <span class={`absolute bottom-1 left-1 rounded px-1 text-[10px] leading-4 font-semibold ${item.alt.trim() ? "bg-sea-soft text-primary" : "bg-ochre-soft text-ochre-ink"}`}>ALT</span>
                  </button>
                </li>
              )}
            </For>
            <li>
              <button
                class="inline-flex size-16 items-center justify-center rounded-field border border-dashed border-input text-muted-foreground hover:bg-accent/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                type="button"
                aria-label="Add media"
                disabled={full()}
                onClick={() => fileInput.click()}
              >
                <Icon name="plus" />
              </button>
            </li>
          </ul>
          <Show when={draft.media[altIndex()]}>
            {(item) => (
              <div class="mx-4 mb-3 flex gap-2 rounded-field bg-background p-2">
                <div class="flex-1">
                  <label class="sr-only" for={`alt-${item().assetId}`}>Alt text</label>
                  <Textarea
                    id={`alt-${item().assetId}`}
                    class="min-h-16"
                    placeholder={item().describing ? "Writing a description…" : `Describe the ${item().kind} for people who cannot see it`}
                    value={item().alt}
                    onInput={(e) => setDraft((d) => void (d.media[altIndex()]!.alt = e.currentTarget.value))}
                  />
                </div>
                <div class="flex flex-col gap-1">
                  <Tooltip>
                    <TooltipTrigger class={buttonVariants({ variant: "secondary", size: "icon-sm" })} type="button" aria-label="Move earlier" disabled={altIndex() === 0} onClick={() => move(altIndex(), -1)}>↑</TooltipTrigger>
                    <TooltipContent>Move earlier</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger class={buttonVariants({ variant: "secondary", size: "icon-sm" })} type="button" aria-label="Move later" disabled={altIndex() === draft.media.length - 1} onClick={() => move(altIndex(), 1)}>↓</TooltipTrigger>
                    <TooltipContent>Move later</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger class={buttonVariants({ variant: "destructive", size: "icon-sm" })} type="button" aria-label={`Remove ${item().kind}`} onClick={() => setDraft((d) => void d.media.splice(altIndex(), 1))}>✕</TooltipTrigger>
                    <TooltipContent>Remove {item().kind}</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            )}
          </Show>

          <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-rule px-3 py-2.5">
            <Tooltip>
              <TooltipTrigger class={buttonVariants({ variant: "ghost", size: "icon" })} type="button" aria-label="Attach media" disabled={full()} onClick={() => fileInput.click()}>
                <Icon name="paperclip" />
              </TooltipTrigger>
              <TooltipContent>Attach media</TooltipContent>
            </Tooltip>
            <div class="order-first flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:order-none sm:ml-auto sm:w-auto sm:justify-end">
              <For each={networks()}>
                {(network) => (
                  <span class="inline-flex items-center gap-1" title={NETWORK_LABELS[network]}>
                    <AccountMark network={network} size={14} />
                    <span class={room(network) < 0 ? "font-semibold text-destructive" : "text-muted-foreground"} data-testid="counter" data-network={network}>
                      {room(network) < 0 ? `${-room(network)} over` : `${room(network)} left`}
                    </span>
                  </span>
                )}
              </For>
              <For each={selectedChannels().filter((c) => c.network === "x")}>
                {(c) => (
                  <span class="tabular-nums text-muted-foreground" data-testid="x-cost" title="X API credits this post spends">
                    about {xCostCents(draft.overrides[c.id] ?? draft.body, draft.media.filter((m) => m.alt.trim()).length)}¢
                  </span>
                )}
              </For>
            </div>
            <div class="ml-auto flex items-center gap-2 sm:ml-0">
              <Button variant="ghost" type="button" disabled={busy()} onClick={() => void save(false)}>
                Save draft
              </Button>
              <PublishButton
                when={draft.when}
                at={draft.at}
                disabled={busy() || blocked() || draft.selected.length === 0}
                onWhen={(when) => setDraft((d) => void (d.when = when))}
                onAt={(at) => setDraft((d) => void (d.at = at))}
                onPublish={() => void save(true)}
              />
            </div>
          </div>
        </div>

        <Show when={error()}>{(message) => <p class="text-sm text-destructive" role="alert">{message()}</p>}</Show>
        <Show when={busy()}><p class="text-sm text-muted-foreground" role="status">{publishing() ? "Publishing…" : "Saving…"}</p></Show>
        <p class="px-1 text-xs text-muted-foreground">Ctrl or Cmd + Enter {draft.when === "now" ? "publishes" : "schedules"} · Save draft keeps it unpublished</p>

        <Show when={props.post}>
          {(post) => (
            <div class="space-y-3 border-t border-rule pt-4">
              {/* Copies J-Post cannot delete itself; "Delete everywhere" is refused until they are marked deleted. */}
              <For each={post().publications.filter(isMarkable)} keyed={byId}>{(p) => <MarkDeleted publication={p()} />}</For>
              <Show when={isDraft(post())} fallback={<DeleteEverywhere postId={id} onDeleted={() => navigate("/agenda")} />}>
                <DeletePost postId={id} onDeleted={() => navigate("/agenda")} />
              </Show>
            </div>
          )}
        </Show>
      </div>
    </PageBody>
  )
}

export const ComposeNew = () => <Composer />

/**
 * Keyed on the post id, not the fetched object: live updates refetch the post,
 * and remounting the composer on each refetch would throw away unsaved edits.
 * Each attachment's facts load once, for the network rules.
 */
export const EditPost = () => {
  const params = useParams<{ id: string }>()
  /** Null once the post is gone: deleted here, in another tab, or by an agent. A live refetch then 404s. */
  const post = createMemo(async () => {
    try {
      return await getPost(params.id)
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null
      throw e
    }
  })
  const id = createMemo(() => post()?.id)
  return (
    <Show
      when={id()}
      keyed
      fallback={<p class="p-7 text-sm text-muted-foreground">This post was deleted. <a class="link" href="/agenda">Back to the agenda</a></p>}
    >
      {(_id) => {
        const initial = untrack(post)!
        const media = createMemo(() => Promise.all(initial.media.map(async (ref) => toDraft(await getMedia(ref.assetId), ref.alt ?? ""))))
        return <Show when={media()}>{(list) => <Composer post={initial} media={untrack(list)} />}</Show>
      }}
    </Show>
  )
}
