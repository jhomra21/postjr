/**
 * The meter logs the first 110 characters of each statement, which EXPLAIN cannot run. The scale test loads this file
 * into the local `alchemy dev` process (BUN_OPTIONS=--preload) so the bundled copy of the meter logs the whole text and
 * the number of rows returned. No file in the repo changes; a meter that no longer matches fails the build.
 */
import { plugin } from "bun"
import { readFileSync } from "node:fs"

const REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  [".slice(0, 110), rr:", ", returned: Number(meta.returned), rr:"],
  ["noteQuery(sql, result.meta, false)", "noteQuery(sql, { ...result.meta, returned: result.results.length }, false)"],
  ["noteQuery(sql, meta, false)", "noteQuery(sql, { ...meta, returned: results.length }, false)"],
  ["result.meta, true))", "{ ...result.meta, returned: result.results.length }, true))"],
]

const fullSql = {
  name: "scale:full-sql",
  transform(code: string, id: string) {
    if (!/apps[\\/]worker[\\/]src[\\/]meter\.ts$/.test(id)) return null

    const changed = REPLACEMENTS.reduce((text, [from, to]) => {
      if (!text.includes(from)) throw new Error(`scale test: meter.ts no longer contains ${JSON.stringify(from)}`)

      return text.replaceAll(from, to)
    }, code)

    return { code: changed, map: null }
  },
}

Object.assign(globalThis, { __scaleFullSql: fullSql })

plugin({
  name: "scale:alchemy-bundler",
  setup: (build) => {
    build.onLoad({ filter: /alchemy[\\/](src|lib)[\\/]Bundle[\\/]Bundle\.(ts|js)$/ }, ({ path }) => {
      const source = readFileSync(path, "utf8")
      const hook = "await builtInPlugins(extra),"

      if (!source.includes(hook)) throw new Error("scale test: Alchemy's bundler changed; update e2e/cost/full-sql.preload.ts")

      return { contents: source.replaceAll(hook, `${hook} globalThis.__scaleFullSql,`), loader: path.endsWith(".ts") ? "ts" : "js" }
    })
  },
})
