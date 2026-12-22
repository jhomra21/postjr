/**
 * What one workspace may do (docs/research/abuse-limits-plan.md). They bound the database, the money spent per post and
 * file, and the mail sent. The Worker reads them through apps/worker/src/limits.ts, which lets local test runs lower them;
 * the stack reads them for the two rate-limit bindings. A file of its own so the stack imports no schema code.
 */
export const ABUSE = {
  /** Requests a minute from one workspace, and the part of them that are not GET or HEAD. */
  requestsPerMinute: 600,
  writesPerMinute: 240,
  /** Posts created (drafts and scheduled alike) in 24 hours. */
  postsPerDay: 300,
  postsPerDayNoPlan: 25,
  /** Scheduled publications waiting to go out. */
  postsWaiting: 3_000,
  uploadsPerDay: 500,
  uploadBytesPerDay: 5_000_000_000,
  uploadBytesPerDayNoPlan: 250_000_000,
  apiKeys: 25,
  /** Per caller address. */
  signUpsPerHour: 5,
  mailsPerHour: 5,
  /** X posts across all of a workspace's X accounts in 24 hours, and the same while its plan is a trial. */
  xPerDay: 100,
  xPerDayTrial: 20,
  /** YouTube Shorts across all of a workspace's YouTube channels in 24 hours, and the same during a trial: PostJr's one Google project has 5,100 uploads a day for every workspace, granted until June 2027 (docs/networks/youtube.md). */
  youtubePerDay: 50,
  youtubePerDayTrial: 10,
  /** Pins across all of a workspace's Pinterest accounts in 24 hours, and the same during a trial: PostJr's one Pinterest app has 300 write calls a day for every workspace until Pinterest approves Standard access. */
  pinterestPerDay: 20,
  pinterestPerDayTrial: 5,
} as const
