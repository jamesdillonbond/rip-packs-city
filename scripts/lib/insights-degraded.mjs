// scripts/lib/insights-degraded.mjs — read a served /insights page for the degraded-board notice.
//
// Pure helpers for scripts/qa/insights-degraded-census.mjs, kept here so the parsing is unit-tested
// (__tests__/qa-insights-degraded-census.test.ts) without a network.

import { readdirSync, existsSync } from "node:fs"
import { join } from "node:path"

/** Every /insights board that has a page of its own — derived from the tree, never a list. */
export function discoverInsightsBoards(repoRoot) {
  const dir = join(repoRoot, "app", "insights")
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("[") && !e.name.startsWith("(") && existsSync(join(dir, e.name, "page.tsx")))
    .map((e) => e.name)
    .sort()
}

const decode = (s) =>
  s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, "").trim()

/**
 * What a served page says about its own read.
 *   notice    — the DegradedDataNotice headline (components/insights/DegradedDataNotice.tsx), or null.
 *               Matched on the ELEMENT (`<div class="rpc-ins-degraded" role="status"`), not the class
 *               name: the component's own <style> block names the class too.
 *   failedCopy — a board client's own "Couldn't load …" sentence, or null. A page can carry this
 *               without the notice (a client-fetched panel) and the notice without this.
 */
export function readDegraded(html) {
  const n = /<div class="rpc-ins-degraded" role="status"[^>]*>[\s\S]*?<p class="rpc-ins-degraded-copy">([\s\S]*?)<\/p>/.exec(html)
  const c = /(Couldn(?:&#x27;|')t load[^<]{0,200})/.exec(html)
  return { notice: n ? decode(n[1]) : null, failedCopy: c ? decode(c[1]) : null }
}

/** One board's verdict from its response. `degraded` is true only on evidence in the HTML. */
export function boardVerdict({ status, html, cache, age }) {
  if (status !== 200) return { verdict: "NOT-200", status, cache, age, notice: null, failedCopy: null }
  const d = readDegraded(html)
  return { verdict: d.notice || d.failedCopy ? "DEGRADED" : "ok", status, cache, age, ...d }
}
