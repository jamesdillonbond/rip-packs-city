# Handoff — the footer still says "PRIVACY (UPDATED NOV 20)" four days past its drop date

> **SHIPPED 2026-12-24 by the surface-QA session itself (Trevor: "Fix it yourself").** See the ledger entry "Footer privacy link drops the Nov 20 flag". The rest of this doc is kept as the record.

Written by the weekly surface QA (Cowork scheduled task, cloud), 2026-12-24 ~10:00 AM PT. HEAD when written: `60d8879`.

## Context

The 2026-11-20 privacy change (Resend email open tracking) is flagged in the site footer as `PRIVACY (UPDATED NOV 20)`. The comment beside it says "drop it after 2026-12-20". On 2026-12-24 the live footer still reads `PRIVACY (UPDATED NOV 20)` on every page sampled (served HTML of `/`, `/insights`, `/insights/squeeze`, an edition page, a pack page and a pin page; hydrated DOM of `/insights` in Claude in Chrome). Nothing is broken. It is a dated claim kept past the window it was written for. Nothing was changed for it in this pass: the change is `.tsx` and a test, and this pass does not change route or `.tsx` code.

Claude Code's direct file inspection wins over this doc on any disagreement. Adapt to the actual file shape.

## Item 1 — drop the suffix and re-pin the test

**Files (verified to exist on `60d8879`):**

- `components/SiteFooter.tsx`, line 253 (with the comment on lines 249–252).
- `__tests__/privacy-discloses-email-open-tracking.test.ts`, the last case ("flags the change where the policy promises to…"), line 26.

**Why.** `/privacy` (`app/privacy/page.tsx` line 207) promises a material change "will be flagged on the home page". The footer suffix met that promise for 30 days. The comment set the end date (2026-12-20), and nothing removes the suffix by itself, so it stays until someone edits it. The test pins the suffixed text, so removing the suffix alone turns `main` red.

**Change.**

1. In `components/SiteFooter.tsx`, make the link text `PRIVACY` and replace the 11-20 comment with a dated note that the flag window ran 2026-11-20 → 2026-12-20 and has ended.
2. In the test, re-pin the last case instead of deleting it (CLAUDE.md: a test that pinned a promise is re-pinned when its premise changes, not deleted). Keep the three `/privacy` disclosure cases exactly as they are: the pixel is still on, so the disclosure must stay. Change the last case to assert that the footer link reads plain `PRIVACY` and that the suffix is gone, e.g.
   - `expect(footer).toMatch(/href="\/privacy"[^>]*>PRIVACY</)`
   - `expect(footer).not.toMatch(/UPDATED NOV 20/)`
   and rename it to say that the flag window has ended. Do not make it clock-dependent.
3. Grep for any other copy of the string before pushing: `grep -rn "UPDATED NOV 20" app components lib __tests__ e2e`. On `60d8879` only those two files carry it.

**Verify.** `npx vitest run __tests__/privacy-discloses-email-open-tracking.test.ts` (4 pass), then `npm run preflight`. After the deploy is READY, the served HTML of `/` must contain `>PRIVACY</a>` and no `UPDATED NOV 20`. Read the served HTML, not the hydrated DOM: the footer is on an ISR page, so let one revalidation pass.

**Revert.** Find the commit by its message (suggested: "Footer privacy link drops the Nov 20 flag; its window ended 12-20") and `git revert` it.

**Pacing.** This is a code push. Other sessions deployed many times on 12-24 morning. Read the production deployment list first and take an open slot (one code push an hour; another session's deploy in the last 30 minutes counts). Batching it with another small `.tsx` change is fine.

## Guardrails

- Direct to `main`, no branches, no PRs. If a `claude/*` branch is checked out, switch to `main` first.
- On Windows, commit with PowerShell `git`, and confirm with `git rev-list --count origin/main..HEAD` (expect 0).
- Commit the ledger entry before the code, so the code commit is the tip and builds.
- `curl` fails silently in Git Bash for Vercel REST. Use PowerShell `Invoke-WebRequest`.
- Don't string-patch with CRLF on Windows. Use full-file writes or line-index edits.

## End state

One code commit on `main`, deploy READY, live footer reads `PRIVACY`, the re-pinned test green, and the three disclosure pins unchanged.
