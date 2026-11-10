import { Invalid, TooLarge } from "@j-post/domain/api"
import { Effect } from "effect"
import { MAX_IMAGE_BYTES, readImageBody, storeImage } from "./media.ts"
import { storeVideo } from "./video-upload.ts"

export type UploadBody = Pick<Request, "headers" | "body"> & { readonly prefix?: ReadonlyArray<Uint8Array> }

/** Only a routing hint; the Images binding or video container probe still validates the file. */
const signature = (b: Uint8Array) => {
  const text = new TextDecoder("latin1").decode(b)

  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg"

  if (b[0] === 0x89 && text.slice(1, 8) === "PNG\r\n\x1a\n") return "image/png"

  if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) return "image/gif"

  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp"

  if (text.slice(4, 8) === "ftyp") return text.slice(8, 12) === "qt  " ? "video/quicktime" : "video/mp4"

  if (new Set(["moov", "wide", "free", "skip", "mdat"]).has(text.slice(4, 8))) return "video/quicktime"

  return undefined
}

/** Read only a prefix, then give it back with the unread stream. No tee (and no hidden second buffer). */
const peek = async (body: ReadableStream<Uint8Array> | null) => {
  const reader = body?.getReader()
  const prefix = new Uint8Array(16)
  const chunks: Array<Uint8Array> = []
  let size = 0

  try {
    while (reader && size < prefix.length) {
      const next = await reader.read()

      if (next.done) break
      chunks.push(next.value)
      const take = Math.min(prefix.length - size, next.value.length)
      prefix.set(next.value.subarray(0, take), size)
      size += take
    }
  } catch (cause) {
    await reader?.cancel().catch(() => {})
    throw cause
  }

  reader?.releaseLock()

  return { mime: signature(prefix.subarray(0, size)), body, prefix: chunks }
}

/** Images are already buffered and byte-counted in JavaScript, unlike the native video pipe. */
const imageBody = (input: { body: ReadableStream<Uint8Array> | null; prefix: ReadonlyArray<Uint8Array> }) => {
  const reader = input.body?.getReader()
  let index = 0

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index < input.prefix.length) {
        controller.enqueue(input.prefix[index++]!)

        return
      }

      const next = await reader?.read()

      if (!next || next.done) { reader?.releaseLock(); controller.close() }
      else controller.enqueue(next.value)
    },
    cancel: (reason) => reader?.cancel(reason),
  })
}

/** Both sources use this one byte-based image/video decision and the same storage functions. */
export const storeUpload = (workspaceId: string, source: UploadBody, remote?: { url: string; signal: AbortSignal }) =>
  Effect.gen(function* () {
    // Preserve raw upload's early refusal, before reading a body the client may still be writing.
    if (!remote && !source.headers.get("content-type")?.startsWith("video/") && Number(source.headers.get("content-length")) > MAX_IMAGE_BYTES) {
      return yield* new TooLarge({ message: "Images must be 20 MB or smaller." })
    }

    const input = yield* Effect.tryPromise({
      try: () => peek(source.body),
      catch: () => new Invalid({ message: remote ? `Could not fetch media from ${new URL(remote.url).hostname}.` : "Could not read the upload." }),
    })

    const headers = new Headers(source.headers)

    if (remote && !input.mime) {
      yield* Effect.promise(async () => { await input.body?.cancel() })

      return yield* new Invalid({ message: `J-Post can attach images, GIFs and videos. ${remote.url} is none of these.` })
    }

    if (input.mime?.startsWith("video/") || (!remote && headers.get("content-type")?.startsWith("video/"))) {
      if (remote) headers.set("content-type", input.mime!)

      return yield* storeVideo(workspaceId, { body: input.body, prefix: input.prefix, headers }, remote?.signal)
    }

    if (Number(headers.get("content-length")) > MAX_IMAGE_BYTES) {
      yield* Effect.promise(async () => { await input.body?.cancel() })

      return yield* new TooLarge({ message: "Images must be 20 MB or smaller." })
    }

    return yield* storeImage(workspaceId, yield* readImageBody({ body: imageBody(input) }))
  })
