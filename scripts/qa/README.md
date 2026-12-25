# scripts/qa — the true-mobile QA instrument

`mobile-sweep.mjs` drives a real Chromium at a real phone viewport (390 × 844, DPR 3,
touch, mobile UA) over a list of live site paths, appends one measured JSON record per
page, and writes a screenshot per page. It is the only instrument here that sees
LAYOUT: jsdom boxes are zero, HTTP 200 says nothing about a streaming shell, and the
Cowork/Claude-in-Chrome window cannot resize below ~738 px.

## Run it from the Cowork device VM (the proven route to prod, 2026-09-06)

The cloud sandbox's proxy resets the TLS tunnel to prod, so the sweep runs on the
device VM, where the repo mount carries `node_modules/playwright`:

```bash
export PLAYWRIGHT_BROWSERS_PATH=$HOME/pw
export LD_LIBRARY_PATH=$HOME/extralib/usr/lib/x86_64-linux-gnu   # the VM lacks libnss etc.
cd $HOME/mnt/rip-packs-city
mkdir -p _to_delete/qa-shots-$(date +%m%d)
node scripts/qa/mobile-sweep.mjs paths.txt _to_delete/qa-sweep.jsonl _to_delete/qa-shots-$(date +%m%d) mobile
```

## Run it from the cloud sandbox (works since 2026-09-25)

The cloud sandbox reaches prod today (the 09-06 TLS resets are gone), and it
pre-installs a Chromium under `/opt/pw-browsers/chromium-<rev>/` — a DIFFERENT
revision than the repo's Playwright expects, and `playwright install` is forbidden
there. Point the sweep at the binary:

```bash
RPC_QA_CHROME=$(ls -d /opt/pw-browsers/chromium-*/chrome-linux*/chrome | head -1) \
RPC_QA_SETTLE_MS=3000 RPC_QA_CONC=3 \
node scripts/qa/mobile-sweep.mjs paths.txt /tmp/qa/out.jsonl /tmp/qa/shots mobile
```

(the directory was `chrome-linux/` until 2026-11; it read `chrome-linux64/` on 2026-11-19, hence the glob)
and `Read` the PNGs directly. ⚠ The sandbox's egress proxy can answer a request
with **502 Bad Gateway on its own** (a cut transfer) — 4 of 48 pages did on 09-25 while
Vercel's runtime logs showed ZERO 5xx for the window. A 502 in a cloud sweep is a
proxy reading until a re-probe (curl, or Vercel `get_runtime_logs statusCode=5xx`)
agrees; do not file it as a site failure from one run.

Then, from the Cowork session, `device_stage_files` the PNGs and view them with `Read` —
that is what makes the mobile view *inspectable*, not just measured. Keep the run
under `_to_delete/` (gitignored) so nothing lands in the tree.

Signed-in runs: log in once through a magic link in a Playwright context, save
`ctx.storageState({ path })`, and pass it as `RPC_QA_STATE=<path>`. Delete the state
file (and any test account you created) when the pass closes.

## Reading the output honestly

Every counter in a record is a hypothesis; the screenshot is the evidence.

- `sw > iw` — horizontal overflow; `widest` names the first unclipped offender.
- `clippedCtl` (2026-12-06) — controls cut off at the right edge by an `overflow:hidden`/`clip`
  ancestor. Neither `sw > iw` nor `widest` can see them: a clipped element does not widen the
  page, and `widest` skips anything a clipping ancestor contains. The 12-06 header pill ran
  23 px past a 320 px viewport on every page while the sweep read 0 overflow. Proven on a
  planted fixture (pill caught at right 340/320; a scroller and an off-canvas drawer read 0).
  A census, not an assertion — a carousel can read here legitimately; confirm on the PNG.
- `broken` counts images the browser TRIED and failed (`complete && naturalWidth === 0`).
  A lazy image that never loaded is not counted — do not read a zero as "all art fine".
- `dollarZero` / `unknown` / `undef` — grep hits. "$0" is legitimate on a market-closed
  tile; "Unknown" is legitimate as a Pinnacle variant. Confirm on the PNG.
- `errCopy` — the honest-error phrases. A page that shows one is DEGRADED, not broken;
  a page that shows none and reads a zero may be the real defect (the honesty canon).
- `scanning` — stuck on the route-level `LoadingState`. In the Cowork extension browser
  this is a known reveal artifact; in this headless Chromium it is a real finding.
- A reading taken while the subject changed (a deploy landing mid-sweep) is not a
  reading — check `git log` / the Vercel deploy list against the run's timestamps.
- **Known-legitimate hits (read in place 2026-10-03, 219-path stratified sitemap sample):**
  `/insights/offer-spread` "$0.00" is the bid − floor spread when the bid equals the ask;
  `/insights/pack-reality` "$0" is the "delivered nothing" bucket; `/ufc/analytics`
  "TOTAL VOLUME $0.00" is true (UFC dormant since 2026-05-13, scanners retired 08-27).
  **Added 2026-10-04 (390 + 320 px sweeps, 228 paths):** `/insights` "9% of rips pull $0"
  (the pack-reality stat); `/insights/market` chart axis "$0.00" and the copy "(price > $0)";
  `/<c>/packs` the "Show $0 / reward packs" filter chip. Every "Unknown" on an entity
  page's market-cap tile is its honest unknown-cap state ("holder split not known yet", which read "no burn count published" until 2026-12-04 /
  "≤ $X on minted supply"), not a missing value.
  An anonymous `401 /api/profile/saved-wallets?collectionId=…` on every `/<c>/collection`
  and `/<c>/sets` page is the signed-in probe (`lib/profile/saved-wallet-for-collection.ts`;
  no client session hook exists), not a failure. A `404 media.nflallday.com/editions/<id>`
  is All Day's CDN missing that edition's art (`DeadImageGuard` handles it).
  **Added 2026-10-10 (390 + 320 px sweeps, 154 paths):** `/<c>/pack/dist/<id>` "PACK PRICE $0.00" on
  a reward pack (the page says "Reward pack — free" beside it; the detector counts `$0.00` too);
  `/laliga-golazos/overview` "24H SALES VOLUME $0" is true while Golazos has no sales in 24 h
  (the sentinel's 504 h silence limit, 10-09, exists for exactly that); a `302
  /api/public/pinnacle-image/…` or `/api/public/ipfs-thumb/…` is the image proxy's redirect to the
  art, not a failure.
  **Added 2026-10-11 (390 px sweep, 220 paths, 0 overflow / 0 non-200 / 0 broken images):**
  `/insights/market-pulse` "LaLiga Golazos VOLUME $0.00 SALES 0" and "UFC Strike VOLUME $0.00" are true
  while those markets have no sales in the window; `/insights/allday-pack-market` "$0" is methodology
  copy ("reward/airdrop packs with $0 retail have no ratio"); `/ufc/overview` "24H SALES VOLUME $0" is
  true (dormant). ⚠ Read a `$0` hit with the SAME regex as the detector (`/\$0(\.00)?(?![\d.,])/`):
  a context check that skipped `$0.00` reported "no $0" on these pages twice.

## What it does not do

It does not assert; it measures. `e2e/mobile-layout.spec.ts` carries the pinned
layout assertions that run in CI. This script is the broad sweep you run before a
release or after a layout change, then read.

## ⚠ A green deploy does not mean a CSS change shipped (2026-09-20)

Twice in one afternoon a committed rule in `app/globals.css` reached a READY
production deployment and was **not** in the served stylesheet.

- `7b44062` — chunk rebuilt (97,553 → 97,576 B) but the rule absent. The +23 B
  was Tailwind content-scanning picking up tokens from a `.mjs` edit in the
  same commit.
- `b176156` — chunk **byte-identical** to the previous build. The build log
  showed `Restored build cache from previous deployment` and
  `Compiled successfully in 6.5s`; a cache-warm Turbopack build served the old
  compiled CSS.

Both failures were `cat >>` appends. Both re-lands (`bf38905`, `7946a82`)
rewrote the whole file with `fs.writeFileSync`. **Mechanism is not
established** — treat this as "verify, don't assume", not as a known rule.

### How to check, and the trap in checking

Read the DEPLOYED chunk and grep for the **declarations**, not the at-rule:

```bash
node _to_delete/dumpcss.mjs           # prints the chunk URL, bytes
curl -s <chunk-url> | grep -c "min-height:44px"
```

⚠ **Lightning CSS merges adjacent `@media (pointer:coarse)` blocks into one.**
Counting occurrences of `coarse` therefore stays at 1 no matter how many blocks
you add, and reads as "my rule was dropped" when it shipped fine. That false
alarm cost a whole extra commit. Grep the declaration; and if the chunk is
byte-identical to the previous build, nothing shipped.

⚠ **Third shape (2026-09-29): the served CSS lagged EXACTLY ONE DEPLOY.** Commit `222f65ceb` added a
`globals.css` rule; its deployment served a stylesheet WITHOUT it (chunk `3k86bg84bb24t.css`). The next
commit `5f3de6342` removed that rule and added another; ITS deployment served a stylesheet WITH the
removed rule and without the new one (`41n7p-87no-qv.css`). Each build shipped the previous commit's CSS.
So compare the served declarations with the COMMIT, and never conclude "it never shipped" from one
deploy: here that conclusion was wrong one deploy later, when the removed rule went live on touch
devices. The next code deploy caught up.

Behaviour on prod is the real gate either way — `_to_delete/verify44.mjs` and
`verify16.mjs` measure it.

### The route that sidesteps it: component-scoped `<style>` (2026-09-25)

A layout rule that belongs to ONE component can ship inside that component
instead of `globals.css`: React 19 hoists `<style href="<id>" precedence="default">`
into `<head>` and **dedups by `href`** (six trophy slabs → one rule). The CSS then
lives in the JS chunk and in the SSR HTML, never in the Tailwind/Lightning CSS
stylesheet, so the cache trap above cannot drop it — and it is verifiable with
one fetch of any public SSR page that renders the component. Inline `style={}`
beats a class rule, so the override declarations need `!important`.

**Case — `components/TrophySlab.tsx` (`SLAB_LABEL_CSS`).** In the 2-up mobile
grid the label's text column was ~45 px ("PORTLA…", "Series 2024-2…"). A
viewport `@media` query is the wrong instrument for a card: its width depends on
the grid, not the screen. The label now sits in a `container-type: inline-size`
wrapper and reflows under `@container (max-width: 240px)`. Verified on prod via
`web_fetch_vercel_url` on `/profile/<username>/trophy-case` (the rule appears
once as `<style data-href="rpc-slab-label">`; 6 `class="rpc-slab-label"`).
⚠ `/dashboard` is no use for this check — an anonymous fetch lands on `/login`
(`x-matched-path: /login`). jsdom cannot evaluate `@container`, so the unit pin
(`__tests__/component-TrophySlab.test.tsx`) asserts the container and the narrow
rule's text; the planted-defect run (drop `column-reverse`) reds it.

**Follow-up the same day — a grid ROW must align, not just each card.** A label
one line longer than its neighbour pushed that slab's screen, footer and caption
box ~30 px out of line. Fix: the Link fills its cell (grid stretch, or `flex:1`
in a flex-column cell), the slab body fills the Link, and ONE element — the
label — has `flex-grow`, so it absorbs the row's slack while the screen
(`flexShrink: 0`) keeps its size. Two traps met on the way: ⚠ `column-reverse`
packs items at the BOTTOM once the box is stretched — use `order: -1` to put a
row first; ⚠ a layout that lets two items share a line "only when there is
room" (serial + tier beside badges) puts the same field on different lines in
neighbouring cards — pick one arrangement. Measure it, don't eyeball it: in
Playwright read each label's `getBoundingClientRect()` and the screen's `top`
per row; equal per row is the pass.

## Signed-in sweeps

`mobile-sweep.mjs` has always accepted `RPC_QA_STATE`, but nothing produced that
file, so dashboard / trophy case / wallet flows have never been measured at
390px — an anonymous run measures the LOGIN page, not the page named.

`qa-session.mjs` produces it.

```bash
# one-off: a DEDICATED qa account with a password, then in .env.local (gitignored)
#   RPC_QA_EMAIL=...
#   RPC_QA_PASSWORD=...
node scripts/qa/qa-session.mjs                      # -> _to_delete/qa-state.json
RPC_QA_STATE=_to_delete/qa-state.json \
  node scripts/qa/mobile-sweep.mjs paths.txt out.jsonl shots mobile
```

⭐ **The account exists (2026-10-18):** the Claude QA account already in
`internal_accounts` (reason "Claude QA test account (created 2026-09-10)",
`claude-qa-20260911@mailinator.com` — a PUBLIC inbox, so never use it for
anything but QA). Its password was reset through the admin API on 10-18 and
lives ONLY in the Windows laptop's gitignored `.env.local` as
`RPC_QA_EMAIL` / `RPC_QA_PASSWORD`. On another box, reset it again the same way
(`PUT /auth/v1/admin/users/<id>` with the service key) rather than creating a
second account. That run measured go-live M5: signed-in warm first row 0.6–0.9 s.
Delete `_to_delete/qa-state.json` when the pass closes (it is an 8 h session).

### Two routes that are closed, so nobody re-tries them

- **Reading the session out of a signed-in Chrome.** The browser extension
  blocks auth-shaped localStorage keys outright — they come back as
  `[BLOCKED: Sensitive key]`. By design; not a bug to work around.
- **Driving the login UI headlessly.** Sign-in is magic-link only
  (`sendMagicLink` → `/api/auth/request-magic-link`), so there is no password
  field to fill.

The password GRANT is enabled on the project even though the UI does not expose
it — probed 2026-09-20, a bogus credential returns `invalid_credentials` rather
than a disabled-provider error. That is the route `qa-session.mjs` uses.

⚠ It does **not** hand-write the session cookie. RPC uses `@supabase/ssr`'s
`createBrowserClient`, whose session lives in chunked base64 cookies that are an
internal detail of that package. The script calls the package with a capturing
cookie jar and saves whatever it writes, and **fails loudly if it writes
nothing** rather than falling back to a guess.

Delete `_to_delete/qa-state.json` when the pass closes.

## 320px — the `narrow` mode

```bash
node scripts/qa/mobile-sweep.mjs paths.txt out.jsonl shots narrow   # 320 x 568
```

Same touch/mobile emulation as the 390 run, so a difference between the two runs
is **width and nothing else**. 320 is the floor a responsive layout is expected
to survive and the width where a fixed width, a `min-width` on a table cell or a
long unbroken string shows up **first** — 390 can hide all three.

⚠ `e2e/mobile-layout.spec.ts` claimed from 2026-08-22 that its routes were
"measured clean at both 390px and 320px" while its loop ran **390 only**, for
four weeks. Measured for real 2026-09-20 over all 56 swept pages: overflow 0, no
content loss against the 390 run, no broken art, nothing 390 had not shown. It
is pinned now — a `mobile layout at 320px` describe block, so the claim and the
test cannot drift apart again.

## What the sweep measures that nothing else does

`tapSmall` (44px floor, effective box incl. the `.rpc-tap44` ::after overlay) ·
`zoomInputs` (controls under 16px — iOS zooms on focus and never zooms back;
Chromium reproduces it at NO viewport) · `vh100` (elements whose box equals the
viewport) · `preLen` (innerText read **before** the settle, so "streamed in late"
and "never arrived" stop being the same record).

⚠ `vh100` **v1 was wrong** — it scanned stylesheet TEXT and matched Tailwind's
`@layer utilities` blob (the `.h-screen` *definition*) on 56 of 56 pages: a 100%
hit rate that measured nothing. Quote no v1 number.

## Looking at the giveaway pack opening without claiming a pack (2026-11-10)

The opening (`app/giveaways/[slug]/PackRevealClient.tsx`) only renders for an account that has claimed a pack, so no anonymous sweep reaches it. Two routes:

1. **Admin "Preview opening"** on `/admin/giveaways` — the real component with a real pack, nothing saved. Needs the admin token.
2. **A harness bundle in the cloud sandbox** — the real component and the real stylesheet, no app server:
   - an entry file that renders `<PackRevealClient preview … />` (and `<PackWall />`) with three hand-written cards (one common, one rare, one legendary so every tier path and the chase run);
   - `npx esbuild entry.tsx --bundle --outfile=bundle.js --alias:@=<repo> --alias:react=<repo>/node_modules/react --alias:react-dom=<repo>/node_modules/react-dom --jsx=automatic --tsconfig-raw='{}'` — ⚠ without the two React aliases an entry outside the repo bundles a second React and the page dies on `Cannot read properties of null (reading 'useState')`;
   - an `index.html` linking a copy of `app/rpc-tokens.css` and defining `--font-display` / `--font-mono` from `public/fonts`, served with `python3 -m http.server` **in the same Bash call** as the browser run (a background server dies with the call);
   - Playwright's chromium-headless-shell (`npx playwright install chromium` works here).

Traps met: the sealed pack floats, so `locator.click()` waits forever on "element is not stable" — click with `{ force: true }`. Run it **four ways**, because the first pass shipped a defect two of them would have caught: dark, `data-theme="light"` on `<html>`, `reducedMotion: "reduce"`, and with `assets.nbatopshot.com` blocked (art that fails to load). Capture frames **during** the flip, not only after it: a mirrored face mid-flip is invisible in a settled screenshot.

⛔ **A promo or sample opening must never show a REAL pack of a LIVE drop** (Trevor, 2026-11-10: "we shouldn't do that again"). The Dame Time promo video filmed pack #2 with its real contents — the Run It Back: Origins chase — while pack #2 was unclaimed, so the post told everyone which pack held the chase. The draw is random, so nothing could be gamed, but it reveals what a sealed pack holds. Film a made-up pack number and a mix of pool pieces that is not any one sealed pack (or a closed drop), and never label a sample with a real pack number.

## Rendering a signed-in control without an account (2026-11-16)

`save-follow-layout.mjs` is the pattern: Playwright **answers** the identity reads inside the browser — `/api/profile/me` → `{ user: { id } }`, `/api/profile/saved-wallets` GET → `{ wallets: [] }`, the probe the control asks — and **aborts every write** (`r.request().method() !== "GET"`, plus a catch-all `**/api/profile/**` registered LAST so it runs first and `fallback()`s GETs to the specific answers). The signed-in branch renders against live prod data and nothing reaches RPC. Use it for layout of signed-in-only UI; it proves nothing about the server side.

Three things the 11-16 save-confirm fix taught about layout fixes:

- **Fix the container that HOLDS the items.** The first `flex-wrap` went on the binder's outer search row; the buttons live in an inner `flex gap-2` row, so nothing changed. Read the live parent in the DOM (`el.parentElement.className`) before choosing where the class goes.
- **A `max-width` clamps a `flex-basis: 100%`.** A card with basis 100 % and max-width 420 px still fits on a line beside 300 px of buttons, so it never wraps — and the row's `align-items: stretch` then stretches its neighbours to the card's height. Give the 100 % basis to an OUTER element and put the width cap on an inner one.
- **A backgrounded tab in Trevor's Chrome stops painting** (screenshots time out, React never mounts the late controls). For a post-deploy layout check, grep the served chunk for the class string next to a nearby label instead — that is what proved the wrap shipped.

## Light-theme contrast — `light-contrast-sweep.mjs` (2026-11-17)

The mobile sweep measures layout; nothing measured what the LIGHT theme paints. `light-contrast-sweep.mjs` sets `rpc_theme=light` before boot, then flags visible text below 1.6:1 against its first opaque background, plus near-black panels covering ≥ 15 % of the viewport. Run `MSYS_NO_PATHCONV=1 node scripts/qa/light-contrast-sweep.mjs /insights /nba-top-shot/analytics …` (Git Bash rewrites a leading `/` without the prefix). It exits 1 when anything is flagged. First run (11-17, 177 pages) found two labels: the squeeze board's pale-amber "ask ≫ FMV" flag and recharts legend text in the tier gold. ⚠ recharts colours a bare `<Legend />`'s label with the series hue, so pass `formatter` with a theme-aware text colour. Re-run the positive control in the script header after changing the measurement.

## Phone + desktop × dark + light on one path (2026-12-06)

A one-off Playwright loop (session scratch, not committed) over 15 onboarding surfaces at 390 and 1280 px with `rpc_theme` set before boot in each theme: status, console, failed requests, sideways scroll, text wider than its box, broken images, stuck loaders, axe serious/critical. 80 page states found no axe violation and no overflow, and three defects axe cannot see. What is worth keeping from it:

- **axe does not test placeholder text.** `getComputedStyle(el, "::placeholder").color` against the field's background found one at 1.04:1 in light theme (a fixed `rgba(255,255,255,0.5)`), over 50 fields and 16 pages. `__tests__/component-WalletSearch-compact-placeholder.test.tsx` now bans a literal colour in any `::placeholder` rule.
- **A placeholder is measured, not eyeballed.** At 16px `Share Tech Mono` a character is 8.62 px; text room is `clientWidth` minus the two paddings. At 390 px the header search has 103–147 px, the wallet boxes 152–200 px. The first compact placeholder shipped at 21 characters and was cut off on three of five placements; 18 is the ceiling, and the same test reads every compact line from the source.
- **Set the theme before boot, never by toggling `data-theme` on a rendered page.** Toggled, the nav read 1.0:1 (components that pick colours in JS keep the dark ones): a false positive. Reloaded with `localStorage.rpc_theme = "light"`, the same page had one real defect.
- **The signed-in branch of a PUBLIC page renders with the identity mocks above at any width and theme.** Session-gated routes then answer 401 and a made-up username 404s in `/api/wallet-search`: harness artefacts, not findings. The dashboard itself is behind the proxy, so it still needs `qa-session.mjs` or Trevor's browser.
- **Trevor's Chrome, minimised:** `innerWidth` reads 0 or a remembered size, `resize_window` is refused ("bounds must be at least 50% within visible screen space"), every screenshot times out, and recharts draws nothing at zero width. The site refuses framing and the browser blocks a scripted popup, so there is no phone-width view of a signed-in page from there. Computed-style reads still work while the tab answers; say which widths were measured.

## Placeholders that fit — `placeholder-fit.mjs` (2026-12-06)

`node scripts/qa/placeholder-fit.mjs --width 320 /path …` (and again at 390) measures
every visible placeholder against its field's content box and exits 1 if any is
cut. Neither axe nor `mobile-sweep.mjs` sees this. ⚠ **Run it over the whole path
list:** the first four-way sweep of 12-06 opened 15 onboarding paths, called the
phone clean, and never opened `/<collection>/collection`, where every binder search
was cut at 390 (and the squeeze board's player field). `RPC_QA_INJECT_CSS` lets you
try a CSS fix against production before shipping it.
In the cloud sandbox pass `RPC_QA_CHROME=$(ls -d /opt/pw-browsers/chromium-*/chrome-linux*/chrome | head -1)`, as for the sweep.

## API answers across collections — `api-collection-probe.mjs` (2026-12-04)

`mobile-sweep.mjs` reads pages. This reads the API under them, and asks one question no single-route
test can: **does a collection-scoped route answer the collection it was asked about?** It walks
`app/api` for every GET route that reads a `collection` query param, sends each one every collection in
BOTH spellings (registry id `nba-top-shot` and DB slug `nba_top_shot`), no param, and a value that names
nothing, then compares the answers across collections.

```bash
node scripts/qa/api-collection-probe.mjs --out /tmp/qa/probe.jsonl          # ~800 requests, ~25 min
node scripts/qa/api-collection-probe.mjs --only /api/insider-signals,/api/market-analytics
```

It found four false answers the night it was written, all well-formed 200s that nothing else flagged:
`/api/market-analytics?collection=panini-blockchain` answered `totalSales: 0` (Panini's sales are in
another table); `/api/insider-signals` answered any string at all with `{ ok: true, alerts: [] }`; and
`/api/relative-deals` answered `count: 0, deals: []` for five collections that have no listing book for
it to rank (the sniper's fallback panel reads that as "Benchmark data may be too thin"); and
`/api/collection-stats?collection=mfl` answered `sales_24h: 0, volume_7d: 0` while `flow_item_sales`
held 843 MFL sales in 24 hours.

### Reading it

- **FAIL `substitution`** — two different collections got the same non-empty rows. Exit 1.
- **FAIL `unknown-answered`** — a value naming no collection got rows. Exit 1.
- **FAIL `server-error`** — a 5xx, or no HTTP answer at all, that survived one re-ask. Exit 1. From the cloud sandbox, re-probe
  before believing it (the egress proxy can produce a 502 of its own — see above).
- **REVIEW `zero`** — a named collection got a 200 with no rows while another got some. This is where
  all four findings above were. An empty answer can be TRUE, so it is listed, not failed: for each line ask
  whether the route has that collection's data at all. If it does not, the honest answer is a refusal.
- **REVIEW `unknown-empty`** — a value naming no collection got a 200 with no rows.
- **NOT COMPARED / NOT SENT** — printed with the reason, by name. That list is what a clean run is
  silent about. Wallet- and entity-scoped routes need more than a collection and are not compared.
- **Exit 2** — it did not see enough to conclude anything: fewer than `--min-answering` routes
  answered, a route was still rate-limited after a minute's wait, or Vercel answered with its
  "Security Checkpoint" page. None of these is a pass.

### Three traps, each hit on the first night

- ⚠ **Send both spellings.** The hand-run version sent mostly registry ids; routes that accept only DB
  slugs refused nearly all of them, so it compared two accepted values and called those routes clean.
- ⚠ **`/api/public/**` allows 60 requests a minute per IP.** At 350 ms spacing every public board
  answered 429 and was filed as "needs more params" — the probe had measured the rate limiter. Default
  spacing is 1100 ms; a 429 is its own verdict.
- ⚠ **Run it alone.** With a Playwright sweep going from the same machine, Vercel's bot mitigation
  began answering plain HTTP clients with an HTML checkpoint page. The probe stops on that page.

The verdict logic is pure and pinned with planted cases: `scripts/lib/collection-probe.mjs`,
`__tests__/qa-api-collection-probe-verdicts.test.ts`.

### REVIEW lines that were true on 2026-12-04 (a dated sample — re-ask, do not copy)

Each was checked against the data, not assumed: `/api/analytics/buyback` `nfl_all_day` (no buyback in
the window) · `/api/analytics/top-buyers` and `/api/public/insights/top-sales` for Golazos and UFC
Strike (no sale in the window; UFC's Flow venue is closed) · `/api/market-analytics` `ufc` ·
`/api/collection-stats` Golazos (last sale 11-24) and, after `b2e0318f5`, `mfl` and `ballerz` (their
sales fields are now `null` with `sales_tracked: false`; the line still prints because nothing in the
answer is a row) · `/api/collection-series` for the five collections
with no series · `/api/public/insights/deals` Pinnacle and Candy (the board held none; for Pinnacle that is by
construction since the 12-02 ask cap — see the ledger, 12-04 3:57 AM PT) ·
`/api/insider-signals` All Day and UFC Strike (detectors ran, nothing active) · `/api/packs/grails` for
collections with no drop pool (the page hides the view for those; since 12-04 ~8 AM PT the route refuses
them with a 400 and `reason: "no_drop_pool"`, so this line no longer prints) · `/api/marketplace-status` and
`/api/search` on the unknown value (`status: "unknown"`; search needs a `q`).

The same run's two FAILs were both "no answer" on `/api/public/insights/market-cap`, at 2:35–2:38 AM
PT, inside a five-minute window when the database gateway was refusing most requests. Before believing
a FAIL, check what else was failing in that minute.

⚠ **"Checked against the data" was first written over one line that had not been.** The `mfl` /
`ballerz` line was filed here as true on the reasoning "item-grain collections have no edition sales".
The data said 843 sales in 24 hours, in another table. For each REVIEW line, read the collection's own
table before calling an empty answer true.

## Boards serving a failed read — `insights-degraded-census.mjs` (2026-12-04)

```bash
node scripts/qa/insights-degraded-census.mjs                    # every app/insights/<board>/page.tsx, ~40 s
node scripts/qa/insights-degraded-census.mjs --base https://<preview>.vercel.app
```

A board page is prerendered and cached. If its read fails or overruns its budget during a
regeneration, the page is cached with its "could not be loaded" notice for the whole `revalidate`
window, at HTTP 200, while the same read answers in milliseconds a minute later (known-issues #33's
class). The script fetches the served HTML of every board and prints each one carrying the notice
element (`components/insights/DegradedDataNotice.tsx`) or a board's own "Couldn't load" sentence,
with `x-vercel-cache` and `age`. Exit 0 none, 1 at least one, 2 too few pages were readable to conclude.

**It runs by itself after every production deploy** (job `board-census` in
`.github/workflows/smoke-tests.yml`, and once a day on that workflow's schedule). Exit 1 turns the
job red and names the board; exit 2 is a warning, because nothing was concluded; a run that prints no
count line fails.

**Why it exists: a failed read during a deploy's BUILD is in no runtime log.** The build prerenders
every board. A read that fails there writes one line to the build log ("`[insights/<label>] initial
fetch … read exceeded …ms`") and nothing to `get_runtime_errors`, and the smoke test asks only for a
200. On 2026-12-04 three of eight production builds baked a failed board in this way (Autographs in
two, Parallel premiums in one); both were found by hand, hours apart. Each board's fix was the
snapshot ladder (`readBoardOrLive`), which lets a slow live read fall back to the last good board.

### Reading it

- **A red `board-census` job right after a deploy means the build baked a failed read into that
  board.** Run the script by hand about 20 minutes later: `age` near the deploy's own age means the
  build did it; a board degraded on both runs is failing at runtime.
- **A page only counts as ok if it is that board's page** (it carries the board's self-canonical
  link). A bot-challenge page answers 200 with no notice in it, and would otherwise be counted as 46
  healthy boards. Those print as UNREADABLE.
- A DEGRADED board is a fact about what visitors are being served, not about why. The build log
  (`list_deployment_events`, `builds: 1`) or the runtime error log has the error string.
- The population is the tree (`discoverInsightsBoards`), so a new board is covered without an edit.
  A page that does not answer 200 prints as NOT-200 and is never counted as ok (on 12-04 all 46
  boards answered 200 with their own canonical).
- It reads only the default view. A board that fails only on a filter or a second collection is
  not seen here; `api-collection-probe.mjs` asks those.

The parser is pinned against the real component's markup, so a change to the notice cannot quietly
blind the census: `scripts/lib/insights-degraded.mjs`, `__tests__/qa-insights-degraded-census.test.ts`.

## What the sweep cannot see (2026-12-06)

The overflow check compares the DOCUMENT's scroll width with the viewport. Content clipped inside an `overflow:hidden` parent never widens the document, so it passes: the header's CREATE FREE ACCOUNT pill ran to x=343 on a 320 px viewport on every page (read "CREATE FREE ACCOU") through two clean 320 px sweeps. To check a clipped region, measure the element itself — `getBoundingClientRect().right <= innerWidth` — after the client has settled (the pill renders after the auth check; a probe that waited only on page content saw no pill at all).

## Clicking through a control: two waits that lie (2026-12-24)

Both were hit on the same night's click-through and both read as "the control is broken" or "the control works" when neither had been measured.

- **`page.waitForLoadState('networkidle')` after a click returns at once.** The state was reached when the page first loaded and Playwright does not re-arm it, so the read that follows sees the page from before the click's requests answered. On `/analytics/sales` this read as "the WINDOW menu changes its label and nothing else". Wait for the response, or poll the DOM for the change.
- **Clicking N options a second apart starts N reads at once.** Seven WINDOW options clicked 1.5 s apart put five 30-second reads on the database together, and all five timed out. That is a load test nobody asked for, and its failures say nothing about one visitor choosing one option. Wait for each answer before the next click.
- **A script that finds a control by its text must match what the DOM holds**, not what CSS shows: "WINDOW" on screen is `Window` in the markup under `text-transform`.
- **From the cloud sandbox, a page can load with some of its own script files refused (403), and then a button looks dead** (12-24, `/mfl/market`: clicked for 50 s at 1280 px, nothing opened; first click worked at 390 px). `curl` got 200 for the same files and Trevor's Chrome loaded all 74. Before calling a control broken, log `requestfailed` for `/_next/static/`; if any failed, the run says nothing about the site. Reload, or check in a real browser.
