# Handoff: finish retiring the 12 deleted dashboards

**Status: repo part DONE 2026-12-26 6:29 PM PT; two things left, both small.** Cowork cloud chat (audit thread), linked to Trevor's computer from 6:24 PM PT.

Trevor, 6:18 PM PT 12-26: "delete the 12". Eleven dashboards and the roster-less "RPC Pack Board" are deleted from claude.ai. Live: `rpc-live-health` and `rpc-deploys-and-cost`.

## Done

- The eleven sources are removed from `docs/cowork-skills/` (`rpc-rewards-console`, `rpc-pack-lifecycle`, `rpc-panini-squeeze-v2`, `candy-chain-two-onboarding-v2`, `rpc-trade-in-value-finder`, `rpc-rookie-supply-ladder`, `rpc-my-wallet`, `rpc-qa-scorecard`, `rpc-traction`, `rpc-tracked-fmv-confidence`, `rpc-set-challenge-roi`). Five sources remain; `rpc-insights-health`, `rpc-pipeline-reliability` and `rpc-security-drift` were not part of the decision.
- `rpc-artifact-ops/SKILL.md`, `rpc-surface-qa/SKILL.md` and `rpc-surface-qa/references/surface-checklist.md` describe a two-dashboard estate and say a missing dashboard is not a finding; both bundles repacked. `docs/reference/topshot-ownership-index.md` no longer links the two deleted internal views.
- Checks: bundle guard 11 match; failure-handling audit exit 0 over 5 sources; `live-docs-md-links-resolve`, `artifact-helpers-do-not-render-failure-as-empty` and `cowork-skill-bundles-match-their-source` 22 tests pass; `ci:guards` 6 of 6; preflight (docs-only).
- The steer at the top of `docs/overnight/focus.md` stays until the two items below are done.

## Left

1. **Trevor saves the two repacked skills again** (`rpc-surface-qa.skill`, `rpc-artifact-ops.skill`, sent in the chat at about 6:29 PM PT). The installed copies do not follow the repo, and the surface QA run on Thu 12-31 9:15 AM PT reads the installed one.
2. **The stored prompts of `Rpc daytime monitor`, `Rpc nightly autonomous pass` and `Rpc surface qa` were not rewritten.** Reason: a prompt can only be replaced whole, each of these is long, and re-typing the nightly pass's rules by hand to change one section risks dropping a line of them. They take the dashboards from the repo sources and the skill, which are now right, and the steer covers the rest. If a run still reports a deleted dashboard, change that task's dashboard part then (one prompt per `update_trigger` call, from a chat linked to Trevor's computer, and read the stored prompt back afterwards). `Rpc weekly health check` step 10 runs nothing for dashboards.

Not changed: the comment in `app/admin/rewards/AdminRewardsClient.tsx` line 6 that names the deleted rewards console (a code file; not worth a deploy by itself).
