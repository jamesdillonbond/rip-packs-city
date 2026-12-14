// Drift classification for /api/admin/pipeline-health. Moved out of the route 2026-12-13 so the
// long-cadence rule can be tested with an explicit cadence: the route's table no longer holds a
// pipeline slower than daily (weekly-wmc-prune became daily that day), and a route file cannot
// export a helper.
export function classifyPipelineDrift(now: number, lastRun: string | null, expectedMin: number | null): {
  drift: "green" | "yellow" | "red";
  minutesSince: number | null;
  expectedButMissing: boolean;
} {
  if (!lastRun) {
    return { drift: "red", minutesSince: null, expectedButMissing: true };
  }
  const minutesSince = Math.floor((now - new Date(lastRun).getTime()) / 60000);
  if (expectedMin == null) {
    // Unknown cadence — only red if we haven't heard from it in 24h.
    return {
      drift: minutesSince > 24 * 60 ? "red" : "green",
      minutesSince,
      expectedButMissing: false,
    };
  }
  // ⚠ THE 24h FLOOR APPLIES ONLY TO PIPELINES EXPECTED TO RUN AT LEAST DAILY.
  //
  // It used to fire unconditionally, BEFORE the multiples below — which made it
  // override every long-cadence expectation in the table. For any entry with
  // expectedMin >= 720 the yellow branch could never be reached at all (2x is
  // already >= 24h), so the declared cadence was inert and a genuinely WEEKLY
  // pipeline was marked RED from 24h after each run until its next one:
  // red ~6 days in every 7, BY CONSTRUCTION, while running perfectly.
  //
  // Measured 2026-08-25: `weekly-wmc-prune` (jobid 199, `20 10 * * 0`) ran
  // exactly on schedule on Sunday 08-23 10:20Z and read RED ~65h later. A
  // permanently-red instrument is indistinguishable from a broken one at a
  // glance, which is how a real outage gets skimmed past.
  //
  // For every entry with expectedMin <= 288 the floor was already redundant —
  // 5x is under 24h, so the multiple fires first. It only ever CHANGED the
  // answer for the long-cadence entries, and there it was wrong.
  if (expectedMin <= 24 * 60 && minutesSince > 24 * 60) {
    return { drift: "red", minutesSince, expectedButMissing: false };
  }
  if (minutesSince > expectedMin * 5) return { drift: "red", minutesSince, expectedButMissing: false };
  if (minutesSince > expectedMin * 2) return { drift: "yellow", minutesSince, expectedButMissing: false };
  return { drift: "green", minutesSince, expectedButMissing: false };
}
