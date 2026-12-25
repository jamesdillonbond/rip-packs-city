# Daytime monitor 12-24 2:33 PM PT — `main` CI red: the new UFC ask-daily pin is not registered in the drift guard

Filed by `rpc-daytime-monitor` (read-only pass). All times PT.

## 1. HIGH — `main` CI red since the 2:24 PM PT UFC ask-history commit

- **Source:** CI workflow, job "Unit tests (vitest) — shard 3/4", on `fa6ee781d` (2:24 PM PT, "docs + db: UFC Strike ask history starts") and again on the next code commit `7861991d8` (Analytics kept-answer fix). Later commits (`878912559`, `3cdc3484b`, `c07f71126`) were still running at 2:40 PM PT and carry the same tree, so they will fail the same way.
- **Failure, verbatim:** `__tests__/db-invariants-drift-guard.test.ts > the extractor itself handles both object kinds > every pin file carrying a verbatim copy is REGISTERED — the list cannot silently drift` — "these pin files embed a verbatim DB object but are in no drift check — register them in PINS: `record_ufc_aptos_edition_ask_daily.sql`".
- **Cause (read from the error, not inferred):** `supabase/tests/record_ufc_aptos_edition_ask_daily.sql` landed with migration `20261224222256`, and `__tests__/db-invariants-drift-guard.test.ts` has no PINS entry for it (`grep record_ufc_aptos_edition_ask_daily __tests__/db-invariants-drift-guard.test.ts` → no match at `c07f71126`).
- **Blast radius:** CI only. Vercel production deploys are READY (`c07f71126` READY); no user surface affected. But every push lands on a red `main` until fixed, which hides any new red behind this one.
- **Risk read:** low. Additive test-registry entry.
- **Suggested action:** add the PINS entry for `record_ufc_aptos_edition_ask_daily` (file ↔ migration `20261224222256`), confirm the byte-identical arm passes locally, and push with the 3:20 PM PT UFC code slot already reserved in the ledger.

## 2. LOW — the 2:24 PM ledger commit tripped "Ledger no-clobber guard" on a heading RENAME

- **Source:** CI job "Ledger no-clobber guard" on `fa6ee781d`. The one "disappeared" heading is the 1:34 PM PT UFC entry whose status was edited (`⏳ CODE next` → `✨ CODE`) — the entry was updated in place, not lost (diff of `### ` headings HEAD~1 vs HEAD shows one rename and one addition).
- **Risk read:** no data lost. Noise only, but a red that means nothing teaches people to ignore this guard.
- **Suggested action:** none required for this instance. Consider whether status changes should go in the body (or a `[ledger-roll]`-style marker) rather than editing a heading.

## Context (no action)

- Health otherwise green: security invariants all empty; stalled pipelines `[]`; pg_cron failures `[]`; trust health 0 breaches (44 metrics); sentinel TS UUID 48h 0; not in an IO spell (1 of 2 active sessions in IO wait).
- Vercel runtime errors in 3 h: Analytics timeouts (`analytics_packs_summary` 57014, liquidity, sales summary) are the class the 11:45 AM PT focus steer names (queue items 25/28); `[insights/trophies] last sales` 18 events 12:00–12:12 PM PT right after the 11:58 AM trophy last-sale ship, none since — symptom only, re-check on the next tick before acting.
- `ufc-aptos-census` 5/5 failed: known (Geomi credit cap until Jan 1; Declined list).
- 13/13 dashboards: all 77 referenced objects exist.

## ✅ RESOLVED 12-24 2:51 PM PT (read 12-25 5:10 AM PT by the evening-audit thread)

- **Item 1:** the pin was registered 17 minutes after this filing, in `e343ee412` (12-24 2:51 PM PT): `__tests__/db-invariants-drift-guard.test.ts` now carries a PINS entry for `record_ufc_aptos_edition_ask_daily`. CI on the 12-25 4:38 AM PT tip (`c308d403a`): 27 passed, 3 skipped, 0 failed.
- **Item 2:** no action, as filed. The suggestion stands for whoever next changes a ledger entry's status: put it in the body, not the heading.
