# Candy set pages on a phone: one line under previous / next, ready to apply, not pushed

Built by the 12-24 Candy browser session and held by the pacing rules (other sessions deployed at 10:57, 11:09, 11:14 and 11:16 AM PT, and two more hold slots).

- **What it fixes.** Under a set's previous / next, touch screens give every `nav a` a 44 px flex box, so each link and each separator dot sat on its own line. The line is now a wrapping row with no dots. Two files: `components/candy/CandyCollectionNav.tsx`, `app/rpc-tokens.css`.
- **Proof.** `npm run preflight` exit 0 at 10:52 AM PT 12-24. The same layout forced onto the live page at 390 and 320 px reads as one or two tidy lines.
- **To ship.** `git apply docs/pending-sql/20261224-candy-set-nav-phone-line.patch`, run `npx vitest run __tests__/component-CandyCollectionBrowser.test.tsx`, push it with your own next code push, add a ledger line, then delete these two files and the steer in `docs/overnight/focus.md`.
