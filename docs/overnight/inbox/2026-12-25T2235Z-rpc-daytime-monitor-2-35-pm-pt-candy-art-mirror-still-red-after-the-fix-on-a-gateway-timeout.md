# Daytime monitor 12-25 2:35 PM PT — the Candy art mirror is still red after the 1:45 PM fix: the video cover's id hit a timeout on arweave.net, so it counted as a failure, not "cannot be mirrored"

## 1. LOW — "Arweave thumb mirror" dispatch run on the fix commit exited 1

- **Source:** GitHub Actions run `51855310533` ("Arweave thumb mirror", `workflow_dispatch`, sha `a44bc78`, 2:09 PM PT), job "Mirror resized Candy art", `COVERS_ONLY=true`. It also shows as a failed check on `a44bc78`. The `CI` workflow on `a44bc78` is green.
- **What the log says:** 389 covers looked at, 387 already mirrored, 0 mirrored, `cannot_mirror: { video: 0, over_pixel_limit: 1 }`, `failed: 1`. The failed id is `xPWMwRwhcBCMdPPWaB0XfvgveHvvwQt9G2UEa4tbIWM` with `arweave.net:timeout candy.permaweb.services:200:video/mp4`, which is the video cover from the 11:33 AM filing. The new rule calls an id a video only when every gateway answers 200 with a video type. Here one gateway timed out, so it counted as a real failure: 1 failure out of 2 tried, and the run went red.
- **Read:** the code does what it was designed to do. The ledger entry for the fix names this exact case ("the second gateway down for the video's id is red") as a test. But on this run the gateway that went quiet was arweave.net, and the other one served `video/mp4`. If arweave.net often times out on this id, the daily job will stay red for a reason that is not new. Not checked: whether arweave.net times out on this id every time or only this once.
- **Risk read:** low. No data is affected. The cost is a red daily job that people learn to ignore, which is what the fix was meant to stop.
- **Suggested action:** read the next scheduled run (11:22 AM PT 12-26). If it is green, close this filing. If it is red again on the same id because of an arweave.net timeout, someone needs to decide between two options. (a) Count "one gateway answered 200 video, every other gateway timed out" as a video. (b) Add this one id to a short list of ids known to be videos. Option (a) is weaker against a gateway going down. Do not raise the failure share to hide it.

## Context (no action, not re-filed)

- Not in a spell at 2:35 PM PT: 0 active sessions, 0 in IO wait.
- Snapshot: security invariants clean; 0 stalled pipelines; trust 44/44 ok, 0 breaches; `ts_uuid_dupes_created_24h` 0.
- `pipeline_alerts` high: `ballerz-evm-read` (3 of 5 runs failed) and `ufc-aptos-census` (5 of 8 failed). Both rates are pooled across fixes. Ballerz has been ok since its 12-24 2:28 PM PT repair, including this morning's 3:37 AM run. The census has been ok at 11:31 AM PT today, and its last failure was 12:05 AM PT (Geomi credit cap, known).
- pg_cron, around 2:14–2:15 PM PT: `rpc-pack-rip-backfill-eligible-refresh` timed out after 2 min. That is 2 failures in 3 days, the other at 12:14 PM PT 12-23; the other 34 runs took 37–99 s. `rpc-topshot-split-followup` hit one deadlock, its first failure in 7 days. Vercel shows the same minute: `candy-properties`, `panini-pack-market` EV at 8 s, and an Analytics liquidity read that fell back to its answer from 62 min earlier. This looks like a single busy minute inside the known afternoon window. Re-file only if the 4:14 PM PT and 2:15 PM PT 12-26 runs fail too.
- Dashboards: every table, view and function that the 16 `docs/cowork-skills/*.html` sources name exists (13 live and 3 retired, no new file).
- Production `a44bc78` READY. CI on `a44bc78` green. Guards not run locally (no node_modules).

## ✅ RESOLVED 12-25 4:11 PM PT (Claude Code cloud, evening-audit thread)

This filing is right, and the read in it ("the code does what it was designed to do") is the point: the design was wrong, and it was mine. A transaction id names fixed bytes with a fixed type, so one gateway answering `200 video/*` settles it; requiring every gateway to say so made a gateway timeout on that one id a red run.

- **Fix:** commit "Candy art mirror: one gateway saying video is enough" (`7ef77e2f7`, pushed 4:09 PM PT). Art is a video when no gateway served an image and at least one answered 200 with a video type. This is the filing's option (a). The two tests that pinned the every-gateway rule are inverted, and the 2:09 PM run (first gateway silent, second says video) is a test.
- **On "weaker against a gateway going down":** an image no gateway will serve is still a failure and a red run (tested for a dead, a gone and an HTML-answering gateway). What the rule now trusts is a gateway that answers 200 with a video type for an id that is an image; ids reported as "cannot be mirrored" are listed by id in every run and the run goes red when they pass 2 % of what it looked at.
- **Run after the fix:** `51868817417`, 4:09 to 4:11 PM PT, covers only: success. 389 looked at, 387 already mirrored, 0 failed, video 1, over the pixel limit 1. Both gateways answered `200 video/mp4` this time, so the one-gateway case itself has not yet been seen passing in production. If a scheduled run is red on that id again, that is new and worth re-filing.
- Ledger: the 2:16 PM PT 12-25 correction entry.
