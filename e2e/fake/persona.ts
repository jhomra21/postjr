import { Schema } from "effect"

/** A real-looking profile for one fake handle, so screenshots show names and avatars like a connected network would. */
export const SentPersona = Schema.Struct({
  handle: Schema.String,
  displayName: Schema.String,
  avatar: Schema.Boolean,
  rejection: Schema.optional(Schema.String),
})

export type Persona = Omit<typeof SentPersona.Type, "handle">

const SKIN = ["#f1c9a5", "#d9a27a", "#b97a56", "#8d5a3b"]
const SHIRT = ["#2f5d8a", "#8a2f4b", "#2f8a6a", "#7a5cc0", "#c0792f"]
const BACKDROP = ["#cfe3f1", "#f3dcc8", "#d8ecd6", "#e6d9f2", "#f6e7a8"]

const pick = <T>(list: ReadonlyArray<T>, seed: number, salt: number) => list[(seed >>> salt) % list.length]!

/** A deterministic portrait: head and shoulders on a colour, chosen from the handle. */
export const avatar = (handle: string, personas: ReadonlyMap<string, Persona>) => {
  if (!personas.get(handle)?.avatar) return new Response(null, { status: 404 })
  let seed = 0

  for (const ch of handle) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) >>> 0

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="${pick(BACKDROP, seed, 0)}"/>`
    + `<ellipse cx="48" cy="100" rx="34" ry="30" fill="${pick(SHIRT, seed, 3)}"/>`
    + `<rect x="42" y="56" width="12" height="14" fill="${pick(SKIN, seed, 5)}"/>`
    + `<ellipse cx="48" cy="42" rx="16" ry="19" fill="${pick(SKIN, seed, 5)}"/>`
    + `<path d="M30 40 C28 18 68 14 66 40 C62 28 38 26 30 40Z" fill="#2b2118"/></svg>`

  return new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "no-store" } })
}
