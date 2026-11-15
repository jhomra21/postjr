/**
 * Every FAKE_* setting the Worker reads for the e2e fake network, with the value a local instance gets when the shell sets none.
 * It is the one list: start-worker.ts builds the stack's environment from it, and prod-guard.spec.ts checks each name is refused on
 * prod. A setting added to the Worker belongs here; one left out reaches a stack that must start as production does.
 *
 * With the fake network cleared (FAKE_PROVIDER_URL set to ""), no default applies: the stack starts as production does, and alchemy
 * refuses any setting that is still set. A value the shell sets itself always wins, so a test can plant one to see it refused.
 * FAKE_LIMITS is not here: it follows the same rule but its default is the suite's own table (start-worker.ts).
 */
export const FAKE_SETTING_DEFAULTS = {
  FAKE_PROVIDER_URL: "http://127.0.0.1:4311",
  FAKE_PROVIDER_TIMEOUT_MS: "6000",
  // Only the restart test sets it.
  FAKE_CHANNEL_LEASE_MS: "",
  // The first look at a copy whose answer was lost waits RECONCILE_SETTLE_MS (5 minutes) in production.
  FAKE_RECONCILE_MS: "1000",
  // Only publish-machine.spec.ts sets it.
  FAKE_UNCONFIRMED_PATIENCE_MS: "",
  // Only background-machines.spec.ts sets it.
  FAKE_ALARM_RETRY_MS: "",
  // Only the cost harness (e2e/cost) sets it.
  FAKE_METER: "",
} as const

export const FAKE_SETTING_NAMES = Object.keys(FAKE_SETTING_DEFAULTS)

/** The settings for one instance's environment, from the shell's `env`. */
export const fakeSettings = (env: NodeJS.ProcessEnv): Record<string, string> => {
  const fakeNetwork = env.FAKE_PROVIDER_URL !== ""

  return Object.fromEntries(
    Object.entries(FAKE_SETTING_DEFAULTS).map(([name, fallback]) => [name, env[name] ?? (fakeNetwork ? fallback : "")]),
  )
}
