# Concierge & alerts — feature roadmap (refreshed 2026-10-17, PT)
> Dated snapshot; re-derive any number before quoting. Canonical plan: [roadmap-2026-10-17.md](../roadmap-2026-10-17.md). Per-collection detail: [collections/](../collections/). Defects: [known-issues.md](../../reference/known-issues.md).

## ⭐ 2026-12-10 night — what the five-day read says about alerts and the concierge

Full read: Project doc `claude/activity-onboarding-concierge-review-2026-12-10.md` (12-06 → 12-10, same script as the 12-06 audit).

- **Alerts are the return path and new members do not reach them.** Of 32 accounts created since 11-08, 26 saved a wallet and **1 set an alert**; none has a watchlist or wishlist entry. Alerts were 9 of the week's 54 outbound clicks. Five of the six members who joined 12-06 → 12-10 never had a second day.
- **The first-alert card was shown once all week.** It waits 12 hours after a first dashboard view (`FIRST_ALERT_DELAY_MS`, the 11-10 rule from the Dame Time week). Showing it in the first session, after the wallet save, is a one-constant change. ~~Not shipped: it reverses a decision, so it is Trevor's call.~~ **Shipped 12-11 on Trevor's "do it all":** the 12-hour wait is gone; the card shows on the first dashboard load after a wallet is saved, still capped at 3 loads per browser with "Not now". **Read it on 12-18:** `first-alert-prompt-shown` against `first-alert-prompt-click` and new alerts among accounts created after 12-11. If new members again ignore it beside whatever else the first dashboard asks for (the 11-10 finding: 84 shows, 2 clicks), the wait was not the problem and the card's offer is.
  - **Read 12-18: SHOWN BUT IGNORED.** 12-11 8:00 AM PT to 12-18 9:45 AM PT, internal accounts excluded: 8 signups, 6 saved a wallet, and all 6 were shown the card within seconds of the wallet save (10 shows, every one on the account's first day; two accounts used all 3 loads). 0 clicks, 0 "Not now", 0 `/alerts` page views, 0 rows in `fmv_alerts` or `alert_subscriptions` from anyone. Whole estate: 23 shows to 14 accounts, 0 clicks. 4 of the 8 came back on a second day (one through the reward-claim email), against 1 of 6 the week before. The wait was not the problem; the card's offer is. Do not bring the wait back. Open, Trevor's call: what the card should offer instead.
- **The Wallet FMV question answers itself in place (shipped 12-11).** Five of six outside conversations in the week of 12-06 were "How is my total portfolio FMV calculated?", asked from the "?" beside the binder's Collection value, each costing a 1,500-character answer. The "?" now opens two sentences under the number ("adds up the current FMV of every Moment here, priced by its edition. A low or special serial adds no premium to this total.") with a link, "Ask about this wallet", that opens the concierge as before. Nothing shows until it is asked for, so the 11-24 rule (one number, no subtext) holds. Events: `value-explainer-open`, `value-explainer-ask`. **Read with the weekly demand read:** opens against asks; if most opens are followed by an ask, the two sentences are not answering it.
- **Concierge:** feedback queue 0 open; no thumbs-down or escalation since 12-01; nothing rated since October. Five of six outside conversations were the binder's "How is my total portfolio FMV calculated?" link, each answered correctly in 1,500 to 1,700 characters, none followed up. A two-line explainer under the tile would answer it on the page. **Not shipped (the 11-30 call was to leave reply length alone).**
- **Shipped that night:** the account panel's Sign Out is the quiet control and sends `sign-out-click`; a link to `/alerts` pasted in a chat now unfurls as "Deal alerts on Rip Packs City".

## ⭐ 2026-11-09 night — audit-pass changes

- **Both weekly emails are live** (they were "flag-off" in the 10-17 text below): 11-09 runs sent 8 weekly portfolio emails and 1 subscriber digest. The Email settings page said the digest "isn't sending yet"; it now says Monday morning, only in a week the value moved 5 % or more.
- **Two `explain_ui_field` entries** added from a signed-in production probe: where cost basis lives (the Collection tab, not the dashboard) and when the weekly email sends.
- **Sweep tools refuse** a named collection they do not cover (Golazos, UFC, Panini) instead of answering with Top Shot's board.
- The other production probes that night (anonymous and signed in) answered correctly: no confidence tier, buying refused, trade room described, prompt injection refused.

## What it is today

**The concierge** is `app/api/support-chat/route.ts` plus `SupportChat`, with ~42 tools as of the 10-03 pass. It is on the site, and on Telegram via `BOT_BRIDGE_SECRET`. The Discord asymmetry is permanent (concierge.md).

It explains data and never makes a call:
- `get_fmv` / `explain_fmv`, `explain_ui_field`, `check_wallet`, `get_market_cap`;
- `manage_watchlist` / `manage_alerts`;
- player and team resolvers (`resolve_player_name` / `resolve_team_name`, with `player_relations` for father/son pairs and renames);
- ESPN season stats on Top Shot and All Day player pages.

Since 10-14 a "?" control on the edition page's FMV tile and on the team checklist's cost-to-complete header opens it with that number as context.

**Alerts** are what real users use: all 4 signed-in outbound clicks in the 10-08 → 10-14 week, and the one real concierge conversation, came from them.
- **Deal alerts:** `dispatch_due_deal_alerts`, deduplicated per LISTING.
- **Per-edition FMV alerts:** `fmv_alerts`, armed and fired on the transition. The outbox is the only sender.
- `/alerts` and `/dashboard/alerts`. The concierge can create and remove alerts.
- **MFL squad alerts (12-24):** `mfl_squad_alerts`, rating and division changes, one per saved wallet, daily or weekly. The concierge points to it and cannot set one. Detail: [mfl.md](../collections/mfl.md).
- **MFL price alerts (12-24):** `mfl_listing_alerts`, by position, rating, age and price, set on the MFL Market, up to 20 each. As fresh as the twice-daily listings read. The concierge points to them and cannot set one.
  - **To re-test a delivery on your own row:** set `told_through` back to before an earlier listings read AND clear `last_checked_at`. The dispatcher checks each alert once per listings read, so the first alone does nothing (measured 12-24: skipped at 11:14 PM PT, sent on all three channels at 11:18).

Live 10-17: `alerts-dispatch` 104/104 runs ok in 24 h; 14 `alert_deliveries` in 7 d; **`fmv_alerts` holds 0 rows** (the designed state for `fmv_scanned 0`).

**Email:**
- **Per-type opt-outs (12-12).** `email_subscribers.digest_weekly`, `.challenge_emails`, `.onboarding_emails` (all default on); `unsubscribed_at` = stop all. Types live in `lib/email/email-types.ts`; every sender passes its type to `ensureUnsubToken` and puts `&type=` on its unsubscribe link; the unsubscribe page offers "Stop <type> emails" or "Stop all RPC emails" (one-click POST on a typed link stops that type only); `/dashboard/notifications` has a switch per type. Deal/price alerts keep their own pause link and the Alerts page.
- **Challenge launch email (12-12).** `POST /api/admin/email-blast/challenge` — audience = confirmed accounts minus internal, entrants and opted-out; claimed per recipient in alert_deliveries ('challenge_launch') so it can never double-send; refuses without the postal address. First send: 3J, 69 recipients, ~8:30 PM PT 12-12.
- The welcome email is live and idempotent (`claim_welcome_email`, 10-11).
- **Digests are flag-off:** `WEEKLY_DIGEST_ENABLED` and `SEND_DIGEST_ENABLED` are unset, and neither route sends without `RPC_SENDER_POSTAL_ADDRESS` either (10-18; until then `send-digest` had no flag at all).
- The contact mailbox `rippackscity@gmail.com` is live everywhere (10-12).

## Shipped recently (since mid-September)

- **10-31 (Cowork cloud, from the two-week activity review):** `get_insight_board` forwards `player`, `team`, `minCirculation`/`maxCirculation`, `minSqueeze`, `league` and `sort` to the squeeze board (webz_80's Ausar Thompson top-5-hold question now answers). A signed-in account with no wallet gets its own daily budget under the `user:<uuid>` quota key (`lib/user-quota-key.ts`), and `record_feature_usage` stamps its `user_id` (`20261031183023`). The concierge explains player AND character follows, with `/character/` links for Pinnacle. Alerts: a Sniper nudge ("Alert me on these filters") after 3 real filter changes (`SniperAlertNudge`), and the dashboard first-alert card caps at 3 shows with a "Not now".
- **10-18 (Claude Code cloud):** `search_across_collections` reads All Day / Golazos edition floors from the on-chain index (`editions_matched` so "not listed" never reads as "not on RPC"), adds a **Candy MLB** arm (fresh-book rules from `get_edition_listings`, row-cap fails closed), and answers UFC as market-closed. `search_catalog_deals` and the `search_live_deals` fallback read `get_allday_market_editions_v3` / `get_golazos_catalog_deals` (`20261018205915`), one read per resolved label with an exact-label post-filter. Not verified end to end (the cloud sandbox cannot reach the site); verified at the DB / API layer and by 15 new tests with planted defects.

- **09-25 batch 62 (player identity):** names are not people. `resolve_player_name` and `resolve_team_name`, aliases, `player_relations`, `league_team_abbr` franchise folding. #139: every pair resolved against NBA.com and NFL.com.
- **10-03 (42 tools):**
  - The request boundary is bounded.
  - The bot checks before it logs.
  - The returning-tester greeting names what shipped.
  - `get_market_cap`.
  - #164: the first real `fmv_alerts` row was written through the concierge.
  - The Telegram bridge was verified.
- **10-04:** R73's "opened" metric de-duplicated. The points programme switched OFF, with its "credits accrue" copy.
- **10-04 D26:** twin player rows merged, with aliases (OG/O.G. Anunoby, Claxton and others).
- **10-09/10:**
  - `explain_fmv` is scoped by collection (575 keys exist in two collections).
  - Concierge "remove my alert" is scoped by collection.
  - `/dashboard/alerts` stopped saving an All Day / Golazos / UFC / Candy alert as Top Shot.
  - #183: alerts read the edition's own live ask.
  - The "Perfect mints only" filter excludes 1-of-1s.
  - `/api/alerts` preview fixed.
  - `/api/send-digest` no longer mails a digest built from failed reads.
  - #176: rows are keyed by the session user.
- **10-11 (three passes):**
  - `check_wallet` no longer publishes zeros it never measured.
  - Escalation is limited to what RPC can act on.
  - Refused sends render as error bubbles.
  - Pills ask for data, never a buy/sell call (guarded).
  - "Trophy case" disambiguated.
- **10-14:**
  - The concierge stopped reciting the retired FMV 1.7.0 model (it had done so for 11 days).
  - Deal alerts fire once per listing, not at every UTC midnight (verified held 10-16).
  - FMV alerts fire on the transition; channel `both` delivers to both.
  - webz_80's four reports closed the loop by email.
- **10-17:** `pipeline-failure-alerts` (ops paging) reads the whole hour instead of its newest ~27 min. Its source is now in git.
- **10-19 (Claude Code cloud, one evening): the concierge covers Panini end to end.** Every tool was swept for what it does when a Panini page is the default scope. Fixed:
  - **Wrong claims:** the prompt said Panini had "no Collection analyzer, no Sniper", and `explain_fmv` printed "Floor price is $0.00" (no Panini snapshot carries a floor).
  - **Empty answers from tables with no Panini rows:** `search_live_deals` / `search_catalog_deals` (now the Sniper tab's snapshot), Panini `compare_pack_value` (now Panini's pack plane), `get_edition_listings` (now `panini_market_board`), `search_across_collections` (Panini was filtered out; now `paniniFloorReader`).
  - **Substitutions:** `check_wallet` / `find_quirky_serials` / `analyze_wallet_holdings` resolved a Panini name as a Top Shot username (another person's wallet); `get_premiums` answered with Top Shot's boards on every collection.
  - **Refusals of answerable questions:** `get_top_sales` refused Panini although its board has served Panini since 10-10.
  - **New reads:** `get_insight_board` boards `panini_pack_market` (with a `rip_verdict`; never "+EV" unless the simulated P(pull ≥ cost) ≥ 50 %) and `panini_premiums`.
  - **Honest refusals:** the team tools say Panini has no team data (0 of 36,511 editions carry one).
- **10-19: Panini price alerts.** The edition page's Watch control was hidden on Panini because `edition_live_ask` (the dispatcher's ask) had no Panini source; it now reads `panini_market_board` (`20261020031908`), and the same evening the function's All Day / Candy arms were made ~5× cheaper (`20261020041750`). Detail and revert paths: ledger 10-19, [panini.md](../collections/panini.md).

## Open issues

- **C2 CAN-SPAM postal address: blocked on Trevor.** Every commercial email needs a valid physical postal address. Until a shared footer carries one, digests and any marketing send stay flag-off (platform review 10-11, M10).
- **R73: discoverability, not answers.** 3 non-automated `concierge_opened` events in the last 7 d (10-17 read). The ~10-28 watch: under ~1 real open a week on the fixed instrument means placement is still the problem.
- **`support_conversations` alone cannot tell "nobody asked" from "it broke."** It held 231 rows in 7 d, mostly smoke probes. Read `usage_events` (`concierge_opened`, `chat-message-sent`) and the daily smoke results together.
- **Player identity is maintained by hand** (player-identity.md §Maintenance): new father/son pairs, renames, and historic team labels. ESPN gaps leave 29 Top Shot identities unkeyed. Dee Brown and Courtney Williams (×2) are ambiguous.
- ✅ **#8 RESOLVED 2026-10-24** (known-issues #8; re-read 11-22 ~1:45 PM PT: no `*nba-projection*` pipeline rows in 7 d because the old lane is off, not red). The ESPN lane `nba-espn-projections` feeds `nba_player_projections`; the `sync-nba-projections` edge function is uncalled residue. Was: `sync-nba-projections` is still a permanently-red arm.

## Next — prioritized

**Now**
1. ✅ **CLOSED 2026-11-02 ~3:05 PM PT (Claude Code cloud; `usage_events`, `metadata.automated IS NULL`, `internal_accounts` excluded) — falsifier MET, placement stays.** Real opens by PT week: 10-19 → **2**, 10-26 → **3** (both ≥ 1/week), all by ONE signed-in collector across two separate days (10-24, 10-27), from the general launcher on overview / team / squeeze pages; 10 messages, every one completed a model call (`concierge_prompt_cache`, no error / fallback flag). The targeted entry points — edition-FMV "?" and checklist "?" — drew **0** real opens; the remaining opens are Trevor's or anonymous (1, 11-02). So: leave placement alone; the "?" entry points are not where collectors start, and the next read is the ANSWERS (one collector, n = 10, is a signal not a rate). Was: **Close R73's 2-week watch on ~10-28.** Read real opens from the edition-FMV "?" and the checklist "?". Why: it decides whether to move the entry point or leave it. Falsifier: ≥ 1 real open a week, in which case leave placement alone and review the answers instead.
2. 📏 **Pre-checked 2026-10-18 ~9:50 AM PT:** the 2025 draft class already resolves to ONE player each via `resolve_player_name` (Cooper Flagg 21 editions, Dylan Harper 22, VJ Edgecombe 24, Ace Bailey 16, Kon Knueppel 21; Paige Bueckers 26), because they have Series 8 editions — Series 9 starts from clean identities. The falsifier below still applies to genuinely new names on 10-20.
   - (original item) **Series 2026-27 player identity (from 10-20).** New Series 9 players and rookies resolve through `resolve_player_name`. Autograph status IS a field since 2026-10-19: edition rows carry `autographed` (true / false = Atlas-verified unsigned / null = not checked; `lib/concierge/edition-metadata.ts`). Partner-athlete status still has no field, so the concierge must not claim it. Falsifier: a Series 9 player whose name does not resolve, or who has two rows.

**Next**
3. ✅ **Gate SHIPPED 10-18 ~2:29 PM PT (Claude Code cloud) — and it closed a real hole: `/api/send-digest` had NO enable flag.** Anything holding the bearer token mailed every verified subscriber a commercial digest with no postal address. Both digest routes now send only when their own flag (`WEEKLY_DIGEST_ENABLED` / `SEND_DIGEST_ENABLED`) is `"1"` **and** `RPC_SENDER_POSTAL_ADDRESS` is set; the footer then carries the address (`commercialSenderLine()` in `lib/emails/sender-identity.ts`). The address is never defaulted. **Turning digests on = Trevor's address in that env var + one flag** (and the accuracy gate). Unsubscribe links were already in both.
   - (original item) **Digest readiness behind the flag:** shared footer, unsubscribe, and the postal address slot. Ship it dark, so turning digests on later is a one-flag change. Gate: Trevor supplies the address (C2), and the accuracy gate is passed before any send.
4. ✅ **MEASURED 2026-10-18 ~8:50 AM PT (Claude Code cloud): no frozen-market alert path exists today, so nothing to build.** `cross_collection_deals_board` holds **0** Golazos and **0** Candy rows (it requires HIGH/MEDIUM confidence, which neither frozen market has). `edition_current_ask` holds **0** Candy asks and **496** Golazos asks: the price-only path can see Golazos, but those are the state-verified open storefront book (the 10-17 on-chain probe settled that the venue is idle, not invisible), and `ask_is_alertable` exempts that book because rows leave it when a listing closes. `alert_deliveries` for either collection in 30 days: **0** (5 subscriptions estate-wide). **Re-open if** a Golazos/Candy edition enters the deals board, or Candy gains asks (OpenSea key, #58): then the delivery must carry "no indexed sales since <date>".
   - (original item) **Alert coverage for frozen markets.** An alert on a Candy or Golazos edition must say its market has no indexed sales, never fire on a stale ask. Falsifier: a delivery with an ask older than its source's last good read.

**Later**
5. **Concierge answers for the official Yearbook / Squad Goals scoring**, only once Trevor supplies it. RPC will not publish its own rank as Top Shot's.

- ⚠ **Publishing a collection is not done until every concierge tool has been checked against it** (10-19 lesson; checklist in [concierge.md](../../reference/concierge.md), end). Panini was published 09-25 and sat three weeks with half the tools answering from tables that hold no Panini rows.

## Decisions on record (do not re-litigate)

- **RPC is READ-ONLY** (concierge rule 1). The bot never offers a buy, sell, trade, cart or gift, and never makes buy/sell calls. There are two exceptions only, both admin-only: giveaway delivery, and the swap TEST.
- **A name is not a person; a team label is not a franchise** (09-25). The league's spelling is an ALIAS, never a rename. Accent-collapsed canonical slugs stay.
- **Telegram was retired as a requirement** (R77, 10-13).
- **Points programme OFF** (10-04, Trevor).
- **No paid tier, billing, or "paying user" copy anywhere** (escalation scope, 10-11). No paid tier until 100 WAU.
- **No outreach** (Trevor). Digests stay off until C2 is resolved. *(Superseded for the account emails: the weekly portfolio email has been live since 11-03, #227. Since 11-17 it goes to every member with a week of history, not only ≥5 % movers, and the 11-08 placeholder rows that held 32 members out were switched on 11-18 with Trevor's approval. The Day-1 email has been on since 11-17.)*
- **Deal-alert zero_yield lanes and the Lillard Archive filter stay** (declined 09-25).

## Where the detail lives

- [concierge.md](../../reference/concierge.md): rules, read-only exceptions, every dated pass, tool contracts.
- [player-identity.md](../../reference/player-identity.md): resolvers, the ESPN feed, maintenance.
- [platform-review-security-marketing-seo-compliance-2026-10-11.md](../../audits/platform-review-security-marketing-seo-compliance-2026-10-11.md): C2 and M10.
- Code: `app/api/cron/weekly-digest/route.ts` (the flag), `lib/emails/sender-identity.ts`, `lib/alerts.ts`.
- Register: #8, #139, #164, #176, #183 in [known-issues.md](../../reference/known-issues.md); R73, R77 in [deep-audit-register.md](../../audits/deep-audit-register.md).

## Note — `ask_is_alertable`'s comment is stale, its logic is not (2026-10-20)

Its body says the All Day / Golazos exemption is because "the stamp is the seller's listing date". Since 10-20 evening those arms carry `floor_ask_verified_at` (a check). The exemption is still right: All Day V1 asks re-verify only weekly (#198), so a 12 h gate would silence correct alerts. The comment was left as is because the function is embedded verbatim in three pin files (`ask_is_alertable.sql`, `dispatch_due_deal_alerts.sql`, `build_deal_alerts_for_subscription.sql`), each registered in the drift guard; rewrite it the next time that body changes for a real reason.

- **2026-11-14 — exact-serial alerts see every new listing** (`20261114171316`). Pass 3 of `dispatch_due_deal_alerts` / `build_deal_alerts_for_subscription`: a Top Shot serial window of ≤ 10 serials (`alert_sub_is_exact_serial`) is served by `topshot_exact_serial_alert_deals` from every open Atlas listing of those serials (`idx_tame_open_listing_serial`, built for the Sniper's Serial # search) — a NEW listing (listed ≤ 24 h), seen ≤ 12 h (`ask_is_alertable('nba_top_shot:serial')`), every subscription filter, and for a discount sub pass 1's FMV trust (HIGH/MEDIUM, not thin, not conflated) against the EDITION FMV. Same subject key + fingerprint as pass 2, so one listing is one alert; pass 1 stops offering Top Shot edition low asks to such a sub. Payload `kind: 'exact_serial'`. ⚠ **Measured at ship:** of 23 fresh new listings on serials 100–109, 15 had a trusted FMV and **0** were at or under it — new listings are priced above FMV, so a `min_discount 0` sub with no `max_price` (the nine subscriptions from support conversation 12524, as saved) would rarely fire; with a `max_price` it is price-only and all 23 qualify. The concierge's `min_serial` description says so. **Resumed the same morning (Trevor: "Do it all") as price-only, max_price $10,000**; the first (#111, $150, NOT that edition's low ask) was enqueued at 9:44 and SENT to Telegram at 9:54 AM PT. #12524 → shipped.
- **2026-11-13 — a serial filter binds edition deals too** (`20261113184535`). Pass 1 of `dispatch_due_deal_alerts` / `build_deal_alerts_for_subscription` sends each discounted edition's LOWEST ASK and labels it with that listing's serial, but read no serial condition; a "serial 111" alert received every deal in the collection (11 wrong alerts to one collector, 11-09 → 11-11, none on a requested serial). Now min/max serial, last mint and jersey are tested on `low_ask_serial`; a NULL serial cannot satisfy one. ⚠ Reach, stated: a single-serial alert fires only when that serial IS the edition's cheapest listing — there is no per-listing pool for arbitrary serials (the 11-09 "serial-number filter across all editions" feature request is the real ask). `/alerts` shows the saved serial condition on each alert's line.

- **Cost note (2026-11-14) — RESOLVED the same morning.** The price-only pool was sized by the LARGEST `max_price` of any price-only sub across EVERY collection, so resuming the nine #12524 serial alerts at $10,000 took it 5.9k → 21,145 rows and each alerts-dispatch tick from ~55k to ~92k shared buffers (+66 %, rolled-back A/B on one instrument; durations hid it). Fixed in `20261114184950` (`dispatch_due_deal_alerts`): per-collection caps (an exact-serial sub never counts on Top Shot), and one INSERT per collection with LITERAL slug and cap. That is back to **~55–65k** buffers, pool 8,014, and every sub reads the same rows (read-only equivalence on live data: 12 price-only subs, 12,144 sub-row reads, 0 lost / 0 gained). ⚠ The first form (`20261114184324`, a correlated EXISTS per ask row) cost ~150k, and a caps JOIN ~83–92k: see database.md "UNION ALL view".
