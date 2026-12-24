# Physical cards, second push (2026-12-24): public profile section, and packs you opened

Built and tested; **nothing is applied or live**. The session's permission check refused the migration at 11:11 AM PT 12-24, so it waits for Trevor's yes.

- **On your public profile** (setting at the foot of `/cards`): Private by default, or the cards, or the cards with prices. Cert numbers never public.
- **Log packs you opened** (`/cards/open/<set>`): packs, pulls, and what they sell for against the packs that day. Repeating a save never counts twice.
- **Small fixes in the same patch:** 44 px count buttons, 12 cards before "Show all" on `/cards`, two columns at 320 px, plain dates.

All of it is behind the physical-cards preview (Trevor's account).

## The database change (`.sql`)
Adds two empty tables (`physical_profile_settings`, `physical_openings`) and three functions (`get_public_physical_cards`, `get_set_pack_price`, `log_physical_opening`), service_role only. Changes and removes nothing that exists.

## Order
1. Apply the `.sql` as `audit_20261224_physical_profile_section_and_openings`.
2. `git apply` the `.patch`. Rename its migration file, and the three `migration:` paths in `__tests__/db-invariants-drift-guard.test.ts`, to the version production registers. If that test file conflicts, keep both sides: every session adds its pin at the same line.
3. Check: `has_function_privilege('anon', …)` false for all three; `get_public_physical_cards` of any user is NULL; `get_set_pack_price(24073)` returns about $6.
4. Ledger, then code, one push, by the pacing rules. Delete these three files in the same push.

## Checked
Full preflight except the component-coverage step (too slow here; CI runs it): its three findings are fixed. All 355 database tests. The CI render check over 520 pages. The signed-in flow in Chrome at 320, 390 and 1280 px, dark and light, against a scratch database with the real migrations, including a planted failed save and its retry.

## Revert
`git revert` the code commit, then drop the three functions and the two tables.
