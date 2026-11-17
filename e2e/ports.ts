/**
 * Every port the suite listens on, in one place. E2E_PORT_SHIFT moves them all, so two checkouts can run the suite at once:
 * `E2E_PORT_SHIFT=200 bun run e2e`.
 *
 * For worker `index` (at most 9 workers, so index 0–8):
 * - main stack: Worker `8800 + SHIFT + index`, fake network `4320 + SHIFT + index`, its SMTP server 200 above that.
 * - auxiliary instances (instance.ts): `8900 + SHIFT + index * 10 + slot`, slot 0–9.
 * One run occupies Worker ports [8800 + SHIFT, 8990 + SHIFT). Two runs need shifts at least 200 apart.
 */
export const PORT_SHIFT = Number(process.env.E2E_PORT_SHIFT ?? 0)

export const MAX_WORKERS = 9

export const workerPorts = (index: number) => ({ worker: 8800 + PORT_SHIFT + index, provider: 4320 + PORT_SHIFT + index })

export const auxiliaryPort = (index: number, slot: number) => 8900 + PORT_SHIFT + index * 10 + slot

/** The fake network's SMTP server listens this far above its HTTP port. */
export const smtpPort = (providerPort: number) => providerPort + 200

/** Names a worker's files, and the results folders of a run, so two runs from one checkout (different shifts) keep separate state. */
export const shiftSuffix = PORT_SHIFT ? `-s${PORT_SHIFT}` : ""

export const workerTag = (index: number) => (PORT_SHIFT ? `s${PORT_SHIFT}-${index}` : `${index}`)
