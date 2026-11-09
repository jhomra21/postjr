/**
 * A stored R2 file as a response. With a Range request (R2 already read just
 * that range) it answers 206 with content-range; otherwise the whole file.
 * Bytes stream straight from R2 and are never read in JavaScript.
 */
export const objectResponse = (object: R2ObjectBody, file: { readonly mime: string; readonly bytes: number }, ranged: boolean, cacheControl: string) => {
  const headers = new Headers({ "content-type": file.mime, "accept-ranges": "bytes", "cache-control": cacheControl })
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined

  if (!ranged || !range) return new Response(object.body, { headers })
  const start = range.suffix !== undefined ? file.bytes - range.suffix : (range.offset ?? 0)
  const length = range.suffix ?? range.length ?? file.bytes - start
  headers.set("content-range", `bytes ${start}-${start + length - 1}/${file.bytes}`)

  return new Response(object.body, { status: 206, headers })
}
