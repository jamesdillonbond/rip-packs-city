# scripts/run-active-listings-ingest.ps1
#
# Home-machine runner for the underpriced-#1s deal-board ingest.
#
# WHY THIS EXISTS: the sweep makes ~10 minutes of paced calls, too long for a
# Vercel route. It runs here every ~3h (Windows Task Scheduler). The GitHub
# workflow (topshot-active-listings-ingest.yml, 29 */3) is the backstop.
#
# It loads the bearer token from .env.local (prefers INGEST_SECRET_TOKEN, falls
# back to CRON_SECRET - the route accepts either), then runs the Node runner,
# which reads Top Shot's documented API for each candidate's #1/perfect serial and POSTs the rows to
# /api/cron/topshot-active-listings-ingest (all DB I/O stays on Vercel).
#
# Manual run:        powershell -ExecutionPolicy Bypass -File scripts\run-active-listings-ingest.ps1
# Smoke (no writes): ... -DryRun -MaxTargets 5
#
# Register the schedule (run once, as the logged-in user):
#   see docs/overnight/ledger.md (2026-06-16 underpriced-serials) for the
#   Register-ScheduledTask one-liner, or scripts\register-active-listings-task.ps1

# 2026-12-22: no browser. The runner calls the address Top Shot documents for tools
# and names itself (RipPacksCity/1.0). The Chromium arm of 2026-09-19, which hid its
# automation flags to pass a Cloudflare check, is gone on purpose. If Top Shot
# refuses the name, leave the run failing and tell Trevor; do not disguise it.

param(
  [string]$Floor = "100",
  [string]$MaxTargets = "",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

# -- token from .env.local (INGEST_SECRET_TOKEN preferred, CRON_SECRET fallback) --
$envFile = Join-Path $RepoRoot ".env.local"
if (-not (Test-Path $envFile)) { Write-Error "missing $envFile"; exit 1 }
$ingest = ""; $cron = ""
foreach ($line in Get-Content $envFile) {
  if ($line -match '^\s*INGEST_SECRET_TOKEN\s*=\s*(.+)$')   { $ingest = $matches[1].Trim().Trim('"').Trim("'") }
  elseif ($line -match '^\s*CRON_SECRET\s*=\s*(.+)$')        { $cron   = $matches[1].Trim().Trim('"').Trim("'") }
}
$token = if ($ingest) { $ingest } else { $cron }
if (-not $token) { Write-Error "no INGEST_SECRET_TOKEN or CRON_SECRET in .env.local"; exit 1 }

$env:INGEST_SECRET_TOKEN = $token
$env:BASE_URL            = "https://www.rippackscity.com"
$env:FLOOR               = $Floor
$env:MAX_TARGETS         = $MaxTargets
$env:DRY_RUN             = if ($DryRun) { "1" } else { "" }

# -- run + log (single rolling log under LOCALAPPDATA) ------------------------
$stamp  = Get-Date -Format "yyyy-MM-ddTHH-mm-ssK"
$logDir = Join-Path $env:LOCALAPPDATA "rpc-deal-board-ingest"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir "ingest.log"
"=== $stamp floor=$Floor dryRun=$($DryRun.IsPresent) ===" | Out-File -FilePath $log -Append -Encoding utf8

# 2026-12-06: NOT `*>&1` under $ErrorActionPreference = "Stop". In Windows
# PowerShell 5.1 the first line node writes to STDERR (a FATAL, a warn, a Node
# deprecation warning) becomes an ErrorRecord, and under "Stop" that terminates
# THIS script: node is killed mid-run, the line never reaches the log, and the
# task reports 1. Two runs died that way (12-05 5:13 PM, 12-06 2:13 PM PT) with
# the log ending at "start". Reproduced with a planted console.error: old form
# logged only "start" and exited 1; this form logs every line and returns node's
# own exit code. "$_" turns each stderr ErrorRecord back into its text.
$ErrorActionPreference = "Continue"
node scripts/ingest-topshot-active-listings.mjs 2>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $log -Append
$nodeExit = $LASTEXITCODE
exit $nodeExit
