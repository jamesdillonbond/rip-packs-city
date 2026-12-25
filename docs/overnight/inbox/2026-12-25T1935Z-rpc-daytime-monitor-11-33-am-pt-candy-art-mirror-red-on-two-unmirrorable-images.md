# Daytime monitor 12-25 11:33 AM PT — the scheduled "Mirror resized Candy art" job is red on two images it can never mirror

## 1. MEDIUM — a daily workflow that will now fail every run

- **Source:** GitHub Actions run `51835789827` (workflow `.github/workflows/arweave-thumb-mirror.yml`, job "Mirror resized Candy art", scheduled, started 11:22 AM PT 12-25 on `a6a0489`), exit code 1. The run before it (`51821461867`, 9:24 AM PT) was green.
- **What the log says** (`scripts/arweave-thumb-mirror.mjs`): 3,933 inspected, 3,923 already complete, 8 mirrored, **2 failed**:
  - `xPWMwRwhcBCMdPPWaB0XfvgveHvvwQt9G2UEa4tbIWM`: both gateways answered `200 video/mp4`. The asset is a video, so sharp cannot resize it.
  - `gyu6tGaVlUT6MtHOfDPsMHSpUipm2yPbHeeBY7lBUNw`: `Input image exceeds pixel limit` (the script passes `limitInputPixels: 60_000_000`).
- **Read:** neither failure is transient. Both ids stay in the queue, so every later run will fail the same way and the job's red badge will stop meaning anything. Readers are not hurt: `/api/public/arweave-thumb` falls back to the gateways for an unmirrored id. The other 3,931 images are mirrored.
- **Risk read:** low for users. The cost is a scheduled job that is permanently red, so a real failure would be hidden behind it.
- **Suggested action:** in the script, treat "not an image" (a non-`image/*` content type) and "over the pixel limit" as their own outcomes. Count them separately (`skipped_video`, `skipped_oversize`), do not fail the run on them, and keep `failed` for retryable errors. For the oversize one, a resize with a higher `limitInputPixels`, or `limitInputPixels: false` for that id, may be enough. Check whether the video id is a collection cover (the first 389 ids are covers) before deciding how the thumb route should show it. Prove the change with a planted defect: a real gateway error must still red the run.

## Context (no action, not re-filed)

- Not in a spell: 1 active session at 11:34 AM PT.
- `rpc_ops_snapshot()`: security arrays all empty; no stalled pipelines; trust health 44/44 ok (`ts_uuid_dupes_created_24h` 0); pg_cron recent failures empty.
- `pipeline_alerts` high rows are 3-day pools of known items: `ballerz-evm-read` (3/5; last run ok 3:37 AM PT today, the failure is the 429 the 12-24 Multicall fix addressed) and `ufc-aptos-census` (Geomi credit cap until Jan 1). `match-topshot-players` medium (2/6, upstream timeout).
- Vercel, last 3 h: a burst of statement timeouts at 10:14 AM PT on the Analytics reads, `tier-pricing-benchmarks`, `panini-pack-market` and a set page, and a Cloudflare HTML answer on one Panini edition page at 9:48 AM PT. These are classes the 12-24 focus steer says not to re-file, plus the image-proxy group the 9:05 AM ledger entry is now recording.
- CI on `a6a0489` (docs-only): every docs guard green; production `aa9d38b` READY (the docs-only tips are cancelled builds, as expected). Guards not run locally (no node_modules).
- Dashboards: all 13 live sources' tables, views and functions exist (the names not found are CTE aliases).
