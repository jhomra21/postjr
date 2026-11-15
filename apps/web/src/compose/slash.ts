export type SlashCommand = "to" | "group" | "now" | "schedule" | "draft" | "attach" | "note" | "copy" | "reply"

export const slashAt = (value: string, caret: number) => {
  const before = value.slice(0, caret)
  const match = /(^|\s)\/([^\n]*)$/.exec(before)

  if (!match) return null
  const start = before.length - match[0].length + match[1]!.length
  const token = match[2]!.toLowerCase()
  const [command = "", ...query] = token.split(/\s+/)

  return { start, end: caret, token, command, query: query.join(" ") }
}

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
]

export const isSlashCommand = (value: string): value is SlashCommand => commands.some((item) => item.command === value)

export const matches = (text: string, query: string) => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
