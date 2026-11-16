/** Local-date arithmetic for the specs that schedule against the browser's calendar day. */

export const HOUR = 3_600_000
export const DAY = 86_400_000

const pad = (n: number) => String(n).padStart(2, "0")

export const dateKey = (ms: number) => {
  const d = new Date(ms)

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Local midnight of the day `days` after today. */
export const dayStart = (days: number) => {
  const d = new Date()

  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

/** Local midnight of a day in this Monday-to-Sunday week other than today: tomorrow, or yesterday on a Sunday. */
export const dayInThisWeek = () => dayStart(new Date().getDay() === 0 ? -1 : 1)

/** The UTC time of a local date and time such as "2030-06-01T09:30". */
export const local = (value: string) => new Date(value).getTime()
