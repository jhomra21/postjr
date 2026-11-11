/**
 * The three usage profiles the cost harness plays. A "day" is compressed to `windowMs` of real time; everything that
 * depends on how long a tab stays open (pings, session count, how often a tab is there to see an event) is
 * computed from the real figures here, not from the compressed run.
 */
export interface Profile {
  readonly name: "light" | "medium" | "heavy"
  /** Posts a user schedules in a day. Each goes to every one of the user's channels, so publications = posts x channels. */
  readonly posts: number
  readonly channels: number
  /** Minutes the app is open in a day, split over `sessions` openings. */
  readonly tabMinutes: number
  readonly sessions: number
  /** Every n-th post carries a new image (0: none). */
  readonly imageEvery: number
  /** Every n-th image has no embedded caption, so the composer asks the model for alt text when it uploads it (a Workers AI call; the composer sends its own JPEG, so no Images transformation); 0: none. */
  readonly describeEvery: number
  /** An agent calls wait_for_publications for each post until its copies are done. */
  readonly agent: boolean
  /** How long before a post is due its agent starts waiting (a harness assumption about agent behaviour; 0 without an agent). */
  readonly agentLeadMs: number
  /** Real time the compressed day takes. Sized so one run of 100 users takes a few minutes. */
  readonly windowMs: number
}

/** A page view (another page of the app) for every this many minutes the app is open. */
export const MINUTES_PER_PAGE_VIEW = 5

/** A tab sends a ping this often (apps/web/src/events.ts, PING_MS). */
export const PING_MS = 30_000

export const PROFILES: Readonly<Record<Profile["name"], Profile>> = {
  light: { name: "light", posts: 2, channels: 1, tabMinutes: 30, sessions: 2, imageEvery: 0, describeEvery: 0, agent: false, agentLeadMs: 0, windowMs: 120_000 },
  medium: { name: "medium", posts: 5, channels: 2, tabMinutes: 120, sessions: 4, imageEvery: 0, describeEvery: 0, agent: false, agentLeadMs: 0, windowMs: 420_000 },
  heavy: { name: "heavy", posts: 15, channels: 4, tabMinutes: 240, sessions: 6, imageEvery: 3, describeEvery: 2, agent: true, agentLeadMs: 5_000, windowMs: 1_200_000 },
}

export const pageViewsPerSession = (profile: Profile) => Math.round(profile.tabMinutes / MINUTES_PER_PAGE_VIEW / profile.sessions)

/** The share of a real day the app is open: the chance a publication finishes while a tab is there to react. */
export const tabShareOfDay = (profile: Profile) => profile.tabMinutes / (24 * 60)
