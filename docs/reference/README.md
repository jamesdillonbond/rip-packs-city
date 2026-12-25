<!-- Moved VERBATIM out of CLAUDE.md on 2026-09-19 to pay for the chain-two
address section, per that file's own rule: an addition arrives paired with its
displacement, and you move DATA, never judgement. This index is navigation data
— every CLAUDE.md section still carries its own inline pointer to the file it
needs, so nothing here is load-bearing for a single lookup. -->

# docs/reference — index

All under `docs/reference/`:

- **`key-files-and-honesty.md`** — largest and most-read. Key modules + the full honesty canon, leak guards, fabricated-number shapes, OG cards, Workers.
- **`database.md`** — `editions` · `wmc` · `fmv_snapshots` · `sales`, role timeouts, PostgREST caps, `apply_migration` cost, security posture.
- **`testing-and-ci.md`** — vitest layers, the 3 coverage gates + ratchets, DB-invariant SQL pins, mutation categories, CI jobs, Playwright.
- **`known-issues.md`** — open/resolved register (stable item numbers), deferred hardening, deep-audit follow-ups.
- **`cron-and-schedulers.md`** — the 4 schedulers, pg_cron mechanics, `pipeline_runs` retention + rollup traps, fleet health, saturation.
- **`trust-board-and-safety.md`** — trust board (⚠ read its own "arm count drifts / 60 s timeout" caution first), precompute split, destructive-op breaker, cross-session coordination.
- **`chain-strategy.md`** — multi-chain thesis, Candy/Solana + Panini readiness, chain-abstraction Phases A–F.
- **`routes-and-surfaces.md`** — route structure, per-collection `pages`, API endpoints, search.
- **`apis-and-cadence.md`** — Top Shot / All Day GraphQL, Flowty, Flow REST, the RPC FMV API, contracts, Cadence gotchas.
- **`concierge.md`** · **`brand-auth-proxy.md`** (incl. the 2026-10-25 security rules: admin sessions, saved≠owned, media-proxy CSP, JSON-LD, workers) · **`tooling-gotchas.md`** · **`packs.md`** · **`architecture-notes.md`** · **`ledger-discipline.md`** · **`autonomous-tasks.md`** · **`roadmap-status.md`** · **`session-and-archive-conventions.md`** · **`parallels-variants-data-model.md`** · **`revert-map-2026-07-25.md`**.
- **`topshot-ownership-index.md`** — `topshot_ownership`: its two writers, `walk_missed_at`, wallet discovery (candidate seeding), unplaced-id hydration + prediction and its cost model, readers and their census gates, Series 2026-27 readiness, and the 2026-27 reward mechanics it maps onto (2026-10-17).
- **`ballerz-faces/`** — the Ballerz face trait (`ballerz_templates.face`): the project's MIT-licensed dataset, how it was checked against the chain and the art, and the 23 left empty (2026-12-24).
- **`filter-controls.md`** — the shared filter dropdowns / search boxes (`components/filters/*`, `lib/filter-match.ts`): which to use, keys, and seven traps (a trigger inside a `<label>` re-opens on pick; phone `innerWidth` lies; accent-sensitive `includes`/`ilike`), plus how to verify them in real Chromium and against the served bundle.
- **`text-colour-system.md`** — how text stays readable in both themes: `accentText` / the `-text` twins / `textSafeChip` / `labelOn` / the Tailwind light block, where NOT to apply them (definitions, SVG attributes, OG/email, fixed fills), and the four guards (2026-10-18, #194).
- **`player-identity.md`** — the player/team NAME model (crosswalk, aliases, `player_relations`, `resolve_player_name` / `resolve_team_name`), how the concierge uses it, the ESPN stats feed's measured facts, what a future pass adds by hand (2026-09-25).
- **`vitest-config-notes.md`** — the case histories moved verbatim out of the three vitest gate configs (2026-09-02); each config line points to its section.
- **`claude-md-condensed-originals.md`** — verbatim pre-restructure text of sections **shortened rather than moved**. ⚠ **Check here first if a detail seems missing.**
- **Physical (paper) cards are not in this folder either:** [`docs/physical/README.md`](../physical/README.md) — what exists (scan-to-claim is live for Trevor's account; the priced-slab prototype is OFF), the rules it keeps, the Panini digital↔paper matching, and Trevor's open decisions (2026-11-23).
- **The @RipPacksCity X calendar is not in this folder either:** [`docs/social/x-calendar.md`](../social/x-calendar.md) — slot table, house rules, the Sunday drops report format (main post + link-as-reply, team hashtags), images; scripts `scripts/social/x-draft.mjs` + `x-image.mjs`; drafted daily 8:12 AM PT by the "RPC daily X draft" scheduled task (2026-11-08).
- **The plan is not in this folder:** [`docs/strategy/roadmap-2026-10-17.md`](../strategy/roadmap-2026-10-17.md) is the canonical roadmap (a map, 2026-10-17), with one roadmap per collection in [`docs/strategy/collections/`](../strategy/collections/) and per feature in [`docs/strategy/features/`](../strategy/features/README.md). `roadmap-status.md` here holds the live numbers and the decisions log.
- **`schema-truth.md`** — read from the live DB; **wins on any disagreement with prose — but only as fresh as its stamp** (no generator; read the stamp).
