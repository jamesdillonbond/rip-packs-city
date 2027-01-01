# @RipPacksCity post — Fri 2027-01-01: the 2026 rookie class top 10

Posted by Trevor at 1:30 PM PT: https://x.com/rippackscity/status/2139112140271481060

Drafted in one cloud thread at Trevor's request ("Let's refresh and do the rookie post today"), outside the Wednesday slot. The image in this folder is the one posted.

## What changed from the standing Wednesday format (Trevor, this post only so far)
- **Origins standard, not Rookie Debut** ("Let's use Origins standard for the price and images on this one"): each card shows the player's standard Origins /99 Moment (Series 2026-27, parallel Standard), and the low ask is that edition's.
- **Trevor posted the headline and the class total only**, with the image carrying the ten players. The ten numbered lines and their team hashtags were left out of the text, and the total line got a ⭐.

## As posted

```
The 2026 rookie class on @NBATopShot: top 10 by sales since release 📈

⭐All 53 rookies: $333,684 across 12,133 sales
```

No 2/2 reply has been confirmed as posted.

## Checked before posting
- Sales as of 1/1 12:37–1:13 PM PT (no change between the two reads), recounted from `sales` (Top Shot, `topshot_2026_rookie_players`, `price_usd > 0`). The API read $333,703 / 12,134; one Atlas/on-chain duplicate ($19, Christian Anderson Jr., 11-24) was taken out of the total.
- Stat lines: all ten matched ESPN's live box scores (`facts.espn_check`, games through 12/31).
- Origins low asks: read from Top Shot's Atlas API at 1:12 PM PT, then confirmed at 1:27 PM PT on each Moment's own nbatopshot.com page ("Lowest ask for the Standard parallel"). All matched: Dybantsa $129.99, Peterson $85, Acuff $109, Boozer $89, Wilson $75, Lendeborg $57, Thomas $82, Mara $49, Flemings $32.99, Brown $36 (and #11 Burries $28).
- #10 Mikel Brown Jr. ($7,807) was $46 ahead of #11 Brayden Burries ($7,761).
- The image was rendered with a local copy of `x-image.mjs` whose art and ask come from each player's standard Origins edition (atlas edition ids: Dybantsa 18062, Peterson 18122, Acuff 18253, Boozer 18158, Wilson 18135, Lendeborg 18264, Thomas 18436, Mara 18478, Flemings 18438, Brown 18479).

## Hashtags
Not in the posted text. For Brooklyn the draft proposed #NetsWorld (the Nets' own X account uses it this season); it is still unconfirmed as showing a logo, so it is not in `TEAM_HASHTAG`.
