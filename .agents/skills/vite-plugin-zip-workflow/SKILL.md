---
name: vite-plugin-zip-workflow
description: >-
  Project-specific development, documentation, verification, and OIDC release
  conventions for Ssis53/vite-plugin-zip (npm package vite-plugin-zip-file).
  Use alongside dev-cr-release-flow whenever working on bugs, features, PRs,
  or releases in this repository.
---

# vite-plugin-zip Project Conventions

Use this skill together with `dev-cr-release-flow` whenever working in
`Ssis53/vite-plugin-zip`.

## Documentation & Traceability (`docs/`)

Follow [docs/README.md](../../../docs/README.md):

- **Medium / large tasks (features, refactors, multi-file changes)**:
  - Create or update `docs/tasks/<NN>-<slug>.md` (Research / Plan / Execution /
    Test & Review).
  - Update the task table in `docs/README.md` and sync checkboxes in `docs/TODO.md`.
- **Small targeted bug fixes**:
  - Append a concise entry (date, issue/PR, root cause, fix, test) to the
    consolidated log `docs/tasks/small-fixes.md` (create it on first use) rather
    than creating a separate task file for every small fix.
  - Update `docs/TODO.md` if tracked, and record root cause + verification in
    the PR description.
- Update root `README.md` (both English and Chinese sections) whenever
  user-facing options, defaults, or failure behaviors change.

## Compatibility & Build Guardrails

- Supported matrix: `node >= 20`, `vite >= 2.0.0`, `rollup >= 2.78.0`,
  Windows + Linux, ESM (`lib/index.mjs`) + CJS (`lib/index.cjs`), and TypeScript
  `Bundler` / `Node16` ESM / `Node16` CJS with `skipLibCheck: false`.
- Keep all Rollup/Vite plugin hooks as plain functions (no Rollup 3+ object
  hooks) while `peerDependencies` includes Vite 2/3.
- `lib/` is tracked in git; always rebuild via `npm test` (which runs
  `npm run build-plugin`) and verify zero drift before pushing.

## Required Local Verification Before Pushing

```bash
npm run typecheck
npm test
git diff --exit-code lib/
npm pack --dry-run
```

Confirm `npm pack --dry-run` contains ONLY the 7 expected package files
(`LICENSE`, `README.md`, `package.json`, `lib/index.mjs`, `lib/index.cjs`,
`lib/index.d.ts`, `lib/index.d.cts`) — never `docs/`, `test/`, `.github/`, or
`.agents/`.

## Release Pipeline (OIDC Trusted Publishing)

- Workflow: `.github/workflows/release.yml`, triggered strictly on
  `release: [published]`.
- Tag `vX.Y.Z` MUST exactly match `package.json` `"version": "X.Y.Z"`.
- Pure version-bump `release/vX.Y.Z` PRs (no code/feature changes) skip subagent
  CR and rely on green CI + local checks.
- Default manual-release behavior: merge the fix PR into `master` without
  bumping version so multiple fixes can be batched into a later release PR;
  auto-release and `--draft` release remain selectable up front in Step 1 or
  during a standalone batch release.
- Auth: npm Trusted Publishing (OIDC) bound to `Ssis53/vite-plugin-zip` +
  `release.yml` (Node 24, `id-token: write`, no `NPM_TOKEN`, automatic SLSA
  provenance).
- Note: npm may take 1–3 minutes of async processing after
  `+ vite-plugin-zip-file@X.Y.Z` before `registry.npmjs.org` reflects the new
  `latest` tag.
