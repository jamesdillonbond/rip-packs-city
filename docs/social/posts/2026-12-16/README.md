# @RipPacksCity — 2026-12-16: Blazers Legends: 3J reward packs claim post

Drafted 7:47–7:59 PM PT 12-16 in a Cowork thread, right after Trevor opened the drop (`blazers-legends-3j-reward-pack`, opened 7:13 PM PT 12-16). **Drafted, not yet confirmed posted** — add the post link here when Trevor shares it.

Modelled on the Dame Time claim post: https://x.com/rippackscity/status/2120326867857408478 (11-10, 5:24 PM PT) — "Finish the challenge. Rip the pack." text, and a 21 s screen-style video: pack tear → Moment reveal → end card.

Video: `3j-reward-packs-claim.mp4` (21.5 s, 1080×1350, 30 fps, silent).
1. Foil red pack, "Blazers Legends: 3J / Reward Pack / 2 Moments inside" — shakes, tears, flash (5.2 s).
2. Reveal over rays (7.0 s): Slot 1 = CJ McCollum S2 Base Set · Common; Slot 2 = "?" card that flips to CJ McCollum S2 Holo Icon · Legendary /99. Art is Top Shot's own edition thumbnail (`assets.nbatopshot.com/media/<momentId>/image?width=720`) for pool Moments 4654545 and 15160309, which sit in **different** packs, so the video shows no real pack's contents. No serials on the cards.
3. "Slot 2 · the chaser — In the pool" list (4.8 s).
4. End card: "Finish the challenge. Rip the pack. Delivered straight to your Top Shot account. rippackscity.com" (4.5 s).

Trevor's calls in the thread: Moment thumbnails on the reveal like Dame Time (the 3J hype video's no-player-art cut does not carry over); both reveal Moments must be CJ; no "Sample Pack" text on the pack (and still never a real pack number).

Rebuild: `video-render-scenes.py` (shared helpers + pool scene) and `video-render-claim.py` (the four scenes) — PIL frames piped to ffmpeg, one file per scene, concat with `-c copy`. Paths inside point at the Cowork sandbox (`/home/claude/rpc/public/...` for the logo and fonts, `/home/claude/vid/art/` for the thumbnails); repoint before re-running.

Post 1 (attach the video):

```
Finish the challenge. Rip the pack. 🏀

Every collector who completed the Blazers Legends: 3J Trophy Case Challenge on Rip Packs City gets a 2-Moment Blazers @NBATopShot reward pack, delivered to their Top Shot account in seconds.

Who's pulling the CJ S2 Holo Icon /99? 👀

#RipCity 🍷
```

Post 2/2 (reply):

```
Claim your pack here 👇
https://www.rippackscity.com/giveaways/blazers-legends-3j-reward-pack
```

No finisher count in the text (the 3J posts carry no counts); Dame Time's led with "27 collectors completed". If wanted: 17 external finishers.

Drop state at drafting (7:47 PM PT 12-16): open, 30 packs, 7 claimed. At 5:53 PM PT 12-18: 14 claimed, 28 Moments delivered, 0 delivery errors.
