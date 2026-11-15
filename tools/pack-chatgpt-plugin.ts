/**
 * Zips plugins/chatgpt into plugins/chatgpt/dist/postjr-chatgpt-plugin.zip, the package the OpenAI plugin portal takes.
 * Usage: bun run plugin:chatgpt
 *
 * The zip has no compression library behind it: each file is deflated with node:zlib and written as a plain zip entry.
 * The package root (plugin.json, mcp.json, skills/, assets/) is the archive root, so there is no wrapping folder.
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { deflateRawSync } from "node:zlib"

const root = join(import.meta.dirname, "..", "plugins", "chatgpt")
const out = join(root, "dist", "postjr-chatgpt-plugin.zip")

/** Files in the package. `dist` holds the output and is left out. */
const files = (dir: string): Array<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)

    if (entry.isDirectory()) return entry.name === "dist" ? [] : files(path)

    return entry.name === "README.md" ? [] : [path]
  })

const u16 = (n: number) => new Uint8Array([n & 255, (n >> 8) & 255])
const u32 = (n: number) => new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255])

// A fixed date keeps the bytes the same for the same files.
const time = u16(0)
const date = u16(((2026 - 1980) << 9) | (1 << 5) | 1)


const locals: Array<Uint8Array> = []
const centrals: Array<Uint8Array> = []
let offset = 0

for (const path of files(root).sort()) {
  const name = new TextEncoder().encode(relative(root, path).split(sep).join("/"))
  const data = readFileSync(path)
  const packed = deflateRawSync(data)
  const crc = Bun.hash.crc32(data)
  const shared = [u16(20), u16(0x0800), u16(8), time, date, u32(crc), u32(packed.length), u32(data.length), u16(name.length), u16(0)]
  const local = new Blob([u32(0x04034b50), ...shared, name, packed])
  const central = new Blob([u32(0x02014b50), u16(20), ...shared, u16(0), u16(0), u16(0), u32(0), u32(offset), name])

  locals.push(new Uint8Array(await local.arrayBuffer()))
  centrals.push(new Uint8Array(await central.arrayBuffer()))
  offset += locals.at(-1)!.length
}

const size = centrals.reduce((sum, c) => sum + c.length, 0)
const end = [u32(0x06054b50), u16(0), u16(0), u16(centrals.length), u16(centrals.length), u32(size), u32(offset), u16(0)]

mkdirSync(join(root, "dist"), { recursive: true })

await Bun.write(out, new Blob([...locals, ...centrals, ...end]))

console.log(`${out}: ${centrals.length} files`)
