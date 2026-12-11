<!-- Extracted from CLAUDE.md on 2026-08-17 to bring that file under the memory-file
char limit. Content is VERBATIM; CLAUDE.md carries a one-line pointer to this file.
Same rules apply: every number here is a dated sample - re-measure before quoting. -->

# Autonomous Cowork tasks (full)

## What Cowork can reach (displaced from CLAUDE.md 2026-09-14, VERBATIM)

> Cowork has a push-capable clone, Supabase MCP (read+write), Vercel/Sentry, Chrome and scheduled-task/artifact tools.

⭐ **This is the premise behind CLAUDE.md's WORKING STYLE rule** (*"If you identify a task you have the tools to do, DO IT in the same turn"*): the sentence enumerating the tools moved here so the RULE could stay in the memory file, which sits at its character cap. ⚠ **It is a dated sample like every other number in these docs** — the set has changed before (the sandbox shell has been down since 2026-09-08, which removed `bash`/`git` from that list without removing the MCP or file-tool halves). **Re-derive what you actually have before concluding you cannot do something.**

## Autonomous Cowork tasks (READ before/while building)

Two scheduled Cowork tasks run autonomously against this repo. Any Claude Code or human session should know they exist and coordinate via the shared ledger so daytime work doesn't duplicate or collide with them.

- **`rpc-daytime-monitor`** — READ-ONLY, every ~3h (≈8am–11pm local). Sweeps health (`pipeline_runs`, sentinel, Sentry, advisors, Vercel deploys), validates the live Cowork dashboards, and appends candidate work to `docs/overnight/inbox/` (one timestamped file per run). Ships nothing.
- **`rpc-nightly-autonomous-pass`** — 1am local. Drains the inbox plus its own review and autonomously ships ≤4 genuinely-low-risk changes to `main` (collision-gated, CI/typecheck-gated, each independently verified by a fresh subagent), repairs broken artifacts, runs a post-ship regression watch with auto-revert, then writes `docs/handoff-<YYYY-MM-DD>-overnight-pass.md` and a morning digest. Off-limits (queued, never auto-shipped): hot/payer wallet, secrets/env, auth & lockdown (`proxy.ts`), destructive SQL, FMV/ingest/pricing/pack-EV/concierge/sniper route logic, and gated work (chain-two, Phase F). 🚨 **AND ANYTHING THAT RE-OPENS METERED SPEND — above all `unpause_project`.** On 2026-09-10 a **Vercel SPEND-CAP pause** (confirmed by Trevor) took the site and ~20 HTTP lanes down for ~10 h; `unpause_project` was one call away and using it would have re-opened spend against a cap that had genuinely been hit. ⛔ **A `DEPLOYMENT_PAUSED` 503 is a BUDGET state, not an outage to fix: escalate, never unpause.** ⚠ And the cap was raised only SLIGHTLY afterwards, so **this can recur** — see #76 for the blast radius and why no detector caught it.

Shared state lives in `docs/overnight/`:
- `ledger.md` — rolling record of queued / shipped / declined items, each shipped item with its revert path. The **"Declined — do not re-suggest"** heading is Trevor's: add an item there to stop the pass proposing it.
- `inbox/` — monitor → night-pass handoff. ⛔ **APPEND-ONLY since 2026-08-17 — do NOT archive after draining** (it used to say so; see "The inbox-archival instruction conflicts with `INDEX.md`" below). Every new filing needs its `INDEX.md` entry in the same commit.

### ⚠ When the night pass CANNOT push (added 2026-08-25) — leave a COMMIT, not loose files

The pass has run NO-PUSH on consecutive nights. Its artifacts (`ledger.md` entry, `metrics-latest.json`,
`docs/handoff-<date>-overnight-pass.md`) are written to the mounted tree and flagged *uncommitted*, which
means **they are invisible to `git log` and survive only until a human happens to notice them.** On
2026-08-25 a Claude Code session found the previous night's artifacts sitting unstaged and committed them by
hand; nothing in the repo would have surfaced them otherwise.

**Contract when push is refused:**

1. ⚠ **Record the ERROR STRING verbatim, and classify the mode from it** — `access denied by the git proxy …
   authorized repository set` (**CLOUD**, nothing local helps) vs `could not read Username for
   'https://github.com'` (**DESKTOP/bridge**). The 2026-08-25 handoff labelled itself "cloud" while quoting
   the desktop string. Full table + a four-command diagnostic:
   [tooling-gotchas.md](tooling-gotchas.md) → *Pushing from a sandbox*.
2. **Say plainly, in the handoff's first line, that a push-capable session must commit the artifacts** — and
   name them. "Flagged uncommitted" reads as bookkeeping; "these three files are unpushed work" reads as an
   action.
3. ⚠ **If you build a bundle or patch, build it against `origin/main`, NOT local `HEAD`.** Bundles are
   incremental, and one built from local HEAD fails on the recipient with a missing-prerequisite error.
4. ⛔ **Never re-embed a PAT to get around it** — it burned a real token on 2026-08-16, and `gh` carries the
   `workflow` scope a PAT lacks.

ⓘ **The standing fix is not credential-side.** Upstream `anthropics/claude-code#76248` (still OPEN, re-checked
2026-08-25) confirms the cloud 403 is *intended isolation*; the only remedy is **creating the session with the
repo attached as a source**. So a scheduled task created without the repo attached will refuse every night
until it is re-created with it — **that is an operator action, not something the pass can fix from inside.**


- `metrics-latest.json` — health baseline for overnight deltas + the post-ship regression watch.
- `focus.md` — optional; write a line here to steer the next night's priorities (e.g. "prioritize FMV throughput", "leave the pack pipeline alone").
- `.lock` — concurrency guard so two runs never commit at once. ⏱ **RETIRED 2026-12-11** for the scheduled tasks (they run in the cloud and cannot see the laptop mount): see the 12-11 note under "Push route for scheduled tasks".

Coordinating your own work: skim `ledger.md` before a session so you don't duplicate or collide; the night pass will not edit files committed in the last 24–48h. To halt all autonomous shipping (before a launch or during a risky refactor), create `docs/FREEZE.md` — both tasks drop to read-only while it exists. The weekly Monday `rpc-weekly-health-check` lists everything shipped autonomously in the prior 7 days, each with its revert command, so it can be reviewed or rolled back. The full task prompts live in Cowork (Scheduled), not in this repo.

### ⭐ Push route for scheduled tasks — CLOUD FIRST (2026-10-23)

> ⏱ **2026-12-11 (10:56 AM – 12:25 PM PT, Cowork cloud session, on Trevor's "Do all 10") — the recurring tasks are CLOUD-ONLY now; the blocks quoted further down this section are HISTORY.** All ten findings of `docs/overnight/inbox/2026-12-11T1822Z-scheduled-task-audit.md` were carried out. Every prompt written that day was built by script (each replacement asserted to occur once) and the stored copy compared byte for byte with the built file. What is true from here:
> - **Nightly pass `trig_01LVyAsFmq1rfhx7JGBhCM39`, daytime monitor `trig_01RjpeNFezFVewjJMDcUdEEZ`, context hygiene `trig_01HXVaCGfA69W5MpfotmBbaB`** (still bound to the laptop; prompts updated in place and re-signed by it): the top block is now "⭐ PUSH ROUTE — CLOUD ONLY (revised 2026-12-11…)". Work in the attached cloud clone and push plainly; the laptop folders have not connected since 12-04, so nothing depends on them and no `device_request_*` call is made. **FREEZE is read from `docs/FREEZE.md` in the clone. The mount lock `docs/overnight/.lock` is RETIRED** (it had been skipped for eight nights; the collision guard is the pull-rebase before each push plus the 24–48 h recently-committed rule). **The nightly's stranded-output sweep is RETIRED** (nothing writes to the laptop tree any more). The monitor's CI steps use `gh run list` in the clone.
> - **Eight tasks were recreated as cloud tasks** (same name and schedule; auto-approve; current model; the old `claude-opus-4-8` laptop-bound copies are DISABLED, not deleted): monthly memory consolidation `trig_01DiwWyxZEo2t1iEoj8zsEwT`, dependency advisory digest `trig_01L6XM4HKHCKay362Ap1UBJU`, monthly strategy review `trig_01BKHByHJn3kmFu31RP5RENi`, weekly health report `trig_01GwDYrcpg5EPPFpo5bajtFF`, data quality sweep `trig_01A2LsetuxxwxZw3yYLNpWUy`, flow ecosystem watch `trig_01JRveTfHNzVAVA9dvk8ojji`, pending signups watch `trig_01XEzb9s3c8YmhnNYmXwG8pu`, weekly health check `trig_017Uu8haPBJ3ptkMRPKUZxXF`. Each prompt opens with a "⭐ WHERE THIS RUNS" block and names the only file(s) it may push. Old ids, for a revert by re-enabling: `trig_0161RsWQkSoGFDSv5ruHqXuN`, `trig_01Ma1GnLwMMEH9k7YZMHHn9a`, `trig_01J7M3Qv6XoiB3u8kvQWhdJB`, `trig_01HoGJLqCycov7h4U6L98zHV`, `trig_018uPwKn5HTPVCn8SDfbk9tt`, `trig_01P84wXaJFYgheJ6W8A8TyvS`, `trig_01HVaeo2ybNhqbHdUxQtvKrt`, `trig_016Ki6RBQSPPY6f4FMHoRSSz` (disable the new one first, or both run).
> - **Three tasks now push their own output**, so the sentence below that "the flow ecosystem watch and the weekly health report need no change" is no longer true: flow watch → `docs/overnight/flow-ecosystem-watch.md`; weekly health report → `docs/health/PROJECT_HEALTH_<date>.md`; data quality sweep → its ledger entry + one handoff note.
> - **The dependency advisory digest is REPORT-ONLY**: it drops no index; it lists strictly-safe candidates with the DROP and the recreate statement.
> - **Weekly health check:** database baseline re-based to ~64.8 GB (12-11) with the flag line at ~75 GB (a pick: about three weeks at ~3.3 GB/week; Trevor may change it); the pack-EV read covers every collection.
> - **Schedules moved:** daytime monitor to :30 past (8:30 AM … 11:30 PM PT), out of the 5:00 PM and 11:00 PM database windows; `RPC: MFL API read in Chrome` to 4:17 PM and 10:17 PM PT, clear of the Fast Break sync in the same Chrome.
> - **Deleted:** the five disabled duplicates (`trig_01DB3MXrE3YZMtN4YpxpoKxN`, `trig_01Y5BeP9NXCwDhoUezH6MdX3`, `trig_01H9peMNj7LWJndZRrrbuAFA`, `trig_01EJxZDcuDpWcerHpKrYKgt8`, `trig_01ANm9nPL2WqknwMaJedfaAA`). **Panini freshness check** `trig_01K68ddYeWqUumNN2RavC4ht`: two phrases now say a healthy day is 3–4 walks.
> - **Monthly deep audit `trig_01JdFdNqbEYrdaF8KR7TthZy`** (added 12:31 PM PT on Trevor's "Do what you think is best"; next run 1:00 AM PT 12-15): its 10-24 laptop-first block is replaced by the same cloud-only block, and its two `C:\Users\TDill\…` read paths now name the clone. Updated in place, re-signed by the laptop, stored copy identical to the build. Surface QA was already cloud-first, so every recurring RPC task that pushes now does so from the cloud clone.
> - **Decided on the same answer:** the ~75 GB flag line stands; each old disabled copy is deleted once its replacement's first run is verified clean, and kept otherwise. Three one-time cloud checks do the reading and add a "First-run read" line below: `trig_0196yuG6VnGaqmqS8oFm8Z76` (Sat 12-12 10:07 AM PT: nightly, monitor, signups watch; changes no task), `trig_019hVUYSLZWMWT1cr4Jrp8Ww` (Wed 12-16 1:37 PM PT: six replacements and the deep audit; deletes the verified old copies), `trig_016UkLfX6pnQ2QnJpyEC6owo` (Sat Jan 2 10:17 AM PT: strategy review, memory consolidation, context hygiene; deletes the last two).
> - **Before and after text of the five prompts edited in place** (the revert material): Project doc `claude/patches/2026-12-11-scheduled-task-prompt-rewrites/before-after.md`. The 12-12 check also reads the 4:33 AM `wmc-fmv-stuck-resync` leg timing (focus steer item 17). Current inventory: the table under "Scheduled-task inventory" below.
> - **Tool facts learned:** `create_trigger` / `update_trigger` refuse a `sha256:<hash>:<path>` file reference for `prompt` (type it in full, then diff the stored copy); make the calls one at a time (a second call in the same block does not run); a prompt update to a laptop-bound task from a cloud session DID apply and came back re-signed by the laptop, while its model cannot be changed from here; `create_trigger` without `requires_local_device` makes a cloud task that carries the creating session's connectors and repo.
> - **Not yet proven by a real run** at the time of writing: none of the eight new tasks or four rewritten prompts had fired. First runs: monitor 2:30 PM PT 12-11; nightly 1:01 AM 12-12; signups watch 8:45 AM 12-12; health check 12:30 AM and health report 3:05 AM Mon 12-14; data quality 9:15 AM Tue 12-15; flow watch and dependency digest Wed 12-16; hygiene 12-24; strategy review and memory consolidation Jan 1. The thing to read on each: did it find the repo attached with push, and (memory consolidation) were the memory tools present.

> ⏱ **2026-12-03 (8:30 AM PT, claude.ai chat with the repo attached):** a task's repo scope is fixed when it is CREATED, and a scheduled run cannot `add_repo`. So the nightly pass was recreated from a chat that had attached `jamesdillonbond/rip-packs-city` (push): `trig_01LVyAsFmq1rfhx7JGBhCM39`, same prompt, schedule, folders and auto-approval; old `trig_01ANm9nPL2WqknwMaJedfaAA` disabled. In that chat `git push --dry-run origin main` exited 0 and `gh api …/dependabot/alerts` returned 30 alerts (no "repository not enabled" 403). Two unavoidable diffs: model `claude-opus-5-5` (old `claude-opus-4-8`; a device-bound task's model cannot be patched from a chat) and two extra connectors (Gmail, Dune). **10:00 AM PT, same chat, Trevor: "Recreate all four":** the other pushing tasks were recreated the same way (same prompt, schedule, folders, auto-approval; old copies DISABLED, not deleted): daytime monitor `trig_01RjpeNFezFVewjJMDcUdEEZ` (old `trig_01H9peMNj7LWJndZRrrbuAFA`, was opus-4-8), surface QA `trig_017kM9bfFu6zGuBZV72xb5Ny` (old `trig_01EJxZDcuDpWcerHpKrYKgt8`, was opus-4-8), context hygiene `trig_01HXVaCGfA69W5MpfotmBbaB` (old `trig_01Y5BeP9NXCwDhoUezH6MdX3`, was default model), deep audit `trig_01JdFdNqbEYrdaF8KR7TthZy` (old `trig_01DB3MXrE3YZMtN4YpxpoKxN`, was default model). All new copies run on opus-5-5 with Gmail + Dune added. A report-only one-shot `trig_011KfHRgTNNZxqkateFcPg9W` (Fri 12-04 10:17 AM PT) checks the first nightly + monitor runs and tells Trevor whether the old five can be deleted.

> ⏱ **2026-12-04 (10:20 AM PT, report-only check `trig_011KfHRgTNNZxqkateFcPg9W`): the recreated tasks WORK from the cloud.** This check's own session: `git push --dry-run origin main` exit 0, `gh api …/dependabot/alerts --jq length` exit 0 → 30. New nightly `trig_01LVyAsFmq1rfhx7JGBhCM39` fired 1:03 AM PT 12-04 (SUCCEEDED, session `…Q8JY14yKnZxjWdyx7e`); its handoff says "Push worked from the cloud clone (repo attached; `git push --dry-run` exit 0)", verdict GREEN · 0 shipped, and it landed 7 commits 1:06–2:14 AM PT (`89e9fe7c9` … `94a8f5fc1`). It reported Dependabot #34 still open with no 403 noted, but does not name its read method. ⚠ It also says the lock / FREEZE / stranded-output sweep were SKIPPED: the cloud run had no laptop folders connected (`connectedFolders` = []), though the task is device-bound with folders PRESENT. New monitor `trig_01RjpeNFezFVewjJMDcUdEEZ` pushed inbox filings at 5:06, 8:06 and 11:05 PM PT 12-03 (`f6f97b7b1`, `2fe73a0a6`, `85dca646b`); each carries a `Claude-Session` trailer, which the earlier VM-route monitor commits never did, so they came by the CLOUD route (the filings themselves do not name a route). Its 8:03 AM PT 12-04 run SUCCEEDED with no commit. All five old tasks are `enabled:false`, last runs before 10 AM PT 12-03 (nightly 1:02 AM, monitor 8:05 AM, surface QA 9:15 AM 12-03; hygiene 11-24; deep audit 11-15). Surface QA, hygiene and deep audit have not fired yet on the new copies. Verdict: the old five can be deleted (Trevor's call).

**The failure:** the task prompts pushed with `store --file=/sessions/<session>/mnt/rip-packs-city/.rpc-git-cred`. That path exists only when a run lands in the old LOCAL Cowork sandbox. Most runs now land in a **cloud container linked to the laptop**, where the path does not exist, so every such run fell to NO-PUSH and wrote its output onto the laptop's working tree, where nothing commits it. Recovered by hand on 10-15 (10-13/10-14 content) and 10-23 (the 10-19 weekly health report, the 10-21 flow-watch entry, two 10-22 monitor filings, a 10-20 data-quality ledger entry). The laptop tree had also drifted **631 commits** behind `main`, which matters because Task Scheduler runs `scripts/ingest-panini-runner.mjs` from it.

**The route, in order.** ✅ **Applied 2026-10-23 ~10:20–11:05 AM PT** with Trevor's explicit go-ahead ("Yes do it all"). The blocks at the end of this section are now at the top of the nightly pass, daytime monitor, context hygiene and monthly deep audit prompts, and each update came back re-signed by Claude Desktop (Windows). Before that approval, two `update_trigger` attempts were refused by the permission check.
1. **Cloud:** `add_repo` (Claude_Code_Remote connector; `ToolSearch "add_repo"` if deferred) with owner `jamesdillonbond`, repo `rip-packs-city`, access `push` → clone where its result says (normally `/home/claude/rip-packs-city`) → `register_repo_root` → `git push origin HEAD:refs/heads/main`. No credential helper: the session proxy authenticates once the repo is attached. Proven 2026-10-03 and 2026-10-23.
2. **Local sandbox:** the `.rpc-git-cred` store helper, only when that file path actually exists.
3. **Otherwise NO-PUSH:** write to the laptop tree as before AND list every unpushed path at the top of the task result under `UNPUSHED (mount-only):`.

**Stranded-output sweep (nightly pass, every run, when the laptop is reachable):** compare candidate laptop files against `origin/main` by `git hash-object` vs `git rev-parse origin/main:<path>`, never by `git status` on the mount (slow; can hang past 60 s). Candidates are new files under `docs/overnight/inbox/`, `docs/health/` and `docs/handoff-*.md`, plus local edits to `docs/overnight/ledger.md` and `docs/overnight/flow-ecosystem-watch.md`. Commit new files as they are (inbox filings with their `INDEX.md` line + `node scripts/fix-inbox-index-counts.mjs`). For the two edited logs, carry over only the entries absent from origin, spliced by the normal ledger rules. 2026-10-23 example: a three-way `git merge-file` of laptop ↔ old HEAD ↔ origin isolated the one stranded ledger entry. ⛔ Never edit or delete the laptop copies, and never run git against the laptop `.git` from a scheduled task.

**Running a `.cmd` on the laptop from a cloud session (2026-10-23):** File Explorer is grantable only at the CLICK tier (no typing). Open it, click the pinned `rip-packs-city` in the sidebar, scroll, double-click `Rip Packs City` → `cowork-push` → the script, then release the lock and poll the script's own log from the device shell. Writing the log to a file next to the script (`> "%~dp0<name>.log" ( … ) 2>&1`) is what makes the outcome readable without screenshots of a masked console. `cleanup-stale-worktrees.cmd` removed two worktrees (with their node_modules) natively in about 40 s; `rm -rf` over the bridge had managed ~500 entries per 3-minute call.

**Windows-native daily pull REGISTERED (2026-11-05, Trevor: "Can you do it?"):** `register-daily-pull.cmd` was finally run (the 10-23 attempt was refused by the permission check; its log had no entries 10-23 → 11-05, so the 5:37 Claude task was the only puller). Windows task `\RPC laptop pull main` on LAPTOP-E3BDP9VS runs `pull-main-ff.cmd` daily at **5:15 AM PT** (moved off 5:37 so it never overlaps the Claude task), Interactive-only (laptop on + logged in). The script's log `pull-main-ff.log` now also writes `behind=<n>` and warns on a leftover `.git/index.lock`. The 5:37 Claude task is now the BACKUP + verifier; it is not device-bound (`bound_device` absent), so its folder is not mounted at start until Trevor turns on "Require this computer" in the desktop app. Remove: `schtasks /delete /tn "RPC laptop pull main" /f`.

**⭐ CURRENT DESIGN (2026-11-13, Trevor: "Fix it and get it done long term") — the laptop tree is pulled by the laptop itself, never through a Cowork mount.** `scripts/panini-run.bat` runs `node scripts\laptop-tree-ff.mjs --from-launcher` before every Panini run (every 2 h), and the native 5:15 AM Windows task `\RPC laptop pull main` runs the same script via `Rip Packs City\cowork-push\pull-main-ff.cmd`. Native Windows git deletes its own locks; no folder mount or permission prompt is involved. The script clears only files byte-identical to origin/main (anywhere in the tree, not just `docs/`), keeps and reports anything that differs, renames an `index.lock` older than 10 min, never touches local commits, and always exits 0. In launcher mode it DEFERS when origin/main changes a `scripts/*.bat|*.cmd|*.ps1`, because cmd.exe re-reads a running .bat by byte offset; the 5:15 AM pull takes those. Outcome lines are prefixed `[tree-ff]` in `%USERPROFILE%\panini-run.log` and `pull-main-ff.log`. **The 5:37 AM Claude task `trig_01LW4PUZbvBwLRD3TRMjpB8W` is DISABLED (11-13 ~11:22 AM PT, read back `enabled:false`):** on 11-13 its mount was absent at fire time ("no folders connected"), and a mounted run cannot delete git's lock files, so it left `index.lock` behind for the next pull. ⛔ Do not re-create a Cowork-mount puller; if the tree stalls, read the two logs on the laptop. The paragraphs below are history.

**Device-bound replacement (2026-11-08, Trevor: "We need to get where you don't need to request repo access since this runs overnight when I'm sleeping"):** the 11-08 5:37 AM run of `trig_014mdFHh2m4AYTkYLTF7XxSV` started with NO folder mounted (task not device-bound), called `device_request_folder_access`, and waited for Trevor until ~7:06 AM PT — after the 6 AM Panini tick. Replacement: **`RPC laptop pull main (daily, device-bound)` = `trig_015m2ZbNHoNmtT7ExQAQeVJD`** (5:37 AM PT, `requires_local_device` + folder `C:\Users\TDill\rip-packs-city`, auto, push only on FAILED). Its create result said "bound: this computer (device 4c0a0b41-…)", but a later `list_triggers` row showed no `bound_device` field — ⚠ verify on its first run (11-09) that the folder was mounted at start. Prompt rules learned the same morning: (1) NEVER call `device_request_folder_access` / `device_request_delete_permission` from an unattended run — fail with a push instead; (2) one step per `device_bash` call — a combined strays+fetch+status call hit the 180 s cap; (3) no `git status` on the mount (a 30 s timeout tripped) — the ff-only merge refuses on colliding local edits and that refusal is the signal; (4) a stale `index.lock` is MOVED (mv needs no delete permission). The OLD task could not be disabled from its own session (auto-mode classifier "Cowork Scheduled Task Delete") — filing `docs/overnight/inbox/2026-11-08T1524Z-cowork-for-claude-code-or-cowork-delete-old-laptop-pull-task.md` — ✅ **DISABLED 11-08 ~8:05 AM PT by Claude Code (`RemoteTrigger update {enabled:false}`, read back false; not deleted — re-enable to revert).** The new task's `bound_device` (LAPTOP-E3BDP9VS) IS present on a `get` — only the `list` row omits it. Also seen 11-08 ~7:45 AM PT: the bridge reconnected (`get_device_info` listed the folder) but every `device_bash` call failed with a bare "device_bash failed in the device workspace" — the laptop VM shell itself was down; restarting the desktop app or the `.cmd` by hand are the fixes.

**Daily laptop pull (2026-10-23, Trevor approved):** `Rip Packs City\cowork-push\pull-main-ff.cmd` now runs `clear-landed-strays.mjs` first. That script deletes untracked docs/ files, and restores modified ones to HEAD, only where the bytes equal `origin/main`'s copy. Those are exactly the files the nightly sweep has already committed, and they would otherwise make every `--ff-only` pull refuse. It never touches a file that differs, and was tested against a scratch clone with both cases. ✅ **The daily pull runs as a Claude scheduled task: `RPC laptop pull main (daily)`** (trig_014mdFHh2m4AYTkYLTF7XxSV, created 2026-10-23 ~11:41 AM PT on Trevor's "You need to take care of this. I'm not going to be at my laptop for a few days"). It fires 5:37 AM PT daily, ahead of the Panini runner's 6 AM tick. It is device-bound to the laptop with the repo folder attached, auto-approve, and sends a push notification. Through the device shell it requests delete permission, runs `clear-landed-strays.mjs`, then `git merge --ff-only` (batched recipe below if that times out). It refuses on local commits or modified tracked files, and never resets or cleans. ⚠ A Cowork session could neither register the Windows-native alternative (`register-daily-pull.cmd`, same folder, "RPC laptop pull main" 5:37 AM; the click was refused as persistence) nor fire the new task on demand ("Cowork Run Routine Now" refused). The first real run is therefore 2026-10-24 5:37 AM. `register-daily-pull.cmd` stays as a laptop-local option for Trevor; running both is harmless (the second finds 0 behind). The by-hand path was verified end to end 2026-10-23 11:08 AM PT (27 files pulled, log in `pull-main-ff.log`). ⚠ **Gotcha:** `create_trigger` with `requires_local_device` but no `folders` came back bound with `folders: []`, so its runs could not have reached the repo. Folders cannot be added afterwards, so it was deleted and recreated with `folders: ["C:\\Users\\TDill\\rip-packs-city"]` (`folders_state: PRESENT`). Always check `derived_state.folders` in the create result.

**Verifying a scheduled-task change after the thread is archived (2026-10-23):** a `send_later` check-in is bound to the session that scheduled it, and once that conversation is archived it never fires. Seven older one-shot check-ins on this account show `ended_reason: auto_disabled_session_gone` with a FAILED last run. Schedule follow-ups that must outlive the thread as standalone one-shot tasks instead: `create_trigger` with `run_once_at`, a self-contained prompt, `requires_local_device: true`, and `folders` named explicitly when it needs the laptop. Then confirm `derived_state.folders_state: PRESENT`. Live ones from this change: `Verify 10-23 push-route + laptop-pull changes (one-shot)` (trig_015z3qDXp9Q2Qkn67rCE3oof, 2026-10-24 6:15 AM PT: did the nightly push from the cloud, did the 5:37 AM pull run) and `Verify surface QA push route (one-shot, 10-29)` (trig_0133TyqEAaUKDtpou5vM4q7i, 2026-10-29 11:15 AM PT). Each fixes what it finds and ledgers its verdict.

**Laptop tree sync (Trevor or an interactive session, not a scheduled task):** `Rip Packs City\cowork-push\pull-main-ff.cmd` (refuses on a dirty tree). From the VM shell, a single `git merge --ff-only` over hundreds of commits runs past the bridge's 180 s call cap, and background processes die at call end. What worked on 2026-10-23: `git checkout origin/main -- <60-path batches>` + `git rm` of the deleted paths, then `git update-ref refs/heads/main <origin sha> <old sha>`. That is resumable, and each batch took seconds.

**Prompt blocks as applied 2026-10-23 (the rest of each prompt was kept verbatim; per-task wording differs only in the clone path it replaces):**

- **All four pushing tasks** (ids as of 10-23 — all four recreated 2026-12-03, see the CLOUD FIRST note above for the new ids: `Rpc nightly autonomous pass` trig_01ANm9nPL2WqknwMaJedfaAA, `Rpc daytime monitor` trig_01H9peMNj7LWJndZRrrbuAFA, `Rpc context hygiene` trig_01Y5BeP9NXCwDhoUezH6MdX3, `Rpc monthly deep audit` trig_01DB3MXrE3YZMtN4YpxpoKxN):

  > ⭐ PUSH ROUTE (added 2026-10-23 — SUPERSEDES the `.rpc-git-cred` push route below wherever they conflict): these runs usually execute in a CLOUD container linked to Trevor's laptop, where `/sessions/<session>/mnt/rip-packs-city/.rpc-git-cred` does NOT exist, which is why NO-PUSH runs kept stranding output on the laptop's working tree. Push in this order: (1) CLOUD — call `add_repo` (Claude_Code_Remote connector; ToolSearch "add_repo" if deferred) with owner "jamesdillonbond", repo "rip-packs-city", access "push"; clone where its result says (normally /home/claude/rip-packs-city), call `register_repo_root`, use that clone as your working clone, and push with plain `git push origin HEAD:refs/heads/main` (no credential helper). (2) LOCAL SANDBOX — only if the cred file path exists, use the store-helper command below. (3) Only if both fail is the run NO-PUSH: list every unpushed path at the TOP of your result under "UNPUSHED (mount-only):". The laptop tree is `$HOME/mnt/rip-packs-city` via the device shell tool when cloud-linked; never run git against its `.git`. Recipe: docs/reference/autonomous-tasks.md → "Push route for scheduled tasks — CLOUD FIRST".

- **Nightly pass only, appended to that block:**

  > STRANDED-OUTPUT SWEEP (every run, when the laptop is reachable and push works): other tasks (daytime monitor, flow-ecosystem watch, weekly health report, data-quality sweep, surface QA, dependency digest) sometimes write files onto the laptop tree without pushing. Compare by `git hash-object <laptop file>` vs `git rev-parse origin/main:<path>` in your clone, never `git status` on the mount. Candidates are new files under docs/overnight/inbox/, docs/health/ and docs/handoff-*.md, plus local edits to docs/overnight/ledger.md and docs/overnight/flow-ecosystem-watch.md. Commit new files as they are (inbox filings with their INDEX.md line + `node scripts/fix-inbox-index-counts.mjs`). For edited logs carry over ONLY entries absent from origin (a 3-way `git merge-file` isolates them), spliced by the ledger rules. Commit as "docs: commit stranded task output (<paths>)", push, ledger it, and name it in the digest. Never edit or delete the laptop copies.

✅ **Closed 2026-10-23 ~12:40 PM PT: `Rpc surface qa` (trig_01EJxZDcuDpWcerHpKrYKgt8, Thursdays 9:15 AM PT) now carries the CLOUD-FIRST push block,** including a note that the nightly sweep does not cover `docs/cowork-skills/`. Its prompt had said "commit + ledger" with no push route. Applied once Trevor switched the session to manual approval; earlier attempts had been refused by the auto-approval check. A check-in at 11:15 AM PT 10-29 (in the session that made the change) verifies its first run left nothing on the laptop.

The flow-ecosystem watch and weekly health report have no git step at all ("do not touch git"), so their output always lands on the laptop tree. The nightly sweep is what carries it to `main`; their prompts need no change.

#### ⏱ 2026-10-24 first-morning verification — route (1) is unavailable in scheduled runs; two prompt edits are ready to paste

Measured by the 6:15 AM PT one-shot (ledger 10-24 "VERIFIED (+ laptop tree pulled by hand)"):

- **Route (1) did not run.** The 10-24 nightly (`cse_01EQvDygmASSDr8GNwtXiFq8`) had **no `add_repo` tool**, and cloud `gh` was add_repo-gated. It still pushed `3cc7c19e5` at 1:17 AM PT, because it ran the clone **inside the laptop VM** through the device shell, where `$HOME/mnt/rip-packs-city/.rpc-git-cred` exists. That is the working route today, not a fallback. The one-shot that verified it also had no `add_repo`; its repo arrived pre-attached instead.
- **The laptop-pull task's run status lies.** `trig_014mdFHh2m4AYTkYLTF7XxSV` finished as SUCCEEDED at 5:37 AM PT while the tree stayed 20 behind (reflog: no pull after 10-23 5:56 PM PT). `last_run.status` says the session ran. It does not say the tree moved. The one-shot fast-forwarded the tree by hand. Nothing had been stranded (ledger and metrics were byte-equal to HEAD).
- **Applied 2026-10-24 ~8:00 AM PT** (Trevor: "Figure out how either you or Claude code can take care of this"; `update_trigger` from a Claude Code cloud session, each prompt re-signed by Claude Desktop (Windows)): Paste 2 went in as the full prompt of `RPC laptop pull main (daily)` (first run under it: 10-25 5:37 AM PT). Paste 1 went in on `Rpc context hygiene`, with the rest of the prompt verbatim. **Then, ~8:10–8:16 AM PT, all the rest** (Trevor switched this session to manual permission): Paste 1 went into `Rpc daytime monitor`, `Rpc surface qa`, `Rpc monthly deep audit` and `Rpc nightly autonomous pass`. The nightly keeps its STRANDED-OUTPUT SWEEP. Surface QA puts CLOUD first (the Artifact tool publishes from cloud files), with a note on moving an edited file into the VM clone. Every prompt is the old text verbatim except the top block, and every one came back re-signed by Claude Desktop (Windows) with `folders_state` PRESENT. ⚠ **Lesson:** while the session was in auto mode, the auto-mode classifier refused `update_trigger` prompt edits on some calls and allowed them on others. In manual-permission mode they all went through. For prompt edits to scheduled tasks, ask Trevor to switch the session to manual permission first.

**Paste 1: replace the ⭐ PUSH ROUTE block** at the top of the four pushing tasks, and the matching block in `Rpc surface qa`:

> ⭐ PUSH ROUTE (revised 2026-10-24, SUPERSEDES every other push instruction in this prompt): scheduled runs execute in a CLOUD container linked to Trevor's laptop and usually have NO `add_repo` tool. Push in this order: (1) LAPTOP VM, the route that works: through the device shell tool, `git clone -q --filter=blob:none https://github.com/jamesdillonbond/rip-packs-city "$HOME/rpcwork"` (remove any old copy first; this is the VM home, not the mount), do all git work there, and push with `git -c credential.helper= -c credential.helper="store --file=$HOME/mnt/rip-packs-city/.rpc-git-cred" push origin HEAD:refs/heads/main 2>&1 | sed -E 's#//[^@ ]*@#//***@#g'`. ⛔ Never cat, echo or copy that file or any remote URL. Each device-shell call is capped at 180 s, so keep `npm ci` out of it. Success = `git ls-remote origin refs/heads/main` equals your HEAD. (2) CLOUD: if `ToolSearch "add_repo"` finds the tool, or the repo is already attached (`git push --dry-run origin main` in /home/claude/rip-packs-city exits 0), push plainly from that clone. (3) Only if both fail is the run NO-PUSH: list every unpushed path at the TOP of your result under "UNPUSHED (mount-only):". Never run git against the laptop's own `.git`. Recipe: docs/reference/autonomous-tasks.md → "Push route for scheduled tasks".

**Paste 2: replace the whole prompt of `RPC laptop pull main (daily)`** (the change: prove the outcome and fail loudly):

> Rip Packs City — daily laptop repo fast-forward. Report times in Pacific, briefly. Goal: keep C:\Users\TDill\rip-packs-city on origin/main (the Panini runner runs from it at 6 AM and every 2 h after). ⚠ A finished run is not a pulled tree: on 10-24 this task reported SUCCEEDED while staying 20 behind, so PROVE the outcome. Use the device shell; the repo is "$HOME/mnt/rip-packs-city" (if it is not mounted, request folder access once for C:\Users\TDill\rip-packs-city). If the laptop is unreachable, reply starting "FAILED: laptop unreachable" and send a push notification; no retry loop. 0) Record `git rev-parse --short HEAD`. 1) Request delete permission once for C:\Users\TDill\rip-packs-city (reason "git fast-forward of rip-packs-city"). If it is denied, CONTINUE: fetch and merge still work, and git only fails to clean up temp files. 2) `timeout 120 node "Rip Packs City/cowork-push/clear-landed-strays.mjs"`. 3) `timeout 90 git fetch -q origin main`; report behind/ahead. If ahead > 0 or `git status --porcelain -uno` shows modified tracked files, reply "FAILED: local work blocks the pull", list the files, push-notify, and stop. 4) If behind > 0: `timeout 170 git merge --ff-only origin/main`. On timeout use the batched "Laptop tree sync" recipe in docs/reference/autonomous-tasks.md. A stale `.git/index.lock` with no git running gets removed, or without delete permission moved to `.git/stale-index-lock-<time>`. Never reset, clean, or delete anything else. 5) VERIFY in a separate call: HEAD, origin/main, `git rev-list --count HEAD..origin/main` (must be 0), and `ls .git/*.lock` (must be empty). If either fails, reply starting "FAILED:" with the numbers and push-notify. Otherwise one line: "laptop tree <start> → <end> (<N> pulled, <M> strays cleared, 0 behind)". No commits, no pushes.


## 🚨 The inbox-archival instruction conflicts with `INDEX.md`, and the forbidden reading is the only executable one (2026-09-02)

The 2026-09-02 overnight handoff queued, for a push-capable run:

> *"A push-capable run (Claude Code / desktop) should `git mv` consumed filings into
> `docs/overnight/inbox/archive/` and commit."*

`docs/overnight/inbox/INDEX.md` says the opposite, and is the more specific authority:

> *"Archiving by date was considered and **rejected**… moving a filing that was never acted on would
> silently remove it from that queue, and nothing would ever surface it again. A date is not a
> drained-determination, and **no per-item drained state exists to read**. **Archiving is Trevor's
> call, not a chore.**"*

⭐ **The dangerous part is the qualifier.** "`git mv` **consumed** filings" is exactly the right
instruction — and nothing in the repo can tell you which filings are consumed. So the only
mechanically available reading is *by date*, which is the rejected one, and a queued item that says
"356 filings back to 08-09" points straight at it. **An instruction whose only executable
interpretation is the forbidden one will eventually be executed** — by a session that reads the
handoff and not the INDEX header.

⛔ A push-capable session checked this on 2026-09-02, was able to do it, and did not.

### What would actually unblock it

⛔ **SUPERSEDED — there is nothing to unblock: the inbox is append-only (focus.md, 2026-08-17) and `__tests__/inbox-is-append-only-since-the-rule.test.ts` enforces it. A per-item marker is how a filing is RETIRED IN PLACE, not a licence to move it.** On 2026-10-04 a Cowork pass read the paragraph below as the go-ahead, archived 47 marked filings, and turned `main` red until `815c984` restored them. Kept below as history.

A **per-item drained marker** written by whichever pass acts on a filing — front-matter, or a
trailing `## Drained <date> — <what shipped>` section. Archiving then becomes mechanical: move
anything with a marker older than N days. Until that exists the determination cannot be made from the
filesystem, and the answer stays "Trevor's call".

⚠ And archiving is never a bare `git mv`: **`INDEX.md` carries 4 CI assertions, two of them COUNTS**,
so a filing's INDEX entry must be deleted in the same commit or
`__tests__/inbox-index-lists-every-filing.test.ts` reds. `docs/overnight/inbox/archive/` already
exists — the directory was never the blocker.

🚨 **And since 2026-09-03 a filing's CONTENT is guarded too, not just its existence.** All
four assertions above are about *which* files and *how many*; a rewrite-in-place that keeps the file
keeps the count, and on 2026-09-03 one silently deleted an 84-line `## ⛔ CORRECTION` block from a
filing another session had just corrected. `scripts/find-clobbered-inbox-corrections.mjs` + the
`inbox-guard` CI job now compare HEAD~1 vs HEAD and fail when a correction's TEXT disappears
(renaming and moving it are free; `[inbox-correction-retracted]` opts a genuine retraction out).
**Editing an inbox filing follows the ledger rule: re-read it from disk immediately before writing,
and splice — never write back a copy read earlier in the session.** Full case, including the two
detector designs that failed on the real data:
[ledger-discipline.md](ledger-discipline.md).

## ⛔ NEVER commit from a `--no-checkout` / sparse clone without first loading the index from HEAD (2026-11-17)

The 11-17 overnight pass pushed `2e021e372` from `git clone --depth=1 --no-checkout --filter=blob:none` + a selective checkout (the laptop VM's `/sessions` disk is full, so a normal clone fails). A `--no-checkout` clone has an EMPTY index, so the commit recorded **9,617 files as deleted** — `main` held 6 files until `22814c462` restored it ~6:22 AM PT. Its Vercel build ERRORed, so prod stayed up; next time it may not.

**Safe recipe in a low-disk clone** (verified shape; no full checkout needed):

```bash
git clone --depth=1 --no-checkout --filter=blob:none <url> rpc && cd rpc
git read-tree HEAD                      # index = HEAD's tree; the worktree stays empty
git checkout HEAD -- docs/overnight/ledger.md docs/overnight/metrics-latest.json   # only what you edit
# ...edit those files...
git add docs/overnight/ledger.md docs/overnight/metrics-latest.json             # name paths; never -A
git diff --cached --stat HEAD | tail -1   # MUST read "N files changed" for your N files only
git commit -F msg && git push origin HEAD:main
```

Verified 11-17 ~7:08 AM PT on a local clone: without `read-tree` every file is staged as deleted; with it, the staged diff is exactly the edited file. `git status` still lists every file as missing from the (empty) worktree — expected; only the STAGED diff is committed.

**The gate before any push, from any clone:** `git diff --stat HEAD~1 HEAD | tail -1` — a deletion count in the hundreds or thousands means STOP; reset to `origin/main` and redo. The `/sessions` disk itself (85 stale `rcw-*` homes, owned by `nobody`) needed Trevor on the laptop; see `docs/handoff-2026-11-17-overnight-pass.md`. **Trevor reports it cleared (11-17 morning, not yet verified from a VM).** Next pass on the VM: run `df -h /sessions` first and record the free space in the handoff; with room, use a NORMAL full clone and keep the recipe above only as the low-disk fallback.

## ⏱ Pacing rules for any unattended session (binding; decided 2026-12-04)

Decided 12-04 ~11:00 AM PT on Trevor's instruction ("make decisions on these yourself based upon long term sustainability of the platform"). They bind every session nobody is watching: the nightly pass, the daytime monitor, a one-off scheduled task, and a Claude Code or Cowork thread told to work on its own for hours. An attended session may break them when the person watching says so.

**Why.** The 12-04 overnight thread pushed 12 production builds and ran three page sweeps (313, 251 and 107 pages) in six hours; 7 pipeline runs were killed by `statement_timeout` in that window against 0 and 1 on the two nights before. Six nights of `cron.job_run_details` did not separate the builds from an ordinary heavy night, except in the 3 and 4 AM hours where that thread's activity was densest. The missing fact was measured 12-04 at 10:56 AM PT: **every production deploy starts with an empty page cache.** 14 entity pages (Top Shot, Golazos, Candy) all answered `x-vercel-cache: HIT` before a deploy and all 14 answered `MISS` on their first request after it. So a code push does not cost one build. It makes every page's next request a fresh render against the database, and a sweep run after a deploy is a few hundred of those in a row.

**The rules.**

1. **One code push an hour, at most.** Commit as you go and push the batch. Docs-only pushes do not build and are not counted. Before pushing, read the production deployment list: another session's deploy in the last 30 minutes counts as this hour's push, so wait.
2. **No page sweep in the 30 minutes after a production deploy, and never while a build is running.** One sweep at a time, at most two pages in flight. A sweep is any crawl of more than about 50 pages, Playwright or curl.
3. **One heavy read at a time, and none in the 10 minutes after a deploy.** Heavy means an `EXPLAIN (ANALYZE)` or A/B on `sales`, `fmv_snapshots`, `wallet_moments_cache` or a Panini serial table, or any statement expected to run past 20 seconds.
4. **Batch migrations.** Each `apply_migration` bursts user-facing `PGRST002` errors for 10 to 20 seconds, so apply a batch together rather than one every few minutes.
5. **Read the kill count before each push and each sweep, not at the end.** Count `pipeline_runs` rows with `ok = false and error ilike '%statement timeout%'` since the session began, and the same clock window on each of the three nights before. If tonight is higher than the highest of those three by 3 or more, stop pushing code and sweeping for an hour, then read again. Say in the handoff that you stopped and what the numbers were.
6. **A watch belongs to a scheduled task or a `focus.md` steer, never to a sleep loop in the session.**

**What these do not cover.** A fix for something that is down for users goes out when it is ready. Say in the ledger that rule 1 was set aside and why.

**Falsifier.** If a night that kept these rules still shows a kill count 3 or more above the three nights before, the rules are not the lever: file it with the per-hour table and look at what else ran (the 12-04 handoff's "Failed / blocked" section has the six-night table to compare against).

## The two tasks, in one line each (moved verbatim from CLAUDE.md, 2026-09-19)

- **`rpc-daytime-monitor`** — READ-ONLY, ~3-hourly. Sweeps health, files candidates to `docs/overnight/inbox/`. Ships nothing.
- **`rpc-nightly-autonomous-pass`** — 1am local. Drains the inbox, ships ≤4 low-risk changes to `main` (collision- and CI-gated, each verified by a fresh subagent), writes a handoff + digest. Off-limits (hot wallet, secrets, auth, destructive SQL, **metered SPEND**): this file.

## Scheduled-task inventory and where the nightly pass actually runs (re-derived 2026-09-24)

> ⏱ **Inventory as of 2026-12-11 ~1:26 PM PT (read with `list_triggers`; a dated sample, re-read before relying on it). Everything below this block in the section is HISTORY.** 18 recurring tasks enabled; all times PT. "Laptop-bound" tasks keep the laptop as their device (their prompts can only be re-signed there), but the four that push now work in the cloud clone; the three Chrome tasks do need the laptop awake.
>
> | task | id | schedule | where it works |
> |---|---|---|---|
> | Rpc nightly autonomous pass | `trig_01LVyAsFmq1rfhx7JGBhCM39` | daily 1:00 AM | laptop-bound; cloud clone only (12-11) |
> | Rpc daytime monitor | `trig_01RjpeNFezFVewjJMDcUdEEZ` | :30 past 8 and 11 AM, 2, 5, 8 and 11 PM | laptop-bound; cloud clone only (12-11) |
> | Rpc context hygiene | `trig_01HXVaCGfA69W5MpfotmBbaB` | 8th and 24th, 10:40 AM | laptop-bound; cloud clone only (12-11) |
> | Rpc monthly deep audit | `trig_01JdFdNqbEYrdaF8KR7TthZy` | 15th, 1:00 AM | laptop-bound; cloud clone only (12-11) |
> | Rpc surface qa | `trig_017kM9bfFu6zGuBZV72xb5Ny` | Thu 9:15 AM | laptop-bound; cloud first |
> | Panini freshness check | `trig_01K68ddYeWqUumNN2RavC4ht` | daily 11:00 AM | laptop-bound; reads the database only |
> | RPC: Fast Break sync from Top Shot | `trig_01A6juegNRweNtk1dXNeUjYM` | 11:43 AM, 3:43 PM, 9:43 PM | laptop, Trevor's Chrome |
> | RPC: MFL API read in Chrome | `trig_01HDbrz55x1i2pVfoi7Nzven` | 4:17 PM, 10:17 PM (moved 12-11) | laptop, Trevor's Chrome |
> | Set Fast Break, Today's Picks, Hardcourt and Cage lineups | `trig_01NaZkhubF7HSP4i8DRSx2tE` | daily 11:13 AM | laptop, Trevor's Chrome |
> | RPC daily X draft | `trig_012tXFtahULo63HnGEEiyYpy` | daily 8:12 AM | cloud |
> | Rpc pending signups watch | `trig_01XEzb9s3c8YmhnNYmXwG8pu` | daily 8:45 AM | cloud (new 12-11) |
> | Rpc weekly health check | `trig_017Uu8haPBJ3ptkMRPKUZxXF` | Mon 12:30 AM | cloud (new 12-11) |
> | Rpc weekly health report | `trig_01GwDYrcpg5EPPFpo5bajtFF` | Mon 3:00 AM | cloud (new 12-11); pushes its report |
> | Rpc data quality sweep | `trig_01A2LsetuxxwxZw3yYLNpWUy` | Tue 9:15 AM | cloud (new 12-11); may push a ledger entry and one note |
> | Rpc flow ecosystem watch | `trig_01JRveTfHNzVAVA9dvk8ojji` | Wed 9:00 AM | cloud (new 12-11); pushes its log |
> | Rpc dependency advisory digest | `trig_01L6XM4HKHCKay362Ap1UBJU` | 2nd and 16th, 10:00 AM | cloud (new 12-11); report-only |
> | Rpc monthly strategy review | `trig_01BKHByHJn3kmFu31RP5RENi` | 1st, 11:00 AM | cloud (new 12-11) |
> | Rpc monthly memory consolidation | `trig_01DiwWyxZEo2t1iEoj8zsEwT` | 1st, 9:00 AM | cloud (new 12-11) |
>
> Disabled and kept until their replacement has run cleanly: the eight old copies listed in the 12-11 note under "Push route for scheduled tasks". One-time tasks pending on 12-11, all standalone (none delivers into a chat thread) except the last: 5:01 PM 12-11 evening-spell read `trig_016YJ8pFzfrdR8ELL9SM863v`; 8:47 PM 12-11 `candy-editions-ingest` read `trig_01NW5SgoN7XKXrZJyJzuFqcd`; 10:07 AM 12-12 first-run read `trig_0196yuG6VnGaqmqS8oFm8Z76`; 12-13 Candy prune and tier-median read `trig_01AkvYP3sP2iwq4ypqZTFLMi`; 12-13 Panini, UFC and Candy-backtest week reads (created 12-06); 1:37 PM 12-16 first-run read `trig_019hVUYSLZWMWT1cr4Jrp8Ww`; 12-18 first-alert read `trig_01BNQJY4pzJtTQzebNHfzALU`; 10:17 AM Jan 2 first-run read `trig_016UkLfX6pnQ2QnJpyEC6owo`. ⚠ "Dune backfill: pre-floor All Day pack mints" `trig_01UFxTwhxqGPTtCjPmJsSfrU` (Mon 12-14 10:00 AM) is a reminder that delivers into the 12-07 chat that created it, not a standalone task.

> ⏱ **2026-10-20 ~3:30 PM PT (Cowork cloud, laptop linked): three task prompts rewritten for the new dashboard estate (#114).** `Rpc daytime monitor` §1b now validates the 11 claude.ai dashboards from their repo sources (`docs/cowork-skills/<name>.html`, object-existence check in one statement) instead of `list_artifacts`; `Rpc nightly autonomous pass` repairs one by editing the source, republishing with the Artifact tool and committing the same bytes; `Rpc surface qa` Part 1 lists the 11 and drops the long-deferred items fixed that day. Each update came back "prompt re-signed by Claude Desktop (Windows)", so all three still require that computer. `Rpc weekly health check` step 10 still carries the 06-12 estate note; it is informational only and was left as is.

- **Local Cowork scheduled tasks** (prompts at `C:\Users\TDill\Claude\Scheduled\<id>\SKILL.md`; change them only with `update_scheduled_task`, full prompt). **Enabled:** `rpc-context-hygiene` (8th/24th), `rpc-monthly-memory-consolidation`, `rpc-monthly-strategy-review`, `rpc-monthly-deep-audit`, `rpc-autonomous-pass` (manual only). **Disabled locally:** `rpc-nightly-autonomous-pass`, `rpc-daytime-monitor`, the weekly health check/report, data-quality sweep, surface QA, dependency digest, flow-ecosystem watch, pending-signups watch, panini-freshness-check.
- **Deleted 2026-09-24** (their SKILL.md files remain on disk): `rpc-pat-expiry-reminder` (fired 08-31), `rpc-rewards-weekly-pulse`, `rpc-trust-health-watch`, `rpc-cross-collection-refresh`, `ts-backfill-drain-serial-fmv-watch` (all absorbed elsewhere).
- ⚠ **The nightly pass still fires** (e.g. 1:11 AM PT 09-24) while the local task is disabled. It is the **claude.ai cloud trigger**: cloud nightly (health + DB, cannot push, repo-set 403), desktop weekly. A Cowork session cannot see or edit that trigger's prompt. If it carries the old `remote.origin.pushurl` harvest it will keep reporting NO-PUSH; the fix is Trevor's (update it, or retire it and enable the local task). ⏱ **2026-10-23 correction:** a cloud Cowork session CAN read every recurring task's prompt with `list_triggers` (Claude_Code_Remote connector; 14 recurring RPC tasks, all device-bound to the laptop). It cannot rewrite them: `update_trigger` with a prompt was refused twice that day by the permission check ("Cowork Scheduled Task Write"), so prompt edits are Trevor's, from the task's settings. The blocks to paste are in "Push route for scheduled tasks — CLOUD FIRST" above.
- **Prompt fixes landed 2026-09-24 in the local tasks:** push via the mount's `.rpc-git-cred` (nightly, monitor, hygiene, deep audit); no inbox archival; session entries to `docs/sessions/`, not CLAUDE.md; every monitor filing ships with its `INDEX.md` entry plus `fix-inbox-index-counts.mjs`; swallowed-heading expectation 0; the strategy review reads the roadmap files instead of CLAUDE.md sections that no longer exist.
- **Installed skills drift from `docs/cowork-skills/`.** On 09-24, 8 of 11 installed RPC skills were behind the repo, including `rpc-edge-fn-deploy` without the rotator recipe. `check-cowork-skill-bundles.mjs` only proves repo bundle == repo source. Compare installed copies at `/sessions/<s>/mnt/.claude/skills/<name>/SKILL.md` against the repo, check each diff's DIRECTION before calling the repo newer, and hand Trevor the `.skill` bundles (one click each via `present_files`).

## ⭐ Editing a computer-bound scheduled task's INSTRUCTIONS from Cowork (2026-11-28, PT)

The claude.ai web editor shows a laptop-bound task's instructions read-only, and **computer use cannot drive Claude Desktop itself** (`computer_resolve_access ["Claude"]` resolves nothing; `computer_list_apps "claude"` is empty), so "paste it in the Desktop editor" is a human step. The route that worked (Trevor-approved, Panini freshness check `trig_01K68ddYeWqUumNN2RavC4ht`, 11-28 7:34 PM PT): `update_trigger` with the **prompt field only** from a Cowork session linked to that laptop — `RemoteTrigger update` is the wrong tool (it replaces the whole ~145 KB `job_config`). Never retype the prompt by hand-reasoning alone:
1. Read the stored prompt from `list_triggers` (`derived_state.prompt`; the listing is large — page with `recurring:true` and read the persisted JSON with code).
2. Build the new text with code (insert at an anchor asserted to occur once); save the old text as the revert file.
3. After `update_trigger`, compare the returned `derived_state.prompt` to the intended text **byte for byte** with code, and check `cron_expression`, `folders_state`, `permission_mode`, `model` are unchanged.
A run of such a task reports `finished` seconds after `fired` (the hand-off to the laptop), so its report is not readable from the cloud — verify its effect from the database instead.

## Ready queue + idle labels — keep the Claude Code lane fed (added 2026-10-09)

**The failure:** 10-05 → 10-09 five night-pass handoffs read "GREEN, 0 shipped" while a P1 (`chain-arrival-pack-pulls`) aged to five nights under "Queued for Trevor / Claude Code". The work had a queue but no executor: nothing put that section in front of a Claude Code session, and a daytime session cleared it in one sitting once one looked. Commits to `main` fell from 100–400/day to 11, 2, 1, 3 over 10-05 → 10-08. (Trigger: a LinkedIn post on multi-agent idle time. Its point holds here: an empty or unseen queue is a planning problem, and an "idle" label with no reason hides different fixes.)

**Shipped 2026-10-09:**
- Night-pass output contract (`docs/cowork-skills/rpc-nightly-autonomous-pass/SKILL.md` §6, `c1af7af29`): every 0-shipped verdict carries `idle: no-work | routed-to-claude-code | routed-to-trevor | blocked` plus the age of the oldest routed item. Items routed 3+ nights go in the handoff's FIRST line. ⚠ **The installed Cowork task and the claude.ai cloud nightly trigger do NOT have this until Trevor installs `rpc-nightly-autonomous-pass.skill` / pastes the prompt.**
- `npm run ops:ready-queue` (`scripts/report-ready-queue.mjs`, test `__tests__/script-report-ready-queue.test.ts`): prints the numbered queued items from the newest overnight handoff and flags ⚠ STALE at ≥ 3 nights. The handoff is a dated snapshot that daytime sessions do not edit, so the script cross-checks the ledger: an item a LATER heading names with a closing status (APPLIED/SHIPPED/FIXED/DONE/CLOSED/RESOLVED/VERIFIED) prints `✓ likely closed (ledger.md:<line>)`. That is a hint; read the entry. **Run it at the start of any "keep going" / "work what you can" session.** ⚠ **2026-10-11: it read the 10-11 handoff as EMPTY** (heading `## Needs your decision / QUEUED`, carried items as `- ` bullets), and three items closed on 10-09 were carried a second night. It now takes any `## … queued` heading (not a RESOLVED recap) and top-level bullets, prints ⚠ when no section is found instead of "nothing queued", and flags `✓ likely closed BEFORE this pass — re-carried` from a 14-day look-back. Keys are matched against a heading's CLAIM (prefix + first bold), not its body. **Night pass: title the section with the word "Queued" and number its items** — the parser tolerates drift, but a numbered list keeps the item ids stable.

- Ledger cross-check (`b586bcb6b`, `4e07555fe`): the night pass's own heading is found by its STATUS PREFIX (text before the first `**`). Whole-line matching broke twice on 10-09 (testing-and-ci.md, end). The night-pass skill's §1 Orient now runs the script, and the open items it prints are the carried queue.

**✅ DONE 2026-10-09 ~4:30 PM PT (Trevor approved; the hook now runs this line). History: it needed Trevor's explicit approval (the auto-mode classifier refuses hook edits as self-modification; "keep going" did not clear it twice):** make every cloud session print the queue at start. Add this to `.claude/hooks/session-start.sh` just above the final `exit 0`:

```bash
# 5) Surface the night pass's ready queue (dated snapshot — verify against the ledger top).
node scripts/report-ready-queue.mjs 2>/dev/null || true
```

Approval wording that works: Trevor says, in his own words, to edit the session-start hook.

**⭐ 2026-10-18 — the ready queue now reads focus.md VERDICTS, and LOCAL sessions run it too.** The 10-18 night pass re-carried two items the 10-17 steer had ruled stale (#23/#25 as its FIRST-LINE oldest item; "Windows mount behind origin") and proposed a bulk inbox archive the skill forbids: the cross-check above only reads ledger HEADINGS. A focus.md line shaped exactly

```
- **"<item title as the pass wrote it>" is CLOSED|DONE|DECLINED|WRONG** — reason …
```

is now matched against each carried item (a shared #id is decisive when the verdict has one; otherwise ≥ 4 significant words and ≥ 60 % of the verdict title). CLOSED / DONE / DECLINED print `⛔ … do NOT re-carry` (re-carry only a still-open part an item bundles, e.g. the drop_scratch residue inside #23/#25). **WRONG** means a claim inside the item was refuted, not the item: it keeps the item OPEN even under a ledger ✓ — #58 had read "likely closed" off the heading that unscheduled its indexers, so the print said "0 still open" while Trevor's API key was the open part. **To retire a carried item for good, write the verdict in that shape** (`9d31f6622`, `__tests__/script-report-ready-queue.test.ts`). The session-start hook's local branch (10-17) runs the same print on the Windows box.
