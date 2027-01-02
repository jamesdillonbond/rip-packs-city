# Pulls feed — public rips, ranked by pack (2026-12-20)

**Live:** `/insights/pulls` (feed) · `/insights/pulls/<collection>/<pack nft id>` (one rip, noindex) ·
`/api/public/insights/pulls` · `/api/public/pulls/<collection>/<pack>` · share card `/api/og/pulls/<collection>/<pack>`.

## Why

Trevor, 2026-12-20, after the competitor read of Refractor (refractorus.com — Project doc
`claude/competitor-intel-refractorus-2026-12-20.md`): "Do it all", then "We want to add physical cards at some point".
Refractor's Pulls page is a public feed of physical-card rips with a hit and a rarity tag and **no prices**. RPC holds
every on-chain open and its current FMV, so each rip here carries what it is worth and where it ranks against every
other opened pack of the same drop.

## How it works

| Object | What | Cadence |
|---|---|---|
| `pack_rip_value_quantiles` | per (collection, dist): valued opens `n` + 1st..99th percentile of `pull_value_usd` over ALL valued opens (`pack_rips`, `pinnacle_pack_opens`, `golazos_pack_opens`) | daily, pg_cron `rpc-pack-rip-value-quantiles` (jobid 1056, `59 11 * * *` UTC = 3:59 AM PT); ~15 s, ~263k buffers |
| `public_pulls_board` | one jsonb row: 7 days of valued opens scored against the quantiles; three lists ranked **per collection** — `latest` (top 5 % of the drop or ≥ 3× pack price, and ≥ $5; 60), `biggest` (30), `best_24h` (30) — plus per-collection stats | every 20 min, pg_cron `rpc-public-pulls-board` (jobid 1057, `11,31,51 * * * *`); ~3 s, ~10k buffers |
| `get_public_pack_rip(slug, pack)` | one rip + every pull | on read (service role) |

All three are service_role only; routes read through `supabaseAdmin` via `lib/insights/pulls-board.ts`.

Rules the surfaces hold (pinned in `__tests__/pulls-board.test.ts` and `__tests__/component-PullsClient.test.tsx`):
- **Rank** = share of the drop's valued opens this rip beat (`_pulls_pct`), ties counted half (midrank, since `20261221010616`). NULL under 20 valued opens, and NULL when every percentile point of the drop is equal (222 of 1,069 ranked drops on 12-20, e.g. Golazos "Joaquin Farewell": every opening a $0.15 common — those rips used to read "Better than 0%") — never "Top 100 %".
- **Value** is CURRENT FMV (the `pull_value_usd` basis since `20260913032000`), not value at open. The page says so.
- **Pack price** is the drop's retail when held, else the pack's current market price (`price_kind`); the card says
  "drop price" or "pack price now". Measured 12-20: only ~11 % of a week's Top Shot rips have a drop retail.
- **Only opened packs** exist in the opens tables, so a sealed pack is never revealed (Trevor's rule about his own packs).
- **Names:** marketplace username (`wallet_usernames`, ~97 % of openers), else a shortened wallet marked "…", else
  "A collector". The share card names **no** collector (Trevor 2026-12-13 rule for cards).
- Units: Pins for Pinnacle, Moments elsewhere. No FMV confidence anywhere.
- Dapper system accounts (`flowty_excluded_addresses`) are excluded.

- **Pinnacle pulls** are named by `_pinnacle_pull_render(nft_id)` (`20261220205204`), the same chain
  `price_pinnacle_pack_opens()` prices them with: mint event → on-chain editionID read → every other record of the
  nft_id when they all agree. Mint events alone named 41 of 60 Pinnacle standouts; the chain names 57.
- **Binder link:** an opened pack on the Opened tab links "See the rip ›" to its rip page (`ripPageHref`), except a
  reconstructed custodial rip, whose id is a delivery burst, not a pack NFT.

## Physical cards

Every row carries `source: "onchain"`. When physical cards land (`docs/physical/README.md`, still Trevor's decisions:
price feed first), a user-logged physical rip should write the same row shape with `source: "physical"` into the
board's union, valued by the physical price feed and ranked against the same product's other logged rips. Nothing in the
UI keys on `source` yet.

## Not done / next

- Panini: added 2026-12-20 (migration `20261220233600_audit_20261220_pulls_board_panini_pulled_section`) as its own section, not rips. Panini publishes no opener or pack contents, only each card's pulled count; `panini_edition_supply_obs` reads it every walk (median gap ~3 days), so a rise between two readings is a card pulled in that window. The board's `panini` block: cards / different cards / value pulled over 7 days plus the 40 most valuable cards, each with both ends of its window (shown as PT days). First run: 37,004 cards, 6,525 cards, $81,063. Cost ~225k shared-hit buffers, ~0.5 s per 20-min refresh.
- **Golazos (fixed 2026-12-20, Trevor: "Figure those out").** The chip was missing because `golazos_pack_opens` stopped at 2026-10-06: it was fed by Dapper's Studio index, which went dark in October, and its job (600) was paused 11-18. New lane `run_golazos_chain_opens_lane()` (pg_cron `rpc-golazos-chain-opens-lane`, jobid 1058, every 20 seconds since `20261221004746`; migration `20261221001920`) reads the Flow chain like the Pinnacle lane: `PackNFT.Opened` in 250-block windows, then `Golazos.Deposit` in the same tx for the pulls and opener, then a script read of the opener's wallet AT the open block for edition + serial. Verified on the 10-06 open (pack 1169847136): chain = Dapper's row (pull 1169735173, opener, edition 572, serial 16613). Drop: every one of the 202 Golazos drops is one contiguous pack-id range (201 switches over 78,830 opens), so `_golazos_pack_dist()` names a pack inside exactly one known range and leaves the rest NULL (unranked). Windows run newest first, 120 a minute; the backlog to 10-06 (~32.8k windows) clears in ~4.5 h. Pricing is the existing `price_golazos_pack_opens()` (jobid 601). Both readers also gained the Golazos pulls branch they never had (migration `20261221001353`), so a Golazos rip names its pull.
- **Candy, corrected 2027-01-01: who opened a pack IS on chain** (`candy_pack_opens`, packs.md end). The feed still cannot show Candy, because what came out is not tied to the pack. Original note:
- **Candy: still absent, by evidence (2026-12-20).** None of the 2,501 2026 Base packs has ever been burned; 2,345 sit in Candy's pack treasury `jiY25…`. Reading one treasury pack's history on Solana: its moves are Metaplex Core batch Transfers signed by Candy's own transfer authority (the November custodial migration, with a permanent-transfer-delegate force approve), and an unrelated batch update. No transaction moves a pack and delivers cards together, so nothing on chain ties a pack to what came out of it. Reopen if Candy starts burning packs on open, or publishes opens.

## Revert

`select cron.unschedule('rpc-public-pulls-board'); select cron.unschedule('rpc-pack-rip-value-quantiles');`
then the DROPs listed at the top of `supabase/migrations/20261220191914_audit_20261220_public_pulls_feed.sql`, and
revert the code commit (find it by message "Pulls feed").

## Concierge (2026-12-20)

`get_insight_board` board `pulls` (`lib/concierge/pulls-board.ts`): lists `latest` / `best_24h` / `biggest`, narrowed by `collectionId`; `panini-blockchain` returns the Panini cards seen pulled with their reading window; `candy-mlb` is refused with its reason. Openers are usernames only ("a collector" otherwise; the wallet never reaches the model). A failed read or missing snapshot is an error payload. Tests: `__tests__/concierge-pulls-board.test.ts`.

## Best ROI list and pack-page pull rates (2026-12-20, Trevor: "Yes do it all" on the Rare Candy intel)

- **Best ROI** (`best_roi`, migration `20261221031051`): the 7-day rips with the highest multiple of the pack price, 30 per collection; packs priced $1+ and pulls worth $1+ only. A tab on `/insights/pulls` and a concierge list. First run: three Standard Forge Pack pulls above 50× ($1.69 market price).
- **"What packs actually pulled"** on every pack detail page (`components/packs/RealizedPulls.tsx`, `lib/packs/realized-pulls.ts`): from `pack_rip_value_quantiles`, the value half of the openings beat, 1 in 10, 1 in 100 (100+ openings only), the share that pulled at least the pack price, and bands as multiples of the price. Fewer than 20 valued openings shows the count; an all-same-value drop is one sentence; a band no percentile reaches reads "<1%", never "0%". Rare Candy prints illustrative odds; these are measured.
