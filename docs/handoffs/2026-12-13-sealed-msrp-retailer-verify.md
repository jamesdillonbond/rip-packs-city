# Handoff → Cowork (with Claude in Chrome): finish the sealed-product MSRPs

**Filed:** 2026-12-13, ~6:35 PM PT, by the Claude Code cloud session that shipped the sealed pipeline (Trevor: "Save it to a handoff for another cowork session to handle").
**Why Cowork:** these steps need a real browser on retailer and publisher pages. The cloud session had no computer attached, so Claude in Chrome was unreachable, and its sandbox cannot reach those hosts.
**Status at filing:** everything else is live. Read `docs/physical/README.md` → "Sealed product (TCGCSV)" first. The ledger entries for 12-13 2:52 PM → 6:25 PM PT record each step.

## Ground rules

- **Read only on every website.** Never sign in, add to cart, enter a drawing or pre-order.
- Database writes only through the Supabase MCP (`execute_sql`), project `bxcqstmqfzmuolpuynti`, one statement per call.
- **Match products by EXACT `name`, never a wildcard.** `%Booster Box%` also matches "Booster Box Case" and "Half Booster Box". Preview first; every row must match exactly 1 product.
- An MSRP you cannot back with a page stays NULL. A guessed MSRP is worse than none: it feeds the release-week alert.
- `msrp_source` says what backs the number: `retailer YYYY-MM-DD: <url>`, `verified …`, `SINGLE SOURCE …` or `UNVERIFIED …`.
- Ledger entry for every DB change (`docs/overnight/ledger.md`): re-read from disk, splice at the first line-start `### `, PT heading, then run the two checkers (`awk -f scripts/find-swallowed-ledger-headings.awk docs/overnight/ledger.md` → 0 and `node scripts/find-future-dated-ledger-headings.mjs` → 0). Push to `main`.

## Step 1 — upgrade the weak MSRPs (highest value first)

Read the current state:
```sql
select game, name, msrp_usd, msrp_source, tcgplayer_url from sealed_products
where msrp_usd is not null order by msrp_source;
```

| Product (exact `name`) | MSRP now | Status now | Where to confirm |
|---|---|---|---|
| `Flowing Fists Pokemon Center Elite Trainer Box (Exclusive)` | 59.99 | UNVERIFIED | pokemoncenter.com product page (invite-only since 10-05, but the price usually shows signed out) |
| `Flowing Fists Booster Bundle` | 26.94 | UNVERIFIED | pokemoncenter.com, or a distributor (acdd.com, phdgames.com) |
| `Delta Reign Elite Trainer Box` | 49.99 | UNVERIFIED | pokemoncenter.com, or a distributor |
| `Come In, World Booster Box` | 119.76 | SINGLE SOURCE (disputed) | en.onepiece-cardgame.com → OP-19 product page (pack price × 24) |
| `30th Celebration Binder Collection` | 31.99 | SINGLE SOURCE | pokemoncenter.com, or a distributor |

The 12 "verified" rows were backed by distributor, publisher or MSRP-guide pages. Upgrade any of them to a retailer URL if you pass one, but they are not blocking.

Write each confirmation (example):
```sql
update sealed_products set msrp_source = 'retailer 2026-12-14: https://www.pokemoncenter.com/…', updated_at = now()
where game = 'pokemon' and name = 'Flowing Fists Booster Bundle' returning name, msrp_usd;
```
If the retailer price differs, set `msrp_usd` to the retailer's number in the same UPDATE. If nothing backs it, set `msrp_usd = NULL, msrp_source = NULL`.

## Step 2 — products to seed when they appear

| Product | MSRP | Packs | Blocker at filing |
|---|---|---|---|
| Mega Rayquaza ex Premium Tournament Collection | 49.99 | 8 | Not in `sealed_products`: TCGplayer had not listed it on 12-13 |
| 30th Celebration Poster Collection (`30th Celebration Poster Collection`) | was 14.99 | — | MSRP cleared 12-13: no published source. Re-seed only with one |

Find the exact name first:
```sql
select name, group_name, product_type from sealed_products
where game = 'pokemon' and name ilike '%rayquaza%' and name ilike '%tournament%';
```

## Step 3 — check that the admin board renders with data

`https://www.rippackscity.com/admin/sealed` needs the admin token, which is in Trevor's browser or password manager. Never print it. Check that the board shows MSRP rows with Net/unit, the 7-day and 30-day columns, and an ingest strip with all six games "done". The cloud session verified only the token gate (no token there).

## Already watched — no action needed

- `sealed-tcgcsv-ingest` and `sealed-release-alert` are on `pipeline_cadence_watchlist` (migration `20261214013913`).
- The release alert first fired 6:13 PM PT 12-13: ok, 0 candidates, correct, since no seeded set releases Dec 6–27. First expected candidates: Riftbound Legacy (Jan 29) from Jan 15, if net ≥ $10; Flowing Fists (Feb 6) from Jan 23.
- A one-shot cloud scheduled task, "RPC: sealed ingest first full day under the 12-13 fixes (Mon 12-14)" (`trig_01EpryvPaDQjNoMFAoUYZjKo`), fires Mon 12-14 6:41 PM PT in a fresh session. It checks: all six games done, no gift-set singles back, catch-all groups' release date NULL, and the 6:13 PM alert run ok. It writes one paragraph into `docs/physical/README.md` before "**Order to finish.**" and may delete only single cards, by id, with a ledger entry.
  - ⚠ It was created without connectors (this organization refuses the `connectors` parameter), so it may have no Supabase tool. If its paragraph is missing on 12-15, run its four checks by hand: the prompt is readable with `get_trigger`.

## Revert (all MSRPs)

```sql
UPDATE sealed_products SET msrp_usd = NULL, msrp_source = NULL WHERE msrp_source IS NOT NULL;
```
