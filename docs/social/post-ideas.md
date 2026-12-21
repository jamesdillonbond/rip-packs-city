# @RipPacksCity post ideas — not on the calendar

Ideas Trevor wants kept for the calendar revamp. Nothing here is scheduled. When one gets a slot, move it into `x-calendar.md` with its format and delete it here.

House rules still apply to every idea: no collector named or tagged without consent, official collection accounts only, team hashtags only from `TEAM_HASHTAG`, no FMV confidence, dollars only, no buy advice.

## Ideas

### Whale Watch launch (added 11-27)

- **What:** announce /insights/whales: the collectors behind each collection's biggest sales, what they spent this week and month, and their latest big buys.
- **Data:** `whale_watch_board` (refreshed hourly); the share card at `/api/og/insights/whales` is the image.
- **Caveats to carry:** totals only, no collector named (house rule). Don't headline the single biggest Panini buy; the top Panini accounts trade big cards back and forth.
- **First draft:** `docs/social/posts/2026-11-27/whale-watch-launch-draft.md` (not posted). Re-read the numbers on the day.

### 2026 rookie year-end cut lines (added 11-27)

- **What:** what it takes today to make a 2026 rookie's top 26 (Rookie Yearbook) and top 3 (Blue Chip, All-Rookie players only) on Top Shot. One line per rookie: Moments held and RPC value at that rank.
- **Why now:** Top Shot's 2026-27 rookie leaderboards lock one week after the All-Rookie teams are named, so the lines matter more as the season goes on. It could run weekly until then.
- **Data:** `get_topshot_player_rank_thresholds(player_name)` for each `topshot_2026_rookie_players` row; the same numbers are in the "Year-end cut lines today" strip on each rookie's player page.
- **Caveat to carry:** Top Shot ranks by locked Top Shot Score; these count every Moment held at RPC value, so they are a guide.
- **First draft:** `docs/social/posts/2026-11-27/cut-lines-draft.md` (not posted). Re-run the query on the day; the numbers move daily.

### Disney Pinnacle capsule odds (added 12-06)

- **What:** "What's in a mystery capsule?" for the capsule sale that is open: the chance of each finish per capsule, what the average capsule is worth at today's prices against its price, and what one of every design costs per finish. Gingerbread Vol.1 on 12-06: $4.99 a capsule; Standard 58.5 %, Silver Sparkle 23.6 %, Golden 14.6 %, Digital Display 3.3 %; average capsule $3.65; one of every design $28 / $53 / $81 / $916.
- **Why now:** Winnie the Pooh Gingerbread Vol.1 is on sale until Tue 1/5/2027 9 AM PT and rewards locking all 15 designs in one finish. It can run once per capsule sale; the release book shows the next one the day it opens.
- **Data:** `get_pinnacle_capsule_ev('<set name>')` (odds are Disney Pinnacle's own, from its release page; values are RPC's). The page is `/disney-pinnacle/set/<slug>`, sections "Mystery Capsule" and "Set Checklist". No share card exists yet: the image would be the big-sale or top-sales house template fed the four finish rows.
- **Caveats to carry:** the odds are the issuer's, the values are today's and move; a capsule reveals one pin, not the average; no buy advice. Tag only the official @DisneyPinnacle account. Re-read every number on the day.
- **Second idea, same data:** "Price drops" — Pinnacle pins listed 10 %+ under what they recently sold for (`/disney-pinnacle/sniper`). Name pins and prices, never the sellers.

### Pulls launch + weekly best rips (added 12-20)

- **What:** announce /insights/pulls: every opened pack on Top Shot, Pinnacle, All Day and Golazos valued at today's prices and ranked against every other opening of the same pack ("Top 1% of 1,881 rips"), plus the week's most valuable Panini cards seen pulled. Could run weekly as "Best rips of the week": the top rip per collection, one line each.
- **Data:** `public_pulls_board` (every 20 min); each rip's share card is `/api/og/pulls/<collection>/<pack nft id>` and is the image. First Panini week (12-20): 37,004 cards pulled, top card Erling Haaland Mosaic Gold /10 at $3,000.
- **Caveats to carry:** rips show the opener's username on the site; in a post name nobody unless they agree (house rule) — say "a collector". Panini cards have a window, not a time, and no opener. Values are today's, not at open. Re-read every number on the day.
