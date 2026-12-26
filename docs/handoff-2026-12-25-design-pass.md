# Handoff — 2026-12-25 design pass (Cowork cloud)

**Design pass: SHIPPED in ten code pushes (the ninth and tenth, 12-26 11:40 AM and 12:51 PM PT, are Trevor's "Keep going" of 9:47 AM, section 4e; the eighth, 12-26 8:29 AM PT, is his "Work through anything else still open" of 7:44 AM, section 4d, and closes the three open design items; the first seven, 12-25: the second fixed two defects of the first, found on the live site; the third finished the second's menu fix and did the collection overview; the fourth is Trevor's "Do it all" of 7:19 PM, section 4b; the fifth, sixth and seventh are his "Leave nothing left unresolved" of 8:54 PM, section 4c); the post-deploy reads are in sections 4, 4b and 4c.** Trevor, 2:15 PM PT 12-25, from his phone: "You are our designer. Work on improving the site's graphics, UI, UX, new user onboarding flow, optimization for mobile, cleaning up clutter and extra wording and explanations … improve the scrolling and navigation, how users can find all of our features … Dig into how actual users have navigated the website over the past month."

> This session pushed to `main` directly (`add_repo`, push access confirmed by dry run). Nothing in this document is blocked on an environment limit. **Commit and push as usual.**

## 1. What a month of use showed

30 days to 12-25, read with `scripts/demand-read.sql`, per-page reads of `usage_events` (engaged visits only, internal accounts out) and Vercel Web Analytics by device.

- 458 engaged browsers, 46 signed-in members, 19 signups, 42 sign-in links requested.
- Vercel counts 421 phone visitors; its 95,723 "desktop" visitors are almost all crawlers. The phone page mix matches the engaged mix page for page, so a phone is a first-class reader here, not an edge case.
- **The largest landing is an edition page**: 138 landings, 119 of them one-page visits. From an edition page there were 140 exits against about 30 onward clicks.
- **From the home page**: a wallet look-up 39, sign-in 14, the dashboard 9, a collection's Packs or Binder 11, nothing 30.
- **From the dashboard** (about 120 moves): the challenge 20, the binder 18, pack history 16, sale history 9, nothing 36. Market, Sniper and an Insights board together: 4.
- **Members use about eight pages**: dashboard (34 members), binder (24), challenge (16), overview (12), pack history (12), packs (9), Market (9), Insights hub (7).
- **Not found, rather than not wanted**: trade room, Trade Block and Compare 0 engaged visitors; Alerts 2; Help 1; Teams 9; Sniper 9.
- **Look-up boxes**: home 51, the account-value page 25, a shared wallet page 17, the band on collection pages 15, the edition page's own prompt 5.

The full table is in `docs/strategy/features/information-architecture-2026-11-06.md` §6.

## 2. What a phone showed

390 px wide against production (iPhone 13 profile, 664 px visible), signed out, read by eye from screenshots. "Screens" below are 844 px units.

| Page | Screens | Words | First screen |
|---|---|---|---|
| Home | 11.0 | 956 | Hero and two paragraphs of copy; the first thing to tap after the search box was three screens down |
| Edition | 10.9 | 1,042 | Site header, ticker, breadcrumb, title, switcher, tabs, wallet box, jump links. Nothing of the Moment |
| Collection overview | 10.5 | 1,490 | The same chrome, then one KPI tile per row |
| Insights hub | 10.8 | 3,061 | A pitch paragraph; 1.5 boards per screen |
| Packs tab | 9.1 | 1,088 | Chrome, wallet box, then the filter controls |
| Binder | 7.2 | 626 | Clean |
| Market | 5.5 | 487 | Clean. This page is the model for the rest |
| Sign-in | 1.1 | 154 | Three numbered steps above the one field |

Under every page: about 2,800 px of footer links in one column.

## 3. What shipped

Ledger entry 2026-12-25, "Phone design pass". In order of how many readers it touches:

1. **Collection header at phone width** is the switcher and the tabs. Ended at 250 px; ends at 151.
2. **Footer** link columns fold on a phone.
3. **Edition page**: name, set and FMV first, then the Moment. The FMV line in the hero is new at every width.
4. **Wallet band**: above the page on tab pages, after the content on entity pages, absent on an edition page that has its own prompt.
5. **Site menu** on a phone: every group and page of `lib/ia.ts`, from a button in the header.
6. **Home**: stats band and "How it works" removed; collections first; hero under 75 words.
7. **Insights hub**: boards are rows on a phone.
8. **Sign-in**: one line of how, not three steps.
9. **Collection overview** (third push): the three KPI tiles are one strip on a phone, the Tools tiles are two across, and "About the Community" comes after News, Team checklists and Tools.
10. **Edition page** (third push): the look-up prompt comes after the edition's tier, series, mint, team and badges.
11. **Menu** (third push): the open sheet covers the concierge launcher too.
12. **Edition page** (third push): the six price tiles are two across on a phone (330 px, was 576).
13. **Edition page, a defect of the first push fixed in the third**: under 355 px wide the page scrolled sideways (339 px on a 320 px screen). See section 4.

Rules for whoever builds the next page: `RPC_DESIGN_SYSTEM.md` §9 ("A page's own subject goes on the first phone screen", "Copy budget").

## 4. After the deploy

Read at 390 × 844 on production after the first deploy (`c1f2f07d1`, READY 3:38 PM PT), signed out. Before figures are the same pages at 2:25 PM.

| Page | Height before | Height after | What moved |
|---|---|---|---|
| Home | 9,302 px (11.0 screens) | 5,768 (6.8) | Hero 120 → 71 words; collection tiles follow the search box |
| Edition | 9,178 | 6,704 | Name at 328 px (was about 1,100), Moment at 453, FMV in the head; no wallet band |
| Collection overview | 8,859 | 6,491 | Header ends at 152 px (was 250) |
| Insights hub | 9,116 | 5,712 | A board row is 110 px (was about 300) |
| Market hub | 4,601 | 2,369 | Footer only |
| Sign-in | 967 | 904 | One line of how |

- Footer: 808 px, was about 2,800. Menu: 62 links signed out; holds focus, locks the page behind it, closes on Escape.
- Accessibility gate (`e2e/a11y.spec.ts`) on `/`, `/insights`, `/nba-top-shot/overview`, `/login`, both themes: 0 gated.
- `e2e/mobile-layout.spec.ts` against production: 40 of 41 passed. The one failure was mine: the home page scrolled sideways at 320 px with the menu button in its header.
- **Two defects of the first deploy, both fixed in the second push of the day** (ledger, 12-25, "read on the live site"): the open menu was painted under the phone bar and the concierge launcher (the sheet was inside the sticky header's stacking context; it is now portaled to `<body>`), and the 320 px overflow above. `E2E DOM Smoke` was red on `main` between the two deploys for that one test.
- **A third defect of the first deploy, found at 5:25 PM PT and fixed in the third push.** On a screen under 355 px wide an edition page scrolled sideways (339 px at 320; Top Shot and All Day both read). The first push unwrapped the hero's info column on a phone (`display: contents`), which made the signed-out look-up prompt a grid item with no `min-width: 0` around a text input that is 274 px wide by default. It was live from 3:38 PM PT until the third deploy. No test saw it: the 320 px browser test had no edition page in its list. It has one now. I found it while measuring the price tiles at 320 px, not by looking for it.
- **The second push did not finish the menu fix.** The sheet covered the phone bar; the concierge launcher still showed over its lower right corner until the third deploy (the launcher is `zIndex: 9999` in its own file, and I had read the `--z-chat` token, 9000).
- **Pacing.** At 5:10 PM PT the count of timeout-killed pipeline runs since 2:15 PM was 6, against 0, 0 and 3 in the same window on the three days before. That is the stop line of the pacing rules, so the third push, ready at 5:36 PM, waited. Read again at 6:02 PM: 11 against 0, 0 and 4 (five more between 5:22 and 5:31 PM, after another session's code deploy at 5:11 PM), so it waited another hour. Read at 7:03 PM: no kill since 5:31 PM (0 in the last 65 minutes against 1, 1 and 3), and it went out.
- **The third deploy, read on production at 7:10 PM PT** (`9560ac637`, pushed 7:04 PM). Collection overview at 390 px, Top Shot: 6,488 → 6,029 px; the KPI strip is 73 px (247); the Tools tiles are 325 px two across, level (671); About the Community is after Tools (was above News); no sideways scroll at 390 or 320; Golazos, UFC Strike and Pinnacle read the same shape. At 1,280 px the Recent Top Sales and About pair is still side by side. The open menu covers the concierge launcher and the phone bar at 390 and 320 px on the home page and a collection page. An edition page is 320 px wide on a 320 px screen (was 339), and its look-up prompt comes after the chips and badges (805 px against 704 and 768). CI on that commit: CI, Smoke, Cadence and E2E DOM Smoke all green at 7:17 PM PT; the browser test now includes the edition page at 390 and 320 px.
- Not read by 7:17 PM: signed-in pages on a phone; the light theme beyond the edition page, the home page and the menu. Both were read that evening (section 4b).

## 4b. Evening: "Do it all" (Trevor, 7:19 PM PT)

His reply to the 7:04 PM report, read as: make each of the three open calls' proposed change, work the backlog, read the views not yet read, schedule the re-read. One code push carried all of it (ledger, 12-25, "Trevor's three calls").

- **The three calls.** The menu opens from the phone bar's first tab (MENU · MY BINDER · MARKET · PACKS · INSIGHTS; HOME gave up the slot, the sheet has a Home link and ends above the bar so a second tap on MENU closes it). The feature ticker is gone at every width; a closed market's notice bar stays. The Insights hub's headline is "What the marketplaces won't tell you."
- **Backlog items done.** Edition page: the description follows the price tiles. Home: "A price you can check" is four bullets (was seven) and the trophy-case paragraph is one sentence. Dashboard: the quick links are chips directly under the totals, led by Market and Insights. Pack history: the eight summary tiles are two across on a phone (664 px, was 940). Player pages: a 96 px portrait beside the name on a phone (the name began at 585 px, now 329).
- **Signed-in pages at phone width: read.** Method in `RPC_DESIGN_SYSTEM.md` §9 (a CSS emulation in Trevor's Chrome, since the window cannot be narrowed and the site cannot be framed). Dashboard (2,642 px tall), its Trophy Cases tab, pack history and the trade room: no sideways scroll, nothing clipped. What it found is the two fixes above (the quick links, the pack history tiles). Limits: it does not cover layout decided in script, and nothing was read on a real phone.
- **Light theme at 390 px: read** on the home page, an edition page, the Insights hub, sign-in, the menu, a collection overview, the Packs tab, the binder, a player page, a team hub and Help. Nothing to fix.
- **Packs tab controls: left as they are.** The filters already fold behind one button on a phone; the one-line "Sorted cheapest pack first" note is a tested part of the default sort.
- **Read on production at 8:26 PM PT** (`64dceb89a`, pushed 8:22 PM). Phone bar at 390 and 320 px on the home page, a collection overview and sign-in: MENU · MY BINDER · MARKET · PACKS · INSIGHTS, five equal tabs 60 px tall; no menu button in either header; MENU opens the sheet (63 links signed out, a Home link), the sheet ends at 604 px where the bar begins at 603, the concierge launcher is covered, MENU shows red, and a second tap closes it and gives the scroll back; no sideways scroll at 320. No ticker at 1,280 px on Top Shot, Golazos or UFC Strike. The Insights headline and the home page's four bullets read as written. Edition page: price tiles at 1,176 px, description at 1,509; 320 wide at 320. Player page: 96 px portrait beside the name, name at 329 px (was 585); fits 320. Signed in, by the same CSS emulation: the dashboard's six chips are 44 px tall and sit between the totals (284 px) and the value chart (583). CI on that commit: CI, Smoke, Cadence and E2E DOM Smoke all green at 8:36 PM PT.
- **The usage re-read is scheduled**: a one-off task, 2027-01-08 1:40 PM PT, "RPC design pass: usage re-read". It lives outside this thread.

## 4c. Night: "Leave nothing left unresolved" (Trevor, 8:54 PM PT)

The 8:40 PM report listed four items still open. His reply: "Keep going and do everything you can. Leave nothing left unresolved". Three code pushes followed, each after a fresh phone read.

**Fifth push, `af4b1a27c`, 9:47 PM PT.** Read on production at 9:54 PM at 390, 320 and 1,280 px; CI, Smoke, Cadence and E2E DOM Smoke green.

| Page | Before | After |
|---|---|---|
| Market tab, filter card at 390 px | 353 px | 214 px folded (367 open); first listing at 611 px |
| Market tab, first screen | a table whose price columns are off the right edge | the grid, price on every card; desktop still the table |
| Binder with a wallet, 390 px | 32,061 px, 100 cards a page | 11,373 px, 25 a page ("SHOW 25 MORE") |
| Pack page, name | 642 px, under the 260 px art | 293 px, art under it |
| Edition page, name | about 306 px | 261 px (breadcrumb one line) |
| Trophy Case Challenge board | 24,504 px | 4,950 px; "Show all 20 entries" opens the rest |
| Squeeze board, first figure | about 1,300 px | 994 px (four supply ranges behind one button) |
| Overview, catalog links | 1,072 px, one per row | 532 px, two per row |
| Dashboard, Panini username card (signed in) | 40-word explanation above the linked username | explanation gone; 29 words in the card |

- **Market tab.** The price, discount, set / series / team / badges and owned controls fold behind "Filters", which counts the filters set inside it. With no view picked a phone gets the grid; only a pick is written to the address, so a link shared from a phone still opens as the table on a desktop.
- **Breadcrumb.** One line on a phone; the current page is not drawn there (it is the heading beneath) and stays in the DOM for screen readers. The sticky jump-link row stays above the name: it is Trevor's own 11-28 ask.
- **Left as they are, on purpose.** The wallet band stays at the top of the Market, Packs and Sniper tabs (15 look-ups in the month, the third-largest source). The Market Cap footnote stays: it says what the figure covers.

**Sixth push, `89365ad06`, 11:22 PM PT.** Read on production at 11:27 PM at 390, 320 and 1,280 px. CI, Smoke and Cadence green. **E2E DOM Smoke went red on it, and that was this push's defect** (below).

- **Binder filters.** The five selects fold behind "Filters" on a phone; the search box and the league chips stay. Filter block 211 px → 88; the first card at 1,304 px, was 1,427.
- **Three long board intros** are three lines and "More" on a phone (`components/ui/ClampOnPhone.tsx`): Autographs 203 px → 100, the RPC Index 195 → 132, Trade In or Sell 158 → 100. Description only. The trade-in boards and the deals board are not clamped, because their caution ("confirm in the Top Shot app before you trade in", what the board excludes) is part of the same paragraph; Courtyard is not, because a clamp saved 25 px.
- **Fast Break, "How the field did".** On a phone the four columns were crushed (a row ran about 180 px). The table keeps a 420 px minimum there and scrolls sideways in its card, like the site's other tables, and the "(322 of 2,078)" count sits under the percentage: 1,626 px → 1,050.
- **Sets tab with no wallet.** A full-screen minimum left a blank screen between "No wallet loaded" and the catalog links (the page 3,124 px → 2,828 at 390 px); removed for that state.
- The fold buttons are uppercase, like the chips beside them.

**The defect of the sixth push: a red E2E DOM Smoke for 40 minutes.** `e2e/mobile-layout.spec.ts` has a test that loads the binder on a phone and waits for a visible `<select>` before measuring every control against iOS's 16 px zoom floor. Folding the selects made that wait time out. Nothing a visitor sees was wrong, but the deployed-bundle check of the 16 px rule measured nothing while it was red. The daytime monitor filed it at 11:33 PM PT; the other session fixed the test at 12:02 AM (`98c848618`: open the fold, then measure). Cause on this side: `npm run preflight` does not run e2e, and `e2e/` was not searched for a selector on the controls being folded. Now pinned: `phone-design-pass-round-three-2026-12-25` fails if the binder folds its selects and that e2e stops opening the fold. Rule added to `RPC_DESIGN_SYSTEM.md` §9 and `docs/reference/testing-and-ci.md`.

**Seventh push, `498cd9d87`, 1:35 AM PT 12-26, after an hour's hold.** It was ready at 12:33 AM. Statement-timeout kills in the last 65 minutes then read 5, against 1, 0 and 1 in the same window on the three nights before: 4 above the highest, and pacing rule 5 stops code pushes for an hour at 3. Read again at 1:34 AM: 2 against 0, 0 and 2, so it went out. Read on production at 1:41 AM.

- **Sets tab with a wallet.** A wallet with 291 sets was 50,972 px on a phone (one card a row), the only one of Top Shot's eight tabs over 10,000 px with a wallet loaded. A phone now lists the first 24 in the chosen sort, then "Show all 291 sets": 6,883 px at 390 px, 7,523 at 320. The button opens all 291. A desktop lists them all, three across, as before.
- It also pins the pair that went wrong at 11:22 PM (the binder's fold and the e2e that measures its selects).

**Audits.** 19 pages at 8:55 PM and 28 more at 10:19 PM, signed out, production, 390 px (the first also at 320): no sideways scroll on any of the 47. Every Insights board's intro was measured (22 to 115 words; nine over 60). Every Top Shot tab was measured with a wallet loaded at 11:30 PM (Packs 5,203 px, Hot Floors 3,823, Market 9,308, Sniper 8,772, Play 1,797, Analytics 9,653, Sets 50,972).

**Pacing.** Code pushes at 9:47 PM, 11:22 PM and 1:35 AM (the one before them 8:22 PM). The other session deployed code at 10:50 PM and 12:02 AM; each of this session's pushes went out more than 30 minutes after the other's deploy and more than an hour after its own last. Statement-timeout kills in the 65 minutes before each push: 2 (against 0, 0, 2 on the three days before) and 1 (against 4, 1, 2). At 12:34 AM the same read was 5 against 1, 0, 1, and the third push waited an hour; at 1:34 AM it was 2 against 0, 0, 2. The other session held its own push behind this one and follows at least 30 minutes after it.

## 4d. Morning 12-26: "Work through anything else still open" (Trevor, 7:44 AM PT)

One code push, `03728cb6e`, 8:29 AM PT. Read on the live site at 8:39 AM PT at 390, 360, 320 and 1280 px.

| Item | Before | After |
|---|---|---|
| Trade-In Auctions intro, phone | 115 words, 279 px | 63-word description folded to 3 lines with "More"; the caution on its own line under it; 163 px to the end of the caution |
| Top Shot This intro, phone | 75 words, 203 px | 58 words, folded to 3 lines; caution on its own line; 163 px |
| Below FMV intro | 63 words, 167 px | 56 words, 139 px; not folded |
| Fast Break "How the field did", phone | table 420 px wide in a 316 px card, Cleared off the screen | each night: night, lineups, cleared on one line, target under them; no sideways scroll at 390 or 320 px; section 1,106 px at 390 |
| Sniper header actions, phone | REFRESH wrapped to a second line; deal count strip ended at 766 px | one line at 360 and 390 px; strip ends at 686 px. Two lines at 320 px |
| League chips, binder at 320 px | "WNBA" past the group's border | wraps inside it |

- **A caution is never behind the fold.** On both trade-in boards the fold holds the description only; "Check it in the Top Shot app before you commit" and "Confirm eligibility in the Top Shot app before you trade in" are separate paragraphs after it, in the intro's size and colour. Below FMV's whole intro is what the board leaves out and what a big gap can mean, so it was shortened and left open.
- **Wording only.** No figure, rule or ranking changed on any of the three boards.
- **Sniper.** The words "Listing" and "REFRESH" and the serial search's helper sentence are clipped for sight on a phone and kept for screen readers. The filter controls themselves were left: each is in use. First deal on a phone is still under the filters; the gain here is 80 px, not a fold.
- **Desktop** is unchanged on all of it (the recap is the same table, 578 px; Sniper buttons keep their words).
- **Lint ratchet.** The first preflight failed there: `role="cell"` on a `td` and `role="rowgroup"` on thead / tbody are two jsx-a11y rules outside the baseline. Removed; roles stay on the table, rows and headers. Rule in `RPC_DESIGN_SYSTEM.md` §9.
- **e2e.** `/nba-top-shot/fast-break` is in the 320 px list now.
- **Pacing.** Statement-timeout kills in the 65 minutes before the push: 1, against 0, 5 and 1 on the three days before. No other session's deploy in the 30 minutes before it.

## 4e. Midday 12-26: "Keep going" (Trevor, 9:47 AM PT)

Two code pushes: `c473bb445` at 11:40 AM PT and `9763b77f5` at 12:51 PM PT. Read on the live site at 11:50 AM and 12:59 PM PT at 390, 320 and 1280 px.

**A correction first.** The 8:40 AM report said the Sniper's first deal sat under "about 700 px of filters" and that folding them was Trevor's call. That was wrong. The Sniper's filters have folded behind its own FILTERS button on a phone since before this pass. What sat above the first deal was page chrome, two rows of tier tabs and a stats strip. Those are what changed.

| Page, at 390 px | Before | After |
|---|---|---|
| Top Shot Sniper, first deal | 751 px | 641 px (710 at 320 px, was 869) |
| Pinnacle Sniper, first deal | 824 px (fourteen variant chips, 284 px) | 562 px (one picker) |
| UFC Strike Sniper, page | 18,587 px (100 cards) | 6,974 px (25 cards, "SHOW 25 MORE") |
| Pinnacle overview, News & Updates | 11 items, about 1,500 px | 3 items and "Show all 11 updates", 563 px |
| Compare collections, intro | 189 px | 95 px (three lines and "More") |
| Ballerz overview, intro | 187 px | three lines and "More"; "Ballerz are not priced" on its own line |
| Panini Packs, note | 307 px | 205 px ("How pack EV is modeled" opens the method sentence) |
| Panini Packs, league filter | 18 chips, 272 px | one picker, 44 px |
| Panini Sniper, league filter | 18 chips, 312 px | one picker, 44 px |

- **Sniper tier tabs.** One row that scrolls sideways, with FILTERS fixed at its end. More than eight tabs (Pinnacle) is the phone's own picker. The stats strip lost the 24 px between its wrapped lines.
- **A phone pages Sniper cards by 25**, as the binder does since 12-25. A desktop still pages by 100.
- **News & Updates** shows the newest three on a phone. Four or fewer are shown whole (Top Shot has four). A desktop lists all.
- **Folds.** Compare collections, the MFL intro and the Ballerz intro are three lines and "More". On the Panini Packs note only the method sentence folds; what the figures are and how far to trust them stay drawn.
- **"League or brand" filter** on every Panini and Candy tab: one picker on a phone when there are more than eight choices (18 on Panini, 9 on Candy). Picking NBA on Packs read "Showing 64 of 395 packs · NBA". A desktop keeps the chips.
- **No sentence was removed and no figure changed.** A desktop draws every one of these pages as before, except that "Ballerz are not priced" is now its own line there too.

**A defect of the ninth push, fixed by the tenth.** The ninth put the picker on the Panini Packs *sport* filter. The post-deploy read found the chips still on the page: the live page draws the "League or brand" bar, and the sport filter is only the fallback shown when the league index cannot be read. Nothing was broken for a visitor; the change simply did not reach the control it was meant for. The 11:38 AM ledger entry said otherwise for 70 minutes and carries its correction in place. Cause: that one change was written from a screenshot and the source, not previewed on the live page's own DOM as the others were.

**How it was found.** Two scans at 390 px, each started 30 minutes after the last deploy, two pages at a time: all 145 smoke-test routes for runs of prose of 28 words or more, and 74 tab pages for wrapped chip rows 150 px or taller. No page scrolls sideways.

**Left as they are, on purpose.** The Panini Sniper and Analytics notes, the Pinnacle and Golazos pack-model notes and the Market Cap footnote (each is a caution or an inclusion rule); Help pages (prose is the page); the 40 to 57-word board intros (inside the copy budget); the wallet band above the tabs (a look-up source). The Ballerz "All 55 teams" list is already behind a disclosure.

**Pacing.** Other sessions deployed code at 10:09, 10:40, 11:07, 11:49 AM and 12:20 PM PT. The ninth push was ready at 10:41 AM and waited an hour for a 30-minute gap. The 11:49 AM deploy landed nine minutes after it. Statement-timeout kills in the 65 minutes before each push: 2 (against 0, 5, 1 on the three days before) and 4 (against 2, 2, 10).

## 5. What is still open

1. **A real phone.** Everything was read in emulation (a phone profile in headless Chromium signed out; a CSS emulation signed in). Trevor's own phone is the first real one. Three pieces depend on the browser itself: the "More" fold uses the browser's own line clamping (if Safari does not clamp, the paragraph shows whole), the Fast Break recap uses `subgrid` (Safari 16 and later), and the new pickers are the phone's native select, whose look is the phone's, not the site's.

Nothing else is open on the design list. The 12-26 8:40 AM list's second item (Sniper filters) was a misreading, corrected in section 4e.

## Queued for Trevor / Claude Code

1. **[P3, scheduled, 0 nights] Usage re-read on 2027-01-08**, 1:40 PM PT, one-off scheduled task "RPC design pass: usage re-read": engaged browsers on Trade, Teams, Sniper, Alerts and Help; edition landings that see a second page (was 19 of 138); look-ups from the edition prompt (was 5) and the band (was 15); moves out of the dashboard to Market, Sniper or Insights (was 4 of about 120). The date was first written here as 2026-01-08, the wrong year.

2. **[P3, Trevor, 1 night] Look at it on your phone.** Nothing in this pass was seen on a real one. The places most changed: the phone bar's MENU tab, the Market tab (grid first, Filters button), your binder (25 a page, Filters button), a pack page, the Sets tab ("Show all"), the "More" button under board intros, the Fast Break page's "How the field did", the Sniper tab (tier row, 25 deals a page), and the Panini Packs tab (league picker).

Closed 12-25 7:19 PM PT by "Do it all": the Insights headline, the desktop ticker, the phone bar's first tab. Closed 12-25/26 by "Leave nothing left unresolved": the breadcrumb, the catalog links, the Panini card's explanation. Closed 12-26 8:29 AM PT by "Work through anything else still open": the three open design items (board intros, Fast Break recap, Sniper action row). Done 12-26 by "Keep going": section 4e.
