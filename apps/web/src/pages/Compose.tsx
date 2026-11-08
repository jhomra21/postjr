import type { Channel, Media, Post } from "@j-post/domain/api"
import { rulesFor, validateVariant, type MediaFacts } from "@j-post/domain/networks"
import { xCostCents } from "@j-post/domain/text"
import { useNavigate, useParams } from "@solidjs/router"
import { createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { createStore } from "solid-js"
import { ulid } from "ulid"
import { api, ApiError, getChannels, getGroups, getMedia, getPost, NetworkError } from "../api.ts"
import { DeleteEverywhere, DeletePost, isDraft } from "../components/DeletePost.tsx"
import { AccountMark } from "../components/Marks.tsx"
import { MediaEditor, pickMedia, type Picked, type Prepared } from "../components/MediaEditor.tsx"
import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { byId, isMarkable, MarkDeleted } from "../components/PublicationItem.tsx"
import { tiktokDraft, type TikTokDraft, tiktokIssues, TikTokPanel, tiktokSettings } from "../components/TikTokSettings.tsx"
import { channelName, excerpt, formatDeparture, NETWORK_LABELS, toLocalInput } from "../format.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Card, cardClass } from "../ui/card.tsx"
import { Input } from "../ui/input.tsx"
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

const ChannelCard = (props: {
  channel: Channel
  draft: Draft
  problems: ReadonlyArray<string>
  onOverride: (text: string | null) => void
  onTikTok: (patch: Partial<TikTokDraft>) => void
}) => {
  const override = () => props.draft.overrides[props.channel.id]
  const text = () => override() ?? props.draft.body
  const rules = () => rulesOf(props.channel)
  const length = () => rules().length(text())
  const issues = () => [...issuesOf(props.channel, props.draft), ...props.problems]
  return (
    <Card class="p-4" data-testid={`variant-${props.channel.id}`}>
      <div class="mb-2 flex items-center gap-2 text-sm">
        <AccountMark network={props.channel.network} size={18} />
        <span class="font-medium">{props.channel.handle}</span>
        <span class="text-muted-foreground">{NETWORK_LABELS[props.channel.network]}</span>
        <span class={`ml-auto tabular-nums ${length() > rules().maxChars ? "font-semibold text-destructive" : "text-muted-foreground"}`} data-testid="counter">
          {length()}/{rules().maxChars}
        </span>
        <Show when={props.channel.network === "x"}>
          <span class="tabular-nums text-muted-foreground" data-testid="x-cost" title="X API credits this post spends">
            about {xCostCents(text(), props.draft.media.filter((m) => m.alt.trim()).length)}¢
          </span>
        </Show>
      </div>
      <Show
        when={override() !== undefined}
        fallback={
          <div class="flex items-start justify-between gap-3">
            <p class="whitespace-pre-wrap text-sm text-foreground">{text() || <span class="text-faint">Nothing yet</span>}</p>
            <Button variant="secondary" class="shrink-0" type="button" onClick={() => props.onOverride(props.draft.body)}>
              Customize
            </Button>
          </div>
        }
      >
        <Textarea
          class="min-h-24"
          aria-label={`Text for ${channelName(props.channel)}`}
          value={override()}
          onInput={(e) => props.onOverride(e.currentTarget.value)}
        />
        <button class="mt-2 text-sm text-muted-foreground underline" type="button" onClick={() => props.onOverride(null)}>
          Use shared text
        </button>
      </Show>
      <Show when={props.channel.network === "tiktok"}>
        <TikTokPanel
          channel={props.channel}
          draft={props.draft.tiktok[props.channel.id] ?? tiktokDraft()}
          videoMs={props.draft.media.find((m) => m.kind === "video")?.durationMs ?? null}
          onChange={props.onTikTok}
        />
      </Show>
      <Show when={issues().length > 0}>
        <ul class="mt-2 space-y-1 text-sm text-destructive">
          <For each={issues()}>{(issue) => <li>{issue}</li>}</For>
        </ul>
      </Show>
    </Card>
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

  const selectedChannels = () => active().filter((c) => draft.selected.includes(c.id))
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

  const pick = async (input: HTMLInputElement) => {
    const file = input.files?.[0]
    // Cleared so picking the same file again still fires change.
    input.value = ""
    if (!file) return
    setError(null)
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

  const attach = async (prepared: Prepared) => {
    const media = await api.upload(prepared.blob, prepared.video ?? undefined)
    const initialAlt = prepared.caption ?? ""
    const canDescribe = !prepared.video || prepared.frame !== null
    setDraft((d) => {
      if (!d.media.some((m) => m.assetId === media.id)) d.media.push({ ...toDraft(media, initialAlt), describing: !initialAlt && canDescribe })
    })
    setPicked(null)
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

  return (
    <>
      <PageHeader title={props.post ? "Edit post" : "New post"} finding={props.post ? `Revision ${props.post.revision}` : "One text, every account; customize a copy where it needs it."} />
      <PageBody class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section class="space-y-4">
        <div>
          <label class="label" for="body">Text</label>
          <Textarea
            id="body"
            class="min-h-40 text-base"
            placeholder="What do you want to share?"
            value={draft.body}
            onInput={(e) => setDraft((d) => void (d.body = e.currentTarget.value))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !blocked() && draft.selected.length > 0) void save(true)
            }}
          />
        </div>

        <div>
          <div class="mb-2 flex items-center justify-between">
            <span class="label mb-0">Media</span>
            <label class={buttonVariants({ variant: "secondary", class: ["cursor-pointer", { "pointer-events-none opacity-50": picked() !== null || draft.media.length >= maxMedia() }] })}>
              Add media
              <input
                class="sr-only"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
                disabled={picked() !== null || draft.media.length >= maxMedia()}
                onChange={(e) => void pick(e.currentTarget)}
              />
            </label>
          </div>
          <Show when={picked()} keyed>
            {(p) => <MediaEditor picked={p} onUse={attach} onDiscard={() => setPicked(null)} />}
          </Show>
          <ul class="space-y-2">
            <For each={draft.media}>
              {(item, index) => (
                <li class={[cardClass, "flex gap-3 p-2"]}>
                  <Show when={item.kind === "video"} fallback={<img src={item.url} alt="" class="h-20 w-20 rounded object-cover" />}>
                    <video src={item.url} controls preload="metadata" class="h-20 w-32 rounded-lg bg-foreground" />
                  </Show>
                  <div class="flex-1">
                    <label class="sr-only" for={`alt-${item.assetId}`}>Alt text</label>
                    <Textarea
                      id={`alt-${item.assetId}`}
                      class="min-h-16"
                      placeholder={item.describing ? "Writing a description…" : `Describe the ${item.kind} for people who cannot see it`}
                      value={item.alt}
                      onInput={(e) => setDraft((d) => void (d.media[index()]!.alt = e.currentTarget.value))}
                    />
                  </div>
                  <div class="flex flex-col gap-1">
                    <Tooltip>
                      <TooltipTrigger class={buttonVariants({ variant: "secondary", size: "icon" })} type="button" aria-label="Move earlier" disabled={index() === 0} onClick={() => move(index(), -1)}>↑</TooltipTrigger>
                      <TooltipContent>Move earlier</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger class={buttonVariants({ variant: "secondary", size: "icon" })} type="button" aria-label="Move later" disabled={index() === draft.media.length - 1} onClick={() => move(index(), 1)}>↓</TooltipTrigger>
                      <TooltipContent>Move later</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger class={buttonVariants({ variant: "destructive", size: "icon" })} type="button" aria-label={`Remove ${item.kind}`} onClick={() => setDraft((d) => void d.media.splice(index(), 1))}>✕</TooltipTrigger>
                      <TooltipContent>Remove {item.kind}</TooltipContent>
                    </Tooltip>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </div>

        <Show when={selectedChannels().length > 0}>
          <div class="space-y-3">
            <For each={selectedChannels()}>
              {(channel) => (
                <ChannelCard
                  channel={channel}
                  draft={draft}
                  problems={problems()[channel.id] ?? []}
                  onOverride={(text) =>
                    setDraft((d) => {
                      if (text === null) delete d.overrides[channel.id]
                      else d.overrides[channel.id] = text
                    })
                  }
                  onTikTok={(patch) => setDraft((d) => void (d.tiktok[channel.id] = { ...(d.tiktok[channel.id] ?? tiktokDraft()), ...patch }))}
                />
              )}
            </For>
          </div>
        </Show>
      </section>

      <aside class="space-y-4">
        <Card class="p-4">
          <h2 class="mb-3 text-sm font-semibold">Publish to</h2>
          <Show when={active().length > 0} fallback={<p class="text-sm text-muted-foreground">No connected accounts. <a class="link" href="/accounts">Connect one</a>.</p>}>
            <Show when={targets().length > 0}>
              <ul class="mb-3 space-y-2 border-b border-rule pb-3">
                <For each={targets()}>
                  {({ group, members }) => (
                    <li>
                      <label class="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={members.every((id) => draft.selected.includes(id))} aria-label={`Group: ${group.name}`} onChange={() => toggleGroup(members)} />
                        <span class="font-medium">{group.name}</span>
                        <span class="text-muted-foreground">{members.length} {members.length === 1 ? "account" : "accounts"}</span>
                      </label>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <ul class="space-y-2">
              <For each={active()}>
                {(channel) => (
                  <li>
                    <label class="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={draft.selected.includes(channel.id)} onChange={() => toggle(channel.id)} />
                      <AccountMark network={channel.network} size={18} />
                      <span class="font-medium">{channel.handle}</span>
                      <span class="text-muted-foreground">{NETWORK_LABELS[channel.network]}</span>
                    </label>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Card>

        <Card class="space-y-3 p-4">
          <h2 class="text-sm font-semibold">When</h2>
          <label class="flex items-center gap-2 text-sm">
            <input type="radio" name="when" checked={draft.when === "now"} onChange={() => setDraft((d) => void (d.when = "now"))} />
            Post now
          </label>
          <label class="flex items-center gap-2 text-sm">
            <input type="radio" name="when" checked={draft.when === "later"} onChange={() => setDraft((d) => void (d.when = "later"))} />
            Schedule
          </label>
          <Show when={draft.when === "later"}>
            <Input
              type="datetime-local"
              aria-label="Publish at"
              value={draft.at}
              onInput={(e) => setDraft((d) => void (d.at = e.currentTarget.value))}
            />
          </Show>
        </Card>

        <Show when={error()}>{(message) => <p class="text-sm text-destructive" role="alert">{message()}</p>}</Show>
        <Show when={busy()}><p class="text-sm text-muted-foreground" role="status">{publishing() ? "Publishing…" : "Saving…"}</p></Show>
        <Show when={props.post}>
          {(post) => (
            <>
              {/* Copies J-Post cannot delete itself; "Delete everywhere" is refused until they are marked deleted. */}
              <For each={post().publications.filter(isMarkable)} keyed={byId}>{(p) => <MarkDeleted publication={p()} />}</For>
              <Show when={isDraft(post())} fallback={<DeleteEverywhere postId={id} onDeleted={() => navigate("/agenda")} />}>
                <DeletePost postId={id} onDeleted={() => navigate("/agenda")} />
              </Show>
            </>
          )}
        </Show>

        <div class="flex gap-2">
          <Button variant="secondary" class="flex-1" type="button" disabled={busy()} onClick={() => void save(false)}>
            Save draft
          </Button>
          <Button class="flex-1" type="button" disabled={busy() || blocked() || draft.selected.length === 0} onClick={() => void save(true)}>
            {draft.when === "now" ? "Publish" : "Schedule"}
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">Cmd or Ctrl + Enter publishes from the text box.</p>
      </aside>
      </PageBody>
    </>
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
