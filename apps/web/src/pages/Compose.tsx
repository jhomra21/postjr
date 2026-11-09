import { type Channel, MAX_CANVAS_ITEMS, type Media, type Post } from "@j-post/domain/api"
import type { Network } from "@j-post/domain/networks"
import { xCostCents } from "@j-post/domain/text"
import { useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { Array as Arr } from "effect"
import { createEffect, createMemo, createSignal, flush, For, onCleanup, Show, untrack } from "solid-js"
import { createStore } from "solid-js"
import { ulid } from "ulid"
import { api, ApiError, getChannels, getGroups, getMedia, getPost, NetworkError } from "../api.ts"
import { attachItemDrag, dropTargetAt } from "../canvas/gestures.ts"
import { AccountPicker } from "../components/AccountPicker.tsx"
import { boundsOf } from "../canvas/camera.ts"
import { CanvasMedia } from "../components/canvas/CanvasMedia.tsx"
import { MediaStrip } from "../components/canvas/MediaStrip.tsx"
import { Stage, type StageHandle } from "../components/canvas/Stage.tsx"
import { DeleteEverywhere, DeletePost, isDraft } from "../components/DeletePost.tsx"
import { DraftsRail, rememberDraft, useRailOpen } from "../components/DraftsRail.tsx"
import { Icon } from "../components/Icons.tsx"
import { AccountMark } from "../components/Marks.tsx"
import { MediaEditor, pickMedia, type Picked, type Prepared } from "../components/MediaEditor.tsx"
import { Preview } from "../components/previews/Preview.tsx"
import { PublishButton } from "../components/PublishButton.tsx"
import { byId, isMarkable, MarkDeleted } from "../components/PublicationItem.tsx"
import { tiktokDraft, type TikTokDraft, tiktokIssues, TikTokPanel, tiktokSettings } from "../components/TikTokSettings.tsx"
import { copyOf, type Draft, type DraftMedia, issuesOf, rulesOf, toDraft, toMedia } from "../compose/draft.ts"
import { channelName, excerpt, formatDeparture, NETWORK_LABELS, toLocalInput } from "../format.ts"
import { prepareImage } from "../media/image.ts"
import { prepareVideo } from "../media/video.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Textarea } from "../ui/textarea.tsx"
import { toast } from "../ui/toast.tsx"
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip.tsx"
import { revealFocusedField, useKeyboardInset, useNarrow } from "../viewport.ts"

/** The long side of a freshly dropped canvas item, in world pixels. */
const DROP_SIDE = 320

/** Typing, or a key-driven canvas move, pauses this long before the draft autosaves. */
const AUTOSAVE_IDLE_MS = 800

type Autosave = "idle" | "saving" | "saved" | "failed" | "conflict"

const AUTOSAVE_LABELS: Record<Autosave, string> = { idle: "", saving: "Saving…", saved: "Saved", failed: "Not saved", conflict: "Not saved" }

/**
 * Autosaves still on their way, by post id, kept past the composer that sent
 * them (shared by every composer on purpose). A composer closed with an edit
 * pending sends it as it goes; reopening that post waits here so it reads the
 * revision that save writes, or its next save is refused as edited elsewhere.
 */
const pendingSaves = new Map<string, Promise<void>>()

/** What the page holds of a mounted composer. */
export interface ComposerHandle {
  /** Finishes a pending autosave before the page moves on; false when it failed, so the move waits. */
  readonly settle: () => Promise<boolean>
}

const bodyClass = "block w-full min-h-[150px] resize-none bg-transparent px-4 pt-4 pb-3 text-base outline-none [field-sizing:content] placeholder:text-faint"

const tabClass = (on: boolean) =>
  `inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium ${on ? "bg-sea-soft text-primary" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`

/** An attachment in the media row: a click opens its alt text, a drag carries it to the canvas. */
const Thumbnail = (props: {
  item: DraftMedia
  index: number
  open: boolean
  onToggle: () => void
  /** Where the pointer is while the thumbnail is dragged; null once it lifts. */
  onDragAt: (e: PointerEvent | null) => void
  onDrop: (e: PointerEvent) => void
}) => {
  let el!: HTMLButtonElement
  createEffect(() => undefined, () => {
    onCleanup(attachItemDrag(el, {
      onStart: () => {},
      onMove: (_dx, _dy, e) => props.onDragAt(e),
      onEnd: (dragged, e) => {
        props.onDragAt(null)

        if (dragged) props.onDrop(e)
      },
    }))
  })

  return (
    <li>
      <button
        ref={(node) => (el = node)}
        class="relative block size-16 touch-none overflow-hidden rounded-field border border-border bg-background"
        type="button"
        aria-pressed={props.open ? "true" : "false"}
        aria-label={`Describe ${props.item.kind} ${props.index + 1}`}
        onClick={() => props.onToggle()}
      >
        <Show when={props.item.kind === "video"} fallback={<img src={props.item.url} alt="" draggable="false" class="size-full object-cover" />}>
          <video src={props.item.url} preload="metadata" muted class="size-full object-cover" />
        </Show>
        <span class={`absolute bottom-1 left-1 rounded px-1 text-[10px] leading-4 font-semibold ${props.item.alt.trim() ? "bg-sea-soft text-primary" : "bg-ochre-soft text-ochre-ink"}`}>ALT</span>
      </button>
    </li>
  )
}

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

const Composer = (props: {
  post?: Post
  media?: ReadonlyArray<DraftMedia>
  /** The canvas items' assets, loaded with the post. */
  assets?: ReadonlyArray<Media>
  /** A new draft was saved for the first time (Save draft or an autosave), so the page now has an id. */
  onCreated?: (id: string) => void
  ref?: (handle: ComposerHandle) => void
}) => {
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
  // A "+" on a calendar day opens /compose?at=<ISO time>; a time that has passed would publish at once, so it is ignored.
  const [search] = useSearchParams<{ at?: string }>()
  const requested = props.post ? NaN : Date.parse(untrack(() => search.at) ?? "")
  const planned = requested > Date.now()

  const [draft, setDraft] = createStore<Draft>({
    body: props.post?.body ?? "",
    media: [...(props.media ?? [])],
    canvas: [...(props.post?.canvas ?? [])],
    overrides: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.body === null ? [] : [[v.channelId, v.body]]))),
    tiktok: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.tiktok ? [[v.channelId, tiktokDraft(v.tiktok)]] : []))),
    // A scheduled copy's account is chosen whatever the saved selection says; a draft's accounts are the saved selection.
    selected: [...new Set([...scheduled.map((p) => p.channelId), ...(props.post?.channelIds ?? [])])],
    when: scheduled[0] || planned ? "later" : "now",
    at: toLocalInput(scheduled[0]?.dueAt ?? (planned ? requested : Date.now() + 60 * 60_000)),
  })

  /** Every asset the draft can draw or attach, by id: the post's media, the canvas assets, and whatever is attached or dropped later. */
  const [files, setFiles] = createStore<Record<string, Media>>(Object.fromEntries([...(props.media ?? []).map(toMedia), ...(props.assets ?? [])].map((m) => [m.id, m])))
  const [error, setError] = createSignal<string | null>(null)
  const [problems, setProblems] = createSignal<Record<string, ReadonlyArray<string>>>({})
  const [busy, setBusy] = createSignal(false)
  /** The post row as last saved from here; null until a new draft's first save. The next save edits this revision. */
  const [saved, setSaved] = createSignal(props.post ? { revision: props.post.revision } : null)
  const [autosave, setAutosave] = createSignal<Autosave>("idle")
  const [publishing, setPublishing] = createSignal(false)
  const [picked, setPicked] = createSignal<Picked | null>(null)
  /** The copy tab showing: a channel id, or "all" for the shared text. */
  const [tab, setTab] = createSignal("all")
  /** The attachment whose alt text is open for editing. */
  const [altOpen, setAltOpen] = createSignal<string | null>(null)
  const [dragging, setDragging] = createSignal(false)
  /** The surface a drag from the other one is over: the media row for a canvas item, the stage for a thumbnail. */
  const [dropping, setDropping] = createSignal<"post" | "canvas" | null>(null)
  /** The thumbnail being dragged towards the stage, drawn under the pointer. */
  const [ghost, setGhost] = createSignal<{ media: Media; x: number; y: number } | null>(null)
  /** The docked composer's height, so the previews sit right above it. */
  const [dockHeight, setDockHeight] = createSignal(0)
  let fileInput!: HTMLInputElement
  let stage: StageHandle | undefined
  let previewsRow: HTMLDivElement | undefined
  /** Below md the stage and its previews give way to the strip and the folded previews; the composer is the page. */
  const narrow = useNarrow()
  const keyboard = useKeyboardInset()
  createEffect(keyboard, (covered) => {
    if (covered > 0) revealFocusedField()
  })

  const selectedChannels = () => active().filter((c) => draft.selected.includes(c.id))
  const byChannel = (c: Channel) => c.id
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

        return rules.maxChars - rules.length(copyOf(draft, c.id))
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

  /** Why one more attachment cannot join the post now, or null. */
  const refusal = (video: boolean) => {
    if (full()) return picked() ? "Finish the attachment you are editing first." : `This post takes at most ${maxMedia()} attachments.`

    if (video ? draft.media.length > 0 : draft.media.some((m) => m.kind === "video")) return "Every supported network takes one video on its own. Remove the attached media to add this file."

    return null
  }

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    const refused = refusal(file.type.startsWith("video/"))

    if (refused) {
      setError(refused)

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

  /** Asks for alt text and fills it in unless the owner wrote some first. */
  const describe = async (assetId: string, frame: Blob | undefined) => {
    let alt: string | null = null

    try {
      alt = (await api.describe(assetId, frame, navigator.language)).alt
    } catch {
      alt = null
    }

    setDraft((d) => {
      const item = d.media.find((m) => m.assetId === assetId)

      if (!item) return

      if (alt !== null && !item.alt.trim()) item.alt = alt
      item.describing = false
    })
  }

  const attach = async (prepared: Prepared) => {
    const media = await api.upload(prepared.blob, prepared.video ?? undefined)
    const initialAlt = prepared.caption ?? ""
    const canDescribe = !prepared.video || prepared.frame !== null
    setDraft((d) => {
      if (!d.media.some((m) => m.assetId === media.id)) d.media.push({ ...toDraft(media, initialAlt), describing: !initialAlt && canDescribe })
    })
    setFiles((f) => void (f[media.id] = media))
    setPicked(null)
    setAltOpen(media.id)

    if (!initialAlt && canDescribe) await describe(media.id, prepared.frame ?? undefined)
  }

  /**
   * Puts a canvas item's asset in the post under the same limits as attaching
   * a file. The item stays on the canvas with a tick; the alt text is asked
   * for as an attachment's is, and the draft autosaves once it arrives.
   */
  const addToPost = async (assetId: string) => {
    const media = files[assetId]

    if (!media || inPost(assetId)) return
    setError(null)
    const refused = refusal(media.kind === "video")

    if (refused) {
      setError(refused)

      return
    }

    const canDescribe = media.kind === "image"
    setDraft((d) => void d.media.push({ ...toDraft(media, ""), describing: canDescribe }))
    setAltOpen(assetId)

    if (canDescribe) await describe(assetId, undefined)
  }

  const move = (index: number, by: number) =>
    setDraft((d) => {
      const [item] = d.media.splice(index, 1)

      if (item) d.media.splice(Math.max(0, Math.min(d.media.length, index + by)), 0, item)
    })

  const input = () => ({
    body: draft.body,
    media: draft.media.map(({ assetId, alt }) => ({ assetId, alt })),
    canvas: draft.canvas.map(({ assetId, x, y, w, h, z }) => ({ assetId, x, y, w, h, z })),
    channelIds: [...draft.selected],
    variants: [...new Set([...Object.keys(draft.overrides), ...Object.keys(draft.tiktok)])].map((channelId) => {
      const tiktok = tiktokSettings(draft.tiktok[channelId])

      // The client's JSON codec would send an explicit undefined as null, so a variant without settings has no tiktok key.
      return { channelId, body: draft.overrides[channelId] ?? null, ...(tiktok && { tiktok }) }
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

    // Only accounts that can publish now are scheduled; one that needs reconnecting stays chosen on the draft.
    const channelIds = selectedChannels().map((c) => c.id)

    if (schedule && !Arr.isReadonlyArrayNonEmpty(channelIds)) {
      setError("Choose an account to publish to.")
      setBusy(false)
      setPublishing(false)

      return
    }

    const payload = { ...input(), ...(schedule && Arr.isReadonlyArrayNonEmpty(channelIds) && { schedule: { channelIds, dueAt } }) }

    // This save carries the newest draft, so nothing waiting to autosave is owed.
    clearTimeout(idle)
    idle = undefined

    try {
      // An autosave still in flight carries the revision this save edits.
      await inFlight
      again = false

      for (let attempt = 0; ; attempt += 1) {
        try {
          const revision = saved()

          const post = revision
            ? await api.updatePost(id, { ...payload, expectedRevision: revision.revision })
            : await api.createPost({ ...payload, id })

          if (controller.signal.aborted) break
          setSaved({ revision: post.revision })
          setAutosave("saved")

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

          if (schedule) navigate("/agenda")
          // A first save takes its id in the URL without remounting, as an autosave does, so the chosen accounts stay.
          else if (!revision && props.onCreated) props.onCreated(post.id)
          else if (!revision) navigate(`/posts/${post.id}`)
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

      // An edit made while this save ran still needs saving.
      if (again) {
        again = false

        if (controller.signal.aborted) send()
        else saveNow()
      }
    }
  }

  /**
   * The draft saves on its own: text, copies, media and accounts once typing
   * pauses, canvas edits as they happen (a dropped file needs a post row to
   * belong to). One save at a time; the next carries the newest draft. A new
   * composer creates its post on the first save, and nothing is created while
   * the draft is empty. A 409 means the post changed elsewhere: say so and stop.
   */
  let idle: ReturnType<typeof setTimeout> | undefined
  let inFlight: Promise<void> | null = null
  let again = false

  /** Sends the draft as it stands. The composer may already be gone: then the answer only settles the request. */
  const send = () => {
    const payload = input()
    const revision = saved()

    const request: Promise<void> = (revision ? api.updatePost(id, { ...payload, expectedRevision: revision.revision }) : api.createPost({ ...payload, id }))
      .then((post) => {
        if (controller.signal.aborted) return
        setSaved({ revision: post.revision })
        setAutosave("saved")

        if (!revision) props.onCreated?.(post.id)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setAutosave(cause instanceof ApiError && cause.status === 409 ? "conflict" : "failed")
        setError(cause instanceof ApiError && cause.status === 409 ? "This post was edited elsewhere. Reload it to keep editing." : cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        inFlight = null

        if (pendingSaves.get(id) === request) pendingSaves.delete(id)

        if (again) {
          again = false

          if (controller.signal.aborted) send()
          else saveNow()
        }
      })

    inFlight = request
    pendingSaves.set(id, request)
  }

  const saveNow = () => {
    clearTimeout(idle)
    idle = undefined

    if (controller.signal.aborted || autosave() === "conflict") return

    if (inFlight || busy()) {
      again = true

      return
    }

    setAutosave("saving")
    // A store write made just before this call is still queued; apply it so the payload carries it.
    flush()
    send()
  }

  /** Saves once the user pauses: a held key is one save, not sixty. The indicator says Saving… from the first keystroke. */
  const saveSoon = () => {
    if (autosave() === "conflict") return
    clearTimeout(idle)
    setAutosave("saving")
    idle = setTimeout(saveNow, AUTOSAVE_IDLE_MS)
  }

  // An edit still waiting goes out as the composer leaves; a save in flight carries it through `again`.
  onCleanup(() => {
    if (idle === undefined) return
    clearTimeout(idle)

    if (inFlight || busy()) again = true
    else send()
  })
  /** Whether the draft has anything worth a post row: an empty composer never creates one. */
  const hasContent = () => draft.body.trim() !== "" || draft.media.length > 0 || draft.canvas.length > 0
  // The canvas saves through its own handlers, as each edit lands; everything else in the payload autosaves after a pause.
  createEffect(
    () => JSON.stringify(input(), (key, value) => (key === "canvas" ? undefined : value)),
    () => {
      if (saved() || hasContent()) saveSoon()
    },
    { defer: true },
  )
  props.ref?.({
    settle: async () => {
      if (idle !== undefined) saveNow()
      await inFlight

      return autosave() === "saved" || autosave() === "idle"
    },
  })

  /** A new canvas item for `media`, centred on `at` and stepped down by `i` places when several land together. */
  const placeItem = (media: Media, at: { x: number; y: number }, i = 0) => {
    const scale = Math.min(1, DROP_SIDE / Math.max(media.width, media.height))
    const w = Math.round(media.width * scale)
    const h = Math.round(media.height * scale)
    setFiles((f) => void (f[media.id] = media))
    setDraft((d) => {
      d.canvas.push({ assetId: media.id, x: Math.round(at.x - w / 2 + i * 24), y: Math.round(at.y - h / 2 + i * 24), w, h, z: d.canvas.length })
    })
    saveNow()
  }

  /** A thumbnail dropped on the stage: the asset becomes a canvas item, unless it is one already. */
  const placeOnCanvas = (media: Media, at: { x: number; y: number }) => {
    if (draft.canvas.some((c) => c.assetId === media.id)) return

    if (draft.canvas.length >= MAX_CANVAS_ITEMS) {
      setError(`The canvas holds ${MAX_CANVAS_ITEMS} items.`)

      return
    }

    placeItem(media, at)
  }

  /** Puts dropped or pasted files on the canvas around `at`, each uploaded as the composer's attach does, without the editor. */
  const addToCanvas = async (dropped: ReadonlyArray<File>, at: { x: number; y: number }) => {
    setError(null)
    const room = MAX_CANVAS_ITEMS - draft.canvas.length

    if (dropped.length > room) setError(`The canvas holds ${MAX_CANVAS_ITEMS} items.`)
    await Promise.all(dropped.slice(0, Math.max(0, room)).map(async (file, i) => {
      try {
        const media = await (file.type.startsWith("video/")
          ? prepareVideo(file, {}, () => {}, controller.signal).then((v) => api.upload(v.blob, v))
          : prepareImage(file, null).then((image) => api.upload(image.blob)))

        if (!controller.signal.aborted) placeItem(media, at, i)
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e))
      }
    }))
  }

  const moveItem = (index: number, x: number, y: number) =>
    setDraft((d) => {
      const item = d.canvas[index]

      if (item) {
        item.x = Math.round(x)
        item.y = Math.round(y)
      }
    })

  const removeItem = (index: number) => {
    setDraft((d) => void d.canvas.splice(index, 1))
    saveNow()
  }

  /** The strip's new files land to the right of everything already on the canvas. */
  const addToStrip = (dropped: ReadonlyArray<File>) => {
    const bounds = boundsOf(draft.canvas)
    void addToCanvas(dropped, { x: (bounds ? bounds.x + bounds.width + 24 : 0) + DROP_SIDE / 2, y: (bounds?.y ?? 0) + DROP_SIDE / 2 })
  }

  const inPost = (assetId: string) => draft.media.some((m) => m.assetId === assetId)

  const togglePost = (assetId: string) => {
    if (!inPost(assetId)) return void addToPost(assetId)
    setDraft((d) => void d.media.splice(d.media.findIndex((m) => m.assetId === assetId), 1))
  }

  const setOverride = (channelId: string, text: string | null) =>
    setDraft((d) => {
      if (text === null) delete d.overrides[channelId]
      else d.overrides[channelId] = text
    })

  const shortcut = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !blocked() && selectedChannels().length > 0) void save(true)
  }

  const issues = () =>
    selectedChannels().flatMap((c) => [...issuesOf(c, draft), ...(problems()[c.id] ?? [])].map((issue) => ({ handle: c.handle, issue })))

  /** Why Publish is off, in words, or undefined while it is on. */
  const holdup = () => {
    if (selectedChannels().length === 0) return "Choose an account to post to."
    const first = issues()[0]

    return first ? `${first.handle}: ${first.issue}` : undefined
  }

  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") === true

  let dock!: HTMLDivElement
  createEffect(() => undefined, () => {
    const observer = new ResizeObserver(() => setDockHeight(dock.offsetHeight))
    observer.observe(dock)
    onCleanup(() => observer.disconnect())
  })

  return (
    // From md up the page is the stage with the composer docked over its bottom edge and the previews above it; on a phone the composer alone, in flow.
    <div class="relative min-w-0 md:h-dvh md:flex-1 md:overflow-hidden">
      <Show when={!narrow()}>
        <Stage
          ref={(s) => (stage = s)}
          items={draft.canvas}
          over={dropping() === "canvas"}
          onFiles={(dropped, at) => void addToCanvas(dropped, at)}
          covered={() => dock.offsetHeight + (previewsRow?.offsetHeight ?? 0)}
        >
          {(camera) => (
            <For each={draft.canvas}>
              {(item, index) => (
                <CanvasMedia
                  item={item}
                  index={index()}
                  file={files[item.assetId]!}
                  inPost={inPost(item.assetId)}
                  zoom={() => camera().z}
                  onMove={(x, y) => moveItem(index(), x, y)}
                  onMoved={(now) => (now ? saveNow() : saveSoon())}
                  onDragAt={(e) => setDropping(e && dropTargetAt(e) === "post" ? "post" : null)}
                  onDrop={(e) => {
                    if (dropTargetAt(e) !== "post") return false
                    void addToPost(item.assetId)

                    return true
                  }}
                  onAdd={() => void addToPost(item.assetId)}
                  onRemove={() => removeItem(index())}
                />
              )}
            </For>
          )}
        </Stage>
      </Show>
      <Show when={selectedChannels().length > 0 && !narrow()}>
        <div class="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center justify-end overflow-hidden" style={{ bottom: `${dockHeight()}px` }}>
          <div ref={(el) => (previewsRow = el)} class="pointer-events-auto flex min-h-0 max-h-[40dvh] max-w-full items-end gap-3 overflow-x-auto px-7 pt-3 pb-2" data-testid="previews">
            {/* Keyed by id: a channels refetch returns new objects, and remounting a card would drop its focus and open state. */}
              <For each={selectedChannels()} keyed={byChannel}>{(c) => <Preview channel={c()} draft={draft} onText={(text) => setOverride(c().id, text)} onKeyDown={shortcut} />}</For>
          </div>
        </div>
      </Show>
      <Show when={ghost()}>
        {(g) => (
          <div class="pointer-events-none fixed z-50 size-16 -translate-1/2 overflow-hidden rounded-field border border-border bg-card opacity-90 shadow-lg" style={{ left: `${g().x}px`, top: `${g().y}px` }} data-testid="drag-ghost" aria-hidden="true">
            <Show when={g().media.kind === "video"} fallback={<img src={g().media.url} alt="" class="size-full object-cover" />}>
              <video src={g().media.url} preload="metadata" muted class="size-full object-cover" />
            </Show>
          </div>
        )}
      </Show>
      {/* The dock spans the width for its scroll; beside the column the stage still takes the pointer. */}
      <div
        ref={(el) => (dock = el)}
        class="px-5 pt-5 pb-7 md:pointer-events-none md:absolute md:inset-x-0 md:bottom-0 md:max-h-[78dvh] md:overflow-y-auto md:px-7 md:pb-5"
        style={{ "padding-bottom": narrow() && keyboard() > 0 ? `calc(1.75rem + ${keyboard()}px)` : undefined }}
        data-composer
      >
      <div class="mx-auto max-w-[760px] space-y-3 md:pointer-events-auto">
        <AccountPicker active={active()} selected={selectedChannels()} groups={targets()} onToggle={toggle} onToggleGroup={toggleGroup} />

        <Show when={narrow()}>
          <Show when={selectedChannels().length > 0}>
            <div class="space-y-2" data-testid="previews">
              <For each={selectedChannels()} keyed={byChannel}>{(c) => <Preview collapsible channel={c()} draft={draft} onText={(text) => setOverride(c().id, text)} onKeyDown={shortcut} />}</For>
            </div>
          </Show>
          <MediaStrip items={draft.canvas} files={files} inPost={inPost} onToggle={togglePost} onRemove={removeItem} onFiles={addToStrip} />
        </Show>

        <div
          class={[
            "rounded-2xl border bg-card shadow-[0_1px_2px_rgba(31,42,55,.05),0_8px_24px_rgba(31,42,55,.06)] has-[textarea:focus-visible]:border-ring",
            dragging() || dropping() === "post" ? "border-ring ring-2 ring-ring/20" : "border-border",
          ]}
          data-drop="post"
          data-over={dropping() === "post" ? "true" : "false"}
          onDragOver={(e) => hasFiles(e) && e.preventDefault()}
          onDragEnter={(e) => hasFiles(e) && setDragging(true)}
          onDragLeave={(e) => (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) || setDragging(false)}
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
            {/* Tabs pad 10px inside, so 6px here puts their labels on the text's 16px inset. */}
            <div role="tablist" aria-label="Copy" class="flex flex-wrap gap-1.5 px-1.5 pt-3">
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
                    <Show when={c.network === "tiktok" && tiktokIssues(draft.tiktok[c.id]).length > 0}>
                      <i class="size-1.5 rounded-full bg-destructive" aria-hidden="true" />
                      <span class="sr-only">needs choices</span>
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
            <ul class="space-y-1 px-4 pb-3 text-sm text-destructive" data-testid="issues">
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
          <Show when={draft.media.length > 0}>
          <ul class="mx-2 flex flex-wrap items-center gap-2 px-2 pb-3 pt-1" aria-label="Media in the post">
            <For each={draft.media}>
              {(item, index) => (
                <Thumbnail
                  item={item}
                  index={index()}
                  open={altOpen() === item.assetId}
                  onToggle={() => setAltOpen(altOpen() === item.assetId ? null : item.assetId)}
                  onDragAt={(e) => {
                    setGhost(e ? { media: files[item.assetId]!, x: e.clientX, y: e.clientY } : null)
                    setDropping(e && dropTargetAt(e) === "canvas" ? "canvas" : null)
                  }}
                  onDrop={(e) => {
                    if (stage && dropTargetAt(e) === "canvas") placeOnCanvas(files[item.assetId]!, stage.worldAt(e.clientX, e.clientY))
                  }}
                />
              )}
            </For>
          </ul>
          </Show>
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

          {/* 7px left puts the icon button's glyph (9px in) on the text's 16px inset. */}
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-rule py-2.5 pr-3 pl-[7px]">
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
                    about {xCostCents(copyOf(draft, c.id), draft.media.filter((m) => m.alt.trim()).length)}¢
                  </span>
                )}
              </For>
            </div>
            <div class="ml-auto flex items-center gap-2 sm:ml-0">
              <Show when={autosave() !== "idle"}>
                <span class="text-xs text-muted-foreground" data-testid="save-state" data-state={autosave()}>{AUTOSAVE_LABELS[autosave()]}</span>
              </Show>
              <Button variant="ghost" type="button" disabled={busy()} onClick={() => void save(false)}>
                Save draft
              </Button>
              <PublishButton
                when={draft.when}
                at={draft.at}
                disabled={busy() || blocked() || selectedChannels().length === 0}
                reason={holdup()}
                onWhen={(when) => setDraft((d) => void (d.when = when))}
                onAt={(at) => setDraft((d) => void (d.at = at))}
                onPublish={() => void save(true)}
              />
            </div>
          </div>
        </div>

        <Show when={error()}>{(message) => <p class="text-sm text-destructive" role="alert">{message()}</p>}</Show>
        <Show when={busy()}><p class="text-sm text-muted-foreground" role="status">{publishing() ? "Publishing…" : "Saving…"}</p></Show>
        <p class="px-1 text-xs text-muted-foreground">Ctrl or Cmd + Enter {draft.when === "now" ? "publishes" : "schedules"} · drafts save as you write</p>

        {/* A post row exists once saved, from here or before; a new draft gets one from its first autosave. */}
        <Show when={saved()}>
          <div class="space-y-3 border-t border-rule pt-4">
            {/* Copies J-Post cannot delete itself; "Delete everywhere" is refused until they are marked deleted. */}
            <For each={props.post?.publications.filter(isMarkable) ?? []} keyed={byId}>{(p) => <MarkDeleted publication={p()} />}</For>
            <Show when={!props.post || isDraft(props.post)} fallback={<DeleteEverywhere postId={id} onDeleted={() => navigate("/agenda")} />}>
              <DeletePost postId={id} onDeleted={() => navigate("/agenda")} />
            </Show>
          </div>
        </Show>
      </div>
      </div>
    </div>
  )
}

/**
 * Keyed on the post id, not the fetched object: live updates refetch the post,
 * and remounting the composer on each refetch would throw away unsaved edits.
 * Each attachment's facts load once, for the network rules; the canvas items'
 * assets load the same way.
 */
const EditPost = (props: { id: string; ref: (handle: ComposerHandle) => void }) => {
  /** Null once the post is gone: deleted here, in another tab, or by an agent. A live refetch then 404s. */
  const post = createMemo(async () => {
    try {
      return await getPost(props.id)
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
      {(postId) => {
        const loaded = createMemo(async () => {
          // A save its last composer sent as it closed may still be landing: open at the revision it writes.
          const pending = pendingSaves.get(postId)
          const initial = pending ? (await pending, await api.post(postId)) : untrack(post)!

          const [media, assets] = await Promise.all([
            Promise.all(initial.media.map(async (ref) => toDraft(await getMedia(ref.assetId), ref.alt ?? ""))),
            Promise.all([...new Set(initial.canvas.map((c) => c.assetId))].map((assetId) => getMedia(assetId))),
          ])

          return { initial, media, assets }
        })

        return <Show when={loaded()}>{(ready) => <Composer post={untrack(ready).initial} media={untrack(ready).media} assets={untrack(ready).assets} ref={props.ref} />}</Show>
      }}
    </Show>
  )
}

/**
 * One page for /compose and /posts/:id, so a new draft can take its id in the
 * URL after its first autosave without remounting: the route is the same, only
 * the param changes. Any other change of the param opens that post, or a
 * fresh composer when it is gone. The drafts rail sits beside the composer;
 * opening a draft from it waits for a pending save, so nothing typed is lost.
 */
export const ComposePage = () => {
  const params = useParams<{ id?: string }>()
  const navigate = useNavigate()
  const narrow = useNarrow()
  const [railOpen, toggleRail] = useRailOpen(narrow)
  /** The new draft this page created; its id arriving in the URL is not a new post to open. */
  const [created, setCreated] = createSignal<string>()
  let composer: ComposerHandle | undefined
  /** What the page shows: a post to edit, or a fresh composer. A new object on each change, so the keyed Show remounts. */
  const [view, setView] = createSignal<{ readonly id?: string }>({ id: params.id })
  createEffect(
    () => params.id,
    (id) => {
      if (created() !== undefined && id === created()) return

      if (created() === undefined && id === view().id) return
      setCreated(undefined)
      setView({ id })
    },
  )
  /** The draft on screen: the one opened, or the one this composer created. */
  const current = () => view().id ?? created()
  createEffect(current, (id) => {
    if (id) rememberDraft(id)
  })

  const open = async (id: string) => {
    if (id === current()) return

    if (composer && !(await composer.settle())) return
    navigate(`/posts/${id}`)
  }

  return (
    <div class={narrow() ? "" : "md:flex md:h-dvh"}>
      <DraftsRail current={current()} open={railOpen()} narrow={narrow()} onToggle={toggleRail} onOpen={(id) => void open(id)} />
      <Show when={view()} keyed>
        {(v) =>
          v.id ? (
            <EditPost id={v.id} ref={(h) => (composer = h)} />
          ) : (
            <Composer
              ref={(h) => (composer = h)}
              onCreated={(id) => {
                setCreated(id)
                navigate(`/posts/${id}`, { replace: true })
              }}
            />
          )}
      </Show>
    </div>
  )
}
