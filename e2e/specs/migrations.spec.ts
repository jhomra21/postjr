/**
 * Failure mode covered: a migration that passes on the empty database every
 * e2e run starts from, but fails on an instance that already has data.
 */
import { expect, test } from "@playwright/test"
import { execFileSync } from "node:child_process"

test("migrations apply on top of existing publications and attempts", () => {
  const output = execFileSync("bun", ["check-migrations.ts"], { cwd: `${import.meta.dirname}/..`, encoding: "utf8" })
  expect(output).toContain("migrations keep existing data intact")
})
