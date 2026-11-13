# Vendored anti-slop Oxlint plugins

This directory is PostJr's copy of the anti-slop plugins: the generic rules
(`index.ts`) and the Effect rules (`effect/index.ts`). PostJr owns these
files; an update is a reviewed merge, not a replacement.

## Source

- Copied from the `install-anti-slop` skill's bundled assets, directory
  `assets/anti-slop`, with that skill's `scripts/install.mjs`, on 2026-11-08.
- The skill directory on the installing machine (`~/.factory/skills/install-anti-slop`)
  is not a Git checkout and names no upstream repository, commit or version. The
  skill's upstream identity is **unknown**; do not call this tree "latest".
- The pristine snapshot is recoverable: the commit in this repository that added
  `tools/oxlint/anti-slop/` ("Lint: vendor the anti-slop Oxlint plugins and turn
  every rule on") holds the 38 files byte for byte as copied, with no local edit.
  Every file's SHA-256 matched the skill bundle at install time.
- The vendored `padding-line-between-statements` rule under `vendor/eslint-stylistic/`
  has its own provenance record and MIT license next to it (`UPSTREAM.md`, `LICENSE`);
  both travel with any copy of this directory.

## Installed paths

- `tools/oxlint/anti-slop/index.ts`: plugin `anti-slop`, 18 rules.
- `tools/oxlint/anti-slop/effect/index.ts`: plugin `anti-slop-effect`, 5 rules.
- Registered in `.oxlintrc.json` (`jsPlugins`), with every rule at `"error"` and
  Oxlint's native `oxc/no-accumulating-spread` beside `no-reduce-accumulator-copy`.
- `.oxlintrc.json` ignores this directory and the agent tooling directories, so
  the plugin's own source is not linted as application code.

## Dependencies

- `@oxlint/plugins` 1.91.0, pinned exactly through the root catalog to the
  installed `oxlint` 1.91.0; upgrade the two together.
- Lint runs as `effect-tsgo oxlint --type-aware --deny-warnings` (package.json),
  which loads `jsPlugins` from `.oxlintrc.json`.

## Local deviations

None. The rule sources are the skill's, unchanged.

## Known limits

- `anti-slop-effect/no-service-constructor-imports` checks relative imports
  only; a `make*` import through a package alias is not reported.
- The Effect rules read `_tag` syntactically; a tagged union behind an alias or
  a helper is not seen.

## Updating

Follow the skill's `references/update.md`: stage the incoming bundle in a
temporary directory, use the install commit above as the base, and record the
incoming identity here. Verify with `bun run lint` and `bun run typecheck`.
