# Dependabot: two open alerts since 12-16 — `vite` 8.3.5 (critical, #42) and `semver` < 7.8.6 (medium, #41); not fixable from the cloud sandbox

> ✅ **RESOLVED 12-18 (Claude Code, attended, from the laptop).** `dfb7b1e`: `vite` 8.3.8 pinned as a devDependency (rolldown 1.2.19), every `semver` 7.x → 7.8.6, resolved with `--before=2026-12-11` (7-day rule). The Dependabot API read #41 and #42 **fixed** after the push; production audit job green. Live on production with the `9610811` deploy (READY, read 9:16 AM PT; `dfb7b1e` itself failed only on the unrelated `4bce9c8` test-type error).

Filed by a claude.ai cloud chat (Trevor on mobile) on 2026-12-18 8:01 AM PT, after `git push` printed "GitHub found 2 vulnerabilities on the default branch (1 critical, 1 moderate)". Nothing was changed for this item; `package-lock.json` is as it was.

## 1. What is open (read from the Dependabot API, 12-18 8:00 AM PT)

- **#42 `vite`, critical, dev scope, transitive (through `vitest` 4.1.12).** "Network-exposed development server permits remote code execution." Vulnerable `>= 8.3.0, < 8.3.7`; the lockfile holds **8.3.5**. Alert created 12-16.
- **#41 `semver`, medium, runtime scope, transitive.** ReDoS in range parsing. Vulnerable `>= 7.0.0, < 7.8.6`. The lockfile holds 7.8.5 under `sharp` (the one runtime copy) and under `make-dir`, and 7.7.4 under `is-bun-module` and `@typescript-eslint/typescript-estree` (all three dev). The top-level `semver` 6.3.1 is outside the range. Alert created 12-16.
- No ledger entry, inbox filing or handoff names either alert (grep of `docs/overnight` and the 12-1x handoffs for `vite` / `Dependabot #41|#42`).

## 2. Exposure, as far as it was checked

- RPC does not run a Vite dev server: `vite` is here only as vitest's bundler (tests and the coverage gates). The advisory is about a dev server reachable from the network. So nothing in production serves this code; the exposure is a developer or CI machine running vitest's server on a non-loopback interface. Checked 12-18 8:01 AM PT: no `vitest*.config.*` sets a `host` or `api:` key, there is no `vite.config.*`, and neither `package.json` nor any workflow runs `vitest --ui`, `--api` or `vite dev` — so nothing here starts a network-exposed Vite server.
- `semver` under `sharp` is in the runtime tree (image code), but `sharp` calls it on its own fixed version strings at load, not on user input. Not verified beyond reading the dependency path.

## 3. Why this was not shipped from here

- `npm update vite semver` (with and without `--package-lock-only`) dies in this sandbox with `Cannot read properties of null (reading 'edgesOut')` (npm 10.9.9, node 22.23.5; the project pins node 24.x).
- A hand edit of the two lock entries, as on 12-05 for `cross-spawn`, is not enough for vite: **8.3.7 needs `rolldown ~1.2.18` and `postcss ^8.5.32`**; the lockfile holds rolldown 1.2.16. That is rolldown plus its per-platform binary entries, which wants a real `npm install` on node 24 and then `npm ci` clean.
- The whole-tree `tsc` and the full preflight do not finish in this sandbox, so a dependency change could not be checked the way the 12-05 bump was (`npm ci`, `npm ls`, `npm run preflight` 5 of 5).

## 4. Suggested fix (Claude Code on Trevor's box, node 24)

1. `npm update vite semver`, keep ONLY the entries that belong to the two packages and to rolldown / postcss if vite pulls them (12-05 note: a plain install also stripped six `libc` fields — npm-version noise, do not keep).
2. `npm ci` clean; `npm ls vite semver` shows vite ≥ 8.3.7 and no `semver` 7.x below 7.8.6.
3. `npm run preflight` and both coverage gates (vite is what runs them).
4. One code push (the lockfile changes, so Vercel rebuilds). Revert: revert that commit.

## 5. Exit

Both alerts read `fixed` in the Dependabot API, and the push banner no longer prints a vulnerability count.
