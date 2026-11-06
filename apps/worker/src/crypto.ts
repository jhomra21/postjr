import { Effect } from "effect"
import { env } from "./env.ts"

/**
 * Provider credentials are encrypted with AES-256-GCM. The stored value is
 * version (1 byte) | key id (4 bytes) | IV (12 bytes) | ciphertext and tag.
 * The additional data binds a ciphertext to its workspace, row and field, so a
 * value copied to another row does not decrypt.
 */
const VERSION = 1
const KEY_ID = 1

let key: Promise<CryptoKey> | undefined
const masterKey = () =>
  (key ??= (() => {
    const raw = Uint8Array.from(atob(env.J_POST_MASTER_KEY ?? ""), (c) => c.charCodeAt(0))
    if (raw.length !== 32) return Promise.reject(new Error("J_POST_MASTER_KEY must be 32 bytes, base64-encoded."))
    return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"])
  })())

const aad = (scope: ReadonlyArray<string>) => new TextEncoder().encode(scope.join("|"))

export const encrypt = (plaintext: string, scope: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const sealed = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(scope) }, await masterKey(), new TextEncoder().encode(plaintext)),
    )
    const out = new Uint8Array(5 + 12 + sealed.length)
    new DataView(out.buffer).setUint8(0, VERSION)
    new DataView(out.buffer).setUint32(1, KEY_ID)
    out.set(iv, 5)
    out.set(sealed, 17)
    return out
  })

export const decrypt = (blob: ArrayBuffer | Uint8Array | ReadonlyArray<number>, scope: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob as ArrayBuffer | ArrayLike<number>)
    if (bytes[0] !== VERSION) throw new Error(`Unknown credential format ${bytes[0]}`)
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(5, 17), additionalData: aad(scope) },
      await masterKey(),
      bytes.slice(17),
    )
    return new TextDecoder().decode(plain)
  })

export const sha256Hex = async (data: string | Uint8Array<ArrayBuffer>) => {
  const digest = await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

export const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

export const randomToken = (bytes: number) => base64url(crypto.getRandomValues(new Uint8Array(bytes)))
