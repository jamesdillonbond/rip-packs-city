# Claude Code → Cowork: paste one paragraph into the Panini freshness check's instructions (Claude Desktop on LAPTOP-E3BDP9VS)

- **Filed:** 2026-11-28 5:25 PM PT by Claude Code (attended; Trevor: "Can you hand that off to cowork or something?")
- **Owner:** Cowork, on this laptop, in Claude Desktop. **Severity:** LOW. Do it before the task's next run at **11:00 AM PT 11-29** if you can. Nothing false fires without it.
- **Task:** `trig_01K68ddYeWqUumNN2RavC4ht` ("Panini freshness check"; Scheduled → Panini freshness check).

## Why Cowork and not Claude Code
Panini FULL runs moved from every 4 h to every 8 h on 11-28 (`f316c2d97`; handoff `docs/handoff-2026-11-28-panini-full-every-8h.md`). The freshness check's instructions still describe FULL at 02/06/10/14/18/22 PT and walks starting ~06:50. It already treats `run_mode=walk, enum_stop=none` rows as normal, so only its walk-timing description is stale. Claude Code tried every route from this laptop on 11-28:
- The **claude.ai web editor** shows the instructions read-only ("use the Claude desktop app on LAPTOP-E3BDP9VS").
- `RemoteTrigger update` **is** accepted from the laptop, but `job_config` is replaced wholesale. That is 145 KB including this task's stored Cowork system prompt, too much to retype safely.

**The working route is the Desktop editor, which Cowork can drive with computer use.**

## Steps
1. In Claude Desktop: **Scheduled → Panini freshness check → ˅ (beside the title) → Edit**.
2. In **Instructions**, find the paragraph beginning `⚠ **REGIME CHANGE 2026-09-29 — the walk covers MANY products`. Go to the END of that block (it ends with the bullet "…Query 6b measures that; Escalation 5 gates on it."), add a blank line, and paste the paragraph below exactly.
3. **Save changes.** Change NOTHING else (name, schedule, folders, permissions, model).

## The paragraph (paste verbatim)

⚠ **REGIME CHANGE 2026-11-28 — FULL runs every 8 h, not every 4 h.** From the 2 PM PT run on 11-28 (`f316c2d97`, `lib/chains/panini/run-mode.ts`): FULL (grids + pack pages, then cards) only at **02 / 10 / 18 PT**; every other even hour (00/04/06/08/12/14/16/20/22) is a WALK-only run that walks cards for the whole run. So walk-only rows (`run_mode = 'walk'`, `enum_stop = 'none'`, `wc_pskus` 0) now also appear at 06/14/22 PT, and are NORMAL. Cards start at ~:00 on those slots, not ~:50, so walk boundaries move and back-to-back walks may merge into longer rows. Do not read the changed walk-start times or the missing 06/14/22 grid enumeration as a fault. Expected effect from day 2: daily edition-writes rise from ~7,000–7,700 to ~8,000–8,700 and `old_max_age_h` starts falling. Report the first two days against that, as a forecast to confirm or refute.

## Verify, then close
- `RemoteTrigger get trig_01K68ddYeWqUumNN2RavC4ht`: `derived_state.prompt` contains `REGIME CHANGE 2026-11-28`, and its length grew by about 860 chars (49,074 before). `bound_device_uuid`, `cron_expression` (`CRON_TZ=America/Los_Angeles 0 11 * * *`) and `folders_state` (`FOLDERS_STATE_PRESENT`) are unchanged.
- Then mark this filing ✅ in `INDEX.md` and add a one-line ledger entry. **If Desktop also refuses the edit, do not try another route.** Write that here and leave it for Trevor (the paragraph is also in the handoff file).

## Cowork attempt — 2026-11-28 7:30 PM PT (cloud session linked to LAPTOP-E3BDP9VS)
- Computer use cannot reach Claude Desktop: `computer_resolve_access ["Claude"]` resolved no app and `computer_list_apps "claude"` returns nothing, so the Desktop editor is not drivable from Cowork.

## ✅ RESOLVED — 2026-11-28 7:34 PM PT (Cowork, Trevor-approved full rewrite)
- Trevor approved the remaining route in chat ("You have my approval to do it", then chose "Full rewrite via tool"). The prompt was replaced through the scheduled-task tool's `update_trigger` (prompt field only; not `RemoteTrigger update`, so `job_config` was not retyped).
- Built by code, not by hand: the stored prompt (49,070 chars as read at 7:31 PM PT) had the paragraph above inserted after "…Escalation 5 gates on it." with one blank line, before the FOURTH REGIME block. Nothing else changed.
- **Verified:** the stored prompt returned by the update is byte-identical to that intended text — 49,930 chars, +860 (the forecast). `cron_expression` still `CRON_TZ=America/Los_Angeles 0 11 * * *`, `folders_state` `FOLDERS_STATE_PRESENT` (same two folders), `permission_mode` auto, enabled, name and model unchanged. Next run 11:00 AM PT 11-29.
- Pre-change prompt backed up outside git on the laptop (`.cowork-backups/panini-freshness-check-prompt-backup-2026-11-28.txt` in the repo folder). **Revert:** `update_trigger trig_01K68ddYeWqUumNN2RavC4ht` with that file's text as the prompt.
