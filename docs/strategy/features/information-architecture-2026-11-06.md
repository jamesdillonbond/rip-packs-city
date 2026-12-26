# Information architecture — one home for every feature (2026-11-06)

**Trevor, 8:01 PM PT:** "The homepage/dashboard is very cluttered with random stuff everywhere. We need to have a more cohesive, organized strategy to home all our features."

This is the strategy. It is deliberately small: **three homes, one job each; one feature taxonomy that every navigation draws from; nothing new built.** Every surface we have today keeps its URL — this moves *entry points*, not pages, so SEO is untouched and every phase is revertible by itself.

---

## 1. Diagnosis (measured, not felt)

| where | what a visitor sees | the problem |
|---|---|---|
| **Global header** | one link per collection (7) + Blog · Analytics · My Teams · Alerts | Collections are *scopes*, not features. Nothing says Market, Packs, Trades, Insights, Collectors. |
| **Mobile bar** | Home · Market · Sniper · My Binder | A *different* four. "My Binder" is not a word used anywhere else. |
| **Dashboard header** | Sniper · Pack History · History · Alerts · Email settings · Edit profile | A *third* nav: two site features (Sniper, Alerts) mixed with four personal pages. |
| **Dashboard body** | public-profile share card → Trophy Case → 3 stat tiles → "Set up alerts" card → "Trade Moments" card → trade-in link → More trophy cases → Saved wallets (+ Panini username) → Favorite collections → Friend activity | **Eleven sections in the order they were built.** Two promo cards in the middle of personal data. The thing it is *for* (what do I own, what is it worth) is the fourth section. |
| **Homepage** | hero → 7 collections → "Things Top Shot won't tell you" → Fast Break → two pitches → Trophy case → signup → "Find your edge" | Eight pitches, no map. A visitor cannot find Trades, Packs, Players, Teams or the 36 insights boards from it. |
| **Reachable from NO nav** | `/trades`, `/trades/block`, `/teams`, `/players`, `/trophy-challenges`, `/market`, pack EV, sets, badges, challenges, hot floors, offers, special serials, rewards, help, 36 of 37 insights boards | ~45 surfaces; most are only found by URL or by a link buried inside another page. |

The cause is not any one decision. Each feature shipped with its own entry point where it was convenient that day, and nothing ever assigned it a *home*.

---

## 2. The model: three homes, one job each

### Home 1 — **Homepage** (`/`, signed out): *"What is this, and where do I start?"*
One promise, the wallet/username search, then **the four pillars as four doors** (below), then proof (live numbers, a real trophy case), then the signup. Not a feature catalogue; the pillars are the catalogue. Everything currently pitched on the homepage (Fast Break, "Things Top Shot won't tell you", trophy case) lives *inside* a pillar, not beside it.

### Home 2 — **Global navigation** (header + mobile bar + footer): *"Take me to the feature."*
Features grouped by the collector's **job**, not by collection and not by when we built them. The same groups, in the same order, in all three places — the mobile bar shows MENU · MY BINDER · MARKET · PACKS · INSIGHTS (Trevor 12-25: the first slot opens the site menu, every group and page of the registry; it was HOME, which duplicated the logo. Trevor 11-07: the binder second, before Market — the one personal page that earns a tab, auth-free; Trade has no public hub a phone visitor needs in the bar).

| group | job | what lives there (every existing URL, nothing new) |
|---|---|---|
| **Market** | *what is it worth, what should I buy* | `/market` · Sniper (`/<c>/sniper`) · Hot floors · Offers / offer spread · Underpriced serials · Serial premiums · Top sales · Market pulse · Market cap |
| **Packs** | *should I rip, what did I pull* | Pack EV (`/<c>/packs`) · Pack Sniper · Pack drops · Pack reality · Pack market (TS / AD) · Chase left · `/dashboard/packs` (your pack history) |
| **Insights** | *what is happening that the marketplaces won't tell me* | `/insights` as the index, boards grouped under the headings above (squeeze, scarcity, rookies, first mint, set completers, autographs, parallels, account value, new collectors, trade-in, trophies, TC report) |
| **Collectors** | *people, teams, players, challenges* | `/players` · `/teams` (franchise hubs) · `/my-teams` · `/trophy-challenges` · public profiles · special-serial owners · Fast Break |
| **Trade** | *swap, post, trade in* | `/trades` (room) · `/trades/block` · Top Shot This trade-in finder |
| **Me** (avatar) | *my collection* | Dashboard and its tabs (below) · Alerts · Email settings · Edit profile · Help |

Per-collection pages keep the shared `[collection]` tab bar exactly as it is — that bar is the *scope* switch, the header is the *job* switch. Collections move from the header to a **collection switcher** (the existing `CollectionSwitcher` pattern) that persists the choice, so "Top Shot / All Day / …" is one control, not seven links.

### Home 3 — **Dashboard** (`/dashboard`, signed in): *"My collection — what I own, what it's worth, what I'm showing off."*
Five tabs, personal data only. Anything that is a *site feature* leaves (it has a home in the header now); anything that is a *setting* goes to Settings.

| tab | contents (today's sections, re-homed) | leaves the page |
|---|---|---|
| **Overview** (default) | stat tiles **first** (moments · FMV · collections) → one text-only **Tools** line (Sniper · Alerts · Trades · trade-in value — the first-run tour anchors to Sniper here, and until Phase 2 lands these four have no other signed-in entry point) → Saved wallets + Panini username → Friend activity. The "pin a moment" onboarding prompt stays here for a collector with nothing pinned. | the "Set up alerts" and "Trade Moments" promo cards; Favorite collections (→ Settings) |
| **Trophy Cases** | main case (sort / arrange / captions) → challenge entries → extra cases → public-profile share card (the share belongs *with* the thing being shared) | — |
| **Packs** | today's `/dashboard/packs` | — |
| **History** | today's `/dashboard/history` | — |
| **Settings** | Favorite collections · Email settings (`/dashboard/notifications`) · Edit profile · Saved-wallet management | — |

The dashboard header's six links collapse to the five tabs; Sniper and Alerts stop being dashboard links because the header owns them.

---

## 3. Rules that keep it from re-cluttering

1. **A new feature ships with a home assigned** — one of the five groups, or one dashboard tab — in the same commit, or it does not ship. The registry below is the source: `lib/ia.ts` exports the five groups and every surface's membership; header, mobile bar, footer and `/insights` index all render from it (one registry, three renderers — no hand-curated link lists to drift, per the standing allowlist-vs-registry rule).
2. **Promo cards do not live on the dashboard.** A collector who is signed in is not a prospect. Feature discovery is the header's job.
3. **The homepage pitches pillars, not features.** New features earn a line inside a pillar's door, not a new homepage section.
4. **Each nav shows the same groups in the same order.** Mobile shows fewer, never different ones. (11-07: the anon homepage's own landing header was a fourth vocabulary — Insights · Collections · How it works · Free account — and now renders the five public groups from the registry too; `component-HomePageMarketing` pins it.)
5. **No collection in the global header.** Collection is a scope the switcher holds; it is never a destination of its own.

---

## 4. Phases — each shippable and revertible alone

| phase | what | risk | needs Trevor |
|---|---|---|---|
| **P1 — Dashboard tabs** ✅ shipped 2026-11-06 8:25 PM PT | Five tabs on `/dashboard` (Overview · Trophy Cases · Packs · History · Settings; Packs/History are the existing pages); sections re-homed per §2; promo cards removed; `?tab=` deep links; the first-run tour announces each step (`rpc:tour-step`) and the dashboard opens the tab that holds the anchor | low — one client file, no URL change | Trevor said yes to all three forks ~8:05 PM PT |
| **P2 — `lib/ia.ts` + header/mobile/footer** ✅ shipped 2026-11-06 8:49 PM PT | The registry; the five groups rendered in all three navs; collection switcher replaces the seven links; `/insights` index grouped from the same registry | medium — the header is on every page; nav links feed SEO internal linking (keep every current destination reachable within one click; run the sitemap/links guard) | yes — sign off on group names and order |
| **P3 — Homepage** ✅ shipped 2026-11-06 8:49 PM PT | Four pillar doors replace the eight pitches; proof + signup stay | medium — the h1/SEO copy and the OG card stay; it is the section order and the doors that change | yes — copy |

All three shipped the same evening (Trevor 8:14 PM: "No do all of it now"); the header widths and the 390 px bar are the two things to re-measure in Trevor's Chrome the next morning.

---

## 5. The two forks that are Trevor's

1. **Group names.** `Market · Packs · Insights · Collectors · Trade · Me` is the recommendation. The live alternative is folding Trade into Market (five groups, Trade as a Market sub-item) — cleaner header, but Trade is the one *transactional* thing on a read-only site and arguably earns its own door.
2. **Collections out of the header.** Recommended (they become the switcher). The alternative keeps a slim collections row *under* the header on collection pages only. SEO-neutral either way (collection hubs stay linked from the switcher, footer and homepage doors).

Everything else here is a default I will take unless told otherwise.

---

*Revert for any phase: `git revert` its commit — no DB half in any of them.*

---

## 6. 2026-12-25 — what a month of use showed, and the phone half of Home 2

Read over the 30 days to 12-25 (`scripts/demand-read.sql`, per-page reads of `usage_events`, Vercel Web Analytics by device): 458 engaged browsers, 46 signed-in members, 19 signups.

| Page family | Engaged browsers | Members |
|---|---|---|
| Edition page | 143 | 6 |
| Home | 82 | 6 |
| Binder (`/<c>/collection`) | 67 | 24 |
| Sign-in | 46 | 2 |
| Dashboard | 40 | 34 |
| Collection overview | 34 | 12 |
| Packs tab | 31 | 9 |
| Challenge board | 25 | 16 |
| Pack page | 22 | 4 |
| Market (hub and tab) | 30 | 9 |
| Insights hub | 18 | 7 |
| Any Insights board | 93 | 6 |
| Sniper (hub and tab) | 9 | 4 |
| Teams (index and hubs) | 9 | 1 |
| Leagues and brands | 3 | 2 |
| Trade-in boards | 3 | 1 |
| Alerts | 2 | 2 |
| Help | 1 | 0 |
| Trade room, Trade Block, Compare | 0 | 0 |

(Engaged = a visit with a second page, an action, a referrer or a sign-in; internal accounts left out. Insights boards are mostly search landings: the rookie board 23, account value 20, drops 14.)

- **Where a visit goes.** From the home page: a wallet look-up 39, sign-in 14, the dashboard 9, a collection's Packs or Binder 11, nothing 30. From the dashboard (about 120 moves): the challenge 20, the binder 18, pack history 16, sale history 9, nothing 36; Market, Sniper and an Insights board together 4. From an edition page: 140 exits against about 30 onward clicks.
- **Reading.** Members use about eight pages. The Trade pages, the team hubs, Alerts and Help are not found, and an Insights board is reached from search far more often than from the site; nothing in the month says they are not wanted. Home 2's phone half was the gap: under 768 px the header's menus are not drawn and the bar has five tabs, so those pages were reachable only from the footer.
- **Shipped 12-25** (ledger, same date): the header's menu button and its sheet (`components/SiteMenu.tsx`, rendered from `lib/ia.ts`); the collection header reduced to the switcher and the tabs at phone width; the edition page's name and price ahead of its media; the wallet band after the content on entity pages; the folding footer; the Insights hub as rows; the home page and the sign-in page cut down. Rules: `RPC_DESIGN_SYSTEM.md` §9.
- **Read next** (on or after 2027-01-08; scheduled as a one-off task for 1:40 PM PT that day, same script and the same page table): engaged browsers on Trade, Teams, Sniper and Alerts; the share of edition landings that see a second page (was 19 of 138); look-ups from the edition page's own prompt (was 5) and from the band (was 15).
