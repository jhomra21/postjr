/**
 * A stored R2 file as a response. With a Range request (R2 already read just
 * that range) it answers 206 with content-range; otherwise the whole file.
 * Bytes stream straight from R2 and are never read in JavaScript.
 */
export const objectResponse = (object: R2ObjectBody, file: { readonly mime: string; readonly bytes: number }, ranged: boolean, cacheControl: string) => {
  const headers = new Headers({ "content-type": file.mime, "accept-ranges": "bytes", "cache-control": cacheControl })
  const range = object.range

  if (!ranged || !range) return new Response(object.body, { headers })
  // The runtime's range object carries every key, so a key's presence says nothing; its value does.
  const suffix = "suffix" in range ? range.suffix : undefined
  const start = suffix !== undefined ? file.bytes - suffix : "offset" in range ? (range.offset ?? 0) : 0
  const length = suffix ?? ("length" in range ? range.length : undefined) ?? file.bytes - start
  headers.set("content-range", `bytes ${start}-${start + length - 1}/${file.bytes}`)

  return new Response(object.body, { status: 206, headers })
}
