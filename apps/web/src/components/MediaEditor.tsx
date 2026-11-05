import { IMAGE_MIME_TYPES } from "@j-post/domain/networks"
import { readImageCaption } from "@j-post/image/metadata"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { VideoFacts } from "../api.ts"
import { CROP_PRESETS, cropFor, type CropPreset } from "../media/crop.ts"
import { prepareImage, probeImage } from "../media/image.ts"
import { prepareVideo, probeVideo, videoFrame, type VideoProbe } from "../media/video.ts"

/** A file picked in the composer, with what the editor needs to know about its source. */
export type Picked =
  | { readonly kind: "image"; readonly file: File; readonly width: number; readonly height: number; readonly caption: string | null }
  | ({ readonly kind: "video"; readonly file: File } & VideoProbe)

/** A processed file, ready for upload. The API reads an image's facts from the file itself. */
export interface Prepared {
  readonly blob: Blob
  readonly video: VideoFacts | null
  readonly caption: string | null
  readonly frame: Blob | null
}

export const pickMedia = async (file: File): Promise<Picked> => {
  if (file.type.startsWith("video/")) return { kind: "video", file, ...(await probeVideo(file)) }
  // Chrome and Firefox cannot decode HEIC, the iPhone's default photo format; a dropped HEIC file would only get the browser's decode error.
  if (!IMAGE_MIME_TYPES.has(file.type)) {
    throw new Error("Use a JPEG, PNG, WebP or GIF image. Export an iPhone HEIC photo as JPEG first, or set Settings, Camera, Formats to Most Compatible.")
  }
  return { kind: "image", file, ...(await probeImage(file)), caption: readImageCaption(new Uint8Array(await file.arrayBuffer()), file.type) }
}

const percent = (part: number, whole: number) => `${(part / whole) * 100}%`

/**
 * Crops and trims one picked file, processes it in the browser, then hands it
 * to onUse (which uploads it). Mount one per pick: it reads `picked` once.
 */
export const MediaEditor = (props: { picked: Picked; onUse: (prepared: Prepared) => Promise<void>; onDiscard: () => void }) => {
  const url = createMemo(() => {
    const href = URL.createObjectURL(props.picked.file)
    onCleanup(() => URL.revokeObjectURL(href))
    return href
  })
  const video = () => (props.picked.kind === "video" ? props.picked : null)
  const seconds = () => (video()?.durationMs ?? 0) / 1000
  const editable = () => video()?.canDecode ?? true

  const [preset, setPreset] = createSignal<CropPreset>("original")
  const [start, setStart] = createSignal(0)
  const [end, setEnd] = createSignal(() => seconds())
  const crop = () => cropFor(props.picked.width, props.picked.height, preset())
  const trim = () => (start() > 0 || end() < seconds() ? { start: start(), end: end() } : undefined)
  // Negated so an empty field (NaN) fails too.
  const trimError = () =>
    video() && !(start() >= 0 && end() > start() && end() <= seconds())
      ? `Trim start must be before trim end, and trim end at most ${seconds()} seconds.`
      : null

  /** Non-null while processing; Cancel aborts it. */
  const [processing, setProcessing] = createSignal<AbortController | null>(null)
  const [status, setStatus] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)

  /** Leaving the composer mid-way stops the work, so nothing is encoded or uploaded for a page that is gone. */
  let active: AbortController | undefined
  onCleanup(() => active?.abort())

  const use = async () => {
    const picked = props.picked
    const controller = (active = new AbortController())
    setProcessing(controller)
    setError(null)
    setStatus(`Processing ${picked.kind}…`)
    try {
      const prepared: Prepared =
        picked.kind === "image"
          ? { blob: (await prepareImage(picked.file, crop())).blob, video: null, caption: picked.caption, frame: null }
          : await prepareVideo(
              picked.file,
              { trim: trim(), crop: crop() ?? undefined },
              (fraction) => setStatus(`Processing video… ${Math.round(fraction * 100)}%`),
              controller.signal,
            ).then(async ({ blob, ...video }) => ({ blob, video, caption: null, frame: picked.canDecode ? await videoFrame(picked.file) : null }))
      controller.signal.throwIfAborted()
      setProcessing(null)
      setStatus("Uploading…")
      await props.onUse(prepared)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e))
    } finally {
      setProcessing(null)
      setStatus(null)
    }
  }

  return (
    <div class="card space-y-3 p-3" data-testid="media-editor">
      <div class="relative mx-auto w-fit max-w-full overflow-hidden rounded bg-stone-900">
        <Show
          when={video()}
          fallback={<img src={url()} alt="" class="block max-h-80 max-w-full" />}
        >
          {/* The media fragment previews the trim; it updates as the fields change. */}
          <video src={`${url()}${trimError() ? "" : `#t=${start()},${end()}`}`} controls preload="metadata" class="block max-h-80 max-w-full" />
        </Show>
        <Show when={crop()}>
          {(c) => (
            <div
              class="pointer-events-none absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
              style={{
                left: percent(c().left, props.picked.width),
                top: percent(c().top, props.picked.height),
                width: percent(c().width, props.picked.width),
                height: percent(c().height, props.picked.height),
              }}
            />
          )}
        </Show>
      </div>

      <Show when={!editable()}>
        <p class="text-sm text-stone-600">This browser cannot decode this video's format, so it cannot crop or trim it. You can still post it unedited.</p>
      </Show>

      <div class="grid gap-3 sm:grid-cols-3">
        <div>
          <label class="label" for="media-crop">Crop</label>
          <select
            id="media-crop"
            class="input"
            value={preset()}
            disabled={status() !== null || !editable()}
            onChange={(e) => setPreset(e.currentTarget.value as CropPreset)}
          >
            <For each={CROP_PRESETS}>{(p) => <option value={p.id}>{p.label}</option>}</For>
          </select>
        </div>
        <Show when={video()}>
          <div>
            <label class="label" for="media-trim-start">Trim start (seconds)</label>
            <input
              id="media-trim-start"
              class="input"
              type="number"
              min="0"
              max={seconds()}
              step="0.1"
              value={start()}
              disabled={status() !== null || !editable()}
              onInput={(e) => setStart(e.currentTarget.valueAsNumber)}
            />
          </div>
          <div>
            <label class="label" for="media-trim-end">Trim end (seconds)</label>
            <input
              id="media-trim-end"
              class="input"
              type="number"
              min="0"
              max={seconds()}
              step="0.1"
              value={end()}
              disabled={status() !== null || !editable()}
              onInput={(e) => setEnd(e.currentTarget.valueAsNumber)}
            />
          </div>
        </Show>
      </div>

      <Show when={trimError() ?? error()}>{(message) => <p class="text-sm text-red-700" role="alert">{message()}</p>}</Show>

      <div class="flex items-center gap-2">
        <button class="btn-primary" type="button" disabled={status() !== null || trimError() !== null} onClick={() => void use()}>
          {props.picked.kind === "video" ? "Use video" : "Use image"}
        </button>
        <Show
          when={processing()}
          fallback={
            <button class="btn-secondary" type="button" disabled={status() !== null} onClick={() => props.onDiscard()}>
              Discard
            </button>
          }
        >
          {(controller) => (
            <button class="btn-secondary" type="button" onClick={() => controller().abort()}>
              Cancel
            </button>
          )}
        </Show>
        <Show when={status()}>{(text) => <p class="text-sm text-stone-600" role="status">{text()}</p>}</Show>
      </div>
    </div>
  )
}
