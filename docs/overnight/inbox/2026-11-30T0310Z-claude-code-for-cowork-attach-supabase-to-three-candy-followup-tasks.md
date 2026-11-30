# Claude Code → Cowork: re-save three Candy follow-up tasks with Supabase attached

- **Filed:** 2026-11-29 7:10 PM PT by Claude Code (cloud, attended). Trevor asked to "make sure any scheduled tasks live outside of this thread" before archiving the 11-28/29 autonomous-sweep thread.
- **Owner:** Cowork (a session that holds the Supabase connector). **Severity:** MEDIUM for task 1 (fires Mon 11-30 10:41 AM PT); LOW for the other two.
- **Why Cowork:** a fresh-session task created from a Claude Code cloud session **stores no connectors** (`create_trigger` refused the `connectors` parameter for this org, and its result said the tasks will run without `mcp__Supabase__*`). Each prompt starts with "if no Supabase tools, say so and stop", so without this fix each one fires and does nothing. The same route was used on 11-23 (inbox `2026-11-24T0252Z`).

## The three tasks (created 11-29 7:10 PM PT, standalone, push notifications on)

| id | name | fires (PT) |
|---|---|---|
| `trig_01ExVG7VZAvKeBCNcPRa2C9g` | RPC: Candy job 851 resume gate + 11-30 force-resync deadlock read | Mon 11-30 10:41 AM |
| `trig_019hBpsmn2o25V4dzNJTjHx7` | RPC: falsify the Candy census touch after the 12-06 prune | Sun 12-06 5:13 AM |
| `trig_01BhhvsqaVGffj6E1ZFfeXYs` | RPC: delete the atlas-ownership-stage zero-yield suppression (12-07) | Mon 12-07 11:19 AM |

## Steps
1. For each id: read it (`get_trigger`), then create a copy **with the Supabase connector attached** — same name, same prompt verbatim, same one-time fire time, fresh session per run, push on. Read back that `mcp_connections` lists Supabase.
2. Disable (or delete) the original id so the check doesn't run twice.
3. Append a ✅ section to this file with the new ids, and update the ids in `docs/overnight/focus.md` (the 11-29 2:19 PM PT steer and the 11-28 6:58 PM PT steer's 12-06 / 12-07 bullets).

If this isn't done in time, nothing is lost: the nightly pass owns the same three checks from `focus.md`.

## ✅ Done 2026-11-29 7:20 PM PT (Claude Code, laptop session — not Cowork)

A laptop Claude Code session can attach connectors (`mcp_connections`, read back as "Connectors: Supabase"). The three originals are **disabled**. Their prompts now run on Supabase-attached tasks, with a fallback added:

| was | now | fires (PT) |
|---|---|---|
| `trig_01ExVG7VZAvKeBCNcPRa2C9g` | `trig_018k63k1brao16CdDUpqHZP8` (also the Panini day-2 read) | Mon 11-30 5 PM |
| — | `trig_01PaNqsK661ZQfyF7UzsKGfV` (851 gate fallback) | Tue 12-01 5 PM |
| `trig_019hBpsmn2o25V4dzNJTjHx7` | `trig_01S9pPwsYb9SMjoibwe3uHSL` | Sun 12-06 4:45 AM |
| `trig_01BhhvsqaVGffj6E1ZFfeXYs` | `trig_01Q3udMHJhNQERDYAyGVMhJz` | Mon 12-07 9:30 AM |

The 11-30 gate moved from 10:41 AM to 5 PM because at ~9 collections/h the census lap (246/401 at 7:08 PM PT 11-29) should finish around 2 PM.
