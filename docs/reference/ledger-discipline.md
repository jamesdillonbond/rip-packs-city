<!-- Extracted from CLAUDE.md on 2026-08-17 to bring that file under the memory-file
char limit. Content is VERBATIM; CLAUDE.md carries a one-line pointer to this file.
Same rules apply: every number here is a dated sample - re-measure before quoting. -->

# Ledger discipline (the full rule)

## WORKING STYLE — EXECUTE, do not narrate handoffs (Trevor, 2026-06-22, emphatic)

Cowork has a push-capable git clone, Supabase MCP (read+write), Vercel/Sentry, Chrome, and the scheduled-task/artifact tools. **If you identify a task you have the tools to do, DO IT in the same turn, then report it done.** Do NOT describe a task as a "Claude Code handoff" or "operator item" and stop when you could execute it yourself. Hand off ONLY what genuinely needs access you lack — and then hand off the actual committed artifact, never a promise. Repeatedly narrating work instead of shipping it wastes Trevor's time and angered him (he called it "lazy antics"). Ship first, summarize second, keep talk minimal.

**LOG EVERY CHANGE THAT TOUCHES `main` OR PROD STATE TO THE LEDGER (Trevor, 2026-07-16).** Any time you ship something that changes `main` or production DB/data state — a code push, a migration, a data mutation — append an entry to [docs/overnight/ledger.md](../../docs/overnight/ledger.md) *in addition to* shipping and summarizing. This applies to interactive Claude Code / Cowork sessions, not just the overnight passes. Keep it short: **date · what shipped · revert path** (the `git revert <sha>` and/or `DROP FUNCTION` / undo-SQL needed to reverse it). Newest entries go at the top of the dated section, in the same turn that ships the work — not as a deferred follow-up. **RE-READ THE LEDGER FROM DISK IMMEDIATELY BEFORE WRITING IT.** It is append-at-top and multiple sessions write it concurrently. Never write back a whole copy you read earlier in the session — splice your entry into the freshly-read file. This bit on 2026-07-19: commit `fecda2e` silently deleted 13 entries (353 → 340 entries, 3,298 → 3,184 lines) *while adding* its own entry, so it looked like normal growth — destroying revert paths for live prod migrations, including Claude Code's own `candy_offers` entry. Sanity check after writing: `grep -c '^### ' docs/overnight/ledger.md` must go UP by exactly the number of entries you added; if it went DOWN you just destroyed someone's revert path. ⚠ **SPLICE AT A LINE-START `^### `, NEVER at a substring match on `### ` — and that count check CANNOT catch you if you get this wrong.** A substring splice lands mid-sentence: your heading ends up buried inside another line (so the entry has no heading at all) and the host sentence's tail becomes a bogus heading, so the count goes UP by one and the CI `ledger-guard`'s heading-SET comparison sees nothing removed. Both checks pass on a damaged file. This has happened **five times**, twice on 2026-08-13 alone: `697dd86b` cut the ledger header in half by splicing on the `### <date>` that header quoted as a format example, and `49a8702a` hit the identical point hours later **while the repair for the first was being written** — so this is not an occasional slip, it is what the write path does whenever a doc quotes the format. Three more from 2026-08-11 are still live (filed, not repaired — `docs/overnight/inbox/2026-08-14T0210Z-…`; nothing is lost there, so the risk of a bad de-duplication outweighs the legibility gain). Containment is `scripts/find-swallowed-ledger-headings.awk`, run as a DELTA check inside `ledger-guard`; run it yourself after any hand-edit. ⚠ **It PRINTS A COUNT, not one line per offender — `| wc -l` on it always reads 1 and tells you nothing.** Read the value: it is **3** today (the three un-repaired 2026-08-11 splices) and has been stable there. A whole session's worth of "swallowed=1" readings came from piping it to `wc -l`; the delta checks were still sound because they `diff`ed the full output (`3` vs `3`), but the printed label was wrong. **Compare the number, or diff the output — never count its lines.** ⚠ Its rule is subtler than it looks — "a mid-line `### <date>` not preceded by a backtick" misses the incident that motivated it, because that splice landed immediately *after* a backtick; what distinguishes a deliberate citation is a **closed** code span. A rejected `git push` means someone else landed work — re-read after the pull, never rebase a whole-file rewrite. ⚠ **WHEN THE REBASE CONFLICTS ON THE LEDGER, DO NOT HAND-EDIT THE MARKERS** — this session already committed conflict markers into it once (`6b6e0194`). The safe resolution is mechanical: `git show :2:docs/overnight/ledger.md > /tmp/theirs.md` (`:2` is the UPSTREAM side during a rebase), then re-splice YOUR entry into *that* file at the first line-start `^### ` and `git add` it. That is the same discipline as the write path — start from the freshly-read file, never from the copy you had — and it makes the count check meaningful again, because the baseline is theirs. Verified 2026-08-16: 1497 → 1498 (+1 exactly), swallowed still 3, zero markers. ⚠ **AND THE RECIPE HAS A TRAP THAT COMMITTED MARKERS A SECOND TIME (2026-08-16, caught before push, repaired by `--amend`) — the safety check itself is the hazard, and it is the SAME substring-vs-line-start class this paragraph is about.** A resolver that verifies its output with an **unanchored** `"<<<<<<<" in out` trips on any entry that *quotes* the markers in prose — and an entry describing a previous marker incident does exactly that (upstream's entry cited `` `<<<<<<< HEAD` / `=======` / `>>>>>>>` `` verbatim). So the check fired on a **correct** resolution. ⚠ **Worse, the abort did not protect anything: `git add … && git rebase --continue` ran as a SEPARATE statement, not gated on the resolver's exit code, so the un-written CONFLICTED file was staged and committed** — the guard converted a good outcome into a bad one. Two rules: **anchor the marker check to line start** (`^<<<<<<< `, `^=======$`, `^>>>>>>> `) exactly as the splice is anchored, and **gate the `git add` on the resolver actually succeeding** (`python3 … && git add … && git rebase --continue`). Recovery, if it lands anyway: it is only the 3 marker LINES that are wrong — both sides' entries are intact — so strip lines matching those anchors, assert exactly 3 were removed and that headings equal upstream+N, then `git commit --amend`. ⚠ Also **restore the blank line before your heading**: a conflict resolution can butt `### ` directly against the previous bullet, which every other entry in the file has a blank line before. ⚠ **BUT CHECK THAT ONE AS A DELTA, NEVER ABSOLUTELY — measured 2026-08-16, 303 headings already lack the blank line**, so "every heading is preceded by `\n\n`" fires on a perfectly correct resolution and is unusable as a gate. Assert `noblank(out) <= noblank(theirs)`, i.e. *I introduced no new instance*. **This is the same shape as the incident that added the rule** (a safety check that fired on a correct resolution and then broke a good commit) and it appeared on the very next resolution after that rule landed, so the generalization is worth stating outright: **a ledger check whose baseline you have not measured is a check you do not know the meaning of** — measure the file first, then decide whether the assertion is `== 0` or `<= before`. Skip it for pure research / Q&A / no-op turns that change nothing on `main` or prod — those have no revert path and only dilute the ledger.

🚨 **`git revert <sha>` paths recorded BEFORE 2026-08-03 no longer resolve, in this file and in the ledger.** The `git filter-repo` + force-push on 2026-08-03 (purging leaked live Dapper session cookies, `ba6ffef2`) rewrote every pre-purge commit sha. Measured 2026-08-03: **11 of 12** spot-checked shas are gone (`4d1b74c7`→ now `3809425b`, `e719e5e5`, `8d1b9827`, `cb46a406`, `abe40f79`, `c1d25139`, `1a4c77a7`, `f1c20d0c`, `49b92983`, `2c5c9ad2`, `b4328b17`, …). **A missing sha does NOT mean the commit never existed** — find it by its commit MESSAGE (`git log --grep=`), or recover old→new from the Vercel deployment list, which still stores each old sha beside its full commit message. **The DB half of every revert path is unaffected** (revert SQL names functions/tables, not shas). Any sha you cite from here on is post-purge and fine.

---

## The resolver's OWN guards go stale — two live instances, 2026-08-17

⚠ **Both of these fired on CORRECT splices, and both were survivable only because the `git add` was gated on the resolver's exit code.** That gating is the load-bearing part of the recipe above; without it each of these would have staged a bad file instead of refusing.

1. **The unanchored marker check, reproduced within an hour of reading the rule that documents it.** A resolver verifying its output with `'<<<<<<<' in out` aborted a correct resolution, because ledger entries **quote** conflict markers in prose — including the entries describing previous marker incidents. **Anchor to line start** (`^<<<<<<< `, `^=======$`, `^>>>>>>> `), exactly as the splice itself is anchored. This is now the **sixth** recorded instance of the substring-vs-line-start class in this file.

   ⚠ **Again on 2026-12-24, and this time the gate was missing:** `'<<<<' not in out` stopped a correct splice, but `git add` and `rebase --continue` ran on the next line and committed the file with its markers in. Caught before the push by reading the diff. Put the resolver and the `git add` in ONE `&&` chain. The same hour, a file-wide `sed` meant for one heading ("right behind the 10:30 PM PT push") also rewrote another thread's: edit your entry's text before splicing it, never the ledger after.

2. **⚠ NEW — a title assertion pinned to a literal from the PREVIOUS run.** The resolver asserted the spliced entry's heading contained a fixed string (`'CLAUDE.md refresh'`) as a sanity check that it had grabbed the right block from `:3`. That is correct exactly once: the **next** push, with a different entry, it rejected a perfectly good splice. **Parameterize it** — pass the expected title in (`sys.argv[1]`), or assert the shape (`^### 2026-`) rather than the content.

⚠ **The generalization is one this repo already holds for tests, and it applies to the write path too: a guard that NAMES its instances dies on a rename.** Three CI guards have died that way. A resolver is a guard; the same rule binds. **Assert the PROPERTY (a line-start heading, a +1 delta, no line-start markers), never a spelling you happened to use last time.**

⚠ **And keep the delta checks, which is what makes a stale guard survivable:** `headings(out) == headings(theirs) + 1` and `noblank(out) <= noblank(theirs)` are both baseline-relative, so they stayed correct across two rebases while the content-pinned assertion did not.


---

## Future-dated headings — the warning was not the fix (2026-08-17)

The ledger is dated **Pacific**. Almost every writer runs on **UTC**: CI, the cloud sandbox, the nightly pass. Between 17:00 PT and midnight PT, UTC is already on the next day, so a session that stamps from `date -u` writes a heading dated **tomorrow** — which sorts wrong in a newest-first file and reports work on a day that has not happened.

⚠ **Measured 2026-08-17: FOUR entries mis-stamped inside 35 minutes** — `4b32934` (18:21 PT), `a18c39a` (18:09), `b7ec40b` (18:04), `2892f29` (17:46), all authored on the 17th, all stamped `2026-08-18`, all interleaved with correctly-dated 08-17 entries. The warning was **already present in both this file's header and CLAUDE.md** the entire time. Four repeats past a documented warning is the signal to stop writing warnings and make the thing mechanically detectable.

**Shipped:** `scripts/find-future-dated-ledger-headings.mjs`, wired into the `ledger-guard` CI job as a **ban at population zero** (the four were corrected, so any hit is new). Prints the count, `--show` lists offenders.

- ⚠ **The guard MUST do its own UTC→PT conversion, and that is why it is Node rather than awk beside its sibling `find-swallowed-ledger-headings.awk`.** A check that asks the runner for "today" computes *the same wrong date the bug did*, so a tomorrow-stamped entry looks like today's and it passes — the guard reproduces the exact defect it exists to catch. awk has no timezone database, and the shell fallbacks are worse than useless here: `TZ=America/Los_Angeles date` in Git Bash returns UTC labelled `GMT`, and bare `date` there has read a full calendar day ahead. **Verified by running the guard under `TZ=UTC`, `Asia/Tokyo`, `Pacific/Kiritimati` and `America/New_York` — 2 every time, while a naive host-clock version scored 1 and "thought today was 2026-08-18".**
- ⚠ **Derive the date from `formatToParts`, never from a locale's format string.** Asking `Intl.DateTimeFormat("en-CA", …)` for a YYYY-MM-DD shape is a trap: on a small-ICU Node build every non-`en-US` locale silently falls back to `en-US`, which formats `M/D/YYYY`, and the string comparison then never fires. Parts are locale-independent. The guard also asserts the assembled date matches `[0-9]{4}-[0-9]{2}-[0-9]{2}` and **exits 2 rather than passing** if it cannot derive one.
- ⚠ **Match `^### <ISO date>` strictly.** A loose "heading dated later than today" comparison fires on `### <date>` (quoted as a format example in the ledger's own header) and on every `### audit_20260705_*` heading, because both sort above a numeric date as strings. All three shapes are in the fixture and must stay silent.
- ⚠ **The CI step fails loudly if `node` is absent** rather than skipping. A guard that silently no-ops is indistinguishable from a passing one.

## Revert paths: `<sha>` is the convention, and naming the SUBJECT is what makes it usable (2026-08-17)

**Measured on the live ledger**, 1,665 entries: **1,009 record a revert path with an unresolved
`<sha>` placeholder, 136 carry a real sha, 520 have no revert line at all** (research / no-op
entries, correctly). So among entries that *claim* a revert path, **88% are unresolved**. `<sha>`
appears 1,098 times against 17 for `<this sha>` — the placeholder is the house convention, not a
lapse by one writer.

⚠ **Those three buckets are CLASSIFIER-dependent, so state the rule or the next reader will read a
re-derivation as rot.** The figures above segment on `^### ` and require a `**Revert…:**` line. An
independent classifier re-derived on the same file keyed on the `git revert` ARGUMENT instead — placeholder
if it starts `<`, real if it matches `[0-9a-f]{7,40}` — and read **1,094 · 130 · 439** over 1,666
entries, because entries naming `git revert` in prose without a `**Revert:**` line move from the
third bucket into the first. **The load-bearing number is the SHARE, and it is stable across both
rules: 88% vs 89% unresolved.** Re-derive the share; do not quote the buckets.

**Decision: keep the placeholder. Do not sweep, do not gate.**

- ⛔ **Do NOT add a delta guard on the placeholder count.** Measured before proposing it: **8 of the
  11 most recent ledger-touching commits would have RED**, because a `SHIPPED` entry legitimately
  adds a placeholder every time. The count rising is the convention working, not damage — unlike the
  swallowed-heading count, which only rises on a defect. **A guard whose trigger is the normal case
  gets switched off in a week.**
- ⛔ **Do NOT sweep the backlog.** Only **551** placeholder entries are dated on/after 2026-08-03 and
  could be resolved at all; the other **460** predate the `filter-repo` purge, so their shas no
  longer exist and no sweep can recover them. A ~551-entry mechanical diff across an append-at-top
  file that several sessions write concurrently costs more collisions than it buys.
- ✅ **A placeholder is HONEST from a session that cannot push.** The sha is not knowable before the
  push, and `git pull --rebase` rewrites it afterwards — so the alternative to a placeholder is a
  *guessed* sha, which resolves locally as a dangling object and fails for everyone else. **That is
  strictly worse than an admitted blank.**

**What to write instead — name the commit SUBJECT beside the placeholder**, so the entry carries its
own recovery:

```
**Revert:** `git revert <sha>` — resolve it with:
  git revert "$(git log -1 --format=%H --grep='test(ledger-guard): derive the strict-vs-loose counts')"
```

- ✅ **Verified on full history 2026-08-17** (a shallow clone cannot test this — the first attempt
  returned "no match" purely because the clone held 87 commits, all from one day). Post-purge:
  `derive the strict-vs-loose counts` → `0632156`. **Pre-purge, where the recorded SHA is dead, the
  MESSAGE still resolves:** `concierge model-retirement guard` → `4d192be1` (2026-06-22),
  `Special Serial Owners` → `821b6a28` (2026-06-19). **Resolve-by-subject is the one recovery path
  that survives a history rewrite**, which is exactly why it beats a sha that does not.
- ✅ **It fails LOUDLY on a bad subject rather than reverting the wrong thing:** an unmatched `--grep`
  yields an empty string and `git revert ""` exits **128** with `fatal: bad revision ''`. A resolver
  that silently picked a neighbouring commit would be the dangerous version.
- ⚠ Quote the subject **distinctively enough to be unique** — `--grep` takes the most recent match,
  and this repo has many commits sharing a prefix like `docs(ledger):`.

## Two rules the 2026-08-22/23 overnight added, both learned the hard way

⚠ **READ THE SHA IN A SEPARATE COMMAND FROM THE ONE THAT WRITES THE STAMP.** The ledger already says
to stamp the real revert sha *after* the push. That is necessary and not sufficient: twice in one night
a session composed the stamp text inside the same command that printed `git log`, which makes the sha a
**prediction**, not a reading — and a rebase had moved it both times. The commit succeeds, the entry
looks right, and the revert path points at nothing. **Two commands: read, then write.**

⚠ **A CORRECTED DATE IS NOT A CLOBBER, and the guard used to say it was.**
`find-future-dated-ledger-headings.mjs` fails a heading stamped in a day that has not happened in PT.
The repair it demands — correcting the date in the heading — removes one heading string and adds
another, so the count holds and the set moves, and the no-clobber arm's bare `comm -23` read that as
the concurrent-session clobber. **The guard punished the repair its sibling demanded**, and the only
escapes were mislabelling the commit `[ledger-roll]` or leaving `main` red (measured live: `0fa5388b`
failed the first arm, `2d082db1` — its correction — failed the second).
`scripts/find-clobbered-ledger-headings.mjs` now exempts a vanished heading **only** when another
heading carries the same body. A delete, a remove-one/add-one swap at identical count, and a *reworded*
heading are all still reported; `__tests__/ledger-clobber-detector.test.ts` pins that, and mutating the
detector to exempt everything reds three of its arms.

## The inbox INDEX has the same failure mode as the ledger, and now the same kind of watcher

`docs/overnight/inbox/INDEX.md` is a map of the live queue, and it lies in both directions.
**2026-08-22 22:59** — a concurrent session wrote back a stale copy and dropped **nine** filings, one
titled HIGH-PRIORITY, exactly the clobber this file's ledger rules exist to prevent, on the other map.
**2026-08-23 ~08:00** — the overnight pass archived two drained filings and left their entries, so the
index called two closed items open. Both were caught by
`__tests__/inbox-index-lists-every-filing.test.ts` (ban at zero, both directions) on the next CI run,
neither by a reader. ⚠ **Archiving a filing means deleting its entry in the same commit** — and if the
archive decision is later reversed, the entry has to come back with it.

## 🚨 The inbox's CONTENT had no watcher at all until 2026-09-03 — only its FILE LIST

The section above is about `INDEX.md`, the map. **The filings themselves were unguarded**, and on
**2026-09-03** that cost a correction. Two sessions edited
`docs/overnight/inbox/2026-09-02T2329Z-sixteen-routes-filter-fmv_current-…md` twenty minutes apart;
the second rewrote it in place from a copy read before the first landed, deleting an **84-line
`## ⛔ CORRECTION` block — the block refuting the filing's headline measurement**. Caught by a human
reading the diff (`4ed563071` destroyed it, `2f1263240` restored it). Nothing in CI moved.

🚨 **All three existing inbox guards passed, and none of them COULD have failed.**
`inbox-index-lists-every-filing`, `fix-inbox-index-counts` and `inbox-is-append-only-since-the-rule`
ask *which filings exist* and *how many*. **A rewrite that keeps the file keeps the count.** That is
the ledger's own 2026-07 lesson — *diff the SET, not the count* (`2966c0a`, 356 → 356 while
destroying two revert paths) — sitting unlearned one directory over. The first response was a memory
note, which is the shape this file already records as insufficient: *a rule that lives only in prose
is a rule that holds until someone follows the older convention.*

**The guard:** `scripts/find-clobbered-inbox-corrections.mjs` + the `inbox-guard` CI job (push-only,
`fetch-depth: 2`, HEAD~1 vs HEAD for every changed filing outside `archive/`), pinned on every event
by `__tests__/inbox-corrections-cannot-be-silently-clobbered.test.ts` — whose cases are built from
the **real** before/after text, so they fail if it stops catching what actually happened.

⭐ **It took three designs, and the two failures are worth more than the fix.**

| design | on the incident | on the repair | why it died |
|---|---|---|---|
| **v1** — every `## ` heading before must exist after | caught | **false-positive** | the repairing session legitimately RENAMED two sections while merging. Identical to the 2026-08-22/23 ledger case where *the guard punished compliance* — and a guard that reds `main` for an ordinary edit is one people disable. |
| **v2** — the after-file must still hold SOME correction heading | **missed** | clean | the clobbering commit ADDED its own correction while deleting the other, so the count went **1 → 1**. ⛔ *The count-blindness lesson, reproduced inside the guard written about count-blindness.* |
| **v3** — content fingerprint: a correction's longest body lines must still appear somewhere | caught (1) | clean (0) | renaming and moving are free; only deletion fails. |

⚠ **Corrections only, deliberately.** They are the highest-value, lowest-churn content in a filing —
they exist because someone acted on a wrong number — and *"the correction vanished"* has no
legitimate cause. Everything else stays free to be rewritten, so the guard has no reason to be
switched off. A genuine retraction opts out with `[inbox-correction-retracted]` in the commit
message, the same shape as the ledger's `[ledger-roll]`.

⚠ **Two shell traps the CI step had to dodge, both this repo's own:** a `… | while read` loop runs in
a **subshell**, so every counter it increments is discarded at the `done` and the step reports
`inspected: 0` whatever it found (fed from a file instead); and a **REMOVED** filing gets its own
error text, because *"splice into the current file"* is a remedy that does not work for a deletion,
and an error carrying a remedy that fails costs the guard its authority.

## 🚨 The trap none of the above catches: `git add -A` in the same command as a stash pop

**2026-08-29** — a `git stash pop` after `git pull --rebase` conflicted on the ledger, and the
`git add -A` **in the same shell command** staged the conflicted file. Three line-anchored markers
reached `main` (`211428ef7`). Every rule above was followed: the entry was re-read from disk, spliced
at a line-start `^### `, and all four guards were run and green — **before** the pull. The failure was
in the COMMAND SHAPE, not the splice, and it happened at the one moment none of the guards re-run.

Three things follow, and the third is the one that had been missing for months:

- ⛔ **Never `git add -A` in the same command as a `stash pop`, a `pull --rebase`, or a `merge`.**
  Stage by name, and only after checking for markers. A compound command hides the conflict notice
  above its own output.
- ⚠ **`git stash pop` on a conflict KEEPS the stash entry** (`git stash list` still shows it) — which
  reads like a safety net and is not one, because the working tree is already conflicted and `add -A`
  will happily commit it. Drop the stash only after the file is verified clean.
- 🚨 **The repo had extensive written guidance about this exact trap and ZERO instruments for it.**
  Nothing in 1,399 test files checked for conflict markers. `__tests__/no-conflict-markers-on-main.test.ts`
  now does, over every tracked non-binary file from `git ls-files`. **Written guidance is not an
  instrument: it fires only on someone who remembers to read it, at the moment they are least likely to.**

⚠ **The guard is line-anchored and requires BOTH an opening and a closing marker**, because an
unanchored grep for these strings returns hits on this repo's own prose describing the incident (that
false positive is recorded above), and because a Markdown setext H1 underline is a line of `=`.
Its positive control is not synthetic — it runs against `211428ef7:docs/overnight/ledger.md`, the
actual bad commit, and reds.

**Recovery, when markers do reach `main`:** both sides are usually intact and complete. Verify that
each side starts at a `^### ` heading, keep BOTH (newest first), and delete only the three marker
lines — programmatically, with the ordering asserted. Then re-run all four guards before committing.

---

## ✅ 2026-09-01 — THE RECIPE IS NOW AN EXECUTABLE: `scripts/resolve-ledger-rebase-conflict.mjs`

**Written because I hit instance SEVEN of the unanchored-marker false positive myself, roughly an hour
after reading the section above that documents it.** A rebase conflicted; I followed the recipe
correctly — re-splice into `:2:` at the first `^### `, gate `git add` on the resolver — and my *own*
retyped check was `merged.includes("<<<<<<<")`. It refused a **correct** resolution, because this ledger
quotes conflict markers in prose while describing this very class (9 occurrences in the file, **0** at
line start). ⭐ **Prose did not survive contact with retyping. Six sessions, then me.**

```bash
node scripts/resolve-ledger-rebase-conflict.mjs && git add docs/overnight/ledger.md
GIT_EDITOR=true git rebase --continue
```

It implements every rule in this file and **refuses to write unless all of them pass**, so the `&&`
gating is safe:

| rule | how |
|---|---|
| splice at a **line-start** `^### ` | `findIndex(l => /^### /.test(l))`, never a substring |
| **anchored** marker check | `/^(<<<<<<< \|=======$\|>>>>>>> )/m` — the seven-time bug |
| **gate `git add`** on the resolver | exits non-zero on any failure |
| heading delta | asserts `after - before === <entries carried>`, not a fixed +1 |
| blank-line check as a **DELTA** | asserts `noblank(out) - noblank(upstream) <= allowed`; `allowed` = entries carried in the STACKED layout, 0 in the blank-separated one (2026-10-18, below) |
| no content-pinned title assertion | auto-derives the entries to carry; nothing is spelled literally |

🚨 **2026-10-18: the resolver refused EVERY correct top splice once the newest entries became STACKED** (no blank line between headings, ~10-17 on). Splicing above upstream's first heading moves THAT heading off its blank line, so the delta read +1 and the script exited 1; the entry was spliced by hand. **Fixed:** it reads the layout from upstream's first two headings, emits the matching separator, and allows one stacked heading per spliced entry. A blank-separated ledger still gets zero allowance, so a block that butts its own entries together is still refused. Pinned by `__tests__/ledger-rebase-resolver-follows-the-separator-convention.test.ts`, which drives a REAL rebase conflict in a throwaway repo in both layouts; the stacked cases fail on the pre-fix script (planted-defect check run). ⚠ **A rule computed relative to a baseline can still be wrong when the CONVENTION it assumes changes under it.**

⚠ **The blank-line baseline is computed at RUN TIME, deliberately.** This file records **303** headings
lacking a preceding blank line on 2026-08-16; the live measurement on **2026-09-01 is 80**. The number
moved, so hard-coding either one would have produced a guard that fires on a correct splice. **A ledger
check whose baseline you have not measured is a check you do not know the meaning of** — so it measures.

**It auto-derives what to carry across**: the run of headings at the top of `:3:` that `:2:` does not
have. There is no hand-typed entry file and no title literal, which retires the second stale-guard
instance recorded above. ⚠ **It deliberately refuses** if the heading delta is not exactly that count —
the correct outcome when a session ALSO edited an older entry, which this append-at-top file's recipe
does not cover.

**Proven against the known offender, not a fixture:**
`__tests__/ledger-rebase-resolver-marker-check-is-anchored.test.ts` asserts in order that (1) the
offender still exists — an unanchored pattern DOES match the live ledger, which is the non-vacuity guard
— (2) the anchored pattern does not, and (3) the script contains no `includes("<<<<<<<")`.
⭐ **Mutation-tested both ways**: reverting the script to the unanchored form reds the suite with the
intended message; restoring it greens. The guard is known to be able to FAIL, not merely observed passing.
## ⚠ Two more shapes from the 2026-09-11 splices — `--theirs` in a STASH POP, and a commit that outran its own assertion

**1. In `git stash pop`, `--theirs` is the STASH — the opposite of a merge.** Resolving a
ledger/INDEX conflict during a stash pop with `git checkout --theirs <file>` keeps **my**
stashed copy and discards upstream's, which is exactly backwards from the mental model a
`merge` builds. It **clobbered a concurrent session's INDEX entry**, silently: the file was
well-formed, all four ledger guards were green, and the entry was simply gone.

- ⭐ **The only thing that caught it was a set comparison against disk** — listing
  `docs/overnight/inbox/*.md` and checking each against INDEX — run *before* committing.
  Recovered with `git show origin/main:docs/overnight/inbox/INDEX.md`.
- ⚠ **A count check would not have seen it**, because I was adding an entry in the same
  breath as destroying one: the total held. This is the *"diff the SET, not the count"*
  rule arriving through a git verb rather than a query.

**2. Gate the COMMIT on the splice, not merely on the assertion existing.** A splice
assertion correctly **refused a non-unique anchor** and exited non-zero — and the commit ran
anyway, because the assertion and the `git commit` were separate steps rather than
`&&`-joined. The commit message described content the tree did not contain, which is worse
than a failed splice: it is a *false record* of one. `scripts/resolve-ledger-rebase-conflict.mjs`
already encodes the `&&` form; **hand splices must borrow it.** Anchor on a string verified
unique in the freshly-read file first (`grep -c`), never on the first `^### ` alone when the
payload could match twice.


## ⚠ 2026-09-13 — a `Shipped:` line is a claim with a SHELF LIFE, and the session that wrote it is the one that falsifies it

A new shape, found by a hook rather than by a person. The 2026-09-12 `🔵 MEASUREMENT+CORRECTION`
entry opened **`Shipped: … No code, no DB, no deploy wanted`**, and that was **true when written**:
the work was two register items. Two commits later the same session shipped a comment fix to
`lib/sitemap-data.ts` — a `.ts` file, so it deploys — and the entry now **under-reported its own
blast radius**, still reading "no code" over a commit range that contained some.

⭐ **THE ENTRY DID NOT DRIFT; THE SESSION MOVED PAST IT.** Every other failure in this file is a
*write-path* defect — a bad splice, a clobbered heading, a marker committed. This one needs no
mistake at all: an accurate entry plus ordinary later work equals an inaccurate entry. So the
usual defences are blind to it. `grep -c '^### '` is unchanged, the swallowed-heading count is
unchanged, the rebase resolver never runs, and **nothing in CI reads a `Shipped:` line at all**.

⚠ **WHY IT MATTERS IS THE REVERT PATH, NOT THE PROSE.** A reader reverting that night's work
reads "no code" and reverts one docs commit, leaving the code commit live — the precise failure
the revert-path convention exists to prevent. **A `Shipped:` line is the index to a revert, and
an index that omits an entry is worse than no index**, because it is consulted and believed.

**The rule: before ending a turn, re-read the `Shipped:` line of every entry you wrote THIS
SESSION and check it against `git log origin/main..HEAD` (or the session's actual commit range),
not against what you intended when you wrote it.** Cheap, and it is the only check that can
see this. ⚠ **Correct it IN PLACE** — do not add a second heading for it, or the count check
that guards this file starts reporting growth for a correction. (Verified 2026-09-13: heading
count held at 1919 across both in-place corrections.)

🚨 **BUT "IN PLACE" MUST NOT MEAN EDITING THE `### ` LINE ITSELF when the entry is a one-line
heading (most are).** The no-clobber guard compares heading LINES between `HEAD~1` and `HEAD`, and
`find-clobbered-ledger-headings.mjs` deliberately reports a *reworded* heading (it is
indistinguishable from a delete-plus-add). So appending a result, a verification or a
correction to your own one-line entry reds `main` even though the count holds — **2026-09-29:
three commits (`541cabc91`, `392afeb68`, `873a213d2`) each appended "verified …" text to an entry
written earlier the same session, and each failed `Ledger no-clobber guard` with the entry listed
as DISAPPEARED.** Reverting the text afterwards rewords the line again and reds it a fourth time,
so leave it. **Put a follow-up on its own NON-heading line directly under the entry** (a line
that does not start with `### `, e.g. `↳ 2026-09-29 ~6:50 PM PT verified: …`). The heading is
untouched, the count holds, and the swallowed-heading detector only looks for `### ` mid-line. A
multi-line entry's `Shipped:` line (the case above) is already a non-heading line, which is why
the 09-13 in-place corrections passed.

⚠ **UPDATE, same evening (`9549ba216`): the guard now TOLERATES an in-place edit that keeps the
entry's identity** — its `### <date>` and its first `**bold title**`. The detector counts that
`date|title` key before and after, so an edited heading passes while a deleted entry (its key count
drops), a RETITLED entry, and a dropped duplicate still fail. All four of that evening's reds
(the three above plus `b5e0c2cb1`) pass under it. **The follow-up line above is still the
preferred form** — it leaves the original text intact for a reader — and a heading with NO bold
title (most pre-September entries) keeps the old rule: any rewording reds `main`.

⭐ **AND THE GENERALISATION, which is this repo's own rule pointed at its own bookkeeping:
*a recorded fact has a shelf life, and the entry most likely to be stale is the one nobody
re-reads because they wrote it.*** The measurement discipline in CLAUDE.md says re-derive a
number rather than quote it. A `Shipped:` line is a number of that kind.

## Rolling the ledger (biweekly `rpc-context-hygiene`; first run under this recipe 2026-09-24)

- **Block:** from the first line-start `### ` heading dated more than ~14 days ago (PT) up to the line before `## Declined — do not re-suggest`. First confirm no heading inside the block is newer. Append the block verbatim to `docs/overnight/ledger-archive-2026-H2.md` under a `⏬ Rolled <date>` note, keeping the live ledger's newest-first order inside the block. Update the header pointer line.
- 🚨 **The commit message MUST carry `[ledger-roll]`.** Otherwise the no-clobber guard reads the removed headings as the concurrent-session clobber and reds `main`.
- **Verify:** archive = old archive + exact block; new length = old − block; the legacy `## Declined` / `## Shipped (autonomous…)` / `## Queued — ARCHIVE` headers survive; future-dated = 0.
- ⚠ **Rolling can move DAMAGE out of the live file, which changes a guard's expected value.** The 09-24 roll carried the three 2026-08-11 swallowed headings into the archive, so `find-swallowed-ledger-headings.awk` went **3 → 0**. Every instruction hard-coding 3 then had to change: CLAUDE.md, `tooling-gotchas.md`'s VM push loop (`= 3 ] || exit 4` would have aborted every push), `resolve-ledger-rebase-conflict.mjs`'s hint, the `rpc-audit-drain` skill, and two scheduled-task prompts. **After a roll, grep for the old count across repo, skills and task prompts.**

## ⚠ MARKING AN ENTRY REVERTED: keep its first **bold** title — prepend the tag, never replace the title (2026-10-04)

`find-clobbered-ledger-headings.mjs` keys an entry on `date | first **bold** span` of its `### ` heading. A heading edited in place survives the guard only if that key survives. On 2026-10-04 a Cowork session marked its own (reverted) inbox-archive entry by rewriting the heading to `↩ REVERTED … ~~old title~~ — **WRONG: …**`: the bold span changed, the key vanished, and `1f256f5` failed the **Ledger no-clobber guard** (count unchanged, 1738 → 1738).
- **Do:** `### 2026-10-04 · ↩ REVERTED (\`815c984\`) · <original prefix> — **<original bold title, unchanged>** …` and put the reason in the body, or add a NEW entry that says the earlier one was reverted.
- **Once it is wrong, leave it:** the guard compares each push only to its parent, so the red is confined to that one commit; "fixing" the heading back removes the NEW key and reds the next push the same way. The 10-04 heading was left as is.
- **Before pushing a ledger edit (not an add), run the guard locally:** `git show HEAD~1:docs/overnight/ledger.md > /tmp/b && node scripts/find-clobbered-ledger-headings.mjs /tmp/b docs/overnight/ledger.md` must print `0` (run it after committing, against the commit's parent).
- **Recurred 2026-10-11 (`8673ed4`):** a correction that credited a concurrent fix was edited INTO the bold title (`… gate back to 90.86 %, and 90.98 % combined …`) instead of after it, so only that commit went red. Left as is, per the rule above. Most bold titles state a NUMBER, so a later correction is tempted to change that number; put the new figure in the body.

### ⚠ A closing heading must NAME every queue item it closes (2026-10-10)

`npm run ops:ready-queue` (and the night pass that reads it) marks a queued item "likely closed" only when a later
ledger HEADING contains the item's first backticked token plus a closing status word. On 10-09 one heading closed three
queue items but named only `chain-arrival-pack-pulls`, so the 10-10 night pass carried `topshot-sellback-walk` and
`topshot-pack-supply-backfill` as open for another night. **Put each closed item's own token in the heading, AND one of the closing words the matcher accepts (APPLIED / SHIPPED / FIXED / DONE / CLOSED / RESOLVED / VERIFIED).** A same-day heading that named `2026-10-05T0410Z` but said only `DATA` and `DROPPED` left that item reading open.

### ⚠ The resolver re-splices a STALE copy of another session's entry as yours (2026-10-25)

`resolve-ledger-rebase-conflict.mjs` treats every heading in your copy that is not byte-identical in upstream's as "added by this branch". If another session CORRECTED one of its own entries (e.g. a time fix) after your last pull, your copy still holds the old text — so the resolver re-splices it, and the push would publish that entry TWICE (once corrected, once stale). Caught on 10-25 by counting the entry's headings before pushing (2 locally vs 1 upstream). **After any resolver run, compare the heading count against upstream's: it must rise by exactly the number of entries YOU wrote** (`git show origin/main:docs/overnight/ledger.md | grep -c '^### '` vs the local count). If it rose by more, drop the stale duplicate (upstream's text wins) before pushing — on unpushed commits, `git reset --soft origin/main` and re-commit is the clean route.

## A wrong TIME in a heading is corrected in the body, not the heading (2026-11-19)

The no-clobber detector exempts a re-DATE: a heading that vanished is not reported when another heading carries the same text after the `### <date>` prefix. The time of day sits AFTER that prefix, so changing `~11:30 PM PT` to `~11:05 PM PT` in a heading is changed wording — `4f5cb54` did that to three headings and CI counted 3 entries lost. Read the clock before stamping (`TZ=America/Los_Angeles date '+%H:%M'`; an estimate drifted 25 minutes in one long session). If a stamped time is wrong, leave the heading and add "(actual: ~HH:MM PT)" as the first line of the entry.

**Second incident + recovery (2026-11-22):** `b6716e6` re-timed one heading (`~12:50` → `~12:40 PM PT`) and the DISAPPEARED arm failed, exactly as above. **Once a re-titled heading is on `main`, do not edit it back** — that removes the new string and fails the arm a second time. Leave it (its text is now correct); the next push that does not touch the ledger exits the guard early ("ledger unchanged in this push") and clears the red tip. Prevent it by reading the clock right before writing the heading, not when starting the entry.

**Third incident (2026-11-25, `05cedcd`): a STATUS word in a heading is the same trap.** The entry was titled "APPLIED …, NOT YET SCHEDULED" and retitled "… + pg_cron 933" once Trevor approved the schedule; the DISAPPEARED arm failed on that one heading (nothing else lost; left as is per the rule above). Write a pending state into the entry BODY (`- **Pending:** …`) and resolve it there with a new line, never in the heading.

## ✅ 2026-11-28 (~8:42 PM PT) — a same-day heading stamped AHEAD of the clock now fails the guard

`find-future-dated-ledger-headings.mjs` (pre-commit + CI) compared DATES only, so "`### <today> · 8:20 PM PT`" written at 6:16 PM passed. It now also reads the `H:MM AM|PM PT` (optionally `~`) of a heading dated TODAY in PT and fails it when it is **more than 20 min past the clock**; a heading with no parseable time ("evening") is not judged. Two real cases on 11-28 alone (one session estimating times instead of reading them; another stamping "9:00 PM" at ~8:25 PM). ⭐ **Stamp from the clock, never from memory:** `T=$(TZ=America/Los_Angeles date '+%-I:%M %p')`. ⚠ Headings are append-only — a heading the guard catches after it is committed is fixed by a CORRECTION entry, never by editing it (the ledger guard reads an edited heading as a deletion).

## ⛔ 2026-11-30 (~7:25 PM PT) — an EMPTY splice line number inserts the heading before EVERY line

`sed -i "${L}i …"` with `L` empty is `sed -i "i …"`: the entry lands before all ~45,000 lines (`d84cc45`, reverted by `6082c92` a minute later). `L` came out empty because the `&&` chain that computed it stopped at a failed `git stash pop` (a conflict), while the `;`-separated sed still ran — and the commit swept in the conflict markers too. **Abort when `L` is empty** (`[ -n "$L" ] || exit 1`), never put the splice after a `;` that follows a fallible step, and check `grep -c '^### '` rose by exactly 1 BEFORE `git add` (the count printed 1511 → 10553 and the commit still ran because nothing gated on it). Also: never `git stash pop` into files you are about to commit without checking it exited 0.
- ⚠ **Stamp a ledger heading from `TZ=America/Los_Angeles date`, read in the same command that writes it — never from a sense of how long the work took (2026-12-06 PT).** In one long attended session my estimates ran 4 to 14 minutes AHEAD of the clock five times (`find-future-dated-ledger-headings.mjs` tolerates a few minutes, so it passed each time and the wrong time would have stood). A build-and-wait loop feels longer than it is.

## A heading corrected in a LATER commit reads as a deleted entry (2026-12-11)

The CI `Ledger no-clobber guard` compares the `^### ` headings of `HEAD~1` and `HEAD`. A heading that existed and is gone fails the run, and a heading whose TEXT changed is, to it, gone.

- **What happened:** an entry was spliced and committed with a `__PUSH_TIME__` placeholder still in its heading (the command that filled it in sat behind a `&&` that a failed `git stash pop` had cut). The next commit corrected the heading. CI went red on that commit (`745ed4b`) with "Ledger entries DISAPPEARED". Nothing had been deleted. The commit after it was green.
- **Rule:** a ledger heading is final at its first commit. Before `git add`, grep the ledger for the placeholders your draft used (`grep -n '__PUSH_TIME__\|__PREFLIGHT__' docs/overnight/ledger.md`) and get nothing back. A blanket `__[A-Z_]*__` count is not zero on this file (two old entries quote `__CONFIRM_ME__`), so compare it before and after instead. If a committed heading is wrong, correct the BODY and leave the heading, or accept one red guard run and say so in the handoff.
- **And the command shape that caused it:** a here-document ends the `&&` chain it sits in. Commands on the lines after its closing `EOF` run whether or not the chain before it succeeded. Put the splice in the same chain as the edit that prepares it, or check the placeholder count first.

**A pushed heading is final (2026-12-24).** The no-clobber guard reads a reworded heading as a deleted entry, so turning a pushed "⏳ CODE waiting" heading into "shipped" reds that push (nothing is lost, and the next push is green). Leave the waiting entry's heading alone and write the outcome in its body, or add a new entry.

## A code change that rides inside a docs commit (2026-12-24)

`96ced2e0` is titled "docs: …" and holds the whole Road to the Super Bowl board. Code was staged, stashed for a rebase and popped back; the next `git commit` for the docs took everything staged. The site was fine, but the revert target has a misleading name and the red unit test looked like it came from a docs push.

- **Before a docs commit, read `git diff --cached --stat`, not `git status`.** After it, read `git show --stat`. If code is in it and it is not pushed, reset and split.
- **A new file under `lib/` meets tree-walking guards that no related-tests grep finds.** Run the whole suite (about 12 minutes on two cores) or `npm run preflight` before the first push of a new surface. The missed one was `a-search-box-matches-accented-names`: `main`'s unit shard stayed red for about an hour, and three other sessions spent time on it.
- **When you promise other sessions a fix, give a time and keep it, or tell them to take it.** The promised one-line fix missed its slot; two others then carried it, and the merge doubled an import.
