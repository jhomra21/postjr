/**
 * Failure modes: fixture rewrites invalidate stco offsets, omit track metadata,
 * or fail to exercise tail-moov and 64-bit headers. Use only the synthetic clip.
 */
import { readFileSync } from "node:fs"

const atom = (type: string, payload: Buffer, large = false) => {
  const header = Buffer.alloc(large ? 16 : 8)
  header.writeUInt32BE(large ? 1 : header.length + payload.length)
  header.write(type, 4, "latin1")

  if (large) header.writeBigUInt64BE(BigInt(header.length + payload.length), 8)

  return Buffer.concat([header, payload])
}

const parts = (b: Buffer) => {
  const result: Array<{ type: string; bytes: Buffer }> = []

  for (let p = 0; p < b.length;) {
    const size = b.readUInt32BE(p)
    result.push({ type: b.toString("latin1", p + 4, p + 8), bytes: b.subarray(p, p + size) })
    p += size
  }

  return result
}

const metadata = () => {
  const coordinates = Buffer.from("+48.8584+002.2945/")
  const key = atom("mdta", Buffer.from("com.apple.quicktime.location.ISO6709"))
  const count = Buffer.alloc(8)
  count.writeUInt32BE(1, 4)
  const keys = atom("keys", Buffer.concat([count, key]))
  const meta = atom("meta", Buffer.concat([Buffer.alloc(4), keys, atom("ilst", atom("\0\0\0\x01", atom("data", Buffer.concat([Buffer.alloc(8), coordinates]))))]))
  const uuid = atom("uuid", Buffer.concat([Buffer.from("be7acfcb97a942e89c71999491e3afac", "hex"), Buffer.from('<exif:GPSLatitude>48.8584</exif:GPSLatitude>')]))
  const udta = atom("udta", Buffer.concat([atom("©xyz", coordinates), atom("loci", coordinates), meta, uuid]))

  return { udta, meta, uuid }
}

const addTrackMetadata = (moov: Buffer) => atom("moov", Buffer.concat(parts(moov.subarray(8)).map(({ type, bytes }) =>
  type === "trak" ? atom("trak", Buffer.concat([bytes.subarray(8), metadata().udta, metadata().meta])) : bytes,
)))

const shiftOffsets = (b: Buffer, delta: number) => {
  for (const { type, bytes } of parts(b)) {
    if (["moov", "trak", "mdia", "minf", "stbl"].includes(type)) shiftOffsets(bytes.subarray(8), delta)

    if (type === "stco") {
      for (let i = 0; i < bytes.readUInt32BE(12); i++) {
        const p = 16 + 4 * i
        bytes.writeUInt32BE(bytes.readUInt32BE(p) + delta, p)
      }
    }
  }
}

export const locationVideo = (variant: "tail" | "large" | "©xyz" | "loci") => {
  if (variant === "©xyz" || variant === "loci") {
    return Buffer.concat([
      readFileSync(new URL("fixtures/clip.mp4", import.meta.url)),
      atom(variant, Buffer.from("+48.8584+002.2945/")),
    ])
  }

  const input = readFileSync(new URL("fixtures/location.mp4", import.meta.url))
  const top = parts(input)
  const original = top.find((p) => p.type === "moov")!.bytes
  const moov = addTrackMetadata(original)
  const extras = metadata()

  if (variant === "tail") {
    shiftOffsets(moov, -original.length)
    const bytes = Buffer.concat([...top.filter((p) => p.type !== "moov").map((p) => p.bytes), moov, extras.udta, extras.meta, extras.uuid])
    // The final XMP UUID extends to EOF instead of declaring a length.
    bytes.writeUInt32BE(0, bytes.length - extras.uuid.length)

    return bytes
  }

  // Place the 64-bit moov header across a 64 KiB boundary.
  const padding = atom("free", Buffer.alloc(65533 - top[0]!.bytes.length - 8))
  shiftOffsets(moov, moov.length + 8 + padding.length - original.length)

  return Buffer.concat(top.flatMap((p) => p.type === "moov" ? [padding, atom("moov", moov.subarray(8), true)] : [p.bytes]).concat([extras.udta, extras.meta, extras.uuid]))
}
