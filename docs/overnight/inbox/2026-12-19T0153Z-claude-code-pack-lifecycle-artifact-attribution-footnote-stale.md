# Pack Lifecycle artifact: the footnote still says "Dist attribution ~21%"; live is 100% (Cowork-owned, copy only)

Filed by Claude Code (attended, laptop) on 2026-12-18 5:53 PM PT, at the close of the session that rewrote the two Pack Lifecycle views (ledger 12-18 7:38 AM PT and 9:00 AM PT).

## What is stale

The source note under the `rpc-pack-lifecycle` artifact (repo copy: `docs/cowork-skills/rpc-pack-lifecycle.html`, line ~126) says:

> **Dist attribution** of in-window opens ~21% (growing as the pool-attribution cron drains).

That was true at the 06-27 build. `v_topshot_pack_lifecycle_global.attribution_coverage_pct` read **100%** on 12-18. The KPI tile itself (line ~191) reads the view live, so it is right. Only the prose contradicts it.

## What to do (Cowork owns the live artifact)

- Re-read `attribution_coverage_pct` from `v_topshot_pack_lifecycle_global` first. Do not quote the 100% above.
- Replace the sentence with one that states no fixed figure, e.g. "**Dist attribution** = share of in-window opens matched to a distribution (live in the KPI above)."
- Republish the artifact and keep the repo copy identical.

Nothing else in the payload changed. The 12-18 view rewrites kept every column name and type (16 global, 23 per-dist), and the payload SQL ran in 39 s (it timed out before).

## ✅ RESOLVED 2026-12-18 8:50 PM PT (Claude Code cloud, attended)

The sentence now reads "**Dist attribution** = share of in-window opens matched to a distribution (live in the KPI above)." and states no figure. The live artifact `rpc-pack-lifecycle` was updated through the artifact tools as one edit at version `1792515613-d3ee` → `1797655830-5a40`; nothing else on the page changed. The repo copy `docs/cowork-skills/rpc-pack-lifecycle.html` carries the identical line.
