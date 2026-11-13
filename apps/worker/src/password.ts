import { isPasswordKey } from "@postjr/domain/password"
import { APIError } from "better-auth/api"

export const invalidPasswordKey = () => new APIError("BAD_REQUEST", {
  code: "PASSWORD_KEY_REQUIRED",
  message: "Derive the password key with PostJr's browser or shared derivePasswordKey helper before sending it.",
})

export const passwordHasher = (secret: string) => {
  const utf8 = new TextEncoder()
  // betterAuthFor runs once per isolate. Import lazily so schema generation needs no crypto work,
  // then reuse this non-extractable pepper key for every request in that isolate.
  let pepper: Promise<CryptoKey> | undefined

  // The HKDF info "j-post password pepper v1" is a frozen identifier from before the PostJr rename: changing it invalidates every stored password hash.
  const pepperKey = () => pepper ??= crypto.subtle.importKey("raw", utf8.encode(secret), "HKDF", false, ["deriveKey"])
    .then((key) => crypto.subtle.deriveKey({
      name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: utf8.encode("j-post password pepper v1"),
    }, key, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]))

  const hash = async (password: string) => {
    if (!isPasswordKey(password)) throw invalidPasswordKey()
    const digest = await crypto.subtle.sign("HMAC", await pepperKey(), utf8.encode(password))

    return "jp1$" + btoa(String.fromCharCode(...new Uint8Array(digest))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
  }

  const verify = async ({ hash: stored, password }: { hash: string; password: string }) => {
    if (!stored.startsWith("jp1$") || !isPasswordKey(stored.slice(4)) || !isPasswordKey(password)) return false
    const expected = await hash(password)
    // Workerd's native constant-time comparison needs no nodejs_compat flag.
    // SAFETY: workerd's SubtleCrypto has timingSafeEqual, as workers-types declares; the DOM lib's SubtleCrypto, which names `crypto.subtle` here, does not.
    const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean }

    return subtle.timingSafeEqual(utf8.encode(expected), utf8.encode(stored))
  }

  return { hash, verify }
}
