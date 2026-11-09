const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const

const clock = (value: string) => {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(value.trim())

  if (!match) return null
  let hour = Number(match[1])
  const minute = Number(match[2] ?? 0)
  const meridiem = match[3]?.toLowerCase()

  if (minute > 59 || hour > (meridiem ? 12 : 23) || hour < 0 || (meridiem && hour === 0)) return null

  if (meridiem) hour = (hour % 12) + (meridiem === "pm" ? 12 : 0)

  return { hour, minute }
}

export const parseWhen = (input: string, now = new Date()): { readonly at: number; readonly label: string } | { readonly error: string } => {
  const value = input.trim()
  let date = new Date(now)
  let timeText = value
  let explicitDay = false
  const explicit = /^(\d{4})-(\d{2})-(\d{2})\s+(.+)$/.exec(value)

  if (explicit) {
    date = new Date(Number(explicit[1]), Number(explicit[2]) - 1, Number(explicit[3]))

    if (date.getFullYear() !== Number(explicit[1]) || date.getMonth() !== Number(explicit[2]) - 1 || date.getDate() !== Number(explicit[3])) return { error: "That date is not valid." }
    timeText = explicit[4]!
  } else {
    const parts = /^([a-z]+)(?:\s+(.+))?$/i.exec(value)

    if (parts && ["today", "tomorrow", ...weekdays].includes(parts[1]!.toLowerCase())) {
      explicitDay = true
      const word = parts[1]!.toLowerCase()

      if (word === "tomorrow") date.setDate(date.getDate() + 1)
      else if (weekdays.some((day) => day === word)) {
        const target = weekdays.findIndex((day) => day === word)
        const distance = (target - date.getDay() + 7) % 7 || 7
        date.setDate(date.getDate() + distance)
      }

      timeText = parts[2] ?? "9:00"
    }
  }

  const parsed = clock(timeText)

  if (!parsed) return { error: "Use a time such as 9am, 17:00, tomorrow 9am, or YYYY-MM-DD HH:MM." }
  date.setHours(parsed.hour, parsed.minute, 0, 0)

  if (date.getTime() <= now.getTime()) {
    if (explicit || explicitDay) return { error: "That time has already passed." }
    date.setDate(date.getDate() + 1)
  }

  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date)
  const day = new Intl.DateTimeFormat(undefined, { day: "numeric" }).format(date)
  const month = new Intl.DateTimeFormat(undefined, { month: "short" }).format(date)
  const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date)
  const label = `${weekday} ${day} ${month}, ${time}`

  return { at: date.getTime(), label }
}
