# Overnight pass — 2026-12-23 (scheduled, 1:01 AM PT) — review + docs only

**GREEN · 0 shipped · idle: routed-to-trevor / collision (an autonomous Cowork night-audit session was pushing to `main` at 1:02 AM PT, inside this run) · oldest routed: `/nba-top-shot/collection` plain-object rejection watch, 17 nights.** Items routed 3+ nights: Supabase fsync-stall question (Trevor, 6), plan usage (Trevor, 7), Top Shot MEDIUM $2–10 band (watch, 6), All Day MEDIUM vs naive (watch, 6), Candy Market cold read (P3, 15).

> Scope: this run had a working push (`git push --dry-run` from the attended cloud clone: "Everything up-to-date" once on `main`). Nothing here is blocked by the environment.

## What was reviewed

- **Collision gate:** origin/main moved during the run (`d525e7f`, `4722894`, `8bfe64c`, all 1:02 AM PT) from the Cowork "autonomous night audit" session (Trevor: "work autonomously for the next 8 hours"). Its deploy `dpl_Ezy6bbGv7bLfTrKHu8fBT7AN2QYy` (`8bfe64c`) went READY. Under the collision rule and pacing rule 1 (another session's deploy in the last 30 min), this pass shipped nothing and wrote docs only. That session's handoff is `docs/handoff-2026-12-23-cowork-night-audit-pass.md`. Do not duplicate its items.
- **Inbox:** no filing since the last pass lacks a disposition. `2026-12-23T0435Z` was re-measured by the audit session (↪ in INDEX). `2026-12-22T2235Z` (es-toolkit, Dependabot #43) was closed by the 12-22 4:19 PM PT overrides pin: the lockfile holds only 1.53.1.
- **Focus steers (12-22 10:55 PM):** item 1 (haircut slot) done 10:29 PM PT 12-22. Item 2 (re-create two tasks with connectors) is Cowork-only; not done from here. Item 3 backstop is due only after ~7 PM PT 12-23.
- **Ready queue:** 11 items from the 12-22 handoff; item 7 (parallel-on-base seeder lag) is **closed** by `topshot_parallel_sales_followup` v3 (4:57 PM PT) and v4 (5:43 PM PT), ledger 12-22.

## Health (Section 2)

- `rpc_ops_snapshot()` at 1:02 AM PT: security invariants / secdef-anon / RLS-off / anon write holes all `[]`; `stalled_pipelines` `[]`; trust breaches `[]`; sentinel TS-UUID 48 h 0.
- Pipeline alerts: two `failure_rate` mediums (`pinnacle-wmc-render-id` 20/54 Atlas Cloudflare challenges, self-described cap; `topshot-parallel-on-base-watch` 4/9, pooled across the v3/v4 fix on 12-22 evening — split it before acting, R124). `running_but_not_succeeding`: `ballerz-evm-read` (flowscan 403, owned by the 12-28 task), `topshot-map-atlas-reconcile` (inbox `2026-12-08T0310Z`), `sold-pack-opener-names` (info). The rest are info-level Atlas 403 base rate with denominators.
- `pipeline_fails_24h`: `atlas-pack-market` 161 of 1,427 (11 %, Cloudflare base rate); `wallet-backfill-allday` 15 of 400.
- Statement-timeout rows in `pipeline_runs`: 13 in 24 h vs 55 the 24 h before (no IO spell overnight).
- Client-error beacon 24 h: 0. Vercel 24 h: 36 error groups, all known shapes (ipfs-media race 20, cold-IO read bounds on wallet/pack/sealed/entity panels, 2 PGRST002 lines from migration bursts). **0 `read exceeded 25000ms` on `/api/public/wallet-intel`** — the falsifier for item 6 did not fire.
- **FMV accuracy (R125, 7 days):** Top Shot published ALL ratio 0.947 / 14.0 % vs naive 1.000 / 13.0 %; published HIGH 0.900 vs naive 0.947 (third night unchanged). All Day published ALL 0.889 / 22.2 % vs naive 0.875 / 22.7 % (published ahead of naive; both under 0.90, so the market fell faster than either window).
- Daily wmc prune: 12-21 7:54 PM 358 wallets not reached → 12-22 5:54 AM 317 → 12-22 7:54 PM 299; `ok=true`, `stopped_early=true`. Draining.

## Metrics (vs 12-22 1:20 AM PT)

- FMV HIGH+MED: nba 7603 → 7634 (1963 + 5671), panini 31086 → 31211 (+125), nfl 1673 → 1716 (+43), pinnacle 968 → 977, candy 185 → 178, golazos 9 → 9, ufc 0.
- Editions: panini 75,400 → 75,919 (+519), candy 21,853 → 21,862, nba 15,687 → 15,691, nfl 6,190, golazos 575, ufc 625.
- DB 76,171 → 76,499 MB. `unmapped_sales` open 1065 → 1056. Client errors 24 h 0.
- Prod deploy: `8bfe64c` READY (`dpl_Ezy6bbGv7bLfTrKHu8fBT7AN2QYy`).

## Shipped

Nothing. A concurrent autonomous session was shipping at the same minute; no candidate was clearly safe, open, and outside its files.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 6 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`; add the 12-21 6.5 h spell and the 12-22 ~4:50 PM PT spell.
2. **[P2, Trevor, 7 nights] Plan usage.** This run fired on time.
3. **[watch, 6 nights] Top Shot MEDIUM in the $2–10 band.**
4. **[watch, 6 nights] All Day ≥ $1 MEDIUM paired vs naive** (~12-25). Tonight's ALL row has published ahead of naive.
5. **[watch, 7 nights] Daily wmc prune backlog** — 299 wallets not reached (317, 358 before). Close when it reaches 0.
6. **[P2, Claude Code, 2 nights] wallet-intel per-wallet precompute.** 0 25 s timeouts in the last 24 h, outside any spell; close if 0 again by the 12-24 pass.
7. **[watch, 3 nights] Top Shot published FMV HIGH ratio 0.900 vs naive 0.947.** Trigger not met.
8. **[watch, 17 nights] `/nba-top-shot/collection` plain-object rejection.** No error group in 24 h.
9. **[P3, any session, 15 nights] Candy Market cold read.** Trigger-only; no group in 24 h.
10. **[P3, Claude Code, 3 nights] `get_wallet_tc_report` cold cost.** Not in tonight's 24 h Vercel groups.
11. **[Cowork, 1 night] Focus 12-22 item 2:** re-create `trig_01UtY2ydptWUP1uE2NkFcuGx` and `trig_01TRLwXfZv4S4vz5TpHJEX2j` with connectors. Cloud sessions cannot attach them.

### Closed tonight

Item 7 of 12-22 (parallel-on-base seeder lag) — closed by `topshot_parallel_sales_followup` v3 + v4 (ledger 12-22 4:57 / 5:43 PM PT). Inbox `2026-12-22T2235Z` (es-toolkit) — closed by the 12-22 4:19 PM PT pin.

## Post-ship watch (12-22 ships)

- Haircut slot move: first 11:35 AM PT run is later today; read by the scheduled task "wallet speed + haircut slot check (12-23)" at 7:38 PM PT.
- Wallet page reads (`20261223064442`): pgss baselines recorded in the 11:24 PM PT ledger entry; same task reads them.
- Sealed board (`20261223051915`): 5 `sealed board bound` groups in 24 h, mostly before the fix; the audit session re-measured the 8:33 PM filing.
- No regression attributable to a recent ship; no revert.
