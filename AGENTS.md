# Engineering instructions

## Implementation

Use Bun for package management and scripts. Prefer one straightforward module over a new framework or service. Use Solid 2 for web UI, Effect for service lifecycle and errors, and Alchemy 2 for cloud deployment definitions. Pin prerelease dependency versions and review upgrades.

One API serves browser, CLI, and future agent clients. Publishing must run without any UI open. Do not put provider tokens into browser storage or copy Postiz AGPL source into J-Post.

Do not add unit tests after implementation. For complex behavior, run full end-to-end tests that verify the API, scheduler, persistence and publication adapter together. Keep screenshots and machine-readable publication receipts so checks are repeatable. Before an isolated test, list the possible failure modes first.

Use the unslop writing rules: https://github.com/cursor/plugins/blob/main/pstack/skills/unslop/SKILL.md

## Reference codebases

Use these projects to understand patterns and tradeoffs, not as templates to copy.

- OpenCode v2: `anomalyco/opencode`. Package/domain ownership, service boundaries, command design, Solid app architecture.
- Pi: `earendil-works/pi`. Small composable blocks and direct code.
- Diffusion Studio: `diffusionstudio/editor`, plus authorized `monorepo-new` when available. Editor/media/application separation.
- DialKit: `joshpuckett/dialkit`. Fine-grained controls and reactive editing.
- Solid Primitives: `solidjs-community/solid-primitives`. Lifecycle, storage, and browser behavior.
- OpenTUI: `anomalyco/opentui`. Explicit command/result contracts and cleanup.
- Postiz: `gitroomhq/postiz-app`. Public behavioral reference for scheduling and provider integration. Check AGPL restrictions before reusing any code.
