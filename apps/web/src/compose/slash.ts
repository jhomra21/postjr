export type SlashCommand = "to" | "group" | "now" | "schedule" | "draft" | "attach" | "note" | "copy" | "reply" | "image"

export const commands: ReadonlyArray<{ command: SlashCommand; label: string }> = [
  { command: "to", label: "/to account" },
  { command: "group", label: "/group name" },
  { command: "now", label: "/now" },
  { command: "schedule", label: "/schedule when" },
  { command: "draft", label: "/draft" },
  { command: "attach", label: "/attach" },
  { command: "note", label: "/note" },
  { command: "copy", label: "/copy account" },
  { command: "reply", label: "/reply" },
  { command: "image", label: "/image description" },
]

const otherCommands = commands.flatMap(({ command }) => (command === "image" ? [] : [command]))

/** Words that open /image; a typed start of one does too, unless it also starts another command ("g" stays /group). */
const IMAGE_WORDS = ["image", "generate"]

const resolve = (word: string) =>
  word !== "" && IMAGE_WORDS.some((name) => name.startsWith(word)) && !otherCommands.some((name) => name.startsWith(word)) ? "image" : word

export const slashAt = (value: string, caret: number) => {
  const before = value.slice(0, caret)
  const match = /(^|\s)\/([^\n]*)$/.exec(before)

  if (!match) return null
  const start = before.length - match[0].length + match[1]!.length
  const token = match[2]!.toLowerCase()
  const [word = "", ...query] = token.split(/\s+/)

  // The words after the command as typed: /image takes free text, so its case and spacing are kept.
  return { start, end: caret, token, command: resolve(word), query: query.join(" "), argument: match[2]!.replace(/^\S*\s*/, "").trim() }
}

export const isSlashCommand = (value: string): value is SlashCommand => commands.some((item) => item.command === value)

export const matches = (text: string, query: string) => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
