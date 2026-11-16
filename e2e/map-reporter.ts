import { appendFileSync } from "node:fs"
import { resolve } from "node:path"
import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter"

export default class MapReporter implements Reporter {
  onTestEnd(test: TestCase, result: TestResult) {
    const runId = process.env.E2E_MAP_RUN_ID

    if (!runId || result.status === "skipped") return

    const spec = test.location.file.split(/[\\/]/).at(-1)

    if (spec) appendFileSync(resolve(import.meta.dirname, "results", `map-specs-${runId}-reporter.jsonl`), `${JSON.stringify(spec)}\n`)
  }
}
