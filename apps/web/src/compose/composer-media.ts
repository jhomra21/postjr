import { MAX_CANVAS_ITEMS, MAX_NOTE_CHARS, MAX_NOTE_NAME, MAX_NOTES, type Media, type Note } from "@postjr/domain/api"
import { ulid } from "ulid"
import { api, messageOf } from "../api.ts"
import { boundsOf } from "../canvas/camera.ts"
import { pickMedia, type Picked, type Prepared } from "../components/MediaEditor.tsx"
import { cropFor, type CropPreset } from "../media/crop.ts"
import { describeFrame, prepareImage } from "../media/image.ts"
import type { Draft } from "./draft.ts"
import { type DraftMedia, toDraft } from "./draft.ts"
import { moveCanvasItem, placedMedia, placedNote, withoutCanvasItem } from "./canvas-items.ts"
import { classifyFile, prepareForUpload, refusalMessage } from "./intake.ts"

/** The room a freshly dropped canvas item fits, in world pixels: 160 tall is 96px on screen at the first view, the size of the post's attachment tile. */
const DROP_BOX = { width: 320, height: 160 } as const

/** Attachment and canvas intake share the session's stores and save boundary. */
export const createComposerMedia = (deps: {
  draft: Draft
  setDraft: (update: (draft: Draft) => void) => void
  files: Record<string, Media>
  setFiles: (update: (files: Record<string, Media>) => void) => void
  setError: (message: string | null) => string | null
  picked: () => Picked | null
  setPicked: (picked: Picked | null) => void
  full: () => boolean
  maxMedia: () => number
  /** The attachments an attach, move or removal works on now: an account's own media while its tab has some, else the post's. */
  listOf: (draft: Draft) => Array<DraftMedia>
  signal: AbortSignal
  saveCanvas: () => void
  /** The attachment whose tools are open, and the way to open another: a re-crop swaps the asset under it. */
  altOpen: () => string | null
  setAltOpen: (assetId: string | null) => void
}) => {
  const { draft, setDraft, files, setFiles, setError, picked, setPicked, full, maxMedia, listOf, signal, saveCanvas, altOpen, setAltOpen } = deps
  /** The picture as chosen, by the asset made from it, so a crop starts from the whole frame and not from an earlier crop. */
  const originals = new Map<string, { readonly file: File; readonly width: number; readonly height: number }>()
  /** Every attachment the draft holds, the post's and each account's own. */
  const everyMedia = (d: Draft) => [...d.media, ...Object.values(d.mediaOverrides).flat()]

  /** Why one more attachment cannot join the post now, or null. */
  const refusal = (video: boolean) => {
    if (full()) return picked() ? "Finish the attachment you are editing first." : `This post takes at most ${maxMedia()} attachments.`

    if (video ? listOf(draft).length > 0 : listOf(draft).some((m) => m.kind === "video")) return "Every supported network takes one video on its own. Remove the attached media to add this file."

    return null
  }

  const pickFile = async (file: File | undefined) => {
    if (!file) return

    if (classifyFile(file) === "text") return void attachNotes([file])
    setError(null)

    if (classifyFile(file) === "refused") {
      setError(refusalMessage([file.name]))

      return
    }

    const refused = refusal(file.type.startsWith("video/"))

    if (refused) {
      setError(refused)

      return
    }

    try {
      const chosen = await pickMedia(file)

      // A video asks for its trim first; a picture is attached as it is, and its crop is one of the tools on its thumbnail.
      if (chosen.kind === "video") return setPicked(chosen)
      const image = await prepareImage(file, null)
      await attach({ ...image, video: null, caption: chosen.caption, frame: await describeFrame(image.blob) }, { file, width: chosen.width, height: chosen.height })
    } catch (e) {
      setError(messageOf(e))
    }
  }

  /** Replaces a picture by a crop of the file it came from; its alt text stays, since the picture is the same. */
  const crop = async (assetId: string, preset: CropPreset) => {
    const source = originals.get(assetId)

    if (!source) return
    setError(null)

    try {
      const image = await prepareImage(source.file, cropFor(source.width, source.height, preset))
      const media = await api.upload(image.blob)
      remember(media.id, await describeFrame(image.blob))
      originals.set(media.id, source)
      setDraft((d) => {
        const list = listOf(d)
        const at = list.findIndex((m) => m.assetId === assetId)

        if (at >= 0) list[at] = toDraft(media, list[at]!.alt)
      })
      setFiles((f) => void (f[media.id] = media))

      if (altOpen() === assetId) setAltOpen(media.id)
    } catch (e) {
      setError(messageOf(e))
    }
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

  const pickInput = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])]
    // Cleared so picking the same file again still fires change.
    input.value = ""

    if (files.length > 1) return addFiles(files, "post")

    return pickFile(files[0])
  }

  const addFiles = async (files: ReadonlyArray<File>, target: "post" | "canvas", at?: { x: number; y: number }) => {
    if (target === "canvas") return addToCanvas(files, at ?? { x: 0, y: 0 })

    const notes = files.filter((file) => classifyFile(file) === "text")

    if (notes.length) await attachNotes(notes)
    const media = files.filter((file) => classifyFile(file) !== "text")
    const invalid = media.filter((file) => classifyFile(file) === "refused")

    if (invalid.length) setError(refusalMessage(invalid.map((file) => file.name)))
    const accepted = media.filter((file) => !invalid.includes(file))

    if (accepted.length === 1) return pickFile(accepted[0])

    for (const file of accepted) {
      const refused = refusal(file.type.startsWith("video/"))

      if (refused) { setError(`${file.name}: ${refused}`); continue }

      try {
        await attach(await prepareForUpload(file, signal))
      } catch (e) { setError(messageOf(e)) }
    }
  }

  /** The small JPEG the browser made of each upload, so the model reads it without the server resizing the stored file. */
  const frames = new Map<string, Blob>()

  const remember = (assetId: string, frame: Blob | null) => {
    if (frame) frames.set(assetId, frame)
  }

  /** Asks for alt text and fills it in unless the owner wrote some first. */
  const describe = async (assetId: string) => {
    let alt: string | null = null

    try {
      alt = (await api.describe(assetId, frames.get(assetId), navigator.language)).alt
    } catch {
      alt = null
    }

    setDraft((d) => {
      const item = everyMedia(d).find((m) => m.assetId === assetId)

      if (!item) return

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

  const attach = async (prepared: Prepared, source?: { readonly file: File; readonly width: number; readonly height: number }) => {
    const media = await api.upload(prepared.blob, prepared.video ?? undefined)
    remember(media.id, prepared.frame)

    if (source) originals.set(media.id, source)
    const initialAlt = prepared.caption ?? ""
    const canDescribe = !prepared.video || prepared.frame !== null
    setDraft((d) => {
      const list = listOf(d)

      if (!list.some((m) => m.assetId === media.id)) list.push({ ...toDraft(media, initialAlt), describing: !initialAlt && canDescribe })
    })
    setFiles((f) => void (f[media.id] = media))
    setPicked(null)

    if (!initialAlt && canDescribe) await describe(media.id)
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

    if (canDescribe) await describe(assetId)
  }

  const move = (index: number, by: number) =>
    setDraft((d) => {
      const list = listOf(d)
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

        const prepared = await prepareForUpload(file, signal)
        const media = await api.upload(prepared.blob, prepared.video ?? undefined)
        remember(media.id, prepared.frame)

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

  return { editNote, attachNote, toggleNote, removeNote, moveNote, pickInput, attach, crop, canCrop: (assetId: string) => originals.has(assetId), addFiles, addToPost, retryDescribe, move, moveItem, removeItem, addToStrip, inPost, togglePost, placeOnCanvas, placeNoteOnCanvas }
}
