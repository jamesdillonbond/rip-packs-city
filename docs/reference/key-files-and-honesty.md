<!-- Extracted from CLAUDE.md on 2026-08-17 to bring that file under the memory-file
char limit. Content is VERBATIM; CLAUDE.md carries a one-line pointer to this file.
Same rules apply: every number here is a dated sample - re-measure before quoting. -->


## ⭐ AN EVIDENCE-ONLY RETIREMENT RULE IS ONLY AS COMPLETE AS ITS EVIDENCE FEED (2026-09-25, PT)

`candy-listings-indexer` retires an ask only on POSITIVE evidence (a delist/fill in Magic Eden's
activities feed, expiry, a 1-of-1 supersede) — correctly, since absence-based retirement once wiped
419 live asks off a short answer. But the activities feed is a **1,000-event window per tick**, so a
fill it never showed was never evidence, and the ask stayed `is_active` forever: measured that day,
**163 card + 14 pack asks whose token had SOLD after `last_seen_at`**, 20 of 124 edition floors set
by one (real floor 1.65× higher), the pack floor a July listing. Nothing reported it — every run was
`ok`, `deactivated` was small and plausible.

- ⭐ **The fix is a SECOND evidence source, not a looser rule:** our own `sales` / `candy_pack_sales`.
  A sale after the ask's `last_seen_at` is positive evidence; it cannot touch a relist (new listing
  account, first seen after the sale). `candy_retire_listings_sold_since_seen()`, `20260926020528`.
- ⚠ **A reader over an add-only set must still split CONFIRMED from UNCONFIRMED.** The retirement
  cannot catch an ask with no sale evidence; `/api/candy-pack-market` therefore heads with the floor
  over asks seen in the last 12 h and lists the rest last, labelled.
- 🔎 **The tell:** an "active" row whose `last_seen_at` is many writer-periods old, in a table the
  writer touches every tick. `count(*) where is_active and last_seen_at < now() - 4 × period` should
  be near zero; if it is not, ask what evidence would ever retire those rows.

## ⭐ THE FOURTEENTH SHAPE (2026-09-20): SUBSTITUTION — answering for a subject nobody asked about

A read that fails and renders as a fact is the class everyone here knows. **This is the variant where
nothing fails at all:** the request names a subject the surface cannot serve, so the surface quietly
answers for a DIFFERENT one, and the answer is true — about something else.

```ts
// app/api/analytics/top-buyers — before
const collection = ALLOWED_COLLECTIONS.has(raw) ? raw : "nba_top_shot"
```

`?collection=candy_mlb` returned **Top Shot's buyers**, and the caller rendered them under a heading
naming Candy. No error, no empty state, no degraded flag — every honesty helper in the table was
satisfied, because nothing went wrong. ⚠ **A fallback is a substitution whenever the fallback is a
DIFFERENT SUBJECT rather than a different DEPTH of the same one.** A default page size is leniency; a
default *collection*, *wallet* or *window* is an answer to a question nobody asked.

⭐ **THE DISCRIMINATOR, and it is cheap: does the response still name what it answered FOR?** Here it
did (`{ collection, days, rows }`) and it made no difference, because the caller had already decided
what it asked for and never re-read it. **Refuse instead.** The fix returns `400 unsupported_collection`
with **no `rows` and no `collection` key at all**, so there is nothing for a caller to mistake for an
answer — and the arm asserts that ABSENCE, not the presence of an error string.

⚠ **AN ABSENT PARAMETER STILL DEFAULTS, and keeping that distinction is the point.** "No collection
given" genuinely has a sensible answer. "A collection I cannot serve" does not.

🚨 **ITS OWN TEST PINNED THE DEFECT AS THE CONTRACT** — `expect(body.collection).toBe("nba_top_shot")
// unknown → fallback`, with the file header stating *"No guards (unknown collection falls back to
nba_top_shot)"*. **Inverted, never deleted**: a passing test asserting a promise is what holds that
promise in place. ⭐ **When you fix a defect, grep the test tree for it before you grep anything else —
if a test asserts the old behaviour, the behaviour was someone's intent, and the inversion is the part
that keeps it from coming back.**

### ⛔ The sibling finding: a justification can be INVERTED, not merely stale

The same panel was gated `short === "topshot"` on a comment reading *"it's the only collection with
resolved `buyer_address` coverage (the 2026-06-09 buyer-resolution ship)"*. Re-measured 2026-09-20
over 30 days:

| collection | sales 30d | buyer_address coverage |
|---|---|---|
| `nba_top_shot` | 79,941 | **95.2 %** |
| `nfl_all_day` | 11,775 | 99.8 % |
| `laliga_golazos` | 65 | 100 % |
| `candy_mlb` | 1,549 | 100 % |
| Pinnacle (own table) | 4,361 | 100 % |

**The collection the comment named is now the WEAKEST member of the set it excluded.** ⭐ A stale
justification is usually imagined as decaying toward "no longer quite true"; this one crossed over and
became the opposite of true, while reading as a careful, dated, sourced reason the whole time. ⚠ **The
tell is that the reason is a MEASUREMENT with no re-measurement attached** — it cites a ship date, not
a probe you can re-run. **Cite the probe.**

⛔ **AND ONE EXCLUSION IN THAT SET WAS REAL, which is why "delete the gate" was the wrong fix.**
Pinnacle's sales live in `pinnacle_sales`, which `get_top_accumulators` does not read, so serving it
would return zero rows and render **"no buyer-resolved accumulation"** about a collection with 240
distinct buyers. The route refuses it and a component arm asserts the panel is absent — **two
instruments that have to agree, each stating the reason.**

### ⭐ Substitution through a DERIVED LABEL: every row having a label ≠ the label being right (2026-09-24, PT)

`pack_purchases.pack_dist_id` was **100 % populated**, so every coverage check passed. Its value came from a derivation (a vote over `pack_rips`, filled by a propagate trigger), and on **34,540 Top Shot purchases** it disagreed with Dapper's own studio index (`topshot_pack_sales_history`). Pack sales and EV were being published for a dist nobody bought, with nothing failing and nothing NULL. It is SUBSTITUTION at the row level: the subject was swapped by the join key, not by a fallback. Fixed by relabelling from the authority (`20260924141424`, with an audit table kept for the revert).
- ⛔ **A fill-rate is not an accuracy measure.** For any DERIVED key column, compare a sample against an INDEPENDENT authority before trusting a board built on it. `count(col)` cannot see this class.
- ⚠ **A fill-only trigger (writes when NULL) cannot correct a wrong value**, so the wrong label outlives the fix to its source. Relabel the backlog explicitly.

## ⭐ THE THIRTEENTH SHAPE (2026-09-20): A DISCLOSURE THAT DOES NOT SHARE ITS KPI'S DENOMINATOR — the honesty note itself carried the false claim

⭐ **The defect was INSIDE the fix for an earlier one.** `/insights/panini-squeeze` headlines
`sealed_fmv_exposure_usd_hc` — the broad+partial ("lower-bias") subset — whenever that column is
present. Directly beneath it, the 2026-09-19 composition disclosure read:

> *"**X%** of the sealed value **above** comes from **N** editions priced from a single seller's
> asking price"*

…using `pct_sealed_usd_from_asks_only` and `editions_ask_only`, which `panini_squeeze_totals`
computes over **ALL SETS** (the `FILTER (WHERE fmv_confidence = 'ASK_ONLY')` carried no
`coverage_flag` predicate). **"The sealed value above" was not the population those columns
describe.** Measured 2026-09-20: **51.7% published against 53.8% true of the KPI.**

🚨 **THE SHAPE, stated generally: a footnote, basis line or methodology note is READ AS A PROPERTY
OF THE NUMBER IT SITS UNDER. If it is computed over a different population, it is a false statement
about that number — and it is the WORST place for one, because a disclosure is what a careful reader
consults precisely when they are trying not to be misled.** This is R109's *"an AGGREGATE is never a
proxy for the SLICE you measured"* applied to prose rather than to a metric.

⚠ **AND THE DIRECTION MATTERS THE OTHER WAY ROUND FROM INSTINCT.** The error was small (2.1 points)
and **flattering** — it understated how much of the headline rests on unsold asks. ⭐ **A small
flattering error in an honesty disclosure is a REASON TO FIX, not a reason to defer: the entire value
of the note is that a reader can trust it against their own scepticism.**

✅ **FIXED** (migration `20260920175228` + `lib/insights/panini-board.ts` +
`PaniniSqueezeClient.tsx`): four `_hc`-scoped columns APPENDED to the view, and the client reads the
`_hc` pair whenever it is rendering the `_hc` headline, falling back to the all-sets pair otherwise.
⛔ **The existing all-sets columns were deliberately LEFT ALONE** — other consumers may read them,
and *silently repopulating a published percentage is this very defect*. The number and its
denominator now travel together as separate columns.

📏 **What the corrected disclosure exposes, which is why it was worth it: within the hc subset,
ASK_ONLY is 364 of 4,053 editions (9.0%) but $1,221,300 of $2,271,750 (53.8%) of the value.** A ninth
of the editions carries over half the headline.

⛔ **NOT shipped, and the boundary is the point:** the source filing also proposed PROMOTING the
sale-backed figure ($923k) to the primary tile and demoting the $2.27M blend. **That is an editorial
decision about what a public board leads with — the owner's, not a defect.** Fixing a falsehood and
re-choosing a headline are different acts; only the first is a bug fix. The new columns make the
promotion a one-line change if it is ever wanted.

⚠ **Checked and NOT a member of this class: `app/api/og/insights/panini-squeeze/route.tsx`.** It sums
ALL SETS for **both** its total and its ask share, in one walk, deliberately (its own header explains
why it does not read the totals view). So it is internally consistent — it reports a different
POPULATION than the page headline, which is the same editorial question above, not a mismatch.
⭐ **The test for this class is not "do the two numbers differ from the page" but "do the number and
its annotation share a denominator".**

---

## 🚨🚨 THE TWELFTH SHAPE (2026-09-20, register R120/R121): THE CLASS HAS A **WRITE** SIDE — a failed WRITE rendered as a successful RUN

Every shape above is a failed READ published as a fact. This is its mirror, and the canon had no entry for it: **a write is rejected, and the pipeline's own record says the run succeeded.** It ran **66 days** in `app/api/cron/panini-ingest/route.ts` and was found only because an unrelated freshness metric disagreed with the row it named.

**Four ingredients. All must be absent for a run record to be trustworthy:**

1. **A swallowed error.** `const { data, error } = await supabaseAdmin.from(X).upsert(...); if (error) console.log(...); else written += data?.length ?? 0;` — the error reaches a log line nobody reads and never reaches `pipeline_runs`.
2. **A hardcoded verdict.** `logRun(startedAt, found, written, true, null, {...})` — `ok` and `error` are *asserted*, not *derived*. No possible failure can move them.
3. **A count that cannot go DOWN.** `fmv: fmvRows.length` publishes rows **CONSTRUCTED** under a key every reader takes for rows **WRITTEN**. ⛔ **This is the fabricated-value shape on the write side** — the number is real, it just measures the wrong noun.
4. ⛔ **Worse than swallowing: `await supabase.from(X).insert(rows)` with NO DESTRUCTURING AT ALL.** The error is not ignored, it is **unreadable by construction** — no `error` binding exists, so no reviewer can ask whether it is checked and **no test can inject a failure**. ⭐ **The tell is the ABSENCE of `const { … } =`**, which greps differently from every other shape here.

### Why it survived 66 days, and the reusable discriminator

The write was a **batch** `INSERT … ON CONFLICT`, so one bad row aborted **the whole statement** — 5–12 editions per tick, twice per walk, **93 lost records a day, ~4.8% of writes**. ⚠ **Nothing degraded visibly.** The lane kept running, rows kept *mostly* landing, and the only external symptom was a freshness metric reading 3 stale editions that were in fact walked every four hours.

⭐ **A PARTIAL write leaves an ASYMMETRY between sibling writes in the same tick.** Here `editions: 0` while `serials: 55` landed in the same run — the serials table's link column carries **no FK**, so it survived what aborted its sibling. **Query `pipeline_runs` for ticks where one count is 0 and a sibling count is not.** That found 12 of 459 runs with no new instrumentation at all.

### The fix, as a contract

- **DERIVE `ok`** from whether the writes landed. Never pass a literal `true`.
- **PAIR every count with its own `_error`**, so a zero is readable: *0 + null error = nothing to write; 0 + error = the write was rejected.* Those are different facts and a bare `0` cannot tell them apart.
- **Make a count mean what its name says.** Publish the batch size separately (`fmv` = written, `fmv_offered` = constructed) — **and their disagreement becomes an instrument.**
- ⚠ **An ERROR is not a MISS.** A failed per-row `UPDATE` was counted in `sales_missed`, whose sibling test's own comment said *"a miss = a serial we have not walked yet, not an error"*. Give errors their own counter.

### Two traps found while fixing it

- ⚠ **A HARNESS THAT CANNOT EXPRESS A FAILURE IS A COVERAGE CLAIM WITH NO ASSERTION BEHIND IT.** The route's test mock had `insert: async () => ({ error: null })` — a literal. **No test could ever have injected an insert failure**, so the arm did not exist and its absence read as completeness. The mock had to be reworked before the test could be written.
- ⚠ **TWO EXISTING TESTS PINNED THE DEFECT** — they asserted `p_ok === true` on a rejected upsert and `sales_missed === 1` on an errored update. **INVERTED, never deleted.** ⭐ **And a control arm was added so the new guard cannot be satisfied by "always fail"**: a genuinely empty batch must still read `ok=true` with null `_error`s.

### ⚠ THE FIX IS A PAIR, NOT AN EDIT — and my own first pass was incomplete

A fleet sweep (register **R121**) found this expression in **20+ writers**. Two structural facts from it:

- **The clones are byte-level.** `allday-offers-indexer`/`golazos-offers-indexer`, `compute-allday-pack-ev`/`compute-golazos-pack-ev`, `special-serial-sweep`/`special-serial-delta`, `ingest-allday-pack-opens`/`ingest-topshot-pack-opens-history` are clones **including their comments**. Every fix is a pair.
- ⭐ **THREE files already carry a long comment fixing this exact class on the READ path while the WRITE beside it stays swallowed** (`allday-offers-indexer:297`, `ingest-allday-pack-opens:243`, `candy-listings-indexer:571`). **A hardened read next to an un-hardened write, in the same function, is itself a grep-able signature.**
- ⚠ **And the honest note: my own first pass on the origin file missed one.** I fixed editions, serials, fmv and sales, then the sweep found `panini_pack_state` still had shape 2 and `packs: packs.length` still had shape 4 — **in the very function I had just declared clean.** Sweep the file you fixed, with the same grep you use on the fleet.

### R123 — the twelfth shape swept fleet-wide (2026-09-20): three sub-shapes, and the fix each one takes

The sweep that followed R120 found the same four ingredients in **10 `app/api` routes and 11 edge functions** (register R123). Every instance is shipped (`f5318f0f2`, `6f094cc0d`); what generalises is that the write side has three sub-shapes with three different fixes, and "log the error" is the right fix for none of them.

1. **The MONEY / ENTITLEMENT write** (`stripe/webhook`): the caller has a retry machine and the write's failure must reach it. `pro_users` was upserted with no binding and the handler returned 200 to Stripe regardless — *paid, not granted Pro, never retried*. The fix is the status code: a rejected write (or a rejected LOOKUP — "no row" and "the read failed" are not the same fact) answers the same retryable **503** the invoice path already used. ⛔ **A failed lookup that falls into the "no row → no-op" branch is the read-side class hiding inside the write side.**
2. **The CURSOR / STATE write** (offers indexers, pack-opens ingests, pinnacle mints, the parallel probe, the seed walker): a rejected write here is unrecoverable progress, because the next tick starts from the cursor the run *reported*. Three files carried a long comment fixing this class on the READ ("returning [] is indistinguishable from an empty window… that is how the AllDay backfill lost 31.4M blocks") **six lines above a `setCursor` that dropped its own error** — the lesson was learned, written down, and applied to one half of the function. The fix: **a failed cursor write fails the RUN and reports the cursor where it IS** (never the value that did not land); a failed cursor READ throws (a re-seed from 0 / 1 is the 31.4M-block shape). Where the writes are keyed, the re-scan is a cost, not a corruption — say so in the code.
3. **The DELETE-THEN-INSERT window** (`edition-floor`, `allday-pack-listings`, both pack-EV computes): the delete commits, the insert is rejected, the lane is now EMPTY and the run row says ok. supabase-js has no transaction, so the fix is **ORDER**: write first (INSERT beside the old rows when the PK is a fresh id — `fmv_snapshots (id, computed_at)`; UPSERT on the PK when it is natural — `pack_drop_pool (collection_id, dist_id, edition_id, slot_name)`, `pack_listings_cache (id)`), then **delete only the rows this run did not write** (`.not("id","in","(…)")`, ids double-quoted for PostgREST). A rejected write **skips the delete** — a stale board beats an empty one — and fails the run. Readers keyed on newest `computed_at` never see the overlap.

**And the run-row form** (candy ingest, candy wallet backfill, candy listings): collect `writeErrors[]` per walk, `ok = writeErrors.length === 0`, `p_error` names the table and message, `extra.write_errors` counts; the walk still continues past a rejected chunk — that half of "non-fatal" was right, the literal `true, null` was not. ⚠ **An `UPDATE … .select()` destructured as `{ data }` only reads a FAILED update as `[]` = "nothing to update"** — candy-listings published `deactivated: 0` for a rejected deactivation. Bind the error there too.

**Harness facts that made the fixes testable:** supabase-js RETURNS errors — a `try/catch` around the call cannot see them, so a test that injects `{ error }` on the write is the only arm that proves the guard; the shared fixture (`makeInstrumentedSupabaseFixture`) takes an ARRAY of payloads per table key to drive read-then-write sequences (`[{read}, {write}]`), and `failWrites` throws rather than returns, which is a different shape. **Every guard was mutation-checked by deleting the guard line** — the arm goes red on `ok` / `status` / the cursor, never on a message string. ⚠ **Five tests pinned the swallow as the contract** ("tolerates upsert errors (run still ok)", "all four write errors are swallowed: ok=true"); per the standing rule they were INVERTED in place, never deleted, with the old assertion quoted in the new test's comment.

## Displaced from CLAUDE.md 2026-09-20 (verbatim) — the OG-font instance of "a probe whose HARNESS differs from production"

CLAUDE.md keeps the RULE and now points here for the case. The displaced text, verbatim:

> ⚠ **And a probe whose HARNESS differs from production in the ONE dimension the answer depends on
> is not a measurement of production**: with **no `fonts`** supplied, `→` cost no fetch; production
> always passes `brandFonts()`, where it does.

⭐ **Why this one is the canonical instance:** the probe was correct in every respect except the one
that decided the answer. A glyph that needs no font fetch is free; the same glyph under
`brandFonts()` is not. The harness did not *approximate* production badly — it differed in exactly
the dimension under test, which is the only difference that can invert a result.

---

## Displaced from CLAUDE.md 2026-09-20 (verbatim) — the SERVER-SEEDED PROP bullet

Replaced in CLAUDE.md by a one-line pointer to make room for the WRITE-side shape above. The full canon for that shape already lives in this file (`initialFailed` / `renderToString`); this is the CLAUDE.md wording itself, preserved:

> - ⚠ **A SERVER-SEEDED PROP is a fifth layer the table does not cover:** `initial={rows}` arrives as `[]` with **no provenance**, so a component that distinguishes failure for its OWN fetch still concludes on the seed (7 by 08-24). Pass `initialFailed`, and **assert it by SSR (`renderToString`)** — a mount effect corrects the state before jsdom looks, so two OPPOSITE mutations pass every client test.

## ⭐ A TIMEOUT IS A CLAIM ABOUT WHAT YOU ARE WAITING ON, NOT ABOUT WHAT YOU CAN AFFORD (2026-09-12/13)

The badge-art change gave the OG cards official platform artwork with an RPC glyph as the guaranteed
fallback. It shipped with a **2.5s** budget on the fetch, sized by analogy to the jersey-number read —
described in its own comment as *"the other read on this path whose failure costs a glyph and nothing
else"*. That analogy is the defect. The jersey read hits **our own database**. This one waits on
`/api/badge-image`, a **PROXY** that on an edge-cache MISS must itself fetch Dapper's CDN — and that
route bounds its own upstream at a named constant, `UPSTREAM_TIMEOUT_MS = 8_000`.

⭐ **A client budget below the bound of the thing it is waiting on can only ever truncate a request the
callee would have served.** The number was already in the repo, in the file being called.

**How it was caught, and the only reason it took an hour.** The module's own warning line — added in the
same change precisely because *"an RPC glyph is a perfectly good-looking badge, so a card that quietly
stopped drawing official art looks exactly like a card that never tried"* — fired on the FIRST live
render after deploy. Reading the logs for that same request: **all 6 `/api/badge-image` requests returned
200 with `cache=MISS`, and 4 of the 6 marks still fell back.** The proxy served every one; the client gave
up first. ⚠ **Note the shape of the evidence: a 200 at the callee and a failure at the caller.** Neither
side logged an error. Anything that reads only one of the two sees a healthy system.

**🚨 The second defect, and the worse one: the memo CACHED THE MISS.** Documented as deliberate — "a badge
whose art is failing should cost a warm instance one attempt, not one per card". Wrong here, and wrong in
the way that hides itself:

* the callee is edge-cached for **24h** (`max-age=86400, stale-while-revalidate=604800`), so a failure is
  almost always a COLD-CACHE failure — **and the act of failing WARMS it**;
* so the retry a cached miss forbids is exactly the one that would have succeeded, instantly;
* and the blast radius is unbounded in the wrong direction: **ONE slow cold start poisons every card that
  lambda serves for the rest of its life**, drawing fallback glyphs on every share while the asset sits
  warm at the edge, looking perfectly fine throughout.

⚠ **A negative result is not a fact about the world — it is a fact about ONE attempt at ONE moment.**
Caching it is caching a measurement, which is this repo's "every figure is a DATED SAMPLE" rule showing up
in control flow instead of in prose. **Cache the success; drop the miss.** (Keep sharing the in-flight
promise — that is what the dedupe actually needs, and it is a different thing from caching the outcome.)

**The durable checks, before choosing any timeout:**

1. **Read the callee's own bound first.** If it is a route in this repo, the constant has a name. A budget
   under it is a truncation policy, not a budget.
2. **Ask what the FIRST caller pays versus the second**, whenever the callee is cached. Those are different
   numbers and the cold one is the one a social crawler pays.
3. **Check whether the bound is per-item or per-pass.** These fetches run concurrently in one
   `Promise.all`, so the per-URL timeout already bounds the whole pass — worst case 4s once, not 4s per
   badge. A per-item bound on a SEQUENTIAL loop would not have that property.
4. **Put the numbers in the failure log.** The first warning said "unavailable for 4 mark(s)" — that it was
   wrong, and nothing about why; diagnosing it cost a round trip. Elapsed-against-budget IS the diagnosis:
   at the budget means truncated by us, far under it means the callee said no.


## ⭐ THE ELEVENTH SHAPE (2026-09-12): a prefetch that COMPACTS on failure MISATTRIBUTES — the failed read renders as a TRUE-LOOKING claim about the WRONG subject

Every shape above turns a failed read into a false claim about the thing that failed. This one is
worse in the way that matters for a shareable surface: the failed read produces a **confident,
correct-looking claim about a DIFFERENT entity**, and the surface has no missing value anywhere for
a reader — or a test — to notice.

`lib/og/img-data.ts`'s `ogImageDataUris` prefetches a list of images and DROPS failures, closing the
gap. `/api/og/trophy-case/[username]` then read `uris[i]` alongside `rows[i]`. One failed image slid
every later image one slot forward, so the card captioned **Kevin Durant's Moment "Amon-Ra St.
Brown"** — one collector's property under another player's name, on the card built to be posted.

⭐ **THE TELL IS THE PAIRING, NOT THE VALUE.** The helper's own doc-comment said "order preserved",
and it is: order is preserved *among the survivors*. That is a correct sentence which is also the
bug, because the caller's contract is not order — it is POSITION. **Whenever a prefetch result is
read beside anything else about the same row (a name, a tier, a price), it must return a slot per
input.** `ogImageDataUriSlots` does; `ogImageDataUris` is now a filter over it, documented as
correct only for an ANONYMOUS montage (`lib/og/entity-card.tsx`).

⚠ **AND NO ROUTINE TEST CAN SEE IT.** A render test asserts the card renders; it does. A byte test
asserts it differs from the empty case; it does. The assertion that works is **differential between
two failures**: render with image 1 failing and again with image 6 failing, and assert the two are
NOT byte-identical. Under the compacting read they ARE identical — both collapse to the same five
tiles under the same five names, and only the (invisible) pairing differs. Pinned in
`__tests__/api-og-trophy-case-render.test.tsx`.

### The same session's plainer instance: the card CLAIMED SIX and DREW FOUR, and nothing said so

`/api/og/profile/[username]` printed `N / 6  TROPHY CASE` from the RPC's row count and drew the case
from the post-prefetch array. **The two were never compared**, so a trophy whose ART failed vanished
while the label kept asserting it. Both cards now keep a named `ART UNAVAILABLE` tile — the trophy
IS pinned, only its picture is missing — and `console.warn` the dropped Moments **with their URLs**.

⭐ **THE GENERAL RULE: a count and a rendering derived from DIFFERENT stages of the same pipeline
are two claims, and nothing reconciles them.** Grep for the shape — a `.length` on a pre-filter
array printed next to a `.map` over the post-filter one.

### Why nobody found it for months: the art had been failing for TWO WHOLE COLLECTIONS

Measured live 2026-09-12. `ogImageDataUri` dropped every image whose URL was **site-relative**
(Disney Pinnacle addresses all art as `/api/public/pinnacle-image/<render_id>`, because Dapper's CDN
serves only signed short-lived URLs) and every image served as **WebP** (all **6,190 of 6,190**
`nfl_all_day` editions carry `format=webp`; satori cannot decode it). So no Pinnacle or All Day art
had ever rendered on any OG card — the moment card included, not just the trophy tiles.

⭐ **Both were URL SHAPES the module declined to normalize, not judgement errors, and both were
fixed in `ogImageTarget` rather than at the call sites that noticed** — `/api/og/moment/[id]` passes
`thumbnail_url` straight in and had both holes too. **A drop-on-failure helper hides its own
population: the callers degrade gracefully, so the failure rate is invisible until someone counts
tiles in a rendered PNG.** The `console.warn` naming the Moment AND the URL is what turns the next
occurrence into a log search.

⚠ **STILL LATENT:** the Pinnacle render measured **2,896,041 B against the module's 4 MB cap** (72%).
A larger Pinnacle `front.png` silently reintroduces exactly this symptom with a different cause, and
that route takes no width param. Register **#89**.

### ⭐ THE CAP ITSELF WAS THE THIRD DROP, AND IT WAS PERFECTLY CORRELATED WITH VALUE (2026-09-12)

The 4 MB cap removed art from **100% of Ultimates and 0% of Commons** — the worst possible
correlation, because it blanks exactly the Moments people share. Dapper's artwork gets richer as the
tier rises (foils, particles, transparency) and that costs bytes in a 2880×2880 PNG. Six random
`/editions/` files per tier, `Content-Length` measured directly: **ULTIMATE 6/6 over (median
6.73 MB) · LEGENDARY 5/6 · RARE 4/6 · FANDOM 4/6 · COMMON 0/6 (median 3.21 MB)**. Both ends rendered
and looked at: edition `220:8093` (ULTIMATE, $1,350) published a **blank 36,440 B card**; `133:4738`
(COMMON, $0.39) published full art at 167,677 B.

⛔ **RAISING `maxBytes` IS THE WRONG FIX** — at 7 MB the base64 data URI is ~9.3 MB, past the
7.67 MB satori failure the module already documents. **The cap is correct; the payload was the
defect**, and the payload is a 2880px master drawn into a 550px pane.

So art that no origin will size for us now goes through **our own `/_next/image?url=…&w=640&q=75`**.
Three properties were re-derived from the INSTALLED Next (16.2.9) rather than assumed, because the
whole fix turns on the optimizer returning a format satori can decode:

- ⛔ **`Accept: image/*` IS LOAD-BEARING, NOT DECORATIVE.** `images.formats` defaults to
  `["image/webp"]` and `getSupportedMimeType` returns a format **only when `accept.includes(it)`**
  (`image-optimizer.js:222`). `image/*` does not contain the literal `image/webp`, so it negotiates
  to `""` and a PNG upstream comes back PNG (`:1118`). **Naming webp or avif in that header would
  blank every card.**
- `images.qualities` defaults to `[75]` and a quality outside it is a **400**; `w` must be a member
  of `deviceSizes ∪ imageSizes`, where **640** is the smallest entry still covering the largest slot
  any card draws (the moment card's 550px pane). Both are pinned by importing `imageConfigDefault`
  into `__tests__/og-img-data.test.ts`, so a Next bump reds the suite instead of silently 400ing
  back to blank cards.
- **The direct fetch stays as the fallback on ONE shared budget**, so the leg can add art and never
  remove it — a `remotePatterns` drift, an input sharp will not touch, or the `next start` / Vercel
  difference on a LOCAL url that answers 302 all land on exactly the previous behaviour.

⚠ **A `width=` PARAM IS NOT A TEST OF WHETHER ART IS SIZED.** Two origins genuinely pre-size and are
skipped (`assets.nbatopshot.com/media/<nft_id>/image?width=400` → 31,507 B;
`media.nflallday.com/editions/<n>/media/image?width=512` → 45,121 B) — optimizing those would
**UPSCALE** them, since sharp enlarges by default. But `hiResThumb()` appends `?width=640` to EVERY
`assets.nbatopshot.com` url including the 2880×2880 statics, where the origin ignores it. The test is
a size param **on an extensionless render endpoint**; a static image file is never "already sized"
whatever query it carries. Keying on the param alone would have re-opened this defect on both trophy
cards — the exact surface it was found from.

⚠ **COST, STATED AS A UNIT COUNT BECAUSE THAT IS WHAT WAS MEASURED.** This overturns half of the
HeroMontage entry's "routing through `/_next/image` would create a real metered bill": that was right
for HTML page tiles (five per view, several widths) and this is OG cards only, one width, one
quality, with the two pre-sized origins (9,416 rows) skipped. Worst case ≈ **14.3k unique
`(source, w=640, q=75)` transformations** — TS statics 8,405 + Golazos 575 + IPFS proxy 2,886 +
Pinnacle ≤2,412 — and only for editions a crawler actually fetches inside one cache window. 🚨 **The
per-transformation rate and the Pro allowance were NOT re-measured** (no Vercel egress from the
sandbox). The zero-cost alternative is known and unbuilt: Top Shot's own CDN resizes
`media/<rep_nft_id>/image?width=N`, but the OG routes carry `thumbnail_url`, not a rep nft id.

### ⚠ THE CAPTION BUDGET: an estimate that was wrong by 11% and right by accident (2026-09-12)

Both trophy cards clip detail lines to a CHARACTER budget, because satori's `text-overflow: ellipsis`
no-ops often enough that counting characters is the thing that holds. A budget that over-counts does
not clip — it **WRAPS**, and two ~12px lines centred in a 13px box are both sliced through the
middle. The live instance is Disney Pinnacle's 51-character
`" Walt Disney Animation Studios • The Lion King Vol.2"`.

🚨 **AND THE SECOND FAILURE MODE, found 2026-09-13 BY LOOKING AT A RENDER RATHER THAN BY REASONING:
a CENTRED flex line with `overflow: hidden` EATS BOTH ENDS.** The profile card's new name strip drew
a 44-character UFC title as **"Adesanya vs Alex Pereira UFC 2"** — `"Israel "` silently gone from the
**FRONT**, with nothing on the card to say a clip had happened. ⛔ **A caption that removes the first
word of a NAME is worse than one that ellipses the last**, because a truncated tail still identifies
the subject and a truncated head can identify the wrong one — the misattribution class, arriving
through the layout instead of through an index. The prior analysis of this exact strip had predicted
*"clean ellipsis, one line"*, which is what CSS would do if satori honoured it. ⭐ **The rule: clip by
CHARACTER COUNT before the text reaches a centred box, and prove it with a rendered PNG — the
difference between a tail clip and a both-ends clip is invisible to every assertion that only checks
the text FITS.** `monoCharBudget(px, fontSize)` in `lib/og/trophy-detail.ts` is the size-aware
sibling of `captionCharBudget(w)` for cards whose caption scales with the tile.

⭐ **The first diagnosis estimated the glyph advance at "mono ≈ 0.6em" → 6.3px at 10px → a ~12%
over-count. Parsing the shipped TTF says otherwise:** `public/fonts/ShareTechMono-Regular.ttf` is
`unitsPerEm = 1000` with an advance of **540 on 191 of its 194 glyphs** — 0.540em, **5.70px** with
the 0.3px letter-spacing. The real over-count was **~1.8%**, and it was still enough: at both widths
with live collectors behind them the old `w / 5.6` overflowed by **exactly one character**
(w=170 → 171.0px; w=280 → 285.0px). **The conclusion survived the correction and the number did
not** — which is why the divisor is now derived in `captionCharBudget()` and asserted against the
font file itself in `__tests__/og-trophy-caption-fits-its-tile.test.ts`, with controls in BOTH
directions (5.6 fails the fit case, 5.9 fails the tightness case).

⚠ **Nothing else in CI measures layout** — jsdom boxes are zero and the real browser in `e2e/` never
renders an OG card — so a font swap or a size bump has no other witness.

## ⭐ THE PAGED-BREAK BAN, AND THE CORRECT IMPLEMENTATION THAT TAUGHT IT (2026-09-12)

CLAUDE.md has long named this class — *"a PAGED read that `break`s on error returns a PARTIAL list no
caller can distinguish from a complete one… the tell is the control-flow keyword"* (#28, the sitemap
that served **24,000 of 27,246** editions under a 200). **There was no guard**:
`catch-blocks-do-not-assert-completeness` covers the React `catch` + `setExhausted` shape, not the
server-side `break`. There is one now —
`__tests__/paged-reads-do-not-break-into-a-silent-partial.test.ts`, a ban at zero.

⭐ **THE SHARPEST VERSION OF THE CLASS: the paging loop is usually itself the FIX for PostgREST's
silent 1,000-row clamp, and `if (error) break` reaches the identical outcome by another route. The
fix's own failure mode recreates the bug it fixed.** `fetchJerseyNumbers` in `/api/sniper-feed` is
exactly that — its comment records that a bare `.select()` returned 1,000 of 1,317, *"a successful
read of the wrong rows"*, and its error branch could return the same truncation silently.

⚠ **AN EXCLUSION SET FAILS OPEN.** `fetchRetiredMomentIds` builds a set of moments to REMOVE from the
feed, so every id a partial walk misses **leaks back IN**. **A short exclusion list is not a smaller
answer, it is a wronger one** — and it is the one case where "fewer rows" is not the conservative
direction.

**The four remedies the guard accepts** (all real, none a dodge): a `complete` flag · a `throw`
(`lib/sitemap-data.ts`'s `SitemapReadIncomplete`) · a `console.warn` naming the cut-short walk ·
**capture-and-check**.

🚨 **THE FOURTH ONE EXISTS BECAUSE A CORRECT IMPLEMENTATION WAS FLAGGED FIRST.**
`app/api/cron/compute-laliga-pack-ev` writes `if (error) { poolErr = error; break }`, then under its
own comment *"⛔ A PARTIAL POOL IS NOT A SMALLER POOL"* checks `if (poolErr)` and **fails the run**.
That is precisely what the guard exists to require, and the first matcher called it an offender —
**a guard punishing its own success.** ⭐ **It is not a blanket exemption: the hoisted name must be
READ again after the break.** A capture nobody checks is still a hit.

⚠ **AND A MUTATION THAT LEAVES THE REMEDY IN PLACE IS NOT A MUTATION.** Three of the first four here
"survived" because they reverted only part of the fix — the `complete` flag or a later reference
stayed behind and cleared the check. **Revert to the committed pre-fix file** (`git show
HEAD:<path>`) rather than hand-editing a hunk; that reds the guard and names both sites.

## Displaced from CLAUDE.md 2026-09-09 (verbatim) — the "fix per PANEL" instance detail

CLAUDE.md keeps the rule; its instance lives here. Verbatim, as it stood before the 2026-09-09 pass:

> - **Fix per PANEL, not per page.** A page with one honest error branch is not an honest page —
>   **instance six landed on a page a prior audit had already hardened.**

⭐ That is the whole point of the rule: the page had been audited, a panel on it had an honest error
branch, and a DIFFERENT panel on the same page still concluded from a failed read. **"This page was
fixed" is not a property of a page; it is a property of each panel on it.**

## Displaced from CLAUDE.md 2026-09-08 (verbatim) — the ISR-caches-a-failed-read instance detail

CLAUDE.md keeps the RULE and its test discipline; the measured instance that produced it lives here so
the rule stays one line. Verbatim, as it stood in CLAUDE.md before the 2026-09-08 documentation pass:

> - ⚠ **ISR CACHES A FAILED READ for the whole `revalidate` window** — a COLD regeneration over the 8 s
>   `BOARD_LIVE_TIMEOUT_MS` served `/insights/pack-drops` degraded **15 min** at `x-vercel-cache: HIT`
>   while the API answered in 1.2 s. It self-heals warm, so it is **easy to declare fixed by accident**:
>   test *"does a COLD pass exceed the budget"*, never *"is the page OK now"*.

Also displaced the same day, from the `/sitemap/3.xml` bullet: the instance numbers (**24k of 27.2k rows
served under a 200**, FIXED as register #28). The rule — a paged read that `break`s on error returns a
partial list no caller can distinguish from a complete one, the tell is the control-flow keyword rather
than any copy, and the fix is to throw or carry `complete:false` — stays in CLAUDE.md.

⚠ The status of the ISR item itself is register **#33**, not this file. Resolved 2026-10-10: `/insights/pack-drops` reads through the board-cache ladder (`readBoardOrLive`), so a failed regeneration serves the last complete snapshot. ⭐ **The remedy for this class on any board is that ladder, not a bigger budget.** Register the board in `WARM_BOARDS` with a builder that returns `ok:false` on an incomplete read. ⚠ **For a board of LIVE PRICES pass `readBoardOrLive(…, { liveFirst: true })`** (2026-11-30, `/insights/pack-sniper`): the default ladder serves a snapshot up to 20 min old AHEAD of a healthy live read, which would make every render staler than the ISR window; `liveFirst` skips that rung so the snapshot only stands in when live fails or overruns.

## ⭐ 2026-09-03/04 — THE NINTH SHAPE: a SWEEP's `ok` means it COMPLETED, not that its LANES worked

`sales-serial-backfill` logged **`ok=true` on 36 of 36 runs** while its Top Shot lane failed **100%
for a month** — 3,071 rows filed under `failure_reason='unknown'` (Cloudflare 530/1033 and 429/1015
from `public-api.nbatopshot.com`, decommissioned since ~08-28), newest failure on every 2-hourly tick.
Three independent layers each said "not my job", and every one of them was individually correct:

1. **Per-target failures are not sweep failures** — and that is right: escrowed/moved moments legitimately
   produce `onchain_nil` batches on the healthy All Day lane, so failing the sweep on them would cry wolf daily.
2. **The pipeline was on NO cadence-watchlist arm** — so neither the silence nor the (later) no-success
   detector could see it. It ran 12x/day, on time, forever.
3. **The failure bucket was named `unknown`** — a name that reads as "miscellaneous", not as "the host is gone".

⭐ **The tell was not a red anything.** It was one query nobody runs:

```sql
SELECT failure_reason, count(*), max(last_failed_at)
FROM <the pipeline's failures table> GROUP BY 1 ORDER BY 2 DESC;
```

A transport-shaped reason carrying a **newest timestamp on the current tick** is a dead lane, whatever
`ok` says. The same read on `extra.per_collection.<lane>.resolved` = 0 across ticks says it a second way.

**The fix has two halves and both are needed.** (a) The lane's data source was ported (Top Shot serials
are on chain: `&{TopShot.MomentCollectionPublic}` at `/public/MomentCollection`, `borrowMoment(id:)`,
`.data.serialNumber`), and (b) the sweep now **fails itself** when a lane processes >= 20 targets and
**every one** fails on a TRANSPORT reason (`borrow_error`/`unknown`) — data reasons (`onchain_nil`,
`no_holder`) deliberately excluded so the All Day residual cannot trip it. Plus a watchlist row, so the
no-success arm can see the next dead host within 12 h.

⚠ **Generalise the QUESTION, not the pipeline:** for any sweep that fans out over independent lanes,
sources or collections, ask *"can one lane be 100% dead while the sweep reports ok?"* If yes, the
answer is a per-lane transport check, not a comment.

## 2026-09-04 — THE BOUND ITSELF CAN BE THE DEFECT: three ways a read-timeout helper manufactures a false claim

Written after converting **89 API routes** to a shared read bound (`lib/api/bounded-read.ts`, ratchet
`api-routes-that-degrade-honestly-also-bound-their-reads` 130 → 42). The conversion is recorded in the
ledger; what belongs *here* is that **a helper written to prevent the honesty class introduced three
instances of it, and two shipped before a test caught them.** All three generalise past this helper to
any shared "degrade gracefully" primitive.

### 1. Reducing a thrown error to its MESSAGE strips the field the classifier reads

The first draft folded a transport rejection into `{ message: String(e) }`. `apiErrorResponse`
classifies on **`error.code`** — `57014` becomes a retryable **503**, everything else a hard 500 — so
the rebuild silently deleted the classification and `/api/collection-snapshot` began answering a
statement timeout with a **500 telling the caller not to retry.** An honest answer made *less* honest,
by the helper meant to protect it.

⚠ `tsc` was clean and **1,456 of 1,457 test files passed.** The one that caught it was
`api-collection-snapshot.test.ts`, which had pinned that 503 months earlier — **a guard written for one
route catching a defect introduced by a helper written for 58.** That is the argument for the
failing-first test living on the OFFENDER rather than on the fix.

**Rule: pass a thrown value through INTACT whenever it can carry a code.** Build an envelope only for a
thrown primitive, which never had one.

### 2. A COUNT envelope's timeout value is a fabricated zero waiting to happen

`{ count: "exact", head: true }` reads resolve `{ data, error, count }`. The shared envelope had no
`count`, so `tsc` refused the first such call site — and **the obvious repair is to add it with `0` on
timeout.** That is exactly the shape CLAUDE.md bans (*"`?? 0` on a supabase count … publishes a measured
zero"*), except a helper does it at **every converted call site at once**, which is strictly worse than
the 504 it replaced.

`count` is **NULL on timeout and NULL on a thrown error**, stated explicitly rather than omitted. ⚠ And
the control matters as much as the case: **a MEASURED zero must still survive** — collapsing a real `0`
to `null` is the same conflation in the other direction, so both directions are pinned.

⭐ The call site that forced the question (`/api/wallet-cost-basis`) already carried a comment about this
defect in an earlier costume — *"the old `totalAcq ?? trackedCount` turned that into 'tracked on 42 of
42' — a 100 % coverage claim manufactured from a read that never returned"* (2026-09-03). **It was fixed
one day before the helper that would have re-broken it arrived.**

### 3. 🚨 NEVER BOUND A WRITE — the trade is not the same one, and it inverts

A read bound abandons the **WAIT**, not the statement: supabase-js has no cancel, so the query keeps
running server-side. On a READ that is the intended trade — the caller gets an honest 503 instead of
blocking. **On a WRITE it manufactures the false claim in the one direction the caller cannot check:**
the response says the write failed while Postgres commits it. A write needs an idempotency key or a
status re-read, never a timer.

⛔ **This is why the route ratchet stops at 42 rather than 0, and why the guard now ARGUES rather than
counts.** All 42 remaining routes export a POST/PUT/PATCH/DELETE or are cron/admin/backfill. A number
that only ever falls invites the next reader to finish the job, and finishing it is the one change that
guard exists to prevent.

### 4. What the conversion exposed in the routes themselves

Bounding a read turns an overrun from a HANG into a **RETURNED error** — so any route that handles a
thrown error but silently swallows a returned one has its rare defect promoted to the common path.
`/api/pinnacle-wallet` was exactly that: its only error handling was a top-level `catch`, so a thrown
error 500'd while a returned one rendered **`ok: true` with `moments: []`** — *"this wallet holds
nothing"*, about the reader's own holdings. The honest signal was already on the wire (a per-leg
`errors` envelope) and nothing obliged the client to read it; the empty array is the more legible of the
two.

⭐ **So the guard ships in the SAME commit as the bound, never after it.** And its own
errors-envelope test — which asserted `ok: true` with the MOMENTS leg failed — was **INVERTED, not
deleted**, per the standing rule: the envelope check is genuinely useful for the ADDITIVE legs, which
degrade to `null` and make no claim, so it moved to those.

### 5. ⚠ The measurement discipline that made this safe at 89-route width

`boundedRead`'s **typed return makes an early cut a compile error**, which is why a mechanical
conversion could be run at that width at all: the two chains a balanced-paren codemod cut short (a
comment line between chained calls) were caught by `tsc`, not by review. But **two live regressions in
three passes were caught by neither `tsc` nor the touched-file tests — only the full suite**, and both
by a test belonging to a different route. **Run the whole suite before pushing a change this wide**, and
prefer a human read per file once the mechanical shapes are exhausted.

## Key files to always reference

- `lib/collections.ts` — collection registry
- `lib/launch-flags.ts` — single-source-of-truth compile-time launch flags (`CANDY_MLB_PUBLIC`, `PANINI_PUBLIC`) for STAGED public `/insights` surfaces. Each flag fans out to 5 consumers (proxy.ts route wall, sitemap, `/insights` hub card, the surface layout's `robots`, smoke-test public list) so go-live is a one-line, atomically-cascading, git-reviewable diff. Flipping either is a PUBLIC-EXPOSURE change — Trevor's call only.
- `lib/api-error.ts` — **`apiErrorResponse(err, tag, fallback?)`: the REQUIRED failure path for every route a USER can reach — anonymous OR signed-in.** (This bullet said "every route an ANONYMOUS visitor can reach" until 2026-08-13; that scope was wrong and the wrongness is the finding — see below.) `safeApiError` classifies (SQLSTATE first, message-sniffing second) and this builds the response: stable copy + code, driver detail to the log only, `Cache-Control: no-store`, `Retry-After` when retryable, and **503-not-500 for a timeout** so transient capacity stays out of the hard-5xx budget that pages on genuine breakage. ⚠ **The scope of this defect has now been mis-filed FIVE times, each time as "the routes I happened to be looking at"**: D3 filed it as `/api/sets`; 2026-08-11 filed it as six `/api/public/insights` routes, then found all 29; 2026-08-12 swept the routes `proxy.ts` actually lets anon reach and found **43 more sites across 33 files** — plus **33 concierge tool-result sites** in `support-chat/route.ts` that hand driver text to the MODEL (which can quote it to the user), a surface no HTTP-body grep sees; 2026-08-13 swept the routes `proxy.ts` **gates** and found **120 more sites across 64 files** (`7e6a4a2c`).
  ⚠ **DURABLE — the anon guard's greatest strength IS its scope limit, and that is why the fifth filing existed.** The guard keeps no route list precisely so it cannot miss a route someone forgets to add — it EXECUTES `isPublicPath` from `proxy.ts` over every route file on disk. But deriving the file set from the security wall also *fixes the scope to that wall*: everything behind sign-in was outside it **by construction**, and no amount of running it would ever have said so. The leaking surfaces were the collector's own `/profile`, `/wallet`, `/alerts`, `/watchlist` and `/portfolio`; `/api/profile/trophy/reorder` is rendered **straight into a toast** by `app/dashboard/page.tsx`, so a statement timeout was shown to a collector as the reason their trophy case did not save. **A signed-in user is still a member of the public** — the only routes where a driver message is acceptable are ones gated on a shared OPERATOR SECRET, where the reader is holding the token. When a guard derives its inputs from a predicate, ask what that predicate is *silent* about.
  **Two guards now, plus one shared vocabulary.** `__tests__/anon-api-no-driver-message-leak-guard.test.ts` (anon-reachable) and `__tests__/authed-api-no-driver-message-leak-guard.test.ts` (everything a signed-in user can reach, excluding operator-secret surfaces — and it asserts those exclusions really carry a secret gate, **and** that the anon guard's set is a SUBSET of its own so no route falls between them). Both import the five leak spellings from **`__tests__/helpers/driver-message-leak.ts`** — one source of truth, created because this repo has already paid for the alternative: the anon guard once shipped with four spellings where its predecessor had five, and the missing inline-ternary form was still live on 12 sites. **Add a spelling there and every guard widens at once.**
  ⚠ **The fix can destroy the one thing the user needed to be told.** `safeApiError` only knows Postgres, so blanket-applying it to four routes that throw their own "Could not resolve `<username>`" replaced an actionable **400** with "Something went wrong." at a **500**. Hence `isUnresolvedIdentifierError` / `unresolvedIdentifierResponse`: classify on the message **server-side**, publish fixed copy. Reading a thrown message to classify is fine; publishing it is not. Same care on contract keys — `matched: true` is preserved deliberately, because "your listing DID match and only the recording failed" is a different thing to tell a user than "no match".
  ⚠ **The leaked text is not always ours or Postgres's.** `/api/pack-listings` was publishing **Dapper Studio's** internal GraphQL wording (`aafd014d`) — a third-party endpoint we do not control, reached only by signed-in users, which is exactly why it outlived every anon sweep. Also note two codemod regressions caught by existing tests when this class was swept mechanically: a 502 flattened to 500 in `breaks/{draft,lock}` (**the third-party-upstream distinction tells an operator whether WE broke**), and `rows: []` / `results: []` dropped from two bodies — the drop is correct (empty data beside a 500 lets a caller who skips `res.ok` render "no market data" from an internal error) but must be deliberate and commented, not accidental.
- `lib/insights/board-error.ts` — **`boardUnavailable(err, board, fallback?)`: a thin alias of `apiErrorResponse` for `app/api/public/**`**, keeping the board-specific log scope and default copy.** Never return a driver message from these routes — they are anon-readable AND the concierge's `fetchPublicInsight` forwards `json.error` straight into the model's tool result, so a Postgres "canceling statement due to statement timeout" reaches both visitors and the assistant (deep-audit D3). Swept and fixed across all 29 routes 2026-08-11; the leak had **three spellings** (`{ error: error.message }`, a `const msg = e instanceof Error ? …` then `{ error: msg }`, and a bare `{ error }` shorthand — `lib/supabase-paginate` returns `error` as a **string**, already the message), which is why a grep for the obvious one finds less than half. Pinned by `__tests__/public-insights-no-driver-message-leak-guard.test.ts` (directory-driven, all four spellings) — ⚠ a SOURCE test because no type forbids this: a string in a response body type-checks perfectly, so `tsc` can never catch a regression. The helper also sets **`Cache-Control: no-store`** (these routes set a PUBLIC `s-maxage` 300..3600 cache on success, so a cacheable 503 would pin a momentary blip into a sustained outage) and normalizes a bare-string error before classifying (else a timeout is misreported as a hard 500 instead of a retryable 503).
- **"A failed read must not render as an answer" — THREE helpers, one per layer. Pick the one for your layer; do not invent a fourth.** The class was swept out in stages during 2026-08-11/13 and each stage found a spelling — or a whole SURFACE — the previous sweep structurally could not see, so the helpers are deliberately separate:
  | layer | helper | the failure it prevents |
  |---|---|---|
  | any **API route a user can reach** — anon OR signed-in; only operator-secret surfaces are excused | `lib/api-error.ts` → `apiErrorResponse()` (`boardUnavailable()` is its `/api/public/**` alias) | publishing the driver's own message, edge-caching a 503, and a 500 where 503 is true |
  | **server page** (`app/insights/**/page.tsx`) | `lib/insights/board-status.ts` → `summarizeDegraded()` / `degradedFromSource()` | an empty board at HTTP 200, indistinguishable from "nothing matched" |
  | **client dashboard** (`components/analytics/**`) | `lib/analytics/fetch-json.ts` → `fetchJson()` | a `.catch` in a `useEffect` collapsing network/5xx/bad-body/empty into one `null` |
  | **OG social card** (anywhere under `app/api/og/**`) | `lib/og/board-empty-copy.ts` → `boardEmptyCopy(fetched, noun)` | one line for both an empty board and a failed read — **baked into a cached PNG** |
  | **a board's ROW COUNT**, anywhere it is published (`/api/public/insights/**` meta, and any OG card header) | `lib/insights/board-meta.ts` → `boardRowMeta(n, limit)` / `boardRowMetaComplete(n)`; `lib/og/board-count.ts` → `fetchBoardCount()` + `boardCountLabel()` | a **capped page length** published as a board total |
  | **link-preview metadata** (`generateMetadata` in any shareable `layout.tsx`/`page.tsx`) | no helper — the RULE is *never emit a figure the read did not produce*; see `profileDescription()` / `trophyCaseDescription()` | a failed read publishing **"Portfolio: $0 FMV across 0 moments"** into the unfurl of a named collector |
  | **server page PANELS, below whatever the page already hardened** | no helper — branch on *did the READ succeed*, and place the guard on the **post-filter** array | `?? 0` on a null stats object rendering **"No sales in the last 24h"** while the collection did 8,332 |
  ⚠ **The sixth instance landed on a page whose honesty had ALREADY been fixed, which is the transferable part (P0, 2026-08-15).** `/nba-top-shot/overview` and `/nfl-all-day/overview` stated **"No sales in the last 24h"** while Top Shot had done **8,332** sales and All Day 240 in that window. Every honest layer worked — `/api/collection-stats` returned a proper **503**, the KPI band showed em-dashes, the amber banner rendered — and then `overview/page.tsx` applied **`?? 0`** to the same null `stats` two panels lower and turned it into a market assertion, **the page contradicting itself on screen** while its own Insider Signals panel listed 269- and 171-moment sweeps from 1–2 h earlier. Deep-audit **D11 hardened the KPI band directly above these panels and did not reach them.** *A page is not "made honest" by fixing the component that failed; every panel that consumes the same failed read needs the same branch* — now on `statsUnavailable` (did the read succeed) **before** any length check. ⚠ **The empty-state guard also has to sit on the POST-FILTER array**: top sales are name-filtered before render, so a guard testing the RAW array saw length 5, skipped the empty state, and the filter then stripped all 5 — **a blank panel with no copy at all**, live on `/disney-pinnacle/overview` because a Pinnacle ingest regression left every top sale with a NULL `edition_id`.
  ⚠ **INSTANCES EIGHT THROUGH TWELVE (2026-08-16) FORM A SUB-CLASS WORTH NAMING SEPARATELY: THE FALSE CLAIM IS ABOUT THE READER'S OWN ACCOUNT.** That is the worst version, because the reader is the one person who knows the claim is wrong and has no way to tell that we know it too — and unlike a market claim, it is *actionable*, so it makes them do something. Four surfaces in one sweep: `/my-teams` told a collector who follows six teams **"Follow a team to build your hub"** (an invitation to start over) and told them to **"Add a wallet address … on your profile"** they had already added; `/fast-break` and `/road-to-the-ring` both rendered **ConnectWalletCard** to someone who HAS pinned a wallet. ⚠ **That last one was COPY-PASTED VERBATIM** — the identical eight-line `saved_wallets` query in both pages, carrying the identical missing `error` — so the fix is ONE shared module (`lib/wallet/pinned-wallet.ts`), not two edits. This repo has paid for the copy-pasted version of a defect twice already (15 OG cards, 5 sales indexers); **when you find one of these, grep for the query before fixing the file.** ⚠ **All four sat behind SIGN-IN**, which is exactly why no sweep had reached them: the anon driver-message guard derives its file set from `isPublicPath`, so everything past the auth wall is outside it **by construction** — the guard-scope class again, and the reason this file already states that *a signed-in user is still a member of the public*.
  ⚠ **INSTANCES THIRTEEN AND FOURTEEN (2026-08-16) ARE THE SAME COPY-PASTED LOADER AGAIN, AND THEY ADD ONE THING: A SECOND PATH TO THE SAME FALSE CLAIM THAT IS INVISIBLE IN THE DIFF.** `/dashboard/history` and `/dashboard/packs` each carried the identical twenty-line `saved-wallets` loader — `if (!res.ok) { setWallets([]); return }`, no error state anywhere — so a 503 rendered **"No verified wallets yet — Verify a wallet from your dashboard, then come back here"**, with an **Open dashboard** button, to a collector who had already verified one. Actionable in the worst way: it sends them to redo finished work. ⚠ **Both also ran the fetch inside `try { … } finally { … }` with NO `catch`**, so a thrown fetch escaped as an unhandled rejection while `wallets` sat at its `[]` initial value and the `finally` cleared the loading flag — **a render byte-identical to the non-2xx path**. Fixing only the status check would have left the offline case lying. Fixed as ONE module (`lib/wallet/verified-wallets.ts`, deliberately NOT merged with `fetchPinnedWallet` — server vs client, collection-scoped vs cross-collection, unverified vs verified). **Second copy-pasted instance of this class in two days: grep for the query before fixing the file, every time.** ⚠ Checked in the same sweep and **CLEAN**, recorded so nobody re-derives them: `/dashboard/api-keys` (consults `loadError`), `/dashboard/alerts` and `/alerts` (per-leg `failed` flags), and `[collection]/collection`'s saved-wallets read, which is **prefetch-only and never rendered** — a failure there costs cache warming, not truth.
  ⚠ **THE WORST INSTANCE IS NOT A FALSE CLAIM AT ALL — IT IS SILENT DATA LOSS, AND THE USER'S OWN TRUST IS THE MECHANISM (`/profile/edit`, 2026-08-16).** The render was `loading ? "Loading…" : <form>` with **no failure branch**, so a failed `/api/profile/bio` left the form at its EMPTY initial state and presented it as your profile — and `save()` POSTs **every field unconditionally**, so editing one thing and hitting Save overwrote display name, tagline, socials and avatar with nulls. ⚠ **The fix has to WITHHOLD the form, not annotate it**: a banner over a blank editable form still lets a save go out, and the save is the destructive act — so the test asserts the **ABSENCE of the editor and of the Save button**, not the presence of an error message. ⚠ **A second, independent loss vector on the same page**: `/api/profile/teams` REPLACES the full list, and the loader's `.catch(() => [])` was indistinguishable from "no favourites", so any save after a failed teams read **deleted every favourite team — exactly what `/my-teams` reads back**. That leg is now SUPPRESSED rather than sent: leaving them untouched is the only safe answer when we do not know what they are. **When a page LOADS state and WRITES IT BACK, a failed read is not a display bug, it is a delete.** ⚠ **The same shape in a JOB, not a page (`compute-achievements`, 2026-10-17):** each achievement ran `const { count } = …; x = count ?? 0` with `error` unread, and a zero meant `deleteAchievement`, so every failed count deleted a collector's badge. It read `saved_wallets.owner_key` and `trophy_moments.owner_key`, neither of which exists, so the weekly run found ZERO owners and answered `ok:true` for six months (last row 2026-04-20). It also matched tier `'Legendary'` against an UPPERCASE column, so one badge could never be earned. The fix routes every write through one decision (`supabase/functions/_shared/achievements.ts` `decide()`): **a failed read SKIPS and leaves the row as it was; only a successful read may upsert or delete**, and any skipped read makes the run answer 500. Its first production run proved the path: a statement timeout on one read left that badge untouched and reported the error, where the old code would have deleted it.
  ⚠ **A COMMENT IDENTIFYING A CLASS IS NOT A SWEEP OF IT (`TrophyPickerModal`, 2026-08-16).** That file's header documents, in detail, an instance of this very class — the `PICKER_LIMIT` search-scope cap rendering "No moments match the current filter" about someone's real collection. The **failed-read** instance sat **two lines above it in the same effect**, uncaught: `.then(r => r.ok ? r.json() : null)` → `?? []` → *"No owned moments found yet — try the manual tab if you know the moment ID."* A claim about the reader's own holdings, and **actionable** — it sends them to type an id for a Moment we merely failed to fetch. **When you find one of these, grep the same FILE for the others before closing it.**
  ⚠ **THE STRONGEST FORM OF THIS CLASS FOUND SO FAR, and it is worth recognising by shape: the false claim came with a GUARANTEE attached.** `/fast-break` rendered *"No active Fast Break run — **We'll surface the next run here as soon as Top Shot opens it**"* out of an unchecked `const { data: run }`, i.e. during a live run it both denied the run and promised it would have said otherwise. ⚠ Its header **subtitle** asserted "No active run" too and renders ABOVE the gate ladder, so fixing only the card would have left the claim on screen — **sweep every site that consumes the same failed read, not the one that failed**. Same page, third site: a failed slate read rendered as a quiet night, which is a real answer the NBA produces most weeks.
  ⚠ **AN EMPTY STATE THAT CONCLUDES IS WORSE THAN ONE THAT MERELY REPORTS, and it is the last shape to look for once the plain ones are swept (2026-08-16).** The sniper's Listing Suggestions panel printed *"No listing suggestions found. **Your moments are priced at or below current market asks.**"* — a specific analytical claim about the reader's portfolio, produced by **three** paths in which no comparison ever happened (a non-2xx `/api/collection-snapshot`, a thrown fetch whose `.catch` only stopped the spinner, and the deals feed not yet loaded). ⚠ **It is actionable in the direction of INACTION** — it tells a collector not to re-list, which is the quietest possible harm: they do nothing and never learn why. ⚠ **When there are two ways to fail, their ORDER is load-bearing**: `read-failed` must beat `no-market`, or a failure on the reader's own collection is blamed on the market feed, pointing them somewhere that will never fix it. And the conclusion must **stay reachable** when both sides loaded — routing a true, useful answer into a failure notice is the mirror-image defect. Sibling shapes already fixed: *"Benchmark data may be too thin"* and *"try a longer time range or lower min FMV floor"* — **advice to fix a filter that is not the problem**.
  ⚠ **THE FURTHEST-REACHING MEMBER OF THIS FAMILY IS AN ALERT, BECAUSE ITS OUTPUT IS SILENCE AND SILENCE IS UNFALSIFIABLE (`08b16613`, 2026-08-16).** The concierge's `manage_alerts` defaulted `min_discount` to **25 unconditionally**, so *"alert me any time a Damian Lillard Archive moment lists for $0.60 or less"* was saved as `max_price 0.60` **AND** `min_discount 25` — an alert **strictly narrower than the sentence that created it** — while the confirmation said "whenever one lists at $0.60 or under". The user then hears nothing and cannot tell a quiet market from a rule that could never fire; unlike a wrong panel, **there is no screen on which the error is visible**. Three parts to the fix, and each generalizes: (1) the default now applies **only when no `max_price` was given**, because a threshold is the only thing between an alert and a firehose *when the user supplied none* — it is not a free extra safeguard once they have supplied one; (2) the tool returned only `{id, label, channels}`, so **any silently-added filter was invisible by construction** — it now returns `applied_filters` with a note requiring every entry to be stated back, and the auto-label was fixed the same way (a row labelled *"25%+ under FMV"* carrying no discount filter is the same lie, sitting in the list); (3) ⚠ **the honest-looking fix was WORSE and was caught by running the UPDATE against the live row before shipping the code** — writing `null` throws **23502**, because the column is `NOT NULL DEFAULT 25`, so the alert would not have been created at all. ⚠ **And `0` did not mean "no FMV condition"** — `build_deal_alerts_for_subscription` read `cross_collection_deals_board`, so an **above-FMV** listing under the price cap still could not fire. That was DISCLOSED in `applied_filters` rather than quietly shrunk, on the principle that **disclosing a limitation you cannot yet remove is the honest move**. ✅ **SUPERSEDED THE SAME DAY (Trevor: "do the scanner change so price-only alerts actually ignore FMV") — `audit_20260816_price_only_alerts` REMOVED the limitation**, and the measurements behind it are the durable part:
  - ⚠ **A price-only alert was structurally incapable of firing at ANY price, because both scanners read a DEALS board BY CONSTRUCTION** — `topshot_deals_vs_fmv` requires `low_ask >= 5`, the Pinnacle/All Day arms `floor_ask >= 1`, and every arm `low_ask < fmv_usd` with confidence IN (HIGH, MEDIUM). Live: **111 board rows, cheapest $1.00, ZERO at or below $0.60** — against a raw ask universe of **4,563 rows, cheapest $0.33**. **The listings were there; the instrument could not see them.** Price rows are now a separately tagged pool (`pool = 'price'`), built only when a price-only sub exists.
  - ⚠ **A SECOND, INDEPENDENT DEFECT WOULD HAVE MADE THAT FIX CHANGE NOTHING for the one subscription that motivated it** — `set_names` matched with **exact equality** while the saved filter was `Archive` and the real catalogue set is `Archive Set`, so zero rows at any price. Set filters are CONTAINMENT now; **`player_names` stays EXACT deliberately** (a proper noun the concierge resolves from the catalogue, versus a phrase people abbreviate). **Ship one of two blocking defects and you ship a fix that demonstrably changes nothing.**
  - ⚠ **Do NOT add FMV context to the price pool: the lateral cost 99% of the query** — **28,117 ms with it, 320 ms without**, at the tightest cap, *with* the `computed_at <= now()` pruning already applied and `Subplans Removed: 1` confirmed. It is 2,640 index probes on a 2 GB IO-throttled instance for a column that by definition is not a condition here, inside a 90 s dispatcher shared with every subscriber.
  - ⚠ **AN HONEST ZERO IS INDISTINGUISHABLE FROM A STRUCTURAL ONE, AND THAT IS HOW A "FIX" GETS SIGNED OFF WRONG.** Previewing Trevor's own subscription after the fix returned `deals_count: 0` — correctly, because Archive Set Lillard's cheapest ask is **$4.00**. **The clean way to prove a notification path end-to-end without sending anything is a throwaway subscription with `channels = '{}'`** — the dispatcher's `FOREACH` cannot enqueue on an empty array, so the query runs and nothing is delivered.
  - ⚠ **On the render side the discriminator is AVAILABILITY (`hasFmvContext`), NOT the `price_only` flag** — the question is *is there an FMV to state*, which also catches a legacy deals row arriving with a null FMV that the flag would miss. All four sites (Telegram / Discord / email HTML / email text) had interpolated `${pct(discount_pct)} below FMV ${money(fmv)}` unconditionally, rendering **"— below FMV —"**: an em-dash sentence that both looks broken and implies we know an FMV we failed to show. Discord OMITS the fields rather than em-dashing them. ⚠ And on `/alerts`, **`min_discount 0` with NO `max_price` is NOT price-only** — it means "any discount at all", which the deals board still answers; the two are pinned apart.
  - ⚠ **AND THE DISCLOSURE ITSELF THEN BECAME THE FALSE STATEMENT — a disclosed limitation has a SHELF LIFE, and nothing announces its expiry.** The `applied_filters` line *"at or below FMV — the deal scanner is FMV-based, so a listing priced ABOVE FMV … will not fire even if it is under your price"* was correct when written and **false a few hours later**, once the price-only pass shipped. Left standing it tells the user their alert is **NARROWER than it is** — the same failure as the invisible filter it replaced, pointing the other way, and just as unfalsifiable: they read the silence as "nothing has listed". ⚠ **A TEST WAS PINNING IT, AND IT WAS A GOOD TEST** — `expect(filters).toMatch(/at or below FMV/i)`, with a comment explaining exactly why. **A correct assertion about a limitation becomes the thing holding that limitation's description in place once the limitation is gone**; it is the "tests that assert the defect" class with a clean conscience. Inverted to assert the new line is present **and the old one ABSENT**, so a revert reds. Same payload carried a second staleness: `set: Archive` implied an exact match the scanner had stopped performing in that same migration (it reads `set name contains:` now). **When you remove a limitation, grep for every place you documented it — code copy, tests, and prose — in the same pass.**
  - ⚠ **A CAP IN FRONT OF A FILTER IS A SILENT FALSE NEGATIVE, AND IT HID IN THE ALERT PIPELINE SINCE 2026-07-11 (#165, found 2026-09-30).** Pass 1 of both alert functions took `LIMIT 500` of the WHOLE collection's matching pool and only then applied team / parallel / badge, so a "Blazers rookie ≤ $0.50" alert previewed 0 while a $0.25 Blazers rookie ask was live — 504 cheaper Top Shot asks filled every slot first. The cap was there for a good reason (bound a ~0.37 ms/row badge function) and its comment said so, which is exactly why nobody questioned it. **Bound an expensive filter by ORDERING it last behind an `OFFSET 0` fence and a `LIMIT`, never by truncating its INPUT**; a truncation is only safe AFTER every filter that can reject a row. ⭐ **The test fixture must put the target STRICTLY OUTSIDE the old cap (501 fillers, not 500)**, or the case passes against the defect. Found only because a real subscription was previewed against a hand-checked live row — a 0 from a filtered alert proves nothing until you have looked for a row it should have matched.
  ⚠ **A LOOKUP KEYED ON `x ?? ""` PAIRS EVERY UNKEYED ROW WITH AN EMPTY-KEYED ONE.** `dealByEdition.get(m.editionKey ?? "")` would match a feed row whose `editionKey` is `""` against **every unmapped Moment** — and unmapped rows are not hypothetical here (the Pinnacle catalog-coverage gap leaves real sales with no edition id). The result is a confident claim about a Moment we cannot identify, priced against a listing we cannot identify. **Skip the row instead.** Found by an assertion written expecting it to pass.
  ⚠ **`?? 0` ON A SUPABASE COUNT — THIRD RECORDED INSTANCE, and this one was on a PUBLIC shareable URL.** `/pinnacle/moment/[id]` published `Number(holdersRes.count ?? 0)` as **"Tracked holders — in RPC wallet cache"**, so a `57014` rendered a hard **0**: a claim about OUR OWN data manufactured from OUR OWN outage. **Branch on the ERROR, never on the value** — and note the mutation that survives here (`count == null ? null : …`) is *indistinguishable in every state the client produces*, because supabase reads `count` off `Content-Range` and an error response carries none. That is a case for a SOURCE assertion plus a recorded reason, not a contrived fixture: the value-branch is correct only while the transport happens to null the count on failure, which is exactly the reasoning that made `?? 0` look safe.
  ⚠ **FOURTH AND FIFTH INSTANCES (2026-08-16) ARE ON THE SERVER, AND THE SHARP ONE SHOWS THAT `Promise.allSettled` DOES NOT HELP.** `/api/overview-stats` published `totalEditions`/`highConfCount` as `status === "fulfilled" ? (count ?? 0) : 0`, and `/api/badges` published `meta.total: count ?? 0` beside rows that loaded fine. ⚠ **A supabase count that FAILS still RESOLVES** — `{ count: null, error }`, not a throw — so `allSettled` reports `fulfilled`, a `try/catch` never fires, and the `??` turns it into a measured zero. `overview-stats` had already adopted `allSettled` *deliberately*, after one rejection once zeroed its whole KPI strip: **that bounds the blast radius of a failure and does nothing about the failing leg asserting "there are none", because the realistic failure is not a rejection at all.** On `badges` the count is the EXPENSIVE half (`count: "exact"`), so it is the likelier of the two to time out, and `total` is a pagination contract — a 0 tells a caller there is nothing to page through while `editions` is non-empty in the same response. ⚠ **Both were LATENT, not live** (no in-repo consumer renders either field) and are documented that way in code, tests and ledger; fixed for the contract, the reasoning that fixed `meta.total_rows`. ⚠ **A MUTATION CORRECTED THE OBVIOUS READING OF THAT FIX and the correction is the durable part: branching on `error` is REDUNDANT.** Measured across every shape supabase-js produces — `{null,error}` → null, `{0,null}` → 0, `{7,null}` → 7 — identical with and without the branch, because a failed count nulls `count` too. **The load-bearing change is `?? 0` becoming `?? null`.** Keep the branch as intent if you like, but do not let a comment claim it is the mechanism; assert the composite instead.
  ⚠ **THE SIXTH INSTANCE IS THE ONE THAT MATTERS MOST, BECAUSE IT IS A GUARD RATHER THAN A SURFACE — `?? 0` ON A COUNT MAKES A CHECK FAIL *OPEN*, AND A GUARD'S OUTPUT IS SILENCE (2026-08-17).** `stale-fmv-monitor` derived `dataIntegrityOk` from two orphan counts being zero and read them as `count ?? 0`, so a `57014` on a 19k-row count became **0 → "no orphans" → integrity alert suppressed**: the monitor reported the data sound **from a read it never performed**. ⚠ **`Promise.all` made it LOOK protected and is not** — all five reads sit in one `Promise.all` inside a `try/catch`, but supabase-js RESOLVES `{ count: null, error }`, so nothing rejects and the catch never fires; the route's own *"non-fatal; keep snapshotsToday=0"* comment reads as if it were the failure path. Fixed to **three states** — `data_integrity_ok` true / false / **null**, with `data_integrity_checked` travelling beside it so a consumer cannot misread the null — the same `couldNotRun` distinction the Pinnacle FMV drift guard was rebuilt around. ⚠ **The unevaluated case is deliberately NOT an ops page**: a transient count failure on a 30-minute cron would page on noise, which is how an arm trains its operator to skim.
  ✅ **AND THE SWEEP THAT FOLLOWED FOUND THE WORST STRUCTURAL FORM OF IT: A SELF-THROTTLE THAT IS DISABLED EXACTLY DURING THE CONDITION IT DETECTS. SHIPPED 2026-08-17 (`5eda629f`) — all 9 routes, verified here at destructure + guard present in each.** ⚠ **This bullet said "filed, NOT shipped … a deliberate call" for about an hour, and BOTH the filing's rationale and my endorsement of it were wrong — that is the durable part.** The filing's decisive argument was a **cost estimate nobody measured**: that nine bespoke Supabase stubs would each need per-file sequencing to make *only* the throttle read fail. They do not — **the throttle is the FIRST read and it RETURNS EARLY**, so on the failing path the route never reaches another query and a blanket-error stub cannot be ambiguous; one behavioural test plus a directory-driven source guard covers all nine and any tenth. ⚠ **The fix is also uniform in a way the filing did not anticipate**: rather than replicate each route's differing `logRun` arity, it `throw`s the returned error into the `catch` the author already wrote, so both failure shapes share one path (a bare `throw throttleErr` would log `[object Object]`, because a PostgREST error is not an `Error`). ⚠ **THE GENERAL LESSON: this file tells you to re-derive a filed FINDING before acting on it, and says nothing about a filed DECISION NOT TO ACT — but a not-shipped rationale is exactly as much a hypothesis, and it is the one nobody re-checks, because declining to act looks like the conservative option.** ⚠ **And the sweep proved its own point about half-done sweeps while fixing it**: a scripted edit matched **8 of 9** and silently skipped `ufc-studio-sales-history-backfill`, which names its constant **`PIPELINE`** instead of `PIPELINE_NAME`. Only a per-file occurrence assert caught it — which is why the shipped guard **walks the tree** instead of naming routes. The original filing follows, kept because its reasoning was wrong in an instructive way. Nine `app/api/cron/**` routes open by counting other pipelines' recent failures and skipping the tick if the platform looks saturated. **The `catch` fails CLOSED; the returned-error path fails OPEN**, in the same block: a rejection abandons the tick (`skipped: "throttle_error"`), while `{ count: null, error }` → `?? 0` → `0 > THRESHOLD` is false → **the tick proceeds**. The author's intent is unambiguous from the `catch`, and the branch that fires in production is the one that fails open. ⚠ **It is self-reinforcing**: the throttle read is a `count: "exact"` over `pipeline_runs` — the table every pipeline is writing to — so it is most likely to fail *during* saturation, and the more saturated the instance the more likely all nine decide the platform is healthy. ⚠ **Nothing measures how often it failed open, because a failed-open tick is indistinguishable from a healthy one in `pipeline_runs`** — the observed `skipped: "saturation"` rows only prove the guard works when the count SUCCEEDS. **Verified independently 2026-08-17: 9 routes, 0 of 9 destructure the error.** ⛔ **Do NOT "simplify" the fix to `count == null`** — identical today and for the wrong reason (the `?? 0`-is-the-mechanism correction above), and it breaks the moment a client returns a count alongside an error. ⛔ **Do NOT raise `SATURATION_FAIL_THRESHOLD` or widen the 30-minute window instead** — the guard is not mis-tuned, it is unreachable on one of its two failure shapes. ⚠ **Two files contain TWO `const { count } = await supabaseAdmin` reads and only one is the throttle — match on the `SATURATION_FAIL_THRESHOLD` line, not on the count read.** ✅ **The shipped fix `throw`s the returned error into the `catch` the author already wrote**, so both failure shapes share one path and no per-route `logRun` signature knowledge is needed — the routes' arities differ, and replicating them nine times is what made this look expensive. Pinned by `__tests__/saturation-throttle-reads-its-error.test.ts` (a directory-driven BAN at population ZERO, so a tenth route pasted from a sibling reds; it asserts the error guard PRECEDES the threshold comparison, and that the error is wrapped in a real `Error` so a plain PostgREST object cannot log as `[object Object]`) plus `__tests__/saturation-throttle-fails-closed.test.ts` (behavioural, on one representative route, pinning all three directions incl. that a healthy count still opens the gate). ⚠ **AND THE DURABLE PART IS WHY IT WAS ALMOST NOT SHIPPED: my filed reason was a COST ESTIMATE I NEVER MEASURED.** I claimed nine bespoke Supabase stubs would each need per-file sequencing to make *only* the throttle read fail. They do not — **the throttle is the FIRST read and it RETURNS EARLY**, so on the failing path the route never reaches another query and a blanket-error stub cannot be ambiguous. One behavioural test plus a source guard covers all nine and any tenth. Original filing (§5 kept and labelled superseded, because its reasoning was wrong instructively): [inbox 2026-08-17T1211Z](../../docs/overnight/inbox/2026-08-17T1211Z-the-saturation-self-throttle-fails-OPEN-on-a-returned-error-in-9-routes.md). It also ranks below the two above because it **degrades the platform rather than lying to a collector**.
  ⚠ **A CLOSING CLAIM OF MINE — "the leftover `?? 0`-on-count sites are all telemetry" — WAS FALSE, AND VERIFYING IT IS WHAT FOUND THE USER-FACING ONE.** `/api/profile/market-pulse` published a failed count as **"0 snapshots / 0 editions indexed"** — a claim that our own FMV index is empty, manufactured from our own outage. ⚠ **The tell was already inside the route**: its whole-route failure object returns `commonFloor: null` **beside** `indexedEditions: 0` — it knew how to say "unknown" and used it for the floors only. **A no-more-instances claim is a hypothesis; the cheap check is to go and confirm it.**
  ⚠ **AND A GUARD PINNED THE LITERAL `count ?? 0`, so it fired on a strictly BETTER spelling.** `invariants-postgrest-cap` exists for the count-not-`.length` property (the 4,243-reported-as-1,000 clamp), but it matched the exact old text, so correcting `?? 0` → `?? null` reddened it. **Pin the property, not the spelling** — otherwise the guard bills every improvement as a regression. Same family as the two good tests inverted alongside it, whose requirement was right and whose way of honouring it was wrong.
  ⚠ **A LEGACY REDIRECT ROUTE IS THE HIGHEST-STAKES PLACE TO CONFLATE THEM.** `/edition/[id]` did `if (error || !data) notFound()`. That route exists ONLY to catch links that already exist in the wild — old shares, DMs, anything a crawler indexed under the flat URL — so a statement timeout handed a hard 404 for a real edition **to the audience least likely to retry and most likely to record it**. On a redirect route the right failure is a THROW (retryable error boundary); there is nothing to render, so an "unavailable card" is not an option.
  ⚠ **A FALLBACK IS A THIRD STATE THAT CAN SWALLOW A FAILURE, and it is harder to see than a plain empty state.** `/[collection]/set/[slug]`'s tier bar sampled the first 100 editions whenever the full-set count came back empty — a LEGITIMATE fallback for a collection unreachable by `set_name` — and `fetchFullTierMix` returned a bare `[]` on a query error, so a failed read silently took it. The bar prints ABSOLUTE COUNTS, so a ~3,600-edition set rendered "COMMON · 62 · 62.0%" against a true ~2,200, identically to the accurate bar. **Keep the fallback for the case it was written for and withhold the section on failure**; deleting the fallback is the mirror-image defect. ⚠ And **discard partial counts** rather than returning them — a truncated mix still sums to 100% and reads as complete, so it is not a smaller answer but a wrong one.
  ⚠ **THE SEVENTH INSTANCE WAS CREATED BY THE SIXTH'S FIX, and that is the part to remember (2026-08-15).** Moving the guard onto the post-filter array killed the blank box and silently introduced a THIRD false claim: the dropped rows were **READ SUCCESSFULLY** — the market traded and we could not name it — so routing them into the existing empty state published **"No sales in the last 24h"**, a claim about the MARKET manufactured from a gap in OUR catalog. Measured live: Disney Pinnacle did **960 sales in 24 h with 60% carrying a NULL `edition_id`**, and **2 of the top 5 by price were unnameable**, so the panel was quietly serving a **3-row "Top 5"** and was one unlucky draw from asserting a busy market had gone silent. **A name filter is not an emptiness test.** There are THREE states and they must never share a branch: *read failed* → "couldn't load"; *read ok, 0 rows* → "no sales" (an honest market claim); *read ok, 0 nameable* → "N recent sales not yet matched to a moment" (a claim about us). Partial omission is now DISCLOSED inline — a "Top 5" rendering 3 rows is a truncated ranking served as the complete one. ⚠ **The existing test ASSERTED THE DEFECT**, and it was a well-written test: its case was named *"top sales that all fail the name filter render the empty state, not a blank panel"* and explicitly pinned "No sales in the last 24h" as correct. **A case correctly reasoned for the bug it was written against becomes the thing pinning the next one in place** — a distinct failure from a vacuous assertion, and mutation testing cannot find it. ⚠ **Also note the cause was mis-labelled**: "a Pinnacle ingest regression" is wrong — nothing regressed, it is a **catalog-coverage gap** (`pinnacle_nft_map` does not cover every traded NFT) that a 4.5× volume jump on 08-14 made visible, so the copy has to survive it rather than wait for an ingest fix.
  ⚠ **The metadata layer is the FIFTH, found 2026-08-14, and it is the one nobody looks at** — `generateMetadata` output is invisible in the browser and only ever seen in *someone else's* timeline, so `/profile/[username]` published a false `$0` for ~2 months undetected. The fix is structural, not copy: **build the description from parts and OMIT any count that is zero or unread**, so an absent figure falls out of the sentence rather than being asserted as a measurement. ⚠ **`generateMetadata` must not self-fetch its own API either** — it ran an HTTP round trip back into the same deployment; `getPublicProfile` is now a shared module wrapped in React `cache()` so the layout's call and the page's collapse into ONE read. The memo keys on ARGUMENTS, so every server caller must pass the same `source` label or the dedupe silently does not happen. ⚠ **The ABSENT case in this layer is its own defect, found three times in one night (2026-11-07):** a body that honestly says "no such collector / wallet / pack" under a HEAD that still publishes "<handle>'s Collection", a self-canonical URL, `index, follow` and a share card named after the thing that does not exist — `/profile/<unknown>` (+ its trophy-case sibling), `/share/<never-indexed wallet>`, `/<collection>/pack/<unknown id>`. Each is an UNBOUNDED indexable URL space (any 16-hex string is a Flow address). **Rule: when the read SUCCEEDED and found nothing, `generateMetadata` returns the ABSENT vocabulary (`NOT_FOUND_METADATA`, or at minimum noindex with no canonical and no OG); when the read FAILED, it keeps the UNAVAILABLE wording (`index:false, follow:true`) so a transient never de-indexes a real page** — three answers, never two, in the head as well as the body. The OG route has the same two cases: a lookup that succeeded with zero rows draws the GENERIC card, never a collector card named after the slug. **Probe it with a nonsense slug on every share surface** (`curl` for `<title>`, `rel=canonical`, `og:image`, `robots`): nine routes probed, three leaked.
  ⚠ **DURABLE NEXT.JS GOTCHA — `openGraph` and `twitter` merge SHALLOWLY.** A route that redefines either key **REPLACES the root object** from `lib/seo.ts` rather than merging into it, silently dropping `siteName` / `type` / `locale` / `creator`. Every route-level block must **restate** the root fields it wants to keep. Invisible locally; shows up only as a degraded unfurl. (Same family: `rootMetadata.twitter` had `creator` but no `site`, and since ~44 files define their own block while every other page inherits this one, most of the site unfurled with no X byline at all.)
  ⚠ **The ROW-COUNT layer is the newest member (2026-08-15), and it is the one where the NAME caused the defect.** Every `/api/public/insights/**` route published `meta.total_rows: data?.length ?? 0` — the length of the **capped page**, since each route clamps `limit` with `Math.min` — under a name meaning the opposite. Six OG cards read it as a board total, and **three read it off the same `limit=3` request they used to render their top-3 rows**. Measured live: `top-sales` published **"3 sales this week"** against **30,592**; `squeeze` "200 editions squeezed 50%+" against 1,352; `trophies` "500 grails ranked" against 842. A consumer reading `total_rows` has no reason to suspect a page length, which is why this survived review by everyone who touched it. **`total_rows` is KEPT unchanged** (the concierge's `fetchPublicInsight` and external consumers read it); `returned_rows` + `truncated` are added beside it, and a capped count renders as a **floor** (`"200+"`). ⚠ **Deliberately NOT fixed with `count: exact`** — these are anonymous endpoints on a 2 GB disk-IO-throttled instance where the insights refresher already fails 4 of 6 board warms per tick, so a full count per request would buy a nicer number by worsening the saturation that causes the timeouts. ⚠ **`market` is the one route left on `boardRowMetaComplete`** because it pages through everything (`fetchAllPaged`) — marking a paged read truncated, or a capped one complete, are both silent lies, so check which you have. Guard: `__tests__/og-insights-headline-count-is-not-a-page-length.test.ts`, which ⚠ matches the **call forms** `boardCountLabel(` / `fetchBoardCount(` rather than the bare identifiers — a card that keeps the import while hand-rolling the interpolation satisfies a plain `includes()` and slips straight through (caught by mutation, not by review).
  ⚠ **A BROADER VERSION OF THAT GUARD WAS BUILT, MEASURED, AND REJECTED — it would have made four ACCURATE cards less accurate.** "Any card publishing a count must use the helper" flags `pack-drops` (its fetch takes no limit), `pack-sniper` (`positiveEv` is counted before the `slice(0, limit)`), `set-completers` (that route has no limit at all) and `rookies` (a real cohort aggregate). The defect is not *publishes a count* — it is *publishes a count derived from a capped page*, and **that is not decidable from the card's own source**. Forcing those four through the helper would have replaced exact counts with floors to satisfy a rule. The rejected rule and the four verifications are recorded in the test file so nobody re-derives them. **This is the "a filed finding is a hypothesis" lesson applied to a guard you are about to write yourself.**
  ⚠ **The OG layer is the one where the copy could not possibly be true, and it went unnoticed longest.** Fifteen cards printed `Loading the live board…` on an empty result. An OG card is a **static PNG generated once and edge-cached**: by the time that string renders the fetch has finished, nothing is loading, and a card generated during a five-minute outage keeps telling every social feed otherwise long after recovery. `fetched` answers *did the READ succeed*, NOT *were there rows*, and **must be set inside the `if (res.ok)` branch** — at the top of the try it would report a failed read as an empty board. Succeeded-with-nothing makes a claim about the MARKET; could-not-read makes a claim about US and points at the uncached page. The helper deliberately contains no wording implying a retry, because the card will never update itself. Guard: `__tests__/api-og-insights-empty-vs-unavailable.test.ts`, directory-driven so a 16th card is covered automatically (this defect spread by copy-paste across 15 near-identical files, the same way the 23505 batch-insert bug reached 5 sales indexers).
  ⚠ **The row above used to say `app/api/og/insights/**`, and that narrower scope was wrong in the way this file keeps documenting: the guard's own predicate fixed its blast radius.** The first version of the impossible-claim sweep walked `og/insights`, so it was silent *by construction* about `app/api/og/fast-break`, which carried "Tonight's slate is still loading." for weeks after the 15 insights cards were fixed — a guard I had written that same session, making it the fourth instance of this shape (the anon driver-message guard, the server-page guard's hand-written 2-of-79 list, `insights-gate-include-completeness`'s `INSIGHTS_DIR` walk). It now recurses the **whole `og` tree**, with a not-vacuous check naming both families and a `stripComments()` pass — required, not tidiness, because its first run reported exactly one offender: the comment documenting the fix, which quotes the old copy verbatim. **Any check that greps source for user copy must strip comments, including the one you are about to write.** ⚠ Two cards outside `og/insights` needed the same fix for a sharper reason: `og/share` and `og/profile/[username]` published **"$0.00" / "PORTFOLIO FMV $0" about a named collector** during an outage, onto the exact card that collector deliberately posts. The share route's own comment called the zeros "a branded shell" — zeros are not a shell, they are a NUMBER, and a reader cannot tell one from a real answer. Both now withhold the figure per leg (a failed trophy read must not blank the portfolio, and vice versa) while **still rendering $0 for a wallet that genuinely holds nothing** — pinned in both directions by `__tests__/api-og-share-cards-no-false-zero.test.ts`.
  ⚠ **The client spelling is why a single sweep never finds the whole class**: the server variant is `if (error) return []`, the client variant is `.then(r => r.ok ? r.json() : null).catch(() => {})`, and a grep for either finds none of the other. ⚠ **`fetchJson`'s discriminator is `ok`, NEVER `json == null`** — a route may legitimately answer with a JSON `null` body, and branching on emptiness reintroduces the exact conflation. Each layer has a directory-driven guard; extend the guard, not just the instance. ⚠ **There is a FOURTH layer with no helper, because its renderer is a language model:** the concierge. `support-chat`'s tools return `{status:"error", …}`, and what stops the assistant reporting that as a finding ("there are no deals below FMV right now") is a RULE IN THE SYSTEM PROMPT — *CRITICAL — An errored tool is NOT an empty result* — sitting alongside the older `status: "no_results"` rule, which is the opposite case and IS a real finding. Keep the two rules distinct; collapsing them re-opens the conflation even if the heading survives. Pinned by `__tests__/support-chat-error-vs-empty-prompt-guard.test.ts`, which also asserts the tools still EMIT that shape and still classify through `safeApiError` ⚠ **That EMIT check counts occurrences across the whole 3,996-line file, so it is satisfied by any 33 of them — a 34th tool could ship able to say only `no_results` and still pass** (the guard-scope class, met on a COUNT rather than a directory walk; the prompt rule is worthless for a tool physically incapable of producing the other status). Closed 2026-08-16 with a **per-HANDLER** pass that splits `executeTool` into its `if (toolName === "x")` blocks — audited first: **33 handlers, every one that can return `no_results` already carries an error path**, so it pins a property that holds rather than fixing a defect. ⚠ **`escalate_to_human` is the one legitimate exception, and its claim is the INVERSE of every other one here** — not "we found nothing" but **"we DID something"**. Telling a user with a live emergency *"The team has been paged"* when both channels refused makes the failure invisible to **both** sides: they stop escalating and nobody was told. Four properties are pinned: `pageDelivered` is set ONLY inside each channel's `res.ok` branch (⚠ **a dead token still RESOLVES a response, so an awaited `fetch` succeeding proves nothing**), the confirmation copy is gated on it, and an undelivered HIGH page writes a `support-chat-escalation` row with `p_ok:false` so a broken pager is discoverable rather than silent. — the prompt tells the model the message is safe to relay verbatim, which is only true while they do.
  ⚠ **A THIRD CONCIERGE SHAPE, AND THE WORST OF THE THREE: A TOOL ASSERTING ITS OWN FEED IS HEALTHY (`754c8886`, 2026-08-16).** `status:"error"` vs `no_results` is a two-way split, and `search_serial_deals` had quietly added a THIRD claim on top of `no_results`: its empty-state copy said *"The residential serial-listing feed refreshes every few hours; **this is not an error**"*, and the system prompt told the model *"do NOT imply the feed is broken."* Measured live: `topshot-active-listings-ingest` fails **`egress_blocked`** on most sweeps and on **2026-08-12 wrote ZERO rows across all 5 runs of the day** — so on a dead-feed day the concierge told a collector nothing was listed below FMV **and explicitly reassured them nothing was wrong**. **A tool cannot observe its own health; it can only report how old its data is.** ⚠ **The empty result is jointly a fact about the MARKET and about the FRESHNESS of our copy of it**, and only the second half is knowable from inside the tool — so all four exits now carry `feed_age_hours` / `feed_stale` / `feed_note` and the prompt requires the age to be stated. ⚠ **The POPULATED exits carry it too**: a stale snapshot sends a collector to a listing that may already have sold, which is the same defect pointing at money. ⚠ **"Every few hours" was itself wrong, and measuring it is what stopped a cry-wolf threshold** — over the ~73 h `pipeline_runs` window there were only **5 successful sweeps**, gaps **min 3 h / median 6 h / p90 22 h / max 26.7 h**, so a 24 h ceiling fires during NORMAL operation (the `ufc_fmv_stale_hours` cost again). Hence the **AGE is the primary output** and `feed_stale` sits conservatively at **36 h**, with the sample size recorded in place because 5 sweeps cannot support a sharp threshold. ⚠ **A test was pinning the reassurance** (`toMatch(/not an error/i)`) — the SECOND instance that day of a well-commented assertion holding in place a claim the product could not support, after the `applied_filters` case above; the first pinned a *limitation*, this one a *reassurance*. **Whenever a tool's copy characterises the health of an upstream it cannot see, that copy is a guess with a test around it.**
- ⚠ **A GUARD's own comparison fetch is part of its verdict — check that error, or the guard fabricates incidents (2026-08-13, `3c9448d2`).** ⚠ **The guard this bullet is about was RETIRED 2026-08-14; the LESSON is what survives, and it generalizes to any guard.** It was retired because the `couldNotRun` fix below, while correct, did not make it meaningful: the deal rows it validated **were** `pinnacle_catalog` rows mapped straight through, so the triple it checked for was guaranteed present and the check could not fail for its stated reason. **Do not rebuild it.** ⚠ **And do NOT re-point it at `pinnacle_fmv_history` — that was measured and REJECTED.** That table is written by an `AFTER INSERT/UPDATE` **trigger on `pinnacle_catalog`**, so it is a derivative copy, not an independent source; comparing them is the same tautology one hop removed, *except* where the trigger silently drops a row — which it **did for 776 renders** until `20260815172945` changed that `ON CONFLICT` from `DO NOTHING` to `DO UPDATE`. ⚠ **That is FIXED: measured live 2026-08-16 the count is ZERO**, and `supabase/tests/pinnacle_fmv_recalc_render_all.sql` pins it by reproducing the double-write (`NOW()` is transaction-stable and the recalc writes each render twice per txn) and asserting the SECOND, published revision survives. **A residual 20 renders differ for a DIFFERENT reason** — the trigger's `WHEN new.fmv_usd IS NOT NULL` means a de-pricing writes no row at all, so the series keeps a stale last point; pinned as current behaviour. Re-pointing would have paged immediately, on a real-but-different defect. What actually prevents the leak is structural — `searchPinnacleDeals` reads ask and FMV from the SAME row — and that is pinned by `__tests__/pinnacle-router-fmv-same-row-guard.test.ts`, a SOURCE guard, because a runtime probe can only observe the consequence of that property, which is exactly how it degenerated into a tautology. The original defect: the guard built its set of legitimately-priced `(character, set, variant)` triples from `pinnacle_catalog` and **did not destructure that read's `error` at all**. A failed fetch left the set EMPTY, so every priced deal row failed the membership test and the guard **hard-paged with a fabricated FMV-drift incident assembled out of its own transient DB error** — Sentry `JAVASCRIPT-NEXTJS-14`, 54 occurrences since 2026-05-11. Verified false: every row it named was present in `pinnacle_catalog` with a matching FMV. ⚠ The check's existing `TRANSIENT_RX` soft branch did **not** cover it (that guards the `searchPinnacleDeals` call, not the second read), which is why it survived an earlier hardening pass on the same check. Fixed by reporting **`couldNotRun`** — an unevaluated check must never be published as a violated assertion. ⚠ **An EMPTY-but-successful read is deliberately still a real leak** (if the catalog holds no priced row, the deal row genuinely is unbacked); **only a FAILED read is inconclusive** — blanket-skipping on empty disarms the guard while looking like a fix.
- ⚠ **Triaging the error board: sort by FREQUENCY and USERS, never filter by recency.** A 2026-08-13 sweep used `firstSeen:-3d` and surfaced one small issue; dropping that filter revealed the **largest error on the platform** had simply been running since 2026-07-18 (`NEXTJS-1Z`, 81 users then, **86 as of 2026-08-15** and still firing). **Age is evidence of severity, not of irrelevance.** ⚠ **But READ THE TITLE AND CULPRIT before attaching a cause to an ID** — that same `NEXTJS-1Z` got two different diagnoses in two bullets of this file, a day apart, because each session found a real defect and reached for the biggest ID on the board. Sentry groups by title; the title is the cheapest available check and settles it in one query (see the `apply_migration` bullet). And verify every "stale" verdict against the LIVE DB rather than the last-seen date — on 08-13 two issues looked identical on the dashboard (single event, days old) and needed opposite handling: one was genuinely clean, one was a security assertion whose recurrence must be treated as real.
  ⚠ **The `check_*` count trap is REAL but NARROWER than this file used to state (re-measured live 2026-08-15).** The claim was a blanket "`count(*)` over a `check_*` function returns 1 when CLEAN". That holds only for the ones returning a **jsonb array** — `check_secdef_anon_exec_drift()` is `count(*)` **1** / `jsonb_array_length` **0** when clean, so read the array length. ⚠ **Two more members of that family were confirmed 2026-08-16 and it bit a pass that already knew the rule: `check_secdef_anon_execute_violations()` and `check_edge_fn_http_failures()` both returned `count(*) = 1` meaning ONE ROW CONTAINING `[]`** — i.e. clean. **Knowing the trap is not the same as recognising an unfamiliar function as a member of it; check the return type per function, every time.** The two SETOF-returning invariants are the opposite: `check_public_security_invariants()` and `check_anon_write_surface()` both return **ZERO rows** when clean, so `count(*) = 0` **is** the healthy reading and treating 1-means-clean there would invert the verdict. **Check the return type before interpreting the count.**
- ⚠ **A FILED FINDING IS A HYPOTHESIS — re-derive WHICH SUBSYSTEM it measured before acting, especially when it names a number.** Deep-audit run 2's P2 said the homepage published serial multipliers "the live model does not produce" and recommended replacing them. It had compared `HomePageMarketing.tsx` (which states `lib/fmv/serial-multiplier.ts` **verbatim** — the model the public `/api/fmv` calls) against `serial_fmv_multipliers`, **a different subsystem**. **Doing what the finding said would have made an accurate surface inaccurate**, and would have published one scalar for a matrix. The tell was cheap: open the file the finding cites and the module it imports, which is one grep. This is the same shape as the archived "re-measure a *this is dead* annotation before acting on it; the annotation is not the evidence" lesson — **promoted here because that one had rolled off to `docs/sessions/` and was therefore no longer being read.** Findings in `docs/audits/**` and `docs/overnight/inbox/**` are *leads*, and several have already been recorded as inverted or resolved on re-measurement (deep-audit D2b, D32, D8, D26). **Re-point a wrong finding rather than closing it** — there was a real defect one layer down here, and closing would have buried it.
  ⚠ **NEWEST INSTANCE (2026-08-16) IS THE NAME-TRAP MET ON A *FUNCTION* NAME, AND EVERY NUMBER IN THE FILING WAS CORRECT.** "`unmapped-sales-nfl_all_day` — the resolver is stuck in December" measured `get_unmapped_resolver_targets` exactly (candidate window 2,000 rows spanning **2025-12-29 14:42Z → 2025-12-30 01:39Z = 10.94 h**, 76.7% frozen price-zero rows) and reproduces on re-measurement. What failed was the ATTRIBUTION: **that function has exactly ONE caller in the repo — a manually-invoked admin route on no scheduler** (`vercel.json`, GHA and pg_cron all swept), so its December window is not the scheduled drain path. The live crons already load candidates through `lib/unmapped-rotating-window.ts` (never-attempted first), which **IS the filing's own preferred Option 1, shipped weeks earlier in `0c554695` + `8f3589f4`.** ⚠ **Falsified by measurement rather than by reading code, which is the part to copy: of the 87 All Day NFTs attempted in the trailing 2 h, ZERO anchor in December** (oldest open rows span 2026-01-03 → 2026-02-01; per-month attempt coverage Jan 31.3% · Feb 49.2% · Mar 100% · Apr 100%). ⚠ **And the obvious reconciling hypothesis was tested and rejected** — "an attempt stamps every open row of the same NFT, so Jan/Feb only *look* worked while selection stays December-anchored" would explain both observations and is wrong: grouping by each NFT's **oldest open row** (the value the resolver orders on) still puts 0 of 87 in December. **Anchor, not stamp, is the correct instrument.** So this file's standing rule — *read `cron.job.command`; never infer the callee from the name* — generalizes past pg_cron: **before acting on any finding about a named function, prove something actually calls it on the path you think it does.** What survives: the backlog genuinely is not draining, but the constraint is **throughput, not ordering** (~200 rows/day written against ~230–240/day inflow).
  ⚠ **Its real lead was its SIBLING, and that one is a cost/benefit question, NOT a defect — do not open it as an incident.** `allday-unmapped-resolver-tail` is **0-for-977 on decode and 5-for-4,706 on scan chunks**, spending **51.5 min over 3 days to promote ONE row**, with ~54% of runs ending in `upstream request timeout`. ⚠ **The refutation of the "it's broken" reading is in the route itself** (`app/api/cron/allday-resolve-unmapped-tail/route.ts:419-425`): a 2026-07-27 probe resolved 0/40 backlog and 0/11 head rows **with zero transport errors**, establishing that "0 resolved on a healthy transport" is the *expected steady state of an exhausted backlog*. Live corroboration: `onchain_err` is **1** across 977 attempts — clean nils, not failures. The open question is only whether ~1.7 resolutions/day against a 105,991-row backlog is worth that share of a saturated IO budget. ⛔ **Do NOT raise its timeout or budget** (the lever is the WORK, never the clock), and ⛔ **do NOT read this as an argument to retire the non-tail sibling `allday-resolve-unmapped`** — that one is the working drain. **The check that decides it:** the route already stamps `last_onchain_attempt_at`, so re-probe a sample of rows that nil'd ≥2 weeks ago — still nil ⇒ the pool is genuinely exhausted and retiring the schedule is defensible; a meaningful share now resolving ⇒ it is doing real work slowly and the answer is a cadence cut. ⚠ **DO NOT try to answer that from the DB alone — the obvious query is CONFOUNDED and returns a confidently wrong answer (tried 2026-08-16).** Asking "of the rows attempted ≥14 d ago, how many resolved?" returns **183 of 271 = 67.5%**, which reads as decisive proof the nils are transient. It is a selection effect: **a resolved row LEAVES the retry queue, so its `last_onchain_attempt_at` freezes, while an unresolved row keeps being re-attempted and its stamp keeps refreshing.** An old stamp therefore *selects for* resolved. The scale of the skew gives it away — the overall resolution rate among ever-attempted rows is **4.6%** (1,978 of 42,623), so 67.5% in the ≥14 d sliver is ~15× enrichment, not a signal. **The question genuinely requires a fresh Flow re-probe, which the sandbox cannot make (egress blocked) — it is operator/prod-side work, not a query.** Filed: [inbox 2026-08-17T0130Z](../../docs/overnight/inbox/2026-08-17T0130Z-the-allday-tail-resolver-is-not-broken-it-is-grinding-an-exhausted-backlog.md).
- **Bounding a PostgREST TABLE read: `withQueryDeadline(builder, label, ms?)` in `lib/analytics/rpc-with-retry.ts`** (added 2026-08-13, `fc7a4f10`). `rpcWithRetry` is RPC-shaped and cannot take a `.from()` builder, so table reads were unbounded even after every `.rpc()` on a page was bounded — and an unbounded read does not merely fail, it **parks the render until Vercel's 300 s kill and leaves a streamed section spinning forever**. ⚠ It is a THIN WRAPPER over the existing `withDeadline`, not a second primitive: that function only ever probes for `.abortSignal` and is otherwise shape-agnostic. **No retry** (these are supplementary sections; a retry doubles the worst-case hold on the pool that is itself saturating), and it keeps the **45 s** default — a tighter client bound would pre-empt Postgres's own `statement_timeout=30s`, the handled path that turns a slow query into a retryable error boundary.
  ⚠ **DURABLE — `withDeadline` bounds an attempt TWO ways and they used to produce TWO different errors, and the one that fires in production was the one no test could reach (`b0cebf90`, 2026-08-15).** The race guard resolves `timeoutError()` with code **`RPC_TIMEOUT`** — the constant this module exports precisely so *a bound we imposed* is greppable and never mistaken for something the server reported. The `abortSignal` path resolved whatever supabase-js made of the DOMException: `TimeoutError: The operation was aborted due to timeout`, **with no SQLSTATE and no `RPC_TIMEOUT`**. In production the abort wins the race, so the shape that actually escaped had none of the properties this module advertises — and that string is the Sentry TITLE of `NEXTJS-1Z` (86 users), `-23`, `-22` and `-20`, while `-26` shows the *other* shape (`rpc … timed out after 45000ms with no response`), so the board itself displayed the split for weeks. ✅ **THAT SPLIT IS GONE — CONFIRMED IN PRODUCTION 2026-08-17 ~01:40Z, so the normalization is not merely shipped.** Read live over 24 h, `NEXTJS-1Z`, `-26` and `-23` ALL now carry the single `rpc <fn> timed out after 45000ms with no response` wording — the abort spelling no longer appears on any of them. ⚠ **So the ID→shape mapping in this sentence is HISTORY and must not be used as a diagnostic**: it can no longer tell you which exit fired, because by design only one shape leaves the function now. ⚠ **And `-20` is not a timeout at all** — live it reads `Could not query the database for the schema cache. Retrying.` (`PGRST002`, the self-inflicted migration burst documented under `apply_migration`), so listing it in the abort family is wrong today whatever it showed then. Sentry titles can change within an existing issue as the message changes, which is exactly why **the title is a live reading, never a fixed property of the ID** — re-read it rather than quoting this line. ⚠ **No test could have caught it: every mock in the repo implements `.rpc` as a bare async function with NO `.abortSignal`, so every test takes the guard branch by construction — and the guard branch was already correct.** This is the same shape as the guard-scope blind spots elsewhere in this file (the anon driver-message guard, `insights-gate-include-completeness`'s `INSIGHTS_DIR` walk): **a mechanism's own derivation decides what it is able to observe.** Hence `__tests__/rpc-with-retry-abort-shape.test.ts`, which supplies a mock that DOES implement `.abortSignal`. Both exits are now normalized so exactly one timeout shape leaves the function; `isAbortShaped()` accepts both spellings (`AbortSignal.timeout()` raises `TimeoutError`, an explicit `.abort()` raises `AbortError`). ⚠ An abort arriving as a **rejection** also escaped `rpcWithRetry` entirely, past every caller that destructures `{ data, error }` — a non-abort rejection is still deliberately **re-thrown**, because folding every throw into `error` would hide genuine programming faults behind a plausible "timed out" story.
- ⚠ **READ THE ERROR MESSAGE TO TELL WHICH FAILURE YOU HAVE — the entity-page timeouts are TWO families with different fixes (2026-08-15).** `canceling statement due to statement timeout` is Postgres killing a genuinely-running query at `service_role`'s **30 s** (verified live in `pg_roles.rolconfig`; anon 3 s, authenticated 8 s) — Sentry `NEXTJS-27`/`-24`/`-1Y`. `TimeoutError: The operation was aborted due to timeout` is **our own 45 s bound** — `NEXTJS-1Z` (86 users), `-26`, `-23`, `-22`, `-20`. **A request that dies at 45 s without Postgres having killed it at 30 s was not executing a statement**, and `pg_stat_statements` confirms it: over a 3 d window the heaviest real PostgREST call maxes at **13,636 ms**. ⚠ **THAT SUPPORTING ARGUMENT IS UNSOUND — corrected 2026-08-17, and its two halves fail differently.** The 30 s premise is false: `service_role`'s `rolconfig` applies at LOGIN, PostgREST logs in as `authenticator` and only `SET LOCAL ROLE`s, so **Postgres does not kill a `supabaseAdmin` call at 30 s** — measured, `SET ROLE service_role` leaves `statement_timeout` at `2min`, and 39 service_role PostgREST statements exceed 30 s with a worst of 352 s (see the role-ceiling bullet under DB "General rules"). The 13,636 ms half is a *windowed* claim that a cumulative `pg_stat_statements` read cannot confirm or refute, so it is neither endorsed nor overturned here. ⚠ **The CONCLUSION may still be correct** — a connection-acquire stall remains the best explanation for the abort family — **but re-derive it rather than citing this sentence**, because the reasoning as written proves nothing. That time is connection-acquire / socket, on a 2 GB instance with `max_connections=90`. ⚠ **So a query-plan fix cannot close the second family**, which is why two attempts on `NEXTJS-1Z` did not (`collection_id` covering-index — measured and rejected; `computed_at <= now()` pruning — shipped, 9,131 → 6,308 buffers, correctly recorded as not closing it). Details + the next useful measurements: `docs/overnight/inbox/2026-08-15T0450Z-…`.
- ⚠ **`<collection>_fmv_pct_stale_30d` is a PIPELINE-LIVENESS metric, not a price-freshness one** (measured 2026-08-13). It asks whether `computed_at` is >30 d old — *did WE recompute* — so it reads **0.0% for every live collection**. The share of prices derived from OLD TRADES is the separate `confidence = 'STALE'` label, and the two diverge hard: **Golazos 0.0% by the board vs 51.7% STALE-labelled**; All Day 0.0% vs 13.0%. Neither is wrong; reading the first as "our pricing is fresh" is. The quantity a collector cares about is **on no board today** — the cheap fix (one more `count(*) FILTER` over `rpc_thp_leg_fmv_coverage`'s existing pass, TRACK-only first) is filed, not taken.
- ⚠ **Never overload a value that ALREADY carries a meaning — add a field (`48369a45`, 2026-08-13).** Same conflation family as the table above, met from the other side: when `/api/cron/run-insider-detectors`' candidate-count telemetry was sampled down, `candidates_evaluated: null` already meant *"the count RPC errored"*, so making it also mean *"we chose not to count"* would have rendered a **broken telemetry RPC indistinguishable from a deliberate skip**. Hence `candidates_status: "counted" | "failed" | "skipped"` — and a total whose legs partly failed is marked `failed` rather than silently under-reported, because **a partial sum reads as a real, smaller number** (the silently-sliced-ranking shape). The sampling itself is worth knowing about operationally: `count_insider_detector_candidates` was **44.7 GB of disk reads over 39.7 h — ~27 GB/day, roughly 3% of ALL disk reads on the IO-throttled Small tier** (`3 collections × 4 detectors = 12 calls every hourly tick`) for **pure telemetry with no production consumer** — the instance was spending more disk explaining the detectors than running them. Now sampled every 6th UTC hour (288 calls/day → 48); **`INSIDER_CANDIDATE_COUNTS=always` reopens hourly counting for a diagnostic window with no deploy**, `=never` disables it. ⚠ **The better fix is measured but NOT taken** (it needs a migration, filed in the inbox): all four counts per collection re-scan the same 24h window and `unusual_volume`/`floor_drops` are the *identical* query differing only in `HAVING >=5` vs `>=3`, so one RPC computing all four in a single pass cuts 12 scans to 3 **while keeping hourly granularity**. ⚠ Do not "simplify" it by substituting `detect_unusual_edition_volume`'s existing `sales_examined_24h` — it looks like the number you want and is not (raw sale ROWS, not distinct editions passing the gate), and swapping it changes the field's meaning with every test still green.
- `lib/insights/board-status.ts` + `components/insights/DegradedDataNotice.tsx` — honest degradation for the public boards: a backing-view failure must not render as an EMPTY board at HTTP 200 (byte-identical to "nothing matched"). ⚠ **There are TWO independent paths that produce it, and a board can be blind on one while wired for the other** — a fix that covers only one reads as done and is not:
  1. **Inline-fetch boards** (trophies · offer-spread · pinnacle-scarcity · allday-scarcity · set-squeeze; squeeze moved to the cached list 2026-11-26) — a fail-soft `if (error) return []`. Fixed by returning `{ rows, ok }` and building `summarizeDegraded([boardStatus(label, ok)])`.
  2. **Cached boards** (deals · first-mint · rookies · candy-mlb · panini-squeeze · squeeze since 2026-11-26, `663768bc3`) — `readBoardOrLive` returns `source: "live-degraded"` with an EMPTY payload when the live query failed AND no snapshot exists. Use **`degradedFromSource(source, label)`**. ⚠ `payload.degraded` does NOT cover this: the payload is `{}`, so candy-mlb and panini-squeeze rendered the notice everywhere EXCEPT the case that needed it most, until 2026-08-12.
  ⚠ **DURABLE — on a `BoardStatus`, `ok` means USABLE, not "the query succeeded", and `partial` is now honoured REGARDLESS of `ok`.** The type's doc used to say `partial` was "meaningless when `ok` is true", and `summarizeDegraded` read it only inside its `!ok` branch — so a status of `{ok: true, partial: true}` ("the query succeeded and I KNOW it was cut short", i.e. a read that filled a hard cap) was **silently dropped**. That shipped a blank Panini board with no notice on 2026-08-12: the fetcher correctly emptied its truncated rows and the notice explaining the blank never rendered — strictly worse than the silent truncation it replaced. The primitive now checks `partial` FIRST and independently, so a caller that knows its read was truncated cannot be ignored; the two board fetchers ALSO fold truncation into `ok` at the call site (belt and braces, deliberate). ⚠ **Truncation is not only paginated-fetch failure — a hard `.limit()` that fills exactly is a truncated RANKING served as the complete set.** Both board fetchers now detect it (`panini` at its `MAX_PAGES` cap, `candy` per-view via `rows.length >= limit`), and candy DISCLOSES rather than blanks because a large top-N slice is still useful. ⚠ **Candy's caps are NOT all the 600 default** — check the call site: measured 2026-08-12, `candy_special_serials_board` 607/**800** and `candy_holder_board` 395/**800**, both growing (+21% / +61% since those caps were chosen).
  ⚠ **THE WARM CRON FAILS FAR MORE THAN ITS OWN COMMENT ASSUMES, and its `ok` hid it for 869 straight ticks (measured 2026-08-15).** `/api/cron/refresh-insights-cache` ruled `ok = okCount > 0` on the reasoning that "a single board timing out under saturation is EXPECTED". Over 3.2 days: **`deals` failed 59.5% of ticks (longest streak 34 ≈ 2h50m)**, first-mint 54.2%, panini-squeeze 51.0%, rookies 15.1%, **candy-mlb 4.4%** — so `okCount > 0` was satisfied almost entirely by the one cheap board, and the healthiest board vouched for the other four. The reasoning was sound; its premise (failures are occasional and rotate) was false. **A tick's outcome structurally cannot express a CUMULATIVE quantity: how long a board has gone unrefreshed.** Now also gated on `stalestBoards()` / `readBoardSnapshotAges()`, with `BOARD_SNAPSHOT_STALE_CEILING_MS` at **2 h** picked from the streak distribution (414 streaks: 75 ≥30 min, 34 ≥1 h, **only 4 ≥2 h**) — anything near one tick would be red most of the time, the cry-wolf outcome `ufc_fmv_stale_hours` already cost this repo; move it with a fresh measurement, not a hunch. `extra` carries per-board age, and `extra.snapshot_age_min` carries per-board age so a streak is queryable rather than reconstructed from rows that prune at ~73 h. ⚠ **An unknown age is NOT stale** (counted as `never_warmed`) — reporting it would manufacture the finding from our own missing data. ⚠ **Nothing consumes `pipeline_runs.ok` for this pipeline**, so this is honesty + a hook, not an alarm; and a `pipeline_cadence_watchlist` entry would NOT help, because the cadence is perfect — the cron ticks reliably and it is the work INSIDE that fails. ⚠ **Serialization is arithmetically impossible: the six backing views' mean costs sum to 59,960 ms against a `maxDuration` of 60 s.** They are STARVED, not slow — every max is ~29.x s (the 30 s ceiling) while means are 10–12 s, and `panini_squeeze_board` fails 51% of ticks on a **3.4 s mean**. Each failure burns a full 30 s of DB time for nothing, ~90 s per tick, so the refresher feeds the saturation it exists to survive. Options + what not to try: `docs/overnight/inbox/2026-08-15T1200Z-…`. ⚠ **User impact is bounded and precise: nobody sees an empty board** — the ladder serves last-good with an age stamp, so the cost is a PUBLIC board up to ~3 h stale while every instrument reads healthy.
  ⚠ **THIS IS THE PLATFORM'S STANDING BEFORE/AFTER INSTRUMENT for any saturation-reducing change — and reading it has two traps that both invert the verdict (learned the hard way 2026-08-15, evaluating my own recommendation).** The per-board failure rate is queryable from `pipeline_runs.extra->'boards'` (a jsonb **ARRAY**, so `jsonb_array_elements`, not `jsonb_each`) plus `extra.snapshot_age_min`. **(1) Confirm the post-change window actually CONTAINS a differential before reading it.** The market-index cadence cut was measured 45 min after apply and every board looked *worse* — but jobid 235 last ran at 16:07Z and would not have fired again before 18:07Z **under the old schedule either**, so that sample was structurally incapable of containing the effect. A `*/N`-cadence change is not observable until the first tick where old-would-run and new-would-not. **(2) The baseline moves, so a fixed one lies.** The 3-day figures above (59.5 / 54.2 / 51.0) were already 75.7 / 55.6 / 75.4 over the following 30 h, and the hourly rate climbed **04:00Z 0% → 16:00Z 78.3%** with nothing changed — **a change applied into a degrading trend cannot be evaluated against a frozen number**; compare against the same clock hours, or wait a full day. ⚠ **And your own `EXPLAIN (ANALYZE)` profiling is a confound** — single statements at 30–42 s on this instance are themselves saturation.
  ⚠ **`stale-cache` is deliberately NOT degraded** — it serves complete last-good data with its own age stamp; flagging it cries wolf on the cache working as designed. A board that SUCCEEDS with zero rows is likewise NOT flagged — an empty board is an honest answer. Pinned by `__tests__/insights-board-degraded-wiring-guard.test.ts` (both paths), which exists because `initialDegraded` is an OPTIONAL prop and `tsc` cannot catch a page that stops passing it.
- **A number the data cannot support must not be manufactured — three shapes, all found on live public surfaces (2026-08-12/13).** Distinct from the "failed read renders as an answer" class above: here the READ SUCCEEDED and the arithmetic invented the answer.
  - ⚠ **`|| 1` as a divide-by-zero guard.** `app/profile/[username]/ProfileClient.tsx` computed its 30-day change as `((last - first) / (first || 1)) * 100`, so a **$0 baseline silently became $1** and a rise to $500 rendered as **"↑ 50000.0% / 30D"** on a page collectors SHARE. A ratio against zero is UNDEFINED, not enormous. Omit it and keep the chart — the *shape* is real even when the ratio is not. ⚠ That forces a second half people miss: anything deriving DIRECTION from the now-null ratio (`change >= 0 ? green : red`) must derive it from the series instead, or a genuine gain paints as a loss.
    ⚠ **THE FIX LANDED ON ONE COPY, AND THE SIBLING SHIPPED THE DEFECT FOR ANOTHER FOUR DAYS (`12c55422`, 2026-08-16).** `app/(collections)/[collection]/profile/[username]/CollectionProfileClient.tsx` carried the **identical** `((last - first) / (sparkData[0] || 1)) * 100`, so the per-collection profile kept rendering "↑ 50000.0% / 30D" while the fix's own detailed comment sat in the sibling file. **Third instance of grep-for-the-EXPRESSION-not-the-file**, after the two `saved_wallets` loaders and the 15 OG cards — and note the first fix's comment did not prevent it, because a comment is only read by someone already in that file. ⚠ The second half bit exactly as predicted above: the sparkline colour keyed on `sparkChange != null && sparkChange >= 0`, so **nulling the ratio alone would have painted a genuine $0 → $500 GAIN in the loss colour**, and only on the rows the null was introduced for. Direction now derives from the series.
    ✅ **The class is now a BAN at population ZERO** — `__tests__/no-fabricated-divisor-ratchet.test.ts` forbids `x / (y || N)` and `x / (y ?? N)` across `app`, `lib`, `components` and `workers`. ⚠ **It is anchored on the `/`, deliberately**: `parseInt(x) || 1` is a parse fallback, not a divisor substitution, and banning that spelling would have flagged correct code. ⚠ **Do not "simplify" the `> 0` guard down to `Number.isFinite` — `Number.isFinite(0)` is TRUE**, so that reintroduces the division by zero while looking stricter (a mutation catches it). ⚠ **And its escape hatch was broken on its first version, in a way worth copying the fix for:** it matched an opt-out marker only on the offending LINE, but these expressions wrap, so the `|| 1` lands on a different line from the only sensible place to write the justification. It now honours the flagged line **or any of the 3 above**, matching the brand-exception convention. **An escape hatch unreachable in the common case is not an escape hatch — it teaches people to delete the guard.**
    🚨 **AND THE BAN WAS BLIND TO A FOURTH SPELLING FOR AS LONG AS IT EXISTED — 2026-09-07.** Anchoring on the `/` is what makes the parse-fallback carve-out possible, and it is also what made the guard unable to see the substitution when the denominator is **NAMED FIRST**: `const total = stats?.total_principal_usd || 1` on one line, `part / total` on the next, and the pattern matches neither. That is not hypothetical — **`components/analytics/WalletProfile.tsx` carried exactly it, inside the guard's own roots, under a green CI**, publishing a measured **"0%"** collection-mix share for every wallet whose funded loans all carry a NULL `principal_usd` (the RPC `COALESCE`s that `SUM` to 0, so the total and every part go to 0 together — **2 of 16 borrower wallets**, 2026-09-07). ⭐ **And the same sweep found the copy-paste pair AGAIN, one expression down from the ratio that started this entry:** both `Sparkline`s used `const range = max - min || 1`, sending every point of a FLAT series to `(v - min) / 1 === 0` — the line drawn hard along the **bottom** of the box, visually identical to a portfolio that fell to the low of its window and stayed there. A dormant wallet is *unchanged*, not *at its low*. Both now centre a flat series, and **both are pinned**, each with a no-change control on a varying series. ⚠ **The transferable rule is not about division:** *a guard anchored on an OPERATOR is blind to the hoisted spelling of its own class* — assign the fabricated value to a name and every operator-anchored ban stops seeing it. Ask it of every such guard in this repo, not just this one.
    ✅ **Widened the same day, and the widening is itself instructive.** Three additions: the **clamp** spelling (`x / Math.max(y, 1)` — a value substitution wearing a divide-by-zero guard's clothes, added at population zero); the **hoisted** spelling above; and the roots, from a curated four to a walk that also covers **`scripts`** and **`supabase/functions`** — that exclusion rested on nothing, since edge functions sit outside the coverage gates entirely, so no other instrument was looking. ⚠ **The hoisted detector only enrolls a fallback to a NON-ZERO literal**: `?? 0` is a different class, because dividing by an explicit zero yields `Infinity`/`NaN`, which is loud, not a plausible-looking measurement. ⚠ **And its first cut had two FALSE POSITIVES that are worth remembering — both were the identifier appearing inside a URL PATH** (`"/api/fmv/demo"` matching a `fmv` constant, `"/serial-premiums"` matching a `serial` one). A `/` is not an operator just because it precedes the name. ⚠ **The 3-line opt-out window then bit a second time, in the opposite direction from the first:** *both* suppressions written that day were silently ignored, because a justification that states the measured population, why the fix is elsewhere, and the exit condition **does not fit in three lines**. The window is now the fixed 3 lines **UNIONed with the contiguous comment block immediately above** — which stops at the first non-comment line, so unlike a larger fixed number it can never reach across code. **An escape hatch that quietly does nothing is worse than none, because the author believes it took.** All three new spellings were proved by injection into real files in all three newly-relevant places, then reverted.
  - ⚠ **`?? 0` ON A SUPABASE `count`, which turns a failed read into a measured zero at HTTP 200 (2026-08-15).** `/api/rewards/summary` returned `referralCount: referrals.count ?? 0`. **supabase-js RETURNS errors rather than throwing**, so a failed count — a `57014` statement timeout is the realistic case on this instance — leaves `count` **null**, and the `??` published a hard 0 with a 200. `/rewards` renders 0 as **"No referrals yet — be the first to share."**, a claim about the reader's OWN account, shown to a collector who may have referred friends and earned the credits. ⚠ **The null has to survive all the way to the render or the fix is cosmetic:** the client's own `setReferralCount(data.referralCount ?? 0)` would have undone it, and the display prop is now typed `number | null` so a caller cannot pass a failed read as a zero without `tsc` objecting. **Check the `error`, never just the value** — this is the counting sibling of the `?? 0` stats-object case that put "No sales in the last 24h" on a day with 8,332 sales.
  - ⚠ **A silently sliced ranking.** `CandyBoardClient`'s `DataTable` applies `r.slice(0, cap)` AFTER sorting, so an overflow is invisible: every row on screen is still correct, the board just stops. Individual caps had been re-raised twice (550→800, 250→800) instead of disclosing it — a data-dependent margin, not a guarantee. It now renders "Showing the top N of M … capped, not complete", and is deliberately SILENT at `length === cap` (that board IS complete; a permanent notice is its own false claim). The fetch layer needs the same treatment or `M` becomes the cap — see `lib/insights/candy-board.ts`.
  - ⚠ **COUNTING ROWS OF A PER-(ENTITY, COLLECTION) TABLE AS ENTITIES — the fourth shape, found 2026-08-16.** `/profile/<u>` rendered `{wallets.length} WALLETS` and told a collector with ONE Dapper wallet they had **4**, because `saved_wallets` is keyed per **`(wallet_addr, collection_id)`**: pinning one address writes one row per collection it holds moments in. ⚠ **The FMV and moment totals on the same tile were CORRECT** — they SUM across those rows, which is exactly right — so the bug sat beside two right answers derived from the same array, which is why nobody spotted it. ⚠ **The fix had to be SERVER-SIDE and that is the transferable part**: `wallet_addr` is deliberately stripped from the public payload (the privacy step), so **no consumer can dedupe** — `getPublicProfile` now ships a `wallet_count` scalar (a count is not an address). When it is absent the tile **omits the line** rather than falling back to `wallets.length`. **Before counting `.length` of anything from `saved_wallets`, `wallet_moments_cache` or any other per-collection table, ask what one row IS.**
  - **Nulls must sort to the BOTTOM in BOTH directions** on any priced board. A naive `null → 0` floats unpriced rows to the top of an ASCENDING price sort, presenting "we have no price for this" as "this is the cheapest".
- ⚠ **`components/collection/CollectionMomentTable.tsx` renders TWO COMPLETE TREES (desktop table + mobile cards), and the mobile one drifts because it is hand-maintained.** Two separate user-facing defects came out of this in one day: the mobile branch was a bare `filteredRows.map()` with **no empty state at all** (a phone user whose filters matched nothing saw a blank area, while desktop had carried two distinct messages all along), and its P&L basis was `label === "Loan" ? cb.buyPrice : cb.buyPrice` — **a ternary with identical branches**, i.e. `buyPrice` unconditionally, while desktop used the shared `resolveMomentPnlBasis()`. On an unlabelled cost-basis amount (real: `ACQUISITION_METHOD_LABEL` maps `unknown → null`) the same moment showed **a different profit on a phone than on a desktop**. **When you change one tree in this file, check the other**; desktop splits Cost and P&L across two COLUMNS while mobile renders both in one block, so deriving one number from the other is what caused the drift. Both trees are pinned by `__tests__/component-CollectionMomentTable-{mobile-badges,pnl-parity}.test.ts`.
- ⚠ **Rewriting a guard can silently DROP a spelling the guard it replaced already had.** The anon-API driver-message guard replaced a hand-kept route list with one that EXECUTES `isPublicPath` from `proxy.ts` — a real improvement — but shipped with four leak patterns where the older `public-insights` guard had five, losing the **inline ternary in a response body** (`{ error: err instanceof Error ? err.message : "…" }`). 12 live sites across 11 anon-reachable routes were still publishing through it. **Diff the new guard's PATTERN SET against the old one's, not just its coverage.**
- `lib/og/brand-fonts.ts` — **the single brand-font loader for every OG card** (2026-08-14; built on `lib/og/font-bytes.ts`). Before it, exactly ONE card loaded the brand fonts and the rest rendered in `system-ui`. Exports `brandFonts()` / `brandFamilies()` / `OG_CACHE_HEADERS`. ⚠ **COUNT THE TREE, do not trust a number in this file** — the family was 43 cards when branding landed and is **44** as of 2026-08-14 (`/api/og/trophy-case/[username]` shipped the same day), so a doc that says "43/43 covered" reads as a closed set exactly when a new card has slipped outside it. Coverage today is 44/44 but reached **two different ways**: 39 routes call `brandFonts()` directly, and the 5 entity cards (`edition`/`player`/`series`/`set`/`team`) inherit it by delegating to `lib/og/entity-card.tsx` — so **a grep for `brandFonts` under `app/api/og` legitimately reports 39 and is not a 5-card gap**. Verify with `find app/api/og -name 'route.tsx' | wc -l` against that split. ⚠ **`brandFonts()` NEVER rejects** — 39 call sites depend on that instead of each guarding, which is why 39 defensive `.catch(() => undefined)` wrappers were removed as dead code rather than kept. ⚠ **A try/catch around `new ImageResponse(...)` cannot catch a font error**: the body is a STREAM consumed after `GET` returns, so satori throws outside the handler — validate the BYTES up front (`isSupportedFontBuffer`) instead. ⚠ And **`Cache-Control` is not optional on an OG route**: 42 of 43 set none, so every crawler fetch re-ran satori plus its DB reads, and X's crawler times out — a slow card is a missing card.
- `lib/og/marks.tsx` + `lib/og/og-fetch.ts` — **the two things an OG card is no longer allowed to do on the crawler's path** (2026-08-29, R66 + R72). ⚠ **`next/og` has TWO remote fallbacks, not one, and only the first was ever recorded**: an EMOJI fetches Twemoji from `cdn.jsdelivr.net`, and **ANY glyph the supplied fonts miss** fetches a Google Fonts stylesheet — `2605 25c8 25a3 25a6 2192 2191 2193 2190 25b2 25bc 2713 2715 2153 2116 203e` measured, so `★` and `→` were remote too. ⛔ **No config fix exists** (`ImageResponseOptions` exposes only `emoji?: EmojiType`, every preset remote; no `loadAdditionalAsset` hook), so the cards **draw** their glyphs: 11 original monoline marks, pure inline SVG, no network and no font lookup. ⚠ **The probe that gets this wrong renders with NO `fonts` option** — satori's bundled default covers arrows, production never uses it. ⚠ **`og/collection` reached the CDN through DATA** (`collection.icon`, every registry value an emoji, at 140px), which no source scan could ever have found; that hero is now an accent rule with the wordmark at 96px, registry untouched. ⭐ **And the sweep's own `twemoji` STUB is why this shipped** — hermetic by stubbing HIDES a dependency, hermetic by THROWING reports it. Stub deleted; a throwing fetch makes the render REJECT, not degrade. `ogFetch()` then bounds every card read at **10 s — a PRODUCT budget, not a percentile** (after that a degraded card beats no card; at 5 s four of a measured 40 `pack-sniper` reads would abort, at 10 s one). ⚠ **An abort must land on the HONEST branch**: every call site's `catch` leaves `fetched` false → `boardEmptyCopy`. ⚠ **One read is not covered and the module says so**: Next drops a caller's signal on a background revalidation. Guards: `og-cards-render-no-glyph-they-must-fetch` (ban at zero, a SUPPRESSION list — `COVERED` names what is *proven local*), `og-marks`, `og-fetches-are-bounded`.
- `lib/trophy/reorder.ts` — pure trophy-case math, extracted because `app/dashboard/page.tsx` is a `page.tsx` that NEITHER coverage gate measures. Holds `reorderByDelta` / `reorderByTarget` and **`occupantOfSlot`** (2026-08-14). ⚠ `occupantOfSlot` exists because **filled slabs pack to the FRONT of the fixed-length array while `slot` is the persisted column**, so `slabs[slot - 1]` names the wrong Moment the moment the case has a gap — and it feeds a DESTRUCTIVE confirmation ("this replaces X"), where naming the wrong trophy is worse than naming none, since the collector then approves a replacement they were never shown. Context: the picker used to pin on ONE TAP with no undo (the upsert conflicts on `(user_id, slot)`), so a mis-tap on a 72px row silently replaced a chosen Moment behind a success toast.
- **Avatars — FOUR modules, one field. `lib/profile/default-avatar.ts` (`DEFAULT_AVATAR_URL` / `resolveAvatarUrl`) · `lib/profile/avatar-url.ts` (`classifyAvatarUrl`) · `components/profile/AvatarMomentPicker.tsx` · `lib/media/avatar-proxy.ts` + `app/api/public/avatar-media`** (all 2026-08-16). ⚠ **READ THE `img-src` BULLET UNDER SECURITY POSTURE FIRST — a third-party avatar does not render at all without the proxy, and the reason is our own CSP, not the URL.** Every collector without an avatar of their own renders the **RPC logo**; four render sites resolve through `resolveAvatarUrl` (public profile, per-collection profile, OG card, edit preview) and the monogram survives only as the image-load fallback. ⚠ **ALL THREE WRITE THE SAME `profile_bio.avatar_url`** — no `avatar_moment_id`, no second save path — which is why a picked URL, a typed URL and the default all flow through one set of guards. ⚠ **`DEFAULT_AVATAR_URL` must stay ABSOLUTE `https://` and an exact member of `STATIC_ROOT_ASSETS`**: the OG card (Node since 2026-11-16; edge before) and the trophy-case PDF fetch it server-side with no session, the card refuses anything not `https://`, and a gated path would hand satori an HTML login page **at status 200** rather than a 404 (the `/fonts/*.ttf` failure). ⚠ **The design lesson is the durable half: asking a collector for an image URL is asking them to do a job browsers make hard** — the obvious thing to copy is the PAGE address, which is valid, serves HTML, and fails silently (a real collector pasted an OpenSea item page). Validation only *warns*; the **picker is the answer**, because we already know every Moment they own and already have its art (measured: 81.9%–100% image coverage across the five largest collector wallets, via `/api/profile/top-moments`, which returns a COALESCE'd thumbnail chain). ⚠ Host patterns in `avatar-url.ts` are **apex + `www.` only** — `(^|\.)host$` matches `assets.nbatopshot.com`, the CDN that serves the artwork, so the warning fired on exactly the link it had just asked for.
- `lib/cosmetics.ts` — profile Border/Banner style maps **and `hasCosmeticStyle(slot, value)`**. ⚠ **The cosmetic catalogue has TWO halves joined by nothing**: a SKU is a `shop_items` row (`metadata: {slot, value}`) — a pure DB insert, **no deploy** — while its appearance ships in the bundle, and both lookups fail SOFT by design. So a SKU sold ahead of its style was fully redeemable: credits spent, equipped, public profile unchanged, **no error on any surface**, and the owned-cosmetics tile drew a grey placeholder that reads as a legitimately dark cosmetic. The rewards shop and the owned list now ask `hasCosmeticStyle` first; it **fails CLOSED on an unknown slot** (a cosmetic we cannot classify is one we cannot draw, and "sellable" is the wrong way to be wrong when credits change hands). ⚠ The gate is `unrenderable && !equippedNow` **deliberately** — making it simply inert would strand anyone already wearing one with no way to clear the slot, recreating the dead end the unequip path was built to fix. Guard: `__tests__/rewards-cosmetic-renderable-guard.test.ts`.
- `lib/cart/CartContext.tsx` — cart state (addToCart: thumbnailUrl must be `null` not `undefined`)
- `lib/wallet-backfill-helpers.ts` — generic + paginated runners (`runIdOnlyBackfill`, `runAllDayDetailsBackfill`, `runPinnacleDetailsBackfill`, `runPaginatedDetailsBackfill`)
- `lib/cadence/` — per-collection Cadence scripts (pinnacle-wallet, allday-wallet, etc.)
- `app/api/sniper-feed/route.ts` — merges Top Shot GQL + Flowty listings
- `app/api/fmv/route.ts` — FMV lookup endpoint
- `app/api/fmv-recalc/route.ts` + `lib/fmv-recalc-math.ts` — **the sales-path FMV writer and its pure math.** ⭐ **1.9.0 (2026-12-28): Top Shot counts one sale per buyer inside a burst (3+ sales in 10 minutes) instead of dropping the burst; other collections still drop it (`oneVotePerBuyerInBursts`, numbers in its comment).** ⭐ **MODEL 1.8.0 (2026-10-03, register R125): `fmv_usd` = the MEDIAN of the edition's `FMV_RECENT_SALES_N` (= 7 = `MIN_SALES_30D_HIGH`) most recent typical sales** (`medianOfMostRecent`), over `sales_market` (= `sales` minus `buyback_wallets` buyers, #169). `asp_usd` / `asp_without_outliers` still carry the raw / outlier-filtered recency-weighted AVERAGE (`weightedAveragePrice`: TIERED 3/2/1 weights over 0–7 / 7–14 / 14–30 d — ⚠ never a "7-day half-life", whatever an old comment says; `fmv / asp_without_outliers` is the per-edition read of what 1.8.0 changed). `FMV_ALGO_VERSION` is the ONE home of the version string (route + squeeze OG). Why the median: measured OUT OF SAMPLE against five PT weeks of realized Top Shot sales (`fmv_sales_backtest(collection, days)`, service_role-only), the average trailed a recent-sales median every week and ran 4–20 % high in a falling market; med3 / med5 / med7 / med10 read identically, so N = the HIGH floor. ⛔ **Do not judge an estimator change by the confidence SHARE (M1) — it does not move; judge it by the backtest, and only once every matched snapshot carries the new `algo_version`** (sweep ≈ 1.5 d). Unchanged by 1.8.0 and still load-bearing: `dampenGrailSpike` + `capValue`, `isPremiumSerial` (typical-serial base), `capFmvAtCheapestAsk`, `applyAllFmvGuards`, the confidence grader, and the cold/thin SQL writers (which keep their own last-30-within-90-d rule, #140). `/legal/fmv-methodology` states the rule in public copy — change both or neither.
- `app/api/support-chat/route.ts` — AI concierge (**38 tools**, counted from the tool array 2026-09-13 — it was 33 on 08-16 and 35 on 09-02, so re-count with `[...src.matchAll(/^\s+name: "([a-z_]+)",/gm)]`; Claude Sonnet — model `claude-sonnet-4-6`, verified 2026-07-16). ⚠ **The prompt's FMV methodology is `FMV_METHODOLOGY_BLOCK`, a module constant interpolating `lib/fmv-confidence.ts` — never hand-type a threshold there** (it had drifted to "HIGH = 5+ sales" against a ≥7 gate; concierge.md "2026-09-13 pass").
- `lib/concierge/edition-metadata.ts` — `fetchEditionMetadata()` / `metadataFieldsFor()`: the badges (Top Shot moment tags), team, series, parallel and supply block (circulation / burned / locked / `squeeze_pct`) every priced edition the concierge hands back now carries. ⚠ **`badges_status` is THREE-state** — `ok` (an empty list is a real "none"), `unavailable` (the read FAILED), `not_tracked` (no moment tags for that collection / no row) — and the prompt forbids "this has no badges" on anything but `ok`. Fail-soft, never throws; the honesty shape is that a timeout must not render as an unbadged moment.
- `lib/concierge/fmv-coverage.ts` — live per-collection FMV coverage for the prompt (head counts on `edition_fmv_current` + `pinnacle_catalog`, 30-min module cache, 2.5 s budget). A failed count is `null`, rendered as "coverage read failed — do not quote", never 0. Replaced hardcoded percentages that had sat months stale. See the AI Concierge section for the 2026-08-13/14 additions (`search_catalog`, `get_price_history`, `find_quirky_serials`), the newest one (`get_edition_listings`), and the honesty constraints that travel with them.
- `lib/serials/fun-patterns.ts` — `classifySerial(serial, ctx)`: the NOVELTY serial patterns (palindrome, repdigit, sequential, round, meme, first/last mint, jersey / birthday / draft-year / area-code match). ⚠ **Deliberately separate from `specialSerialTraits`, and it must stay separate.** That array feeds `applySerialPremium` in `lib/market-analytics.ts`, where "#1 Serial" multiplies value by 1.35, "Perfect Mint" by 1.18, "Jersey Match" by 1.2 — multipliers that encode OBSERVED market premium. These are fun facts (Trevor: *"they're so niche, they don't get a value bump, but they're just fun if you find them, and that's part of the collecting experience"*), so folding them into that array would silently move FMV for thousands of moments on the strength of a joke. If a premium is ever wanted for one of these it must be MEASURED against sales first. Every pattern is a pure function over numbers RPC already stores, and every quirk carries its own `why` — "this is a palindrome" is unverifiable at a glance, and the whole value of the feature is that the claim is checkable. The chips render in `MomentDetailModal` on a NEUTRAL surface, never the FMV green a few lines below, for the same reason.
- `components/SupportChat.tsx` + `lib/concierge/rich-text.ts` — the chat surface. Three things here are easy to re-break:
  1. ⚠ **It must paint from THEME TOKENS.** It hardcoded `#0d0d0d`/`#141414`/`#ccc` until 2026-08-13, so a light-mode collector (`ThemeToggle` sets `data-theme="light"`) got a black slab with grey text floating over a white page. The brand-token guard covers this file now.
  2. ⚠ **The bubble renders TOKENS, never markup — and that is a SECURITY property, not a style choice.** Concierge output is model text that quotes tool results, and tool results carry values RPC does not control (collector handles, set names, board rows); rendering that as HTML would make a stored catalog value an injection vector into every chat that mentions it. `parseRichText` returns typed tokens React escapes on render, and `safeHref` allows only http/https/site-relative so a `javascript:`/`data:` target degrades to visible text. Pinned by a source guard forbidding `dangerouslySetInnerHTML` in this path (there is no type that forbids it). Before this, every `/insights/*` link the prompt tells the bot to "hand out freely" arrived as inert text the user had to retype.
  3. ⚠ **No ES2018-only regex syntax in `rich-text.ts`.** `tsc` does NOT transpile regex literals, so the pattern ships to the browser verbatim; a lookbehind is a **`SyntaxError` at PARSE time** on Safari < 16.4, which kills the module and takes the whole concierge with it. Every gate stayed green when this shipped because the entire toolchain runs on Node — a Node test suite is structurally incapable of catching it, hence the source guard.
  Also: `PAGE_DEFAULTS`' 35 per-page pill sets are merged with the context route's generic list, not replaced by it — assigning the server list straight over them made the whole map dead code on every session.
- `proxy.ts` — site lockdown (Next.js 16 convention, replaces middleware.ts; hardened May 8)
- `workers/topshot-proxy/` — Cloudflare Worker. Routes: POST / or POST /topshot → public-api.nbatopshot.com/graphql, POST /allday → public-api.nflallday.com/graphql, POST /allday-consumer → nflallday.com/consumer/graphql.
- `workers/odds-proxy/`, `workers/sports-proxy/` (deploys as `rpc-sports-proxy`), `workers/hybrid-custody-proxy/`, etc. — see the Cloudflare Workers table below for the full list + per-worker auth. `hybrid-custody-proxy` uses `INGEST_SECRET_TOKEN` Bearer; the others use `TS_PROXY_SECRET` via `X-Proxy-Secret`; `spork-proxy` uses `SPORK_PROXY_SECRET`. Don't conflate them.
- CI/CD: GitHub Actions workflows in `.github/workflows/` — rpc-pipeline.yml, ops-monitor.yml, pipeline-sentinel.yml, badge-sync.yml, pinnacle-owner-discovery.yml, topshot-active-listings-ingest.yml, topshot-listing-cache.yml, smoke-tests.yml, e2e-smoke.yml (Playwright rendered-DOM monitor, every 6h), db-pin-staleness.yml (daily DB-invariant-pin drift check, 07:20 UTC), edge-fn-drift.yml (repo↔deployed edge-fn drift comparator, daily 06:40 UTC), migration-parity.yml (prod-applied migrations that have no committed file — the containment for a push outage; daily 07:40 UTC, reporting-only), plus the backstops (sales-indexers, wallet-backfill, snapshot-institutional-wallets, offer-fill, topshot-sales-history-backfill, allow-list-reconcile) and ci.yml. NOTE: there is NO `alert-checker.yml` — pipeline-failure alerting runs via `/api/check-alerts` (`get_pipeline_alerts()` → Telegram+email), triggered by cron-job.org, not a workflow.

### Cloudflare Workers (current full list)

All `.tdillonbond.workers.dev`. Auth surfaces split across rotation domains — see "Worker auth surfaces (3 rotation domains)" above; note `helius-proxy` is a NEW independent surface (`HELIUS_PROXY_SECRET`, never shares `TS_PROXY_SECRET`). 17 worker dirs live under `workers/` (verified 2026-08-09; `atlas-proxy` added 2026-08-09, INERT pending an operator `wrangler deploy` + Cloudflare-egress probe). There is NO `workers/allday-proxy` dir — AllDay GraphQL is served by `topshot-proxy` on its `/allday` + `/allday-consumer` routes.

| Worker (dir) | Purpose | Auth |
|---|---|---|
| `topshot-proxy` | TopShot GraphQL + AllDay GraphQL (public-api + consumer routes) | `X-Proxy-Secret` (`TS_PROXY_SECRET`) |
| `pinnacle-proxy` | Pinnacle GraphQL | `TS_PROXY_SECRET` |
| `pinnacle-events-proxy` | Pinnacle on-chain events (manual/cron-invoked via workers.dev URL) | `TS_PROXY_SECRET` |
| `spork-proxy` | Flow mainnet historical spork access (port 8070) | `SPORK_PROXY_SECRET` |
| `pack-events-ingest` | Pack purchase/open event ingest → `pack_purchases` (TS + AllDay cursors) | `TS_PROXY_SECRET` |
| `topshot-moments-hydrator` | Moment→edition enrichment (`getMintedMoment`) | `TS_PROXY_SECRET` |
| `atlas-proxy` | Dapper Atlas marketplace pass-through (`api.production.atlas.dapperlabs.com/…/SearchMarketplaceTransactions`) so `topshot-active-listings-ingest` can reach Atlas from a non-WAF-blocked IP — the GHA runner IP is `egress_blocked` (~83% fail). **INERT: shipped 2026-08-09, not yet `wrangler deploy`'d; Cloudflare-egress-to-Atlas is UNVERIFIED (different WAF than the GQL host)** — probe before wiring the runner (see `workers/atlas-proxy/README.md`). ⚠ **THE COST OF LEAVING IT INERT IS USER-FACING AND WAS MEASURED 2026-08-16: ~60% of sweeps fail and 2026-08-12 wrote ZERO rows across all 5 runs of the day.** `topshot_active_listings` feeds `topshot_underpriced_serials_board`, which is BOTH the concierge's `search_serial_deals` and the serial pass of the live alert dispatcher — so a blocked ingest silently starves a chase-serial alert and makes the bot's "nothing is listed" answer a claim about a snapshot that may be a day old. The tool now DISCLOSES the age (`feed_age_hours`), which makes the starvation visible but does not feed it | `X-Proxy-Secret` (reuses `TS_PROXY_SECRET`'s value) |
| `sports-proxy` (deploys as `rpc-sports-proxy`) | NBA stats / DK projections / cdn.nba.com | `TS_PROXY_SECRET` |
| `odds-proxy` | the-odds-api.com pass-through with apiKey injection | `TS_PROXY_SECRET` |
| `reddit-proxy` | Reddit API access | `TS_PROXY_SECRET` |
| `hybrid-custody-proxy` | HybridCustody event reads against `0xd8a7e05a7ac670c0` | Bearer `INGEST_SECRET_TOKEN` |
| `dune-proxy` | Dune Analytics Query Results API (TopShot ownership-index sync, Pipeline A) | holds Dune API key |
| `helius-proxy` | Solana RPC pass-through (Candy chain-two) | `HELIUS_PROXY_SECRET` |
| `base-proxy` | Base mainnet RPC (`mainnet.base.org`) — Beezie/EVM data plane | `X-Proxy-Secret` |
| `flowevm-proxy` | Flow EVM RPC (`mainnet.evm.nodes.onflow.org`) | `X-Proxy-Secret` |
| `rpc-mcp-proxy` | MCP API-key cache-flush proxy (dashboard `/api/mcp/keys`) | internal |
| `sales-counterparty-backfill` | Recovers counterparties on historical `sales` via Flow REST tx decode — TopShot buyer+seller; AllDay/UFC **seller-only** (their `Deposit.to` is a Dapper custodian, never write it as buyer); Golazos excluded (no transfer to decode). SELF-SCHEDULED (Cloudflare Cron Trigger `*/5` — immune to the cron-job.org dropout class); fill-only + audited via `sales_counterparty_recovered` | `scheduled()` Cloudflare-internal (no auth); manual `fetch()` Bearer `INGEST_SECRET_TOKEN`; NOT on the `TS_PROXY_SECRET` surface (Flow public REST is Workers-reachable directly) |

---


## Two new instances on the sentinel itself (2026-08-22) — an ALERT that vanishes, and a share of zero

Both were on `app/api/sentinel/route.ts`, and both sat on the arm that measures the roadmap's **headline
metric** (the share of prices at HIGH/MEDIUM confidence). Instances 25 and 26 of the canon.

### 1. The arm could DISAPPEAR from its own report

```ts
if (error) { checks.push(warn) }
else if (data) { checks.push(the real answer) }
// no else — a read returning NEITHER pushed NOTHING AT ALL
```

`supabase-js` RETURNS rather than throws, so `error: null, data: null` is reachable. The arm then did not
warn, did not error, and did not render zero — **it was absent**. ⚠ **In an alert, absence reads as "not
among today's problems", and it is unfalsifiable: there is no wrong value to notice.** This is the worst
shape in the canon precisely because every other instance leaves something behind to catch.

Now bans at population zero via `scripts/check-unhandled-third-state.mjs` (measured: 1 instance across
**1,297** files, now 0). ⚠ The guard runs a positive AND a negative control on synthetic fixtures *before*
reporting, and fails if it inspected nothing — a detector that has stopped matching prints `0 violations`
and is indistinguishable from a clean tree.

⚠ **A syntactic ban only closes the routes it knows.** Pinned behaviourally too, in
`__tests__/api-sentinel-branches.test.ts`: **no arm present in a healthy run may disappear when every read
ERRORS, or when every read returns NO PAYLOAD.** Deliberately **not** a roster of expected arm names —
CLAUDE.md records that a guard naming its instances dies on a rename — so the healthy run defines the roster
and a rename changes both sides at once. Verified against the pre-fix route: the null-payload run produced
**12 arms instead of 13** and named the missing one.

### 2. A POPULATION of zero is not a SHARE of zero

```ts
const pct = (n: number, d: number) => (d > 0 ? ((n / d) * 100).toFixed(1) : "0")
```

The sibling of `?? 0` and `|| 1`. It looks like a safe divide-guard — it does avoid `NaN` — but what it
publishes is a **measurement**. Both gate meters rendered `0%`: `FMV Confidence` whenever the tally returned
no canonical base editions, `Edition Coverage` whenever the RPC returned no `live`-scope row. ⚠ **The read
did not have to FAIL for this**: `data = []` is truthy, so a **genuinely empty** tally took the success path
— the "read ok + genuinely empty" state rendering as a measured zero.

Both now withhold the number. ⚠ **The copy says "not zero", NOT "not 0%", and that is deliberate**: the first
draft used `0%`, which forced the test to carve a negative lookahead out of its own assertion so the fix's
wording would not trip it. **A carve-out added to tolerate the fix's own text is how a test stops pinning
anything.** With the reword the assertion is strict — `expect(detail).not.toContain("%")` — and pins the
ABSENCE of a percentage rather than the presence of a warning string.

⚠ **Three write-sites were deliberately NOT changed** (`lock_rate_pct` / `burn_rate_pct` in
`backfill-badges-from-sets`, `allday-badge-ingest`, `badge-sync`): they are typed `number`, not
`number | null`, and are WRITE payloads rather than display strings, so honesty there is a schema-shaped
change on ingest logic. **The correct pattern already exists in-repo** at
`app/api/cron/data-integrity/route.ts:122` (`… : null`). No guard was written for this expression — unlike
the two-state branch, its population is **majority-correct**, so a ban would red correct code and be
switched off.

---

## A new member of the class (2026-08-22): a TRUE freshness stamp that materialisation silently made false

This one is worth its own section because **nothing in the code changed at the site of the lie.** The
defect was introduced somewhere else entirely, and the field kept describing exactly what its code did.

**The identity that broke.** `fetched_at: new Date().toISOString()` is the house convention across ~20
`/api/public/insights/**` routes, and behind a LIVE view it is honest: the fetch computes the rows, so
fetch time *is* data time. The snapshot layer inherited that honesty for free — a 175-minute-old
`public_board_snapshots` row carries the 175-minute-old stamp taken when it was built, so a stale board
correctly *looks* stale.

**What broke it.** Materialising `cross_collection_deals_board`, `panini_squeeze_board` and
`topshot_first_mint_trophies` (same day; see the ledger) put an MV between the fetch and the data. The
fetch still happens now; the rows are now up to a full refresh interval old. `DealsBoardClient` renders
that value as **`Updated <FreshnessStamp iso={fetchedAt} />`**, so `/insights/deals` told collectors the
board was current while measurably **21.3 minutes** behind — on a board whose entire subject is listings
that disappear.

⚠ **The direction is what makes it dangerous: it UNDERSTATES staleness, and understates it MOST at the
moment the refresh pipeline is broken.** Overstating costs a reader nothing; understating sends them
after a deal that is gone.

**The general rule, which is not specific to boards:**

> ⚠ **Any cached/precomputed layer inserted UNDER an existing freshness stamp silently converts that
> stamp from a fact into a claim.** The stamp keeps compiling, keeps rendering, and keeps passing every
> test — because the code at the stamp did not change. **When you add an MV, a snapshot, a CDN rung or a
> memo cache beneath a surface, go and re-read what that surface says about how fresh it is.**

**The fix, and the two shapes worth copying:**
- `lib/insights/mv-freshness.ts` → `readMvAsOf(board)` reads when the MV last refreshed *successfully*
  from the `pipeline_runs` rows the refresh functions already write. **4 shared buffers** on
  `pipeline_runs_pipeline_started_idx` — no new table.
- ⚠ **It returns `null`, NEVER `now()`, on every failure path** (error, throw, no row, non-string,
  unparseable). A `now()` fallback restates the exact lie the module exists to remove, and does it
  precisely when the board is most stale. `FreshnessStamp` already renders `null` as `—`.
- `fetched_at` was **kept, not renamed** — it still means "when we answered" and remains correct for the
  ~17 insights routes that are still live-computed. Only the three materialised boards read `data_as_of`.

⚠ **The guard for this already existed and stayed GREEN through the whole regression.**
`__tests__/component-cached-boards-render-snapshot-age.test.tsx` pins *"stamps the SNAPSHOT's instant,
not the render clock"* — but its `BOARDS` list held `rookies` and `first-mint`, and `deals` and
`panini-squeeze` were never in it (their clients take bespoke props, so they could not join the
parametrised loop). **A hand-listed population drifts away from the thing it is meant to cover, and the
drift is invisible because the guard keeps passing.** Both were added explicitly, and the first-mint
fixture was INVERTED to supply a *later* `fetched_at` than `data_as_of` — turning "renders some
timestamp" into "prefers the age of the DATA over the age of the REQUEST".

⚠ **Still open, filed not swept:** `app/insights/candy-mlb/page.tsx` retains
`?? new Date().toISOString()`. Candy is not materialised, so its `fetchedAt` is genuinely the data time
and the coalesce is latent rather than live — but it is the same shape, one materialisation away from
being the same bug.

## A PAGED read that `break`s on error is the same defect with no error branch to audit (2026-08-23)

Every instance in the canon above is a read that failed and got *rendered* as a fact. This one has the
same ending and a different shape: the read **partly succeeded**, and the loop that gave up returned what
it had.

`lib/sitemap-data.ts`'s `fetchAllByCollection` pages with `.range()` and, on a PostgREST error, logs the
message and **`break`s** — so the caller receives an array that is indistinguishable from a complete one.
Measured in production 2026-08-23T02:19:54Z: `[sitemap] editions page 24000 error: canceling statement
due to statement timeout`, response **200**, **24,000 of 27,246** edition rows. `/sitemap/3.xml` then
asserted that truncated set to Googlebot as the complete list of our set / player / team pages.

⚠ **There is no dishonest COPY to grep for here**, which is why the copy sweeps that found the other
instances could never have found this one. The claim is made by the response's existence, not by a
sentence in it. **The tell is the control-flow keyword**: a `break`/`return` inside a pagination loop's
error branch, with a caller that takes the accumulated array.

⚠ **Three states again, and the middle one is the whole point:** all pages read · **some pages read** ·
zero pages read. A partial result must either throw (so the caller can 500 or serve the last good
artifact) or carry a `complete: false` the caller must handle. Returning it bare makes truncation
unobservable downstream.

⚠ **Its monitor is silent by construction too** — the four entity-smoke arms fed by sitemap segment 3
fail-soft to SKIP when they cannot discover a URL, and a skipped arm is a green job. The first evidence
anyone saw was four skips inside a passing run.

## Two more instances (2026-08-23), both in `backfill-topshot-pack-supply`, and one of them was mine

**Instance A — a bare `return` that rendered a failed read as a 200 with no counts.**
`backfillPool`'s targets-read error path was `{ console.error(...); return }`. The caller does
`{ done: true, mode, sync: true, ...result }` — spreading `undefined` contributes nothing, so a failed
read produced **`{"done":true,"mode":"pool","sync":true}` at HTTP 200**: indistinguishable from a
completed batch that happened to have no counts. Fixed: logs `ok=false` with `rows_* = NULL` (a `0`
would be indistinguishable from a genuinely empty queue) and the surface returns **500**.
⚠ **The shape to grep for is a bare `return` inside an error branch of a function whose result is
SPREAD by its caller.** Nothing about it reads as an error path at the call site.

**Instance B — a failure counter incremented without setting the error variable.**
`if (!okPages || eds.length === 0) { fail++; return }`. When the GQL walk SUCCEEDS and returns zero
editions, `fail` rises and `lastErr` stays `null`, so the tick returns
`{"done":true,…,"ok":0,"fail":3,"lastErr":null}` — **a clean success reporting its own total failure.**
This ran 288×/day; `net._http_response` shows **67 of 70 ticks in 6 h converting zero dists**.
⚠ **Generalised: whenever a `fail++` and an error-message assignment are separate statements, some path
does one without the other.** The tell is a `fail`/`error` pair that are not written together.

🚨 **Instance C — the instrument I built to expose B reproduced B.**
The new `log_pipeline_run` call logged `ok: !lastErr`. Its **first live row** read **`ok=true`** on a tick
that spent **29,189 ms**, found 3 dists and converted **0** — because `lastErr` is exactly the variable
instance B leaves null. Fixed one deploy later: `ok` is false when targets were found and **none**
converted, and the error string is **synthesized** rather than copied from a variable that may be null
(`"0/3 dists converted; 3 returned no editions"`), so the condition can never be unfalsifiable.

**Two durable rules from C, which is the one worth remembering:**

1. ⚠ **Deriving `ok` from an error VARIABLE inherits every path that forgets to set it.** Derive it from
   the WORK — did this run accomplish anything? — and synthesize the message when no upstream error exists.
   `ok: !err` is the same family as `?? 0` on a count: it publishes an absence as a positive fact.
2. ⚠ **Check a new instrument's FIRST reading against something you already know is true.** Mine
   disagreed with a measurement taken ten minutes earlier and the **instrument** was wrong. The positive
   control that closed it: identical work, v31 `ok=true` → v32 `ok=false`. **An instrument that has never
   been shown to report a failure has not been tested** — and a brand-new one agreeing with your hopes is
   the least tested of all.

## The FIFTH LAYER, swept properly (2026-08-24) — five public boards, and the SWEEP PREDICATE is the durable part

CLAUDE.md's honesty table has four layers and one helper each. **A SERVER-SEEDED PROP is a fifth it does not cover:** `initial={rows}` arrives as the empty fallback on a failed read **carrying no provenance**, so a component that correctly distinguishes failure for its OWN fetch still concludes on the seed. Two were found 2026-08-23. **Five more were found on 2026-08-24 — and the first attempt at the sweep nearly stopped at two.**

### ⚠ THE PREDICATE, because the first one was scoped to the wrong side

The first pass looked for boards with **no `initialDegraded` prop** — a property of the **CLIENT**. That missed every board whose **PAGE** has an `ok` and simply drops it on the floor. The population that matters:

> **Server pages that KNOW `ok` and seed a client component without passing it.**

Derived from the tree with that predicate: **9 candidates, 5 real, 4 correctly rejected.** Re-run it, do not quote the five.

### ✅ RE-SWEPT 2026-09-07 — the class is DRAINED and GUARDED. Do not re-run this sweep; read this instead.

**Result: 0 remaining.** Derived over the tree (every `"use client"` component taking an `initial<Name>` prop whose type is an array / `Board` / `Payload` / `Row`): **22 such components, 22 of them convey failure** — via `initialFailed`, `initialOk`, `initialDegraded`, `loadError`, or a documented `ok` pair. There is nothing left to fix at this layer.

**And it is guarded twice, by DERIVATION rather than by a list:**
· `__tests__/insights-board-degraded-wiring-guard.test.ts` — walks `app/insights/**`, so a page that knows `ok` and drops it on the floor reds without anyone adding it to a list.
· `__tests__/insights-seeded-boards-do-not-conclude-from-a-failed-seed.test.tsx` — the SSR half, which is the one that matters (a mount effect corrects the state before jsdom looks, so a client-render test passes under two OPPOSITE mutations).
Outside `app/insights/**`, the entity components carry the flag explicitly — `EditionActivity` has BOTH `salesOk` and `offersOk`, each with a comment saying `false` means the server read FAILED.

🚨 **THE METHODOLOGICAL LESSON IS THE PART WORTH KEEPING, because this re-sweep produced THREE false positives in a row — every one of them my instrument, not the code:**

1. **A flag-name allowlist missed a correct component.** `MarketIndexClient` was flagged as having no failure prop; it takes **`loadError`** and branches on it explicitly (*"A read failure and a genuinely empty window look identical once the rows array is empty — say which one it is."*). The regex simply did not list that name.
2. **A test-FILENAME heuristic cannot see a DERIVED guard.** Four components were flagged as having no failed-seed test. Three sit under `app/insights/**` and are covered by the directory-walking guard above — which, precisely because it derives its population, **names none of them**. ⭐ *Grepping tests for a component's name measures whether someone wrote a bespoke test, not whether the component is covered.*
3. **The fourth was covered too**, by explicit props the heuristic did not read.

⚠ **Generalised: when a guard is derived, absence-of-mention is the EXPECTED state, so any "is X covered?" probe that works by searching for X's name will report a false gap on exactly the best-guarded code.** Check what a guard's population is DERIVED FROM before concluding it omits something. The same reasoning applies to `check_*` return shapes, where `count(*) = 1` means CLEAN for the jsonb ones — a count read without the shape is the same error one layer down.

### The five, and why each is a claim rather than a filter

| board | the sentence | note |
|---|---|---|
| `pack-drops` | "No live re-pack drops to score right now. **Check back when the next Vaultopolis drop lists.**" | claim about the MARKET; page exists to put drops in the **raw server HTML for crawlers** |
| `new-collectors` | "The board is refreshing — check back shortly." | ⚠ the **impossible-claim** shape already fixed at the OG layer — nothing is refreshing, **there is no refetch at all**, and it promises a recovery the component cannot deliver |
| `set-completers` | "No completion data available yet." | **no client refetch** ⇒ permanent for that viewer |
| `underpriced-serials` | "No underpriced headline serials right now — **the board is empty when nothing's listed below value.**" | the worst sub-class: an empty state that **CONCLUDES and then explains itself** |
| `serial-premiums` | "No qualifying #1 sales in this window." | |

⚠ **A DEGRADED BANNER ABOVE THE BOARD IS NOT A FIX, AND ALL FIVE ALREADY HAD ONE.** Each page rendered `<DegradedDataNotice summary={summarizeDegraded([boardStatus(…, ok)])} />` from the very `ok` it then discarded — **so a notice saying the data is degraded sat directly above a board stating confidently that there is none.** This is the sharpest example yet of *fix per PANEL, not per page*. ⓘ **`underpriced-serials` proves it three times on ONE surface:** its OG card's liveness claim, its page's staleness caption, and its page's empty state were three separate panels, fixed in three separate passes.

⚠ **NONE of the five refetches its data on mount** — measured, not assumed; two say so in their own comments (*"only refetch on explicit refresh"*, *"no refetch"*). **So the false sentence does not self-correct.** I had assumed the opposite for `pack-drops`.

### ⛔ THE FOUR REJECTIONS ARE THE POINT

`pack-sniper`, `parallel-premiums`, `rookie-board`, `top-sales` all say **"… match those filters"** — a claim about the **FILTER the reader just set**, not about what the platform knows. `market-pulse` renders **nothing** when empty and so makes no claim at all. ➡ **Widening a guard until every candidate passes is how a correct surface gets made incorrect.** The rejections and their reasons live in the test file, not just here.

### ⛔ AND THE RENDERED HTML REFUTED ONE OF MY OWN FIXES

For `new-collectors` I first guarded the gateway panels' *"No data in this window."* — **unreachable**: on a failed read the page hands over `EMPTY_BOARD`, so `hasData` is false and the **whole board collapses before those panels render**. `renderToString` showed it immediately. ➡ **Read the rendered output, not the source, before believing a branch is the one a failure reaches.**

### The guard shape

**SSR (`renderToString`), per the `FmvHistoryChart` precedent** — a client-only assertion cannot see the sentence the reader reads first, and on an ISR route that markup is cached for the whole revalidate window. Mutation there had shown that **both `useState(false)` and the mirror image `useState(true)` left every jsdom test passing.**

- **Assert the ABSENCE of the false claim** (`not.toMatch(/No live re-pack drops/)`) — asserting the degraded sentence's PRESENCE would pass a board printing **both**.
- **A NO-CHANGE CONTROL on every case**, or deleting the empty state entirely satisfies the guard.
- **Wiring assertions**, because a component test cannot see the call site: `initialFailed={!ok}` **DERIVED, not a literal** — `initialFailed={false}` passes a presence check and reinstates the whole defect.
- ⛔ **One test was DELETED rather than propped up.** "A failed seed that nonetheless has rows" needed a hand-built fixture for a state production cannot produce (the failure fallback IS `[]`), and the fixture was wrong, which is how it announced itself. **A test that needs an impossible fixture is testing the fixture.**

---

## FOUR MORE fifth-layer boards (2026-09-02) — the 08-24 predicate was right and had not been run to exhaustion

The 2026-08-24 sweep above states the correct predicate — **"server pages that KNOW `ok` and seed a
client component without passing it"** — fixed five boards, and stopped. Re-running that exact
predicate on 2026-09-02 returned **10 candidates: 4 real, 6 cleared.**

| board | the sentence a failed read published | why it stood |
|---|---|---|
| `cross-collection` | **"No wallets found."** AND **"No overlap data."** | effect returns early while `sort` is the default `"moments"` — **no mount refetch** |
| `parallel-premiums` | "No parallels match these filters." | effect returns early on `firstRender` |
| `rookie-board` | "No rookie editions match those filters." | `const rows = initialRows` — **no state and no effect at all** |
| `top-sales` | "No sales match those filters." | its own header: *"the default view never refetches on mount"* |

⚠ **All four already rendered `<DegradedDataNotice …>` from the very `ok` they then dropped** — the
same finding as the first five, which is why the banner is recorded there as not being a fix.

⭐ **THREE OF THE FOUR BLAME THE FILTERS, and that is a distinct and worse sub-class than "there are
none".** "No sales match those filters" invites the reader to widen filters that were never the
problem — the actionable-harm test the canon applies to a false claim about the reader's own account,
pointed at their query instead. A board that says *"nothing matched"* is not obviously wrong to a
reader; a board that says *"your filters matched nothing"* tells them where to look, and it is lying
about where.

⚠ **`parallel-premiums` is the one worth studying: it already had the right sentence.** Its client
renders *"Couldn't load these filters just now — this says nothing about which parallels match."* for
its OWN refetch failure, and initialised that state to `false` unconditionally. **The concept was
present, the seed was not** — so a grep for "does this board handle a failed read?" answers yes. The
question that finds it is the predicate above, asked of the PAGE.

⭐ **THE DENOMINATOR, because a sweep that does not state one is not repeatable.** The predicate was
run over **216 server components** under `app/**` — every `.tsx` that is not `"use client"`, not just
`page.tsx`, which is what catches the layout- and section-level seeds the 08-23 pair
(`FmvHistoryChart`, the team page's editions grid) lived in. After the four fixes the candidate list
is **9**, every one of them cleared below.

**The cleared, with the reason each is not an instance** (recorded so the next sweep does not
re-open them): `market-pulse`, and the `EditionsGridPaginated` seeds on the pack-dist, player and
series pages — those pages **throw** on the detail read, so an empty seed cannot come from a failure;
`profile/[username]`, whose client renders `—` and omits the wallet line rather than concluding
anything; `pack-sniper`'s collection twin, whose `initialDeals={[]}` is a literal, not a read;
`edition/[slug]`, which already passes `salesOk` and `offersOk`; the team page, which gates the whole
roster grid behind `playersOk ?` and self-hides the sets section rather than claiming it is empty;
and `market-pulse`, whose client has **no empty branch at all** — it maps its rows and asserts
nothing, so zero rows produce zero sentences.

⚠ **Two sibling layers were swept in the same pass and are CLEAN** — recorded because a negative
result is only useful if its method is written down. **Layer 1** (`app/api/public/**`, 37 routes):
the 7 without `apiErrorResponse`/`boardUnavailable` are 3 media proxies, a logger, a write, and two
that hand-roll an honest `{ error }` with the real status on purpose. **Layer 4** (OG cards, 29
`app/api/og/insights/**`): the 13 without `boardEmptyCopy` fall back to generic product copy
("Volume, sales, buyers and sellers across 24h / 7d / 30d — free.") or a progress line ("Scoring the
live drops…") or `—`, none of which is a claim about the data.

🚨 **A SECOND PANEL inside one of the four, and it was found by reading the DEPLOYED HTML rather
than the component.** `rookie-board` has a **burn view** over the same `initialRows`, so the first
fix left *"No burned rookie editions match those filters."* still blaming the filters on a failed
seed. **"Fix per PANEL, not per page" applies INSIDE a single client, not only across pages** — and
the thing that surfaced it was verifying the deploy, not re-reading the diff. ⚠ It is pinned at
SOURCE level and that limit is stated in the test: the burn view sits behind a client
`useState<ViewMode>("board")` toggle, so it is absent from SSR entirely and `renderToString` cannot
reach it.

**Pinned in `__tests__/insights-seeded-boards-do-not-conclude-from-a-failed-seed.tsx`** — SSR
(`renderToString`), because a mount effect would correct the state before jsdom looked; each failure
case asserts the **absence** of the false claim and is paired with a no-change control asserting the
genuinely-empty board still says its original sentence. Mutation-tested: unwrapping any one empty
state, or dropping `initialFailed` from any one page, reds exactly one assertion.

## The CACHING amplifier (2026-08-24) — ISR bakes a failed read into the whole `revalidate` window

⭐ **Found BY a fix, not by a search.** Minutes after the fifth-layer honesty fix deployed (`34d8ff78`),
`/insights/pack-drops` rendered **"Pack drops couldn't be loaded — refresh to try again."** in production.
Before that deploy the same state rendered **"No live re-pack drops to score right now…"** — so the
degradation was **already happening and was invisible, disguised as a quiet market.** ➡ **An honesty fix's
first job is to make the real problem findable, and it did that within minutes.**

⚠ **THE FIRST HYPOTHESIS WAS WRONG, OFF ONE SAMPLE.** The route reported `elapsed_ms: 11529` on the first
call and **8 s is `BOARD_LIVE_TIMEOUT_MS`**, so the tidy conclusion was *"this page is permanently
degraded."* Five more samples: **4,286 · 1,140 · 1,187 · 1,293 · 1,192 ms.** Warm, the read is ~1.2 s —
**six times under budget**; the 11.5 s was the COLD path (`source: vaultopolis_public_api + rpc_fmv`, an
EXTERNAL API, so the cold cost is upstream, not the DB). ➡ **A directional claim needs a distribution, not
a snapshot** — the one-instant read would have sent someone to raise a timeout for a query that is fine
5 times out of 6.

**What is actually true, and why it is a member of this canon rather than a perf item:**

1. A cold regeneration that exceeds the budget **fails the page's read**, and `export const revalidate = 900`
   then **serves that failure for up to 15 minutes.** Observed live: `x-vercel-cache: HIT`, `age: 158`,
   degraded copy, while the API answered in 1.2 s throughout.
2. 🚨 **`pack-drops` HAS NO STALE SNAPSHOT.** `BOARD_LIVE_TIMEOUT_MS`'s own comment justifies the budget as
   *"precisely when a stale-but-complete snapshot is the better answer"* — but this page calls
   `fetchBoardForPage("Pack drops", [], …)`, i.e. **the fallback is `[]`.** The budget's stated rationale
   does not hold for this caller. **Enumerate which other boards pass an empty fallback rather than a
   snapshot before touching the constant.**
3. **The blast radius is the page's whole purpose** — it exists to put the scored drops into the raw server
   HTML so the unique content is crawlable. A cold-miss window serves a crawler a page with no drops on it.

⚠ **IT SELF-HEALS ON THE FIRST WARM REVALIDATION, WHICH MAKES IT EASY TO DECLARE FIXED BY ACCIDENT.** The
honest test is not *"is the page OK now"* but **"does a COLD regeneration still exceed the budget."**

⛔ **NOT FIXED, and three of the obvious remedies are wrong in ways worth naming:**

- ⛔ **"Raise `BOARD_LIVE_TIMEOUT_MS`"** — it is **shared by every insights board** and was created
  deliberately (first-mint, 2026-08-12) so a throttled DB falls back rather than blocking a page or a build.
  Raising it globally trades every board's worst case for this board's rare one.
- ⛔ **"Just retry"** — the abandoned query **keeps running server-side** (supabase-js has no cancel; the
  module says so). A retry adds load during the exact window the budget exists to protect.
- ⛔ **"Lower `revalidate`"** — that increases how often the cold path is HIT, not how often it succeeds.
- ✅ **The two plausible ones, both Trevor's call:** a **per-caller budget** (the precedent exists —
  `SET_DETAIL_TIMEOUT_MS` on `/analytics/sets`), and/or **a real stale snapshot** so the fallback matches
  the rationale the shared budget is written against.

Filing (every number is a dated sample — re-run the six-sample distribution before quoting ~1.2 s):
`docs/overnight/inbox/2026-08-24T1441Z-a-cold-isr-regeneration-can-bake-a-failed-read-into-15-minutes-of-cached-html.md`.

## A THIRD supabase-js shape: a DISCARDED WRITE RESULT on a telemetry insert (2026-08-24)

CLAUDE.md names two fabricated-number shapes — `?? 0` on a count and `|| 1` as a divide-guard — both powered by the same engine: **supabase-js RETURNS errors rather than throwing.** Here is the third, and it fabricates an ABSENCE rather than a number:

```ts
await supabase.from("pipeline_runs").insert({ … })   // result discarded
```

**Nothing throws, so `try/catch` is no defence and the function reports success.** On a **telemetry** write the consequence is specific and nasty:

> insert fails → **no `pipeline_runs` row** → every arm keyed on `pipeline_runs` reports **`cron_silent`** → which reads as **"the scheduler stopped"**.

⚠ **The pipeline becomes indistinguishable from one that never ran** — and this repo has arms that key on exactly that (`detect_stalled_pipelines`, `get_pipeline_alerts`), on a table already documented as a null-instrument in other ways (`rows_written = 0` has three incompatible meanings).

**Swept 2026-08-24 across `supabase/functions/**/*.ts`: 5 INSERT sites, 3 discard the error** (`backfill-pack-opens-api`, `ingest-allday-pack-opens`, `ingest-topshot-pack-opens-history`) and **2 check and log it** (`hybrid-custody-backfill`, `hybrid-custody-events`). ⓘ **Those two are the positive control — the correct shape is already in this tree.** Held by `__tests__/edge-fn-pipeline-run-inserts-check-their-error.test.ts` as a **down-only ratchet at 3**, because the three cannot be fixed without an edge deploy and a ban at zero would sit permanently red.

⛔ **AND A DISCIPLINE NOTE THAT COST ME AN HOUR: this defect is REAL and was NOT the cause of the outage I found it during.** I was chasing `allday-pack-opens-backfill`'s silence, found this, and it looked like the answer. It is not — **the identical call writes 46 `allday-pack-opens-forward` rows a day.** ➡ **A defect that is real and is not the cause of the thing you are investigating must be filed separately, never reported as the cause.** Reporting it would have closed a live investigation on a true statement about the wrong thing.

⚠ **The detector for this was WRONG TWICE and its own fixtures caught both** — it walked vendored `node_modules` (1,756 files instead of ~40), and its statement-boundary heuristic cut at the last brace, **severing the `{ error }` destructuring it was looking for** so that every site classified as unchecked, including the CHECKED fixture. ➡ **Prove a detector in BOTH directions; a detector that never fires is as green as one that finds nothing.**

## The SIXTH shape (2026-08-25): `Array.isArray(data) ? data : []` — a coercion that turns an unreadable payload into a POSITIVE CLAIM

⛔ **`const rows = Array.isArray(data) ? data : []` is this repo's `?? 0` for list-shaped RPC reads.** Any non-array payload — a jsonb object, a scalar, a NULL jsonb — becomes an EMPTY list, and the caller's next line decides whether that is harmless or a fabricated fact. **8 sites fixed across 3 routes on 2026-08-25** (`ddb452a8`, `a3c99bf1`).

### ⭐ THE DISCRIMINATOR IS THE DURABLE PART — the expression is not the defect

The tree carries ~20 instances of this exact expression and **most are fine.** Do not sweep them all. Ask one question:

> **Does the coerced `[]` become a POSITIVE CLAIM, or just an empty render?**

| the next line does… | severity | example |
|---|---|---|
| `passed = rows.length === 0` | 🚨 **guard FAILS OPEN** — a shape it cannot read *passes* the check | the 4 `check_*` guards in `smoke-test` |
| `if (hot.length === 0) return` on an alert | 🚨 **worst — output is SILENCE**, and `p_ok` stays true | `check-alerts` / `get_pipeline_alerts` |
| `status = rows.length ? "warn" : "ok"` | 🚨 **fabricates a health SENTENCE** about things it never read | sentinel `Pipeline Silence` |
| renders an empty list / returns `{rows: []}` | ⓘ **usually fine** — an empty renders as empty and is visible | `market-pulse-board`, `pack-ev-history` |
| drives a work queue (`for (const x of rows)`) | ⓘ **low** — the tick no-ops and the next one retries | `resolve-wallet-usernames` |

### ⚠ STEP ONE IS `pg_proc`, NOT THE CALLER

**PostgREST's payload depends on the function's return type, and this DB mixes both in a single route:**

- `proretset = true` (`RETURNS TABLE …`) → PostgREST **always** sends a JSON array → the ternary is **dead code**, leave it alone.
- `proretset = false` (`RETURNS jsonb`) → the payload is whatever the jsonb is → the ternary is **load-bearing**.

`smoke-test` calls two SETOF guards (`check_public_security_invariants`, `check_anon_write_surface`) and three scalar-jsonb ones (`check_secdef_anon_execute_violations`, `check_cursor_stall_threshold_drift`, `detect_stalled_pipelines`). **Classify before editing.**

### ⚠ MEASURE BEFORE YOU ALARM — all eight were PROSPECTIVE, and saying so is the point

Every one of the five RPCs returns a JSON array **today**, and each COALESCEs its own NULL (`coalesce(jsonb_agg(…), '[]'::jsonb)`; `coalesce(core(),'[]') || coalesce(…,'[]')`). **Nothing was mis-reporting; no guard was silently green.** The fix is hardening, and the ledger and commits say so rather than claiming a save. What makes it worth shipping anyway: **both shapes are already live in one route**, so converting a scalar-jsonb guard to the object shape a sibling uses would silence it with no test going red.

⭐ **The shapes were verified by READING `prosrc`, deliberately not by calling the functions** — `get_pipeline_alerts_core()` is precisely what times out during a disk-IO spell, and one was in progress. **Choose a measurement method that does not add load to the thing being measured.**

### The fix, and the test that proves it

`if (!Array.isArray(data)) return couldNotRun(meta, data)` — handled exactly as `error` already was. **Never `soft`**: a shape change is not transient and a retry cannot fix it. ⚠ **Report the TYPE only, never the payload** — these guards read privilege catalogues, and echoing a body puts catalogue rows in a Sentry title on the one path nobody rehearses.

⚠ **Pin the PROPERTY across BOTH return shapes and at least three payloads (object / null / scalar)**, or a fix that handles one passes. ⚠ **Assert the ABSENCE of the false claim** (`not.toContain("All watchlisted pipelines running")`), not the presence of an error string — the pre-fix code produced **no error string at all**, so any assertion about wording passes against the defect. ⚠ **Ship a both-directions control** (*an empty array is an honest zero*), which stays green in both worlds by design; without it, "treat every payload as unreadable" satisfies every regression while permanently warning on a healthy platform.

### ⓘ And a different defect found while reading the same file — ZERO INSPECTED IS NOT A PASS

Sentinel's `Sales Ingest by Collection` starts `worst = "ok"` and only moves on a breach, so an **empty** result fell through to `status: "ok"` with an **empty detail string** — a green check that examined nothing. **`value` already carried the cardinality; STATUS is what a reader and the alerting key on**, so the count now moves the status and the healthy branch states how many it inspected. *"0 breaches in 12 collections"* and *"0 breaches in 0 collections"* rendered identically before.

---

## The SEVENTH shape (2026-08-25): a PARTIAL SWEEP that PURGES — the honesty defect whose output is a DELETE

The class this file catalogues is *a failed read rendered as a fact*. **The five listing-cache routes hold its
most expensive variant: the "fact" is not rendered to a reader at all — it is written back as a deletion.**

**The shape.** Each route sweeps a paged upstream (Flowty / the collection proxies) into `cached_listings`,
then purges every row older than the function-top `startedAt` — i.e. *"anything I did not just see is gone
from the market."* That statement is only true **if the sweep was complete.** Every one of the five had a
page-level error branch (`break`, `continue`, or a caught fetch) that ended the sweep early **and then ran
the purge anyway**, so an upstream outage mid-sweep did not degrade the cache — it **emptied** it.

⚠ **The guards that existed were the wrong shape, in an instructive way.** Three of the five gated the purge
on `stats.upserted > 0` — which reads like a safety check and is not one: a sweep that read page 1 and then
died on page 2 has `upserted > 0` and is still partial. **`upserted > 0` answers "did I write anything",
never "did I see everything".** `ufc-listing-cache` was the worst: it wiped unconditionally.

**The fix, uniform across all five:** carry completeness explicitly — `pageErrors` counted at every error
branch and `sweepComplete` set **only** at the three legitimate ends (empty page, past the last page,
page-cap reached) — and gate the purge on it. ⚠ **`app/api/listing-cache/route.ts` needed a signature change
to be able to express it at all:** `fetchFlowtyPage` returned a bare `any[]`, so *"the page was empty"* and
*"the page failed"* arrived as the same value — the fetcher now returns `{ nfts, failed }`. Its
degraded-response `reason` changed from `flowty_empty` (a claim about the market) to `flowty_unreadable`
(a claim about the read), which is the same correction this file records everywhere else.

⚠ **`ufc-listing-cache`'s gate is deliberately NOT also `rows.length > 0`.** A complete sweep that legitimately
returns zero listings SHOULD purge — that is the cache doing its job. Conflating the two is how the
`upserted > 0` misfire got written in the first place: **gate on COMPLETENESS, never on VOLUME.**

⚠ **Four pinned tests asserted the old behaviour** and were **INVERTED, not deleted** (the standing rule), each
paired with a no-change control proving the complete-sweep path still purges. One fixture bug surfaced doing
it: the Golazos `proxyStub` returned **HTTP 500** for any offset past its fixture, so *every* test in that file
was exercising the error path by accident and the "purge happens" arm was vacuous. Past-the-fixture offsets
now return `200 {nfts: []}`, with `pageErrorAtOffset` for deliberate injection. **A stub whose default is an
ERROR makes every happy-path assertion in the file a lie.**

## The EIGHTH shape (2026-08-26): a GUARDED `setState` publishes the INITIALISER as a measurement

Three live instances in one night, on `/dashboard` and the profile Achievements card. No coercion, no
`?? 0`, no `|| 1` — nothing that any existing grep or ratchet matches. The shape is simply:

```ts
if (res.ok) { setRows(await res.json()) }        // /dashboard trophy slabs
if (!d?.achievements) return                      // AchievementsCard, inside .then()
```

**On failure the setter never runs, so the state keeps the value it was declared with — and THAT value is
what renders.** `useState([])` / `useState({})` / `useState([null,null,null,null,null,null])` were written as
"nothing yet", and the render layer reads them as "nothing, measured". The declaration is a hundred lines
away from the branch, which is why this reads as correct in review.

⭐ **The tell is not an expression, it is an ABSENCE: a `set*` call inside a conditional or after an early
return, with no `else`.** Grepping for the fixed shapes cannot find it. Ask instead: *if this read fails,
what value does the component render — and who chose it?*

**What made each one a defect rather than a harmless understatement was the COPY the initialiser reached:**

| surface | initialiser | what it rendered on a failed read |
|---|---|---|
| `/dashboard` trophy case | `[null × 6]` | **"Pin a moment to your trophy case"** — to an owner with six pinned |
| `/dashboard` Friend Activity | `[]` | **"Follow other collectors … hit + FOLLOW"** — the `/my-teams` incident verbatim |
| `AchievementsCard` | `{}` | **"0 / 7"** and every badge locked — a fabricated number about their own account |

⚠ **All three are the WORST sub-class**: a false claim about the reader's OWN account, and **actionable** —
each tells someone to redo work they have already done.

⚠ **THE TROPHY-CASE PANEL WAS ALREADY HALF FIXED, WHICH IS THE REUSABLE WARNING.** `refresh()` gates the
HERO fetch on `slabsRes.ok` and carries a comment naming this exact incident — but the render fallback still
landed on `<EmptyHeroState>`. **A panel with one honest branch is not an honest panel**; the fix has to
follow the value all the way to what renders, not stop at the read that produced it.

⚠ **The safe siblings are worth knowing so the sweep does not become noise.** In the same pass,
`PublicAchievements`, `CollectionRecentSales` and the `TeamSets` parent all leave state at an empty
initialiser too — and all three **omit their section** (`return null`, or `{x.length > 0 && …}`). An omission
understates and is the safe direction. **The initialiser is only a defect when something renders a sentence
about it.**

⭐ **Also fixed in the same file, and it is a distinct member of the class: a CONFIRMATION that reports the
passage of time.** `AchievementsCard`'s Refresh swallowed its POST result and ran `setUpdated(true)`
unconditionally, so a failed recompute still told the collector their achievements had just refreshed. It is
**unfalsifiable by construction** — the re-read that follows succeeds either way and simply returns the OLD
data, so the UI looks exactly the same whether the recompute worked or not. Derive the confirmation from the
WORK (`setUpdated(recomputed)`), never from reaching the end of the chain.

## Three RE-RUNNABLE sweeps for the eighth shape (2026-08-26), and exactly what each can and cannot see

The eighth shape has no expression to grep, so the work was in building detectors. All three are cheap,
were run over the live tree, and **their blast radii differ in ways worth writing down** — each is blind to
what the others catch.

### Sweep 1 — a guarded setter with no failure state, reaching an empty CLAIM

Client components only. Flag a file that (a) guards a setter on a read's success or early-returns inside a
`.then`, (b) has **no** failure state, and (c) renders a sentence about emptiness. Condition (c) is what
keeps it useful: a file that omits its section understates, which is safe.

**200 client components → 4 candidates → 1 real.** The three false positives are the calibration evidence:
`DashboardAlertsClient` gates on `!err` (the filter looked for `setError` and missed `setErr`),
`ProfileClient` throws on `!r.ok`, `FollowButton` documents the rule in a comment. **Three of four were
already right**, which is what a healthy sweep looks like.

The real one: **`PlayersGridPaginated`'s `catch { setExhausted(true) }`** — a failed page marking the list
COMPLETE, so a truncated roster rendered identically to a full one. ⚠ **Its sibling
`EditionsGridPaginated` had been fixed long before and still carries the comment *"THIS USED TO
`setExhausted(true)`"***. One copy fixed, the other never grepped for. Now a **ban at population zero**:
`__tests__/catch-blocks-do-not-assert-completeness.test.ts`.

### Sweep 2 — a TEST that pins the defect

Two variants, and **the first one I ran was too narrow, which is the lesson.**

- **Numeric variant** (a failure mock + `getByText("…0…")`): **2,940 `it()` blocks / 247 files → clean**,
  once narrowed to component renders and PRESENCE only. ⚠ A first cut read **41** because it could not tell
  `getByText("0")` (the defect) from `queryByText("0").toBeNull()` (the fix), and flagged every ROUTE test
  correctly asserting `ok:false`.
- ⛔ **That numeric sweep is BLIND to the affordance variant, and I stated its result too broadly before
  noticing.** An **affordance** sweep (failure mock + an absence assertion naming a button) flags **10**, of
  which 8 are legitimate controls asserting an ERROR message is absent. The other two were real, and one was
  **provably blind**: `component-EditionsGridPaginated`'s `it("marks exhausted on a fetch error…")` still
  passed after re-introducing the defect — **11/11 green** — because the button's label changes to "Retry",
  so `queryByRole(name: /Load 2 more/)` is null under the fix AND the defect.

⭐ **Asserting that an affordance DISAPPEARED is almost always the wrong assertion.** Assert what the reader
can now SEE and DO.

### Sweep 3 — a file that KNOWS the idiom and applied it to one field only

The highest-signal of the three. Flag a file using the honest `X.error ? null : …` on at least one field
**and** `Y.data ?? []` on a sibling. Such a file demonstrably knows the trap.

**1,152 files → 3 hits, 0 new defects.** `/api/rewards/summary` was the live one (fixed: `redemptions` was
coerced while `referralCount` three lines below carried the honest idiom **and a comment explaining the exact
trap**). `app/api/badges/route.ts` throws on `dataResult.error` first — a false positive. `lib/pinnacle/
moment-detail.ts` is a **documented deliberate decision**: its own comment says the other reads degrade to an
omitted section or an em-dash, "the safe direction — so this is the one that needed a flag."

⭐ **The reusable form: search for INCONSISTENCY WITHIN A FILE, not for the bad expression.** Code that fixed
the trap once and missed a sibling is both the likeliest defect and the cheapest to confirm — the evidence is
already written in the file, usually a few lines away.

### OG cards: a slow FIRST fetch is a broken preview (2026-11-16)

**An unfurl is judged on its first fetch, and that fetch is usually cold.** iMessage, WhatsApp and X give up on a
preview image after a few seconds and show a bare link, so a card that renders in 6 s is broken, however good it looks.
Measured live 2026-11-16: the default card took **6.1 s** and the profile card **6.5 s** on a cold EDGE isolate, against
0.25–0.7 s warm. On edge, `lib/og/brand-fonts` fetches both fonts over HTTP from our own origin on every cold isolate;
on Node it reads them off the function's disk (`outputFileTracingIncludes` for `/api/og/**/*` in next.config.ts).

- **No OG card runs on edge any more** (`071b566`, `e61e22b`). A new card should be Node. Check with
  `grep -rn 'runtime = "edge"' app/api/og`, which should print nothing. The old /share note about a Node 500 was the
  `opengraph-image` FILE CONVENTION, not route handlers.
- **A card that reads no request data should be PRERENDERED, not cached.** `/api/og/default` is `force-static` +
  `revalidate = 3600`, with the logo read from disk as a data URI. `next build` prints `○ /api/og/default 1h 1y`.
  A cache header alone still leaves one cold render per deploy, and another after every quiet day.
- **Measure cold, not warm.** Add a throwaway query param (`?cb=<random>`) to force a MISS. The first sample after a
  quiet period is the one that matters: later samples land on a warm isolate and read 3–10× faster.
- **Unfurl caches key on the URL.** After a visible change to the root card, bump `ROOT_OG_IMAGE` (`?v=N`, lib/seo.ts).
- **The root description is capped at 155 chars** (`ROOT_DESCRIPTION_MAX`; guard `seo-root-description-fits-an-unfurl`).
  It is registry-driven, so publishing a collection lengthens it. When the guard reds, shorten the lead-in: never drop a
  collection name.

### Sweep 4 — the OG CARD layer (layer 4 of the honesty table), and it is CLEAN

**44 OG route files · 22 render a NUMBER · 0 defects.** All 22 either use `boardEmptyCopy`, carry a failure
state, or **guard the zero so it can never display.** Worth recording because a passing audit is the kind
nobody writes down and someone later re-runs — and because the sweep was **wrong twice** before it was right.

⚠ **Correction 1 — a failure state is a PROPERTY, not a VOCABULARY.** The first predicate looked for the
words `failed|unavailable|fetched` and flagged **8**. It had missed the `ok` FLAG, which is how the two
most-shared cards do it: `og/profile` returns `{ rows: [], ok: false }`, and `og/trophy-case` calls
`renderFallback(...)` on `!result.ok`. Grepping for a house style finds the files written in that style.

⚠⚠ **Correction 2 — a `?? 0` that NEVER RENDERS is not a defect.** The second cut flagged 2, and both were
still false. `app/api/og/insights/panini-squeeze/route.tsx` genuinely contains `editions = agg.count ?? 0` —
the documented fabricated-count shape, in shipped source — but the render is:

```tsx
{editions ? `${editions.toLocaleString("en-US")} editions · ${usd(sealed)} still sealed in packs`
          : "2026 Prizm World Cup Soccer — still-in-packs supply + FMV"}
```

**Zero is falsy, so the failed read falls through to a generic tagline and the fabricated number never
reaches a pixel.** `candy-mlb` guards identically on `priced > 0`.

⭐ **This is the `client-failure-collapses-to-empty-ratchet` header proved in the field: *"the method that
keeps working is sweeping the empty-state COPY, not the fetch code."*** A fetch-shape grep cannot decide this
class in either direction — it misses defects whose shape is an absence (the eighth), and it accuses code
whose shape is present but unrendered. **Follow the value to the pixel.**

ⓘ Both surviving candidates were also the two `is_active=false` pre-launch collections (Candy MLB, Panini) —
worth establishing *before* spending a fix, since even a real defect there reaches almost nobody.

---

## The ALERT sub-class, made falsifiable (2026-08-29/30)

The canon above names the alert as one of the worst sub-classes — *its output is silence, so the error
is unfalsifiable*. Two live instances, both fixed, and the fix is the same idea in both: **an error
that is not published is not an error anyone can act on.**

**Observed:** `pipeline-sentinel` run 33283636751 reported `"notifications":["telegram-FAILED"]` on a
CRITICAL sweep — it had correctly found three dead Top Shot GraphQL pipelines and could not tell
anyone. The reason went to `console.error` only, so a revoked token, a non-2xx and a thrown fetch were
indistinguishable from outside.

⚠ **The second half is the one that generalises: an unconfigured channel produced NO ENTRY AT ALL.**
Both push sites sat inside `if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID)`, so a channel that could not
deliver was silent, and **absence reads identically to "no notification was needed"**. Whenever a
capability is gated on config, ask what the ABSENCE renders as. It now says
`telegram-FAILED:not_configured`.

**The helpers:**

| what | where |
|---|---|
| scrub a secret out of anything about to be published | `lib/redact-secrets.ts` → `redactSecrets()` |
| a synchronous cron route's terminal `pipeline_runs` row | `lib/pipeline/terminal-run.ts` → `logTerminalRun()` |
| an `after()` route's pre-work marker | `lib/pipeline/heartbeat.ts` → `writeInvocationHeartbeat()` |

🚨 **`redactSecrets` is not decorative — the Telegram bot token is IN THE URL PATH**
(`/bot<TOKEN>/sendMessage`), so publishing a thrown fetch's message writes a live credential into
`pipeline_runs.extra` and the route's JSON response. It scrubs **by value AND by shape**, because the
value arm cannot cover a rotated token and the shape arm cannot cover a value outside those shapes.

⚠ **Fixed in BOTH copies.** `lib/ops-alert.ts` is the copy-paste sibling (it backs
`stale-fmv-monitor` and `data-integrity`); its `OpsAlertResult` gained `telegramReason`/`emailReason`
**additively**, so the booleans keep their exact meaning and no caller breaks. This is the standing
rule in action: **when you find one, grep for the EXPRESSION, not the file.**

⚠ **Four existing tests were UPDATED, NOT DELETED, and three were STRENGTHENED.** They pinned
spellings — `toContain("telegram-FAILED")`, `toEqual` on the whole result object — which red on an
honest addition. They now match the `…-FAILED` **prefix** (the property any reader keys on) *and*
assert the reason is present, which is the improvement.

---

## The NINTH shape (2026-09-02): the failed read arrives from OUTSIDE, as an upstream **HTTP 200** — and the fix is a FLOOR, not an error branch

Every shape above is ours: our code turns a failed read into a claim. This one is the same defect with
the failure originating at an **upstream that reports success for data it cannot serve**, which is
worse in one specific way — **there is no error to branch on, anywhere, at any layer.**

**The instance.** `sales-counterparty-backfill` walks `sales` newest-first, decoding each tx via
`rest-mainnet.onflow.org` to recover the seller. Past Flow's prune horizon that endpoint does **not**
404. It answers:

```
HTTP 200  { "block_id": "", "execution": "Pending", "status": "", "events": [] }
```

`res.ok` is true, there is no `Withdraw` event, so the worker records an ordinary miss and advances the
cursor — **exactly what it does for a throttled request.** Result: **288 runs a day, all `ok`, ~9.2 h of
runtime, ZERO rows recovered**, and every fleet instrument reading *idle* rather than *blind*.
`rows_written` was **honestly** 0.

⭐ **THE DISCRIMINATOR IS THE BODY, NOT THE STATUS.** `execution !== "Success"`, or zero events on a
transaction that certainly had some. **A probe that reads only the HTTP status can never find a prune
horizon, however far back it goes** — which is how a recorded memory came to state that this endpoint
*"has no spork wall"* on the evidence that it answered 200 back to 2024-12-31.

⭐ **AND THE STRUCTURAL FIX IS A FLOOR, NOT AN ERROR BRANCH.** A cursored newest-first walk terminates
only by running out of data, so without a **lower bound** it walks off the edge of what its upstream can
serve and keeps going, at full cost, reporting success. **A cursored backfill needs a FLOOR, not just a
cursor.** Shipped as `sales_counterparty_backfill_state.floor_sold_at` — deliberately DATA rather than a
literal inside the function, so it can be raised when an upstream prunes further without a migration,
with a `COALESCE` in the function so it cannot be NULLed back into an unbounded walk.

⚠ **TWO MEASUREMENT LESSONS, and the second overturned a filed number.**

1. **The cursor is not a decodability timestamp.** `deep-audit-register` R70 put the boundary at
   `2023-11-08T14:39Z`, read from `cursor_sold_at`. But the cursor advances past rows that were
   **missed**, so it runs ahead of the last row actually converted. Read the **rows written** instead:
   the last productive hour recovered down to `sold_at 2023-11-08 19:41:13Z` and no further — five hours
   from where the cursor said.
2. **Bracket a boundary against a gap in your OWN data.** 24 probes put the last `Pending` row at
   `2023-11-08 15:58:12Z` and the first `Success` at `18:51:39Z`, and `sales` holds **no row between
   them** — so a floor anywhere inside that gap partitions the population *exactly*, and the choice
   stops being a judgement call about margin.

⚠ **A floor is a property of the ENDPOINT, not of the chain.** 2,339 rows below this one — back to
2021-07-31 — were recovered by a different path on a single day in 2026-07. Do not let "unreachable"
harden into "does not exist": name the endpoint in the claim.

### ⛔ AND THE SAME NIGHT, THE FIX'S OWN SIZING WAS THE NINTH SHAPE POINTED AT ME

The floor above was shipped with the headline *"450,987 rows above it are still recoverable."* **That
number counts rows whose TRANSACTION IS REACHABLE. It says nothing about whether a seller exists in the
transaction to be decoded** — which is the only thing the pipeline does. It is the circular sizing this
canon already records from fmv-recalc (*"I sized a backlog using the very predicate that was defining
it wrongly"*), committed by the next session, in a different pipeline, hours after reading it.

**It surfaced by watching the SECOND tick.** The first recovered 109 of 120 and would have been quoted
happily. The next six recovered **0 of 720**, all `allday_studio_history_v1` — whose rows carry the
`NFTStorefrontV2.ListingAvailable` transaction, not the transfer. 21 of 21 hash-bucket-sampled txs
(two bucket moduli, so not one physical page) came back `Success` with **zero Withdraw events and one
ListingAvailable**, against a 3-of-3 positive control on `onchain` rows. A listing moves no NFT.
Corrected: **reachable 450,987 · decodable ≈ 42,569 (9.4%)**.

⭐ **Two rules, and the second is the cheap one.** *Reachable* and *convertible* are different
populations, and a floor or predicate tells you only the first — **size a backlog by SAMPLING THE
CONVERSION, never by counting what survives the filter.** And **watch the second tick**: the first tick
after a fix is the one most likely to flatter it.

---

## THE TENTH SHAPE (2026-09-01): the discarded read error whose landing place is a RETIREMENT path

Every entry above is about a failed read that gets *published* as a fact. This one is worse in a
specific way: the failed read is never shown to anyone, and instead **destroys the work it was reading
about**.

The shape is the plainest possible line, and there are **55 of it** in `app/`, `lib/` and `workers/`
as of 2026-09-01:

```ts
const { data } = await (supabaseAdmin as any).from("...").select("...").in("...", batch)
for (const row of data ?? []) { /* build a map */ }
```

`error` is destructured away. supabase-js **RETURNS** errors rather than throwing, so a failed read
yields `data: null` and the `?? []` turns it into *"this table has no row for any of these ids."*

⚠ **Most of the 55 are harmless — and that is exactly why this needs a discriminator rather than a
ban.** In an enrichment loop, an unread lookup means one un-enriched row and the next tick fixes it.
**Ask instead: WHERE DOES `not found` LAND?** Three landing places found in one sweep of the two
listing-retry drainers and their admin sibling:

| landing place | consequence of a failed read |
|---|---|
| `stillUnresolvedIds.push(id)` → `retry_count + 1` | **10 bumps retire the row permanently** at `RETRY_COUNT_CAP` |
| `UNRESOLVABLE_MARKER` + `resolved_at = now()` | **irreversible**, on the first occurrence |
| an enrichment map | harmless — retried next tick |

👉 **THE RULE: `?? []` is safe over a read whose miss is RE-TRIED, and unsafe over a read whose miss is
RECORDED.** At `*/15` with a cap of 10, a sustained read failure retires every queued row in **two and
a half hours**, and the only trace is `rows_skipped` going up — which looks like the pipeline working.

### Two siblings of the same shape, in the same files

1. **A failed WRITE that is nevertheless marked done.** `allday-listings-retry` upserted resolved rows
   into `cached_listings_v2` in batches, logged any error, carried on — and then marked **the whole of
   `resolvedIds`** `resolved_at`. A listing whose v2 row never landed had its failure row closed
   forever, and **nothing else re-derives it.** The fix indexes the id list by the same slice as the
   batch, so only rows whose write landed are marked.
2. **`x = list.length` after an error branch that only logs.** All three routes ended their
   resolved-mark with `if (error) console.log(...)` followed by an unconditional
   `resolved = resolvedIds.length`. **The mark IS the resolution**, so that published N rows resolved
   while all N stayed queued. In the admin route it answered the operator `{ok: true, resolved: true}`
   — the one signal that stops a human from looking again.

### And the null-instrument, one field over

`pinnacle-listings-retry` incremented `rowsWritten` only inside `if (uuid)` — the RARE branch. Pinnacle
editions live in `pinnacle_editions`, which has no `editions` UUID to write, so a tick that resolved a
full batch still reported `rows_written: 0`. Over 30 days: **2,704 runs · 92,164 found · 0 written**, on
a pipeline doing its job — which puts it in every zero-yield sweep forever and trains the reader to
ignore it. `rows_written` now counts the resolutions; the rare backfill is reported separately as
`extra.edition_id_backfilled`.

⭐ **How the tests pin all of it: as an ABSENCE of the destructive act.** Not *"an error was logged"* —
the fixture row sits at `retry_count: 9`, one bump from retirement, and the assertion is that
`listing_resolution_failures` received **zero** UPDATEs. Each of the twelve was mutation-checked by
reverting the route and confirming it reds.

### The sweep that followed, and the DISCRIMINATOR it produced

The line shape above appears **25 times** across `app/`, `lib/` and `workers/` (55 occurrences). Most are
harmless. Crossing that list against files that also contain a retirement expression
(`retry_count` · `RETRY_COUNT_CAP` · `resolved_at` · `UNRESOLVABLE`) narrowed it to **five more files**,
and READING each — the grep is the shortlist, never the finding — gave four distinct landing places:

| route | what a failed read produced |
|---|---|
| `topshot-offers-indexer` | every offer fell to `if (!editionId) { unresolved++; continue }`, **zero rows written, and the cursor advanced anyway** — nothing revisits a block below the cursor, so the offers are **permanently lost** under an `ok: true` run with a plausible `unresolved` count |
| `cron/allday-resolve-unmapped` | `existing` empty ⇒ **every** resolved edition counted "missing" ⇒ one on-chain `getEditionData` **per id**, each with a delay, then a mass upsert back over rows that were already there — a Cadence storm big enough to blow the route's own `maxDuration` |
| `allday-listings-indexer` | every listing of the tick queued into `listing_resolution_failures`, which the retry drainer then works with real Cadence borrows and a finite retry budget, for rows that were never unresolvable |
| `cron/pinnacle-trades-indexer` | every trade row written with `edition_id: null` — indistinguishable from an uncataloged Pin and **never corrected**, because the upsert is `ignoreDuplicates: true` |

👉 **The fix is the same one line in all four** (`if (error) throw …`), and in three of them it lands on
machinery the route ALREADY documents: an aborted tick leaves the cursor where it was and logs
`ok = false`. **One cycle, nothing lost.**

⭐ **The fifth was deliberately LEFT ALONE, and saying so is the point.**
`wallet-backfill`'s `seeded_wallets.last_refreshed_at` read discards its error too — and there a NaN
sends the wallet down the **full-walk** path: more work, never less, never a wrong answer. It now
carries a comment saying it is deliberate, so the next sweep does not re-derive it. **A rule that cannot
name its own exceptions gets applied mechanically until someone breaks something with it.**

### The largest instance, and the counter-example that keeps the rule honest

`app/api/sales-indexer/route.ts` (pipeline `topshot-sales-indexer`, 230 runs / 72 h, 1,585 rows,
0 failures) carried **ten** of the shape — found by the ratchet, an hour after the ratchet shipped.

Its landing is the worst of the set. Every map-building read feeds the resolution ladder
(`wallet_moments_cache` → `moments` → GQL), so a failed read reads as *"none of these nfts are known"*:
every event falls to **`unresolvedIds.push(nftId); continue`** — **never written to `sales`, never
parked in `unmapped_sales`** — and Step 7 advances the cursor regardless. The run logs `ok: true` with
an `unresolved_count` indistinguishable from an ordinary catalogue gap.

⭐ **Two of the ten were not on the drop path at all**, and they are the ones a quick read would have
skipped: `edIdToExt` and `baseKeyToId` **BUILD** Step 4e's unconfirmed-parallel guard. An unread table
leaves both maps empty, the guard silently does nothing, and the mis-attribution it exists to catch goes
straight into `sales`. 👉 **A read that builds a GUARD has the guard's blast radius, not its own.**

### ⛔ AND "THROW" IS NOT THE FIX FOR EVERY READ — two counter-examples, both deliberate

1. **Inside a per-item `try/catch`, a throw is a silent drop.** The per-nft GQL reads in the same route
   sit inside a local catch that logs and continues. Throwing there would be caught locally and the nft
   dropped anyway — **trading a silent wrong path for a silent drop.** What actually had to be stopped
   was falling into the `ensure_topshot_edition_stub` branch on an UNREAD table, which **MINTS an
   edition** for one that already exists. So that read checks its error and refuses to stub.
2. **A read whose miss costs only extra work should fail OPEN.** `wallet-backfill`'s
   `seeded_wallets.last_refreshed_at` read discards its error and should: a NaN sends the wallet down
   the full-walk path — more work, never less, never a wrong answer.

👉 **Bind the error always; what you DO with it depends on where `not found` lands, and on whether a
throw actually reaches a handler that holds the line.**

---

## The tenth shape's population is **ZERO** (2026-09-02) — and the three landings that were worst

`consequential-read-binds-its-error-ratchet` went **61 → 51 → 47 → 28 → 0** in one night. What the
last two passes found is worth keeping, because each is a *landing* the earlier sweep had not named:

1. **A cursor READ whose failure REWINDS the walk.** The five `*-sales-history-backfill` routes walk
   BACKWARD, so `event_cursor.last_processed_block` is the LOWEST block already scanned. A discarded
   error left `ceiling` at `CEILING_INIT` — the TOP — and the tick then **upserted that high block
   back over the real cursor**. One blip discards the entire backward walk, silently, at `ok: true`,
   and nothing re-walks a range above a cursor. ⭐ **On a backward walker a failed read is not a
   pause, it is a rewind.**
2. **A cursor WRITE whose failure is LOGGED AS A MOVEMENT.** Twenty-one routes assigned `cursorAfter`
   straight after an `await …from("event_cursor").update(…)` whose result was thrown away.
   `cursor_before`/`cursor_after` is the only pair an operator can read to see a walk progressing, so
   the instrument for this whole class was itself publishing an unmeasured number. ⚠ **The read
   ratchet is structurally blind to it** — it matches `const { … } = await supabaseAdmin`, and a bare
   `await …update(…)` has nothing destructured. Its own ban now lives in
   `__tests__/event-cursor-writes-bind-their-error.test.ts`.
3. **A failed LOCAL read that routes work to an UPSTREAM whose answer RETIRES the row.** In
   `topshot-flowty-unmapped-drain`, a failed `wallet_moments_cache` / `nft_edition_map` / `editions`
   read makes the nft look unmapped, which sends it to on-chain `getMinted`; an HTTP-200 not-found
   there bumps `drain_attempts` toward `MAX_DRAIN_ATTEMPTS` and **retires the row permanently**.
   ⭐ **The landing can be two hops away** — the read's own branch looks harmless, and the retirement
   is written by a different subsystem reacting to what the failed read caused.

### ⚠ The fix is not always "throw" — `candy-sales-indexer`'s four each landed differently

- **high-water read** (`max(sold_at)`, the cursor): failure → `cursorBeforeMs = 0` → re-walk the whole
  feed against a bounded page budget. **Throw.**
- **editions lookup**, memoised in `edIdByKey`: one failure poisons every later sale on that key in
  the same sweep. **Throw.**
- **park-queue read**: failure reads as "nothing owed"; the drain does nothing and reports success.
  **Throw.**
- **the open-backlog COUNT** — `unresolved_open: unresolvedOpen ?? 0`, the fabricated-number shape
  verbatim. supabase-js resolves a failed count as `{count: null, error}`, so it published a
  **measured zero** on the one field an observer would use to watch that backlog grow. ⛔ **Do NOT
  throw here.** It runs after every write of the sweep, so failing the run to report a statistic
  discards real work. It reports `null` plus `unresolved_open_error`.

👉 **The decision is the same question as always — where does the failure LAND — applied per read, not
per file.** Three reads in one route can want three different answers, and one of them wanted the
opposite of the other three.


## Layer 1 with a VICTIM COUNT (2026-09-02): the Pack Sniper told four users to widen filters while All Day 403'd it

Every other instance in this file was found by audit. This one was found in `get_runtime_errors`, and
the log line names how many people got the wrong answer.

**The evidence.** 24h of Vercel runtime errors: `[sniper-feed] AD GQL FAILED: HTTP 403
<title>block</title>` — **4 occurrences, 4 users**. `/api/sniper-feed` is user-facing and on-demand,
not a pipeline (`pipeline_runs_daily` returns `[]` for `%sniper%`), so that is four collectors, not
four cron ticks.

**The shape.** `fetchAlldayGqlPage` returned `{ edges: [], endCursor: null, hasNextPage: false }` from
HTTP non-200, a GQL `errors[]` payload, a missing `searchMarketplaceEditions`, AND a thrown fetch. An
empty page is indistinguishable from "the marketplace has no matching editions", so the route answered
**200 with `deals: []`** and the board printed *"THE FLOOR IS QUIET — No deals match your filters. Try
widening your search."* under a **CLEAR FILTERS** button.

### ⚠ THE BUTTON IS PART OF THE CLAIM

The copy was the documented actionable sub-class — a false *diagnosis*, sending the reader to change a
filter that was never the cause. But the escape hatch beneath it said the same thing again in a form
that cannot be read as hedging: offering CLEAR FILTERS asserts that filters are why the board is blank.
**When you fix an empty-state's copy, fix its CALL TO ACTION in the same pass** — otherwise the surface
keeps making the claim in the one place a frustrated reader is most likely to click. It now offers
RETRY.

### The count was NINE, in one route

`ts_listings` (error + throw) · `get_editions_for_sniper` (no edition key ⇒ no FMV ⇒ the listing is
dropped downstream, so this is deal-bearing, not enrichment) · all four All Day GQL branches · the All
Day `fmv_current` map (error + throw — a listing with no FMV is EXCLUDED rather than priced off its own
ask) · `get_allday_sniper_deals` · `get_topshot_sniper_deals`.

### The fix's two transferable parts

- **A per-request sink threaded as an ARGUMENT**, never a module-level accumulator
  (`lib/sniper/source-failures.ts`). This route caches per-param inside a warm lambda, so a shared
  accumulator would publish one reader's outage in another reader's response. The unit suite pins that
  two sinks are independent, which is the case a plausible refactor breaks.
- **The response's `sourcesFailed: []` is the load-bearing state, not `degraded: true`.** Empty means
  we actually looked — the only condition under which any surface may say the floor is quiet. A field
  that is merely absent (a cached response predating the change) reads as NOT degraded, so the change
  cannot cry wolf on warm traffic; both directions carry a no-change control.

### ⛔ AN ALLOWLIST-SHAPED LOGGER MAKES A NEW CLIENT FIELD DEAD ON ARRIVAL

`/api/public/log/empty-sniper` — the empty-sniper diagnostic beacon — builds its logged payload as an
**explicit field allowlist**. Adding `degraded` / `sourcesFailed` to the client beacon would have
shipped a change that recorded **nothing**, with no error anywhere, while reading as instrumentation in
both the client diff and the test suite. The beacon exists precisely to separate "server returned
zero" from "fetch failed", and without these it could not see the third state that was actually
happening. ⚠ **Whenever you add a field to a beacon or telemetry payload, open the RECEIVER and check
whether it enumerates fields** — and pin the round trip, which is what the four new cases there do.

### And the cache is an amplifier at lambda scale too

A 25 s in-memory `getOrSetCache` TTL is small enough to feel harmless, and it is still the
ISR-caches-a-failed-read shape: without the `deleteCache` on a degraded build, one reader's 403 is
served to every reader of the same filter combination for the rest of the window. **Any cache in front
of a read that can fail needs a don't-cache-the-failure rule, however short the TTL.**

**Mutation-tested 11/11** on the `sink.note` sites. The first sweep left **2 survivors — both `catch`
arms** (`fetchTopShotPool`, the All Day FMV map build), reachable only by a THROW and not by
supabase-js's RETURNED `error`. ⚠ **supabase-js returning errors rather than throwing means the two
branches need two fixtures; a suite that only sets `{ error }` leaves every catch arm unpinned.**

## The SILENT-TRUNCATION sibling (2026-09-02): a read that SUCCEEDS and returns the wrong rows

Found an hour after the sniper-feed honesty fix above, in the same route, and it is the state that
fix cannot see.

Two reads in `/api/sniper-feed` had outgrown PostgREST's 1,000-row cap. Measured live:
`badge_editions` at Top Shot scope is **9,471 rows** and returned **1,000** (10.6%); `players` with a
jersey number is **1,317** and returned 1,000. Both were bare `.select()`s. **Nothing fails** — no
error, no short page — so `hasBadge` was false for ~89% of the editions that carry a badge.

### ⚠ THIS IS THE THIRD STATE, AND `sourcesFailed` IS BLIND TO IT

The canon's three states are: read failed · read ok + genuinely empty · **read ok + unrenderable**.
A per-source failure flag closes the first. It says nothing about a read that answered successfully
with a tenth of the rows. **Do not treat a degraded-source signal as coverage for truncation** — the
two need different instruments, and the truncated one has no runtime tell at all.

The sharpest consequence here was a CONTROL, not copy: ticking **Badges only** filtered against a
map missing ~89% of its entries, so the board went nearly empty *honestly*. A filter applied to a
truncated input claims a filter it did not really apply.

### ⭐ THE COMMENT WAS THE DEFECT

The read carried its own justification — *"Safe because badge_editions is a small table (hundreds of
rows)"* — plus a measured *"4,981 rows / 4,981 distinct"*. Both were true when written. A reader who
checks the justification finds a number and stops. **A row count in a comment is a DATED SAMPLE,
never a bound.** This repo already applies that rule to its own memory files; it had not applied it
to code. When a comment's number is what makes the code correct, either re-measure it or make the
code not depend on it — the second is always available (page it).

### ⚠ BEING IN A GUARD'S ALLOWLIST IS NOT COVERAGE

`__tests__/invariants-postgrest-cap.test.ts` names `app/api/sniper-feed/route.ts` in its allowlist and
still could not see either defect: that guard is scoped to ONE idiom — a raw `fmv_snapshots` read
ordered `computed_at DESC`. Its **derivation** fixes its blast radius. Two capped reads sat in a file
the guard already mentions, which is the most misleading possible place for them to be.

### The sweep, and why 19 is the honest number rather than 197

Crossing every `.from(t).select()` in `app/` + `lib/` against `pg_class.reltuples > 1000` gives 197
sites; dropping every chain that carries a bound — `.range(`, `.limit(`, `.single(`, `head: true`,
`selectInChunks`, or an `.in()`/`.or()` over a caller-supplied key list — leaves **19** (known-issues
#57). ⛔ **A ban-at-zero guard over the 197 would be noise and is deliberately not shipped**: most are
legitimately `.in()`-chunked, and a guard that cries wolf gets suppressed. ⚠ Nor are the 19 called
findings — a static heuristic cannot tell that `.eq("owner_key", k)` is bounded by one user's days
while `.eq("owner_address", wallet)` is not bounded for a whale. **A candidate list is not a
measurement**; each needs its own live count under its own filter.

### Two testing traps from the same afternoon

- ⚠ **A `/\.range\(/` assertion SURVIVED a mutant that deleted the call** — the source *comment*
  beside it says ".range()" too. The fix is not the comment stripper (blind three times here): pin the
  paging EXPRESSION (`.range(from,` / `.gt("external_id", cursor)`), which prose does not carry, and
  add a positive control asserting the pattern does NOT match the words in a comment.
- ⚠ **A SEQUENCE fixture's cursor outlives the test that used it.** `makeSupabaseFixture` keeps its
  per-key index inside the instance, and clearing `fx.tables` does not reset it — so a suite that
  builds the client ONCE has its third sequence-using test start mid-array and red correct code.
  Plain-object fixtures never noticed, because they ignore the cursor. Rebuild the client per seed.

## Closing the cap sweep (2026-09-02): 19 candidates, 4 defects, and the HIT RATE is the finding

The silent-truncation sweep above is done. **19 candidates → 4 confirmed and fixed, 15 refuted.**

**The four:** `sniper-feed`'s badge map (1,000 of 9,471) and jersey map (1,000 of 1,317);
`lib/sniper/pinnacle.ts`'s FMV map (290 of 416 keys, and a miss **drops the listing**);
`compute-laliga-pack-ev`'s pool (134 of 211 dists per tick, non-deterministically);
`ownership-onchain-walk`'s per-wallet read (21 owners over 1,000, max 26,737); and
`/api/support-report`, where every figure including a **rate** came off one unbounded read.

### ⭐ 15 of 19 were NOT defects, and 14 of those for the SAME reason

The bound is real but lives in a **different statement** from the `.from()`:

```ts
let q = supabase.from("editions").select("…").eq("collection_id", id)
if (player) q = q.ilike("player_name", `%${player}%`)
const { data } = await q.limit(50)      // ← the regex window ended long before here
```

**A static scan of query chains has roughly a 20% precision ceiling on this codebase.** That number
is the reusable part. It is why the 197-site superset was filed as CANDIDATES and never turned into a
ban-at-zero guard: ~90% false alarms gets a guard suppressed within a week, and a suppressed guard is
worse than no guard because it reads as coverage. **Scan output is a reading list, not a finding
list.**

### ⚠ "Is it truncated?" and "does the truncation change an answer?" are two questions

`lib/studio-sales-history.ts` reads `sales` by `edition_id`, and **367 editions have over 1,000
sales** (max 20,339) — so it genuinely truncates. But that set only pre-filters duplicates ahead of an
insert whose `23505` path falls back to per-row inserts and counts them as dupes. **The unique
constraint is the real guard; the read is an optimisation.** A performance cost, not a wrong answer,
and deliberately not fixed because it writes to `sales` — a correctness-neutral change to a write
path is not worth the risk. Truncation is necessary but not sufficient for a defect.

### ⚠ A RATE over a truncated denominator is wrong in an unpredictable DIRECTION

`/api/support-report`'s `deflectionRate`: 1,000 deflected + 1,000 escalated is 50%; truncated at the
cap it reads **100%**. Not "a bit low" — a *plausible* number pointing the wrong way. When auditing a
capped read, **rank its outputs by whether they are counts or ratios**; the ratios are the ones that
lie convincingly.

### ⚠ A fix applied PER FILE leaves siblings behind

The same three lines in `support-report` also had `parseInt("abc")` → NaN →
`new Date(NaN).toISOString()`, which **throws**. Both sibling routes — `/api/edition-history` and
`/api/profile/portfolio-history` — carry an explicit NaN guard with a comment saying exactly this.
This route never got it. Same shape as "grep for the EXPRESSION, not the file", one layer up: when
you fix a param-parsing bug, grep for the *parse*, not the route.

### ⚠ When a mutant survives, ask which OUTPUT could observe it

Two survivors here, both instructive. The no-progress cursor guard killed nothing because no fixture
produced the "same full page forever" case it exists for — **a safety belt with no test is
indistinguishable from dead code**. And the in-memory re-sort survived because `dailyVolume` and
`topCategories` sort themselves; `escalatedDetails` was the only one of six outputs that could see
row order, and it is what now pins it.

## ⭐ `startsWith("/")` IS NOT A SAME-ORIGIN CHECK — two independent instances in one session (2026-09-02)

Not an honesty defect, filed here because it is the same *family*: **an expression that READS like a
check and is not one**, which is exactly why it survives review. Two instances found hours apart, in
unrelated code, by two different routes.

| where | the check | what passed it |
|---|---|---|
| `POST /api/profile/trophy` → slab art | (none — the body value was stored) | any URL, on a public profile AND server-side-fetched by the OG card |
| `/api/auth/request-magic-link` → `buildCallbackUrl` | `redirect.startsWith("/")` | `//evil.example/x`, baked into the emailed link |

⛔ **`//evil.example/x` starts with `/` and resolves to `https://evil.example/x`.** It is an absolute
URL wearing a relative disguise. A browser treats a BACKSLASH the same way in the authority position,
so `/\evil.example` is the identical attack with different spelling — a checker that handles only
`//` is still wrong.

🚨 **On an auth callback the consequence is specific and worth stating:** the victim clicks a link
that really is ours, really signs them in, and lands on someone else's page **already authenticated
and primed to trust it**. Nothing about the flow looks wrong to them.

👉 **THE RULE. Treat "starts with `/`" as a formatting observation, never as a security boundary.**
For a redirect, use `lib/auth/safe-redirect.ts` (`safeRedirectPath`) — rooted path, not `//`, not
`/\`, no control characters. For a URL you will RENDER or FETCH, an allowlist derived from the data
(`lib/profile/trophy-thumbnail.ts`), never a prefix test.

⚠ **Derive an allowlist from a query, not from memory.** The trophy list came from
`SELECT regexp_replace(thumbnail_url, …) FROM editions GROUP BY 1` — seven hosts with row counts —
plus one same-origin proxy path a host-only list would have wrongly rejected and that a live row
uses. A guessed list silently blanks whichever host it forgot, and a blank slab explains nothing.

⚠ **Two traps in the FIXES, both caught by a test rather than production:**
- `AuthConfirmClient`'s `params` is the **HASH** (Supabase's implicit flow puts the token in the
  fragment). `?redirect=` is a QUERY param, so reading it from `params` is silently always-null and
  the fix is inert with every test green. Read `window.location.search` — which also avoids the
  Suspense boundary `useSearchParams` would require.
- The route builds a fresh query **per page**, so a rotation counter scoped inside a mock's `from()`
  resets every page and a missing-`.order()` mutant survives. Shared state, distinct row values.

ⓘ **Two of my own assertions were wrong and the CODE was right, and both are recorded in the tests
rather than deleted:** a trailing CRLF is `.trim()`ed to a valid path, and a SPACE is not a control
character (it cannot split a header and a browser percent-encodes it). Banning either rejects a valid
redirect for no gain.

---

## The SEVENTH shape (2026-09-03): a GUARD that fails OPEN is silent IN THE DIRECTION OF PERMISSION

Every shape above is a read that publishes its failure as a fact. This one is a **check** that
publishes its failure as **permission**, and it is worse to detect because *nothing anywhere goes red*.

`check_feature_quota(wallet, feature)` counts `usage_events WHERE feature_name = p_feature` over 24 h
and returns `allowed = used_today < daily_limit`. The MCP worker gates every authed request on
`p_feature = 'mcp_query'`. **Two independent defects, either one alone sufficient:**

1. **The quota was keyed to plan names the database FORBIDS.** The seed wrote rows for plans `pro` and
   `partner`; `pro_users_plan_check` permits only `founding | moments_payment | pro_grandfather |
   pro_paid | pro_trial | admin`, and `get_user_plan` reads `pro_users.plan`. **So the two rows
   carrying the real caps were unreachable BY CONSTRUCTION — provable from the schema, not argued** —
   and every paid wallet took the `NOT FOUND` branch, which answers
   `allowed:true, daily_limit:NULL, reason:'no_quota_configured_failing_open'`.
2. **The counted key was written by NOTHING.** `mcp_log_tool_call` wrote `'mcp_' || p_tool_name`, so a
   call landed as `mcp_get_fmv`. `used_today` was pinned at 0 for every plan, `free` included.

🚨 **WHY IT SURVIVED, AND THE DURABLE PART: a limiter that never fires is INDISTINGUISHABLE FROM A
LIMITER NOBODY HAS HIT.** The request 200s, the quota RPC answers `allowed:true`, `pipeline_runs` is
untouched, nothing is logged. **The two observations an operator naturally makes cannot tell the two
outcomes apart** — the same structure as the `.gitignore` swallow. So the guards assert
**`used_today` RISING**, never a 200 coming back.

⚠ **NOT EVERY CHECKED FEATURE IS EVENT-COUNTED, and assuming so makes the guard wrong the other way.**
`saved_wallets_max` reads only `quota.daily_limit` as a max-at-any-time cap and counts rows itself; it
never needed a writer. `api_requests` and `custom_alerts_max` have no call site at all. **One instance
of three, not three of three** — check which half of the result each caller consumes.

⚠ **`?? 0` ONE LEVEL UP.** `count ?? 0` publishes a measured zero; a fail-open quota publishes a
measured *"within quota"*. Same defect, different noun.

Guards: `__tests__/a-quota-that-counts-events-has-a-writer-for-them.test.ts` (every checked feature has
a writer; `concierge_messages` the positive control; suppressions two-way) and
`supabase/tests/mcp_log_tool_call.sql`. Ledger 2026-09-03; register R85.

---

## ⭐ REMOVING A FALSE CLAIM IS NOT THE WHOLE FIX — the remaining true facts can carry the same wrong inference (2026-09-03)

**The most transferable thing this canon has learned in a while, and it was nearly missed.**

`days_to_drain` published *"~32.6d to clear the actionable pile"* from a rate that had stopped. The fix
withheld the ETA — correct, and the alert's existing `COALESCE` dropped the sentence cleanly with no
`"~d"` artifact. **It looked done.** What remained read:

> *"Live inflow 1/24h vs outflow 1263/24h; a further 0 arrived from historical backfill."*

Every number there is TRUE. **And read alone it says the pile is draining briskly** — while the current
drain was 10 rows per 3 h. **The reader arrives at the same false conclusion from facts instead of from
a claim.**

⛔ **So "we stopped saying the wrong thing" is not the exit condition. The exit condition is "a reader
cannot conclude the wrong thing."** There are THREE states — draining · **stalled** · never-flowed —
and the middle one has to be **SAID**, not left as an absence:

> *"NO ETA: the drain has STALLED — 10 rows resolved in the last 3h against 1263/24h, so the 24h rate
> is stale and an ETA divided by it would be wrong."*

⚠ **This is the empty-state rule inverted.** The canon already bans an empty state that *concludes*
("your moments are priced at or below market"). This is the same error with the polarity flipped: a
surface that **withholds** and lets the surrounding numbers conclude. **Silence is not neutrality when
the remaining context is directional.**

⚠ **AND A STALL IS NOT IDLENESS.** `ufc_strike` has always reported a null ETA with zero outflow;
folding it into "stalled" would have invented a regression. The pin asserts both directions.

---

## Displaced from CLAUDE.md 2026-09-09 (verbatim) — the "worst sub-classes" bullet

⭐ **Why it moved:** CLAUDE.md's header requires a new durable rule to DISPLACE one rather than spend
headroom, and 2026-09-09 added two (the partitioned-unique-index trap, and "a metric's definition lives
in code"). The NAMES of the sub-classes stay in CLAUDE.md; the parentheticals — the part that explains
*why* each one is worst — moved here, beside the canon they came from. Nothing was deleted.

> - **The worst sub-classes:** a false claim about the reader's **own account** (actionable — it makes
>   them redo finished work); a page that **loads state and writes it back** (a failed read there is a
>   *delete*, so WITHHOLD the form, don't annotate it); an **alert** (its output is silence, so the
>   error is unfalsifiable); a **guard** (`?? 0` on a count makes a check fail *open*); an empty state
>   that **concludes** ("your moments are priced at or below market") rather than reports; and a
>   **SWEEP whose `ok` means it COMPLETED, not that its LANES worked** — a lane failing 100% on a dead
>   host rode under `ok=true` for a month. Group the failures table by reason with
>   `max(last_failed_at)`; fail the sweep when a lane fails EVERY target on TRANSPORT.

## An ALERT is the one surface that cannot report-and-let-the-reader-judge (2026-09-13)

The canon's four helpers all answer *"the read failed — say so instead of publishing a number."* This
is the sibling case the table does not cover: **the read SUCCEEDED, the number is real, and sending it
is still wrong.**

🚨 **THE CASE.** 2026-09-12 PT, Trevor was sent *"Damian Lillard #5735 · $0.50 ask"* on the **fourth
consecutive night**, off an `ask_updated_at` frozen at 09-10 04:48Z, while the live floor read **$1.03**
— on the Moment he had already bought. Every layer behaved: the read worked, the row was real, and
`lib/alerts/format.ts` even rendered *"ask seen 3d ago — may be gone"* from the same stamp. **The
honest caption did not save it**, because a notification is consumed as an instruction to act, not as
a report to weigh. The boards may render a stale ask with its age marker; the alert may not send it.

⭐ **SO THE GATE BELONGS IN THE ALERT CHAIN, NOT THE BOARDS.** `public.ask_is_alertable()` filters both
scanners; `/insights/deals` still shows the same rows with their markers. Putting it in the shared view
would have silently thinned a public board to fix a notification.

⭐ **AND THE SAME GATE KILLED THE REPEAT WITHOUT TOUCHING THE DEDUPE.** `dedup_bucket` is
`to_char(now(),'YYYY-MM-DD')` — one calendar day — so **any** row that stays in the pool re-fires every
night for ever. The rows that do that are exactly the rows nobody re-confirms: a live ask changes,
sells or gets re-priced; a frozen one does not. Fixing the freshness removed the only rows capable of
repeating, which is why no notification-frequency behaviour had to be renegotiated.

⚠ **THE TRAP THAT ALMOST MADE IT WORSE, and it is the transferable half.** The obvious implementation —
one recency predicate over the whole pool — would have deleted **1,937 of 1,956 correct All Day rows**
(median `listed_at` age 814.7 h), because that arm's stamp is the SELLER's posting time over an
event-sourced open-listing index, not a confirmation. **Four arms, three meanings for "the ask's
timestamp"** — the table is in [database.md](database.md). So the `CASE` lists the EXEMPT arms and
gates everything else, which also makes an unknown slug, the other collection-string convention
(`nba-top-shot`), and a NULL stamp fail **CLOSED**. ⛔ Written the obvious way round — listing the
GATED arms — a typo would have disabled the gate and nothing would have said so.

⚠ **AND THE STATED REASON WAS STILL WRONG, WHICH IS THE EXPENSIVE KIND HERE.** The gate shipped
described as *"never alert on an ask nobody has re-confirmed"*. On Top Shot the column means LAST
CHANGED, so the real rule is *"the floor changed inside 12 h"* — defensible, and still the fix, but not
the claim. Corrected in prod (`COMMENT ON FUNCTION`) and in every header the same night, restated
rather than deleted. **A correct change with a wrong justification is how the next session inherits the
wrong model** — and the register carries it as #98.


## A DEGRADED CARD MUST NOT OUTLIVE THE OUTAGE THAT CAUSED IT (2026-09-13)

⚠ **The long cache is right for a card that rendered and a trap for one that did not.** Every
`/api/og/**` card ships `OG_CACHE_HEADERS` — `public, s-maxage=3600, stale-while-revalidate=86400` —
so **one transient upstream failure at render time publishes an art-less card for up to 25 hours**,
and the card most likely to be fetched cold is the one somebody has just shared. This is this file's
own *"ISR caches a failed read for the whole `revalidate` window"* rule, met where the failed read is
a **picture** rather than a number.

**Not hypothetical.** Three fresh UFC Strike CIDs through `/api/public/ipfs-media/` in production
answered **200 · 200 · 429** within minutes of each other (measured from the database's egress,
2026-09-13): all 518 of that collection's editions resolve through one public gateway, and a public
gateway rate-limits.

🚨 **2026-11-01 — AND THE SHORT CACHE IS NOT THE FIX FOR THE UPSTREAM, ONLY FOR THE CARD.** Seven weeks
later every public gateway failed UFC at once (`dapperlabs=403 pinata=abort_timeout ipfs.io=429`, CID
after CID; 4 more gateways probed from the DB host, none reliable), and the owner's own trophy case
showed a broken UFC slab on the page AND an art-less share card. `ogCacheHeaders(degraded)` behaved
exactly as designed — it kept the bad card short-lived — but a 60 s cache over an upstream that is
down for hours just re-publishes the absence every minute. ⭐ **A CDN entry is regional and evictable;
it is not a copy you own.** The fix was to stop depending on the gateway at render time: a Supabase
Storage mirror that `/api/public/ipfs-thumb` reads first (cards via `&f=png`), filled by write-back and
a daily backfill — known-issues **#224** (video, which was not mirrored: **#225**).

✅ **The helper: `ogCacheHeaders(degraded)` in `lib/og/brand-fonts.ts`.** A card that ASKED for art and
got none is cached **60 s with no `stale-while-revalidate`** — ⛔ SWR's whole job is to keep serving
the OLD body, which here is the defect.

⭐ **THE DISTINCTION THE WHOLE POLICY TURNS ON: "asked for art and got none" is NOT "has no art".** A
legitimately art-less card is stable and correct and keeps the long cache, or the fix punishes its own
success by re-rendering a perfectly good card every minute forever. Where a route resolves its own art
(the player card walks candidates before the renderer sees them), it must say so explicitly with
`artFailed` — an empty `images: []` array reaches `renderEntityOg` looking identical to "this entity
has no art".

⚠ **Wired on the entity cards (`edition`/`player`/`set`/`team`/`series`), the profile card and the
trophy-case card.** The last two were added in the same session after landing on the first group —
*"fix per PANEL, not per page"*, and they are both the most-shared surfaces AND the only ones whose art
comes from six independent upstreams at once. **A new card that fetches art should take
`ogCacheHeaders(...)`, not `OG_CACHE_HEADERS`.**

⚠ **It is not observable from outside.** Vercel consumes `s-maxage` and does not echo it, so a
client-side probe reads a bare `public` either way — the policy is pinned by
`__tests__/og-degraded-card-is-not-cached-for-a-day.test.tsx`, not by a header read.

---

## ⛔⛔ 2026-09-13 — THE ELEVENTH SHAPE, and it is in the DATABASE: a NOT-NULL-DEFAULTED column sitting beside a `*_checked_at` that is NULL. The DEFAULT is the fabricated reading. (Register #112)

`wallet_moments_cache.is_locked` — `column_default false`, and **nullable**, so NULL was available as "unknown" and simply was not used. Whole-table, measured (not sampled):

| collection | rows | ever checked | locked | what the product said |
|---|---:|---:|---:|---|
| nba_top_shot | 1,767,936 | **34.4 %** | 267,223 | a definite `false` on the other 65.6 % |
| nfl_all_day | 455,244 | **99.6 %** | 140,084 | ⛔ suppressed entirely as "not tracked" |
| disney_pinnacle | 56,581 | **100 %** | **370** | ⛔ hardcoded `false`, discarding all 370 |
| candy / golazos / ufc | 39,357 | **0 %** | 0 | a definite `false` |

⭐ **THE TELL IS A PERFECT CORRELATION, AND IT IS THE CHEAPEST CHECK IN THIS FILE.** If `never_checked AND value = true` is **exactly zero**, the value is the DEFAULT, not a reading. One query settles it:

```sql
SELECT (checked_at IS NULL) AS never_checked, value, count(*)
FROM t GROUP BY 1,2 ORDER BY 1,2;
```

Run it on any boolean or numeric column that has a sibling `*_checked_at` / `*_verified_at` / `*_synced_at`. ⚠ **And a default is only defensible if the defaulted value is overwhelmingly the truth** — here 44.0 % of *checked* rows were locked, so `false` was not a benign approximation but a false claim about whether a user can sell their own asset.

## ⛔ THE MECHANISM THAT MAKES EVERY DOWNSTREAM SURFACE INCAPABLE OF HONESTY: provenance stripped at the function boundary

`get_wallet_moments_with_fmv` returned `is_locked` and **not** `lock_checked_at`, and `COALESCE`d it to `false` a second time on the way out (the `?? 0` shape in SQL). So 16 DB functions and 3 publishing routes received a bare boolean and **could not** distinguish checked-false from never-checked. The CSV export's `m.is_locked ? "true" : "false"` was not a careless reader — it was the only thing that reader could do.

⭐ **This is the SERVER-SEEDED-PROP shape (`initial={rows}` with no `initialFailed`) at the DB boundary.** Generalise: **a function that projects a value whose meaning depends on whether it was ever measured must project the provenance with it.** A reader audit cannot fix a surface whose input has already lost the distinction — so check `pg_get_functiondef(...) ILIKE '%<col>_checked_at%'` BEFORE planning reader changes; if it is absent, the additive function change comes first and everything else is blocked on it.

## ⚠ Three more rules this incident produced

- **Staleness reasoning is NOT absence reasoning.** `lock-check-batch`'s comment argues carefully that a row may sit far past its 7-day target and *"that is expected, not a fault"* — entirely about how OLD a check is, and silent on a row with **no check at all**. A thoughtful staleness design is not evidence the absence case was considered.
- **The worst sub-case is a false claim on data you HAVE.** Pinnacle's hardcoded `false` discarded 370 correct, present readings. That outranks #112's false claim on absent data.
- ⛔ **Splitting an unknown bucket out and then not rendering it changes nothing.** The `/api/analytics` fix is only a fix because `CollectionAnalyticsClient` discloses the bucket beside the tiles. A bucket nobody can see is the same as not splitting it out.

## ⛔ THE MIRROR, SHIPPED BY THE FIX ITSELF (2026-09-13) — a failure flag for ONE source gating a field fed by ANOTHER

CLAUDE.md carries the rule in one line; this is the case that produced it, and it
is worth keeping because **the mirror was introduced by the patch that removed the
original defect, by someone who had just written the word "honesty" in the commit
message.**

**The original defect (real, and it reached users).** `/api/wallet-search`'s
per-moment `catch` built a replacement row that was honest about exactly one
field — `playerName: "Unknown (error loading)"` — and asserted the rest:
`isLocked: false`, `officialBadges: []`, `specialSerialTraits: []`. `getLocked`
is `Boolean(row.isLocked ?? row.locked)` and `CollectionMomentTable` rendered
`LOCKED` as `isLocked ? "Yes" : "No"` with its honest `"—"` branch hardcoded to
All Day, so a Top Shot moment whose enrichment failed published a definite
**"No"** about whether the user could sell their own asset.

**The fix, and the mirror it carried.** The catch stopped asserting, gained
`enrichFailed: true`, and a new `isLockKnown(row)` returned `false` whenever
`enrichFailed` was set. ⛔ **That is wrong, and permanently so.** Live enrichment
and the lock reading are **SEPARATE SOURCES**: the Top Shot GraphQL host is
decommissioned, so `enrichFailed` is true on **every** Top Shot row forever,
while `wallet_moments_cache` still holds a lock value that was genuinely checked
for ~56% of rows. The gate would have rendered `—` over **1.16M real readings** —
trading a false *"No"* for a permanent *"unknown" about something we measured*,
which is the mirror defect named on the same CLAUDE.md line as the original.

**The remedy** is that an explicit provenance flag must WIN over a neighbouring
failure flag: `isLockKnown` now checks the lock's own provenance first and only
falls back to `enrichFailed`. See also the provenance-at-the-function-boundary
section above — same incident, one level down.

⭐ **The transferable shape, and why it is easy to ship:** a catch block naturally
produces ONE flag, and the row it returns naturally carries MANY fields. The flag
describes the call that failed; the fields may come from three different places.
**Before gating a field on a failure flag, ask which source fed that field** — if
the answer is "a different one", the flag is not evidence about it.

⚠ **Two guard lessons from the same change, both mine:**

- The pin that held the fix keyed on **DISTANCE**: `src.slice(start, start + 2000)`.
  An unrelated edit to the same block (dropping a duplicate re-fetch) pushed
  `enrichFailed: true` past 2000 characters and reddened the pin. Now bounded by
  the block's own `as WalletRow;` terminator. **A slice that ends where the
  property ends cannot be moved by anything written above it** — the third
  instance of *pin the property, not the spelling*, after the literal `count ?? 0`
  and the comment's line WRAPPING.
- The population of a shape-based defect is **every reader of the FIELD**, never
  the list in the filing. This one's count moved three → four → six → seven
  surfaces across three passes, each using a different method; the dangerous one
  was a shared **mapper** collapsing a `null` the route had just started sending.

---

## ⛔ THE UNWRAPPER IS WHERE THE HONESTY IS LOST (2026-09-13)

Every Cowork dashboard under `docs/cowork-skills/` **already had** the right error
branch: `catch(e){ … "Some checks could not run — open inside Cowork and Reload." }`,
with a separate, correct "N surfaces are empty" verdict beside it. Three artifacts,
three honest catches, written months apart.

**None of them had ever fired on a real failure.** The shared `extractRows(raw)`
helper that unwraps `window.cowork.callMcpTool` returned instead of throwing:

| failure shape | returned | measured |
|---|---|---|
| `{error:{name,message}}` | `[raw]` — one junk row | **verbatim what the live Supabase MCP server answers for a missing relation, 2026-09-14** |
| `{isError:true, content:[{text:"permission denied for view …"}]}` | `[]` | MCP tool-error convention |
| `{isError:true, content:[{text:"canceling statement due to statement timeout"}]}` | `[]` | |
| genuine empty result set | `[]` | **indistinguishable from all of the above** |

`isError` was never read at all. Replayed through `rpc-insights-health`'s own
verdict code, a query that never ran published:

> **"7 surface(s) have an EMPTY backing view — investigate."** — red dot, seven
> `–` cells each pilled `empty`, `errored` flag false.

A renamed view, a revoked grant or a statement timeout was rendered as **total
data loss on the public insights estate**.

⭐ **The transferable shape:** this is the same sentence CLAUDE.md already carried
about supabase-js — *it RETURNS errors rather than throwing, so `?? 0` publishes a
measured zero* — one layer up, and the layer is the reason it survived. **Auditing
the call sites finds nothing wrong: the catches are all correct.** The defect is
that nothing can reach them. So the rule is now stated about the CATEGORY, not the
library: **any unwrapper that RETURNS on failure leaves every downstream `catch`
dead**, and an error branch you have not seen fire is not error handling.

✅ **The discriminator**, first line of the object branch:

```js
if(raw.isError===true||(raw.error&&typeof raw.error==="object")) throw new Error(…);
```

plus `throw` (not `return []`) when a non-empty string parses to nothing.
**Only `null`, `""`, or a payload that parses to `[]` may return `[]`.**

⚠ **The guard is BEHAVIOURAL, and had to be.** A grep for `isError` passes on a
comment. `__tests__/artifact-helpers-do-not-render-failure-as-empty.test.ts` lifts
each artifact's own helper out of its `<script>` by **brace-matching** — not a
character slice, which is the trap the sibling guard fell into twelve hours
earlier — and runs a ten-payload table through it: five failure arms must throw,
and five (genuine empty, genuine rows, the untrusted-data wrapper, `null`, blank
text) must not. Those five are the non-vacuity control: a helper that threw
unconditionally would satisfy the failure arms and look like working detection.

⚠ **Scope, stated so this is not read as broader coverage:** the copies that
actually RUN live in OneDrive, outside every connected folder, and
`list_artifacts` / `update_artifact` are Cowork-desktop-only. **The repo copies
are a mirror, not the running code** — the same direction-of-drift caveat the
cowork-skill-bundle guard carries. Registered as **#114**.

✅ **SUPERSEDED 2026-10-20 (#114 resolved):** the live estate is now 11 claude.ai
artifacts published from `docs/cowork-skills/<name>.html` with the `Artifact` tool,
so the repo copies ARE the published code (publish from a copy, `cmp`, commit the
same bytes). The test above covers all of them. The scope caveat still holds for the
superseded desktop copies, which nothing republishes.

---

## 🚨 A FALSE CLAIM OF CAUSE IS THE SAME DEFECT AS A FALSE CLAIM OF FACT — and I shipped one into user-facing copy off half an error string (2026-09-14)

**This one is recorded because the fix for an honesty defect WAS ITSELF an honesty defect, ninety minutes later.**

`/api/wallet-search` failed on some wallets with Flow's `computation limit exceeded`. The original copy
said **"Failed to fetch wallet data. Please try again."** — false, because the failure is *deterministic*:
the ceiling is a property of the wallet and the script, not of the moment, so the retry it invited could
never succeed. (Measured: the wallet in the logs has **zero rows in `wallet_moments_cache` across every
collection** — the backfill cannot complete, so nothing is cached, so it is permanently invisible.)

⛔ **The fix replaced a false claim of TRANSIENCE with a false claim of CAUSE.** The new copy read *"This
wallet holds too many moments for us to read in one pass."* I had inferred "too many moments" from the
words *computation limit*. **Mainnet refuted it the same afternoon**, via `pg_net` against
`rest-mainnet.onflow.org/v1/scripts`:

| wallet | moments | result |
|---|---:|---|
| `0xf77bf547fccf6656` (largest SAVED Top Shot wallet) | **39,955** | ✅ HTTP 200, 1.9 MB of ids |
| `0xe1f2a091f7bb5245` (the one production fails on) | unknown — 0 cached | ⛔ HTTP 400, `used: 100134` |

⭐⭐ **SIZE IS NOT THE TRIGGER, AND THE DISCRIMINATOR WAS IN THE ERROR STRING I HAD ALREADY READ: the
failing trace runs through `ef4d8b44dd7f7ef6.TopShotShardedCollection:137:36`.** A **sharded** collection's
`getIDs()` walks its shards. The succeeding wallet is nearly 40k moments on a plain `MomentCollection`.

### The rule this adds, and why it is not just "read the error string"

CLAUDE.md already says *read the ERROR STRING, never the duration*. **I did read it — I read PART of it,
and inferred the rest.** ⭐ **Reading an error string is not the same as reading all of it: the clause you
skip is the one that discriminates.** The words I used (`computation limit exceeded`) described the
SYMPTOM; the words I skipped (`TopShotShardedCollection`) named the CAUSE.

⛔ **And the blast radius is what makes it an honesty defect rather than a diagnostic slip: an inferred
cause reached USERS.** A message that says *"your wallet is too big"* is a claim about the reader's
property, and it was wrong. **The honest form states only what is established** — *we* could not read it,
it is our side, retrying will not help — **and says nothing about why.** A test now forbids the refuted
cause from creeping back (`not.toMatch(/too many moments|too large|too big/i)`).

### ⚠ It also invalidated the sizing, which is the quiet cost

The population work keyed on `saved_wallets.cached_moment_count` — **the wrong yardstick**. "8 saved
wallets ≥ 5,000 moments (7 of them Top Shot, largest 39,955, two verified)" is a real number that sizes
**a set which is not the affected set**. The real population is *wallets whose Top Shot collection is
SHARDED*, which is **not a column in this database** and remains unmeasured. ⭐ **A wrong yardstick still
returns a number, and the number looks like progress** — the same shape as a guard with a wrong
population, one level up in the analysis.

## ⭐ A KPI STRIP FABRICATES PER-VALUE, AND ONE VALUE IN THE SAME STRIP IS OFTEN ALREADY HONEST (2026-09-18, #122 P0)

The canon says *"fix per PANEL, not per page."* **A real six-hour outage showed the granularity is finer than that: it fails WITHIN one KPI strip.**

Screenshot-verified in production, directly beneath the board's own banner saying *"treat the affected sections as unknown rather than zero"*:

```
/insights/top-sales →  SALES SHOWN 0 · TOP SALE — · COMBINED $0.00 · NAMED PARTIES 0
/insights/squeeze   →  EDITIONS 0 · MEDIAN SQUEEZE 0% · MEDIAN BUYABLE 0 · TOTAL LOCKED 0
```

⭐ **`TOP SALE` renders `—` while its three neighbours fabricate.** `top` is `null` when nothing is priced so the formatter prints the dash; `count`, `total` and `named` **reduce to 0** and print as measurements. **The honest form was on the same LINE as the false ones** — a copy-paste defect, not a design gap.

**The shape of the fix (both boards, shipped 2026-09-18):** one early return in the `kpis` `useMemo` — when provenance says the read failed, return **all nulls**; every formatter here already renders `—` for null. Add the flag to the dep array so a successful refetch restores real numbers.

- ⛔ **DO NOT GREP FOR A PROP NAME.** The two boards carry provenance in **different shapes**: `top-sales` takes a boolean `initialFailed`, `squeeze` takes `initialDegraded` (a `DegradedSummary` whose `failed[]` is the signal). A sweep for `initialFailed` finds one and misses the other. **The property is "does the KPI branch consult ANY provenance."**
- ⚠ **Key on the provenance, NEVER on `rows.length === 0`.** A read that SUCCEEDED and matched nothing genuinely IS 0 and must keep saying so — the bug is the missing THIRD state, not the zero.
- ⚠ `Math.round(kpis.x)` breaks on null; guard the call site, not the value.
- ⭐ **Assert by SSR (`renderToString`)**, per the `FmvHistoryChart` precedent: the client clears the failed flag on a successful refetch, so a mount effect repairs the state before jsdom looks and **both the bug and its mirror image pass a client test**. On an ISR route the server HTML is also what gets cached.
- ⭐ **The NO-CHANGE CONTROL is the mutation proof:** the same regex must MATCH `0` on a successful-empty read and NOT match on a failed one. Without it, *"render — always"* passes and destroys a true reading to hide a false one.

⚠ **Only a live outage exposes this, and after recovery the code is still wrong with nothing to expose. Test a COLD pass (#33), never "is the page OK now."**

⏳ **STILL UNFIXED — 7 of 9:** `offer-spread`, `candy-mlb`, `panini-squeeze`, `deals`, `rookie-board`, `serial-premiums`, `cross-collection`. ⚠ **The worst is not a KPI at all:** candy-mlb's prose reads *"All 0 editions have now traded"* — a fabricated zero inside a sentence, which a reader cannot discount the way they discount a number in a tile. ✅ **`/insights/pack-reality` is the gold standard to copy** (all six KPIs `—` plus *"THE FIGURES BELOW ARE UNAVAILABLE — THEY ARE NOT A READING OF THE MARKET"*).


### A DONE stamp in an ELSE that cannot tell "in flight" from "finished" (2026-09-18, #123)

The wallet holdings sync pages Dapper's `searchPackNft` and stamps `pack_wallet_sync.completed_at` when a page reports no next page. A concurrency guard was added so a collector never re-dispatches a cursor another collector already dispatched — and that guard's skip landed in the same `ELSE` as "no next page", so six wallets read **"Holdings confirmed with the Dapper pack index (700 packs)"** while page 6 was still on the wire. The shape: a status write sits in the fall-through branch of a condition that mixes *"nothing more to do"* with *"someone else is doing it"*. Fix: enumerate the outcomes (done · capped · dispatch next · already in flight) and let only the first two write the terminal state; reset and recount the rows already stamped. Tell: a `completed_at` (or `ok`, or `done`) written from an `ELSE`. Same family as the sweep whose `ok` means it completed; one level down, per page. Live incident and recount: ledger 2026-09-18 "THE UNOPENED TAB WAS A QUARTER OF THE TRUTH".

---

## The MIRROR, fully worked: a SUPPRESSION that outlived its premise (2026-09-20)

**This is the #80 mirror at full scale, and the most instructive instance so far, because every guard involved was GREEN for the whole 13 days.**

`ts_listings` was genuinely retired on 2026-05-26 — one row, written 2026-05-15. Deep-audit D12 → D12b correctly built a disclosure so the per-collection analytics tab would stop publishing "ORDER BOOK DEPTH · 1 listings · MEDIAN ASK $5.0k" over that single stale row. That work was right.

**On 2026-09-07 the table was rewired to the Atlas firehose.** It is now a full snapshot of the open Top Shot book, rebuilt every ~2 minutes. Measured 2026-09-20 09:25 PT: **60,350 rows across 2,377 editions, oldest row 09-19, median ask $1.00, p90 $14.00, $5.0M total ask.**

Nobody revisited the disclosure. So for 13 days the public tab **suppressed a real 60k-row order book in order to tell anonymous visitors that the feed's last row was written on 2026-05-15**, and `lib/analytics/methodology.ts` published the same false sentence twice more ("no Top Shot orderbook depth is published anywhere on the site").

### Why nothing caught it

`__tests__/retired-orderbook-source-not-rendered-ratchet.test.ts` passed every run, and its own header said why:

> ⚠ WHAT THIS DOES NOT CLAIM. It asserts the disclosure module is REFERENCED, not that the rendered sentence is true — no static check can see that.

That is an honest boundary statement, and it is exactly the hole. **The guard could only ever check that SOMETHING was said, never that the something was still true.**

### The fix shape — and why correcting the date would have been wrong

The date constants **were** the failure mode. A constant cannot notice its own premise expired, and shipping a corrected date re-arms the identical trap facing the other way, because a feed can go dark again.

So the block now publishes **its own provenance** and the surface derives the verdict:

- `analytics_listings_summary()` Section 2 emits `newest_ingested_at` + `age_hours` (migration `20260920163320`).
- `age_hours` is computed **server-side** — the client must not read a clock during render (React #418 hydration), so the freshness decision arrives as a prop.
- It is **NULL when the filtered set is empty** — an unknown age is published as NULL, never 0, so an empty book cannot read as a fresh one.
- `lib/analytics/ts-orderbook-freshness.ts` classifies **three states**: `fresh` / `stale` / `unknown`, against a 6 h gate matching the site's existing % Listed window.
- The ratchet now additionally **bans any date literal in the provenance module's live code** (comments keep the case history). Mutation-proven: re-adding `TS_LISTINGS_LAST_ROW_ON = "2026-05-15"` reds it.

### ⭐ The control case, same codebase, same feed, same day

`get_edition_market_bundle`'s Top Shot arm feeds edition-page **% Listed** from the SAME table and gates on `max(ingested_at) > now() - interval '6 hours'` — a **derived** test. It resumed working on 2026-09-07 **by itself**, with nobody touching it. Verified live 09-20: edition `51:1997` renders **"0.1% · 73 of 60,000 listed"**.

**Two surfaces, one feed, one day. The derived gate self-healed; the hardcoded date published a falsehood for 13 days.** That is the whole argument for the pattern, and it was already in the codebase.

⚠ **I initially reported the opposite** — that % Listed was still broken because the bundle only read `cached_listings_v2` — and wrote it into a code comment, the ledger and the memory store before checking. **Read the function before describing what it reads.**

### Rules taken from this

1. **A suppression is a CLAIM.** When a surface hides data because a source is "dead / retired / disabled", re-derive that the source is still dead before trusting the suppression — the same way a filed finding is a hypothesis. Cheapest probe: `count(*)` + `max(<ingest ts>)`.
2. **Never gate user-facing copy on a hardcoded feed-state date.** Gate on the data's own published age.
3. **A test pinning the SPELLING of such a disclosure is a re-pin when the premise changes, not an inversion** — the code was fine when written.
4. **Check the re-pin is still EXERCISED.** One assertion here had gone vacuous, searching for "sampler was switched off", a string no longer present anywhere in the tree — it would have passed against a gate leaking to every collection.

---

## An ADD-ONLY refresh can never retire a claim it stopped seeing (2026-09-20)

**The defect class, in one line: a cache that is only ever written from "what the source returned" keeps asserting the last thing it saw, forever, about everything the source stopped returning.**

Shipped fix: `20260920170756_*` + `20260920171011_*`. Surface: the wallet Packs **"Unopened"** tab (`PACK_FILTER_STATUS.unopened === "held"`), on `/dashboard/packs` and the Collection tab's Packs body.

### What happened

`pack_nft_identity` is Dapper's pack index, filled by a per-wallet walk (`request_wallet_pack_sync` → `collect_pack_nft_identity`). The walk upserts every pack the wallet holds. It has **no delete arm and no absence arm** — a pack the wallet has parted with is simply not in the response, so its row keeps `owner_address = the old wallet` indefinitely.

`get_wallet_pack_history`'s `index_holds` CTE read exactly:

```sql
WHERE owner_address = v_wallet AND status IN ('Sealed', 'Opened')
```

so every departed pack classified as `held` — presented to that user, in their own inventory, as an unopened pack they still own.

### ⭐ The tell was that 100% of them were ONE status

Measured across the 27 saved wallets, using each wallet's own completed walk as the control (`checked_at < requested_at` ⇒ the walk did not return it): **23 rows on 5 wallets, and 23 of 23 were `Sealed`.**

That is not a coincidence and it is the part worth transferring. `pack_nft_identity_queue` only ever enqueues a pack that carries a **purchase or rip row**. So:

- an **Opened** pack that leaves is re-checked anyway, through the *new* owner's purchase row;
- a **Sealed** pack that leaves **by transfer** has **no re-check path at all**.

**A defect that accumulates in exactly one class, and is absent from the other, is telling you where the re-check path is missing.** When a population is 100 % one value, ask what mechanism covers the other value — do not treat the skew as sampling noise.

### ⛔ Why the existing `transferred` arm could not catch it

```sql
WHEN has_buy AND current_owner IS NOT NULL AND current_owner <> v_wallet THEN 'transferred'
```

A stale row still says the owner **is us**, so `current_owner <> v_wallet` is false and the pack fell straight through to `held`. **An arm that tests "who holds it now" is useless when the bug is that "now" is stale.** The fix had to add a *separate* signal (`index_departed`), not tighten the existing comparison.

### The fix: trust a claim only at or after the walk that CONFIRMED it

Entirely read-side. No row mutated, no ownership invented.

- `pack_wallet_sync.last_clean_sync_at` — the `requested_at` of the last **clean** full walk (every page, no error, page cap not hit).
- Written by a **BEFORE trigger** (`pack_wallet_sync_stamp_clean_floor_trg`), not by a line inside `collect_pack_nft_identity`: the 15.6 KB hot lane is left alone, and **any future writer of the table is covered automatically**. ⚠ A trigger has no textual caller, so grepping the column name will not find its writer — that is what the column COMMENT is for.
- **Never cleared.** `request_wallet_pack_sync` re-dispatches with `completed_at = NULL`; if that wiped the floor the guard would switch off for the minutes a sync is in flight — exactly when a user is most likely to be looking at the page that triggered it. Verified live during a forced 26-wallet re-sync: `no_floor` stayed 0 throughout.
- The reader excludes unconfirmed rows from `index_holds`, routes bought-then-departed packs to `transferred`, nulls `current_owner` rather than repeating a name known wrong, and projects `identity_departed` + `last_clean_sync_at` as **provenance**.

### ⚠ The guard is OFF when there is no clean walk, and that is load-bearing

NULL floor — never synced, in flight, errored, or the 60-page cap hit — means **trust the index as-is**. Suppressing on a PARTIAL walk would read "we have not looked yet" as "you no longer own it": the same lie pointing the other way. `supabase/tests/get_wallet_pack_history.sql` **P19** is the no-change control for precisely that, on a wallet with no sync row, and the fix cannot move it.

### Mutation-proved before shipping (both directions)

- Floor set to NULL → `total_count` 15 → 16, the phantom returns.
- `OR coalesce(index_departed, false)` removed → **P18 reads `held` instead of `transferred`** — the exact production symptom.

Live confirmation, per wallet: `dd33ebbd` 126 → **125** (1 phantom), `f06746d6` 80 → **76** (4 phantoms). No-change controls: `8bc1c024` **2140 before and after**, `a55063c1` **110 before and after**, both with zero phantoms.

### 🚨 Where else this shape lives — CHECK BEFORE ASSUMING IT IS PACK-ONLY

Same day, applying "grep for the SHAPE, not the file", the neighbour `wallet_moments_cache` was found to have **no read-side confirmation floor at all**, and its freshness guard (`check_wmc_ownership_freshness`, SETOF, 0 rows = clean) returns **47 rows** with nothing calling it. See `cron-and-schedulers.md` → *A sweep keyed to a PROXY population*. **The guard existing is not the guard being read.**

✅ **2026-10-04 — the same class in a PRICE: a builder that returns `null` when its anchor is gone writes NOTHING, so the last price stays current.** Panini `toFmvRowV11` priced ASK_ONLY off the listed ask. When the only ask was delisted (no sale ever, 0 listed), it returned `null`, the batch skipped the edition, and every latest-per-edition reader kept serving the old ask-based price: **41 editions, $396k, oldest 241 h, all walked within the day**. The freshness check saw "39 editions unpriced 7+ days" and blamed walk SELECTION. The tell that refuted it was `last_seen_at` fresh beside an old `computed_at`: the walk confirmed the card and the writer had nothing to say. Fix `d730717d6`: an explicit `for_sale_count = 0` writes `NO_DATA` / null, and a payload without the field still writes nothing (fail open). ⭐ **For a latest-row snapshot table, "no price" must be a ROW, not an absence. An absent row means "keep the last one".** Grep any other `return null` in a snapshot builder whose readers take the newest row.

✅ **2026-09-28 — wmc now HAS a confirmation floor, for the reader that needed one first (the trophy "Not in saved wallets" marker).** Measured before building: wmc DOES retire sold moments on the five Flow collections (`deleteUnseenWmcRows`, complete passes only; Candy is add-only), but **neither existing stamp proves a clean re-read** — `seeded_wallets.last_refreshed_per_collection` and `wallet_backfill_state.last_scanned_at` are both written on timeouts, empty scans and degraded runs too ("we checked", not "we finished"; and the jsonb one holds only the LAST collection — 262 of 280 rows carry one key). New `wmc_clean_walks (wallet_address, collection_id, last_clean_walk_at)` is stamped by `deleteUnseenWmcRows` ONLY when it ran: non-empty observed set, not skipped as suspiciously large, every delete chunk succeeded. `get_trophy_slab_data.held_state` reads `not_held` only when every relevant wallet has such a walk after the pin AND within 13 days (`prune_stale_wmc` drops rows unseen 14 days); otherwise `unknown`, which draws nothing. First real `not_held` (09-29) was a true positive: a Top Shot moment sold 09-12 to another wallet. ⭐ **A "we checked" stamp is not a "we finished" stamp — before reading absence as a fact, find (or build) the stamp that is written ONLY on the finished path.** Schema: [schema-truth.md](schema-truth.md) → "Trophy held_state".

### The generalised rule

> **Trust a cached ownership/holdings claim only at or after the walk that confirmed it. Keep that floor where a re-dispatch cannot clear it, fail OPEN when no clean walk exists, and project the provenance instead of asserting silently.**

---

### The mirror face: an AGE-BASED delete reads a dark refresher as "everything was sold" (2026-12-06)

The add-only refresh keeps claims it stopped seeing; its partner, an age-based prune, deletes claims nobody re-stamped. Both trust the refresher's silence. `prune_stale_wmc` deleted any `wallet_moments_cache` row 14 days after its `last_seen_at`; Candy rows are re-stamped only by the collections census, and from 12-04 Helius refused every census read (`429 max usage reached`, #267). Nothing failed and nothing alerted about the prune: every one of ~1.37M Candy rows was simply ageing toward the Sun 12-20 run, which would have deleted them as if sold. **Rule: a staleness delete needs evidence that the refresher LOOKED and did not see the row — not just that the row is old.** The fix (`20261206170423`) keys the Candy delete on the census's own persisted record of a CLEAN completed walk (`candy_collections.last_census_clean_walk_started_at`, minus the touch's 3-day re-stamp interval), never on `pipeline_runs` (73 h retention), and fails open when that record is NULL. Tell: a prune whose only input is a timestamp written by a DIFFERENT lane. Grep the timestamp's writers before trusting the delete.

## ⛔ A ROUTING TABLE IS A CLAIM ABOUT THE TABLES IT ROUTES TO — the twelfth shape, and it answered `0` for 159 days (2026-09-20)

`/api/sets-db` is the generic Set Tracker backend: it maps a collection slug to a
UUID and joins `editions` + `sets` on it. Its `COLLECTION_UUID_MAP` carried

```ts
"disney-pinnacle": "7dd9dd11-e8b6-45c4-ac99-71331f959714",
```

Measured live 2026-09-20: **Disney Pinnacle has 0 rows in `editions` and 0 rows in
`sets`.** It is catalogued render-keyed in `pinnacle_catalog` — deliberately, and
CLAUDE.md records that separation as a design decision, not as debt.

So every call to `/api/sets-db?collection=disney-pinnacle&wallet=<anything>`
returned, with a **200**, a `Cache-Control: public` header and no error anywhere:

```json
{ "totalSets": 0, "completeSets": 0, "sets": [] }
```

### Why this is a new shape and not just "a missing feature"

Every previously catalogued instance is a **read that failed** being rendered as a
fact. Here **every read succeeded.** The catalog query ran, the sets query ran, the
wallet query ran; all three returned `[]` because the collection_id matched nothing,
and the route did exactly what it was written to do with an empty result. There is
no `error` to check, no `?? 0`, no swallowed catch, no timeout — none of the four
layer-helpers in CLAUDE.md's table can see this, and neither can any of the
fabricated-value greps, because the zero is **arithmetically correct** for the rows
it was handed.

⭐ **The defect is one line above the query: a registry entry asserting that a
collection lives in a table it has never had a row in.** The claim is made by the
ROUTING, and it is falsified only by counting rows in the target table.

### Why nothing caught it

- The page it backs was **gated off** for Pinnacle (`FeatureTabGate`), so no
  surface rendered the zero — but the route is public and unauthenticated, and a
  soft-gated UI is not a closed endpoint. ⚠ **A feature flag in front of a
  surface is not a guard on the route behind it.**
- Its own test (`api-sets-db.test.ts`) mocks the tables to `[]` and asserts
  `totalSets === 0` **as the happy path**. The fixture makes the defect the
  expected output.
- `collection-registry-consistency.test.ts` pins that every collection rendering
  entity links resolves through the slug facade — it asks whether the LINK
  resolves, never whether the TABLE has rows.

### The rule

⛔ **A slug→id map is an assertion that the id has rows in the table the map is
consulted for. Before adding a collection to one, COUNT — and when the count is
zero, the honest entry is no entry** (an unknown slug here 400s, which is a true
statement), **not a row that lets the join return empty.**

⚠ **Generalise the population, do not fix the one file.** Grep for the SHAPE —
a literal `Record<string, string>` of slugs to UUIDs consulted before a
`.eq("collection_id", …)` — not for `sets-db`.

ⓘ **Measured, not assumed:** after the removal, a grep for any other module
mapping `disney-pinnacle` to `7dd9dd11-…` found **exactly one — `lib/collections.ts`
itself**, and that one is correct: the UUID is real and the registry is where it
belongs. ⭐ **That is the sharpest statement of this defect.** The id was never
wrong. What was wrong was a SECOND module treating "this collection has a UUID" as
"this collection has rows in MY table", and those are different facts. The entry
dates to `2b4e03575` (2026-04-14, the multi-collection sets wiring) — 159 days.

⭐ **The test that would have caught it is not a source-level one.** It is: *for
every entry in the map, does that collection have a non-zero row count in the
table this route reads?* That is a DB assertion, and it belongs with the
DB-invariant suite, not with the route's unit tests — which is exactly why a
green unit suite proved nothing here.

**Fixed 2026-09-20** by removing the entry and shipping
`/api/pinnacle-set-progress`, which reads the tables Pinnacle actually has.

## Displaced from CLAUDE.md 2026-09-20 (verbatim) — the DB fabricated-value tell and its PROVENANCE rule

⭐ **The DB form's tell is a PERFECT CORRELATION: `never_checked AND value=true` EXACTLY 0 means the value is the DEFAULT** (#112). ⛔ **A function projecting such a value must project its PROVENANCE too.**

## 2026-09-20 — A READ-LAYER FIX DOES NOT CLOSE A FABRICATION THE WRITE LAYER CAN RE-CREATE (register #128)

The canon's newest member, and the one that says something the other twelve did not: **a fabrication can
be fixed correctly, at the right layer, with a test, and come back — from the other side of the same
column.**

### The shape

`pack_rips.pull_value_usd` has exactly TWO writers.

| writer | contract |
|---|---|
| `rollup_allday_rip_pull_value()` | ALL-OR-NOTHING, **pinned** since 2026-09-12; its pin file says *"a rip with no pulls at all is left NULL, **NOT WRITTEN AS 0**"* |
| `backfill_pack_rip_metadata()` | read `COALESCE(SUM(fc.fmv_usd), 0)` — **the exact opposite, on the exact case the pin exists for** |

⭐ And the All Day pin's own header described the Top Shot path as *"the same source and same shape"* — a
**mirror claim with no test**, which CLAUDE.md already names. The two bodies were never diffed.

### Why the reader's fix could not save it

`20260801204912_audit_20260801_pack_lifecycle_realized_value_never_fabricate_zero` is **correct**. It made
`get_pack_lifecycle_row()` return NULL when nothing is priced and divide by the count of rips that
actually carry a value. ⛔ **It was defeated within weeks, because a fabricated 0 is not ABSENT:**
`count(pull_value_usd)` counts it, `sum()` adds it, and `mv_topshot_pack_rip_values` selects it
*precisely because* it `IS NOT NULL`. The reader cannot tell a measured 0 from a manufactured one.

### Measured (2026-09-20, dated samples)

- **82,864** Top Shot rips at `pull_value_usd = 0` — **28.4 %** of every valued Top Shot rip; All Day 0.
- Sampled 600 by `abs(hashtext(id)) % 100 = 7`: **0 genuine zeros.** 148 had acquisitions and not one
  priced (fabrication) · 91 partly priced (understatement) · 361 fully priced with non-zero FMVs (a
  stale 0 that was priceable at the time of reading) · **0** where every pull was priced at 0.00.
- Blast radius: through `mv_topshot_pack_realized_ev` into `realized_mean` / median / p10 / p90 /
  winsorized and, via `calibrated_ev` (realized weighted up to 0.85), **the pack-EV ranking itself**.
  Of 295 dists with `n_opens >= 10`: 124 unaffected · 162 diluted · **9 reading exactly USD 0.00**.
  Median understatement among the diluted **1.162×**.
- The surface, read from its own RPC: `get_pack_lifecycle_row('7738')` → `packs_opened 1213`,
  `moments_pulled 3639`, `realized_pull_value_usd 63.42`, **`avg_realized_value_per_pack 0.05`**.
  ⭐ `8753` was publishing **USD 0.00** realized value for a pack whose pulls average **USD 80.19**.

### The rules it earned

1. 🚨 **When you delete a `COALESCE(x, 0)` from a view, grep for the WRITER of the column it reads.**
   Fixing the reader is necessary and not sufficient.
2. ⛔ **Where TWO functions write one column, the claim that they agree is a CLAIM. Diff them, or pin
   both.** They disagreed for weeks with every instrument green.
3. ⚠ **The follow-up sweep is a POPULATION, not a defect list.** `COALESCE(SUM|AVG|MAX|MIN(...), 0)`
   matches **79** functions here; a sum over an empty set is legitimately 0 for a points ledger, a
   raffle pot, a spend counter, a GMV window. **Discriminator:** the 0 is a defect only where it (a)
   feeds a **PERSISTED** column, (b) is indistinguishable from *unknown*, and (c) has **no companion
   known-count** to caption it. Narrowing on (a) gives **19**, mostly legitimate ledgers.
   ⭐ **Checked the most dangerous survivor and it is CLEAN:** `aggregate_saved_wallet_stats` persists
   `saved_wallets.cached_fmv_usd` from `COALESCE(SUM(wmc.fmv_usd), 0)` — structurally identical — and
   `saved_wallets` reads **135 rows, 0 at zero, 43 correctly NULL**. So #128 was the exception, not an
   iceberg. **Re-run the sweep (79 / 19 / the (a)(b)(c) test); do not re-derive the reasoning, and do
   not file the 79 as debt.**
4. ⚠ **The asymmetry that makes the repair safe:** clear a stored **0** to NULL, but **PRESERVE** a
   stored positive value you cannot recompute. `fmv_snapshots` is written delete-then-insert, so "not
   priceable right now" can be a momentary absence; a rule that downgraded every uncomputable row could
   blank a large share of the column on one unlucky tick. A 0 has no such defence — it was never a
   measurement. Asserted as pin property 4 so it is not "simplified" away.

### Where it is pinned

`supabase/tests/backfill_pack_rip_metadata.sql` (7 properties, mutation-proven in 9 directions) and
`supabase/tests/rollup_allday_rip_pull_value.sql` (5 properties). ⭐ **Both were re-pointed together on
2026-09-20 when both writers gained the WHOLE-PACK check** — that pairing is itself the invariant.
⚠ **One mutation is a NO-OP and it is worth knowing which:** restoring `COALESCE(SUM(...), 0)` while
leaving the `HAVING` in place changes nothing, because the `HAVING` already excludes every row the
COALESCE could fire on. **The load-bearing half of the fix is the HAVING, not the removal of the
COALESCE** — a reviewer reading only the diff would get that backwards.

## A verdict measured against the WRONG PRICE BASIS is the substitution class (2026-09-24, PT)

`pack_table_rows` published `value_ratio` / `is_positive_ev` from EV snapshots whose `pack_price` was the RETAIL price of a sold-out pack (job 71 `backfill_topshot_historical_pack_ev`, `price_source` NULL). The default-sorted Top Shot packs board therefore headlined Got Game S1 at 6.28× while its only purchasable price was a $250 secondary ask (0.23×).
- Nothing failed. Every number was computed correctly, against a price no collector can pay.

**Fix `20260924230603`:** rebase those rows on the live ask, or NULL them without one.

⭐ **The tell is a NULL `price_source` (or any basis field) beside a published verdict:** a ratio is only a buy signal against a price that is actually on offer.
⚠ The ranker (`mv_topshot_pack_reality_top_ev`) was already safe, because it excludes NULL-depletion rows. Always check EVERY reader of a shared EV source, not only the one the finding named.

## Displaced from CLAUDE.md 2026-09-25 (verbatim)

- ⚠ **A SERVER-SEEDED PROP (`initial={rows}`) is a fifth layer the table misses** — pass `initialFailed`, assert by SSR: key-files-and-honesty.md.
- ⚠ **ISR CACHES A FAILED READ for the whole `revalidate` window** and self-heals warm, so it is **easy to declare fixed by accident**: test *"does a COLD pass exceed the budget"*, never *"is the page OK now"* (#33).
- ⚠ **A PREFETCHED LIST OF ISR LINKS IS A COLD-REGENERATION STORM (2026-11-12).** Next prefetches the full RSC payload of every visible `<Link>` to an ISR page. The `/teams` index showed ~100 franchise-hub cards, each hub a fan-out read (every collection's `get_team_detail` + top editions + activity), so one visit regenerated dozens of cold hubs at once: Atlanta, Boston, Brooklyn and Charlotte panels all blew their 10 s budget in the same second (7:53 AM PT), ~1–4 such panel timeouts a day for a week, and each degraded render was then served for the 600 s revalidate window. `get_team_detail` alone is ~0.8 s / ~14k buffers on a big team, so the cause was concurrency, not the function. **Fix: `prefetch={false}` on every hub link** (pinned by `__tests__/franchise-hub-links-do-not-prefetch.test.ts`, tree walk). Any grid of links to a heavy ISR route wants the same. **11-27: league / brand pages (`/<collection>/property/<slug>`) are the second such route** — a 14-row table of prefetching league links shipped on the Panini Analytics tab the same morning those pages were found serving a cached failed render; every `<Link>` to a league page now opts out (`__tests__/league-page-links-do-not-prefetch.test.ts`, tree walk, states its inspected count).

## Another PAGED read with a hard stop: /api/wallet/edition-counts truncated three real wallets (2026-09-25, PT)

The route paged `wallet_moments_cache` by OFFSET, 1000 at a time, with `if (offset > 50_000) break`, then answered 200 as if complete. **3 live wallets exceed 50k moments in one collection** (largest 153,544), so every edition past the cap read "Owned: 0" on Market, Sniper and the player-page tiles. The tell is the same control-flow keyword as the `/sitemap/3.xml` case above: a `break` inside a paging loop with no `complete:false`. **Fixed by moving the aggregate into SQL** (`get_wallet_edition_counts`, migration `20260926050443`): one jsonb value, so no PostgREST row cap applies. On the largest wallet it takes 2.0 s and ~103k buffers, counting owned from the covering `(wallet, collection, edition_key)` index and locked from the `is_locked` partial index. The obvious single `GROUP BY` heap-fetched `is_locked` for all 153k rows: 23.6 s, ~581k buffers. Equivalence: a 0-row set diff against a direct count on a 678-edition wallet. A malformed result is now a 502, never `{}`. ⚠ **2.0 s is a WARM number:** verified live ~10:29 PM PT, the first production call on that wallet was a COLD read and hit the route's 8 s `boundedRead` budget, returning an honest retryable 503 (the grid then shows "Couldn't load your owned & locked counts", no numbers). The retry a minute later returned 200 with all 8,168 editions / 153,544 owned / 93,244 locked. So the largest wallets may need a second load on a cold cache. That is a latency cost, not a wrong number.

## A LIVE FIGURE HARDCODED INTO STATIC COPY is a claim with no read behind it (2026-09-26, PT)

Every other face of the honesty canon has a READ that can fail. This one has none: a string written on the day it was true, then left to drift. Nothing fails, no instrument sees it, and it is usually the most-published text on the site (SEO descriptions, OG cards, share tweets, the Concierge prompt). Found in one sweep, each checked against live data:

- Pack Reality OG subtitle "Median pull value $0." — live **$0.91**; metadata "Over 145,000 rips / ~41% delivered nothing / Under 1% over $100" — live **69,956 · 31.6% · 1.47%**; the share-tweet repeated the stale three under the collector's own name.
- The Concierge prompt: UFC "only ~20% of editions have FMV" — live **518 of 518**; "beyond ~4.5 months" of snapshots — a span that grows daily. The prompt's own rule said coverage comes from the live section, never from memory; the rule was obeyed everywhere but in the prompt itself.
- `/ufc` SEO "247 NFTs indexed … sniper deals" (UFC has no Sniper tab), "sub-$1" floor, "days-old market" two months on, "~58x", "575 editions and 23 sets", "~94% of volume", "~92% of active buyers".

**Rules.** (1) Static copy (metadata, layout descriptions, share text, prompts) carries NO figure describing current data — describe WHAT the page measures, and let the page, OG card or share text print the live value from its read. (2) Where a figure must appear, build it from the read at render time and OMIT it when the read is unavailable — never a default. (3) A cumulative floor that can only grow ("4M+ sales") stays true and may stay; a dated statement framed as dated ("as of Sept 2026") may stay. (4) A test that pins the literal ("expect(note).toMatch(/92%/)") pins the decaying snapshot — re-pin to the property ("discloses partial coverage, states no percentage"). Guards: `__tests__/api-og-insights-pack-reality-honesty.test.ts` (static metadata carries no figure), `__tests__/support-chat-prompt-carries-no-remembered-live-figure.test.ts`.

## Two cases from 2026-09-26 (Claude Code, web)

### A guard on ONE writer of a column is not a guard on the column — the Candy ask-ceiling

The Candy FMV ask-ceiling (09-25) capped an FMV only when fmv-recalc PRICED the edition in that run. Two other paths wrote the same `fmv_snapshots.fmv_usd` and never passed the cap: the Step 6 re-stamp (HIGH/MEDIUM editions with no 30-day sale, once per 24 h) carried the pre-ceiling value forward dated NOW, and LOW rows are never re-stamped at all. The morning after, 10 of 123 Candy editions still sat above their live ask; one LOW edition ($175.45 off sales all older than 30 days, against a $66.83 ask) was on the Deals board as "62% off". Fixed at both writers (`56702caa5`, then a per-tick Candy sweep `a3091fa79` that writes only where the cap binds) → 0 over ask. **This is CLAUDE.md's "grep the column's WRITERS" rule, missed by the author of the guard within a day.** Before calling a value-rule shipped, list every path that INSERTS the column (here: main loop, historical fallback, Step 6 re-stamp) and prove each one applies it, or name the one that cannot and cover it separately.

### A headless crawler's beacon report can name a site that is already handled — read the FRAME before attributing

The client-error beacon logged `unhandledrejection: SyntaxError: failed to parse` five times on `/nfl-all-day/collection`, all from `Lightpanda/1.0`. A floating promise was found and fixed on that page (`e9c59ee67` — real, and reproduced in a test), and the ledger attributed the beacon's reports to it. ⛔ **That attribution was wrong.** Fetching the deployed chunk and reading the reported line:column put the frame on a `fetch(...).then(r => r.ok ? r.json() : null)` chain that ENDS in `.catch(function(){})`, and the five reports named different call sites. The engine fails to parse valid JSON and reports rejections it should consider handled. **Rules:** (1) before attributing a beacon report to a code site, fetch the deployed chunk and read the exact `line:column` — a stack frame is cheap to check and a plausible match is not a measurement; (2) a report whose `ua` is a single headless engine is a hypothesis about that ENGINE until a real browser shows it (#69); (3) the fix that was shipped still stands on its own test, but the claim that it cleared the beacon is withdrawn.


## Displaced from CLAUDE.md 2026-09-26 (verbatim)

Moved here to pay for the "window over a change-only feed is not a census" rule (#149); nothing deleted.

- ⭐ **A DEAD COUNTER IS NOT ONLY STALE — test it against a FLOOR you already hold:** observed on-chain opens refuted 42 tier + 775 opened counts (09-25). A floor NULLs a count, never replaces it (#74).
- ⛔ **A SUPPRESSION IS A CLAIM — re-derive the source is still dead.** A hardcoded retirement DATE cannot notice its premise expired: 13 days of "retired" over a LIVE 60k-row feed, ratchet GREEN (it pins that the disclosure EXISTS, not that it is TRUE). Gate on its OWN age. ⭐ **The shape that works for a RECORDED fact (10-28, two instances): DOWNGRADE, don't EXCLUDE, and expire on the RECORD's re-verify age.** Candy's closed market (`silent_since_2026_10_11`) turned `candy_sales_stale_hours` into a 30-day re-verify clock plus a revival arm that pages on the first new sale; the Dapper outage (`marketplace.status = degraded`, re-verified ≤ 7 d) turns analytics-smoke sales freshness from FAIL into WARN — still visible, no page — and an unrefreshed record fails again. An exclusion LIST (the `v_low_volume_collections` array) has no age and no revival detector; prefer the record.

## A window over a change-only feed is not a census — nor are its aged-out rows (2026-09-26, #149)

The Atlas firehose re-reports Top Shot listings only when they CHANGE (#85). Everything built on `_open24` / `ts_listings` — "open listings seen in the last 24 h" — silently treated that window as the book. Three surfaces published it as fact:

- **The floor** (`edition_offers.low_ask`): a quiet cheap listing ages out of the window while dearer, newer ones stay in. 241 floors written from the window and 994 stored floors were undercut by an open listing under half of them (Tre Jones 124:5108: "lowest ask $20.00" over 69 open from $0.20).
- **The count** (edition page "% Listed", `get_edition_market_bundle`): 10,871 of 13,537 editions with an open listing read "0.0% · 0 of N listed"; the window held 29,183 of 411,308 listings open within 30 d.
- **The depth** (Analytics "Order Book Depth" + Listings methodology): the methodology called it "a full snapshot of the open Top Shot book".

**The tempting fix is wrong.** Widening the window to the older rows publishes closures nobody reported: a hand verification of 30 affected editions found **39 of 198 (20 %) "open" listings older than 24 h were actually closed** (264:9191::20 — the $21 and $29 "undercutters" were gone; the floor is $39). Only an edition VERIFICATION (the full Atlas book) answers both directions, and it re-priced every edition that answered.

**Rules.** (1) A value derived from a re-observation window is a claim about RECENT ACTIVITY, not about the book — label it so, or publish it only when the window provably holds the whole book (no open row older than the window). (2) When an unconfirmed older row contradicts the window, publish NULL (unknown), never either number. (3) Close the gap with verification, prioritised to the NULLs (`rpc-ts-edition-verify-undercut`), not by trusting age. (4) Find the others by grepping READERS of the window (`ts_listings`, `_open24`, `interval '24 hours'` on `topshot_atlas_market_events`), not by the copy.

### A filter applied AFTER a capped read searches the CAP, not the market (2026-09-29, the Sniper)

Trevor: *"I don't see a clean way, as a user, to go look for Blazers moments in sniper."* The Top Shot
Sniper built its board from the newest 200 of ~27,000 open `ts_listings` rows, and every narrowing
control then ran over those 200 — some client-side, some in the route after the build. Nothing failed,
so every honesty helper above was satisfied, and each control answered a question about the CAP while
reading as a question about the MARKET. Measured live the same evening:

| control | answered | the market held |
|---|---|---|
| Team = Portland Trail Blazers | whatever of the newest 200 was Blazers (usually none) | 915 open listings |
| Player = "Lillard" | **0 deals** | 54 open listings, 67 priced edition floors |
| Tier tab = Legendary | **0 deals** | 699 open listings, ≥1,000 priced floors |
| Sort = Best discount | 28 recent deals re-ranked | the best verified discounts, all outside the 200 |
| All Day player = "Mahomes" | 1 deal | 88 listings |

The read that COULD answer each (`get_topshot_sniper_deals`, the edition floors — it already took
`p_team`, `p_rarity`, `p_player`) ran only when the pool was "sparse" (<25 editions), so its coverage
depended on how many editions the newest 200 happened to span. Fixed by pushing every narrowing filter
INTO the reads (`app/api/sniper-feed/route.ts`: the pool read takes team → play ids, player, tier, max
price; any team / player / tier / min discount / badges-only / non-"Recently listed" sort always runs the
floor read at 1,000 rows) and by a `p_player` on `get_allday_sniper_deals` (`20260930013059`).

⚠ **A deals arm reading a table that cannot hold the collection's rows (2026-12-04, `20261204153553`).**
`get_collection_stats`' "Top Sniper Deals" arm for every collection but Top Shot, All Day and Pinnacle read
v1 `cached_listings`, which holds Top Shot's feed only (0 rows for anything else). The Golazos Overview printed
"No deals ≥15% off right now" from a table that could not hold one, and Candy's route answered `sniper_deals: []`.
Golazos now reads its on-chain floor (the All Day arm's rule: HIGH / MEDIUM price, 15 %+ under, asks of $1 or
more); every collection with no arm returns JSON `null`, which the Overview treats as "couldn't load", never
as "No deals". **Before trusting an empty list, count the source table's rows for THAT collection.** The
Golazos Sniper tab can list a row the Overview panel will not, and that is by design (decided 12-04, re-read in
code the same morning; an earlier version of this note said the Sniper "also lists LOW-confidence prices",
which was wrong): the Sniper panel there is `/api/relative-deals`, headed "DEALS BASED ON TIER MEDIAN PRICING
(LIMITED SALES DATA)", and compares an ask with its tier's median ask. It shows no FMV, so no confidence rule
applies to it. The Overview compares an ask with a sales-backed FMV. Two questions, each labelled. The same day `/api/packs/grails` stopped answering `200 { rows: [] }` for a collection
with no drop pool (`400 { reason: "no_drop_pool" }`, decided by `collectionHasDropPool`, before any read).

**Rules.**
1. ⛔ **A `LIMIT` before a filter turns "no match" into "none in the first N".** Where a control narrows
   a capped read, the filter goes into the read, or the surface says it searched a sample.
2. ⚠ **A FALLBACK gated on sparseness makes coverage a function of the unfiltered data** — the same
   request is complete on one tick and a slice on the next. Gate it on what was ASKED.
3. ⚠ **The tell is a count that barely moves when you change the filter's argument** (every team pick
   returned a handful; "Lillard" and a nonsense string both returned 0). Probe a filter with a value you
   KNOW is in the market and compare its count against a direct query.
4. ⚠ **A team LABEL is not a franchise here either** — a pick resolves `team_franchise_slugs` so "LA
   Clippers" includes "Los Angeles Clippers" (and each label is asked separately where an RPC takes one
   exact `p_team`).

### `{found: false}` has two reasons — and a lookup that could not LOOK is not a miss (2026-09-29)

`/api/resolve-topshot-username` answers HTTP 200 `{found:false}` for BOTH a genuine miss
(`reason: username_not_found_on_topshot`) and an upstream failure (`reason: topshot_gql_error`). Callers
branched on `found` alone, so an outage told the reader "I don't have a wallet for that username on
file" (concierge) or "Check the username and try again" (Set Trackers), and a GENUINE typo on the wallet
search got "Failed to fetch wallet data. Please try again" — a retry that can never succeed. Ten routes
also carried private resolver copies that went cache → a dead GraphQL host, so an uncached username
never resolved at all.

**Rules.** (1) ⛔ **Branch on the REASON, not on `found`.** A miss is a 4xx "check the spelling"; a failure
to look is a 503 that concludes nothing. (2) ⭐ **One entry point:** `resolveToFlowAddress` in
`lib/chains/flow/flow-resolve.ts` (shared ladder: cache → live Atlas → GQL) — it throws
`UsernameLookupUnavailableError` for a failure to look, answered by `usernameLookupUnavailableResponse()`;
a miss throws the "Could not resolve …" error `isUnresolvedIdentifierError` already classifies. Never a
fresh copy — `__tests__/dead-topshot-host-consumers-only-decrease.test.ts` counts the rest (12 on 09-29).
(3) ⚠ **A test fixture that returns a shape the route never sends certifies nothing** — the wallet-search
"genuine miss" component test used a 200 `{walletAddress:null}` the route never produced (it 500'd), so
in production every typo read "Couldn't search just now".

### A server-side call made ON A READER'S BEHALF needs the reader's session, and its `res.ok` (2026-09-29)

The concierge's `manage_watchlist` / `manage_alerts` fetched the cookie-authed `/api/watchlist` and
`/api/alerts` from the server with no cookie, and never read `res.ok`, so every "Added …" / "Alert set …"
was a 401 or 400 — `watchlist` and `fmv_alerts` held zero rows, ever. The sniper's "Save search" POSTed
a body the watchlist route rejects (400) and told signed-in readers to sign in. Both fixed (known-issues
#164). ⛔ **A write's confirmation copy is derived from the response, never from having sent the
request** — the write-side twin of this file's first rule. ⚠ **The count of rows in the target table is
the one-query check** a feature like this is alive: zero rows over months is the finding.

### A fallback identity that names the WRONG STATE: signed-in usage written as `anon` (2026-09-29)

support-chat's `concierge_prompt_cache` row wrote `wallet_address: userWallet ?? "anon"`. `userWallet` is the
allow_list wallet, so every SIGNED-IN user without one was recorded as SIGNED OUT, and a count of anonymous
concierge use silently included members. Found only because the new `usage_events.user_id` (the auth uid on
every signed-in row) disagreed with the legacy key on 2 rows within minutes of deploying. `/api/telemetry` had
the right fallback all along (`wallet ?? user:<id> ?? anon`); the second writer of the same column did not.

**Rules.** (1) ⛔ **A fallback must degrade the IDENTIFIER, never the STATE** — "no wallet" is `user:<id>`, not
"signed out". (2) Where TWO routes write one identity column, pin them to ONE fallback chain (the CLAUDE.md
write-side rule: grep the column's WRITERS, PIN BOTH). (3) ⭐ **A key with several SHAPES in one column
(`0x…` / `user:<uuid>` / `anon`) is not an identity** — the same person appears under two keys and an
internal-account filter matching one shape misses the other (the founder's rows are wallet-keyed). Read
people from `usage_events.user_id` or the service-role view `user_activity`; `wallet_address` stays only for
its legacy readers (`check_feature_quota`, `/api/admin/beta-activity`, `/api/admin/resend-welcome-batch`).
Older concierge rows cannot be re-attributed and stay `anon`.

## A sitemap must derive from the SAME source the page resolves through (2026-09-30)

The sitemap built set URLs from `editions.set_name` LIVE; `get_set_detail` resolves through the `sets_summary` matview (refreshed hourly at :50). A set ingested 4 minutes after a refresh (`/panini-blockchain/set/dominance-prizms-green`) was advertised for up to an hour as a page that 404'd — caught by the E2E DOM smoke, and daily Panini ingest would repeat it. Fix (`6fcd6acbc`): segment 3 lists a set only if `sets_summary` has its slug (paged, deterministic order; a failed read throws `SitemapReadIncomplete`). ⭐ General form: **when a page resolves through a cache or matview, its sitemap/link producer must read that cache too, or it advertises the cache's lag as 404s.**

- **A lane that re-asks a source for an answer the source has already said it does not have is a "no yield" that reads as work (2026-10-02, `resolve-topshot-stubs`).** 226 team / multi-player Top Shot editions have no player name on chain by construction; the resolver re-asked the Flow node for each ~10×/day (2,300 calls, 2,300 no-op `editions` UPDATEs, ~1,000 lambda-s a day) and every run logged `targets_found 50 · rows_no_change_no_onchain_player 50`. The fix (`20261002160733`) records the chain's "no name" answer per edition (`topshot_stub_chain_checks`, stamped by the upsert RPC when called with a NULL name for an edition still missing one) and rests it 30 days — **a suppression WITH AN AGE, re-asked monthly, never a permanent exclusion** — and adds `v_topshot_stub_queue` (eligible / resting / due / next_recheck_at) so a run that logs "no stub targets" is distinguishable from "no stubs left". The tell was in `pipeline_runs`: a lane whose every run reports the same non-zero `found` and zero `written`.


### A freshness stamp over a failed read, and SUBSTITUTION that stamps itself fresh (2026-10-03)

- ⛔ **A builder's `fetched_at` / `fetchedAt` must be NULL when its (primary) read failed, never `new Date()`.** The page renders it as "Updated …", so a render-time stamp certifies data nobody fetched (R95 class), and ISR then caches and serves it (#33). Fixed on `/insights/rookies` (`fetchRookiesDefault`) and `/insights/candy-mlb` (`fetchCandyMlbDefault`, gated on the Market section). ~30 `fetched_at: new Date()` sites exist, but most are on a success-only path (API routes return `boardUnavailable` first). **The population that matters is the stamps that RENDER on failure, and the built-render smoke now measures that directly** (testing-and-ci.md end).
- 🚨 **`/insights/pack-drops` was SUBSTITUTION:** `scoreDrop` caught a failed `get_pack_drop_pricing` and priced every edition off Vaultopolis's `estimatedValue`, so the board rendered as RPC's own scored board, stamped fresh. **A failed read of OUR pricing now throws `PackDropsIncompleteError`** (like a failed composition read). A SUCCESSFUL read that does not match an edition still falls back per edition (`used_fallback`), which is the stated design. **The discriminator: "read failed" vs "read ok, this key unmatched".** A `catch` that sets the result to `[]` makes the first look like the second. Two tests that pinned the fallback were INVERTED.
- Also from the same cold pass: `/insights/squeeze`'s empty state ("No editions match those filters.") did not consult `degraded` even though its KPI strip did. **Fix per VALUE, and the empty state is a value.** `/insights/cross-collection` printed "Top 0 TS sets": no count in prose without rows.

## The write side, night of 2026-10-09: a failed row is not a duplicate, a cursor written early must be rewound, an anonymous route may create but never rewrite

Found by three read-only audits and verified by hand (ledger 10-09 ~10:17 → 11:20 PM PT). Each lesson is one shape seen in several places:

- ⛔ **In a row-by-row retry after a failed batch, only a 23505 is a duplicate.** `if (singleErr) duped++` (Top Shot) and `if (!se) rowsWritten++` with no else (All Day, Golazos) filed statement timeouts, pool exhaustion and missing partitions as "already recorded". The cursor then advanced past the block, and the run said ok:true. Use `lib/pipeline/row-insert-failures.ts`. A **transient** failure holds the cursor (re-reading is idempotent because dupes 23505-skip). A **permanent** one (CHECK/type/FK) fails the run with its code; it must not hold the cursor, because one poison row would stall the lane.
- ⛔ **A lane that writes its cursor BEFORE its inserts cannot "hold" it: it must REWIND it on a failed write.** The Pinnacle sales indexer rewinds to just below the earliest failed block. The trades indexer also walks backwards in backfill mode, so it resets to where the tick started, which works in either direction.
- ⛔ **A dedupe that runs only in ONE writer's direction leaves twins whenever the OTHER writer lands late.** `sync_sales_from_atlas` skips a sale when a row for the same NFT exists within ±10 min, and it waits 2 h for the indexer. After the 09-10 and 09-18 indexer outages, though, the on-chain catch-up inserted 485 rows AFTER the Atlas rows, and nothing deduped in that direction. ⭐ **And the dupe detector was structurally blind to them:** `check_topshot_dupe_sales` groups by `transaction_hash`, and an Atlas row has none. Ask what a duplicate detector's KEY is silent about (#68 note; the fix is held for Trevor).
- ⛔ **A purge gated on "something landed" deletes what failed to land.** The listing caches purged `cached_at < run start` whenever `upserted > 0`. A failed batch beside a successful one kept its live listings on the old timestamp, and the purge removed them as stale. Gate a purge on ZERO write errors, not on a positive count.
- ⛔ **An ANONYMOUS route keyed on an unproven identifier may CREATE a row, never REWRITE one.** `POST /api/subscribe` upserted on email, so anyone could reset another subscriber's opt-out (re-mailing them), flip their preferences and rotate their unsubscribe token. Only a click from the inbox (verify) may reverse an opt-out. The same shape appeared as `POST /api/wallet-cache` writing body-supplied holdings into any wallet's cache behind just a session; it is retired.
- ⛔ **`Bearer ${process.env.X}` in a compare fails OPEN when X is unset** (the expected value becomes "Bearer undefined"). Use `bearerMatches()`; a ratchet bans the bare form.
- ⚠ **A "saved" wallet is not an "owned" one**, and a guard that treats it as owned is only as strong as the save path (anyone can save any address). Open as #176 because the fix collides with a standing decision.

## SUBSTITUTION, night of 2026-10-09/10: a named collection must never be answered by another one

Two read-only audits and hand verification (ledger 10-09 ~11:55 PM → 10-10 ~12:45 AM PT). Each lesson is one shape found in several places:

- ⛔ **A PRESENT but unknown collection is refused; only an ABSENT one may default.** `MAP[x] ?? TS_UUID`, `ALLOWED.has(x) ? x : "all"` and "null UUID = no filter" each answered `?collection=bogus` with Top Shot's, or every collection's, data under the requested label. Found on `/api/alerts`, the alert "View" link, five concierge tools, `/api/analytics/wallets/net-marketplace`, `/api/collection-moments` (Top Shot moments beside an all-collections FMV total), `/api/cost-basis`, `/api/market/hot-editions` + `/whale-watch`, saved-wallets / recent-searches, and the collection ticker. Five tests had pinned the fallback and were INVERTED.
- 🚨 **A bracket read on a plain-object map is a SUBSTITUTION vector, not just a crash risk.** `COLLECTION_UUID_BY_SLUG["constructor"]` is `Object`, a function, so it is truthy and passes `if (!uuid)`. `JSON.stringify` then DROPS a function value from the RPC body, and the parameter falls to its SQL default: the Top Shot UUID, or NULL = every collection. On the admin FMV haircut that meant a live run over EVERY collection. Read every registry map with `ownLookup` (`lib/safe-lookup.ts`) or `getCollectionUuid` / `toDbSlug` / `fromDbSlug`. **`key in MAP` has the same hole**; use `hasOwnProperty`. The ratchet `registry-map-reads-are-own-property` bans the bare form at zero.
- ⭐ **Ask what a parameter's SQL DEFAULT is before letting it be omitted.** A dropped argument is not "no filter" when the function defaults it to a collection.
- ⛔ **A client and its route must share one vocabulary, pinned by a test that reads BOTH.** The collection-table bell and `/dashboard/alerts` sent `below_price` / `below_fmv_pct`, which `/api/alerts` rejects, so neither surface ever saved an alert, and every click said "Failed to set alert". Component tests had pinned the failing request body. `alerts-post-vocabulary-matches-the-route` reads the route's `ALERT_TYPES` and walks every client that POSTs to it.
- ⚠ **A UI option the backend cannot deliver is a false offer.** `/dashboard/alerts` offered a "both" channel. The route stored it as email, and the dispatcher looks up one `notification_channels` row per channel, so it never sent to both. The option was removed.
- ⚠ **A new TEST file can red `main` through a repo-wide META-guard.** `guards-do-not-shell-out-to-grep` reds any test that discovers files through a shell (`git ls-files` included). Use `walkSourceFiles` / `filesMatching`, and run the FULL suite before pushing a new guard.

## Partial sets and write-backs, 2026-10-10 (~12:50 → 1:20 AM PT)

Two read-only audits (paged reads; load-then-write-back), each finding traced by hand:

- ⛔ **A paging loop that `break`s on a mid-walk error and then FALLS THROUGH to a "something was read" check persists a PARTIAL set.** fmv-recalc only failed the run when the page came back EMPTY, so one failed chunk next to a good one priced editions from a truncated set, and under `.order("id")` the newest sales are the ones dropped. **The skip condition must be "any chunk failed", not "nothing came back".**
- ⛔ **A paged read that never binds `error` turns a failed page into a SHORT page,** and the loop's natural end. Downstream "deactivate what we did not see" logic (candy-offers) then acts on a partial set. Bind the error and gate the destructive step on it.
- ⚠ **A runaway ceiling is a SIZE claim.** Two 60,000-row ceilings sat below the largest wallet (61,512). Leaving a walk with every page full is a truncation; flag it (`degraded`, `truncated`, skip the filter), never treat it as the end.
- ⚠ **`.order()` on a value column is not a paging order.** On the Panini board, 4,988 of 5,217 rows share an FMV with another row. Measure the ties before deciding a tiebreak "doesn't matter".
- ⛔ **A full-row UPSERT is a WRITE-BACK of every field the caller left out.** `/api/email/subscribe`, profile bio POST and saved-wallets POST each reset omitted fields to null or defaults: the digest wallet on every settings save, `favorite_team` on every profile save, a wallet's nickname on every re-save. **An existing row gets only the fields sent; defaults belong to a NEW row** (update-then-insert, or insert-if-absent with `ignoreDuplicates`). A blank form field ("no nickname typed") is not "clear my nickname".
- ⛔ **A form that loads state must refuse to SAVE after a failed load.** `/dashboard/notifications` showed an error banner over a form of defaults with a live Save button; the test file's own comment named the hazard and asserted nothing about it.
- ⛔ **Delete-then-insert loses the set when the insert fails.** Write the new set first, then delete only what you did not write (the R123 order, now on `/api/profile/teams`).

## A correction that exists for ONE reader is not a fix for the others (2026-10-10, ~1:50 → 2:05 AM PT)

`allday_listings_sold_after_listing` was built on 09-22 to name All Day GHOST listings: rows still "open" in `cached_listings_v2` because the moment sold through a different listing, so that listing never gets its own ListingCompleted. Only `allday_edition_floor_ask` read it. On 10-10 the other readers were still counting ghosts: **50 of the top 50 sniper deals** (stale cheap asks rank as the deepest "discounts"), the **Market editions board** (floor wrong on 282 of 500 editions, listed count on 332), **1,464 edition pages** ("N listed"; 25 showed listings when every one was a ghost), and the **moment page** "Listed $X". Each now anti-joins the ghost set (`20261010085726`, `085932`, `090525`; `fetchActiveListingAsk` checks the NFT's latest sale).

- ⛔ **When you build a correction set (a ghost list, an exclusion table, a "known bad" view), grep EVERY reader of the corrected table, in SQL (`pg_proc.prosrc ILIKE '%<table>%'`) and in app code, and wire them all, or the correction protects one surface while the rest keep publishing the defect.** `prosrc ILIKE '%cached_listings_v2%' AND NOT ILIKE '%sold_after_listing%'` was the census that found the remaining three.
- ⭐ **Measure the defect as a share of what the user SEES, not of the table.** Ghosts were 11 % of open rows but 100 % of the sniper's first page, because a stale ask is by construction the cheapest.
- ⚠ **Prove the attribution with a no-change control on the same instrument:** recompute with the function's own filters but WITHOUT the fix. It matched 500/500, so all 282 differences were ghosts.

## Discarded WRITE results — the write side's unreadable statement (2026-10-10)

⛔ **`await sb.from(t).update(...)` with nothing bound cannot see its own failure, and a `try/catch` around it is dead code: supabase-js RETURNS its error.** The R120/R123 rules above cover writes whose error is swallowed after being read; this is the shape where it is never read at all. 49 sites in app/ and lib/ on 2026-10-10. The consequential ones: retention emails storing an unsubscribe token through a discarded update; Telegram `/unlink` answering "Unlinked"; early-access answering "active"; four cursor writers logging progress the state row never got (one behind a try/catch its own comment called "the durable one"); a breaks chunk sealed on-chain but unrecorded, at `ok:true`.

- **Ban at zero:** `__tests__/supabase-write-results-are-bound-or-marked.test.ts` walks app/, lib/ and components/. Suppression is `// write-discarded: <why the failure is harmless>` within three lines above the `await`, and the reason is mandatory, because the marker is a claim a reviewer must be able to check. Telemetry (`pipeline_runs`, `usage_events`) is the usual honest case.
- ⭐ **A READ that gates contacting a person fails CLOSED.** The same crons' unbound subscriber read made a failed lookup look like "no row", which skipped the unsubscribe check. `lib/email/recipient-guards.ts` answers "do not send" to anything it cannot confirm: a skipped send is retried next run, a wrong send cannot be taken back.
- The edge functions (`supabase/functions/**`) are outside the guard; on 10-10 their 4 sites were all on dormant or minor lanes.

⭐ **Unblocking a path exposes the next defect on it (2026-10-10).** The dashboard alert modal's POST 400'd on a stale alert-type vocabulary, so nothing downstream of the 400 had ever run. Fixing the vocabulary made the save succeed, and the body had never carried `collection_id`, so a non-Top-Shot pick saved as a Top Shot alert. When a fix turns an always-failing request into a working one, re-read the whole request it now completes, and the callers of everything it now reaches.

⚠ **AN EQUAL-WEIGHT MEAN OVER ONLY THE ITEMS THAT TRADED IS SURVIVORSHIP, AND IT FABRICATES AN EDGE (2026-10-10).** Panini's
guaranteed-contents pack EV first valued a slot as the mean of its candidate editions' 90-day median sales over the
editions that SOLD. The editions that sell skew to stars: the WC White Sparkle /8 pack read $366 EV against a $250 floor —
a +$116 "rip edge" — on 113 of 186 editions. Every candidate now counts, with unsold ones at the slot's lowest sold median
(`20261010230046`): $223 vs $250. When a published number is a mean over a population, ask what the MISSING members are
worth before trusting it, and bias the imputation conservative where the number drives a buy/rip claim.

⚠ **A WINDOW OVER A LAGGED FEED IS NOT A TOTAL (2026-10-10).** `panini_sales` reaches RPC only as the walk re-reads each
card (~5 days), so per-day coverage on 10-10 read 98 % for 10-03 but 24–42 % for 10-05..10-08 and 0 % for the current day.
A 24 h / 7 d Panini volume would be mostly missing yet render as a fact, so Market Pulse has no Panini row by decision,
and the Top Sales board says Panini's last few days are incomplete whenever Panini can be on it. Same family as the
change-only-feed window above: check a feed's ARRIVAL lag before summing a recent window of it.

⚠ **AN ENTITY RECORDED ONLY IN ITS FIRST-SEEN STATE IS LOST WHEN ITS WHOLE LIFE FITS IN ONE TICK (2026-10-10).**
`topshot-offers-indexer` wrote an offer when it saw OfferAvailable and flipped it on OfferCompleted, but skipped an
offer created AND completed in the same tick as "not open" — and the flip then no-op'd on the row that was never
written. ~25 % of accepted Top Shot offers since June had no `offers` row (24k), while the fill SALE still landed
through another step, so no count went to zero and nothing alarmed. **Write the entity in its final state when
creation and completion arrive together; never let "not in the live set" mean "not recorded".** Any create/complete
state machine with a polling cursor has this shape (listings, loans, packs). The tell was a JOIN, not a count:
fills whose offer had no row. Case: known-issues #189.

### A crash an ERROR BOUNDARY shows is invisible to the beacon unless the boundary reports it (2026-10-11)

React does not re-raise a boundary-caught render error to `window.onerror`, so `ClientErrorBeacon`'s listener never sees it. Until 10-11 only `global-error.tsx` posted anything; `app/(collections)/[collection]/error.tsx` and `pack/dist/[distId]/error.tsx` only `console.log`ged in the browser — every crash they rendered was recorded NOWHERE. **Every boundary now calls `reportBoundaryError(error, "<boundary>")`** (`components/telemetry/ClientErrorBeacon.tsx`), which posts the same `client_error` payload with `source = <boundary>:<digest>`. ⚠ **There was also no root `app/error.tsx`**: a render error on any non-`/[collection]` page fell through to `global-error.tsx`, which REPLACES the root layout (header, mobile nav and concierge gone). A new boundary at a new segment must call the reporter too — pinned in `__tests__/component-root-route-error-boundary.test.tsx`.

### A failed read of the reader's OWN balance rendered as zeros — `/rewards` (2026-10-11)

`getRewardsSummary` discarded `error`; the route sent `summary: null` at 200; the page coalesced `?? 0` into "0 pts", a 0 balance and "Lifetime earned 0". `get_rewards_summary` is an AGGREGATE — it returns an object (zeros included) for every real user — so null is never a genuine answer. The lib now throws, the route bounds the read (`boundedRead`) and answers `apiErrorResponse`, and the page's existing "Couldn't load your rewards" branch fires. ⭐ **When a function can only return null on failure, null IS the failure flag — check the function's shape before deciding a null is "empty".**

### ⛔ Two rules that each name the OTHER as the backstop (2026-10-14)
`deleteUnseenWmcRows` refused an empty walk and a >90 % delete, saying "genuinely emptied wallets stay with the 14-day prune_stale_wmc() backstop". The prune EXCLUDES active seeded wallets, which are the most-viewed profiles. For them nothing retired sold moments: 9 tracked wallets were found showing ~4,000 moments they no longer held. Each rule was right on its own terms; the population that BOTH excluded had no owner. **Before trusting a "left to X" comment, read X's own predicate.** The fix proves the case instead of widening the backstop: an independent `getIDs().length` (`lib/chains/flow/wmc-empty-proof.ts`) must show "present, 0" or equal the walk's count before rows are retired.

### A control the backend never reads is a false promise — and a day is not an event (alerts, 2026-10-14)

Two defects in one surface, both invisible to every instrument. (1) The /alerts form offered **"Cadence: Instant / Daily digest / Weekly digest"** for months; no code read `alert_subscriptions.cadence`, so every alert behaved identically whatever it said. Its component test sat behind `if (select)` and passed with no select at all. **A user-facing setting is a claim about behaviour: assert the control EXISTS and that its options EQUAL what the backend implements (one shared module — `lib/alerts/notify-mode.ts` — feeds the form, the API, the concierge and its dictionary).** (2) `dispatch_due_deal_alerts` deduplicated on `to_char(now(),'YYYY-MM-DD')`, so an unchanged listing became "new" every UTC midnight: one edition went to one subscriber 15 evenings running. **Key a notification on the EVENT (here the listing: moment + ask), never on the clock, and read prior deliveries to decide "changed", so re-keying does not re-send every standing condition once.** Same-day tests cannot see a per-day key — the pin's case 9 ages the rows to yesterday, which is exactly what a real night does. Fix: `20261015002500` + `20261015000038`; ledger 10-14 ~5:40 PM PT.

### `COALESCE(value, 0)` inside an aggregate is the fabricated zero, born in the VIEW (Pack Reality, 2026-10-14)

`mv_topshot_pack_reality_stats` / `_dist` read `COALESCE(pack_rips.pull_value_usd, 0)`, so the 7,012 rips the pricer could not value (of 63,212 in 60 days) became $0 pulls. The public headline "11% delivered nothing", its KPI, its "$0" bar and the /insights hub card were **100 % fabricated — 0 rips actually pulled $0** — and the median/mean were dragged down with them. Every TS helper was satisfied: the API faithfully passed on a number the database invented. **An unknown is excluded from an aggregate and counted beside it (`priced_rips` / `unpriced_rips` / `unpriced_pct`), never folded in as 0.** Sweep for it in `pg_get_viewdef` (`COALESCE\(<value col>, \(0\)::numeric\)` in a view that also aggregates), not only `?? 0` in TypeScript; on 10-14 the only other hits were the pack-EV-corrected views, where a $0 for an unpriced edition is the documented lower-bound design with coverage published beside it. Fix: `20261015015411` (v2 MVs, views repointed); found by the mobile sweep's `dollarZero` counter.

### A fix that moves a surface to a new SOURCE must enumerate every READER of the old one (2026-10-14, twice in one evening)

Both live defects the 10-14 rendered sweep found were the MISSED HALF of an earlier, correctly-closed fix. **#74** (10-10) moved the Top Shot pack TABLE onto the live Atlas lane (`topshot_atlas_dists`), but the dist DETAIL page's Packs remaining / Depletion / Pull odds kept reading compute-topshot-pack-ev's v20 metadata, frozen 2026-08-28, for 4 more days, under a footer saying "from the live remaining pool". The **09-06 closed-market chrome fix** reached the ticker and the Tools grid but not the /ufc/overview About card, which went on promising "the sniper catches fight moments priced below market". Neither earlier fix was wrong; each fixed the reader it was pointed at. **When a source dies or is replaced, grep for every reader of the OLD source (the metadata key, the column, the claim's words) and list them in the fix; a guard keyed on one panel's tokens cannot see a sibling panel phrased differently** (the About card has no liveness token, so `MARKET_LIVENESS_CLAIM` passed it; the arm added that night carries a trading-claim pattern). Fixes: `003d8a4f8` (pack counts, verified live: 5048 → "134 of 22,068 · as of 17h ago"), `8c7756be3` (About card + market-cap "Unknown" cause).

### A window with no INDEXED sales is not a $0 market — say what was indexed, and when (2026-10-14, three surfaces)

Candy MLB read "Volume $0.00 · Sales 0 · Buyers 0" (Market Pulse, 24 h), "24h Sales Volume $0" (collection overview) and, through `get_market_movers`, would have let the concierge say "nobody traded". Every helper was satisfied: the read succeeded and the sum over zero rows IS zero. The claim was still false-by-COVERAGE: Magic Eden's own feed had gone silent (newest activity 10-12) and the OpenSea lane is parked without a key (#58), so RPC knew nothing about the market in that window. **A zero from a feed is a statement about the FEED.** Fixed by naming it: Market Pulse "No sales indexed in the last 24 hours. Last indexed sale: <date> ET." (`get_market_pulse_windows` gained `last_sale_at`, `20261015022439`); overview "None indexed" / "No sales indexed in the last 24h"; the concierge tool result marks empty windows `no_sales_indexed` with a phrasing note. `lib/market/hub.ts` already did this (it reads `fetchLastSaleAt`), which is how the gap was visible. **Tell: a `$0` or `0` sitting on a collection whose sale feed is single-venue or thin. `$0` survives only where the feed reported sales at $0.** Found by `scripts/qa/mobile-sweep.mjs`'s `dollarZero` counter; read each hit to its source (the other $0 hits that night were real: a bid exactly at the floor, filter copy).

### Two senders for one notification: fixing the rule in one leaves the repeat alive in the other (FMV alerts, 2026-10-14)

Per-edition FMV alerts re-fired every 6 h while a condition held. The canonical outbox (`dispatch_triggered_fmv_alerts` → `alert_deliveries` → `alerts-send`) was given fire-on-TRANSITION semantics (`fmv_alerts.armed`, `20261015053922`). But `/api/check-alerts` — the OPS pipeline-alert route — ALSO read `check_triggered_fmv_alerts` and emailed users itself with its own 6 h cooldown (and a Top Shot Sniper link on every collection). Left in place, it would have kept the exact repeat the fix removed; both "worked", so nothing alarmed. It is now the OPS plane only. **Before changing WHEN a notification fires, grep every caller of its DETECTOR, not just the sender you were pointed at.** Same pass found channel `'both'` (legal per the CHECK, offered by the concierge) resolving NO target in the outbox (a `notification_channels` lookup WHERE channel='both') and being stamped as handled — a silent non-delivery that the second sender had been masking.

### A placeholder is a VALUE, so `??` never falls through it (Pack Sniper, 2026-10-17)

Dapper's pack search sent no `distribution` node for 30 of 50 Top Shot sniper rows. `fetchLivePackListings` then filled placeholders ("Pack #<distId>", tier `common`, no image, ONE slot), and `getPackDeals` merged with `lst.momentsPerPack ?? ev.slots ?? 1`. The placeholder `1` is not null, so the stored 10 slots were never reached. A 10-slot rare "Run It Back: Origins Premium Pack" was published as an untitled 1-slot common and flagged `single_slot_chase`. Nothing failed and every row rendered. **A default written at the PARSE layer is indistinguishable from data at every layer after it.** Either carry which fields the upstream actually sent (`PackListing.liveFields`, now read by `getPackDeals` to fill only the missing fields from `pack_table_rows`), or leave them null. Never `??`-chain behind a field a parser may have defaulted. Grep for the tell: a `?? <literal>` in a mapper whose output is later merged with a second source. Tests: `__tests__/pack-deals.test.ts` "a live node with no distribution".

### An EMPTY read of a table whose only writer is DEAD is a failed read, not an answer (Fast Break, 2026-10-18)

`nba_games` has one writer, `sync-nba-projections`, and every upstream it calls (DraftKings, cdn.nba.com, ESPN) has 403'd Supabase's egress since 2026-08-04 (#8). Three surfaces read the empty table and published the NBA's schedule from it: the Fast Break page ("No games tonight"), `/api/fast-break/today` (`no_games_today`) and the public `/nba/fast-break` ("No NBA games on <date>"). From tip-off that would have been false every game night. The optimize route had the fix since 10-03; the other three never got it, because the read itself SUCCEEDED, and every helper in the honesty table keys on a failed read. **Fix: an empty result asserts absence only when the table's writer demonstrably ran recently** (`lib/fast-break/nba-feed.ts`: `sync-nba-projections` ok within 36 h; a failed or unreadable check counts as NOT fresh). ⭐ **Test for this class with the WRITER, not the read: for any "none / no X" copy, name the table's writers and check their last success.** The same pass found `fast_break_runs` has no writer at all (2 hand-inserted rows), so "We'll surface the next run as soon as Top Shot opens it" promised an automation that does not exist.

⚠ **UPDATE 2026-10-23 — `nba_games` now has TWO writers** (#8): the free ESPN pg_net lane `nba-espn-projections` and the failing edge lane. `lib/fast-break/nba-feed.ts` accepts either (`NBA_FEED_PIPELINES`, `.in()`); see the next lesson.

- ⚠ **A census of a table's READERS by grepping the table name cannot see a FALL-THROUGH** (10-18 ~2:49 PM PT). `/api/market` named `cached_listings` only in its legacy branch; which collections reached it was decided by a dispatcher returning `null` (no arm), so a census of "who reads v1 for Golazos" listed only the concierge, and the Golazos Market page — the biggest reader — was missed. Enumerate the DISPATCH (which keys get an arm, what an absent arm or an empty answer does), not just the textual readers.

### ⛔ A READER PINNED TO ONE WRITER'S NAME HIDES THE NEXT WRITER (Fast Break, 2026-10-23)

The ESPN lane went live at 8:35 AM PT writing 281 rankable projections for 12 games, and every Fast Break surface would still have said "projections unavailable" that night: both routes read `nba_player_projections` with `.eq("source","draftkings")`, and the feed check above named only `sync-nba-projections`. The database side was verified end to end (a SQL optimizer call returned a real lineup) — on a function the site does not call. Found only by reading the ROUTES' queries; caught live with a signed-in POST (`dataStatus: "ok"` after `0262dd4`). **Rule: when you add a writer (a source, a lane, a pipeline name), grep every READER for the old writer's name — `source =`, `pipeline =`, a hardcoded constant — and prove the change through the caller the site actually uses, not a sibling path.** The fix keys the read on the property that matters (`proj_fp_dk NOT NULL`, made one-per-player-per-date by trigger `nba_projection_single_rankable`, draftkings > espn > other), not on a writer's name. Pin: `__tests__/fast-break-reads-rankable-projection-any-source.test.ts` records the filter CALLS, so a permissive mock cannot pass it (all 4 red on the old code).


## FMV confidence is INTERNAL — never shown to a visitor (Trevor, 2026-10-18 8:35 PM PT)

"We shouldn't have anything user-facing that shows our confidence in the pricing. That should just be for internal use."

- **No page, component, OG image, meta description / JSON-LD, tooltip, aria-label, legend, filter or sort control shows an FMV confidence tier** (HIGH / MEDIUM / LOW / ASK_ONLY / STALE / SALES_ONLY / NO_DATA), the word "confidence" about an RPC price, or a confidence-coloured / dimmed price. Admin pages (`/admin`) are internal and keep it.
- **Thin prices show PLAIN** (Trevor's call): the label goes, the price stays. Prices the code already WITHHOLDS stay withheld — the gates are internal logic and did not change.
- **Facts are not a tier and stay**: "N sales in 30d", "last sale X days ago", "from a listing, not sales", pack-EV coverage %. Frame them as facts, never as "Confidence".
- **The concierge** uses confidence to decide what to say and states only the facts behind a price; it never names a tier or quotes a coverage/confidence share (`FMV_METHODOLOGY_BLOCK`, `lib/concierge/ui-field-dictionary.ts` `fmv.confidence`).
- **The public JSON API keeps its `confidence` field** (Trevor: nothing that reads it breaks); the `/analytics/api` docs no longer document it.
- Guard: `__tests__/no-user-facing-fmv-confidence.test.ts` — ban at zero over every rendered `.tsx` in `app/` + `components/` (only `/admin` and the JSON `app/api` routes exempt; `app/api/og` is IN), with the admin pages as a live positive control. The older `invariants-no-confidence-chips` (07-11, four chip shapes) still runs.
- Judgement calls made 10-18: the sniper toggle reads **Sale-priced FMV only** (was "Verified FMV only" — trust framing; the filter is unchanged); Underpriced Serials no longer shows the tight/coarse split (`~`, "est" tag, Tight-only filter, "trustworthy"/"directional" copy) — the featured strip still orders by it internally; the overview "Priced from Sales" tile stays (a basis fact).

### ⚠ A FRESH STAMP LAUNDERS A COLUMN DEFAULT (2026-10-19)

An hourly writer that copies a counter into a snapshot gives a DEFAULT the snapshot's fresh timestamp: `refresh_atlas_pack_ev` / `refresh_container_pack_ev` copied `pack_distributions.total_sealed` / `depletion_pct` — `0`/`0` defaults on 1,093 never-read Top Shot dists — into every snapshot, and "0 unopened at 0 % (as of 11:25 PM)" reads as measured; the pack OG card printed "0% sealed packs sold" on 62 dists (8785: 9,431 opens observed). The tell was a PERFECT CORRELATION: 62 of 62 refuted snapshots had no minted count, and 0 of 1,093 minted-0 dists carried any non-zero counter. Fixed at the WRITER (`20261020060107`: no minted count → NULL) as well as the reader (counter checks) — a reader fix alone held only while its verdict matched.


### ⚠ A LISTED STAMP IS NOT A CHECK — and a warning keyed on its AGE accuses a live ask (2026-10-20)

All Day / Golazos asks are dated by `cached_listings_v2.listed_at`: when the SELLER posted. `askStampKind` already called that kind "listed", but three surfaces applied the stale-ask rule written for CHECK stamps to it: the edition page printed "⚠ ask unconfirmed 90d", the Market tab "⚠ 90d old", deal alerts "ask seen 90d ago — may be gone" — on asks the reconcilers re-verify every 2 h (V2) and weekly (V1, #198). Found because a floor chain-verified that morning (All Day edition 956, $8) rendered as unconfirmed. Fixed per surface (`750249b`, `49ae606`): a "listed" stamp renders "listed N ago", never the warning; tests pin it with a no-change control (a checked stamp of the same age still warns). **Rule: the threshold that turns an age into a warning is only meaningful for a stamp that measures OUR re-check. Branch on the stamp KIND before the threshold, everywhere the threshold is applied.** The deeper fix (date All Day asks by `verified_at`) is in nfl-all-day.md Next.


⭐ **SUPERSEDED THE SAME EVENING (10-20 ~5:35–6:40 PM PT, Claude Code cloud):** both collections' books are re-verified on chain, so the honest stamp is the CHECK, not the posting date. `floor_ask_verified_at` was added to both floor views and every ask-age surface reads it; `askStampKind` is now `checked` for All Day and Golazos and NO collection resolves to `listed` (the wording is kept, pinned unused). Golazos edition pages had been getting no ask at all from `get_edition_high_offer` on 275 of 400 sampled editions with a live floor. ⚠ **The first pass enumerated readers BY NAME and missed two** (`edition_current_ask` → price alerts; `v_insights_autographs.ask_seen_at`), which then carried a posting date under a "checked" kind for ~1 h (0 alerts sent). **Rule: changing what a KIND means changes every object that feeds it — find them with a tree walk over every definition, not from memory.** The guard now does exactly that.
- ⚠ **ONE `updated_at` ON A COMPOSITE ROW DATES ONE FIELD (2026-10-21, #206 f).** `get_edition_high_offer` returns `highest_offer`, `low_ask` and a single `updated_at`; for a base edition it dates the ask, for a `::` parallel it dates the OFFER (`par.at`). Every page that stamped the ask with it (`askVerifiedAt`) told a parallel's reader "5h old" about an ask last changed six days earlier whose listing had sold. **Before stamping a value with a timestamp from the same row, read which branch of the producer wrote that timestamp** — `lib/market/printing-ask-stamp.ts` reads the printing's own row instead.
- ⚠ **A CLIENT'S HONEST "UNKNOWN" BRANCH IS DEAD CODE IF ITS ROUTE ANSWERS 200 WITH A FALSE DEFAULT (2026-10-23).** `TeamFollowButton` had a "Follow unavailable" state keyed on a non-ok response since 09-26, but `/api/teams/follow` GET dropped its read error and returned `200 {following:false}`, so a follower was offered "Follow" and the honest branch could never fire. `/api/profile/follows` resolved a failed username read to `null`, so POST/DELETE answered **"User not found" 404 for a user who exists**. **Fix the ROUTE and the CLIENT together, and test the pair** — a client test that mocks a non-ok response proves nothing about a route that never sends one.
- ⚠ **A MODULE-LEVEL CACHE THAT STORES A FAILED READ'S FALLBACK MAKES A TRANSIENT ERROR PERMANENT FOR THE INSTANCE (2026-10-23).** `wallet-search`'s `getCollectionIdForSlug` cached `data?.id ?? null` without reading `error`, so one timeout dropped acquisition stats from every later search on that warm lambda. **Cache only a read that LANDED**; the test needs a fresh module import (`vi.resetModules()`), or an earlier test's warm cache hides the defect.
- ⚠ **A ROUTE WITH A SOURCE-FAILURE SINK IS HONEST ONLY IF EVERY DEAL-BEARING READ FEEDS IT (2026-10-23).** `/api/sniper-feed` notes failed sources into `sourcesFailed`/`degraded`, but `fetchFmvBatch` dropped both of its errors; an empty FMV map drops every Top Shot listing (`if (!fmvRow) continue`), so the leg emptied under `degraded:false`. Now `topshot-fmv`. **When a route has a sink, grep it for reads whose failure does NOT reach the sink** — the first one found was in the busiest leg.
- ⚠ **`.ilike(column, value)` IS A PATTERN, NOT AN EQUALITY (2026-10-23).** `_` and `%` in a username are wildcards (`a_b` matched `axb`; two hits make `maybeSingle` error). Escape `\ % _ *` and re-compare the returned value exactly, as `lib/auth/owner-key-guard.ts` and `/api/profile/follows` do. ⚠ Four `ownerKey` profile routes (`profile/teams`, `collection-breakdown`, `tier-breakdown`, `top-movers`) still match unescaped — their error halves are honest and their data is public; 0 live collisions on 10-23.
- ⚠ **`is_active` ON A SWEEP-FED TABLE IS NOT "LIVE" — and fixing ONE view over it fixes one view (2026-10-26, Candy parity).** The Candy whole-book listings sweep does not always flip a listing it stopped seeing: 108 of 1,498 `candy_listings` active rows were last re-seen 3+ days ago (oldest 07-26). `candy_listing_floor` already split `floor_usd` (every active row) from `confirmed_floor_usd` (re-seen in 12 h), but three readers used the wrong one or none: the Market tab arm (`candy_market_board`), the public Spreads view and the Deals view. All three were fixed on 10-26 (`app/api/market/route.ts`, `20261027023304`, `20261027031250`). **When you find a liveness gap, list every view and function that reads the table (`pg_get_viewdef … ilike`, `prosrc ilike`) before calling it fixed.** A gate relative to the book's own newest sweep keeps a sweep outage from rendering as an empty market.
- ⛔ **A TWO-WAY TERNARY ON A LEAGUE / COLLECTION IS A SUBSTITUTION WAITING FOR ITS THIRD VALUE (2026-10-26).** `league === "nfl" ? "nfl_all_day" : "nba_top_shot"` in `/api/cron/player-stats-sync` would have filed every MLB run as Top Shot the moment `mlb` was allowed. Use a map with no default (`LEAGUE_COLLECTION[league]`), so a new value is undefined rather than misattributed.
- ⚠ **A `SELECT DISTINCT (key, label)` MAP JOINED FOR ITS KEY IS A FAN-OUT (2026-10-26).** `get_badge_premium` mapped (edition, badge) and joined sales on the edition, so every sale of a two-badge edition counted twice: Top Shot Commons read +450 % for a true +265 % (5,447 map rows over 3,819 editions). DISTINCT the column you join on, not the row you selected (`20261027031432`).
- ⚠ **A READ-SIDE NORMALISATION FIX IS HALF A FIX WHEN THE WRITER FOLDS (2026-10-26).** The 09-19 digest fix applied `normalizeAddress` when reading `email_subscribers.wallet_address`, but `/api/subscribe` still lowercased on write. A base58 key destroyed at write cannot be recovered on read. This is the #128 rule again: grep the column's WRITERS.

## Two parity-pass lessons (2026-10-26, Disney Pinnacle ↔ Top Shot)

- ⛔ **"ACCEPTED, ALWAYS EMPTY" is substitution's quiet twin.** `/insights/top-sales?collection=disney_pinnacle` was a valid filter the validator accepted, and it answered with zero rows every time: Pinnacle sales live in `pinnacle_sales`, never in the `sales` table the board's view joins. The concierge then told collectors RPC had indexed N Pinnacle sales, "none of them on this board", which reads as "nothing sold for $100+" (147 had, in 30 days). The alert engine had the same shape on the write side: it accepted a Pinnacle alert it could never price (FMV and ask both read NULL for a collection with 0 `editions` rows). **For every value a filter or write path ACCEPTS, check its READ side returns rows for that value.** A guard on the accepted set is not enough.
- ⚠ **Before filing a gap as "no data at RPC", count it at the SOURCE, with a positive control.** On 10-26 three gaps were filed that way. Top Owners was wrong: the wallet cache held 2.7 % of minted copies, but the owner map built from mint events and sales covered them. Pack Sniper and Offers were right, and for an upstream reason: 0 listed Pinnacle packs (All Day 975) and 0 Pinnacle OffersV2 offers in ~300k blocks (All Day 378). It took one probe script per gap. "No honest source" is a claim about the first table checked.

## ⛔ An AVERAGE over an empty population is a FOURTH state, not a zero (2026-10-26)

Failed · empty · unrenderable · value — and for an average there is one more: **undefined over nothing**. A count of 0 and a total of $0 are true measured zeros; an average of them is not, and `$0.00` claims sales happened at $0. Six instances found and fixed in one evening, every one the same shape (`count > 0 ? total / count : 0`, `avg ?? 0`, or a server `avgPrice: 0` passed through):

- `/ufc/analytics` KPI strip — "Total Sales 0 · **Avg Sale Price $0.00**" (the server also emits `avgPrice: 0` over 0 sales, so gate on the COUNT, not on the field being present).
- Wallet Marketplace Breakdown Top Shot / Flowty cards — "0 purchases · $0 · **avg $0**"; the tier-volume tooltip "Avg $0 · 0 sales".
- `WalletProfile` "Avg loan size" — `$0.00` whenever the server omitted the field (the sibling "Avg APR" already rendered "—").
- Pack dist pages — "**PACK PRICE $0.00**" beside the page's own "No retail price" for reward / box-content packs (a stored 0 is "no price"; `legacyPackPriceIsKnown` in `lib/pack-dist-odds.ts`).

**Rule:** render an average (or any per-unit price) only when its own denominator is > 0, else "—". Leave the zero COUNT and TOTAL alone. Found by `scripts/qa/mobile-sweep.mjs`'s `dollarZero` census, then by grepping the expression, not the file. Tests: `component-CollectionAnalyticsClient` ("average of no sales", "NO purchases"), `component-WalletProfile` ("absent avg_loan_size_usd"), `lib-pack-dist-odds` ("legacyPackPriceIsKnown"), each red on the old code.

## Three All Day ↔ Top Shot parity lessons (2026-10-26, ~11:15 PM PT)

- ⛔ **A board seeded server-side with collection A shows A under a toggle set to B until B's read lands — and forever if it fails.** `/insights/first-mint` and `/insights/rookies` seed Top Shot's default view; a `?collection=nfl-all-day` / `?class=nfl-2025` URL (or a tab click) renders the seed under the All Day heading for a frame, and after a FAILED read the error replaces the table but the **KPI row keeps Top Shot's numbers**. Track which subject the data holds (`meta.collection`, a `heldClass` field) and gate rows, KPIs and the freshness stamp on it. Tests assert the absence of the A numbers (a KPI value, not a row name) after a failed B read — a loading-state test alone passed with the gate removed (planted defect, `rookie-index-nfl-2025-class`).
- ⛔ **A concierge METRIC MAP over per-collection boards answered every collection with Top Shot's.** `get_ecosystem_stat` first_mint / offer_spread fetched the bare board, whose default is Top Shot, from a Golazos or All Day question. Pass the collection where a leg exists; refuse (`unsupported_collection`) where none does. Same family as substitution in the Honesty section of CLAUDE.md.
- ⚠ **An unread count is unknown, not 0 %.** Top Shot's squeeze view COALESCEs a NULL `locked` / `burned` to 0, which would publish "0 % squeezed" for an edition nobody counted; the All Day team-squeeze arm and rookie index leave a NULL-count edition out instead (and sum circulation only over counted ones). ⛔ **Correction 10-27 ~5:10 PM PT:** this line first said All Day had NULL counts on ~165 / ~1,176 editions. Wrong — those are editions whose count is **0** (`count(*) FILTER (WHERE locked > 0)` was read as a non-null count). Re-read: 0 NULLs of 5,607; `locked = 0` on 165, `burned = 0` on 1,176. ⚠ Whether every 0 is REAL is not provable from the table: `allday-badge-ingest` writes `num(r.locked)`, which turns a missing Atlas field into 0 (the fabricated-value shape). The guard is therefore in the views, not the data.

## Two write-side lessons (2026-10-27, Claude Code cloud — wallet scans, Hot Floors snapshots)

- ⛔ **A "WE VERIFIED IT" STAMP WRITTEN AFTER EVERY RUN IS A FAILED READ PUBLISHED AS A MEASUREMENT.** Every wallet-backfill route called `record_wallet_backfill_scan` after the walk, whatever the walk did — so 29 UFC walks that died on a Flow 429 (10-26) stamped `wallet_backfill_state` "scanned now, found 0", and its readers (`check_wmc_ownership_freshness` "fully re-enumerated", `reconcile_allow_list_prewarm` "reconciled_empty", `golazos-discover-buyers` "never re-select") took that as fact. The walkers now return `scanned`, and a route records only when it is true; guard `__tests__/wallet-scan-record-gated-on-scanned.test.ts` (derived population — it found a fifth caller the author had missed). ⚠ **"Ran ok" is not "read everything":** an independent review then found SIX more outcomes the first cut still counted — a walk cut at a deadline, a swallowed per-row read failure, an empty list the proof read contradicted or could not confirm, a degraded custody walk, a non-array result coerced to `[]`, an "empty" retry after the parent proved ids exist. **Derive the stamp from the walk's own completeness, not from `ok`.** (Contrast: `stampLastRefreshed` is documented as a "we checked" pacing stamp, so stamping after an attempt is its contract — read the reader before calling a stamp a lie.)
- ⛔ **A SNAPSHOT THAT KEEPS ITS LAST ROW ON FAILURE NEEDS AN AGE GATE AT THE READER.** `refresh_*_hot_floors_snapshot` keeps the previous row on every failure (correct — never blank the board), which means a stalled lane would serve an arbitrarily old "last N days" as `ok`, with only a muted "updated N ago". The readers now refuse a row older than N missed refreshes (or undated) and compute live, bounded (`lib/hot-floors/snapshot.ts`, `lib/hot-floors/allday.ts`). Test fixtures for an age-gated read must use RELATIVE timestamps — a fixed `computed_at` turns into a red test two hours later.

## ⚠ An EARLY EXIT that logs nothing makes idle, dead and failing indistinguishable (2026-10-28, PT)

`/api/pinnacle/resolve-buyers` returned on "no work" and on a failed claim without a `pipeline_runs` row. Through the Dapper outage (no Pinnacle sales, so nothing to claim) the cadence watchlist paged `last run > 1440 min`: an idle lane read as a dead one, and a broken claim would have read the same way. **Every exit of a logged lane leaves a run:** no work is `ok` with 0 rows and a marker (`extra.no_work`); a failed precondition is `ok:false` with its error. A test that pins "short-circuits before any log" pins the defect; invert it.

## ⚠ A NAME is not an IDENTITY on a board row; a value priced ONCE from a first ask is a fabrication that ages (2026-10-29, PT)

Two cases from one live sweep, both rendering every field "correctly":

- **The parallel is part of the edition's name.** Six public Top Shot boards listed rows by `player · set` alone, so "Peyton Watson · Base Set" appeared twice on /insights/first-mint (a Rippled /4000 at 198× and the standard at 94×). Parallel rows were unnamed on every board: first-mint 254 of 519, squeeze 4,782 of 14,502. `editions.name` does not carry it. **Any row list keyed on EDITION must render `subedition_name`** (`setWithParallel()` in `lib/edition-parallel.ts`); the board views now carry the column (#216).
- **A value written once from the latest FMV keeps the FMV of the moment it was written.** 19 Top Shot rips held $2,700 each, the FIRST price of a Hexwave /25: ASK_ONLY at 0.9 × a lone $3,000 listing, priced 37 minutes after it appeared, worth $13.49 three weeks later. They made a $6 pack the pack-reality board's top "sleeper" at 2864% of model. The column is contractually CURRENT FMV, but its re-price leg covers ~1/8 of its population (#217). **The tell is a mean propped up by many pulls sharing ONE value** (19 × $2,700); a real chase hit is one pull.

## ⚠ "Updated <now>" stamps OUR read, not the source's; a flag from a second read must be PAIRED on its value (2026-10-30, PT)

- **A frozen upstream fails NOTHING.** Dapper's pack index stopped moving ~10-29 8 AM PT. `fetchLivePackListings` kept answering, `snapshot-pack-asks` kept diffing (0 changes), and every board kept rendering "Live asks · auto-refresh" with a fresh "Updated" stamp — while 430+ Top Shot packs sold on chain, some of them listings the board still offered (#218). No failure flag could catch it, because no read failed. **The tell needs an INDEPENDENT WITNESS**: a source the frozen one does not feed. Here that is on-chain `pack_purchases`: book unchanged ≥ 2 h **and** ≥ 10 chain sales since ⇒ frozen. Keep three states: frozen / checked-current / unchecked (`chainSalesSince=null` when the witness read fails — it never claims either way). A quiet market (All Day: 1 chain pack sale in 36 h) is NOT distinguishable from a frozen one by this witness, so it does not flag. Code: `lib/packs/pack-deals.ts` (`book`, `getPackBookFreshness`).
- **A flag looked up separately describes ITS snapshot, not your row's.** #215's "capped at sales" flag lives on `fmv_snapshots.algo_version`, which most read paths (market RPCs, the sniper feed, `edition_fmv_current`) do not carry. Resolving it with a second read (`get_editions_latest_fmv_wide`) races the row's own price: a newer snapshot, or a parallel keyed by its base edition, would lend its flag to a number it does not describe. **Pair only when the snapshot's price equals the row's** and treat a failed read as "not checked". ONE implementation: `lib/fmv-capped.ts` (it was four copies for an afternoon — grep for the expression).

## ⚠ An ABSENT map entry read with `!!` is a fabricated reading; a filter on a DENORMALISED name hides what it does not spell (2026-11-01, PT)

- **`!!locked[id]` turned "the chain returned nothing for this id" into "checked: unlocked".** The lock-check cron's Cadence script skips an id the wallet's collection cannot borrow (the moment left the wallet), so the result map simply lacks it, and `!!undefined` wrote `is_locked=false` + a fresh `lock_checked_at` on a phantom wmc row (#222; one 10-31 4:08 PM PT batch did it to `27315405`). Absent is the THIRD state — no reading — and it must be written as one: the cron now sends `null` (counted in `extra.absent_from_chain`) and `apply_lock_check_batch` keeps the flag but stamps. ⛔ **Do not "fix" an absent reading by skipping the write when the reader is a stalest-first rotation** — an unstamped row sits at the head of `ORDER BY …_checked_at NULLS FIRST` forever (the #128 trap). **Grep the expression:** `!!<map>[<key>]` and `<map>[<key>] ?? false` over a lookup that can legitimately lack the key.
- **A filter matched against a denormalised copy of a name silently drops every other spelling of the same subject.** The collection tab's player filter sent one spelling and `get_wallet_moments_with_fmv` matched `lower(player_name) LIKE …`; on the largest Top Shot wallet "Luka Doncic" found **7** Moments of the **593** held (586 stored "Luka Dončić") — the empty-ish result rendered as a fact, no read failed (#221). Fix: compare through ONE normaliser on every side — `public._norm_player` in SQL, its mirror `playerNameKey` (`lib/filter-match.ts`, parity test `player-name-key-mirrors-norm-player.test.ts`) in the dropdown and the client filter. Detail: player-identity.md.

## ⚠ A FLOOR compared against a SNAPSHOT must be counted AS OF THE SNAPSHOT'S STAMP — an all-time count refutes every snapshot of a thing still changing (2026-11-02, PT)

- **The pack page drops Dapper's tier counts when they claim fewer opens than we watched on chain — and every caller passed the ALL-TIME observed count against an Atlas snapshot up to ~2 days old.** On a pack still being opened, today's count runs past the snapshot, so the floor read "refuted" on exactly the packs people were buying: 11-02, 32 payloads dropped, 31 of them on sale, 21 consistent once opens were counted `sealed_at <= summary_fetched_at`. The DB-side check (`refresh_pack_supply_counter_checks`, `observed_by_tier`) had the as-of rule all along; the newer TypeScript path for the same property did not. Fix: `lib/pack-dist/observed-as-of.ts`.
- ⭐ **The tell: the floor's victims are ALL LIVE.** A refutation population that is 31/32 "currently on sale" is the lag signature, not a data-quality one — a genuine contradiction has no reason to prefer live packs. (Same reading as CLAUDE.md's "100 % of them being ONE status class names the missing re-check path".)
- ⚠ **Re-measure at the stamp before concluding either way.** The first as-of probe on the four flagship packs still read ~1 % short and looked like "the floor is right, nothing to fix"; the population query then showed 21 of 32 cleared. The 11 left are genuine and stay hidden.
- **Found by a layout monitor, not a data check:** the new mobile-layout case waited for the pack page's tier panel on a hardcoded live dist and timed out. A monitor's precondition failing is a finding about the precondition — read it before "fixing" the test.
- ⛔ **A cross-check floor fed by ONE primary source reads 0 — no check at all — when that source freezes (2026-11-03, `20261103022129`).** `topshot_confirmed_opens_as_of` counted only opens Dapper's pack index confirmed (right: a guess must never refute a primary source). Dapper's index froze ~10-29 (#218), so every pack of a drop minted after it was `not_found` and 8911's floor was **0**: Dapper's counts for that drop were admitted unchecked, and nothing reported it because a floor of 0 is always "consistent". Fix: count an open when ANY primary source names the drop (Dapper's index OR the on-chain `Minted` event, `pack_nft_mints.dist_id`) — 8911 0 → 701 against Atlas's 702. ⭐ **The tell: a validation floor of exactly 0 on a drop with hundreds of observed opens.** Ask of every "confirmed-only" filter which source does the confirming, and what it reads when that source stops.


## Added 2026-11-02 → 11-03 (Claude Code cloud, session_014vX7Q83…) — four shapes, each found live and fixed

- ⛔ **A DEDUP RECORD WRITTEN AFTER THE SEND IS NO DEDUP — claim first, by ORDER.** `/api/send-digest` read "sent this week?", called Resend, then inserted the record with the error only logged: two overlapping runs both passed the read, and a lost insert let every later run pass it again. Fix (`ad252ab8c`, `39e1186bd`): `claimEmailDelivery` in `lib/email/recipient-guards.ts` — an insert-only `status='sending'` claim on `alert_deliveries`' unique key BEFORE the send; no row back = another run holds it; a claim error refuses the send; a failed send DELETEs the claim; success marks it `sent`. A crash mid-send leaves the week skipped, never doubled. ⚠ `claim_pending_deliveries` takes only `pending`, which is what makes `sending` safe from the generic drain — check that before reusing the pattern on another table. Every email sender uses the helper; a new one must too.
- ⛔ **`alert_deliveries.alert_kind` IS CHECK-WHITELISTED — a NEW email kind must widen the CHECK in the same change** (2026-11-16). The claim is an insert, the CHECK rejects it, and `claimEmailDelivery` fails CLOSED: the recipient is skipped with a guard error, nothing is sent, and nothing else reports it. `signup_reminder` had never been allowed (latent since 07-24, hidden only because its flag was never set); `day1_onboarding` was added with it in `20261116143553`. Check `pg_get_constraintdef` on `alert_deliveries_alert_kind_check` before shipping a sender.
- ⛔ **A MODULE-LEVEL MEMO MUST NOT MEMOIZE A FAILURE.** `let p: Promise<…> | null` cached for the warm instance's life: a page error cached a PARTIAL map, a thrown fetch cached a REJECTED promise (every later call threw until a cold start), a failed font load pinned the fallback face on every OG card under the LONG cache header (`d6b29f54d`, `279e5be09`). Rule: memoize only a COMPLETE success; on failure clear the slot (`if (cache === p) cache = null`) so the next call retries. `lib/cache.ts` and `lib/og/official-mark-art.ts` already did this — copy them.
- ⛔ **A 200 WHOSE BODY DID NOT PARSE IS A FAILED READ.** `const json = await res.json().catch(() => null); if (!res.ok) …error…; setData(json)` publishes null as "No moments sold" / $0.00 / "No sealed packs held" / "Couldn't find that username" (five panels, `f349b4902`). Discriminate on `!res.ok || json == null` — or use `fetchJson()`, which already does. Test the shape with a `json: () => Promise.reject(new SyntaxError(...))` 200 and assert the ABSENCE of the empty-state copy (`__tests__/unparseable-200-is-a-failed-read.test.tsx`).
- ⛔ **AN EDITOR OPENED AFTER A FAILED LOAD IS A DELETE BUTTON** (the canon's "LOADS state and WRITES IT BACK", case 2026-11-02, `cf3a46e93`). The collection-profile bio editor rendered for the owner whether or not the profile read succeeded; it started empty and its save always sends avatar AND tagline, so one edit nulled the other field. Gate the editor on a read that SUCCEEDED (`bioReadOk`); "read ok, nothing saved yet" still opens it empty. Correct siblings to copy: `ProfileEditClient` (`loadFailed` hides the form), `NotificationsClient` (`onSave` returns early). The one full-replace route, `/api/profile/teams` POST, has a single guarded caller — a second caller must be guarded too.
- ⛔ **AN OWN-WALLET VIEW TAKES ITS WALLET FROM THE ACCOUNT, NOT FROM DEVICE MEMORY — and a 403 is not a 401 in copy** (2026-11-07, Trevor's binder). The binder's Packs and Sold tabs re-derived their wallet from `?wallet=` or the per-device owner key; on Trevor's laptop that key was an OLD wallet, so the tab asked for a wallet his account did not own, got 403, and told a SIGNED-IN collector to "Sign in" — a false account-level claim. The same device key fed a mount-time seed that searched in parallel with the account's saved wallet (last response wins). Rules: the page shell resolves the wallet once (URL > account's saved wallet > device key) and passes it down; a device-memory fallback waits for the account's answer; 401 = "sign in", 403 = "not your saved wallet". And a card labelled WALLET counts the wallet (`total_moments`), never the filtered list beside it.
- ⛔ **A SHARED `[collection]` PAGE THAT CALLS AN API WITHOUT ITS COLLECTION GETS TOP SHOT'S ANSWER — and the hand-written JSON→state mapping is the last place a new field dies** (2026-11-10, signed-in walk; commit "collection tab: recent sales and filters are per collection…"). Three faces on one tab. (1) `CollectionRecentSales` fetched `/api/recent-sales?limit=15`; the route defaults an ABSENT `collectionId` to Top Shot (deliberate, for `/profile`), so the Golazos / All Day / UFC / Candy binder listed Top Shot sales under "Recent Sales". (2) `EditionRecentSales` sent `editionKey` alone, the key was looked up as a Top Shot edition, and every non-Top-Shot row concluded "No recent sales" — 0 without `collectionId`, 5 with, on an All Day edition that had sold that hour. The route now also answers `editionKnown: false` for an edition it cannot find, and the panel shows "—" (a Pinnacle pin's sales are in another table). (3) the tab's saved filters were one localStorage key for all collections, so a Top Shot player filter emptied another collection's binder (`lib/collection-view-storage.ts`). **Probe:** for every API a shared page calls, request it with and without the collection on a NON-Top-Shot key and compare. And the 11-09 `moments_with_cost` fix reached the route, the type and the compute helper but not the page: `CollectionTabClient` maps `/api/wallet-summary` field by field and dropped it (as it had dropped `lock_unknown_*`). `__tests__/collection-tab-passes-every-wallet-summary-field.test.ts` derives the field list from the lib type. All four reproduce anonymously in headless Playwright with `?wallet=<address>` and a seeded localStorage — no signed-in browser needed.
- ⚠ **CHANGING AN EMPTY-STATE STRING MAKES EVERY `not.toMatch(<old string>)` VACUOUS — grep the tests for the OLD copy, not only for failures** (2026-11-10). Renaming "No buyer-resolved accumulation…" reddened one test (`findByText`), and left a second one green that asserted a FAILED read does `not.toMatch(/No buyer-resolved accumulation/)` — true forever once the string is gone, so the failed-vs-empty guard on that panel would have stopped guarding. Both re-pinned to the new copy. Same pass, same class as the 11-10 entry above: the sniper's owned set (`/api/owned-flow-ids`, no collection → Top Shot keys) counted and filtered Golazos deals by Top Shot editions; ownership for every other board now comes from the collection-scoped `/api/wallet/edition-counts` (`sniperOwnedEditionKeys`). And an unstated FILTER is a false empty state: "Top Buyers (30d) — No data." sat on a `min_volume=100` floor while the top Golazos buyer had spent $95.35.
- ⛔ **"LATEST NON-NULL SNAPSHOT" RESURRECTS A PRICE THE ENGINE WITHDREW — a withdrawal is a NEWER row whose price is NULL, so a `fmv_usd IS NOT NULL … ORDER BY computed_at DESC` read walks straight past it** (2026-11-10). The All Day set tracker summed $78,407 of withdrawn prices into "cost to complete" across 196 editions (fixed `20261110173413`: read `edition_fmv_current`); wallet totals kept $90,867 across 491 moments in the HEADLINE because the cache writers all take the latest non-null and the readers fell back to the cached price under the label `NO_DATA` (fixed `20261110181426`: current row NULL + cached price NOT NULL ⇒ STALE, in all five total readers). **The correct shapes: `edition_fmv_current`, or the newest snapshot with NO non-null filter.** Sweep recipe (two regexes over `pg_proc.prosrc`, 14 + 40 functions) and the per-reader verdicts: inbox `2026-11-10T1840Z`. Three things that sweep taught: (1) **a deal board over LISTED editions is clean by population, not by code** — a listed edition prices as ask-only, so it is never withdrawn (0 of 4,486 / 495 / 5,000 rows); do not "fix" those on the pattern alone, and do not trust them if NO_DATA ever becomes possible for a listed edition. (2) **A perfect correlation named it**: all 474 cached rows on withdrawn editions were still priced — a missing path, not a lag. (3) **The first fix proposed was wrong** (re-label the cache): the readers took the CURRENT label and the CACHED price, so the label in the cache was never read — read the reader's `COALESCE` pair before designing a writer-side repair. Residue, recorded not fixed: seven readers show the cached last-known price with no stale mark (8 moments / $442 among signed-up users' wallets), and the binder row shows no price for the same moment.

- ⚠ **`withBoardBudget` IS A PAGE HELPER THAT SIX API ROUTES ALSO USE — its overrun now carries `code: RPC_READ_TIMEOUT`** (2026-11-13). The bare `Error` it rejected with matched nothing in `apiErrorResponse`, so `profile/top-movers`, `profile/collector-identities`, `players/follow`, `profile/account` and the two Panini walk crons answered their own bound firing as `internal`, non-retryable, 500 — the 09-04 `boundedRead` defect through a second door (Vercel: `code=internal detail=[…] read exceeded 8000ms`). A self-made deadline error anywhere must carry the shared code; pinned by `__tests__/board-budget-timeout-is-classified-as-a-timeout.test.ts`.

- ⛔ **A COMPARISON'S TWO SIDES MUST BE THE SAME SUBJECT — a SERIAL offer is not "at or above the floor"** (2026-11-14, #12361). The open-offers card flagged `at_or_above_floor` as `amount >= edition low_ask` for every offer type. For a bid on ONE serial, the edition floor is the cheapest DIFFERENT copy, so the chip "Buying now costs $0.69: the floor is at or under your offer" was false on **935 of the requester's 1,668** offers (all serial, ~$1 bids). Every helper in the honesty table was satisfied: the floor was measured, fresh and non-null. It was the wrong subject, the SUBSTITUTION face (CLAUDE.md). Fix: compare against what the offer can BUY (edition/parallel → the floor; serial → that Moment's own seen listing, positive-only), in `lib/market/open-offer-flags.ts`. ⭐ **The tell: a flag whose rate on one user is ~50× the population's** (274 of 500 vs 164 of 31,606). Found by running the feature on the REQUESTER's data, which the handoff's population-wide numbers could not show.

- ⛔ **A FAILED FILTER REFETCH THAT KEEPS THE PREVIOUS FILTER'S ROWS IS A SUBJECT SWAP ON THE CLIENT** (2026-11-14, /insights review). Top Sales, Deals, Trophies and Underpriced set `error` in their refetch `catch` and kept `rows` / `fetchedAt`; only the table read `error`, so the pills said "NFL All Day" while the KPI strip, featured tiles and 48 h rail showed every collection's whales. **A failed refetch clears what the old read owned** (rows, stamp, and any seed flag the KPIs gate on) — the same rule as a wallet switch (#5 below in the same sweep: a late answer must not land on a newer selection; guard with a sequence ref or `lastSearchedRef`).
- ⛔ **A 200 THAT CARRIES `meta.errors` / `degraded` IS A PARTIAL READ, AND EACH PANEL MUST READ ITS OWN SOURCE** (2026-11-14). Pack Reality's banner named the failed read while the +EV ranker below it said "No +EV packs right now." — the panels only checked whole-request failure. Analytics' "Unique Editions" the same: volume and sales had a fallback source, unique editions did not, so the degraded period comparison printed 0. ⭐ **The tell is a `?? 0` on a field whose siblings have a fallback and it does not.**
- ⛔ **A BUCKET THAT ABSORBS "UNKNOWN" IS A CLAIM** (2026-11-14, squeeze-check): the exposure function files an edition with no lock/burn data as LIQUID, so a wallet with zero coverage read "Bag is 100% liquid". Until the SQL splits it out, the page must not draw the split without data.
- ⚠ **A PROVENANCE FLAG THE RPC ALREADY RETURNS IS ONLY HONEST IF EVERY CALLER READS IT** (2026-11-14): `get_team_checklist_progress.wallet_cached:false` was gated by TeamChecklist and ignored by /my-teams ("0% · 0 / N owned"); collection-snapshot's `indexed:false|null` was read by the share page and ignored by its OG card ("$0.00 · 0 moments", cached ~a day). **Grep every consumer of the RPC/route for the flag**, not the one you are fixing.
- ⛔ **A GATE THAT A DECISION RETIRED SURVIVES IN EVERY READER NOBODY GREPPED** (2026-11-14): #59 moved wallet gates from VERIFIED to SAVED on 09-06, but `fetchBoundWallet` (/my-teams) kept `.not("verified_at", "is", null)` — 2 of 56 wallet-saving accounts have any verified row, so 54 were told to "add a wallet". When a gate is retired, `grep -rn verified_at app lib` the same day.
- ⛔ **AN ISR BOARD WITH NO CLIENT REFETCH IS DOWN FOR GOOD WHEN EVERY REGENERATION FAILS** (2026-11-15). `/insights/panini-premiums` (`revalidate = 3600`, server-only read, no public route to refetch from) failed EVERY hourly regeneration from 10-14 to 11-15 at the shared 8 s `BOARD_LIVE_TIMEOUT_MS` — `panini_serial_premiums` is ~4.5 s mean / 18.7 s max cold — so the page served its cached "couldn't load" for a month. Honest copy, but a dead board, and the top Vercel error group nobody acted on. Boards WITH a client refetch-on-failed-seed (#33: trophies) heal on load; boards without one do not. **Fix shape:** an hourly ISR regeneration runs in the background, so its read budget can be the role's (`fetchBoardForPage(…, timeoutMs)`; 25 s here, under service_role's 30 s and Next's 60 s prerender limit) — `070bd9eaf`. **Probe:** a rendered-DOM sweep of `/insights/*` for failure copy (all 39 clean after the fix); an HTTP 200 proves nothing.
- ⚠ **A cold-read 503 on a client fetch deserves ONE retry** (2026-11-15, Market tab): a bounded read that runs out of time on cold pages leaves the abandoned query warming them, so the second request usually succeeds. `fetchMarketOnceRetried` retries 503/504 only, once, after 600 ms; a second failure renders the same honest error. ⚠ A `networkidle` DOM probe fires DURING the 600 ms pause and reads the skeleton as "0 rows, no error" — wait for rows OR the error text explicitly.

## Added 2026-11-16 (Claude Code cloud, session_014vX7Q4X…) — the activity-review / funnel pass

- ⛔ **HIDING AN OFFER FROM A POPULATION IS NOT REFUSING THE ACTION.** `a137812` hid the Dame Time reward card from `internal_accounts`, but `/giveaways/<slug>` one link away still took the claim — and the drop had exactly as many packs left as eligible members, so one staff claim would have taken a member's. `904bedf` refuses at the action (all three claim paths, 403 `internal_account`, a failed read refuses). Refuse where the write happens; hide the offer second.
- ⛔ **AN EVENT THAT FIRES BEFORE THE READ CANNOT SAY WHETHER THE READ WORKED.** `search-executed` (collection pages) records that a wallet search STARTED, so a failed load and a wallet that loaded EMPTY were both invisible for months. Pair a start event with an outcome event that carries `ok` and the server's count (`search-result`, `d8c393b`). The same audit found two shipped features (#12359 serial search, #12361 open offers) with no event at all — "no logged usage" there meant "unmeasured", not "unused".
- ⚠ **`automated` IS NOT A COMPLETE BOT FILTER — the Panini crawler runs page JS with a browser UA.** It logged ~30 `anon-value-cta-shown` events in one afternoon, one lone page per fresh `vid`. Count distinct `vid`s with 2+ pages (`scripts/funnel-read.sql` row 10), and read our own Playwright/axe runs out by `metadata.automated` (25 of the first 31 shows).
- ⛔ **AN EVENT FIRED ON RENDER IS NOT AN ACTION — and a crawler that runs JS fires it too** (2026-11-17). `scripts/demand-read.sql` dropped crawler bursts only when a lone visit had NO other event; the signed-out edition prompt's `anon-value-cta-shown` (every collection from 11-16) fires on the Panini crawler's loads, so those visits passed as human: 482 browsers / 332 engaged for 11-10..11-17 against 229 / 82 real. The rule now ignores that event and counts a signed-in visit as engaged (`d001a83`). **Before adding a shown/impression event, check every reader that treats "has an event" as "a person did something".**
- ⚠ **Binders read different look-up parameters: the Panini binder (`components/collection/PaniniCollection.tsx`) reads `?username=`, every other binder `?wallet=` (CollectionTabClient / AutoSearchReader).** The 11-17 edition-prompt look-up sent Panini `?wallet=` and opened an empty binder; only a live click-through found it, because the form's unit test asserted the param it was written with. Use `collectionLookupParam()` (`components/auth/AnonCollectionValueCta.tsx`), and verify a new link into a binder by loading it (`3705da7`).
- ⚠ **A RATCHET THAT COUNTS `Date.now()` COUNTS IT IN EVENT HANDLERS TOO** (`insights-client-dates-are-hydration-safe-guard`). A duration measured inside a handler takes `performance.now()` (monotonic, and not the wall clock the guard exists for), not a suppression.
- ⚠ **A per-member funnel read on a QA account mutates nothing only if the route is propose-first.** `POST /api/profile/trophy/fill` returns the proposal without `confirm`, so the live signed-in check (main case full → `need: 0`) wrote nothing. Build new write routes propose-first so they can be verified live.

## ⚠ A NULL in a three-valued status CASE falls through to the SUCCESS arm (2026-11-18, PT — Claude Code cloud)

`readable := (status_code = 200 AND content IS JSON OBJECT AND jsonb_typeof(content::jsonb->'x') = 'array')` is **NULL**, not
false, when the key is absent (`jsonb_typeof(NULL)` is NULL; so is `NULL IS JSON`). A stamp written as
`CASE WHEN … WHEN NOT readable THEN 'undecodable' … ELSE 'ok' END` then skips the `NOT readable` arm (NOT NULL is NULL) and lands
on **`'ok'`** — an unreadable answer recorded as a clean read, and the row is never retried. Found live in
`pinnacle_sale_serials_tick` (present since 09-28, in the Studio version too), caught only because the port's test planted a
200-without-the-array answer. **Wrap every boolean that feeds a status CASE in `coalesce(…, false)`, and give the test a
200 whose body lacks the expected key.** Grep the expression, not the file: `AS readable` had one other live use
(`pack_seller_onchain_tick`), where the NULL path ends in `no_withdraw`, not a false ok.

## Added 2026-11-19 afternoon (Claude Code cloud) — three monitor lessons from one thread

- ⛔ **A MONITOR OVER A FILTERED POPULATION CANNOT SEE THE FILTER'S INPUT FAIL.** `pack_ev_board_max_stale_days` took max(age) over a public board whose MV keeps only snapshots < 48 h old: the value could never exceed 2.0 against a breach_at of 2, and a STALLED writer aged every row out, emptied the board, and the arm read NULL. **Measure freshness on the WRITER's table (newest row), never on a view that filters by freshness.** Re-pointed `20261119153000` (5 buffers, index-only).
- ⛔ **NULL IN A `value >= threshold` STATUS CASE IS A PASS.** The trust board's status fell to `ok` on NULL — the mirror of the 11-18 `readable` lesson above, at the monitor layer. Now `UNKNOWN` (`20261119163000`); the one arm legitimately NULL (a percentage over an honestly EMPTY board) became a COUNT, because a count over an empty set is a real 0 and a ratio over it is not. Before adding a third state, check that nothing is legitimately in it — or it warns forever.
- ⚠ **A SEQUENTIAL SWEEP WITH A LEG-START DEADLINE LETS ONE HEAVY LEG STARVE EVERY CHEAP LEG BEHIND IT.** `apply-fmv-haircut` ran legs in slug order; `nba_top_shot` (~150 s) ran 4th and the deadline skipped All Day, Panini and UFC (11-19 2:35 PM PT). **Run the known-heavy leg LAST** so it is the only one the deadline can cost, and record per-leg `duration_ms` so "known-heavy" stays a measurement.
- ⚠ **A CLIENT `getUser()` / `getSession()` `.then()` WITHOUT `.catch()` IS AN `unhandledrejection` ON EVERY PAGE THAT RENDERS IT** — supabase-js rejects with `Lock "lock:sb-…-auth-token" was released because another request stole it` on iOS Chrome. A failed auth read is not "signed out": catch it and leave state to `onAuthStateChange`. Banned tree-wide by `__tests__/a-client-auth-read-always-handles-its-rejection.test.ts`.
- ⛔ **WHEN AN UPSTREAM FAILURE PAGES TOO LOUDLY, FIX THE ALARM'S SEVERITY — NOT THE RUN'S `ok`.** "A challenge is a retry" (`20261119123000`) was right for pack identity / pulls, whose RUNS finish their other requests and re-ask the challenged one. For a pack-EV walk that exhausts its retries on page 0 and writes nothing, `ok=false` is the true record; the fix was capping the failure_rate arm at `medium` for that upstream phrase (`20261119171500`), pinned by a test that also asserts what must KEEP paging (a Supabase `<!DOCTYPE html>` 522). **Ask "did this run do its work?" before reclassifying a failure.**
- ⚠ **AN ALARM CAP KEYED ON THE NEWEST ERROR RELEASES ON ONE UNRELATED FAILURE.** The 530 / challenge caps read only `latest_error`, so a single derive timeout re-exposed a 3-day pool that was almost all outage and would have paged `high` for ~20 h (`pinnacle-wmc-render-id`, 11-19 9:14 PM PT). Cap on the SHARE: page `high` only when failures WITHOUT a named upstream cause reach the threshold on their own (`20261119214500`). ⛔ And call those failures UNATTRIBUTED, not "ours": 26 of the 27 were outage errors written before the lane named its cause — the first draft's detail line would have stated that falsely.


- ⛔ **A PERIOD-OVER-PERIOD CHANGE THAT SPANS OUR OWN METHODOLOGY CHANGE MUST SAY SO — or it tells the reader the market moved** (2026-11-22, `20261122221721`). The first weekly portfolio email would have read "−49.6 % this week" to two members. For the first, −$27,587 of the −$37,619 was the 11-17 FMV restatements on 18 held editions (`fmv_restatements` is the record). The delta is still computed as before; `get_weekly_repricing_impact` states the repricing part beside it, the subject drops the % when repricing is ≥ half the move, and a failed read SKIPS the member rather than send a bare delta. ⭐ **The tell was a PERFECT TIE across members (two at exactly −49.6 %) with flat moment counts and a step on one date**, i.e. one cause counted twice. Read the movers list before a send.
- ⛔ **…AND SO MUST A CHANGE THAT SPANS A COVERAGE CHANGE: an edition gaining its FIRST price adds its whole value in one step** (2026-12-23, `get_weekly_newly_priced_impact`). The 12-21 email read "+61.2 % this week" for a collector: $3,110.80 of +$3,128.85 was one 1-of-1 whose edition went NO_DATA → priced on 12-15. On the 12-23 window 17 of 70 members held 53 such editions ($2,063), and for one they were +$528 inside a +$312 week. The email now states that part ("from N of your editions that had no price a week ago") and drops the subject % when it is at least half of the move; a failed read skips the member. ⚠ **It counts only on a positive record at BOTH ends** (an unpriced price record just before the window, a priced one inside it); no record is unknown and is not counted. The mirror (a held edition LOSING its price) was measured in the same read: 0 of 201,645, so it is not built — re-measure before assuming it stays 0. ⭐ **The cheap driver was the RARE side:** probing every held edition cost 183,962 blocks and 7 s for the largest member; unpriced records are ~2,300 a week, so a partial index over them makes the read start there.
- ⚠ **A "THIS WEEK" CHANGE IS LIKE-FOR-LIKE OR IT IS NOTHING** (2026-11-22, `weekly-packs.ts`). The sealed-pack change counted buying/opening packs and packs gaining a live ask as price movement. Print it only when the held and listed counts match the prior week's.
- ⚠ **AN INNER JOIN TO "THE PRICE AT THE SALE" DROPS EXACTLY THE SALES A STOPPED PRICER PRODUCES** (2026-11-22, `20261122223919`). `check_topshot_ask_only_at_sale` joined `ON pv.v > 0`, so an edition with no published price left both its numerator and denominator, and a dead hot lane read "ok". `LEFT JOIN` and count `sales_unpriced`: 2026-11-18 had 17.6 % unpriced (a WNBA drop) and nothing saw it.
- ⚠ **A DAILY BUCKET'S NEWEST ROW IS THE DAY STILL IN PROGRESS — never headline it** (2026-11-23, `lib/insights/market-index-board.ts`). The `*_market_index_daily` views bucket by the DB's UTC day, so at 5 PM PT Disney Pinnacle's newest "day" held one $33 sale and the RPC Index read OPEN median $33, +3,200 % 30d (typical $3). `fetchMarketIndexRows` now drops it via `completeDaysOnly()`; any new reader of a daily view must do the same.
- ⛔ **A "COST TO COMPLETE" ARM THAT SUMS THE RAW ASK PUBLISHES A TROLL LISTING AS A PRICE** (2026-11-23, `20261124015000`). The Pinnacle arm of `get_team_checklist_progress` skipped the 10-03 rule (ask ≤ 3× FMV, no FMV → unpriced) that every other arm had, under copy that promised it: Mickey & Friends read $1,828,613, $1M of it one never-sold 1/1 ask. When a collection gets its own arm, grep the shared arm's guards and carry each one over.
- ⛔ **AN UPSTREAM CAP SILENTLY DELETES EVERY DOWNSTREAM *STRICT* COMPARISON AGAINST THE CAPPED VALUE** (2026-11-23, `20261124050243`). Since 11-12 a Panini FMV is capped at the edition's lowest live ask (`fmv_snapshots_cap_panini_low_to_live_ask`); `mv_panini_public_deals` kept `ask < edition_fmv_current.fmv_usd` — and its ask IS that lowest ask, so the predicate became false on every row and the Panini leg of `/insights/deals` sat at 0 for days while `panini-public-deals` logged `ok=true, rows_written=0`. **When you add a cap, grep every reader comparing against the capped column — `< f.fmv`, `> fmv`, a discount, a gap — and point each at the uncapped basis it actually means** (`panini_deal_board_all.fmv_usd` for deals). Same shape on the display side: the edition deal chip said "N% below FMV" beside an FMV equal to the ask, so it now says "% under recent sales". ⚠ A cadence watch cannot see ok-with-zero; a `public_board_liveness_watchlist` `min_rows` arm can — but only on a board that cannot be honestly empty (deals can, so it stays unarmed and the comparison is pinned by test instead). ⚠ **RECURRED 2026-12-02 → found 12-04 (Pinnacle `_askcap`, `20261203013410`, whose header says "no reader changes").** That header checked the DISPLAY readers only. Three COMPARISON readers went empty the moment it applied: the Pinnacle Sniper (0 deals over 8,053 live listings, "THE FLOOR IS QUIET — Try widening your search"), the Pinnacle overview panel ("No active listings right now"), and the Pinnacle leg of `/insights/deals`, whose methodology still said "Disney Pinnacle's FMV is not capped at its floor, so its gaps persist". Per #203 the comparison was NOT re-pointed at the pre-cap price; the copy was made true (`pinnacle: say why no pin lists below its price`). **So the grep has two halves: readers that DISPLAY the capped value, and readers that COMPARE against it (`<`, a discount, a `>= 15`) — and any COPY that describes the collection as uncapped.** A trigger cap that fires on the floor's own write leaves no race window at all, unlike a recalc-time cap.
- ⛔ **A FRESHNESS STAMP OVER A TABLE WITH TWO WRITERS MUST BE THE *OLDEST* WRITER'S NEWEST ROW, NOT THE NEWEST ROW** (2026-11-24, `20261125032943`). `get_candy_listed_squeeze` published "Listings as of `max(last_seen_at)`" over `candy_listings`. Once an hourly OpenSea lane joined the 3-hourly Magic Eden sweep, a stalled Magic Eden sweep would let its editions fall out of the 12 h confirmed count ("0 listed", tightest supply) under an "as of the last hour" stamp. Use `min(per-writer max)`. Grep any `max(last_seen_at)` / `max(refreshed_at)` whose table gained a second writer.
- ⛔ **A PROPORTION BAR SPANS THE WHOLE POPULATION, OR IT CLAIMS THE KNOWN SLICE IS ALL OF IT** (2026-11-24, `47e4d5c`). The Binder's where-it-came-from bar was built from the acquisition rows alone. A Pinnacle wallet of 187 pins with 31 known sources drew one full-width teal "Packs 31" bar — 100 % packs, a claim about 156 pins nobody knew the source of. Every helper above was satisfied: nothing failed and nothing was empty. **Draw the bar over the count it stands for, and give the unknown remainder its own share ("Other").** The same holds for any stacked bar, donut or percentage split.
- ⛔ **The non-parallel printing is "Standard", never "Base" — Base is a SET name** (Trevor 2026-11-25: "Base is a set, so that messaging could be confusing"). `normalizeParallel` (`lib/wallet-normalize.ts`) still returns "Base" as the INTERNAL default. Scope keys, market matching (`market-compute` `isParallel`) and the sniper feed compare against it, so do NOT rename it at the source. **Every user-facing or exported label goes through `parallelLabel` / `isParallelRow` (`lib/collection/helpers.ts`).** These map "", "Base" and "Standard" to "Standard", and only a real parallel counts as one. A row whose source already said "Standard" would otherwise have counted as a parallel under a `!== "Base"` test.

## ⚠ A fallback ladder must fit its SLOWEST CALLER's budget, not its own timeouts (2026-11-25, PT)

`/api/public/pinnacle-image` had two legs at 10 s each (GraphQL, then disneypinnacle.com's edition page). Each leg was "honest" on its own. Its callers had shorter budgets:
- the OG builder (`lib/og/img-data.ts`) has **4.5 s for all of its legs**;
- Vercel's image optimizer gives up on a local source at **~7 s**, then mis-routes the request to the function (`/_next/image` `MODULE_NOT_FOUND`).

So every evening slow tail (edition page at its 10 s timeout, 8 PM–1 AM PT) cost a share card its art, with no error anywhere a reader would look. The lessons:
- **When a primary leg dies** (GraphQL 530 since ~11-17), the fallback becomes 100 % of traffic. Re-check its tail against the callers' budgets then, not at the next incident.
- **Take a slow upstream off the hot path with a store** whose validity comes from the data itself. A signed URL lives ~24 h, so `pinnacle_signed_media` serves it before any upstream (`20261125155001`). Disneypinnacle.com fetches fell from hundreds per 3 hours to single digits.
- **Expose the serving leg** (`x-pinnacle-image-source`). One curl then answers "which path is production on", which no probe from the sandbox could.

## Two shapes from 2026-11-28 (Claude Code, attended)

- **An UPSTREAM HTTP 5xx/429 is transient, not internal.** Top Shot GraphQL answered HTTP 530 for ~7 min; `pack listings HTTP 530` matched no `safeApiError` branch, so `/api/pack-listings` and the pack-sniper board said `{code:"internal", retryable:false}` at 500: a transient failure labelled permanent, through a third door after the 09-04 timeout and 09-18 transport notes. The `… HTTP ${status}` throw shape exists at ~87 sites, so the classifier matches the status TOKEN (`/\bhttp (5\d\d|429)\b/`), never a prefix. It answers `upstream_unavailable` / 503 with copy that names NO cause: the DB-transport copy ("couldn't reach the database") would be false for a third-party host. A 4xx stays internal (`b754dfe93`).
- **A SUM over ZERO live prices is not $0.00.** `/profile/wizwit` read "UFC Strike 8 · $0.00 + $4.04 no recent sales": every priced moment was stale, so total − stale = 0. The saved-wallet rows printed a bare $0.00 and hid the stale value entirely. Rule (same as `shareCollectionFmvLabel`): a live figure ≤ 0 renders "—", and the stale value is disclosed beside it (`5f35ed9b6`). Found by the 390 px mobile sweep's `dollarZero` counter. The test it inverted asserted `$0.00` under a title that promised only "still shows the FMV column", the vacuous-title shape.

## A board that fails its read during a deploy's BUILD (2026-12-04)

- **The build prerenders every board, and a read that fails there is in no runtime log.** It writes one line to the build log (`[insights/<label>] initial fetch … read exceeded …ms`), the page is served with its "could not be loaded" notice at HTTP 200 until it regenerates, and `get_runtime_errors` and the smoke test both stay quiet. On 12-04 three of eight production builds did this (Autographs twice, Parallel premiums once); each was found by hand, hours apart. This is #33's class through a door #33's instruments do not watch.
- **The fix per board is the snapshot ladder** (`readBoardOrLive`, a key in `WARM_BOARDS`, a `fetch<Board>Default()` builder shared by the page and the warm cron). Raising the read budget is not a fix: service_role's statement timeout is 30 s, and a 25 s budget was the one that overran.
- **The instrument is `node scripts/qa/insights-degraded-census.mjs`** (scripts/qa/README.md): the served HTML of every board, read for the notice element. It runs after every production deploy as the `board-census` job of the Smoke Tests workflow (red = a board is serving a failed read; a warning = it could not read the boards). 32 of 46 boards still read live at render (re-derived 12-04 5:50 AM PT: 26 through `fetchBoardForPage` or `withBoardBudget`, 6 through their own fetch helpers; 11 on the ladder, 2 client pages, 1 static). ⚠ The first version of this line said 20, from `grep -l fetchBoardForPage` alone; `/insights/allday-squeeze`, which failed 6 times in a week, called `withBoardBudget` itself and was not in that count. Count by what a page does NOT do (`grep -L readBoardOrLive`), not by one helper's name. None of the 32 failed in the builds read, which is a sample of one night.
- **A production build's static phase counts 348 outputs, and about 49 of them read Postgres** (build log of `d8ed7f0bd`, read 12-04 6:00 AM PT: 348 in 13.9 s on 3 workers). 212 of the 348 are route handlers Next records without calling; about 133 are executed; of those, 44 `/insights` pages plus `/market`, `/sniper`, `/leagues`, `/teams` and `/legal/fmv-methodology` read the database. Every `[collection]/*` entity route prerenders 0 paths (`generateStaticParams` returns `[]`). ⚠ The first version of this line said "~350 page renders against the database", from the progress counter alone; read the route table, not the counter. The three builds that baked a failed board had the longest static phases (27–51 s against 12–26 s). **Not measured: what a deploy costs AFTER the build** — Smoke Tests, E2E and the board census all start against the new deployment, and whether its on-demand pages start with empty caches was not confirmed (Vercel's docs search did not answer it). Size that before blaming or clearing the build.
- **`/analytics/sets/[set_id]` has prerendered 0 paths, though its comment says the top 100** (found 12-04 from the same build log; confirmed by calling the function the way Next does). The page re-exports `setDetailStaticParams(db = supabaseAdmin)` as `generateStaticParams`; Next calls that export with `{ params }`, so `db` is that object, `db.rpc` is not a function, and the function's own `catch { return [] }` reports "no sets". Its unit tests pass a stand-in client and so never take the path Next takes. Rule: **a framework entry point's first parameter belongs to the framework — never give a re-exported `generateStaticParams` / `generateMetadata` / route handler a dependency-injection default there.** It is the only such re-export in `app/` (grep `export \{[^}]* as (generateStaticParams|generateMetadata|GET|POST|default)`). ✅ **Removed 12-04 ~8:00 AM PT:** the page now declares `generateStaticParams` itself and returns `[]` (an empty list is what keeps the route cacheable on demand; deleting the export outright would have made every request render). The helper and its tests are gone, and `__tests__/app-entry-points-are-not-aliased-reexports.test.ts` bans the shape at zero across `app/`.
- ⚠ **Corrected 12-04 6:15 AM PT: the bullet below compared tonight with TWO nights, and six nights do not support it.** pg_cron job-seconds / runs not `succeeded`, 11 PM–6 AM PT, nights starting 11-28 → 12-03: 51,660 / 27 · 49,413 / 11 · 34,725 / 1 · 38,483 / 1 · 47,121 / 0 · 54,321 / 26. The 11-28 night had zero production builds (Vercel: four deployments, all skipped) and matched tonight's failures; the 12-01 night had six builds and one failure. Builds do not separate the nights. What remains is two hours: 3 and 4 AM ran 11,034 and 10,370 s against 6,782–8,915 and 5,423–8,438 on the other five nights, and those hours held one heavy read, four builds and two page sweeps. The pacing rules below are still cheap and still sensible; the evidence for them is those two hours, not the night's total. **The instrument for "was this night heavy" is `cron.job_run_details` seconds per PT hour over at least a week (bound it by `runid`, the only index), read BEFORE drawing a conclusion from two nights** — the same rule as "a directional claim needs a DISTRIBUTION".
- **Measured the same night (12-04, 11:25 PM–5:50 AM PT): 7 pipeline runs killed by `statement_timeout` across seven lanes, against 0 and 1 in the same window on the two nights before.** The session had pushed 12 production builds (each also starts the Smoke and E2E workflows against the new deploy) and run three page sweeps (313, 251, 107 pages) plus probes; by the clock three of the seven kills overlap a build, two overlap one 60 s read, two overlap neither. Not proven: the night ending 12-02 had 7 builds in that window and no kills. What to do with it: an unattended session should batch code into few pushes, run page sweeps once and not concurrently with a build, and compare the night's kill count with the previous nights' BEFORE the next push, not at the end (`select … from pipeline_runs where not ok and error ilike '%statement timeout%'` over the same clock window per night). This session read that number six hours in. **Made binding 12-04 ~11 AM PT, with the deploy-empties-the-page-cache measurement that settles the cause: [autonomous-tasks.md](autonomous-tasks.md) → "Pacing rules for any unattended session".**

- ⚠ **(2026-12-05) Two count/freshness faces of the same class, both found live on `/insights/underpriced-serials` and the Golazos Sniper.** (1) **A freshness signal computed from a board's own rows is ABSENT exactly when the board is empty**, which is the one state whose copy concludes about the market ("No underpriced headline serials right now" over listings 4 h old). Read the SOURCE table's own refresh stamp (`fetchUnderpricedListingsSeenAt`, `meta.listings_last_seen_at`) and let the empty line's TIME claim follow it: fresh → "right now", stale → its age, unknown → no time at all. (2) **A `rows.length` under a fetch with a `limit` is a LOWER BOUND, never a total**: the Sniper bar read "50 tier-median deals" over 200+. Derive `capped` from the SAME constant the fetch uses and render "N+" (`RELATIVE_DEALS_LIMIT`, pinned by `__tests__/sniper-relative-deals-count-is-bounded-by-its-fetch-limit.test.ts`). The public boards already carry `boardRowMeta`'s `truncated`; a client-side fallback fetch had nothing.

## ⚠ A value capped THROUGH AN EXCHANGE RATE is true only on the day it was written (2026-12-06, PT — Cowork cloud)

UFC Strike's FMV is capped at the cheapest live Aptos ask (`fmv_snapshots_cap_ufc_to_aptos_ask`, 11-26). The ask is fixed in APT; the cap converts it at the APT/USD close of the day the snapshot is WRITTEN. UFC snapshots are written about weekly. APT closed $0.3775 on 12-03 and $0.3156 on 12-04, so three days later 367 of 445 listed editions carried an FMV 15–19 % ABOVE the ask that was supposed to be their ceiling, and `/ufc/sniper` listed 371 store asks as discounts. Nothing failed: every lane was green and every row was internally consistent on its own day.

- **The rule.** When a stored value is derived from a second, faster-moving input (a rate, a floor, a supply), its refresh cadence is the FASTER input's, not the writer's. Either re-derive on the fast cadence (here: `recap_ufc_fmv_to_live_aptos_ask()`, 4×/day, insert-only, the existing trigger does the cap) or apply the bound at read time.
- **The tell.** A discount column where most rows show nearly the SAME percentage (median 1.156×, max 1.19×) is a rate move, not a market.
- **The check that finds it:** compare the stored value against the bound as computed NOW, never against the bound as stored beside it.

### A cap changes what every comparison against the capped value can say — and a mean over a handful of sales is not a price (2026-12-06, Disney Pinnacle)

The 12-02 ask cap holds a Pinnacle price to the pin's lowest live ask. It was shipped and backtested as a pricing change. Four days later the audit found everything that compared an ASK with that price was dead or false by construction, with nothing failing: the Sniper read 0 deals over 8,078 listings, the Overview's deals panel was empty, the "ask is this % below FMV" alert could be saved and could never fire, and four pieces of copy still promised "below FMV".

- **The rule.** When a value becomes bounded by another (price ≤ ask, FMV ≤ last sale, count ≤ cap), list every place that COMPARES the two and decide each one the same day: a board, a panel, an alert type, a concierge tool, page titles and tool cards. Grep the comparison, not the value: `discount`, `below FMV`, `< fmv`, `discount_above`.
- **The tell.** A board that is empty on every read, an alert type with zero rows, a discount column that reads 0 % on every row. Each is honest and each is a feature that stopped existing.
- **The replacement must not be a mean.** The first substitute compared the ask with `pinnacle_catalog.fmv_wap_usd`, the engine's weighted average. Its top row on production was a $1 ask "76 % under" a $4.20 average built from five $1 sales and one $40 sale; two of the five rows it published were outlier artefacts. The median of the same sales is what the pin sells for (`get_pinnacle_recent_sales_medians`, `lib/pinnacle/price-drop.ts`). ⛔ **Before a new comparison ships, read the first five rows it publishes against their own raw sales.** It took two minutes and it was done AFTER the apply; do it before.
- **Say what is compared.** The rows are labelled "recent sales" everywhere and never "FMV"; the fee note says "reselling at the median of its recent sales". A discount measured against one thing and labelled as another is a fabricated claim even when both numbers are right.


### ISR caches a failed read — the ENTITY-SECTION form, closed by a last-good DATA cache (2026-12-07, #266) — ⛔ REMOVED 2026-12-26

⛔ **This cache is gone (2026-12-26; Trevor: "Ship all three").** Vercel began billing the store on 12-22 at the ISR rate, and one copy per entity × function was its largest writer: 289K written against 326K looked up in 24 h, 11.3 % found. A section whose read fails now says so for the page's window. Do not bring back a per-entity copy through `unstable_cache`; if the slow spells need covering, use a stored table that one job refreshes. What follows is the 12-07 design, kept for its rules.

#33's board ladder covers boards. Entity pages (edition / player / set / team / series) have one panel per entity, millions of keys, and no warmer, so a snapshot TABLE would need a writer per section. **`lib/entity-section-rpc.ts` uses Next's data cache instead (`unstable_cache`, key = function + args).** A copy ≤ 10 min old is served with no DB call. Older triggers a live read. A failed live read serves the copy only if it is ≤ 2 h old (`stale: true` + `asOf`), else returns the honest `ok:false`. ⚠ The loader must THROW on a failed read, never return it, or the data cache stores the failure as the answer. ⚠ Outside a Next request (vitest, scripts), `unstable_cache` throws `Invariant: incrementalCache missing`. That is the cache's failure, not the read's: fall through to a live read, and tag the read's own error with its own class so the two cannot be confused. ⚠ Put an age ceiling on a last-good copy: a page idle for days must not serve week-old "recent activity" as current. Measure before choosing: these reads averaged 170–310 ms and maxed at exactly their 8 s `statement_timeout`. A max equal to the timeout on a cheap function means spell tail, which a cache absorbs and a rewrite does not.

## A snapshot that records NO price is not a price of zero (2026-12-10)

⛔ **`Math.round(null * 100) / 100` is `0`, so a rounding helper applied to a nullable price publishes "no price" as "$0.00" with nothing failing.** Since the price-withdrawal rule (12-04, `1.8.3_silent`) `fmv_snapshots.fmv_usd` is legitimately NULL on `NO_DATA` rows, and 1,588 editions had such a row as their LATEST snapshot on 12-10 (All Day 596, Top Shot 493, Panini 350, Golazos 76, UFC 73).

- **Where it showed:** the home page's live card ("EDITION MATT-HUGHES-UFC-52-SUBMISSION-99 · $0.00", $0.00 for #1 and #23) because `/api/fmv/demo` read "the 20 newest snapshots" and the newest were a no-price batch; and `/api/fmv`, which answered `fmv: 0, adjustedFmv: 0` with no `error`.
- **The fix shape:** test for a price before rounding (`hasPrice`: a finite number > 0). `/api/fmv` answers the uncovered shape with `error: "No current price"`, so not found · no data yet · no current price stay three states. The demo reads only priced, sales-backed rows and refuses a non-positive base in its loop.
- **"The N newest rows" is not "N prices"**: a sample read must filter for the property it means to show.
- **When you find another:** grep for the rounding helper next to `fmv_usd` (`r2(`, `toFixed(`, `Number(`), not for the file. Found by a rendered check (`scripts/qa/mobile-sweep.mjs`, its `dollarZero` count), not by any test.

## A read still IN FLIGHT is not an answer: the fourth state (2026-12-11, Pack History)

The three states in CLAUDE.md (read failed · read ok and empty · read ok and unrenderable) assume the read FINISHED. A route that answers with "what we hold now" and starts the real read in the background has a fourth: **the read is under way**. Pack History rendered that as "No pack activity for this filter." for the 11 to 71 minutes a new wallet's first pack read takes, with every honesty helper satisfied, because nothing had failed.

- **The tell:** an `after(...)` (or any dispatch) beside a read in the same route, and a freshness field in the payload that no client reads. Here `identity_sync` had been in the response since 09-18.
- **The fix shape:** name the states from the payload (`lib/packs/pack-sync-state.ts`: first read in flight · re-check · never · settled), show a status line while not settled, and keep the conclusion ("no activity") for a COMPLETED read only (settled, or the last full check while a re-check runs). ⚠ The first wording shipped told an established wallet its full list was "what has arrived": a read in flight over a complete prior answer is a different state from a first read, and the payload said which (`last_clean_sync_at`). Read the new line on production as the real caller before calling it done; that is how this was caught, four minutes after the deploy. Claim nothing the payload cannot support: an absent key is "unknown", an explicit null is "never", and a request older than the dispatcher's own in-flight rule is "lost", not "running".
- **When you find another:** grep for `after(` in `app/api/**` next to a read, then check whether the page that calls it reads the freshness field.


## A time-limited claim on a cached page outlives its own deadline (2026-12-18, trade-in auctions)

A cached (ISR) page is rebuilt only when someone next asks for it — the stale copy is SERVED first, and on a low-traffic page that copy can be hours or days old (measured 08-27: 2.5 h on a 10-minute `revalidate`). So a block that is true only until a moment — "Open on Top Shot now", "eligible in an auction that closes Monday noon", a sale, a countdown — keeps being served as true after that moment for as long as nobody visits. Every read succeeded; nothing failed; no helper in the four-layer table sees it.

- **Where it was:** the "Open on Top Shot now" panel of `/insights/trade-in-auctions` (`revalidate = 600`), shipped 12-18 6:26 AM PT, and the same official value about to ship on the edition page (`revalidate = 1800`). Found by asking "what does this page say the day after the auction closes if nobody has opened it" before the edition-page push; the one open auction does not close until 12-21, after this fix, so no reader saw a stale one.
- **The fix shape, two parts.** (1) **Word the claim by its END TIME**, not by "now": "Closes Mon, Dec 21, 12:00 PM PT" stays true after it; "open now" does not. (2) **Take the block down on the READER's clock**: `components/ui/HideAfter.tsx` (`until` = the closing time) renders its children until that moment and nothing after, including on a page left open. The server cannot do this — it is not running when the stale copy is served. Hydration-safe by construction (`useSyncExternalStore`, server snapshot a constant), and an absent or unparsable time never hides anything.
- **When the block is the only thing in its section,** wrap the SECTION, or the reader is left with a bare heading.
- **Tests that render such a block must pin the clock** (`vi.useFakeTimers({ toFake: ["Date"], now })`): a fixture that closes on a real date turns every test red on that date otherwise.
- **When you find another:** grep cached pages (`export const revalidate`) for copy that says "now", "open", "live", "today", "ends", "closes" beside a value read at build time.

## A disclosure fixed on ONE of two surfaces keeps lying on the other — for three months (2026-12-18, `/analytics/listings`)

`ts_listings` (the Top Shot order-book feed) was switched off 2026-05-26 and both surfaces that rendered it were given a notice saying so. On 2026-09-07 the feed was rewired and came back. On 09-20 the per-collection analytics tab's notice was replaced by a verdict derived from the block's own `age_hours` (`lib/analytics/ts-orderbook-freshness.ts`), and the item was closed. **The cross-collection Listings dashboard kept its fixed amber notice — "This feed is retired… its last row was written on 2026-05-15" — until 2026-12-18**, along with the page description and the hub tile that repeated it. The 09-20 lesson ("a hardcoded sentence about a feed's state cannot notice its premise expiring") was written in a file one directory away.

- **Why nothing caught it:** the ratchet for this defect walks for surfaces that render the `topshot_orderbook` block without the provenance module. The dashboard rendered NO figure from the block — only a sentence — so it was outside the guard's population by construction. A guard on a number is silent about a claim made in words.
- **What it says now:** Top Shot's own count of copies listed, summed (`topshot_listed_census()`), in three states decided from numbers the block publishes about itself — whole (the total), partial (how far the read has got, and NO total), unknown (could not load). Never a date.
- **The guard added:** `retired-orderbook-source-not-rendered-ratchet` now also bans, at zero, a `.tsx` under `app/` or `components/` naming `ts_listings` or calling a feed retired / switched off in rendered source. It is a spelling, not the property (no regex can find "a fixed sentence about a feed's state"); it catches the copy-paste of this one.
- **When you fix a disclosure, grep for the SENTENCE, not the block it describes.**


### ⚠ An EMPTY answer is not a COMPLETE one: a script can publish a failed read too (2026-12-22)

`scripts/candy-wallet-origin-trace.mjs` read `getSignaturesForAddress` from a public node that had started answering `[]`, printed `signatures: 0, listing_complete: true`, and never asked the second node. It also dropped `getTransaction → null` with `if (tx)`, so a trace with no evidence printed `fetch_errors: 0`. Two traces looked clean. **Only a POSITIVE CONTROL found it:** a wallet with 568 known signatures read 0. The production lane over the same nodes (`lib/candy/chain-sales.ts` `walkSignatures`) was immune because it PROVES completeness (a probe must land on the cursor, or the walk must pass the floor or come from the archive node). The script had copied the node list but not the proof. **Rule:** a listing is complete only when something proves it reached its end. An empty page proves nothing, and a null item is a miss to count, never a row to skip. Before believing a zero from an instrument, run it on a subject whose answer you already know.

### ⚠ An empty state after a WINDOWED read may only conclude about the window (2026-12-24, the Sniper's sorts)

The Sniper feed sorts before it caps (R127), so every sort but Best Discount reads the top of the book in that order. All Day's Most Expensive answered with its 199 most expensive listings, none below FMV; the client dropped them all and said THE FLOOR IS QUIET / "No deals match your filters. Try widening your search." while Best Discount listed four deals. No filter was the reason and the floor was not quiet: the sort had picked a window with no deal in it. The same shape as the 12-04 Pinnacle case, from a different cause.

- **Before an empty state says "none", ask what was read.** If the answer is "the first N by some order", the true sentence is "none of those N", and it should name the order that would find one. `sortWindowHoldsNoDeal` (lib/sniper/helpers.ts) keys on what the SERVER sent, never on the client filters.
- **Keep the mirror.** Best Discount with nothing below FMV is a quiet floor, an answer with no listings is a quiet floor, and a failed read keeps its failure copy; each has its own test.
- **How it was found:** not by loading the page (every earlier sample loaded it and saw rows) but by using its controls. A page sweep is silent about every state a control leads to.

### ⚠ A list key built from fields that can be empty makes every such row the same row (2026-12-24, Top Shot Sniper)

The Sniper table keyed its rows on `source-flowId-listingResourceID`. Top Shot's edition-floor rows carry neither id (they describe an edition's lowest ask, not one moment), and they were 1,000 of the 1,011 rows the feed returned, so all of them keyed as "topshot--null". Nothing errored and nothing logged in production (React's duplicate-key warning is development-only). Seen on the live page: a sort left the old rows where they were and appended new ones (38 rows became 72), Depth on one row opened on 37 of 38 with the first row's numbers, and 37 rows shared one DOM id. The feed answered every sort correctly.

- **An identity is read from what a row IS** (`sniperRowId`: the moment id, else the edition), and the same function feeds the key, the DOM id, the expansion state and the highlight. Four hand-built copies of an identity drift.
- **A test for it needs the head of the list to change key.** While every position keeps its key React patches rows in place and a shared key is harmless; the first draft of the re-order test passed against the defect. The live shape is a moment row first in one answer and a floor row first in the next.
- **A "sold" claim needs an id too.** Every floor row shared the id "", so when the floor rows left an answer the page would have named the first of them SOLD.


### ⚠ A read with a FLOOR makes every comparison reaching behind it a comparison against nothing (2026-12-24, `/analytics/sales`)

`analytics_sales_summary` clamps every read of `sales` to Jan 1 2025 so a wide window does not walk six years of partitions, and it builds the comparison period itself (the equal-length window before the start). With WINDOW = 2025 the earlier period was 2024: the floor emptied it of five collections, left Pinnacle's ~1.9k sales (a table the floor does not touch), and the page published "+129,999.7 % sale count". Nothing failed and `deltaPct` had a real, positive baseline.

- **It is the 12-06 cap rule with the bound on TIME.** When a read becomes bounded, list every place that compares across the bound: a delta chip, a "vs last period" line, a year option in a menu, an "All time" label.
- **The tell is a delta in the thousands of percent** beside a window whose start sits on the bound.
- **The fix drops the comparison, never the period's own figures** (`priorPeriodPredatesSalesFloor`, `lib/analytics/window.ts`; the route answers `prior_period: null`). The mirror of the DB constant in TS is recorded as a mirror; handoff 12-23 queue item 25 carries the rebuild.
- **A UNION of a clamped table and an unclamped one is two windows under one label.** "All time" there is since 2025 for six collections and unbounded for the seventh.

### A failure answered 5xx and logged at info level is seen by nothing (2026-12-24)

Vercel groups errors by log level. 114 failure branches in API routes wrote `console.log` and then answered 5xx, so none of those failures reached an error group: all 38 Analytics routes (74 branches), `/api/public/wallet-intel`, market-pulse, cross-collection-deals, collection-readiness and a dozen admin routes. In one night the Analytics pack summary and liquidity panel timed out 21 times with no group to show for it, and the 12-24 overnight pass closed its wallet-intel item on "no error group for two nights" while the route's own info line recorded three 25 s timeouts.

- **"No error group" is evidence only for a route that logs its failures at error level.** Before closing an item on it, read the route's failure branch.
- **Rule, banned at zero:** in `app/api/**/route.ts`, a `console.log(` in the three lines before a `status: 5xx` answer fails `__tests__/api-5xx-answers-are-logged-at-error-level.test.ts`. Use `console.error`, or answer through `apiErrorResponse` (which logs at error level and answers a timeout as a retryable 503). The curated list is the suppression: a line above carrying `info-level-5xx: <reason>` (three lines today, all upstream image proxies whose 502 an `<img>` falls back from).
- **Expect new groups after 12-24.** The failures were always there; the Analytics cold reads after a deploy (handoff 12-23 queue items 25 and 28) now show as groups. Match a burst to the deploy list and to the post-deploy smoke run before filing it.

### A reader that returns `null` for "nothing there" and for "the read failed" kills its caller's error branch (2026-12-24)

`pickTonightsBest` returned `null` when no game had fresh odds and when its query errored. The route turned `null` into a 200 `no_fresh_odds`, and the page's "couldn't be loaded" branch, written 11-02 to tell a failed read from a quiet slate, keys on a non-200. The branch was correct and could never run for a database failure.

- **An error branch in a page proves nothing until something can send it the signal.** When you add one, follow the signal back to the read: the route must answer non-2xx (or carry a flag), and the reader under the route must not fold the failure into its empty value.
- **A reader's `null` should mean one thing.** If the read failed, throw (carry the driver's `code` so the route can tell a timeout from the rest); the route answers through `apiErrorResponse`.
- **How it was found: a probe that fails every read.** Mock `@/lib/supabase` so every query resolves `{ data: null, error }`, refuse `fetch`, call each route's `GET`, and list the ones that answer 200 after touching the database. 12-24: 374 routes, 215 reached a read, 8 answered 200; seven of those marked what failed or answered nulls, this was the eighth. Routes that answer before any read (secret-gated, or missing a parameter) are not covered; neither are server pages. The probe is not in the repo: a version that walks every route needs per-route parameters to be worth keeping as a guard.

### ⚠ A client panel inside a cached page: when the server handed it no read, the browser asks (2026-12-25, Panini Challenges and Crafting)

The #33 class again, on a page that is not a board. `/panini-blockchain/challenges` is cached for 300 seconds and seeds two client panels with `initial`. A cold `get_panini_crafting` read ran past its 8-second bound at 10:27 PM PT on 12-24 (cold it is about 5.7 s, 4.7 s of that in 788 single-row price lookups read from disk), so `initial` was `null` and the cached page told every visitor "Couldn't load Panini's crafting events right now" until it was rebuilt. Each panel already fetched for itself when a username was saved, and only then.

- **The remedy here was not the board ladder.** The panels already have a public, CDN-cached API route each. With `initial === null` the panel now asks that route once, shows a loading line while it does, and offers "Try again" if that fails too. A page that has its server read asks for nothing extra.
- **A browser read carries its own age.** The `stale` prop is computed by the server from the server's read. Applied to a read the browser fetched, it would call an old read fresh. The panel computes the age of what it fetched.
- **Assert it on the server's HTML** (`renderToString`), as the server-seeded-prop rule says: the cached page says "Loading", and carries no `role="alert"`. A jsdom test alone sees the state after the mount effect has already asked.
- ⚠ Where a panel has NO read of its own to fall back on, this does not apply and the ladder (`readBoardOrLive`) is still the remedy.

## An empty PAGE is not an empty LIST (2026-12-25)

A list that takes a page number has a state the failed / empty / unrenderable ladder does not name: **the read succeeded, the list has rows, and THIS page has none** (a link kept from when a market was longer, or a typed `?page=`). Five lists rendered their empty-list copy there. Read live on production before the fix: `/disney-pinnacle/market?page=999` showed "0 OF 2,902+ PINS" directly above "No Disney Pinnacle pins are listed at the moment", and `/nba-top-shot/market?page=9999` showed "No listings match these filters." with no filter set, with the pagination hidden so there was no way back. In code only: `?number=5&page=2` on the Ballerz and Sneakerz catalogs said no item has that number.

- **The tell is in the control flow, not the copy:** an empty-state branch keyed on `rows.length === 0` in a component that also reads a page number, with no `page > 1` arm ahead of it.
- **Two remedies, both in the tree.** Say only what is true and link page 1 (`MarketClient`'s `market-page-past-end` card; `PastTheEnd` in `components/item-collection/ItemParts.tsx`, whose link keeps the filters). Or clamp the page to the last one before reading, as `browseClubs` does, so the state cannot occur.
- **Page 1 keeps the real empty state,** and each test has a first-page control so the new arm cannot swallow it.

⚠ **Correction, same day: on three of those five lists the page past the end was never the empty copy. It was the FAILED-READ copy, and the new arm could not be reached.** Read live after the deploy: `/ballerz/market?number=5&page=2` showed "Couldn't load the catalog right now. Try again in a minute." while page 1 of the same search showed its 2 Ballerz. The Ballerz catalog, the Sneakerz catalog and the sales list read a COUNTED PostgREST range (`count: "exact"` with `.range(offset, …)`), and PostgREST answers such a range past the end with **416 / `PGRST103`**, not an empty page. The readers returned that as `ok:false`. `isPageBeyondTheEnd(error, offset)` in `lib/api/page-beyond-the-end.ts` now turns it into an empty page (offset past 0 only; the first page and every other error stay as they were).

- ⛔ **This is the honesty table's mirror on the read side: a KNOWN "no such page" published as "couldn't load, try again in a minute", which no retry cures.** The tell: `count: "exact"` and `.range(` on one query whose offset a visitor or a loop controls, followed by `if (error) return <failure>`.
- ⛔ **A component arm proven with a MOCKED reader is not proven reachable.** The first tests gave each component a reader that returned an empty page, a state the real readers could not produce; ten planted defects were caught and the arm was still dead in production. Test the reader for the state the component needs, and read one real page before the ledger says what users saw. "Read in code only" was written in that entry and was not enough of a hedge: the entry still stated the copy as fact.
- **Population, not debt:** 15 other files hold both an exact count and a `.range(`; in 13 the two sit on different queries (a head count beside an uncounted paging loop) and one asks for the count on its first page only, both safe. The one affected was `/api/packs` (fixed the same day; detail in database.md).

### A reader that returns `{ ok: false }` is a failure nobody logs (2026-12-26)

The four-layer table above says where a failed read must be SHOWN. This is about where it is WRITTEN DOWN. A library reader that folds a failed read into `{ ok: false }` (or `null`) and returns has handled the failure for its caller and logged nothing; the caller renders "couldn't load" and logs nothing either, because the failure reached it as a value, not an error. Measured 2026-12-26: the seven readers in `lib/flow-items/` made 79 reads through `boundedRead` with no log call in any of the seven, and 3 of the 37 files that use them had one anywhere. `withQueryDeadline` had the same shape: 19 of its 24 caller files logged nothing. The first ten minutes after the fix showed eleven failed reads on MFL pages in one 25-second database slow spell.

- **Where the line goes.** `withQueryDeadline` (`lib/analytics/rpc-with-retry.ts`) logs every failed read itself. `boundedRead` (`lib/api/bounded-read.ts`) does not, on purpose: about 190 route files pass its error to `apiErrorResponse`, which already logs, and a second line would double the error list and the per-route alarm counts. A LIBRARY reader that returns a failure as a value uses `loggedBoundedRead` (`lib/api/logged-bounded-read.ts`), imported `as boundedRead` so the guards that look for the literal call and the tests that mock the module are unaffected.
- **Two answers are not failures and stay quiet:** "no such row" (`PGRST116` with `0 rows` in its details) and a page past the end of a counted list, which the caller names (`{ isAnswer: (e) => isPageBeyondTheEnd(e, offset) }`).
- **The tell:** `if (error) return { ok: false … }` or `return null` straight after a bounded read, in a file with no `console.error`. "No log call in the file" is where to look, not the verdict: check the callers first, because one that hands the error to `apiErrorResponse` already logs. 21 files (34 reads) and 14 social-card routes had that shape and were not changed; the list is in `docs/handoff-2026-12-23-evening-full-audit.md`, the 1:30 to 2:25 AM 12-26 section.
- **A check that decides whether to log must not be able to throw.** The first version read `error.code` unguarded; an error object with a throwing getter turned a failure the read RETURNED into one the wrapper THREW. Both wrappers now treat an unreadable error as "not an answer" and still leave a line.
- **Reading the error list after 2026-12-26 2:08 AM PT:** more lines on MFL, Ballerz, Sneakerz and Panini league pages is the logging, not a regression, until the same reads' database timings say otherwise.

## A ranking needs a floor under its denominator, and a change needs more than two days (2026-12-29)

- **A percentage board fills with the smallest denominators.** The squeeze boards' first page was 200 one-of-ones, each "100 % locked". A filter chip does not repair that: the default is what people see and share. `SQUEEZE_RANKING_MIN_MINT = 2`; the public API keeps every row and says what it holds.
- **A lifetime-sales bar does not make a 90-day median trustworthy.** The Pack Market compared a pack with its retail price on one recent sale because it had sold often years ago. Count the sales in the window the number comes from.
- **A change between two single days is noise.** The RPC Index's 30-day move compared one day's median with another's; it now compares weeks.
- **A label rule written when one product was modeled goes stale when a second arrives.** Pack Reality called multi-Moment packs sleepers because only one Moment of each was priced. When the inputs widen, re-read the words built on them.

## Some rows is not the wallet: a half-read wallet printed as the answer (2027-01-01)

- **Twice in two days a collector posted it on X:** @TopShotHotShot1, a $0 binder on a 10,603-Moment wallet; @JCRLA77, a $25.38 share card on a $4,228 one. A wallet's rows land in chunks for 15 s to 10 minutes, and each page took "rows exist" for "read".
- **Each fix covered the page in the screenshot.** The same defect stood on the Top Collector Report ("200 moments, ≈ $0.00 FMV, 0 of 4 WNBA sets", and it never re-checked), squeeze check, Sets, Analytics, team checklists, challenges, three trade-in boards, Big Weeks, three Pinnacle boards, the UFC binder and the signed-in dashboard, whose totals stopped saying "Indexing…" at the first 50 Moments. When a screenshot shows a class, list its members before fixing the one shown.
- **The one answer is the read record**, `readUnfinished` (`lib/wallet-search/account-read.ts`), never a row count, `index_state: "indexed"` or `wallet_cached`. Pages mount `components/wallet/WalletReadNote.tsx` above their numbers: it names what is unread, queues the read, and has the page re-read its numbers as each collection lands.
- **"Most of it is stored" is not a test either.** A flat 90 % of the last read was wrong both ways: 15 stored collections whose owner had sold or burned more than that read "still reading", and 10 short for no reason passed as whole. Between reads a row leaves only when it is sold (`wmc_sold_away_log`, 14 days), burned (`pinnacle_burn_events`) or expired, so `isShort` in the same file takes those off and allows 1 %. ⛔ A new job that deletes `wallet_moments_cache` rows must write to one of those logs, or every wallet it touches reads "still reading" until its next read.
- **Totals built from `saved_wallets` have no wallet address to ask about** (the public profile, its preview image and its Share button, which could post a new member's first 50 Moments as their portfolio): the server asks with `stillReadingNames` and sends names only.
- **The guard:** `__tests__/wallet-routes-say-when-a-wallet-is-half-read.test.ts` lists every route that takes a wallet. A new one fails until somebody mounts the note or writes down why a part cannot be false there.
- **The concierge** (same evening): `executeTool` runs every wallet tool through `withUnreadNote` (`lib/concierge/wallet-read-note.ts`), which puts `not_fully_read` ahead of the numbers. One wrapper, not one check per tool; `__tests__/concierge-wallet-answers-say-when-half-read.test.ts` fails on a new tool that takes a wallet until it is listed, and caught one missed by hand.
- **Say it on the first paint.** A note that mounts WITH the numbers asks only once they are on screen, so they stood alone for about a second. A page calls `askWalletRead(wallet)` (`lib/wallet-search/ask-wallet-read.ts`) where the fetch for its numbers starts. A username works too: the GET resolves one RPC has on file (`resolve_topshot_username`, no live look-up) and the answer is kept under its address. One RPC has never seen still has that second, once.
- **Asking early is a race, so the note also says when it does not know yet.** Live the same night, a wallet's numbers came back before the answer about its read and stood alone. Until the first answer the note reads "Checking that we have read all of this wallet…"; `askWalletRead` only makes that line rarer. A page's re-read must be quiet: Analytics cleared itself on each landing, which unmounted the note and restarted its clock.
- **"Never read" is ours to fix, not an error to show.** Sets told a collector to open another tab and come back. A page that learns RPC holds nothing for a wallet mounts `components/wallet/FirstWalletRead.tsx`, which starts the read and looks again (Sets, Big Weeks, Trade-in or sell, the trade room; the guard bans "then come back"). Not where `WalletReadNote` is already mounted before any numbers exist (the Pinnacle checklists): it starts the read and re-reads the page itself, and two notes stack up. A re-read asks for the wallet as it was typed: by address, the page forgets the username. First ask `readCollectionScanState`: a wallet that WAS read and holds none must get that answer, not five minutes of "reading". And never say "we haven't read this wallet before": its rows may only have expired.
- **An existence check is cheap only when it finds something.** "Is any stored row older than this record?" (`limit 1`) read all 18,804 rows of a wallet with none, 6.8 s, and timed out twice. It now judges the first 200 in index order; over 164 stored collections the two never disagreed.
- **A split whose every row is "not checked" must not headline zeros.** Analytics said Unlocked $0.00 and Locked $0.00 with the whole value in small print. Give the unknown bucket its own figure, and drop the zero pair when nothing was checked.
- **Giving up early is the same false claim the other way round.** Both notes said "We couldn't finish reading" at 12.5 minutes while a 16,818-Moment wallet was still being read: Vercel refuses the fourth pass (508) and the resume cron restarts it every 10 minutes, so the largest first reads take 35. How long to wait lives once, in `lib/wallet-search/read-wait.ts`; re-measure it if the read's passes or that cron change.
- **Candy is not this defect.** Measured 2027-01-01: 45 of 45 live wallet reads in 72 h finished in one go (largest 980 cards) and every stored row had been re-read within 4 days. What stood wrong was the CDN: the "every Candy collection you hold" list was stored 10 minutes fresh plus an hour stale, so an answer from before the Binder's live read outlived it. All three Candy wallet answers are now stored for 30 s, and the guard holds them under a minute.
- **Not covered:** owned marks on Sniper and Market, where a missing mark claims nothing.
