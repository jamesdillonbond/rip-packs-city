# Handoff — tie the Fast Break injury check to Trevor's PC (for Cowork, run from the PC)

**Status: DONE, 2026-12-26 6:14 PM PT.** Trevor turned on "Require this computer" on the existing task `trig_01LcaoLQxVHgev5Xzf8ZQKHW` himself in the desktop app (step 1's shortcut); no replacement was made. Read back 6:16 PM PT: `bound_device` present, prompt, times and model (`claude-opus-5-6`) unchanged, enabled. Step 6 done from a Cowork cloud chat at 6:13 PM PT in his Chrome: Top Shot signed in, Classic and Pro lineups readable, all five starters and the bench locked in both, nothing changed. Not yet read: a scheduled run that opened Top Shot (first one 6:42 PM PT 12-26). Tried first from that chat and refused: a `requires_local_device` copy (`conversation_not_bound`, deleted before it ran) and a prompt rewrite of a laptop-tied task (`needs_device_approval`). Originally written 2026-12-26, 3:10 PM PT, by the cloud run of the task itself. Asked for by Trevor, 2026-12-26 about 3:04 PM PT: "Hand that off to cowork to handle and pick up next time I run it from pc".

**Who picks this up:** the next Cowork conversation Trevor opens in the Claude desktop app on the PC where his Chrome is signed in to Top Shot. ⛔ Cloud and unattended runs (nightly pass, daytime monitor) skip it: they cannot do it, and it needs his approval on screen.

## The problem

The scheduled task **"Fast Break injury check before tip-off"** (`trig_01LcaoLQxVHgev5Xzf8ZQKHW`) runs at 8:42, 9:42 and 11:42 AM and 1:42, 3:42, 4:42 and 6:42 PM PT. Its job is to swap injured players out of Trevor's Top Shot Fast Break lineups in his Chrome. It was created on 2026-12-26 at 10:39 AM PT without a computer, so it runs in the cloud and has no Chrome tools. The 1:42 PM PT run on 12-26 could read injuries but could not open Top Shot.

Tried from the cloud at 1:52 PM PT on 12-26: `create_trigger` with `requires_local_device: true`. It answered `not bound: conversation_not_bound — this task does not require a computer and will run in the cloud only`. That copy was deleted before it ran. `update_trigger` has no field for this. Binding happens only when the create call is approved in a conversation linked to the PC.

## Steps

1. **Check that it is still needed.** `list_triggers` (`recurring: true`, follow `next_cursor`). If the task, or an enabled replacement with the same job, already shows a `bound_device`, Trevor has flipped the switch himself: go to step 6. The MFL task (`trig_01HFyA9YDvVUw5B35DpD89Gw`) shows what a bound one looks like.
2. **Check that this conversation is linked to the PC and Chrome answers.** `mcp__claude-in-chrome__tabs_context_mcp` must return. If not, stop and tell Trevor what is missing (desktop app open, Chrome open, extension on).
3. **Create the replacement** with `create_trigger`, taking every value from the live task, not from this file:
   - `prompt`: the stored prompt, word for word. Diff the stored copy afterwards.
   - `name`: same name. `cron_expression`: same as the live task.
   - `notifications`: `{"push": true, "email": false}`. `requires_local_device`: `true`. `folders`: none, it reads no local files.
   - `initiation`: `human_request`. Leave `permission_mode` unset and tell Trevor which setting it got.
4. **Prove it is bound:** the result must not say `not bound`, and `list_triggers` must show `bound_device` on the new task. If it is not bound, delete the new copy, leave the old task on, and ask Trevor to turn on "Require this computer" on the old task in the desktop app.
5. **Only after step 4 passes, turn the old one off:** `update_trigger` with `enabled: false`. Do not delete it (that can erase its past runs). Never leave both on: two runs would edit the same lineup at once.
6. **Read-only proof in Chrome:** open https://nbatopshot.com/fastbreak?mode=classic in one new tab, confirm Trevor is signed in and the lineup is readable, then close the tab. Change no picks as part of this handoff. If it is signed out, tell him; never type credentials.
7. **Close it here:** set Status above to DONE with the PT time and the new task id, and remove the matching steer in `docs/overnight/focus.md`. Then tell Trevor in two sentences: which task is on now, and when it next runs.
8. **Read the first scheduled run after that** if the conversation is still open: `last_run.status` only says a session ran, so check that the run actually opened Top Shot.

## Limits

- Do not merge this job into the daily lineup task ("Set Fast Break, Today's Picks, Hardcourt and Cage lineups"). That one also touches hardcourt.io, and this check must not.
- Do not change the check's prompt, times or rules. Only where it runs.
- For each run the PC must be awake and online, with the desktop app and Chrome open and Top Shot signed in. Tell Trevor so.

**Revert:** turn `trig_01LcaoLQxVHgev5Xzf8ZQKHW` back on (`enabled: true`) and turn the replacement off.

**End state:** exactly one enabled copy of the check, showing a `bound_device`, whose next run can open Top Shot.
