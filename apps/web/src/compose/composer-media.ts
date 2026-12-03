import { type GenerateImageInput, LIMITS, MAX_CANVAS_ITEMS, MAX_NOTE_CHARS, MAX_NOTE_NAME, MAX_NOTES, type Media, type Note } from "@postjr/domain/api"
import { flush } from "solid-js"
import { ulid } from "ulid"
import { api, messageOf } from "../api.ts"
import { boundsOf } from "../canvas/camera.ts"
import type { Draft } from "./draft.ts"
import { rememberImageModel } from "./image-model.ts"
import { type DraftMedia, type MediaWork, toDraft } from "./draft.ts"
import { moveCanvasItem, placedMedia, placedNote, withoutCanvasItem } from "./canvas-items.ts"
import { classifyFile, prepareForUpload, refusalMessage } from "./intake.ts"
import { type Edits, NO_EDITS, probeSource, processSource, sameEdits, type Source } from "./media-jobs.ts"

/** Files processed and uploaded at once: more would only share the same connection and the same encoder. */
const MAX_PARALLEL = 3

let running = 0
const waiting: Array<() => void> = []

/** Takes one of the MAX_PARALLEL places, for every composer in the tab; a place handed over by `release` stays counted. */
const place = async () => {
  if (running < MAX_PARALLEL) return void (running += 1)
  await new Promise<void>((resolve) => waiting.push(resolve))
}

const release = () => {
  const next = waiting.shift()

  if (next) next()
  else running -= 1
}

/** True while a file is being processed, uploaded or waits its turn: a reload now would lose it, like an unsaved edit. */
export const hasMediaInFlight = () => running > 0

const lists = (d: Draft) => [d.media, ...Object.values(d.mediaOverrides), ...d.thread.map((part) => part.media)]

/** The list a part holds: the post's shared media for the post, a reply's own for a reply. */
const sharedOf = (d: Draft, part: number) => (part === 0 ? d.media : d.thread[part - 1]!.media)

/** The room a freshly dropped canvas item fits, in world pixels: 160 tall is 96px on screen at the first view, the size of the post's attachment tile. */
const DROP_BOX = { width: 320, height: 160 } as const

/** Attachment and canvas intake share the session's stores and save boundary. */
export const createComposerMedia = (deps: {
  draft: Draft
  setDraft: (update: (draft: Draft) => void) => void
  files: Record<string, Media>
  setFiles: (update: (files: Record<string, Media>) => void) => void
  setError: (message: string | null) => string | null
  /** No more images or video fit in the part (0 is the post, 1 its first reply). */
  full: (part: number) => boolean
  maxMedia: (part: number) => number
  /** Every network this part goes to takes images and videos together. */
  mixedMedia: (part: number) => boolean
  /** The attachments an attach, move or removal works on now: for the post an account's own media while its tab has some, else the post's; for a reply its own. */
  listOf: (draft: Draft, part: number) => Array<DraftMedia>
  signal: AbortSignal
  saveCanvas: () => void
  /** The attachment whose tools are open, and the way to open another: a re-crop swaps the asset under it. */
  altOpen: () => string | null
  setAltOpen: (assetId: string | null) => void
}) => {
  const { draft, setDraft, files, setFiles, setError, full, maxMedia, mixedMedia, listOf, signal, saveCanvas, altOpen, setAltOpen } = deps
  /** The file each attachment came from, by its asset (or its placeholder until it is stored), so an edit starts from the whole file and not from an earlier edit. */
  const held = new Map<string, { readonly file: File; source?: Source }>()
  /** Object URLs of the placeholders' pictures, let go once the stored asset is shown. */
  const previews = new Map<string, string>()
  signal.addEventListener("abort", () => [...previews.values()].forEach((url) => URL.revokeObjectURL(url)), { once: true })
  /** What each attachment still to be made is asked to be: new files go up as the networks take them, an edit is what the person chose. */
  const wanted = new Map<string, Edits>()
  const stops = new Map<string, AbortController>()
  /** Assets whose Retry is running: a second press while one runs does nothing. */
  const retrying = new Set<string>()
  const jobs = new Set<Promise<void>>()
  /** Every attachment the draft holds, the post's and each account's own. */
  const everyMedia = (d: Draft) => lists(d).flat()

  const patch = (assetId: string, change: (item: DraftMedia) => void) =>
    setDraft((d) => {
      for (const item of everyMedia(d)) if (item.assetId === assetId) change(item)
    })

  const work = (assetId: string, next: Partial<MediaWork>) =>
    patch(assetId, (item) => {
      if (item.work) item.work = { ...item.work, ...next }
    })

  /** Why one more attachment cannot join the post now, or null. */
  const refusal = (video: boolean, part: number) => {
    if (full(part)) return `${part === 0 ? "This post" : `Reply ${part}`} takes at most ${maxMedia(part)} attachments.`

    if (!mixedMedia(part) && (video ? listOf(draft, part).length > 0 : listOf(draft, part).some((m) => m.kind === "video"))) return "Every supported network takes one video on its own. Remove the attached media to add this file."

    return null
  }

  const pickFile = (file: File | undefined, part: number) => {
    if (!file) return

    if (classifyFile(file) === "text") return void attachNotes([file])
    setError(null)

    if (classifyFile(file) === "refused") return void setError(refusalMessage([file.name]))
    const refused = refusal(file.type.startsWith("video/"), part)

    if (refused) return void setError(refused)
    attachFile(file, part)
  }

  /**
   * Puts a file in the post at once, as a placeholder with its own progress, and makes the stored asset in the
   * background: the person keeps writing, choosing accounts and a time while it goes up.
   */
  const attachFile = (file: File, part: number) => {
    const id = `pending-${ulid()}`
    held.set(id, { file })
    wanted.set(id, NO_EDITS)
    setDraft((d) => void listOf(d, part).push({ assetId: id, alt: "", url: "", kind: file.type.startsWith("video/") ? "video" : "image", mime: file.type, bytes: file.size, width: 0, height: 0, durationMs: null, work: { state: "processing", progress: 0, fresh: true } }))
    // The next file of the same pick is checked against a list that already holds this one.
    flush()
    void run(id)
  }

  /**
   * Puts a tile in the post at once and asks the server for the image: the tile holds the place the picture takes, so nothing
   * moves when it lands. A refusal or failure takes the tile away and says why above, since there is nothing to retry from.
   */
  const generate = (request: Pick<typeof GenerateImageInput.Type, "prompt" | "model">, part: number) => {
    const refused = refusal(false, part)

    if (refused) return void setError(refused)
    setError(null)
    rememberImageModel(request.model)
    const id = `pending-${ulid()}`
    setDraft((d) => void listOf(d, part).push({ assetId: id, alt: "", url: "", kind: "image", mime: "image/jpeg", bytes: 0, width: 0, height: 0, durationMs: null, work: { state: "generating", progress: 0, fresh: true } }))
    flush()

    void api.generate({ ...request, channelIds: [...draft.selected] }).then(
      (media) => {
        if (signal.aborted) return
        let swapped = false

        setDraft((d) => {
          for (const list of lists(d)) {
            const at = list.findIndex((m) => m.assetId === id)

            if (at < 0) continue
            list[at] = toDraft(media, request.prompt.slice(0, LIMITS.altChars))
            swapped = true
          }
        })

        if (swapped) setFiles((f) => void (f[media.id] = media))
      },
      (cause) => {
        if (signal.aborted) return
        setDraft((d) => {
          for (const list of lists(d)) {
            const at = list.findIndex((m) => m.assetId === id)

            if (at >= 0) list.splice(at, 1)
          }
        })
        setError(messageOf(cause))
      },
    )
  }

  const revoke = (assetId: string) => {
    const url = previews.get(assetId)

    if (url) URL.revokeObjectURL(url)
    previews.delete(assetId)
  }

  /** Probes the file once; the placeholder then shows the picture, or the video's still, and its facts. */
  const open = async (assetId: string) => {
    const entry = held.get(assetId)!

    if (entry.source) return entry.source
    const source = (entry.source = await probeSource(entry.file))
    const still = source.kind === "image" ? source.file : source.poster

    if (still) previews.set(assetId, URL.createObjectURL(still))
    patch(assetId, (item) => Object.assign(item, { url: previews.get(assetId) ?? "", width: source.width, height: source.height, durationMs: source.kind === "video" ? source.durationMs : null }))

    return source
  }

  /** Processes the file as `wanted` says and uploads it, then swaps the placeholder (or the asset being edited) for the stored one. */
  const run = (assetId: string) => {
    const stop = new AbortController()
    stops.set(assetId, stop)
    const cancelled = AbortSignal.any([stop.signal, signal])
    const edits = wanted.get(assetId) ?? NO_EDITS
    let percent = -1

    const job = (async () => {
      await place()

      try {
        work(assetId, { state: "processing", progress: 0, error: undefined, note: undefined })
        const source = await open(assetId)
        cancelled.throwIfAborted()

        const prepared = await processSource(
          source,
          edits,
          (fraction) => {
            // The store hears about whole percents only: progress arrives for every packet.
            if (Math.round(fraction * 100) !== percent) work(assetId, { progress: (percent = Math.round(fraction * 100)) / 100 })
          },
          (note) => work(assetId, { note: note ?? undefined }),
          cancelled,
        )

        cancelled.throwIfAborted()
        work(assetId, { state: "uploading", note: undefined })
        const media = await api.upload(prepared.blob, prepared.video ?? undefined)
        cancelled.throwIfAborted()
        finish(assetId, media, prepared.frame, source, edits)
      } catch (e) {
        if (cancelled.aborted) return
        const message = messageOf(e)

        // A new file has nothing stored to fall back on, so it stays as a failed tile with Retry, which says so itself; a failed edit leaves the stored asset as it was and says why above.
        if (everyMedia(draft).find((m) => m.assetId === assetId)?.work?.fresh) work(assetId, { state: "failed", error: message })
        else {
          setError(message)
          patch(assetId, (item) => void (item.work = undefined))
        }
      } finally {
        release()
      }
    })()

    jobs.add(job)
    void job.finally(() => jobs.delete(job))

    return job
  }

  /** The stored asset takes the place of what it was made from; an edit keeps the alt text, since the picture is the same. */
  const finish = (assetId: string, media: Media, frame: Blob | null, source: Source, edits: Edits) => {
    remember(media.id, frame)
    const entry = held.get(assetId)

    if (entry) held.set(media.id, entry)
    held.delete(assetId)
    wanted.delete(assetId)
    stops.delete(assetId)
    revoke(assetId)
    const facts = { durationMs: source.durationMs, canDecode: source.canDecode, applied: edits }
    let swapped = false
    let describing = false

    setDraft((d) => {
      for (const list of lists(d)) {
        const at = list.findIndex((m) => m.assetId === assetId)
        const old = list[at]

        if (!old) continue
        const alt = old.alt || (old.work?.fresh ? (source.caption ?? "") : "")
        describing = old.work?.fresh === true && !alt && (media.kind === "image" || frame !== null)
        list[at] = { ...toDraft(media, alt), describing, edit: facts }
        swapped = true
      }
    })

    if (!swapped) return
    setFiles((f) => void (f[media.id] = media))

    if (altOpen() === assetId) setAltOpen(media.id)

    if (describing) void describe(media.id)
  }

  /** Re-makes an attachment from its source file with new edits; nothing runs when they are the ones it already has. */
  const edit = (assetId: string, edits: Edits) => {
    const current = everyMedia(draft).find((m) => m.assetId === assetId)

    if (!current?.edit || current.work || sameEdits(current.edit.applied, edits)) return
    setError(null)
    wanted.set(assetId, edits)
    patch(assetId, (item) => void (item.work = { state: "processing", progress: 0, fresh: false }))
    void run(assetId)
  }

  /** Runs a failed attachment again, from its file, with the edits it was asked for. */
  const retry = (assetId: string) => {
    // A store write is read back only after it flushes, so a second press in the same task still sees "failed": the set of retrying assets is the guard.
    if (!held.has(assetId) || retrying.has(assetId)) return
    retrying.add(assetId)
    setError(null)
    patch(assetId, (item) => void (item.work = { state: "processing", progress: 0, fresh: item.work?.fresh ?? false }))
    void run(assetId).finally(() => retrying.delete(assetId))
  }

  /** Stops the work on an attachment that is being removed and lets go of its file. */
  const discard = (assetId: string) => {
    stops.get(assetId)?.abort()
    stops.delete(assetId)
    wanted.delete(assetId)
    held.delete(assetId)
    revoke(assetId)
  }

  /** Waits for every file still going up; false when one of them failed, so the post is not sent without it. */
  const settle = async () => {
    while (jobs.size > 0) await Promise.allSettled(jobs)

    return !everyMedia(draft).some((m) => m.work?.fresh && m.work.state === "failed")
  }

  const attachNotes = async (files: ReadonlyArray<File>) => {
    const notes: Array<typeof Note.Type> = []

    for (const file of files) {
      if (classifyFile(file) !== "text") {
        setError(refusalMessage([file.name]))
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

  const pickInput = (input: HTMLInputElement, part: number) => {
    const files = [...(input.files ?? [])]
    // Cleared so picking the same file again still fires change.
    input.value = ""

    if (files.length > 1) return addFiles(files, { part })

    return pickFile(files[0], part)
  }

  const addFiles = async (files: ReadonlyArray<File>, target: "canvas" | { part: number }, at?: { x: number; y: number }) => {
    if (target === "canvas") return addToCanvas(files, at ?? { x: 0, y: 0 })

    const notes = files.filter((file) => classifyFile(file) === "text")

    if (notes.length) await attachNotes(notes)
    const media = files.filter((file) => classifyFile(file) !== "text")
    const invalid = media.filter((file) => classifyFile(file) === "refused")

    if (invalid.length) setError(refusalMessage(invalid.map((file) => file.name)))
    const accepted = media.filter((file) => !invalid.includes(file))

    if (accepted.length === 1) return pickFile(accepted[0], target.part)

    for (const file of accepted) {
      const refused = refusal(file.type.startsWith("video/"), target.part)

      if (refused) setError(`${file.name}: ${refused}`)
      else attachFile(file, target.part)
    }
  }

  /** The small JPEG the browser made of each upload, so the model reads it without the server resizing the stored file. */
  const frames = new Map<string, Blob>()

  const remember = (assetId: string, frame: Blob | null) => {
    if (frame) frames.set(assetId, frame)
  }

  /** Asks for alt text and fills it in unless the owner edited the field first (which ends `describing`). */
  const describe = async (assetId: string) => {
    let alt: string | null = null

    try {
      alt = (await api.describe(assetId, frames.get(assetId), navigator.language)).alt
    } catch {
      alt = null
    }

    setDraft((d) => {
      const item = everyMedia(d).find((m) => m.assetId === assetId)

      if (!item?.describing) return

      if (alt !== null && !item.alt.trim()) item.alt = alt
      item.describing = false
      item.describeFailed = alt === null && !item.alt.trim()
    })
  }

  /** Asks again for an image whose description failed. */
  const retryDescribe = async (assetId: string) => {
    setDraft((d) => {
      const item = everyMedia(d).find((m) => m.assetId === assetId)

      if (item) Object.assign(item, { describing: true, describeFailed: false })
    })

    await describe(assetId)
  }

  /**
   * Puts a canvas item's asset in the post under the same limits as attaching
   * a file. The item stays on the canvas with a tick; the alt text is asked
   * for as an attachment's is, and the draft autosaves once it arrives.
   */
  const addToPost = async (assetId: string, part = 0) => {
    const media = files[assetId]

    if (!media || sharedOf(draft, part).some((m) => m.assetId === assetId)) return
    setError(null)
    const refused = refusal(media.kind === "video", part)

    if (refused) {
      setError(refused)

      return
    }

    const canDescribe = media.kind === "image"
    setDraft((d) => void sharedOf(d, part).push({ ...toDraft(media, ""), describing: canDescribe }))

    if (canDescribe) await describe(assetId)
  }

  const move = (index: number, by: number, part = 0) =>
    setDraft((d) => {
      const list = listOf(d, part)
      const [item] = list.splice(index, 1)

      if (item) list.splice(Math.max(0, Math.min(list.length, index + by)), 0, item)
    })

  /** A new canvas item for `media`, centred on `at` and stepped down by `i` places when several land together. */
  const placeItem = (media: Media, at: { x: number; y: number }, i = 0) => {
    setFiles((f) => void (f[media.id] = media))
    setDraft((d) => {
      d.canvas.push(placedMedia(media.id, media, at, DROP_BOX, i, d.canvas.length))
    })
    saveCanvas()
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
    setDraft((d) => { d.canvas.push(placedNote(note.id, at, d.canvas.length)) })
    saveCanvas()
  }

  /** Puts dropped or pasted files on the canvas around `at`, each uploaded as the composer's attach does, without the editor. */
  const addToCanvas = async (dropped: ReadonlyArray<File>, at: { x: number; y: number }) => {
    setError(null)
    const room = MAX_CANVAS_ITEMS - draft.canvas.length

    if (dropped.length > room) setError(`The canvas holds ${MAX_CANVAS_ITEMS} items.`)
    let noteSlots = Math.max(0, MAX_NOTES - draft.notes.length)
    await Promise.all(dropped.slice(0, Math.max(0, room)).map(async (file, i) => {
      try {
        if (classifyFile(file) === "text") {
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
            d.canvas.push(placedNote(note.id, { x: at.x + i * 24, y: at.y + i * 24 }, d.canvas.length))
          })
          saveCanvas()

          return
        }

        if (classifyFile(file) === "refused") return void setError(refusalMessage([file.name]))

        await place()
        let media: Media

        try {
          const prepared = await prepareForUpload(file, signal)
          media = await api.upload(prepared.blob, prepared.video ?? undefined)
          remember(media.id, prepared.frame)
        } finally {
          release()
        }

        if (!signal.aborted) placeItem(media, at, i)
      } catch (e) {
        if (!signal.aborted) setError(messageOf(e))
      }
    }))
  }

  const moveItem = (index: number, x: number, y: number) =>
    setDraft((d) => moveCanvasItem(d.canvas, index, x, y))

  const removeItem = (index: number) => {
    setDraft((d) => void (d.canvas = withoutCanvasItem(d.canvas, index)))
    saveCanvas()
  }

  /** The strip's new files land to the right of everything already on the canvas. */
  const addToStrip = (dropped: ReadonlyArray<File>) => {
    const bounds = boundsOf(draft.canvas)
    void addFiles(dropped, "canvas", { x: (bounds ? bounds.x + bounds.width + 24 : 0) + DROP_BOX.width / 2, y: (bounds?.y ?? 0) + DROP_BOX.height / 2 })
  }

  const inPost = (assetId: string) => draft.media.some((m) => m.assetId === assetId)

  const togglePost = (assetId: string) => {
    if (!inPost(assetId)) return void addToPost(assetId)
    setDraft((d) => void d.media.splice(d.media.findIndex((m) => m.assetId === assetId), 1))
  }

  const editNote = (id: string, text: string) => setDraft((d) => {
    const index = d.notes.findIndex((note) => note.id === id)
    const note = d.notes[index]

    if (note) d.notes.splice(index, 1, { ...note, text })
  })

  const attachNote = (id: string) => setDraft((d) => { if (!d.attachedNotes.includes(id)) d.attachedNotes.push(id) })

  const toggleNote = (noteId: string) => setDraft((d) => {
    d.attachedNotes = d.attachedNotes.includes(noteId) ? d.attachedNotes.filter((id) => id !== noteId) : [...d.attachedNotes, noteId]
  })

  const removeNote = (id: string) => setDraft((d) => void (d.attachedNotes = d.attachedNotes.filter((noteId) => noteId !== id)))

  const moveNote = (id: string, by: number) => setDraft((d) => {
    const index = d.attachedNotes.indexOf(id)
    const [note] = d.attachedNotes.splice(index, 1)

    if (note) d.attachedNotes.splice(Math.max(0, Math.min(d.attachedNotes.length, index + by)), 0, note)
  })

  return { editNote, attachNote, toggleNote, removeNote, moveNote, pickInput, generate, edit, retry, discard, settle, addFiles, addToPost, retryDescribe, move, moveItem, removeItem, addToStrip, inPost, togglePost, placeOnCanvas, placeNoteOnCanvas }
}
