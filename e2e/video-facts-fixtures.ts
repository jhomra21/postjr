/**
 * Failure modes: v1 offsets read v0 fields, audio tracks supply dimensions,
 * quarter-turns are ignored, arbitrary matrices swap axes, malformed/oversized
 * moov boxes escape the metadata bound, or 64-bit/EOF headers fail.
 * Synthetic metadata-only containers exercise the API's header probe, not playback.
 */
const atom = (type: string, payload: Buffer, large = false) => {
  const header = Buffer.alloc(large ? 16 : 8)
  header.writeUInt32BE(large ? 1 : header.length + payload.length)
  header.write(type, 4, "latin1")

  if (large) header.writeBigUInt64BE(BigInt(header.length + payload.length), 8)

  return Buffer.concat([header, payload])
}

export const videoFactsFixture = (variant: string) => {
  const v1 = variant === "v1"
  const mvhd = Buffer.alloc(v1 ? 112 : 100)
  mvhd[0] = v1 ? 1 : 0
  const time = v1 ? 20 : 12
  mvhd.writeUInt32BE(1000, time)

  if (v1) mvhd.writeBigUInt64BE(3000n, time + 4)
  else mvhd.writeUInt32BE(3000, time + 4)

  if (variant === "zero-timescale") mvhd.writeUInt32BE(0, time)

  if (variant === "unknown-duration") mvhd.writeUInt32BE(0xffffffff, time + 4)
  const tkhd = Buffer.alloc(v1 ? 96 : 84)
  tkhd[0] = v1 ? 1 : 0
  const matrix = v1 ? 52 : 40
  const turn = new Map([["rotate90", 1], ["rotate270", -1]]).get(variant) ?? 0
  const diagonal = variant === "rotate180" ? -65536 : 65536
  tkhd.writeInt32BE(turn ? 0 : diagonal, matrix)
  tkhd.writeInt32BE(turn * 65536, matrix + 4)
  tkhd.writeInt32BE(-turn * 65536, matrix + 12)
  tkhd.writeInt32BE(turn ? 0 : diagonal, matrix + 16)
  tkhd.writeInt32BE(1 << 30, matrix + 32)
  tkhd.writeUInt32BE(640 * 65536, matrix + 36)
  tkhd.writeUInt32BE(360 * 65536, matrix + 40)

  if (variant === "shear") tkhd.writeInt32BE(65536, matrix + 4)

  if (variant === "bad-version") tkhd[0] = 2

  const track = (handler: string, header: Buffer) => {
    const hdlr = Buffer.alloc(24)
    hdlr.write(handler, 8)

    return atom("trak", Buffer.concat([atom("tkhd", header), atom("mdia", atom("hdlr", hdlr))]))
  }

  const audio = Buffer.from(tkhd)
  audio.writeUInt32BE(0, matrix + 36)
  audio.writeUInt32BE(0, matrix + 40)
  const video = track(variant === "no-video" ? "soun" : "vide", variant === "truncated" ? tkhd.subarray(0, 20) : tkhd)
  const payload = Buffer.concat([atom("mvhd", mvhd), track("soun", audio), video])

  const bounded = variant === "metadata-limit"
    ? Buffer.concat([payload, atom("free", Buffer.alloc(16 * 1024 * 1024 - 16 - payload.length))])
    : payload

  const moov = atom("moov", variant === "oversize" ? Buffer.alloc(16 * 1024 * 1024) : bounded, variant === "large")

  if (variant === "eof") moov.writeUInt32BE(0)
  const ftyp = atom("ftyp", Buffer.from("isom\0\0\0\0"))

  return Buffer.concat([ftyp, moov])
}
