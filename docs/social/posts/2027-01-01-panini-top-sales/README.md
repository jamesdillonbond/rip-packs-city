# @RipPacksCity — 2027-01-01: The biggest Panini sales since Flawless World Cup drop day

Posted by Trevor, Fri 1/1 afternoon PT: https://x.com/rippackscity/status/2139103351791046818

Image: `rpc-panini-top10.png` (the 10 biggest Panini sales, Wed 12/30 12 AM PT to Fri 1/1 11:18 AM PT, Monday top-10 layout). The buyer @singaporetexan (#2) is tagged **in the photo**, not in the text. Rendered from `items.json` with a one-off copy of `x-image.mjs` (a custom items slot, not in the repo).

Post, as posted. Trevor cut the 10 numbered lines from the draft and let the image carry the list:

```
The biggest @PaniniAmerica Blockchain sales since Flawless World Cup drop day, 12/30-1/1 📈

💰 28 Panini sales cleared $1,000 since Wednesday
```

The draft's list (it is on the image, not in the post):

1. Cristiano Ronaldo, Flawless Kaboom Black #1/1 — $45,000 · moesidani
2. Lamine Yamal, Prizm Base Prizms Gold #1/10 — $30,000 · SingaporeTexan (@singaporetexan, confirmed by Trevor 01-01)
3. Lionel Messi, Prizm Base Prizms Gold #7/10 — $17,500 · JSchlade
4. Lionel Messi, Flawless Kaboom Gold #7/10 — $15,000 · NFTPaulinho
5. Lamine Yamal, Prizm National Landmarks Prizms Gold #10/10 — $9,200 · Adlcards
6. Lamine Yamal, Flawless Base Emerald #2/5 — $3,999 · Adlcards
7. Pedri, Flawless Kaboom Black #1/1 — $3,500 · RaspySlabs
8. Lionel Messi, Flawless Base Emerald #3/5 — $3,300 · Adlcards
9. Cristiano Ronaldo, Flawless 2014 Flawless Flashback Platinum #1/1 — $3,000 · Adlcards
10. Lionel Messi, Flawless Kaboom #18/25 — $2,910 · rightturnclyde

Checked:
- Source: `panini_sales` (one row per tx), sold_at ≥ Wed 12/30 12:00 AM PT, price > 0. 1,682 sales, 28 at $1,000 or more. The drop opened Wed 12/30 at 8 AM PT, and #2 sold at 5:50 AM PT that morning, so the window is "drop day", not "since the drop".
- #4 (sku `packcard-2242_439252_12053909_1__7_10`) is not in `panini_editions`. It is identified as Messi Kaboom Gold #7/10 from Panini's own serial art, which reads "7/10".
- #3 and #5: the sold-serial art is under Panini's `pack/1039/` folder, not `pack/1038/`. Found on each card's store page. This led to the `paniniSoldArt()` fallback in `x-image.mjs`, the same day.
- No team hashtags: these are national-team cards (Portugal, Spain, Argentina), and none of them has a confirmed hashtag.
