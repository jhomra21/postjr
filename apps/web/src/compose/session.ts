import { type Channel, type Group, LIMITS, MAX_NOTES, type Media, type Note, type Post } from "@postjr/domain/api"
import { type Network, sendsParts } from "@postjr/domain/networks"
import { useNavigate, useSearchParams } from "@solidjs/router"
import { Array as Arr } from "effect"
import { createEffect, createMemo, createSignal, flush, onCleanup, untrack } from "solid-js"
import { createStore } from "solid-js"
import { ulid } from "ulid"
import { postLimitMessage } from "@postjr/domain/billing"
import { ApiError, getBilling, getChannels, getGroups, getImageModels } from "../api.ts"
import { dropTargetAt } from "../canvas/gestures.ts"
import { type StageHandle } from "../components/canvas/Stage.tsx"
import { isDraft, isMarkable } from "../components/DeletePost.tsx"
import { tiktokDraft, type TikTokDraft } from "../components/TikTokSettings.tsx"
import { pinterestDraft, type PinterestDraft } from "../components/PinterestSettings.tsx"
import { youtubeDraft, type YouTubeDraft } from "../components/YouTubeSettings.tsx"
import { NOTE_SIZE } from "./canvas-items.ts"
import { createComposerMedia } from "./composer-media.ts"
import { openSession } from "./autosave.ts"
import { blankOf, reorderIndex, type Draft, type DraftMedia, issuesOf, roomOf, rulesOf, settled, timeChosen, toContent, toMedia, uploadingAny } from "./draft.ts"
import { sendPost } from "./publish.ts"
import { fromRule, noRepeat, ruleOf } from "./repeat.ts"
import { RIGHT_AWAY, type Timing, timingOf } from "./timing.ts"
import { createSlashMenu } from "./slash-menu.ts"
import { excerpt, formatDeparture, isScheduled, toLocalInput } from "../format.ts"
import { isPlanRefusal } from "../form.ts"
import { toast } from "../ui/toast.tsx"
import { revealFocusedField, useKeyboardInset, useNarrow } from "../viewport.ts"

/** What the page holds of a mounted composer. */
export interface ComposerHandle {
  /** Finishes every save owed before the page moves on; false when the last save failed. */
  readonly settle: () => Promise<boolean>
}

export type SaveMode = "draft" | "schedule" | "now"

export interface ComposerProps {
  post?: Post
  media?: ReadonlyArray<DraftMedia>
  /** Each account's own media, by channel id, for the variants that have it. */
  variantMedia?: Readonly<Record<string, ReadonlyArray<DraftMedia>>>
  /** Each reply's media, in the order of the thread. */
  threadMedia?: ReadonlyArray<ReadonlyArray<DraftMedia>>
  /** The canvas items' assets, loaded with the post. */
  assets?: ReadonlyArray<Media>
  /** A new draft was saved for the first time (Save draft or an autosave), so the page now has an id. */
  onCreated?: (id: string) => void
  /** The draft was emptied and its row deleted; the composer stays as it is, and its next edit creates the post again. */
  onDiscarded?: (id: string) => void
  ref?: (handle: ComposerHandle) => void
}

export const createComposer = (props: ComposerProps) => {
  const id = props.post?.id ?? ulid()
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const navigate = useNavigate()
  const channels = createMemo(() => getChannels())
  const imageModels = createMemo(() => getImageModels())
  const active = () => channels().filter((c) => c.status === "active")
  const groups = createMemo(() => getGroups())

  /** Groups offered as one choice, with members that can publish now; a group whose members are all chosen reads as chosen. */
  const targets = () => groups().flatMap((g) => {
    const members = g.channelIds.filter((id) => active().some((c) => c.id === id))

    return g.publishTarget && members.length > 0 ? [{ group: g, members }] : []
  })

  const scheduled = props.post?.publications.filter(isScheduled) ?? []
  /** The repeating series this post is the next occurrence of; the Repeat control opens with its rule. */
  const activeSeries = scheduled.find((p) => p.series?.state === "active")?.series
  // A "+" on a calendar day opens /compose?at=<ISO time>, and a saved draft carries the time chosen for it; a time that has passed would publish at once, so it is ignored.
  const [search] = useSearchParams<{ at?: string }>()
  const requested = props.post ? (props.post.plannedAt ?? NaN) : Date.parse(untrack(() => search.at) ?? "")
  const planned = requested > Date.now()

  const [draft, setDraft] = createStore<Draft>({
    body: props.post?.body ?? "",
    media: [...(props.media ?? [])],
    canvas: [...(props.post?.canvas ?? [])],
    notes: [...(props.post?.notes ?? [])],
    attachedNotes: [...(props.post?.attachedNotes ?? [])],
    thread: (props.post?.thread ?? []).map((part, i) => ({ body: part.body, media: [...(props.threadMedia?.[i] ?? [])], ...timingOf(part) })),
    later: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.later ? [[v.channelId, timingOf(v.later)]] : []))),
    overrides: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.body === null ? [] : [[v.channelId, v.body]]))),
    mediaOverrides: Object.fromEntries(Object.entries(props.variantMedia ?? {}).map(([channelId, media]) => [channelId, [...media]])),
    tiktok: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.tiktok ? [[v.channelId, tiktokDraft(v.tiktok)]] : []))),
    youtube: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.youtube ? [[v.channelId, youtubeDraft(v.youtube)]] : []))),
    pinterest: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.pinterest ? [[v.channelId, pinterestDraft(v.pinterest)]] : []))),
    xCommunity: Object.fromEntries((props.post?.variants ?? []).flatMap((v) => (v.xCommunityId ? [[v.channelId, v.xCommunityId]] : []))),
    // A scheduled copy's account is chosen whatever the saved selection says; a draft's accounts are the saved selection.
    selected: [...new Set([...scheduled.map((p) => p.channelId), ...(props.post?.channelIds ?? [])])],
    shortenLinks: props.post?.shortenLinks ?? false,
    at: scheduled[0] || planned ? toLocalInput(scheduled[0]?.dueAt ?? requested) : "",
    repeat: activeSeries ? fromRule(activeSeries.rule) : noRepeat(),
  })

  /** What the Repeat control sends with Schedule, or why it cannot. */
  const repeat = () => ruleOf(draft.repeat, draft.at)

  /** Every asset the draft can draw or attach, by id: the post's media, the canvas assets, and whatever is attached or dropped later. */
  const [files, setFiles] = createStore<Record<string, Media>>(Object.fromEntries([...(props.media ?? []), ...Object.values(props.variantMedia ?? {}).flat(), ...(props.threadMedia ?? []).flat()].map(toMedia).concat(props.assets ?? []).map((m) => [m.id, m])))
  const [error, setError] = createSignal<string | null>(null)
  /** The error is the plan's refusal (402), shown with a link to Billing. */
  const [refused, setRefused] = createSignal(false)
  const [problems, setProblems] = createSignal<Record<string, ReadonlyArray<string>>>({})
  /** What a save is doing now. Set when `save` starts and reset only by its `finally`, so no way out of a save can leave the send control spinning. */
  const [phase, setPhase] = createSignal<"idle" | "saving" | "publishing">("idle")
  const busy = () => phase() !== "idle"
  const publishing = () => phase() === "publishing"
  /** Save or Schedule is waiting for files still going up. */
  const [waitingForMedia, setWaitingForMedia] = createSignal(false)
  /** The copy tab showing: a channel id, or "all" for the shared text. */
  const [tab, setTab] = createSignal("all")
  /** The attachment whose alt text is open for editing. */
  const [altOpen, setAltOpen] = createSignal<string | null>(null)
  const [noteOpen, setNoteOpen] = createSignal<string | null>(null)
  /** The surface a drag from the other one is over: the media row for a canvas item, the stage for a thumbnail. */
  const [dropping, setDropping] = createSignal<"canvas" | { part: number } | null>(null)
  /** The part (0 is the post, 1 its first reply) the file picker opens for. */
  const [pickPart, setPickPart] = createSignal(0)
  /** The thumbnail being dragged towards the stage, drawn under the pointer. */
  const [ghost, setGhost] = createSignal<{ media: Media; x: number; y: number } | null>(null)
  let fileInput!: HTMLInputElement
  let stage: StageHandle | undefined
  /** Below md the stage and its previews give way to the strip and the folded previews; the composer is the page. */
  const narrow = useNarrow()
  const keyboard = useKeyboardInset()
  createEffect(keyboard, (covered) => {
    if (covered > 0) revealFocusedField()
  })

  const selectedChannels = () => active().filter((c) => draft.selected.includes(c.id))
  /** The tab's account; a tab whose account was removed falls back to All accounts. */
  const copyId = createMemo(() => selectedChannels().find((c) => c.id === tab())?.id)
  /** The attachments a part shows: for the post the tab account's own media once it has some, the shared media otherwise; for a reply its own. */
  const listOf = (d: Draft, part = 0) => (part === 0 ? (d.mediaOverrides[copyId() ?? ""] ?? d.media) : d.thread[part - 1]!.media)
  /** No more images or video fit in the part the picker is for; notes still do. */
  const mediaFull = (part = pickPart()) => listOf(draft, part).length >= maxMedia(part)
  const altIndex = (part = 0) => listOf(draft, part).findIndex((m) => m.assetId === altOpen())
  const networks = createMemo(() => [...new Set(selectedChannels().map((c) => c.network))])

  /** What is left of a network's limit: the tightest account's when several share the network. */
  const room = (network: Network) =>
    Math.min(
      ...selectedChannels().filter((c) => c.network === network).map((c) => roomOf(draft, c)),
    )

  // Every network takes one video, so one attachment is always possible, even where images are not (TikTok).
  // The cap is the smallest of the selected networks' own, up to what one post may hold.
  // Accounts with media of their own do not hold the shared media to their limits, and an own list holds to its account's.
  // A reply goes to every account that sends replies.
  const holding = (part: number) => {
    if (part > 0) return selectedChannels().filter((c) => sendsParts(c.network))
    const own = copyId() !== undefined && draft.mediaOverrides[copyId()!] !== undefined

    return selectedChannels().filter((c) => (own ? c.id === copyId() : draft.mediaOverrides[c.id] === undefined))
  }

  // With no account chosen yet, most networks' four.
  const maxMedia = (part: number) => Math.max(1, holding(part).length === 0 ? 4 : Math.min(LIMITS.media, ...holding(part).map((c) => rulesOf(c).maxImages)))
  /** Images and videos may share the list only when every network it goes to takes them together (Instagram's carousel). */
  const mixedMedia = (part: number) => holding(part).length > 0 && holding(part).every((c) => rulesOf(c).mixedMedia === true)

  /** The plan's refusal of this many accounts, known before Post is pressed; shown beside the send control. Drafts keep any number. */
  const billing = createMemo(() => getBilling())

  const planHold = () => {
    const { accountLimit, plan } = billing()

    return accountLimit !== null && selectedChannels().length > accountLimit ? postLimitMessage(plan) : undefined
  }

  const blocked = () => planHold() !== undefined || selectedChannels().some((c) => issuesOf(c, draft).length > 0)

  const toggle = (id: string) =>
    setDraft((d) => {
      d.selected = d.selected.includes(id) ? d.selected.filter((x) => x !== id) : [...d.selected, id]
    })

  /** The group whose starting text was not used because the draft already had text; the composer offers it as an explicit action. */
  const [offered, setOffered] = createSignal<Group | null>(null)

  const hasStarting = (group: Group) => (group.startingText ?? "") !== "" || group.startingVariants.some((v) => v.body !== null)

  /** An X Community is a setting, not words: choosing the group sets it for its members even over a draft with text. */
  const applyCommunities = (group: Group, members: ReadonlyArray<string>) =>
    setDraft((d) => {
      for (const v of group.startingVariants) if (v.xCommunityId && members.includes(v.channelId)) d.xCommunity[v.channelId] = v.xCommunityId
    })

  /** Nothing the person wrote yet: no shared text, no account's own text, no thread. */
  const untouched = () => draft.body.trim() === "" && Object.keys(draft.overrides).length === 0 && draft.thread.every((part) => part.body.trim() === "")

  /** Puts the group's starting text in the draft: the shared text, and an own text for each member that has one. */
  const applyStarting = (group: Group, members: ReadonlyArray<string>) =>
    setDraft((d) => {
      if (group.startingText) d.body = group.startingText

      for (const v of group.startingVariants) if (v.body !== null && members.includes(v.channelId)) d.overrides[v.channelId] = v.body
    })

  /**
   * A group is one checkbox over its members: on adds them all, off removes them all. Choosing it also brings its
   * starting text, but only into a draft with no text yet; otherwise the text is offered, never put over what was typed.
   */
  const toggleGroup = (group: Group, members: ReadonlyArray<string>) => {
    const all = members.every((id) => draft.selected.includes(id))
    const empty = untouched()

    setDraft((d) => {
      d.selected = all ? d.selected.filter((id) => !members.includes(id)) : [...new Set([...d.selected, ...members])]
    })

    if (all) return void (offered()?.id === group.id && setOffered(null))
    applyCommunities(group, members)

    if (!hasStarting(group)) return

    if (empty) applyStarting(group, members)
    else setOffered(group)
  }

  const useStarting = (group: Group) => {
    applyStarting(group, draft.selected)
    setOffered(null)
  }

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
    empty: () => emptied(),
    onDiscarded: () => props.onDiscarded?.(id),
  })

  onCleanup(session.release)
  createEffect(session.problem, (message) => {
    if (message) setError(message)
  })

  const {
    editNote, attachNote, toggleNote, removeNote, moveNote, pickInput: pickFor, generate, edit, retry, discard, settle, addFiles, addToPost, retryDescribe, move,
    moveItem, removeItem, addToStrip, inPost, togglePost, placeOnCanvas, placeNoteOnCanvas,
  } = createComposerMedia({
    draft, setDraft, files, setFiles, setError, full: mediaFull, maxMedia, mixedMedia, listOf, signal: controller.signal, saveCanvas: session.now, altOpen, setAltOpen,
  })

  /** An account's own media starts as a copy of the shared media; leaving it returns the account to the shared media. */
  const useOwnMedia = (channelId: string, own: boolean) =>
    setDraft((d) => {
      if (own) d.mediaOverrides[channelId] = d.media.map((m) => ({ ...m }))
      else delete d.mediaOverrides[channelId]
    })

  /**
   * The file picker for one account's own media: the account's tab opens on its own list (empty if it had none, since
   * the shared media is what it cannot post) and the same picker as the paperclip opens over it.
   */
  const addMediaFor = (channelId: string) => {
    slashMenu.close()
    setDraft((d) => void (d.mediaOverrides[channelId] ??= []))
    setTab(channelId)
    openFilePicker()
  }

  /** Opens the file picker for a part; the picker reads its accept list and the attach reads the part's list, so both must be current first. */
  const openFilePicker = (part = 0) => {
    setPickPart(part)
    flush()
    fileInput.click()
  }

  /** Moves an account's own media to the shared media, so every account without media of its own posts it. */
  const shareOwnMedia = (channelId: string) =>
    setDraft((d) => {
      const own = d.mediaOverrides[channelId]

      if (!own) return
      d.media = own.map((m) => ({ ...m }))
      delete d.mediaOverrides[channelId]
    })

  const setTikTok = (channelId: string, patch: Partial<TikTokDraft>) => setDraft((d) => void (d.tiktok[channelId] = { ...(d.tiktok[channelId] ?? tiktokDraft()), ...patch }))
  const setYouTube = (channelId: string, patch: Partial<YouTubeDraft>) => setDraft((d) => void (d.youtube[channelId] = { ...(d.youtube[channelId] ?? youtubeDraft()), ...patch }))
  const setPinterest = (channelId: string, patch: Partial<PinterestDraft>) => setDraft((d) => void (d.pinterest[channelId] = { ...(d.pinterest[channelId] ?? pinterestDraft()), ...patch }))

  // Any edit, clearing included, is the owner's: a description still being written no longer lands over it.
  const setAlt = (index: number, text: string, part = 0) => setDraft((d) => void Object.assign(listOf(d, part)[index]!, { alt: text, describing: false, describeFailed: false }))

  const removeMedia = (index: number, part = 0) => {
    const item = listOf(draft, part)[index]

    setAltOpen(null)

    if (item) discard(item.assetId)
    setDraft((d) => void listOf(d, part).splice(index, 1))
  }

  /** "draft" keeps the post; "schedule" sends it at the chosen time (and repeat); "now" sends it at once, whatever time is chosen. */
  const save = async (mode: SaveMode) => {
    if (busy()) return
    setPhase(mode === "draft" ? "saving" : "publishing")

    try {
      await send(mode)
    } finally {
      setPhase("idle")
    }
  }

  const send = async (mode: SaveMode) => {
    const schedule = mode !== "draft"

    setError(null)
    setRefused(false)
    setProblems({})

    // A post goes out with its media or not at all: Schedule waits for files still going up, and a file that failed stops it. Save draft does not wait: it saves the text now, and autosave attaches the media when it is stored.
    if (schedule && uploadingAny(draft)) {
      setWaitingForMedia(true)
      const stored = await settle()
      setWaitingForMedia(false)

      if (controller.signal.aborted) return

      if (!stored) {
        setError("A file did not upload. Retry it or remove it, then schedule again.")

        return
      }
    }

    const dueAt = mode === "now" ? undefined : new Date(draft.at).getTime()

    // The client checks a save against the contract before sending it, so an empty date is caught here, in words.
    if (schedule && dueAt !== undefined && !Number.isFinite(dueAt)) {
      setError("Choose a date and time to publish.")

      return
    }

    // The button is off for a time that has passed; a keystroke must not send what the button refuses, or the server publishes at once.
    if (mode === "schedule" && dueAt! < Date.now()) {
      setError("That time has already passed. Choose another or post now.")

      return
    }

    // Only accounts that can publish now are scheduled; one that needs reconnecting stays chosen on the draft.
    const channelIds = selectedChannels().map((c) => c.id)

    if (schedule && !Arr.isReadonlyArrayNonEmpty(channelIds)) {
      setError("Choose an account to publish to.")

      return
    }

    const { rule, problem } = repeat()

    if (mode === "schedule" && problem) {
      setError(problem)

      return
    }

    const repeats = mode === "schedule" ? rule : null
    // Choosing "Does not repeat" on a repeating post ends its series in the same write as the schedule, so a send that fails leaves the series running; a plain schedule would only move this departure.
    const endSeries = !repeats && activeSeries ? { endSeries: activeSeries.id } : {}
    const payload = { ...input(), ...(schedule && Arr.isReadonlyArrayNonEmpty(channelIds) && { schedule: { channelIds, dueAt, ...(repeats && { repeat: repeats }), ...endSeries } }) }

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

      // A refused publish wrote nothing, and the draft's own save is not what failed: save it again as an autosave, which clears the indicator.
      if (e instanceof ApiError && e.status === 422) session.soon()
      else session.fail(e)

      if (e instanceof ApiError) {
        setError(e.message)
        setRefused(isPlanRefusal(e))
        setProblems(e.problems)
      } else setError(String(e))
    } finally {
      unlock()
    }
  }

  /** Whether the draft has anything worth a post row: an empty composer never creates one. */
  const hasContent = () => draft.body.trim() !== "" || draft.thread.length > 0 || settled(draft.media).length > 0 || draft.canvas.length > 0 || draft.attachedNotes.length > 0
  /** Whether Save draft has anything to keep: content, or media still on its way up (autosave attaches it once stored). */
  const savable = () => hasContent() || draft.media.length > 0
  /** A draft with nothing left in it: no content, notes, accounts or time, and no copy ever scheduled. Its row is discarded. */
  const emptied = () => !savable() && draft.notes.length === 0 && draft.selected.length === 0 && !timeChosen(draft.at) && copies().length === 0
  props.ref?.({ settle: session.settle })

  // A part added later goes the way the last one does, so "Send the rest" keeps applying to the whole thread.
  const addPart = () => setDraft((d) => void d.thread.push({ body: "", media: [], ...(d.thread.at(-1) ? timingOf(d.thread.at(-1)!) : RIGHT_AWAY) }))

  const editPart = (index: number, body: string) => setDraft((d) => void (d.thread[index]!.body = body))

  const timePart = (index: number, timing: Timing) => setDraft((d) => void Object.assign(d.thread[index]!, timing))

  /** "Send the rest": every later part goes this way. */
  const timeRest = (timing: Timing) => setDraft((d) => d.thread.forEach((part) => Object.assign(part, timing)))

  /** One account's own timing for its later parts; null goes back to the parts' own. */
  const timeLater = (channelId: string, timing: Timing | null) => setDraft((d) => void (timing ? (d.later[channelId] = { ...timing }) : delete d.later[channelId]))

  const removePart = (index: number) => setDraft((d) => void d.thread.splice(index, 1))

  const setOverride = (channelId: string, text: string | null) =>
    setDraft((d) => {
      if (text === null) delete d.overrides[channelId]
      else d.overrides[channelId] = text
    })

  const slashMenu = createSlashMenu({
    channels, targets, selectedChannels, draft: () => draft, setDraft, setTab, addPart: () => addPart(),
    // "/now" posts under the same checks as the Post now button.
    save: async (mode) => {
      if (mode === "now" && (blocked() || selectedChannels().length === 0)) return

      if (mode === "draft" && !savable()) return

      await save(mode)
    },
    openFilePicker: () => openFilePicker(),
    imageModels, generate,
    addNote: (note) => {
      if (draft.notes.length >= MAX_NOTES) {
        setError(`A post can keep up to ${MAX_NOTES} notes.`)

        return false
      }

      setDraft((d) => { d.notes.push(note); d.attachedNotes.push(note.id) })
      setNoteOpen(note.id)
      queueMicrotask(() => document.getElementById(`note-${note.id}`)?.focus())

      return true
    },
  })

  // The canvas saves through its own handlers, as each edit lands; everything else in the payload autosaves after a pause.
  // An open slash menu holds the draft: its command text is not the post until Enter runs it or Escape keeps it.
  // A memo, so a canvas move (which rebuilds the same text) does not count as an edit: an effect runs whenever its source recomputes.
  const saved = createMemo(() => (slashMenu.state() === null ? JSON.stringify(input(), (key, value) => (key === "canvas" ? undefined : value)) : null))
  createEffect(
    saved,
    (changed) => {
      if (changed === null) session.hold()
      else if (session.revision() !== null && emptied()) session.discard()
      else if (session.revision() !== null || hasContent()) session.soon()
    },
    { defer: true },
  )

  /** The send control's way to open its time panel, registered by it; a keystroke without a time asks for the panel and sends nothing. */
  let openTime: (() => void) | undefined
  const onOpenTime = (open: () => void) => { openTime = open }

  const shortcut = (e: KeyboardEvent) => {
    if (e.currentTarget === slashMenu.field() && slashMenu.onKeyDown(e)) return

    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return
    e.preventDefault()

    if (!timeChosen(draft.at)) return openTime?.()

    if (!blocked() && selectedChannels().length > 0) void save("schedule")
  }

  /** Everything that keeps an account's version from being sent, with the account it is about. */
  const blockers = () =>
    selectedChannels().flatMap((c) => [...issuesOf(c, draft), ...(problems()[c.id] ?? [])].map((issue) => ({ channel: c, issue })))

  /** Whether any chosen account has words or media: a blank draft lacks them by definition, so its card has nothing to report yet. */
  const started = () => selectedChannels().some((c) => !blankOf(draft, c))

  /** What the card lists: nothing while the draft is blank, then each distinct problem once, with every account it is about. */
  const issues = () => {
    const accounts = new Map<string, Array<Channel>>()

    if (started()) for (const { channel, issue } of blockers()) accounts.set(issue, [...(accounts.get(issue) ?? []), channel])

    return [...accounts].map(([issue, channels]) => ({ channels, issue }))
  }

  /** Why Publish is off, in words, or undefined while it is on. */
  const holdup = () => {
    if (selectedChannels().length === 0) return "Choose an account to post to."

    if (planHold()) return planHold()
    const first = blockers()[0]

    return first ? `${first.channel.handle}: ${first.issue}` : undefined
  }

  /** A post with copies on networks, not a draft. */
  const everywhere = () => props.post !== undefined && !isDraft(props.post)
  const copies = () => props.post?.publications ?? []
  const markable = () => copies().filter(isMarkable)
  const shortLinks = () => props.post?.shortLinks ?? []
  const [deleting, setDeleting] = createSignal(false)

  /** A canvas item moved by hand keeps part of itself on the visible stage, never behind the dock. */
  const moveItemInView = (index: number, x: number, y: number) => {
    const item = draft.canvas[index]
    const to = item && stage ? stage.keepVisible(item, x, y) : { x, y }
    moveItem(index, to.x, to.y)
  }

  /** The post or reply card under the pointer, by part. */
  const partAt = (e: PointerEvent) => {
    const card = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-drop=post]")

    return card ? Number(card.dataset.part) : null
  }

  const onCanvasDragAt = (e: PointerEvent | null) => {
    const part = e ? partAt(e) : null

    setDropping(part === null ? null : { part })
  }

  const onCanvasDrop = (assetId: string, e: PointerEvent) => {
    const part = partAt(e)

    if (part === null) return false
    void addToPost(assetId, part)

    return true
  }

  const onDragAt = (item: DraftMedia, e: PointerEvent | null) => {
    setGhost(e ? { media: files[item.assetId]!, x: e.clientX, y: e.clientY } : null)
    setDropping(e && dropTargetAt(e) === "canvas" ? "canvas" : null)
  }

  const onDrop = (item: DraftMedia, e: PointerEvent) => {
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-attachment-index]")

    if (dropTargetAt(e) === "media-row") {
      // A tile is reordered inside its own card; dropped on another card's row it stays where it was.
      const part = draft.thread.findIndex((reply) => reply.media.some((media) => media.assetId === item.assetId)) + 1

      if (partAt(e) !== part) return
      const from = listOf(draft, part).findIndex((media) => media.assetId === item.assetId)

      setDraft((d) => {
        const list = listOf(d, part)
        const targetIndex = Number(target?.dataset.attachmentIndex ?? list.length)
        const afterMid = !!target && e.clientX > target.getBoundingClientRect().left + target.getBoundingClientRect().width / 2
        const [moved] = list.splice(from, 1)

        if (moved) list.splice(Math.min(list.length, reorderIndex(from, targetIndex, afterMid)), 0, moved)
      })
    } else if (stage && dropTargetAt(e) === "canvas") placeOnCanvas(files[item.assetId]!, stage.worldAt(e.clientX, e.clientY))
  }

  const onNoteDragAt = (note: typeof Note.Type, e: PointerEvent | null) => {
    void note
    setDropping(e && dropTargetAt(e) === "canvas" ? "canvas" : null)
  }

  const onNoteDrop = (note: typeof Note.Type, e: PointerEvent) => {
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-attachment-index]")

    if (dropTargetAt(e) === "notes-row") {
      setDraft((d) => {
        const from = d.attachedNotes.indexOf(note.id)
        const targetIndex = Number(target?.dataset.attachmentIndex ?? d.attachedNotes.length - 1)
        const afterMid = !!target && e.clientX > target.getBoundingClientRect().left + target.getBoundingClientRect().width / 2
        const [moved] = d.attachedNotes.splice(from, 1)

        if (moved) d.attachedNotes.splice(Math.min(d.attachedNotes.length, reorderIndex(from, targetIndex, afterMid)), 0, moved)
      })
    } else if (stage && dropTargetAt(e) === "canvas") placeNoteOnCanvas(note, stage.worldAtVisible(e.clientX, e.clientY, NOTE_SIZE))
  }

  const setStage = (handle: StageHandle) => { stage = handle }
  const setFileInput = (element: HTMLInputElement) => { fileInput = element }

  return {
    editNote, attachNote, toggleNote, removeNote, moveNote,
    id, navigate, draft, setDraft, repeat, files, error, refused, busy, publishing, waitingForMedia, tab, setTab, altOpen, setAltOpen, noteOpen,
    setNoteOpen, dropping, setDropping, ghost, narrow, keyboard, selectedChannels, copyId,
    altIndex, networks, room, blocked, savable, toggle, toggleGroup, pickInput: (input: HTMLInputElement) => pickFor(input, pickPart()), edit, retry, save, session, addFiles, addToPost, retryDescribe, moveItem: moveItemInView, removeItem,
    addToStrip, inPost, togglePost, setOverride, addPart, editPart, timePart, timeRest, timeLater, removePart, slashMenu, shortcut, onOpenTime, issues, holdup, planHold, everywhere, copies, markable, shortLinks, deleting, setDeleting,
    active, targets, move, onCanvasDragAt, onCanvasDrop, onDragAt, onDrop, onNoteDragAt, onNoteDrop, setStage, setFileInput,
    listOf, useOwnMedia, addMediaFor, shareOwnMedia, setTikTok, setYouTube, setPinterest, setAlt, removeMedia, offered, setOffered, useStarting,
    mediaFull, openFilePicker, generate,
  }
}

export type Composer = ReturnType<typeof createComposer>
