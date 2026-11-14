/** Prints each JS file of the web build with its raw and gzip size: `bun tools/bundle-size.ts [dir]`. */
import { readdirSync, readFileSync } from "node:fs"
import { gzipSync } from "node:zlib"

const dir = process.argv[2] ?? "apps/web/dist/assets"
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`
let raw = 0
let packed = 0

for (const name of readdirSync(dir).filter((file) => file.endsWith(".js")).toSorted()) {
  const bytes = readFileSync(`${dir}/${name}`)
  const gzip = gzipSync(bytes).byteLength
  raw += bytes.byteLength
  packed += gzip
  console.log(`${name.padEnd(48)} ${kb(bytes.byteLength).padStart(10)} ${kb(gzip).padStart(10)} gzip`)
}

console.log(`${"total".padEnd(48)} ${kb(raw).padStart(10)} ${kb(packed).padStart(10)} gzip`)
