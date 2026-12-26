# Handoff — 2026-12-25 design pass (Cowork cloud)

**Design pass, first day: SHIPPED in four code pushes (the second fixed two defects of the first, found on the live site; the third finished the second's menu fix and did the collection overview; the fourth is Trevor's "Do it all" of 7:19 PM, section 4b); the post-deploy reads are in sections 4 and 4b.** Trevor, 2:15 PM PT 12-25, from his phone: "You are our designer. Work on improving the site's graphics, UI, UX, new user onboarding flow, optimization for mobile, cleaning up clutter and extra wording and explanations … improve the scrolling and navigation, how users can find all of our features … Dig into how actual users have navigated the website over the past month."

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

## 5. Design backlog, in the order I would take it

1. **Edition page above the name**: the jump-link row and the breadcrumb still sit between the tabs and the name on a phone (the name is at about 306 px).
2. **Collection overview**: the 16 "Explore the catalog" rows are one per row (about 960 px), and the Market Cap footnote is 45 words.
3. **Dashboard, Panini username card**: the explanation paragraph still shows above a username that is already linked.
4. **A real phone.** Everything above was read in emulation (a phone profile in headless Chromium signed out; a CSS emulation signed in). Trevor's own phone is the first real one.

## Queued for Trevor / Claude Code

1. **[P3, scheduled, 0 nights] Usage re-read on 2027-01-08**, 1:40 PM PT, one-off scheduled task "RPC design pass: usage re-read": engaged browsers on Trade, Teams, Sniper, Alerts and Help; edition landings that see a second page (was 19 of 138); look-ups from the edition prompt (was 5) and the band (was 15); moves out of the dashboard to Market, Sniper or Insights (was 4 of about 120). The date was first written here as 2026-01-08, the wrong year.

Closed 12-25 7:19 PM PT by "Do it all": the Insights headline, the desktop ticker, the phone bar's first tab.
