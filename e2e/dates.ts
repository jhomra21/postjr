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

/** A future time in this Monday-to-Sunday week: tomorrow at 10:00, or on a Sunday today at 23:00 (yesterday would be in the past, which a schedule refuses or sends at once). */
export const laterThisWeek = () => (new Date().getDay() === 0 ? dayStart(0) + 23 * 3_600_000 : dayStart(1) + 10 * 3_600_000)

/** The UTC time of a local date and time such as "2030-06-01T09:30". */
export const local = (value: string) => new Date(value).getTime()
