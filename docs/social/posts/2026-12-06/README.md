# @RipPacksCity — 2026-12-06: The RPC Weekly Pack Drop Report, 12/6-12/13

Posted: https://x.com/rippackscity/status/2129625623421468901 (Sun 12/6, morning PT). Image: `rpc-sun-1.png` (9 cards, each with the drop's own art; Gingerbread is a crop of Pinnacle's release banner).

Post 1:

```
The RPC Weekly Pack Drop Report, 12/6-12/13 📦

🏀 @NBATopShot: Origins Case ($2,500, 57 made) — pre-orders close Wed 12 PM PT
🏀 @NBATopShot: Origins Box ($250, 1,732 made) — pre-orders close Wed 1 PM PT
🏀 @NBATopShot: Origins Collector Pack ($29, 4,957 made) — pre-orders close Wed 2 PM PT
🏈 @PaniniAmerica Blockchain: Mangaverse Football Packs ($15, 3 cards) — drops Fri 8 AM PT
🏀 @NBATopShot: Caleb Wilson Origins Tip-Off Pack ($10, 3 Moments) — pre-orders Mon 12–4 PM PT
🏀 @NBATopShot: AJ Dybantsa Origins Overtime Pack ($5, 3 Moments) — drops Thu 12 PM PT
🏀 @NBATopShot: Darryn Peterson Origins Overtime Pack ($5, 3 Moments) — drops Fri 12 PM PT
📌 @DisneyPinnacle: Winnie the Pooh Gingerbread Vol.1 ($4.99, Open Edition) — capsules until Tue 1/5 9 AM PT
🏀 @NBATopShot: Origins Trade Ticket Pack (trade tickets, 3 Moments) — drops Wed 12:30 PM PT
```

Post 2/2 (reply):

```
Learn more about this week's drops here 👇
https://www.rippackscity.com/insights/drops?w=1206
```

## How the copy got here (Trevor's calls, 12-06)

- The script's first draft had 5 drops. **"Keep digging and looking for more"** found four live drops no post had named: the Origins Case, Box and Collector Pack (priority-access pre-orders opened Thu 12-03, so the 36 h "already on a report" rule dropped them; public pre-orders open Tue 12-08), and Pinnacle's Winnie the Pooh Gingerbread Vol.1 (capsules from Tue 12-01, the day after the 11-29 report). Fixed in `x-draft.mjs` / `x-image.mjs` the same day: a drop opened since last Sunday is carried over only when an archive here names it.
- **"We need an image for the one missing"** → Gingerbread had no pack art in any feed; the card uses a crop of the release banner from disneypinnacle.com/releases.
- **"We need number of trade tickets required"** → not published anywhere readable on 12-06: Top Shot's listing says "for trade tickets only", the drop guide gives 10,000 / up to 150 per collector, and `PDS.getDistInfo(8973)` carries no `price`. Earlier trade ticket packs were 10; posted as "(trade tickets, 3 Moments)" rather than assume it.
- **"I don't think we need the team hashtag today"** → #SeeRed / #ForTheDistrict / #TakeNote taken off the Wilson, Dybantsa and Peterson lines for this post (standing or not: undecided).

## Checked (9:03 AM PT)

- nbatopshot.com: Case $2,500 / "Limited to 57", Box $250 / 1,732, Collector Pack $29 / 4,957; pre-order countdowns end Wed 12 / 1 / 2 PM PT. Caleb Wilson Tip-Off $10, 3 Moments, "Starts Tomorrow at 12:00 PM PST" (the 4 PM PT close is from Dapper's description, "3:00 to 7:00 PM ET"; Boozer's Friday pack "Ended Friday at 4:00 PM PST").
- blog.nbatopshot.com/posts/origins-drop-guide: Overtime packs a new one each weekday from Thu 12/10 ($5, first come from 3 PM ET per the book); Trade Ticket Pack Wed 12/9 3:30 PM ET.
- Panini store: 2026 Panini NFT Mangaverse Football Packs, $15, 3 NFTs, Fri 12/11 8 AM PT, 13,136 packs; American football ("Gridiron greats … football legends and collegiate rising stars").
- disneypinnacle.com/releases: Gingerbread Vol.1 $4.99 mystery capsules, Dec 1 9 AM PT – Jan 5, 2027 9 AM PT.
- Left out: 2026 WNBA Vault Pack (Dapper's book to 12/30, not on Top Shot's site); LaMelo Ball Top Shot This Pack (opened 11-30, not on Top Shot's site, 66 resale listings); Candy (candy.io/drops empty; the ICON Buyback runs to 12/11 — not a drop); All Day, Golazos (no dated drop). Not posted, offered as extras: the Wilson Tip-Off trade-in auction, upgrade auctions group 3, Collector Pack and Overtime trade-in auctions.
