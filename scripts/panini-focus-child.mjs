// FOCUS SCAN (2026-11-22, Trevor: "add an additional scan to just pick these up without sacrificing
// the rest"). A newly admitted product whose catalogue is far behind its grid (NWSL #1065: ~100
// catalogued editions against 2,370 grid listings) gets a SECOND runner process for the rest of a
// scheduled run. The scheduled run keeps its whole walk; the child walks ONLY the focus products.
//
// Why a parallel process and not a bigger slot: measured 11-22, each 4-hourly run is busy ~3h45m
// (idle ~13 min), and the bootstrap that would spend a whole run on a new product yields while the
// catalogue's oldest edition is >= 6.5 days old (8.6 days that evening). The child shares the
// scheduled run's logged-in CDP Chrome but drives its OWN tab and its OWN files:
//   - PANINI_RUNNER_TAB_FILE: each runner closes "the tab a previous run left open" from this file
//     at start — sharing it would make the child close the scheduled run's live tab.
//   - PANINI_OPS_CAPTURE_FILE / PANINI_BACKUP_FILE: both rotate by rename; two writers would race.
// It starts AFTER the scheduled run's grid phase (both runs never enumerate at once) and its budget
// ends before the scheduled run's deadline, so the Task Scheduler's 2 h kill never cuts it.

//
// HOT MODE (2026-12-06). With no product to focus on, the same child walks the RECENTLY SOLD cards
// instead: editions with a sale in the last 30 days that were last seen 36-120 hours ago, which the
// route counts in `hot_available` and serves to `?focus=1&hot=1` (lib/chains/panini/hot-walk.ts). The
// scheduled walk is a ~6.5-day pass over 62k editions, so a sale took a median 80-145 hours to reach
// RPC; the cards that are trading are 11k of those editions. A product focus always wins — the child
// is one process. PANINI_HOT_SPAWN=0 turns hot mode off on the box; PANINI_FOCUS_SPAWN=0 turns off both.

/** Whether to start a focus child, and with what environment. Pure — the runner does the spawn. */
export function focusChildPlan({ focusSetIds, hotAvailable = 0, isFocus, mainDeadlineMs, nowMs, env, home, marginMin = 8, minBudgetMin = 20 }) {
  const ids = Array.isArray(focusSetIds) ? focusSetIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  if (isFocus) return { spawn: false, reason: "this IS the focus child" };
  if (env?.PANINI_FOCUS_SPAWN === "0") return { spawn: false, reason: "disabled via PANINI_FOCUS_SPAWN=0" };
  const hotN = Number.isInteger(hotAvailable) && hotAvailable > 0 ? hotAvailable : 0;
  const hot = !ids.length && hotN > 0 && env?.PANINI_HOT_SPAWN !== "0";
  if (!ids.length && !hot) return { spawn: false, reason: hotN > 0 ? "no focus products; hot mode disabled via PANINI_HOT_SPAWN=0" : "no focus products and no recently sold cards waiting" };
  if (!env?.PANINI_CDP_URL) return { spawn: false, reason: "needs a CDP Chrome (a second persistent profile would need its own login)" };
  const budgetMin = Math.floor((mainDeadlineMs - nowMs) / 60000) - marginMin;
  if (!(budgetMin >= minBudgetMin)) return { spawn: false, reason: `only ${budgetMin} min left before the scheduled run's deadline` };
  const sep = (p) => (home ? `${home.replace(/[\\/]+$/, "")}/${p}` : p);
  const derive = (file, fallback) => {
    const f = file || fallback;
    return /\.jsonl$/i.test(f) ? f.replace(/\.jsonl$/i, "-focus.jsonl") : `${f}-focus`;
  };
  return {
    spawn: true,
    hot,
    reason: hot ? `hot: ${hotN} recently sold cards waiting, for ${budgetMin} min` : `focus on [${ids.join(",")}] for ${budgetMin} min`,
    budgetMin,
    env: {
      ...env,
      PANINI_FOCUS: "1",
      // "1" only for a hot child; written either way so a value inherited from the box's own
      // environment can never turn a product focus into a hot walk.
      PANINI_HOT: hot ? "1" : "0",
      PANINI_FOCUS_SPAWN: "0",
      PANINI_RUN_BUDGET_MIN: String(budgetMin),
      PANINI_WALK_BUDGET_MIN: String(budgetMin),
      PANINI_RUNNER_TAB_FILE: sep(".panini-runner-tab-focus.json"),
      PANINI_OPS_CAPTURE_FILE: derive(env?.PANINI_OPS_CAPTURE_FILE, "panini-ops-capture.jsonl"),
      PANINI_BACKUP_FILE: derive(env?.PANINI_BACKUP_FILE, "panini-capture.jsonl"),
      // the child does only the focus products' grid; the store/pack phases are the scheduled run's
      PANINI_PACK_GRID: "0",
    },
  };
}

/** Wait for a child process to exit; after `timeoutMs`, kill it. Resolves to how it ended. */
export function waitForChild(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode) return Promise.resolve(child ? "exited" : "none");
  return new Promise((resolve) => {
    let done = false;
    const finish = (how) => { if (!done) { done = true; clearTimeout(t); resolve(how); } };
    const t = setTimeout(() => { try { child.kill(); } catch { /* already gone */ } finish("killed"); }, timeoutMs);
    child.once("exit", () => finish("exited"));
    child.once("error", () => finish("error"));
  });
}
