# Scan to claim — physical cards on a profile (2026-12-22)

Trevor, 6:47 PM PT: "Keep looking at how we can build physical cards into the product. Also, I really like the 'scan
your cards to claim them into your profile' type of approach."

> **Status, 2026-12-28 ~10:30 AM PT (scheduled check).** Live for Trevor's account only (`PHYSICAL_SCAN=users`): scan one card, a
> stack or a slab label; search by name; import and export; printings; set checklists; packs opened; sealed products;
> an opt-in public section; slab disputes. The scan test passed 12-25 (nine cards, all right, none typed; 49 scanned in all,
> later cleared at his request). **His collection now:** 264 cards on 224 lines, all loaded 12-26 from binder-page photos;
> no slabs, no sealed products, no packs opened, public section not switched on. The catalogue's first all-era Sunday
> (12-27) ran clean for all six games.
> **Waiting on Trevor:** TCGplayer's say-so (draft in the Project doc `claude/tcgplayer-permission-note-2026-12-24.md`, not
> sent as of 12-28), which decides whether this opens to everyone (`PHYSICAL_SCAN=1`), and `PSA_API_TOKEN` in Vercel
> (still absent 12-28).
> **Never tested for real:** a real PSA answer, a real TCGplayer or Collectr export file, a real Japanese scan, and the
> signed-in pages on the live site other than the scanner. The dated sections below are the record; the newest is last.

## What is built (as first written, 12-22; the later sections win)

- **`/cards/scan`** (signed-in only): the camera or "use a photo" reads the identity line printed on the card with
  on-device OCR (PP-OCRv3 since 12-24, self-hosted under `/ocr/`, ~7 MB once per phone; last section). **The photo never leaves the phone**; only
  the recognised text is sent. A typed line works too. Matches show as pictures to tap, with TCGplayer market price.
  "Add to my profile" is visibly disabled until decision 1 below.
- **Games:** Pokémon (EN), One Piece, Lorcana, Riftbound. Every one prints a set code + number the scan can match
  exactly (`SSP EN 122/191`, `OP01-002`, `158/204 • EN • 1`, `OGN • 001/298`). Older Pokémon print the number only, so
  the scan offers each set that has that number and the person taps the picture. **Magic** is held back on volume
  (several times the others combined); its card line (`DSK • EN 123`) parses the same way when it is added.
- **Catalogue:** `tcg_singles` (TCGCSV), now with `set_code` and `number_key`. Recent sets refresh nightly; older sets
  on Sundays. **The first all-era fill is Sunday 12-27** — until then only the last two years of each game match.
- **Matcher:** `match_tcg_card` (service_role) behind `/api/physical/scan-match` (per-IP + site-wide caps, bounded
  read, three honest states). Parser: `lib/physical/card-scan.ts`.
- **Security:** only `/cards/scan` gets `camera=(self)`, `'wasm-unsafe-eval'` and `worker-src 'self' blob:`; every other
  page is unchanged (pinned in `__tests__/proxy-dispatch.test.ts`).

## What "claim" can honestly mean

A photo proves someone can see a card, not that they own it. So there are three kinds of claim, and the profile says
which one each card is:

| Kind | How it gets in | What RPC can stand behind | Label |
|---|---|---|---|
| **Raw card** | scan or type | the card's identity (set + number match) | "In my collection" — self-reported |
| **Graded slab** | the cert number (scan the slab label or type it) | card + grade, read from the grader's own record (PSA's free public API documents cert lookup "to display certification details in your application") | "PSA-verified card and grade" — still not ownership |
| **Vaulted / tokenized** (Courtyard and similar) | the wallet RPC already reads | real ownership, on chain | "Owned (vaulted)" — later; card identity needs a data partnership |

Rules proposed for the slab registry (the PSA Set Registry works the same way):
- **One profile per cert.** The first claim holds; a second claimant is told the cert is already on another profile and
  can ask for a review. No public "this person owns it" claim beyond what the label says.
- Disputes: a photo of the slab next to an RPC code, settled by an admin (built 12-24, last section).

## Values

- A physical card's value is **never** part of RPC FMV or the digital portfolio total. It sits in its own Physical section.
- A raw card shows the TCGplayer market price **for the card in general**, dated, with "not a value for your copy".
- A slab's value at its exact grade comes from the paid-sales rules in `README.md` (backtest gate, ranges, no borrowed
  grades). Until a sold-price feed is decided, a slab shows identity and grade with no price — never $0.
- Sports cards: PSA covers sports slabs, so **graded** sports cards can be claimed with no catalogue of our own. **Raw**
  sports cards need a catalogue (TCGplayer does not carry them) — the HCI/eBay decision in `README.md`.

## The first decisions (all four settled 12-22)

Saving is on for his account; he creates the PSA token himself (not in Vercel yet as of 12-25); the cards live on `/cards`,
with an opt-in section on the public profile; the preview is his account only.

## 2026-12-22 evening — claims are live (preview: Trevor's account only)

Trevor's calls (7:45 PM PT): scanner on for his account only; raw = self-reported, slab = PSA-verified card and
grade, one profile per cert; he creates the PSA token himself.

- **Switch:** Vercel `PHYSICAL_SCAN=users` + `PHYSICAL_SCAN_USERS=<account ids>` (`1` = every signed-in account,
  unset = off). One switch for `/cards/scan`, `/cards`, `/api/physical/scan-match`, `/api/physical/claims`; anyone
  not listed gets the same 404 as "off".
- **Table:** `physical_card_claims` (migration `20261223035250`). raw rows: one per user per catalogue card,
  `quantity` counts copies (`add_raw_card_claim`, `20261223035433`, ON CONFLICT +1, cap 999). graded rows: unique
  `(grader, cert_number)` site-wide — the second profile is refused (tested on prod in a rolled-back block).
  Signed-in clients may read their own rows; all writes go through the route (service role). No value columns.
- **Raw add:** "Add to my profile" on the scanner after tapping the card; `added_via` scan or typed.
- **Slab add:** `/cards` → "Add a PSA slab" → cert number → PSA Public API (`lib/physical/psa.ts`) → saved with
  PSA's own year / set / subject / number / grade. Checked for an existing claim BEFORE spending a PSA call;
  30 checks per account and 500 site-wide per day (PSA's limits are unpublished).
  ⚠ PSA documents the envelope but not the record's field names; the reader expects `PSACert.CertNumber` +
  `CardGrade` and FAILS CLOSED (nothing saved, "PSA answered, but not in a form we could read"). The first real
  check confirms the shape — if it reads unreadable, fix `readPsaBody`, not the route.
- **Env var for the token:** `PSA_API_TOKEN` (production). Without it a slab check answers "Slab checks aren't
  switched on yet." (503) and nothing is saved. PSA bearer tokens expire; a 401/403/500 from PSA reads
  "Slab checks are unavailable right now."
- **Prices on /cards:** TCGplayer market for the card in general (Holofoil, then Normal, then highest), read at
  view time; a failed price read says "Prices couldn't be loaded", never $0. Slabs carry no price yet.

Open: dispute path for a squatted cert (one profile per cert means first claim wins); a slab's link to the
catalogue card; profile-page display for other collectors (nothing is public yet).

### 2026-12-22 ~9:30 PM PT — slab scanning and copy counts

- **Scan a PSA slab:** `/cards/scan` → "PSA slab". The camera box moves to the label at the top of the slab; the
  same on-device reader pulls the cert number (`certCandidates` in `lib/physical/psa.ts`: 7–12 digit runs, look-alike
  letters repaired only inside a mostly-digit run, 8–9 digits first, years and grades never). The user checks the
  number against the label and taps "Check with PSA" — PSA's record, not our reading, says which card and grade.
- **Copy counts:** `/cards` raw cards have − / + (PATCH `{ id, quantity }`, 1–999, raw rows of the caller only; a
  slab is always one card). "Remove" still takes the card off.

### 2026-12-22 ~11:20 PM PT — catalogue coverage and thread close-out

- **Catalogue (`tcg_singles`) after the two one-off walks:** Pokémon 27,861 (back to 1999-01-09; 26,940 with a set
  code — the original WotC sets print none, so "4/102" offers every 4/102 and the user taps theirs), One Piece 7,662
  and Lorcana 3,652 (back to their 2022 launches), Riftbound 1,815 (2025 launch), all with set codes.
- **How it stays current:** pg_cron 1020 (`ingest-tcgcsv-sealed`, 1–6 PM PT) walks recent sets nightly and every dated
  set on Sundays (UTC snapshot day). `?all_eras=1` forces the Sunday walk for a one-off fill (cron-gated; the scheduled
  job never passes it). Recipe used 12-22: reset `sealed_ingest_state` for the singles games to `running`/cursor 0 for
  the current snapshot; add a temp pg_cron job whose command is jobid 1020's own command copied IN the database, with
  `?all_eras=1` added to its one function URL by `replace()` (the key never leaves the DB); watch until all read
  `done`; unschedule. Every write is an upsert, so it is safe to repeat. Auto mode asks before the temp job is created.
- **Waiting on Trevor:** `PSA_API_TOKEN` (production) in Vercel. The first real slab check confirms PSA's record shape;
  an "unreadable" answer means fix `readPsaBody` from the real body, never guess.
- **Follow-up:** scheduled task "RPC: card scanner catalogue + first PSA slab check (12-28)" (Mon Dec 28 10:23 AM PT)
  checks the catalogue, the token's presence and whether a slab check has worked, and appends here.
- **Still open (not started):** a dispute path for a squatted cert; linking a slab to its catalogue card; any public
  display of physical cards on a profile (nothing is public); widening the preview beyond Trevor (`PHYSICAL_SCAN=1`);
  Magic singles (held back on volume).

### 2026-12-24 — name search, printings, import, set checklists, and PSA's real limit

- **Search by name:** typing words with no card number in `/cards/scan` searches the catalogue (`/api/physical/search`, `lib/physical/card-search.ts`): every word must appear in the card's name, set, number or set code.
- **PSA:** free accounts get **100 calls a day** (psacard.com/publicapi/documentation), so the site-wide cap went from 500 to 90 (`PSA_SITE_DAILY`). PSA's published schema (`api.psacard.com/publicapi/swagger.json`, `PublicPSACert`) has the field names `readPsaBody` expects, so the "unverified shape" warning above no longer applies. The first real check is still the proof.
- **Printing** (`physical_card_claims.printing`, migration `20261224173321`): one row per card per printing. A stated printing is priced at its own market price; an unsaid one at the card's lowest; filled in automatically only when the card has one printing.
- **Import** (`/cards/import`, `lib/physical/collection-import.ts`): the file is read in the browser. TCGplayer's Product ID is our `source_product_id`, so that match is exact; Collectr rows match on game, set, number and name. A save SETS counts, so the same file twice changes nothing. ⚠ TCGplayer's SELLER export has a "TCGplayer Id" that is a SKU; it is never read as a product id.
- **Sets** (`/cards/set/<id>`, `lib/physical/set-progress.ts`): the numbered set, every card, every printing. A missing card with no price is counted, never costed at $0.
- **Cap:** 5,000 cards a profile.

### 2026-12-24, second push — public profile section and packs opened

- **Profile section:** `physical_profile_settings.visibility` is `off` (also the meaning of no row), `cards` or `value`; set by `PUT /api/physical/profile-section`. The one public read is `GET /api/public/profile/<name>/physical` → `get_public_physical_cards(uuid)`. "Not opted in", "unknown name" and "not in the preview" give the same `{ shown: false }`; a failed read is a 5xx. Held at the CDN for 60 seconds, so switching off takes effect within a minute. The page asks only when the profile's owner is in the preview, so other profiles make no extra request. An unverified slab, a cert number, a claim id and a user id are never in it.
- **Packs opened:** `physical_openings`, written only by `log_physical_opening`. The browser makes the id, and the same id again returns the saved opening and adds no card twice, so "try again" after a lost connection is always safe. A card from another set refuses the whole save. The pack price is the set's plain booster pack (`get_set_pack_price`, same rule as `isPlainBoosterPack`); no price from the last 14 days means no comparison, never a loss.
- **How the signed-in pages were tested:** the built app on this machine against a scratch Postgres with the real migrations and two real sets (765 cards), behind a small stand-in for Supabase, driven in Chrome at 320, 390 and 1280 px: search, add, import a TCGplayer-shaped file, tick a checklist, log packs with one planted save failure, and all three profile choices read back signed out.
- **Long lists:** `/cards` shows 12 raw cards before "Show all".
- ⚠ **Per-page headers need a full page load.** The camera and the reader are allowed by `/cards/scan`'s own response headers, and an in-app link keeps the previous page's. The scanner reloads itself once to pick them up (`lib/physical/scan-document.ts`). Any later page that needs its own Permissions-Policy or CSP has the same trap.

### 2026-12-24 — disputing a cert someone else added first

- One PSA cert sits on one profile, and PSA's record proves the card and grade, not who holds the slab. So the first person to type a cert gets it. The refusal (409) now carries `disputable: true`, and only then do `/cards` and `/cards/scan` offer **This is my slab**.
- `POST /api/physical/cert-dispute` stores the request in `support_conversations` (`category = cert_dispute`, `owner_key` = the account, so deleting the account erases it) and answers with a code. Asking again while it is open returns the same code. It never says whose profile the slab is on. Five new requests a day per account.
- The collector emails one photo showing the slab and the code. **That email is the notice**; nothing pages anyone.
- `/admin/cert-disputes`: ask the holder for the same photo (the draft gives 7 days and does not say who asked), then **Move** or **Leave it**. Move changes the row only if it is still with the holder shown on screen (otherwise 409), so a stale page cannot move the wrong one. If the slab moved but the request did not close, the page says both.
- No migration. The site sends no email; both drafts open in the admin's own mail app.

### 2026-12-24 — the scanner reads cards now (it never had)

**What was wrong.** On the live site no card was ever read from the camera or a photo. The reader runs in a worker, a worker obeys the policy on its own script, and `/ocr/*` carried the site-wide `script-src` without `'wasm-unsafe-eval'`. Chrome and Safari's engine both refused to compile it and the page waited for good. The 11:33 AM fix opened the camera and was recorded as fixing the photo reader too; that part was wrong. Reproduced with the live files and the live headers. Now `/ocr/<file>` has its own small policy (`CARD_READER_CSP`, `proxy.ts`), pinned by `__tests__/physical-scan-document.test.ts`.

**And it would not have read much.** Measured with a stand-in for the ten-card test: random catalogue images put on a table, tilted, blurred, lit unevenly, a third with glare, then read by the real code in Chrome.

| Reader | Camera | Photo |
|---|---|---|
| tesseract.js, as shipped 12-22, engine allowed to start | 33 of 94 | 26 of 94 |
| PP-OCRv3 with the new parser, same cards (tuned on these) | 85 of 94 | 85 of 94 |
| the same, 118 fresh cards, before any tuning on them | **101 of 118** | **103 of 118** |
| after teaching the parser what those misses showed | 107 of 118 | 107 of 118 |

- Quote the fresh-card row (86 %). The misses are mostly 200 px thumbnails and stock images with a banner across the number, which a real card is not; a real phone in a real hand is still untested.
- Of the 107 the camera read right, the catalogue listed the right card for 105, 101 of them in the first four, and usually it was the only one. The two absent are stamped or prize-pack copies filed under another set.
- 0.5 to 2.7 s a card on a 2-core machine. All six sample photos read right through the real page in Chrome and in WebKit, plus one live camera read; nothing but the card line was sent.
- **Slab labels:** 30 of 30 cert numbers read, by camera and by photo, on drawn PSA-style labels treated the same way. Real labels have more on them.
- **After the push:** the live site's own `/ocr/` files, under the live headers, read three of three cards in Chrome and in WebKit. They total 5.3 MB compressed.

**How it works.** `lib/physical/text-reader.ts` (browser) finds the lines, reads each one, and returns the text; `text-lines.ts` holds the arithmetic; `card-scan.ts` turns text into a card. Models and licence: `assets/ocr/README.md`. Only the card line is shown and sent (`cardLine`), not the rules text around it. The photo path reads the lower half, then the whole picture if that held no card number. The camera path maps the drawn guide to the frame: the preview crops the frame, and the old code read a strip lower than the box.

**Prices are credited in TCGplayer's words** (`lib/physical/price-credit.ts`) on every page that shows one, and a price beside one card links to it on `/cards` and in the scanner. Not linked yet: the set checklist and the public profile section, whose database readers do not return the address.

### 2026-12-24, evening — a stack at a time, and the list is theirs to take

- **Stack** (third choice on `/cards/scan`): the camera stays on and reads by itself. Two reads that agree make a card; it is listed, and the next one can go up. The same card held still counts once; it has to leave the picture for two reads before it counts again, so a second copy is easier with **+**. The camera lets go after 90 s with nothing new. Or **Pick photos**: up to 60 at once, one card in each, and it names the photos it could not read. Nothing saves before **Add N cards**. The rules are in `lib/physical/scan-stack.ts`.
- A card is chosen without asking only when one exact card matches, or one from the set it names. Otherwise its line waits for a tap.
- Saving sends one request per copy. A refusal keeps the card with its reason; no answer stops the run and says that copy may or may not be there; copies that landed are not sent again. The list survives a reload of the tab (`sessionStorage`).
- **The reader now reads upward and stops** at the card's number (`cardFound`), instead of reading all the rules text first.
- **Measured** through the real page with a pretend camera: 23 fresh cards, three seconds each, a shaky hand, a gap between cards. 22 of 23 listed, none wrong, none counted twice; the card shown twice in a row counted once. The same 23 as photos: 21, in 26 s, in Chrome and in WebKit. The camera run is Chrome only: the test camera does not work in WebKit here. Not covered: a real phone.
- **"Use a photo" no longer forces the camera open** (`capture` is gone), so a picture already taken can be picked. Phones still offer the camera.
- **Download my list** on `/cards` (`GET /api/physical/export`): every card and slab as a CSV with TCGplayer's product id, which our own import reads back exactly. No prices in it. A failed page fails the download; it is never a shorter file.
- **Copy this list** on a set's missing cards: plain text, for a message or a card show.
- Lookups per address went from 120 to 600 an hour, because a pile passes 120.

### 2026-12-24, night — a long list you can use

- **All of it loads.** `/cards` read the newest 500 and totalled only those. It now reads page after page by itself (`GET /api/physical/claims?offset=N`), each from where the list ends, and says how far it got. If a page fails, it says what is here and offers **Load the rest**; it never calls part of a list all of it.
- **Search, sort, narrow** once a list passes 12 lines: any words in any order (name, set, number, printing, cert), five sort orders with unpriced cards last, one game at a time, **Extras** (more than one copy) and **Printing not said**. It happens on the page, with no server read. Rules: `lib/physical/claim-list.ts`.
- **Extras** counts the copies past the first and prices those. **Copy my extras** makes a text list to offer in a trade, and appears only when the whole list is here.
- **Remove asks once more**, and says how many copies go with it.
- A change updates its own line after the server confirms it. The page used to read the whole list again after every tap.
- Checked in Chrome with 5,000 pretend cards at 390 and 320 px: nothing runs off the side, and a search shows in about 30 ms.

### 2026-12-24, late — sealed products you own

- **Sealed**, on `/cards` under the card list: boxes, bundles, tins and packs kept closed. Search the sealed catalogue (all six games), add, set the count, say what each one cost.
- One row per product in `physical_sealed_holdings` (migration `20261225052838`). The page sends the count it wants, never "one more", so a save whose answer was lost can be sent again. After a lost answer the page reads the list back.
- **Price:** TCGplayer's newest market price from the last 14 days (`get_sealed_latest_prices`). None in 14 days is "No recent price" and is counted, never $0. A failed price read says so.
- **Paid** is the collector's own number and optional; 0 is a gift. The up or down figure covers only the boxes that have both numbers, and says how many. It is before selling fees. It never touches RPC cost basis or Portfolio FMV.
- Private. The public profile section does not include it, and `/cards` and the privacy page say so. The CSV download is still cards and slabs only.
- Up to 500 different products a profile. Route `GET / PUT / DELETE /api/physical/sealed`; rules in `lib/physical/sealed-holdings.ts`.

### 2026-12-25, 12 AM PT — the opened box, the sealed file, and close-out

- **Opened a box you listed?** After packs are logged, `components/physical/OpenedSealed.tsx` lists the sealed products you
  have from that set and offers **Take one off**. It is offered, never done for you: the packs may have come from elsewhere.
  It matches on TCGplayer's set id, which both catalogues carry.
- **Download my sealed list** (`GET /api/physical/export?what=sealed`): a file of its own, with what you paid and no price of
  ours. It is separate so the cards file still goes back into the importer whole.
- `/sealed` logged one slow read at 11:13 PM PT on 12-24 (over its 10 s limit) while refreshing the Pokémon view in the
  background. The page kept its last good copy. The database was busy that hour; seen twice since 12-21, so no change made.

### 2026-12-25 — two cards, one number

Trevor's first nine real cards saved, all nine right, none typed; a few had to be picked from a list ("we should get that dialed in so no confusion"). That passes the scan test (8 of 10 without typing), nine cards in.

- **Why it asked.** Pokémon reuses numbers: 017/159 is Floragato (Journey Together) and Calyrex (Crown Zenith). 47 % of cards from 2023 on (2,817 of 5,959, 12-25) share a number with another set. The set code settles it, and the reader often had it, but the Pokédex text on the right landed between the code and the number ("JTG Ifitsenses… 052/159"), so the parser saw a bare number.
- **Now** (`lib/physical/card-tie.ts`): with several cards for a number, look in everything that was read for one candidate's set code, then its name; the name costs one more read of the top of the picture, only when still tied. The copyright year narrows what is left. Two readings that disagree, or nothing found, still asks.
- ⚠ **The year never decides alone**, though it was read right 257 times in 257. With one digit of the number misread, a wrong card from the right year fits it too (Purrloin became Sunkern).
- **A stamped reprint** (Prize Pack, Trick or Trade, World Championship…) of the same card gives way to the card's own set. "Not this one?" on a stack line brings the list back.
- **Two patterns of one card in one set** (Poké Ball, Master Ball) still ask. Only an eye can tell.
- **One card at a time** now arrives picked when there is no doubt; it always needed a tap before.
- Nothing more is sent: the name and the year are compared on the phone.

Measured on simulated phone photos of cards that share a number, 26 sets from 2012 to 2026 (high-resolution card images, tilted, blurred, a third with glare):

| | Picked by itself, before | after | Wrong picks | Still asks | No number read |
|---|---|---|---|---|---|
| Fresh cards, camera (154) | 25 | **120** | 0 | 16 (8 are patterns) | 18 |
| Fresh cards, photo (154) | 21 | **129** | 0 | 10 (9 are patterns) | 15 |
| Trevor's nine, 16 shots each (144) | 102 | **144** | 0 | 0 | 0 |

Through the real component in Chrome: six cards by a pretend camera and nine as photos, all settled, none asked. Not covered: Safari's engine this time, and a real phone.

### 2026-12-26 — the scanner waits for a printing

All 49 cards Trevor scanned on 12-25 and 12-26 were saved with no printing, though every one comes in two (Normal and Reverse Holofoil).

- **Why.** The question was on the page, the route took the answer and the table has the column. Both scanners started on "Not sure" and let the save through, so nobody was ever asked.
- **Now.** Nothing starts out answered, and a card that comes several ways is not saved until its printing is said. "Not sure" is still an answer, and saves as before. In a stack one tap answers every line still waiting ("All Normal"); a card that does not come that way keeps waiting. A second copy of such a card is its own line, because one of the two can be the reverse holo.
- **Not guessed from the picture.** The reader reads text; the shine that tells a reverse holo is not text. A printings read that failed is not asked about and does not hold the save.
- **What an unsaid printing costs** (catalogue, 12-26): the card is shown at its lowest price, so the figure can only be too low. For the scanned cards the gap was 21 cents at most. Across Pokémon, 11,238 cards have a price both ways; the reverse is a median 2.5 times the normal, and 3,030 of them differ by $5 or more.

### 2026-12-26 — binder pages by photo, and Japanese cards

- Trevor's 264 cards were read from 32 binder-page photos sent in chat and saved with `import_raw_card_claims`. That function REPLACES a quantity when the line already exists, so a later batch must send existing plus new.
- **Reverse holo from a photo:** the set-code box is white on a reverse holo and black on a normal card. Mega Evolution-era reverses show no pattern, so read the box.
- **Match on name as well as number.** Trick or Trade 2023 reuses numbers (089 is Drifloon and Sinistea).
- **Japanese Pokemon** is `game = 'pokemon_jp'` (TCGCSV category 85): 30,323 cards in 439 dated sets, 1996 on, filled 12-26. Recent sets refresh nightly, every dated set on Sundays, as English does. Undated promo groups stay out.
- **Japan is kept apart from English**, because its sets reuse English numbers (019/078 is Slowpoke and Wiglett). With no game picked, number lookups and name search leave Japan out; a Japanese set code read off the card ("s8b E 036/184") or "Pokémon Japan" picked brings it in. In S8b the mirror foil is its own product, "(Mirror Holofoil)", with the same line, so the page asks.
- **Not tested on a real Japanese scan yet.** The reader is proven on English cards; the Japanese code rules are tested on typed text only.

### ~10:30 AM PT 12-28 — scheduled check

Read-only. Nothing was changed in code or data.

1. **Catalogue: healthy.** `tcg_singles` on 12-28: pokemon 27,861 (26,940 with a set code; oldest set 1999-01-09),
   one_piece 7,664, lorcana 3,652, riftbound 1,815, and pokemon_jp 30,323 (25,574 with a set code; 1996 on). Every game at or
   above its 12-22 count, every game updated Sunday 12-27 between 1:07 and 2:57 PM PT. `sealed_ingest_state`: all six games
   (magic included) `done` for snapshot 12-27, no error. No leftover `zz-rpc-tcgcsv-%` job (0). Newest six
   `sealed-tcgcsv-ingest` runs (12-27, 5:07 to 5:57 PM PT): all `ok`, `all_eras: true`, "all resolved categories done for
   2026-12-27", nothing unmatched.
2. **Saved by Trevor:** 224 card lines, 264 copies, all `raw` via `import` (12-26, 3:43 to 3:46 PM PT, from his binder
   photos). **No `scan` rows now** — not a fault: the 49 scanned on 12-25/26 were cleared at his request 12-26 9:05 AM
   (ledger). No slabs, so nothing verified. `physical_sealed_holdings` 0, `physical_openings` 0,
   `physical_profile_settings` 0. One account has rows.
3. **PSA: `PSA_API_TOKEN` is absent** from the project's env vars (production included). No graded rows, so no slab
   check has run; the parser (`readPsaBody`) is still unproven on a real PSA answer.
4. **Errors (Vercel, past 5 days, the ten card routes):** none on any `/cards` or `/api/physical/*` route. On `/sealed`,
   the known line "[sealed] board bound [sealed/sealed_board] read exceeded 10000ms" appears **23 times** between 12-21
   8:36 PM and 12-25 7:09 AM PT, with 19 companion "revalidating cache ... Error: board" lines (the same background
   refresh failing; the page keeps its last good copy). That is about six a day over those days, more than the "once on
   12-21, once on 12-24" in the brief, but **none since 12-25 7:09 AM PT** (three days quiet). Not changed: the failures
   stopped without a fix and fell in the busy-database days; if it comes back, the read behind `sealed_board` is the
   thing to cost (blocks a call), not the timeout.
5. **Trevor's three items:** the scan test is done (12-25). Sending the TCGplayer note: not found in his Sent mail for
   the past week, so still open. The PSA token: still open.

