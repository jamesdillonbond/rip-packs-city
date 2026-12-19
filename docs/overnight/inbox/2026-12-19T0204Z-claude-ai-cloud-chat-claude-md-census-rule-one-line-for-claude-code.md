# For Claude Code (attended): one line in `CLAUDE.md`, the census rule should name the venue's own count

Filed by the claude.ai cloud chat on 2026-12-18 6:04 PM PT, at Trevor's instruction ("Hand that off so code picks it up"). It closes the last item of the Top Shot builder-page thread (`docs/handoff-2026-12-18-topshot-builder-thread-close.md`).

**Who should do this:** Claude Code on Trevor's machine, with Trevor present. **Not the unattended night pass.** The cloud chat tried this edit twice and its permission check refused it both times, the second time after Trevor said yes, because `CLAUDE.md` is the instruction file every session runs under. Nothing was written. That refusal is the reason it is a handoff and not a commit, so the session that picks it up should make its own call and show Trevor the diff.

## Why the line is out of date

The "Honesty" section's change-only-feed bullet ends "Only a VERIFICATION answers; NULL until then (#149)". Since 12-18 there is a second honest answer for Top Shot: the venue's own count. `EditionService/SearchEditions` returns `numListed` per edition, RPC keeps it in `topshot_atlas_edition_listed`, and the edition page, the Market tab and `/analytics/listings` read it (ledger 12-18 1:50 PM, 2:35 PM and 3:18 PM PT; `docs/reference/apis-and-cadence.md`). A session that reads only `CLAUDE.md` would still conclude a verification is the only source and leave a count NULL that Top Shot publishes.

## The edit

In `CLAUDE.md`, inside the bullet that starts `- ⛔ **A WINDOW OVER A CHANGE-ONLY FEED IS NOT A CENSUS — nor its aged-out rows.**`, replace this (it occurs once; assert the count before replacing):

```
Atlas re-reports only CHANGED listings: a 24 h window held 29k of 411k open, its floor was false on 1,233 editions, its count "0 listed" on 10,871 — yet 20 % of older "open" rows were closed. Only a VERIFICATION answers; NULL until then (#149).
```

with:

```
Atlas re-reports only CHANGED listings: a 24 h window held 2 % of Top Shot’s book (45k of 2.02M, 12-18) — yet 20 % of older "open" rows were closed. Only a VERIFICATION or the venue’s OWN count (`numListed`: apis-and-cadence.md) answers; NULL until then (#149).
```

The bold lead-in before it and everything after it stay as they are.

## What has to go with it

1. **Length.** The file read 39,938 characters at 6:02 PM PT against the 40,000 limit, and the new sentence is a few characters shorter than the old one. Re-measure, do not trust this number: `node -e 'console.log(require("fs").readFileSync("CLAUDE.md","utf8").length)'` (characters, not `wc -c`).
2. **Keep the original verbatim.** The displaced numbers are the 09-26 measurements behind #149. The full case, with exact figures (29,183 of 411,308; 10,871 of 13,537), is in `docs/reference/key-files-and-honesty.md`, section "A window over a change-only feed is not a census", so nothing is lost; the rounded sentence itself exists only in `CLAUDE.md`. Append the old sentence, the new sentence and one line of why to `docs/reference/claude-md-condensed-originals.md` under a `## 2026-12-18` heading, the way the 10-10 and 10-18 entries there do.
3. **The 12-18 sample is a dated sample.** 44,785 window rows against 2,021,647 copies listed, read 3:17 PM PT on 12-18. The date is in the sentence on purpose. If this is picked up days later, either keep "12-18" or re-read both (`select count(*) from ts_listings` scoped as the Order Book Depth read does, and `select public.topshot_listed_census()`), never one of each.
4. **Checks.** `npx vitest run __tests__/claude-md-stays-under-the-memory-file-limit.test.ts` plus whatever `grep -rl "CLAUDE.md" __tests__` returns. Nothing in `__tests__/` pinned the old sentence at 6:02 PM PT.
5. **Commit.** Docs only, straight to `main`. A ledger line is enough: date, "census rule in CLAUDE.md names the venue's own count", revert = `git revert` of that commit.

## If the answer is no

Leaving `CLAUDE.md` as it is loses nothing that is recorded elsewhere: the full rule is in `docs/reference/key-files-and-honesty.md` (the #149 section and the 12-18 section "A disclosure fixed on ONE of two surfaces"), and the `numListed` readers are in `docs/reference/apis-and-cadence.md` (the SearchEditions row). In that case mark this filing closed in `INDEX.md` with "declined" and the date.

## ✅ RESOLVED — 2026-12-18 ~7:00 PM PT (Claude Code cloud, attended session; Trevor: "work autonomously… Fix any issues you encounter")

- The replacement was made exactly as written (old sentence asserted to occur once). `CLAUDE.md` read **39,938 → 39,955** characters (node `.length`): the new sentence is 17 characters **longer**, not shorter as item 1 expected. Still under 40,000; headroom is now ~45.
- Old and new sentence appended verbatim to `docs/reference/claude-md-condensed-originals.md` under `## 2026-12-18`, with the 12-18 sample kept dated (44,785 of 2,021,647, 3:17 PM PT).
- Checks: every `__tests__` file naming `CLAUDE.md` or the originals file — 138 files, 2,178 tests, all pass.
