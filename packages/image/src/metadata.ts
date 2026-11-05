/** Byte-only privacy edits. Callers own the bytes; pixels, samples and offsets never move. */
type Edit = { start: number; end: number; value?: number }
const text = (b: Uint8Array, start: number, end: number) => new TextDecoder("latin1").decode(b.subarray(start, end))
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const location = /gps|location|latitude|longitude|geotag|©xyz|loci/i
const apply = (b: Uint8Array, edits: Edit[]) => {
  for (const e of edits) b.fill(e.value ?? 0, e.start, e.end)
}

const tiff = (b: Uint8Array, start: number, end: number, edits: Edit[]) => {
  if (text(b, start, start + 6) === "Exif\0\0") start += 6
  const d = view(b)
  const little = text(b, start, start + 2) === "II"
  if (!little && text(b, start, start + 2) !== "MM") return
  const bounds = (p: number, n: number) => {
    if (p < start || p + n > end) throw new Error("Invalid TIFF offset")
  }
  const u16 = (p: number) => { bounds(p, 2); return d.getUint16(p, little) }
  const u32 = (p: number) => { bounds(p, 4); return d.getUint32(p, little) }
  if (u16(start + 2) !== 42) return
  const visited = new Set<number>()
  const sizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]
  const walk = (offset: number, gps = false) => {
    if (!offset || visited.has(offset)) return
    visited.add(offset)
    const p = start + offset
    const count = u16(p)
    bounds(p, 2 + count * 12 + 4)
    for (let i = 0; i < count; i++) {
      const entry = p + 2 + i * 12
      const tag = u16(entry)
      if (gps) {
        const size = (sizes[u16(entry + 2)] ?? 0) * u32(entry + 4)
        if (size > 4) {
          const value = start + u32(entry + 8)
          bounds(value, size)
          edits.push({ start: value, end: value + size })
        }
        edits.push({ start: entry, end: entry + 12 })
      } else if (tag === 0x8825) {
        walk(u32(entry + 8), true)
        edits.push({ start: entry, end: entry + 2, value: 255 }, { start: entry + 4, end: entry + 12 })
      } else if (tag === 0x8769 || tag === 0xa005) walk(u32(entry + 8))
    }
    if (gps) edits.push({ start: p, end: p + 2 + count * 12 + 4 })
    else walk(u32(p + 2 + count * 12))
  }
  walk(u32(start + 4))
}

const crc32 = (b: Uint8Array, start: number, end: number) => {
  let crc = 0xffffffff
  for (let i = start; i < end; i++) {
    crc ^= b[i]!
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

const imageEdits = (b: Uint8Array, mime: string) => {
  const edits: Edit[] = []
  const checksums: number[] = []
  const removals: Array<{ start: number; end: number }> = []
  const d = view(b)
  const exif = (start: number, end: number) => tiff(b, start, end, edits)
  const blank = (start: number, end: number) => edits.push({ start, end, value: 32 })
  if (mime === "image/jpeg") {
    if (d.getUint16(0) !== 0xffd8) return { edits, checksums, removals }
    let p = 2
    while (p + 4 <= b.length && b[p] === 255) {
      const marker = b[p + 1]!
      if (marker === 0xda || marker === 0xd9) break
      if (marker === 255) { p++; continue }
      const end = p + 2 + d.getUint16(p + 2)
      if (end > b.length || end <= p + 3) throw new Error("Invalid JPEG segment")
      if (marker === 0xe1) {
        if (text(b, p + 4, p + 10) === "Exif\0\0") exif(p + 4, end)
        else if (text(b, p + 4, p + 33).startsWith("http://ns.adobe.com/")) blank(p + 4, end)
      }
      p = end
    }
  } else if (mime === "image/png" || mime === "image/webp") {
    const png = mime === "image/png"
    if (png ? text(b, 1, 8) !== "PNG\r\n\x1a\n" || b[0] !== 137 : text(b, 0, 4) !== "RIFF" || text(b, 8, 12) !== "WEBP") return { edits, checksums, removals }
    let p = png ? 8 : 12
    while (p + 8 <= b.length) {
      const size = d.getUint32(p + (png ? 0 : 4), !png)
      const type = text(b, p + (png ? 4 : 0), p + (png ? 8 : 4))
      const start = p + 8
      const end = start + size
      if (end + (png ? 4 : size % 2) > b.length) throw new Error("Invalid image chunk")
      const before = edits.length
      if (type === "eXIf" || type === "EXIF") exif(start, end)
      if (type === "XMP ") {
        for (const [i, value] of [74, 85, 78, 75].entries()) edits.push({ start: p + i, end: p + i + 1, value })
        if (text(b, 12, 16) === "VP8X") edits.push({ start: 20, end: 21, value: b[20]! & ~4 })
        blank(start, end)
      }
      if (png && ["iTXt", "tEXt", "zTXt"].includes(type)) {
        // Drop compressed text too, without inflating it or checksumming megabytes of discarded metadata.
        removals.push({ start: p, end: end + 4 })
      }
      if (png && edits.length > before) checksums.push(p)
      p = end + (png ? 4 : size % 2)
    }
  } else if (mime === "image/gif") {
    if (!["GIF87a", "GIF89a"].includes(text(b, 0, 6))) return { edits, checksums, removals }
    // Application extensions are sub-block chains; image data is never interpreted as metadata.
    let p = 13
    if (b[10]! & 128) p += 3 * (1 << ((b[10]! & 7) + 1))
    while (p < b.length && b[p] !== 0x3b) {
      const kind = b[p++]!
      let xmp = false
      if (kind === 0x21) {
        const label = b[p++]!
        xmp = label === 0xff && text(b, p + 1, p + 12) === "XMP DataXMP"
      } else if (kind === 0x2c) {
        const packed = b[p + 8]!
        p += 9
        if (packed & 128) p += 3 * (1 << ((packed & 7) + 1))
        p++
      } else throw new Error("Invalid GIF block")
      while (p < b.length) {
        const size = b[p++]!
        if (!size) break
        if (p + size > b.length) throw new Error("Invalid GIF sub-block")
        if (xmp) blank(p, p + size)
        p += size
      }
    }
  }
  return { edits, checksums, removals }
}

/** Mutates caller-owned bytes; PNG text removal returns a shorter view. Malformed metadata stays unchanged. */
export const stripImageLocation = <B extends ArrayBufferLike>(bytes: Uint8Array<B>, mime: string): Uint8Array<B> => {
  try {
    const { edits, checksums, removals } = imageEdits(bytes, mime)
    apply(bytes, edits)
    const d = view(bytes)
    for (const p of checksums) {
      const end = p + 8 + d.getUint32(p)
      d.setUint32(end, crc32(bytes, p + 4, end))
    }
    if (removals.length) {
      let read = 0
      let written = 0
      for (const removal of removals) {
        bytes.copyWithin(written, read, removal.start)
        written += removal.start - read
        read = removal.end
      }
      bytes.copyWithin(written, read)
      return bytes.subarray(0, written + bytes.length - read)
    }
  } catch { /* Keep malformed media usable wherever the existing validator accepts it. */ }
  return bytes
}

const XMP_UUID = "be7acfcb97a942e89c71999491e3afac"
const box = (b: Uint8Array, p: number, end: number) => {
  if (p + 8 > end) throw new Error("Truncated video box")
  const d = view(b)
  const short = d.getUint32(p)
  const header = short === 1 ? 16 : 8
  if (p + header > end) throw new Error("Truncated video size")
  const size = short === 1 ? Number(d.getBigUint64(p + 8)) : short === 0 ? end - p : short
  if (!Number.isSafeInteger(size) || size < header) throw new Error("Invalid video size")
  return { size, header, type: text(b, p + 4, p + 8) }
}

const metaStart = (b: Uint8Array, start: number, end: number) =>
  start + 4 <= end && view(b).getUint32(start) === 0 ? start + 4 : start

const locationKeys = (b: Uint8Array, start: number, end: number) => {
  const d = view(b)
  for (let p = metaStart(b, start, end); p < end;) {
    const { size, header, type } = box(b, p, end)
    const next = p + size
    if (next > end) throw new Error("Truncated metadata box")
    if (type === "keys") {
      let key = p + header + 8
      if (key > next) throw new Error("Truncated metadata keys")
      const count = d.getUint32(key - 4)
      for (let i = 0; i < count; i++) {
        if (key + 8 > next) throw new Error("Truncated metadata key")
        const length = d.getUint32(key)
        if (length < 8 || key + length > next) throw new Error("Invalid metadata key")
        if (location.test(text(b, key + 8, key + length))) return true
        key += length
      }
    }
    p = next
  }
  return false
}

const videoEdits = (b: Uint8Array, start = 0, end = b.length, depth = 0): Edit[] => {
  if (depth > 32) throw new Error("Video nesting limit")
  const edits: Edit[] = []
  for (let p = start; p < end;) {
    const { size, header, type } = box(b, p, end)
    const next = p + size
    if (next > end) throw new Error("Truncated video metadata")
    const payload = p + header
    const uuid = type === "uuid" && Array.from(b.subarray(payload, payload + 16), (v) => v.toString(16).padStart(2, "0")).join("") === XMP_UUID
    if (type === "©xyz" || type === "loci" || uuid || (type === "meta" && locationKeys(b, payload, next))) {
      // Keep box lengths, chunk offsets and playback tables exactly as recorded.
      edits.push({ start: p + 4, end: p + 8 }, { start: payload, end: next })
    } else if (["moov", "trak", "mdia", "minf", "stbl", "udta", "meta", "ilst"].includes(type)) {
      edits.push(...videoEdits(b, type === "meta" ? metaStart(b, payload, next) : payload, next, depth + 1))
    }
    p = next
  }
  return edits
}

const cleanVideo = (b: Uint8Array) => {
  const edits = videoEdits(b)
  for (let i = 0; i < edits.length; i += 2) {
    const type = edits[i]!
    b.set([102, 114, 101, 101], type.start)
    const payload = edits[i + 1]!
    b.fill(0, payload.start, payload.end)
  }
}

/** For a browser encoder that already owns the complete buffer; avoids copying it through a stream. */
export const stripVideoLocationBytes = <T extends Uint8Array>(bytes: T): T => {
  try { cleanVideo(bytes) } catch { console.warn("Location stripping skipped malformed video metadata.") }
  return bytes
}

/** Bounded metadata buffering; mdat slices pass through without copying. Total length never changes. */
export const stripVideoLocation = (maxMetadataBytes = 16 * 1024 * 1024): TransformStream<Uint8Array, Uint8Array> => {
  const header = new Uint8Array(16)
  let used = 0
  let wanted = 8
  let remaining = 0
  let metadata: Uint8Array | undefined
  let filled = 0
  let passthrough = false
  let eofMetadata: Uint8Array[] | undefined
  let eofSize = 0
  let warned = false
  const warn = () => {
    if (!warned) console.warn("Location stripping skipped malformed or oversized video metadata.")
    warned = true
  }
  return new TransformStream({
    transform(chunk, controller) {
      let p = 0
      while (p < chunk.length) {
        if (passthrough) { controller.enqueue(chunk.subarray(p)); return }
        if (eofMetadata) {
          const part = chunk.subarray(p)
          eofSize += part.length
          if (eofSize > maxMetadataBytes) {
            warn()
            for (const buffered of eofMetadata) controller.enqueue(buffered)
            controller.enqueue(part)
            eofMetadata = undefined
            passthrough = true
          } else eofMetadata.push(part)
          return
        }
        if (remaining > 0) {
          const n = Math.min(remaining, chunk.length - p)
          const part = chunk.subarray(p, p + n)
          if (metadata) { metadata.set(part, filled); filled += n }
          else controller.enqueue(part)
          remaining -= n
          p += n
          if (!remaining && metadata) {
            try { cleanVideo(metadata) } catch { warn() }
            controller.enqueue(metadata)
            metadata = undefined
          }
          continue
        }
        const n = Math.min(wanted - used, chunk.length - p)
        header.set(chunk.subarray(p, p + n), used)
        used += n
        p += n
        if (used < wanted) continue
        if (wanted === 8 && view(header).getUint32(0) === 1) { wanted = 16; continue }
        try {
          // A zero-size box extends to EOF. Non-metadata boxes need no buffering.
          const zero = view(header).getUint32(0) === 0
          const { size, type } = box(header, 0, used)
          const inspect = ["moov", "meta", "udta", "uuid", "©xyz", "loci"].includes(type)
          if (zero) {
            if (inspect) {
              eofMetadata = [header.slice(0, used)]
              eofSize = used
            } else {
              controller.enqueue(header.slice(0, used))
              passthrough = true
            }
          } else {
            remaining = size - used
            if (inspect && size <= maxMetadataBytes) {
              metadata = new Uint8Array(size)
              metadata.set(header.subarray(0, used))
              filled = used
              if (!remaining) { cleanVideo(metadata); controller.enqueue(metadata); metadata = undefined }
            } else {
              if (inspect) warn()
              controller.enqueue(header.slice(0, used))
            }
          }
        } catch {
          warn()
          controller.enqueue(header.slice(0, used))
          passthrough = true
        }
        used = 0
        wanted = 8
      }
    },
    flush(controller) {
      if (eofMetadata) {
        const buffered = new Uint8Array(eofSize)
        let p = 0
        for (const part of eofMetadata) { buffered.set(part, p); p += part.length }
        try { cleanVideo(buffered) } catch { warn() }
        controller.enqueue(buffered)
      }
      if (metadata) { warn(); controller.enqueue(metadata.subarray(0, filled)) }
      if (used) { warn(); controller.enqueue(header.subarray(0, used)) }
      if (remaining) warn()
    },
  })
}

/** Conservative assertion helper: textual metadata removed as a privacy precaution also counts. */
export const hasLocation = (bytes: Uint8Array, mime: string): boolean => {
  try {
    if (mime.startsWith("video/")) return videoEdits(bytes).length > 0
    const copy = stripImageLocation(new Uint8Array(bytes), mime)
    return copy.length !== bytes.length || copy.some((value, i) => value !== bytes[i])
  } catch { return false }
}
