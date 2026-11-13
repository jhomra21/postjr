export const PASSWORD_ITERATIONS = 600_000

export const isPasswordKey = (value: string): boolean => value.length === 43 && !/[^A-Za-z0-9_-]/.test(value)

export const derivePasswordKey = async (password: string, email: string, origin: string): Promise<string> => {
  const utf8 = new TextEncoder()
  // A derived salt is unique per user and instance, without a round trip or account enumeration.
  // "j-post/password/v1" is a frozen identifier from before the PostJr rename: changing it changes every derived key and locks everyone out.
  const salt = await crypto.subtle.digest("SHA-256", utf8.encode(`j-post/password/v1\u0000${origin}\u0000${email.trim().toLowerCase()}`))
  const key = await crypto.subtle.importKey("raw", utf8.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"])
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PASSWORD_ITERATIONS }, key, 256)

  return btoa(String.fromCharCode(...new Uint8Array(bits))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}
