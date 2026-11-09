import { isCanvasMedia, type Channel, MAX_CANVAS_ITEMS, MAX_NOTE_CHARS, MAX_NOTE_NAME, MAX_NOTES, type Media, type Note, type Post } from "@j-post/domain/api"
import { IMAGE_MIME_TYPES, type Network } from "@j-post/domain/networks"
import { xCostCents } from "@j-post/domain/text"
import { useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { Array as Arr } from "effect"
import { createEffect, createMemo, createSignal, flush, For, onCleanup, Show, untrack } from "solid-js"
import { createStore } from "solid-js"
import { ulid } from "ulid"
import { api, ApiError, getChannels, getGroups, getMedia, getPost, messageOf } from "../api.ts"
import { dropTargetAt } from "../canvas/gestures.ts"
import { AccountPicker } from "../components/AccountPicker.tsx"
import { boundsOf } from "../canvas/camera.ts"
import { CanvasMedia } from "../components/canvas/CanvasMedia.tsx"
import { CanvasNote } from "../components/canvas/CanvasNote.tsx"
import { MediaStrip } from "../components/canvas/MediaStrip.tsx"
import { Stage, type StageHandle } from "../components/canvas/Stage.tsx"
import { ActionMenu } from "../components/ActionMenu.tsx"
import { DeletePostDialog, isDraft } from "../components/DeletePost.tsx"
import { DraftsRail, rememberDraft, useRailOpen } from "../components/DraftsRail.tsx"
import { bodyClass, ChannelCopy, CopyTabs } from "../components/compose/CopyTabs.tsx"
import { MediaRow } from "../components/compose/MediaRow.tsx"
import { SlashMenu, type SlashOption } from "../components/compose/SlashMenu.tsx"
import { Icon } from "../components/Icons.tsx"
import { AccountMark } from "../components/Marks.tsx"
import { MediaEditor, pickMedia, type Picked, type Prepared } from "../components/MediaEditor.tsx"
import { Preview } from "../components/previews/Preview.tsx"
import { PublishButton } from "../components/PublishButton.tsx"
import { byId, isMarkable, MarkDeleted } from "../components/PublicationItem.tsx"
import { tiktokDraft } from "../components/TikTokSettings.tsx"
import { AUTOSAVE_LABELS, openSession, pendingSave } from "../compose/autosave.ts"
import { copyOf, type Draft, type DraftMedia, issuesOf, rulesOf, toContent, toDraft, toMedia } from "../compose/draft.ts"
import { sendPost } from "../compose/publish.ts"
import { commands, isSlashCommand, matches, slashAt, type SlashCommand } from "../compose/slash.ts"
import { parseWhen } from "../compose/when.ts"
import { excerpt, formatDeparture, NETWORK_LABELS, toLocalInput } from "../format.ts"
import { prepareImage } from "../media/image.ts"
import { prepareVideo } from "../media/video.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { toast } from "../ui/toast.tsx"
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip.tsx"
import { revealFocusedField, useKeyboardInset, useNarrow } from "../viewport.ts"

/** The long side of a freshly dropped canvas item, in world pixels. */
const DROP_SIDE = 320

/** What the page holds of a mounted composer. */
export interface ComposerHandle {
  /** Finishes every save the draft owes before the page moves on; false when the last one failed, so the move waits. */
  readonly settle: () => Promise<boolean>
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
    notes: [...(props.post?.notes ?? [])],
    attachedNotes: [...(props.post?.attachedNotes ?? [])],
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
  const [publishing, setPublishing] = createSignal(false)
  const [picked, setPicked] = createSignal<Picked | null>(null)
  /** The copy tab showing: a channel id, or "all" for the shared text. */
  const [tab, setTab] = createSignal("all")
  /** The attachment whose alt text is open for editing. */
  const [altOpen, setAltOpen] = createSignal<string | null>(null)
  const [noteOpen, setNoteOpen] = createSignal<string | null>(null)
  const [slash, setSlash] = createSignal<{ start: number; end: number; command: string; query: string; token: string } | null>(null)
  const [slashActive, setSlashActive] = createSignal(0)
  const [slashTicks, setSlashTicks] = createSignal<string[]>([])
  const [slashRangeAnchor, setSlashRangeAnchor] = createSignal<number | null>(null)
  const [dragging, setDragging] = createSignal(false)
  /** The surface a drag from the other one is over: the media row for a canvas item, the stage for a thumbnail. */
  const [dropping, setDropping] = createSignal<"post" | "canvas" | null>(null)
  /** The thumbnail being dragged towards the stage, drawn under the pointer. */
  const [ghost, setGhost] = createSignal<{ media: Media; x: number; y: number } | null>(null)
  /** The docked composer's height, so the previews sit right above it. */
  const [dockHeight, setDockHeight] = createSignal(0)
  let fileInput!: HTMLInputElement
  let bodyInput!: HTMLTextAreaElement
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

    if (isTextFile(file)) return void attachNotes([file])
    setError(null)

    if (!isMediaFile(file)) {
      setError(`J-Post can attach images, GIFs, videos and text files. ${file.name} is none of these.`)

      return
    }

    const refused = refusal(file.type.startsWith("video/"))

    if (refused) {
      setError(refused)

      return
    }

    try {
      setPicked(await pickMedia(file))
    } catch (e) {
      setError(messageOf(e))
    }
  }

  const isTextFile = (file: File) => ["text/plain", "text/markdown"].includes(file.type) || /\.(txt|md)$/i.test(file.name)
  const isMediaFile = (file: File) => IMAGE_MIME_TYPES.has(file.type) || ["video/mp4", "video/quicktime", "video/webm"].includes(file.type)

  const attachNotes = async (files: ReadonlyArray<File>) => {
    const notes: Array<typeof Note.Type> = []

    for (const file of files) {
      if (!isTextFile(file)) {
        setError(`J-Post can attach images, GIFs, videos and text files. ${file.name} is none of these.`)
        continue
      }

      if (draft.notes.length + notes.length >= MAX_NOTES) {
        setError(`A post can keep up to ${MAX_NOTES} notes.`)
        break
      }

      const text = await file.text()

      if (text.length > MAX_NOTE_CHARS) {
        setError(`${file.name} is over ${MAX_NOTE_CHARS} characters.`)
        continue
      }

      notes.push({ id: ulid(), name: file.name.slice(0, MAX_NOTE_NAME), text })
    }

    if (!notes.length) return
    setDraft((d) => {
      d.notes.push(...notes)
      d.attachedNotes.push(...notes.map((note) => note.id))
    })
  }

  const pickInput = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])]
    // Cleared so picking the same file again still fires change.
    input.value = ""

    if (files.length > 1) return addFiles(files, "post")

    return pickFile(files[0])
  }

  const addFiles = async (files: ReadonlyArray<File>, target: "post" | "canvas", at?: { x: number; y: number }) => {
    if (target === "canvas") return addToCanvas(files, at ?? { x: 0, y: 0 })

    const notes = files.filter(isTextFile)

    if (notes.length) await attachNotes(notes)
    const media = files.filter((file) => !isTextFile(file))
    const invalid = media.filter((file) => !isMediaFile(file))

    if (invalid.length) setError(`J-Post can attach images, GIFs, videos and text files. ${invalid.map((file) => file.name).join(", ")} ${invalid.length === 1 ? "is" : "are"} none of these.`)
    const accepted = media.filter((file) => !invalid.includes(file))

    if (accepted.length === 1) return pickFile(accepted[0])

    for (const file of accepted) {
      const refused = refusal(file.type.startsWith("video/"))

      if (refused) { setError(`${file.name}: ${refused}`); continue }

      try {
        const prepared = file.type.startsWith("video/")
          ? await prepareVideo(file, {}, () => {}, controller.signal).then((video) => ({ blob: video.blob, video: { width: video.width, height: video.height, durationMs: video.durationMs }, caption: null, frame: null }))
          : { ...(await prepareImage(file, null)), video: null, caption: null, frame: null }

        await attach(prepared)
      } catch (e) { setError(messageOf(e)) }
    }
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

    if (canDescribe) await describe(assetId, undefined)
  }

  const move = (index: number, by: number) =>
    setDraft((d) => {
      const [item] = d.media.splice(index, 1)

      if (item) d.media.splice(Math.max(0, Math.min(d.media.length, index + by)), 0, item)
    })

  const input = () => toContent(draft)

  /**
   * The draft saves on its own: text, copies, media and accounts once typing
   * pauses, canvas edits as they happen (a dropped file needs a post row to
   * belong to). The session owns the saving and outlives this composer, so an
   * edit made just before leaving still lands.
   */
  const session = openSession(id, {
    revision: props.post?.revision ?? null,
    // A store write made just before a save starts is still queued; apply it so the payload carries it.
    read: () => (flush(), input()),
    onCreated: props.onCreated,
  })

  onCleanup(session.release)
  createEffect(session.problem, (message) => {
    if (message) setError(message)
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

    // An autosave in flight carries the revision this save edits; none starts until this save is done.
    const unlock = await session.lock()

    try {
      const sent = await sendPost({ id, payload, session, signal: controller.signal })

      if (!sent) return
      const { post, created } = sent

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
      else if (created && props.onCreated) props.onCreated(post.id)
      else if (created) navigate(`/posts/${post.id}`)
    } catch (e) {
      if (controller.signal.aborted) return
      session.fail(e)

      if (e instanceof ApiError) {
        setError(e.message)
        setProblems(e.problems)
      } else setError(String(e))
    } finally {
      unlock()
      setBusy(false)
    }
  }

  /** Whether the draft has anything worth a post row: an empty composer never creates one. */
  const hasContent = () => draft.body.trim() !== "" || draft.media.length > 0 || draft.canvas.length > 0 || draft.attachedNotes.length > 0
  // The canvas saves through its own handlers, as each edit lands; everything else in the payload autosaves after a pause.
  createEffect(
    () => JSON.stringify(input(), (key, value) => (key === "canvas" ? undefined : value)),
    () => {
      if (session.revision() !== null || hasContent()) session.soon()
    },
    { defer: true },
  )
  props.ref?.({ settle: session.settle })

  /** A new canvas item for `media`, centred on `at` and stepped down by `i` places when several land together. */
  const placeItem = (media: Media, at: { x: number; y: number }, i = 0) => {
    const scale = Math.min(1, DROP_SIDE / Math.max(media.width, media.height))
    const w = Math.round(media.width * scale)
    const h = Math.round(media.height * scale)
    setFiles((f) => void (f[media.id] = media))
    setDraft((d) => {
      d.canvas.push({ assetId: media.id, x: Math.round(at.x - w / 2 + i * 24), y: Math.round(at.y - h / 2 + i * 24), w, h, z: d.canvas.length })
    })
    session.now()
  }

  /** A thumbnail dropped on the stage: the asset becomes a canvas item, unless it is one already. */
  const placeOnCanvas = (media: Media, at: { x: number; y: number }) => {
    if (draft.canvas.some((c) => "assetId" in c && c.assetId === media.id)) return

    if (draft.canvas.length >= MAX_CANVAS_ITEMS) {
      setError(`The canvas holds ${MAX_CANVAS_ITEMS} items.`)

      return
    }

    placeItem(media, at)
  }

  const placeNoteOnCanvas = (note: typeof Note.Type, at: { x: number; y: number }) => {
    if (draft.canvas.some((item) => "noteId" in item && item.noteId === note.id)) return

    if (draft.canvas.length >= MAX_CANVAS_ITEMS) return void setError(`The canvas holds ${MAX_CANVAS_ITEMS} items.`)
    setDraft((d) => { d.canvas.push({ noteId: note.id, x: Math.round(at.x), y: Math.round(at.y), w: 300, h: 220, z: d.canvas.length }) })
    session.now()
  }

  /** Puts dropped or pasted files on the canvas around `at`, each uploaded as the composer's attach does, without the editor. */
  const addToCanvas = async (dropped: ReadonlyArray<File>, at: { x: number; y: number }) => {
    setError(null)
    const room = MAX_CANVAS_ITEMS - draft.canvas.length

    if (dropped.length > room) setError(`The canvas holds ${MAX_CANVAS_ITEMS} items.`)
    let noteSlots = Math.max(0, MAX_NOTES - draft.notes.length)
    await Promise.all(dropped.slice(0, Math.max(0, room)).map(async (file, i) => {
      try {
        if (isTextFile(file)) {
          if (noteSlots === 0) {
            setError(`A post can keep up to ${MAX_NOTES} notes.`)

            return
          }

          noteSlots -= 1
          const text = await file.text()

          if (text.length > MAX_NOTE_CHARS) return void setError(`${file.name} is over ${MAX_NOTE_CHARS} characters.`)
          const note = { id: ulid(), name: file.name.slice(0, MAX_NOTE_NAME), text }
          setDraft((d) => {
            d.notes.push(note)
            d.canvas.push({ noteId: note.id, x: Math.round(at.x + i * 24), y: Math.round(at.y + i * 24), w: 300, h: 220, z: d.canvas.length })
          })
          session.now()

          return
        }

        if (!isMediaFile(file)) return void setError(`J-Post can attach images, GIFs, videos and text files. ${file.name} is none of these.`)

        const media = await (file.type.startsWith("video/")
          ? prepareVideo(file, {}, () => {}, controller.signal).then((v) => api.upload(v.blob, v))
          : prepareImage(file, null).then((image) => api.upload(image.blob)))

        if (!controller.signal.aborted) placeItem(media, at, i)
      } catch (e) {
        if (!controller.signal.aborted) setError(messageOf(e))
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
    session.now()
  }

  /** The strip's new files land to the right of everything already on the canvas. */
  const addToStrip = (dropped: ReadonlyArray<File>) => {
    const bounds = boundsOf(draft.canvas)
    void addFiles(dropped, "canvas", { x: (bounds ? bounds.x + bounds.width + 24 : 0) + DROP_SIDE / 2, y: (bounds?.y ?? 0) + DROP_SIDE / 2 })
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

  const slashOptions = (): ReadonlyArray<SlashOption> => {
    const current = slash()

    if (!current) return []
    const { command, query, token } = current

    if (!command) return commands.filter((item) => matches(item.label, token)).map((item) => ({ id: item.command, label: item.label }))

    if (command === "to") return channels().filter((channel) => matches(`${channel.handle} ${channel.displayName ?? ""}`, query)).map((channel) => ({
      id: channel.id, label: channel.handle, detail: `${NETWORK_LABELS[channel.network]}${draft.selected.includes(channel.id) ? " · Chosen" : ""}${channel.status !== "active" ? " · Needs reconnect" : ""}`,
      network: channel.network, selected: slashTicks().includes(channel.id) || draft.selected.includes(channel.id), disabled: channel.status !== "active",
    }))

    if (command === "group") return targets().filter(({ group }) => matches(group.name, query)).map(({ group, members }) => ({
      id: group.id, label: group.name, detail: `${members.length} accounts${members.every((id) => draft.selected.includes(id)) ? " · Chosen" : ""}`,
      selected: slashTicks().includes(group.id) || members.every((id) => draft.selected.includes(id)),
    }))

    if (command === "copy") return selectedChannels().filter((channel) => matches(`${channel.handle} ${channel.displayName ?? ""}`, query)).map((channel) => ({
      id: channel.id, label: channel.handle, detail: NETWORK_LABELS[channel.network], network: channel.network,
    }))

    if (command === "schedule") {
      const result = parseWhen(query)

      return [{ id: "schedule", label: result && "at" in result ? result.label : "Schedule time", detail: result && "error" in result ? result.error : undefined, disabled: !result || "error" in result }]
    }

    return commands.filter((item) => item.command === command).map((item) => ({ id: item.command, label: item.label }))
  }

  const replaceCommandText = (state: NonNullable<ReturnType<typeof slash>>) => {
    setDraft((d) => void (d.body = d.body.slice(0, state.start) + d.body.slice(state.end)))
    setSlash(null)
    setSlashTicks([])
    queueMicrotask(() => {
      bodyInput?.focus()
      bodyInput?.setSelectionRange(state.start, state.start)
    })
  }

  const performSlash = (command: SlashCommand, state: NonNullable<ReturnType<typeof slash>>) => {
    const scheduled = command === "schedule" ? parseWhen(state.query) : null

    if (scheduled && "error" in scheduled) return
    replaceCommandText(state)

    if (command === "now") setDraft((d) => void (d.when = "now"))

    if (command === "schedule") {
      if (scheduled && "at" in scheduled) setDraft((d) => { d.when = "later"; d.at = toLocalInput(scheduled.at) })
    }

    if (command === "draft") void save(false)

    if (command === "attach") fileInput.click()

    if (command === "note") {
      if (draft.notes.length >= MAX_NOTES) {
        setError(`A post can keep up to ${MAX_NOTES} notes.`)

        return
      }

      const note = { id: ulid(), name: "note.txt", text: "" }
      setDraft((d) => { d.notes.push(note); d.attachedNotes.push(note.id) })
      setNoteOpen(note.id)
      queueMicrotask(() => document.getElementById(`note-${note.id}`)?.focus())
    }
  }

  const chooseSlashOption = (index: number) => {
    const state = slash()
    const option = slashOptions()[index]

    if (!state || !option) return

    if (option.disabled) return

    if (state.command === "schedule") return performSlash("schedule", state)

    if (!state.command) {
      if (!isSlashCommand(option.id)) return
      const picked = option.id

      if (["to", "group", "copy", "schedule"].includes(picked)) {
        const rest = draft.body.slice(state.end)
        const typed = `/${picked} `
        setDraft((d) => void (d.body = `${d.body.slice(0, state.start)}${typed}${rest}`))
        setSlash({ start: state.start, end: state.start + typed.length, command: picked, query: "", token: `${picked} ` })
        setSlashActive(0)
      } else performSlash(picked, state)

      return
    }

    if (state.command === "to") setDraft((d) => {
      const ids = slashTicks().length ? slashTicks() : [option.id]
      d.selected = [...new Set([...d.selected, ...ids])]
    })
    else if (state.command === "group") {
      const ids = slashTicks().length ? slashTicks() : [option.id]
      ids.forEach((id) => {
        const group = targets().find((candidate) => candidate.group.id === id)

        if (group) setDraft((d) => { d.selected = [...new Set([...d.selected, ...group.members])] })
      })
    } else if (state.command === "copy") setTab(option.id)
    else if (isSlashCommand(state.command)) return performSlash(state.command, state)
    replaceCommandText(state)
  }

  const slashKeyDown = (event: KeyboardEvent) => {
    const state = slash()

    if (!state) return false

    if (event.key === "Escape") {
      event.preventDefault()
      setSlash(null)

      return true
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const next = Math.max(0, Math.min(slashOptions().length - 1, slashActive() + (event.key === "ArrowDown" ? 1 : -1)))
      setSlashActive(next)

      if (event.shiftKey && ["to", "group"].includes(state.command)) {
        const anchor = slashRangeAnchor() ?? slashActive()
        setSlashRangeAnchor(anchor)
        setSlashTicks(slashOptions().slice(Math.min(anchor, next), Math.max(anchor, next) + 1).map((item) => item.id))
      }

      return true
    }

    if (event.key === " " && state.query.trim() !== "" && ["to", "group"].includes(state.command)) {
      event.preventDefault()
      const option = slashOptions()[slashActive()]

      if (option && !option.disabled) setSlashTicks((ids) => ids.includes(option.id) ? ids.filter((id) => id !== option.id) : [...ids, option.id])

      return true
    }

    if (event.key === "Enter") {
      event.preventDefault()
      const option = slashOptions()[slashActive()]

      if (option) chooseSlashOption(slashActive())
      else if (isSlashCommand(state.command)) performSlash(state.command, state)

      return true
    }

    return false
  }

  const shortcut = (e: KeyboardEvent) => {
    if (e.currentTarget === bodyInput && slashKeyDown(e)) return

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

  /** A post with copies on networks is deleted from them too; a draft only from J-Post. */
  const everywhere = () => props.post !== undefined && !isDraft(props.post)
  const markable = () => props.post?.publications.filter(isMarkable) ?? []
  const [deleting, setDeleting] = createSignal(false)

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
          items={draft.canvas.filter(isCanvasMedia)}
          over={dropping() === "canvas"}
          onFiles={(dropped, at) => void addFiles(dropped, "canvas", at)}
          covered={() => dock.offsetHeight + (previewsRow?.offsetHeight ?? 0)}
        >
          {(camera) => <>
            <For each={draft.canvas.filter(isCanvasMedia)}>
              {(item, index) => {
                const itemIndex = () => draft.canvas.findIndex((canvasItem) => "assetId" in canvasItem && canvasItem.assetId === item.assetId)

                return <CanvasMedia
                  item={item}
                  index={index()}
                  file={files[item.assetId]!}
                  inPost={inPost(item.assetId)}
                  zoom={() => camera().z}
                  onMove={(x, y) => moveItem(itemIndex(), x, y)}
                  onMoved={(now) => (now ? session.now() : session.soon())}
                  onDragAt={(e) => setDropping(e && dropTargetAt(e) === "post" ? "post" : null)}
                  onDrop={(e) => {
                    if (dropTargetAt(e) !== "post") return false
                    void addToPost(item.assetId)

                    return true
                  }}
                  onAdd={() => void addToPost(item.assetId)}
                  onRemove={() => removeItem(itemIndex())}
                />
              }}
            </For>
            <For each={draft.canvas.filter((item) => "noteId" in item)}>
              {(item) => {
                const note = () => draft.notes.find((candidate) => candidate.id === item.noteId)!
                const itemIndex = () => draft.canvas.findIndex((canvasItem) => "noteId" in canvasItem && canvasItem.noteId === item.noteId)

                return <CanvasNote item={item} note={note()} inPost={draft.attachedNotes.includes(item.noteId)} zoom={() => camera().z}
                  onMove={(x, y) => moveItem(itemIndex(), x, y)}
                  onEdit={(text) => setDraft((d) => {
                    const noteIndex = d.notes.findIndex((candidate) => candidate.id === item.noteId)
                    const current = d.notes[noteIndex]

                    if (current) d.notes.splice(noteIndex, 1, { ...current, text })
                  })}
                  onAdd={() => setDraft((d) => { if (!d.attachedNotes.includes(item.noteId)) d.attachedNotes.push(item.noteId) })}
                  onRemove={() => removeItem(itemIndex())}
                  onMoved={() => session.now()}
                  onDropToPost={() => setDraft((d) => { if (!d.attachedNotes.includes(item.noteId)) d.attachedNotes.push(item.noteId) })} />
              }}
            </For>
          </>}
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
          <MediaStrip items={draft.canvas} files={files} notes={draft.notes} attachedNotes={draft.attachedNotes} onToggleNote={(noteId) => setDraft((d) => {
            d.attachedNotes = d.attachedNotes.includes(noteId) ? d.attachedNotes.filter((id) => id !== noteId) : [...d.attachedNotes, noteId]
          })} inPost={inPost} onToggle={togglePost} onRemove={removeItem} onFiles={addToStrip} />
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
            void addFiles([...e.dataTransfer!.files], "post")
          }}
          onPaste={(e) => {
            const files = [...(e.clipboardData?.files ?? [])]

            if (files.length === 0) return
            e.preventDefault()
            void addFiles(files, "post")
          }}
        >
          <Show when={selectedChannels().length > 0}>
            <CopyTabs channels={selectedChannels()} copyId={copyId} onTab={(id) => { setSlash(null); setTab(id) }} overrides={draft.overrides} tiktok={draft.tiktok} />
          </Show>

          <div class="relative" role="tabpanel">
            <Show when={slash()}>
              <SlashMenu
                options={slashOptions()}
                active={slashActive()}
                multi={["to", "group"].includes(slash()!.command)}
                onChoose={chooseSlashOption}
                onHover={setSlashActive}
              />
            </Show>
            <Show
              when={copyId()}
              keyed
              fallback={
                <textarea
                  ref={(element) => (bodyInput = element)}
                  class={bodyClass}
                  aria-label="Text"
                  aria-autocomplete={slash() ? "list" : undefined}
                  aria-controls={slash() ? "slash-menu" : undefined}
                  aria-activedescendant={slash() ? `slash-option-${slashActive()}` : undefined}
                  placeholder="What do you want to share?"
                  value={draft.body}
                  onInput={(e) => {
                    const value = e.currentTarget.value
                    setDraft((d) => void (d.body = value))
                    const position = e.currentTarget.selectionStart
                    const parsed = slashAt(value, position)
                    setSlash(parsed ? { ...parsed, command: parsed.command, query: parsed.query, token: parsed.token } : null)
                    setSlashActive(0)
                    setSlashTicks([])
                    setSlashRangeAnchor(null)
                  }}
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
            multiple
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,text/plain,text/markdown,.txt,.md"
            disabled={full()}
            onChange={(e) => void pickInput(e.currentTarget)}
          />
          <MediaRow
            media={draft.media}
            notes={draft.notes}
            attachedNotes={draft.attachedNotes}
            noteOpen={noteOpen}
            onNoteToggle={(id) => setNoteOpen(noteOpen() === id ? null : id)}
            onNoteEdit={(id, text) => setDraft((d) => {
              const index = d.notes.findIndex((note) => note.id === id)
              const note = d.notes[index]

              if (note) d.notes.splice(index, 1, { ...note, text })
            })}
            onNoteRemove={(id) => setDraft((d) => void (d.attachedNotes = d.attachedNotes.filter((noteId) => noteId !== id)))}
            onNoteMove={(id, by) => setDraft((d) => {
              const index = d.attachedNotes.indexOf(id)
              const [note] = d.attachedNotes.splice(index, 1)

              if (note) d.attachedNotes.splice(Math.max(0, Math.min(d.attachedNotes.length, index + by)), 0, note)
            })}
            altOpen={altOpen}
            altIndex={altIndex}
            onToggleAlt={(assetId) => setAltOpen(altOpen() === assetId ? null : assetId)}
            onAlt={(index, text) => setDraft((d) => void (d.media[index]!.alt = text))}
            onMove={move}
            onRemove={(index) => setDraft((d) => void d.media.splice(index, 1))}
            onDragAt={(item, e) => {
              setGhost(e ? { media: files[item.assetId]!, x: e.clientX, y: e.clientY } : null)
              setDropping(e && dropTargetAt(e) === "canvas" ? "canvas" : null)
            }}
            onDrop={(item, e) => {
              const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-attachment-index]")

              if (dropTargetAt(e) === "media-row") {
                const from = draft.media.findIndex((media) => media.assetId === item.assetId)
                let to = Number(target?.dataset.attachmentIndex ?? draft.media.length)

                if (target && e.clientX > target.getBoundingClientRect().left + target.getBoundingClientRect().width / 2) to += 1

                setDraft((d) => {
                  const [moved] = d.media.splice(from, 1)

                  if (moved) d.media.splice(Math.max(0, Math.min(d.media.length, to - Number(from < to))), 0, moved)
                })
              } else if (stage && dropTargetAt(e) === "canvas") placeOnCanvas(files[item.assetId]!, stage.worldAt(e.clientX, e.clientY))
            }}
            onNoteDragAt={(note, e) => {
              void note
              setDropping(e && dropTargetAt(e) === "canvas" ? "canvas" : null)
            }}
            onNoteDrop={(note, e) => {
              const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-attachment-index]")

              if (dropTargetAt(e) === "notes-row") {
                setDraft((d) => {
                  const from = d.attachedNotes.indexOf(note.id)
                  const [moved] = d.attachedNotes.splice(from, 1)
                  let to = Number(target?.dataset.attachmentIndex ?? d.attachedNotes.length)

                  if (target && e.clientX > target.getBoundingClientRect().left + target.getBoundingClientRect().width / 2) to += 1

                  const position = to - Number(from < to)

                  if (moved) d.attachedNotes.splice(Math.max(0, Math.min(d.attachedNotes.length, position)), 0, moved)
                })
              } else if (stage && dropTargetAt(e) === "canvas") placeNoteOnCanvas(note, stage.worldAtVisible(e.clientX, e.clientY, 220))
            }}
          />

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
              <Show when={session.state() !== "idle"}>
                <span class="text-xs text-muted-foreground" data-testid="save-state" data-state={session.state()}>{AUTOSAVE_LABELS[session.state()]}</span>
              </Show>
              {/* A post row exists once saved, from here or before; a new draft gets one from its first autosave. */}
              <Show when={session.revision() !== null}>
                <ActionMenu label="Post actions" actions={[{ label: everywhere() ? "Delete everywhere" : "Delete post", destructive: true, onSelect: () => setDeleting(true) }]} />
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
        <p class="px-1 text-xs text-muted-foreground">Type / for commands · Ctrl or Cmd + Enter {draft.when === "now" ? "publishes" : "schedules"} · drafts save as you write</p>

        {/* Copies J-Post cannot delete itself; "Delete everywhere" is refused until they are marked deleted. */}
        <Show when={markable().length > 0}>
          <div class="space-y-3 border-t border-rule pt-4">
            <For each={markable()} keyed={byId}>{(p) => <MarkDeleted publication={p()} />}</For>
          </div>
        </Show>
        <DeletePostDialog postId={id} everywhere={everywhere()} open={deleting()} onOpenChange={setDeleting} onDeleted={() => navigate("/agenda")} />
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
          const cached = untrack(post)!
          // A save its last composer sent as it closed may still be landing: open at the revision it writes.
          const pending = pendingSave(postId)
          await pending
          // The cached copy predates the save that was landing; read the newer one, or the next save is refused as edited elsewhere.
          const initial = pending ? await api.post(postId) : cached

          const [media, assets] = await Promise.all([
            Promise.all(initial.media.map(async (ref) => toDraft(await getMedia(ref.assetId), ref.alt ?? ""))),
            Promise.all([...new Set(initial.canvas.filter(isCanvasMedia).map((c) => c.assetId))].map((assetId) => getMedia(assetId))),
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
