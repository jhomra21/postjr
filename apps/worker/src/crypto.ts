import { Effect, Predicate } from "effect"
import { env } from "./env.ts"

/**
 * Provider credentials are encrypted with AES-256-GCM. The stored value is
 * version (1 byte) | key id (4 bytes) | IV (12 bytes) | ciphertext and tag.
 * The additional data binds a ciphertext to its workspace, row and field, so a
 * value copied to another row does not decrypt.
 *
 * The key id is the first 4 bytes of the key's SHA-256; values sealed before
 * that carry 1. While J_POST_MASTER_KEY_PREVIOUS is set, values the previous
 * key sealed still open, and rotation.ts re-seals the long-lived ones.
 */
const VERSION = 1

interface Key {
  readonly id: number
  readonly key: CryptoKey
}

const importKey = async (base64: string, name: string): Promise<Key> => {
  const raw = fromBase64(base64)

  if (raw.length !== 32) throw new Error(`${name} must be 32 bytes, base64-encoded.`)
  const digest = await crypto.subtle.digest("SHA-256", raw)

  return { id: new DataView(digest).getUint32(0), key: await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]) }
}

let current: Promise<Key> | undefined
const currentKey = () => (current ??= importKey(env.J_POST_MASTER_KEY ?? "", "J_POST_MASTER_KEY"))

/** Kept apart from the current key, so a mistyped previous key breaks only values that need it. */
let previous: Promise<Key | null> | undefined

const previousKey = () =>
  (previous ??= env.J_POST_MASTER_KEY_PREVIOUS ? importKey(env.J_POST_MASTER_KEY_PREVIOUS, "J_POST_MASTER_KEY_PREVIOUS") : Promise.resolve(null))

const aad = (scope: ReadonlyArray<string>) => new TextEncoder().encode(scope.join("|"))

export const encrypt = (plaintext: string, scope: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    const key = await currentKey()
    const iv = crypto.getRandomValues(new Uint8Array(12))

    const sealed = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(scope) }, key.key, new TextEncoder().encode(plaintext)),
    )

    const out = new Uint8Array(5 + 12 + sealed.length)
    new DataView(out.buffer).setUint8(0, VERSION)
    new DataView(out.buffer).setUint32(1, key.id)
    out.set(iv, 5)
    out.set(sealed, 17)

    return out
  })

export const decrypt = (blob: ArrayBuffer | Uint8Array | ReadonlyArray<number>, scope: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob)

    if (bytes[0] !== VERSION) throw new Error(`Unknown credential format ${bytes[0]}`)
    const id = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1)

    const open = (key: Key | null) =>
      key ? crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(5, 17), additionalData: aad(scope) }, key.key, bytes.slice(17)).catch(() => null) : null

    const viaCurrent = async () => open(await currentKey())
    // A previous key that does not import counts as absent here; the daily run reports it.
    const viaPrevious = async () => open(await previousKey().catch(() => null))
    // The key the id names first; a value from before hashed ids (1) tries both.
    const plain = id === (await currentKey()).id ? ((await viaCurrent()) ?? (await viaPrevious())) : ((await viaPrevious()) ?? (await viaCurrent()))

    if (plain) return new TextDecoder().decode(plain)
    throw new Error("A stored secret opens with neither J_POST_MASTER_KEY nor J_POST_MASTER_KEY_PREVIOUS.")
  })

/**
 * The current key's id as the 4 bytes stored after the version, and whether a
 * rotation is under way. Fails when J_POST_MASTER_KEY_PREVIOUS is set but is
 * not a key, so the daily run reports it.
 */
export const keyStatus = Effect.tryPromise(async () => {
  const [key, old] = await Promise.all([currentKey(), previousKey()])
  const id = new Uint8Array(4)
  new DataView(id.buffer).setUint32(0, key.id)

  return { currentId: id, rotating: old !== null }
})

export const sha256Hex = async (data: string | Uint8Array<ArrayBuffer>) => {
  const digest = await crypto.subtle.digest("SHA-256", Predicate.isString(data) ? new TextEncoder().encode(data) : data)

  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

/** HMAC-SHA256 of `message` under the UTF-8 bytes of `secret`, as lowercase hex. */
export const hmacSha256Hex = async (secret: string, message: string) => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])

  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)))].map((b) => b.toString(16).padStart(2, "0")).join("")
}

export const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

export const fromBase64url = (text: string) => fromBase64(text.replaceAll("-", "+").replaceAll("_", "/"))

export const randomToken = (bytes: number) => base64url(crypto.getRandomValues(new Uint8Array(bytes)))
